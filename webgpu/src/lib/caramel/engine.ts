import { defaultPerfOpts, Gpu, type GpuOptions, type PerfOpts, type Q8Mode, type VocMode } from './gpu';
import { Helpers } from './helpers';
import { bf16ToF32, type ScheduleName } from './math';
import { AcousticModel, Generator, type CaramelConfig, type LoadProgress, type WeightFormat } from './model';
import { Ops } from './ops';
import { openSafetensors, type ByteSource } from './safetensors';
import { medianDuration, normalizeRefVec, scoreCandidateDetailed, type ScoreBreakdown } from './score';
import { promptIds, type Style } from './text';
import { Vocoder, type VocoderStream } from './vocoder';

export type { PerfOpts, Q8Mode, VocMode };

export interface EngineSources {
	config: CaramelConfig;
	tokenizer: Uint8Array;
	wasm: BufferSource;
	model: ByteSource;
	vocoder: ByteSource;
	voices: ByteSource;
}

export interface LoadOptions extends GpuOptions {
	format?: WeightFormat;
	progress?: LoadProgress;
	signal?: AbortSignal;
}

export interface SpeakRequest extends PerfOpts {
	text: string;
	voice?: string;
	style?: Style;
	/** Free-text tone description (experimental); replaces the preset's text when set. */
	toneText?: string;
	seed?: number;
	/** Flow steps. caramel.py uses 16 for files and 7 for streaming. */
	steps?: number;
	/** Guidance schedule (defaults to caramel.py's cosine125_180). */
	schedule?: ScheduleName;
	/** Parallel candidates to generate and auto-select the cleanest from (1..4, default 1). */
	bestOf?: 1 | 2 | 3 | 4;
	/** Stops generation after the current patch. */
	signal?: AbortSignal;
}

export interface SpeakStats {
	patches: number;
	cap: number;
	stopped: boolean;
	seconds: number;
	firstAudioMs: number;
	totalMs: number;
	prefillMs: number;
	msPerPatch: number;
	patchLoopMs?: number;
	vocoderMs?: number;
	scoreMs?: number;
	/** Winning seed (equals request seed when bestOf = 1, or seed + bestIndex). */
	seed?: number;
	/** Number of parallel candidates scored (1..4). */
	bestOf?: number;
	/** Index of the winning candidate (0..bestOf-1). */
	bestIndex?: number;
	/** Score of the winning candidate (when bestOf > 1). */
	bestScore?: number;
	/** Detailed score breakdown of the winning candidate (when bestOf > 1). */
	bestScoreBreakdown?: ScoreBreakdown;
}

export type SpeakEvent =
	| { type: 'audio'; samples: Float32Array }
	| { type: 'progress'; seconds: number; finished: number; total: number }
	| { type: 'done'; stats: SpeakStats };

export const SAMPLE_RATE = 48000;

/** Caramel-2 on WebGPU: one take, streamed in 2-patch (320 ms) chunks like CaramelEngine.stream. */
export class CaramelEngine {
	readonly gpu: Gpu;
	readonly ops: Ops;
	readonly helpers: Helpers;
	readonly model: AcousticModel;
	readonly vocoder: Vocoder;
	readonly perf: {
		vocMode: VocMode;
		q8Mode: Q8Mode;
		l11Prune: boolean;
		pipelineSync: boolean;
		zeroStep: number | undefined;
		cfgTailOff: number;
		stopEarly: boolean;
		mixedQ4Lm: boolean;
		vocQ8B01: boolean;
	};
	private vstream: VocoderStream;
	private gens = new Map<string, Generator>();
	private lastGen: Generator | null = null;
	private busy = false;

	private constructor(
		gpu: Gpu,
		ops: Ops,
		helpers: Helpers,
		model: AcousticModel,
		vocoder: Vocoder,
		perf: CaramelEngine['perf']
	) {
		this.gpu = gpu;
		this.ops = ops;
		this.helpers = helpers;
		this.model = model;
		this.vocoder = vocoder;
		this.perf = perf;
		this.vstream = vocoder.stream(8);
	}

	static async load(gpuApi: GPU, src: EngineSources, opts: LoadOptions = {}): Promise<CaramelEngine> {
		const gpu = await Gpu.create(gpuApi, opts);
		const defaults = defaultPerfOpts(gpu);
		const perf: CaramelEngine['perf'] = {
			vocMode: opts.vocMode ?? defaults.vocMode,
			q8Mode: opts.q8Mode ?? defaults.q8Mode,
			l11Prune: opts.l11Prune ?? defaults.l11Prune,
			pipelineSync: opts.pipelineSync ?? defaults.pipelineSync,
			zeroStep: opts.zeroStep,
			cfgTailOff: opts.cfgTailOff ?? 0,
			stopEarly: !!opts.stopEarly,
			mixedQ4Lm: !!opts.mixedQ4Lm,
			vocQ8B01: !!opts.vocQ8B01
		};
		try {
			const ops = new Ops(gpu, perf);
			const helpers = await Helpers.load(src.wasm);
			helpers.loadTokenizer(src.tokenizer);
			const [model, vocoder, voices] = await Promise.all([
				openSafetensors(src.model),
				openSafetensors(src.vocoder),
				openSafetensors(src.voices)
			]);
			const vocBytes = [...vocoder.tensors.values()].reduce((a, t) => a + t.end - t.begin, 0);
			let modelTotal = 0;
			const p = opts.progress;
			const am = await AcousticModel.load(
				gpu,
				ops,
				src.config,
				model,
				voices,
				opts.format ?? 'bf16',
				(l, t, label) => {
					modelTotal = t;
					p?.(l, t + vocBytes, label);
				},
				opts.signal,
				perf.q8Mode,
				perf.mixedQ4Lm
			);
			const voc = await Vocoder.load(
				gpu,
				ops,
				vocoder,
				src.config.vocoder_rates,
				(l) => p?.(modelTotal + l, modelTotal + vocBytes, 'vocoder'),
				opts.signal,
				perf.vocMode,
				perf.vocQ8B01
			);
			await gpu.device.queue.onSubmittedWorkDone();
			return new CaramelEngine(gpu, ops, helpers, am, voc, perf);
		} catch (e) {
			gpu.destroy();
			throw e;
		}
	}

	get voices(): string[] {
		return [...this.model.voices.keys()];
	}

	private static MAX_GENS = 2;
	/** Cap cached generator KV slots (cacheLen * batchSize) to avoid VRAM spikes on long batched prompts. */
	private static MAX_GEN_SLOTS = 4096;

	generator(
		cacheLen: number,
		steps: number,
		schedule: ScheduleName = 'cosine125_180',
		batchSize = 1,
		l11Prune = this.perf.l11Prune,
		q8Mode = this.perf.q8Mode,
		zeroStep = this.perf.zeroStep,
		cfgTailOff = this.perf.cfgTailOff
	): Generator {
		const key = `${cacheLen}:${steps}:${schedule}:${batchSize}:${q8Mode}:${l11Prune}:${zeroStep ?? 'auto'}:${cfgTailOff}`;
		let g = this.gens.get(key);
		if (g) {
			// Refresh LRU position.
			this.gens.delete(key);
			this.gens.set(key, g);
			this.lastGen = g;
			return g;
		}
		const newSlots = cacheLen * batchSize;
		const usedSlots = () => {
			let s = 0;
			for (const gen of this.gens.values()) s += gen.cacheLen * gen.batchSize;
			return s;
		};
		while (this.gens.size > 0 && (this.gens.size >= CaramelEngine.MAX_GENS || usedSlots() + newSlots > CaramelEngine.MAX_GEN_SLOTS)) {
			const oldestKey = this.gens.keys().next().value!;
			const victim = this.gens.get(oldestKey)!;
			if (this.lastGen === victim) this.lastGen = null;
			victim.destroy();
			this.gens.delete(oldestKey);
		}
		this.ops.q8Mode = q8Mode;
		g = new Generator(this.model, cacheLen, steps, schedule, batchSize, l11Prune, zeroStep, cfgTailOff);
		this.gens.set(key, g);
		this.lastGen = g;
		return g;
	}

	/** Score a single-take utterance post-hoc using the last generator's patches on GPU. */
	async scoreUtterance(wav: Float32Array, stats: SpeakStats, voice = 'caramel-2-female'): Promise<ScoreBreakdown | null> {
		if (!this.lastGen || stats.patches <= 0) return null;
		const PF = this.model.cfg.patch_size * this.model.cfg.feat_dim;
		const B = this.lastGen.batchSize;
		const idx = stats.bestIndex ?? 0;
		const raw = await this.gpu.readF32(this.lastGen.patches, stats.patches * B * PF);
		const patches = new Float32Array(stats.patches * PF);
		for (let p = 0; p < stats.patches; p++) {
			patches.set(raw.subarray((p * B + idx) * PF, (p * B + idx + 1) * PF), p * PF);
		}
		const refUnit = normalizeRefVec(this.model.voice(voice).vec);
		return scoreCandidateDetailed({ patches, wav, stopped: stats.stopped }, wav.length / SAMPLE_RATE, refUnit, SAMPLE_RATE);
	}

	/** Noise exactly as caramel.py draws it: seed, then normal((cap, 1, 4, 64), bfloat16). */
	noise(seed: number, cap: number): Float32Array {
		const P = this.model.cfg.patch_size * this.model.cfg.feat_dim;
		return bf16ToF32(this.helpers.normalBf16(seed, cap * P));
	}

	/** Batched noise [cap, B, 4, 64] matching CaramelEngine._patches_batch (seeds seed..seed+B-1). */
	noiseBatch(seed: number, cap: number, batchSize: number): Float32Array {
		const P = this.model.cfg.patch_size * this.model.cfg.feat_dim;
		const out = new Float32Array(cap * batchSize * P);
		for (let k = 0; k < batchSize; k++) {
			const single = this.noise(seed + k, cap);
			for (let i = 0; i < cap; i++) {
				out.set(single.subarray(i * P, (i + 1) * P), (i * batchSize + k) * P);
			}
		}
		return out;
	}

	/**
	 * Speak one line, yielding raw (unmastered) 48 kHz audio as it is made. Equivalent to
	 * CaramelEngine._patches + streaming vocoder decode in caramel.py (or _patches_batch +
	 * _score_candidates when bestOf > 1).
	 */
	async *stream(req: SpeakRequest): AsyncGenerator<SpeakEvent> {
		if (this.busy) throw new Error('engine is busy with another line');
		this.busy = true;
		try {
			const b = Math.max(1, Math.min(4, Math.floor(req.bestOf ?? 1)));
			if (b > 1) yield* this.runBatch(req, b);
			else yield* this.run(req);
		} finally {
			this.busy = false;
		}
	}

	private async *run(req: SpeakRequest): AsyncGenerator<SpeakEvent> {
		const voice = req.voice ?? 'caramel-2-female';
		const style = req.style ?? 'normal';
		const seed = req.seed ?? 697;
		const steps = req.steps ?? 16;
		const schedule = req.schedule ?? 'cosine125_180';
		const q8Mode = req.q8Mode ?? this.perf.q8Mode;
		const l11Prune = req.l11Prune ?? this.perf.l11Prune;
		const pipelineSync = req.pipelineSync ?? this.perf.pipelineSync;
		const zeroStep = req.zeroStep !== undefined ? req.zeroStep : this.perf.zeroStep;
		const cfgTailOff = req.cfgTailOff ?? this.perf.cfgTailOff;
		if (steps < 2) throw new Error('steps must be at least 2');
		const t0 = performance.now();
		const ids = promptIds(this.helpers, req.text, style, req.toneText);
		const { prefixLen, cap, cacheLen } = this.model.limits(ids.length, voice);
		if (req.signal?.aborted) {
			const t1 = performance.now();
			yield {
				type: 'done',
				stats: { patches: 0, cap, stopped: false, seconds: 0, firstAudioMs: 0, totalMs: t1 - t0, prefillMs: 0, msPerPatch: 0 }
			};
			return;
		}
		this.ops.q8Mode = q8Mode;
		const gen = this.generator(cacheLen, steps, schedule, 1, l11Prune, q8Mode, zeroStep, cfgTailOff);
		await gen.buildTables();
		if (req.signal?.aborted) {
			const t1 = performance.now();
			yield {
				type: 'done',
				stats: { patches: 0, cap, stopped: false, seconds: 0, firstAudioMs: 0, totalMs: t1 - t0, prefillMs: 0, msPerPatch: 0 }
			};
			return;
		}
		gen.setNoise(this.noise(seed, cap));
		const pre = await gen.prefill(ids, voice);
		this.gpu.release(pre.encOut);
		this.gpu.release(pre.resOut);
		const tPrefill = performance.now();
		if (req.signal?.aborted) {
			const t1 = performance.now();
			yield {
				type: 'done',
				stats: { patches: 0, cap, stopped: false, seconds: 0, firstAudioMs: 0, totalMs: t1 - t0, prefillMs: tPrefill - t0, msPerPatch: 0 }
			};
			return;
		}
		this.vstream.reset();
		const vprog2 = this.vstream.program(8, gen.patches);
		const vprog1 = this.vstream.program(4, gen.patches);
		const dev = this.gpu.device;
		const hop = this.vocoder.hop;

		let firstAudio = 0;
		let n = 0;
		let stopped = false;
		let vocoderMs = 0;

		const posTable = pipelineSync
			? (() => {
					const posData = new Uint32Array(cap * 4);
					for (let i = 0; i < cap; i++) {
						posData[i * 4] = prefixLen + i;
						posData[i * 4 + 1] = i;
					}
					return this.gpu.upload(posData, 'pos_table');
				})()
			: null;
		const stopReads = pipelineSync
			? [0, 1].map(() => dev.createBuffer({ size: 4, usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST }))
			: null;

		// Encode patch i's commands while the GPU is still busy with patch i - 1.
		const encodePatch = (i: number, readStop: boolean) => {
			const enc = dev.createCommandEncoder();
			if (posTable) enc.copyBufferToBuffer(posTable, i * 16, this.ops.pos, 0, 16);
			let pass = enc.beginComputePass();
			gen.flowProgram.encode(pass);
			pass.end();
			let stopRead: GPUBuffer | null = null;
			if (readStop) {
				stopRead = stopReads ? stopReads[i & 1] : dev.createBuffer({ size: 4, usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST });
				enc.copyBufferToBuffer(gen.stopFlags, i * 4, stopRead, 0, 4);
			}
			pass = enc.beginComputePass();
			gen.arProgram.encode(pass);
			pass.end();
			return { cmd: enc.finish(), stopRead };
		};

		let next: { cmd: GPUCommandBuffer; stopRead: GPUBuffer | null } | null = encodePatch(0, !pipelineSync);
		let curStopRead: GPUBuffer | null = null;
		let curAudioRead: GPUBuffer | null = null;
		try {
			for (let i = 0; i < cap; i++) {
				if (req.signal?.aborted) break;
				if (!posTable) this.ops.setPos(prefixLen + i, i);
				const { cmd, stopRead } = next!;
				next = null;
				curStopRead = stopRead;
				dev.queue.submit([cmd]);
				if (i + 1 < cap) next = encodePatch(i + 1, !pipelineSync || i + 1 > 2);
				let stop = 0;
				if (stopRead) {
					let mapped = false;
					try {
						await stopRead.mapAsync(GPUMapMode.READ);
						mapped = true;
						stop = new Uint32Array(stopRead.getMappedRange())[0];
					} finally {
						if (mapped) stopRead.unmap();
						if (!stopReads) stopRead.destroy();
						curStopRead = null;
					}
				}
				n = i + 1;
				const last = i === cap - 1;
				const done = (i > 2 && stop === 1) || last || !!req.signal?.aborted;
				if (done) stopped = i > 2 && stop === 1;
				// Vocode pairs of patches (320 ms), plus a final odd patch.
				if (i % 2 === 1 || done) {
					const tv0 = performance.now();
					const frames = i % 2 === 1 ? 8 : 4;
					const first = i % 2 === 1 ? i - 1 : i;
					const bytes = frames * hop * 4;
					this.vstream.setSourcePatch(first);
					const venc = dev.createCommandEncoder();
					const vpass = venc.beginComputePass();
					(frames === 8 ? vprog2 : vprog1).encode(vpass);
					vpass.end();
					const audioRead = pipelineSync
						? this.vstream.staging
						: dev.createBuffer({ size: bytes, usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST });
					if (!pipelineSync) curAudioRead = audioRead;
					venc.copyBufferToBuffer(this.vstream.audio, 0, audioRead, 0, bytes);
					dev.queue.submit([venc.finish()]);
					let samples: Float32Array;
					let aMapped = false;
					try {
						await audioRead.mapAsync(GPUMapMode.READ, 0, bytes);
						aMapped = true;
						samples = new Float32Array(audioRead.getMappedRange(0, bytes).slice(0));
					} finally {
						if (aMapped) audioRead.unmap();
						if (!pipelineSync) {
							audioRead.destroy();
							curAudioRead = null;
						}
					}
					vocoderMs += performance.now() - tv0;
					if (!firstAudio) firstAudio = performance.now();
					yield { type: 'audio', samples };
				}
				if (done) break;
			}
		} finally {
			if (!stopReads) curStopRead?.destroy();
			curAudioRead?.destroy();
			if (!stopReads) next?.stopRead?.destroy();
			if (posTable || stopReads) {
				await dev.queue.onSubmittedWorkDone().catch(() => {});
				stopReads?.forEach((b) => b.destroy());
				if (posTable) this.gpu.release(posTable);
			}
		}
		const t1 = performance.now();
		yield {
			type: 'done',
			stats: {
				patches: n,
				cap,
				stopped,
				seconds: (n * this.model.cfg.patch_size * hop) / SAMPLE_RATE,
				firstAudioMs: firstAudio ? firstAudio - t0 : 0,
				totalMs: t1 - t0,
				prefillMs: tPrefill - t0,
				msPerPatch: n > 0 ? (t1 - tPrefill) / n : 0,
				patchLoopMs: t1 - tPrefill - vocoderMs,
				vocoderMs,
				seed,
				bestOf: 1,
				bestIndex: 0
			}
		};
	}

	private async *runBatch(req: SpeakRequest, B: number): AsyncGenerator<SpeakEvent> {
		const voice = req.voice ?? 'caramel-2-female';
		const style = req.style ?? 'normal';
		const seed = req.seed ?? 697;
		const steps = req.steps ?? 16;
		const schedule = req.schedule ?? 'cosine125_180';
		const q8Mode = req.q8Mode ?? this.perf.q8Mode;
		const l11Prune = req.l11Prune ?? this.perf.l11Prune;
		const pipelineSync = req.pipelineSync ?? this.perf.pipelineSync;
		const zeroStep = req.zeroStep !== undefined ? req.zeroStep : this.perf.zeroStep;
		const cfgTailOff = req.cfgTailOff ?? this.perf.cfgTailOff;
		const stopEarly = req.stopEarly ?? this.perf.stopEarly;
		if (steps < 2) throw new Error('steps must be at least 2');
		const t0 = performance.now();
		const ids = promptIds(this.helpers, req.text, style, req.toneText);
		const { prefixLen, cap, cacheLen } = this.model.limits(ids.length, voice);
		const emptyDone = (prefillMs = 0): SpeakEvent => ({
			type: 'done',
			stats: {
				patches: 0,
				cap,
				stopped: false,
				seconds: 0,
				firstAudioMs: 0,
				totalMs: performance.now() - t0,
				prefillMs,
				msPerPatch: 0,
				seed,
				bestOf: B,
				bestIndex: 0
			}
		});
		if (req.signal?.aborted) {
			yield emptyDone();
			return;
		}
		this.ops.q8Mode = q8Mode;
		const gen = this.generator(cacheLen, steps, schedule, B, l11Prune, q8Mode, zeroStep, cfgTailOff);
		await gen.buildTables();
		if (req.signal?.aborted) {
			yield emptyDone();
			return;
		}
		gen.setNoise(this.noiseBatch(seed, cap, B));
		const pre = await gen.prefill(ids, voice);
		this.gpu.release(pre.encOut);
		this.gpu.release(pre.resOut);
		const tPrefill = performance.now();
		if (req.signal?.aborted) {
			yield emptyDone(tPrefill - t0);
			return;
		}
		const dev = this.gpu.device;
		const hop = this.vocoder.hop;
		const PF = this.model.cfg.patch_size * this.model.cfg.feat_dim;

		const done = new Array<boolean>(B).fill(false);
		const lengths = new Array<number>(B).fill(0);
		const finishLens: number[] = [];
		let runawayCap = cap;
		let n = 0;

		if (pipelineSync) {
			const posData = new Uint32Array(cap * 4);
			for (let i = 0; i < cap; i++) {
				posData[i * 4] = prefixLen + i;
				posData[i * 4 + 1] = i;
			}
			const posTable = this.gpu.upload(posData, 'pos_table');
			const stopReads = [0, 1].map(() =>
				dev.createBuffer({ size: B * 4, usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST })
			);
			const encodePatch = (i: number, readStop: boolean) => {
				const enc = dev.createCommandEncoder();
				enc.copyBufferToBuffer(posTable, i * 16, this.ops.pos, 0, 16);
				let pass = enc.beginComputePass();
				gen.flowProgram.encode(pass);
				pass.end();
				if (readStop) enc.copyBufferToBuffer(gen.stopFlags, i * B * 4, stopReads[i & 1], 0, B * 4);
				pass = enc.beginComputePass();
				gen.arProgram.encode(pass);
				pass.end();
				return enc.finish();
			};
			let submitted = -1;
			try {
				for (let i = 0; i < cap; i++) {
					if (req.signal?.aborted) break;
					if (i <= 2) {
						if (submitted < i) {
							dev.queue.submit([encodePatch(i, false)]);
							submitted = i;
						}
						n = i + 1;
						for (let k = 0; k < B; k++) lengths[k] = n;
						yield {
							type: 'progress',
							seconds: (n * this.model.cfg.patch_size * hop) / SAMPLE_RATE,
							finished: finishLens.length,
							total: B
						};
						continue;
					}
					if (submitted < i) {
						dev.queue.submit([encodePatch(i, true)]);
						submitted = i;
					}
					if (i + 1 < cap && submitted < i + 1) {
						dev.queue.submit([encodePatch(i + 1, true)]);
						submitted = i + 1;
					}
					const sr = stopReads[i & 1];
					let stops: Uint32Array;
					let mapped = false;
					try {
						await sr.mapAsync(GPUMapMode.READ);
						mapped = true;
						stops = new Uint32Array(sr.getMappedRange().slice(0));
					} finally {
						if (mapped) sr.unmap();
					}
					n = i + 1;
					for (let k = 0; k < B; k++) {
						if (!done[k]) {
							lengths[k] = n;
							if (stops[k] === 1) {
								done[k] = true;
								finishLens.push(n);
							}
						}
					}
					yield {
						type: 'progress',
						seconds: (n * this.model.cfg.patch_size * hop) / SAMPLE_RATE,
						finished: finishLens.length,
						total: B
					};
					if (done.every(Boolean)) break;
					if (stopEarly && B > 1 && finishLens.length >= B - 1) break;
					if (finishLens.length >= Math.floor((B + 1) / 2)) {
						const sorted = [...finishLens].sort((a, b) => a - b);
						const mid = sorted.length >> 1;
						const med = sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
						runawayCap = Math.min(cap, Math.floor(med * 1.35) + 4);
					}
					if (n >= runawayCap) break;
				}
			} finally {
				await dev.queue.onSubmittedWorkDone().catch(() => {});
				stopReads.forEach((b) => b.destroy());
				this.gpu.release(posTable);
			}
		} else {
			const encodePatch = (i: number) => {
				const enc = dev.createCommandEncoder();
				let pass = enc.beginComputePass();
				gen.flowProgram.encode(pass);
				pass.end();
				const stopRead = dev.createBuffer({ size: B * 4, usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST });
				enc.copyBufferToBuffer(gen.stopFlags, i * B * 4, stopRead, 0, B * 4);
				pass = enc.beginComputePass();
				gen.arProgram.encode(pass);
				pass.end();
				return { cmd: enc.finish(), stopRead };
			};
			let next: { cmd: GPUCommandBuffer; stopRead: GPUBuffer } | null = encodePatch(0);
			let curStopRead: GPUBuffer | null = null;
			try {
				for (let i = 0; i < cap; i++) {
					if (req.signal?.aborted) break;
					this.ops.setPos(prefixLen + i, i);
					const { cmd, stopRead } = next!;
					next = null;
					curStopRead = stopRead;
					dev.queue.submit([cmd]);
					if (i + 1 < cap) next = encodePatch(i + 1);
					let stops: Uint32Array;
					let mapped = false;
					try {
						await stopRead.mapAsync(GPUMapMode.READ);
						mapped = true;
						stops = new Uint32Array(stopRead.getMappedRange().slice(0));
					} finally {
						if (mapped) stopRead.unmap();
						stopRead.destroy();
						curStopRead = null;
					}
					n = i + 1;

					for (let k = 0; k < B; k++) {
						if (!done[k]) {
							lengths[k] = n;
							if (i > 2 && stops[k] === 1) {
								done[k] = true;
								finishLens.push(n);
							}
						}
					}
					yield {
						type: 'progress',
						seconds: (n * this.model.cfg.patch_size * hop) / SAMPLE_RATE,
						finished: finishLens.length,
						total: B
					};

					if (done.every(Boolean)) break;
					if (stopEarly && B > 1 && finishLens.length >= B - 1) break;
					if (finishLens.length >= Math.floor((B + 1) / 2)) {
						const sorted = [...finishLens].sort((a, b) => a - b);
						const mid = sorted.length >> 1;
						const med = sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
						runawayCap = Math.min(cap, Math.floor(med * 1.35) + 4);
					}
					if (n >= runawayCap) break;
				}
			} finally {
				curStopRead?.destroy();
				next?.stopRead.destroy();
			}
		}

		if (req.signal?.aborted || n === 0) {
			yield emptyDone(tPrefill - t0);
			return;
		}

		// Read back generated patches, then vocode and score one candidate at a time so only the
		// winning WAV is retained in JS memory (avoids holding B full-length WAVs at once).
		const allPatches = await this.gpu.readF32(gen.patches, n * B * PF);
		const tLoopEnd = performance.now();
		const patchSec = (this.model.cfg.patch_size * hop) / SAMPLE_RATE;
		const medDur = medianDuration(
			lengths.map((len) => len * patchSec),
			done
		);
		const refUnit = normalizeRefVec(this.model.voice(voice).vec);
		const fftScratch = { re: new Float64Array(4096), im: new Float64Array(4096) };

		let bestIndex = 0;
		let bestScore = -1e9;
		let bestScoreBreakdown: ScoreBreakdown | undefined;
		let bestWav: Float32Array | null = null;
		let bestStopped = false;
		let vocoderMs = 0;
		let scoreMs = 0;
		const anyStopped = finishLens.length > 0;
		for (let k = 0; k < B; k++) {
			if (req.signal?.aborted) {
				yield emptyDone(tPrefill - t0);
				return;
			}
			if (stopEarly && anyStopped && !done[k]) continue;
			const len = lengths[k];
			const patches = new Float32Array(len * PF);
			for (let p = 0; p < len; p++) {
				patches.set(allPatches.subarray((p * B + k) * PF, (p * B + k + 1) * PF), p * PF);
			}
			const tv0 = performance.now();
			this.vstream.reset();
			const wav = await this.vstream.decode(patches, req.signal);
			vocoderMs += performance.now() - tv0;
			if (req.signal?.aborted) {
				yield emptyDone(tPrefill - t0);
				return;
			}
			const ts0 = performance.now();
			const breakdown = scoreCandidateDetailed({ patches, wav, stopped: done[k] }, medDur, refUnit, SAMPLE_RATE, fftScratch);
			const score = breakdown.score;
			scoreMs += performance.now() - ts0;
			if (bestWav === null || (Number.isFinite(score) && score > bestScore)) {
				bestScore = Number.isFinite(score) ? score : bestScore;
				bestScoreBreakdown = breakdown;
				bestIndex = k;
				bestWav = wav;
				bestStopped = done[k];
			}
		}
		if (req.signal?.aborted || !bestWav) {
			yield emptyDone(tPrefill - t0);
			return;
		}
		const winPatches = lengths[bestIndex];
		const firstAudio = performance.now();
		yield { type: 'audio', samples: bestWav };
		const t1 = performance.now();
		yield {
			type: 'done',
			stats: {
				patches: winPatches,
				cap,
				stopped: bestStopped,
				seconds: bestWav.length / SAMPLE_RATE,
				firstAudioMs: firstAudio - t0,
				totalMs: t1 - t0,
				prefillMs: tPrefill - t0,
				msPerPatch: winPatches > 0 ? (t1 - tPrefill) / winPatches : 0,
				patchLoopMs: tLoopEnd - tPrefill,
				vocoderMs,
				scoreMs,
				seed: seed + bestIndex,
				bestOf: B,
				bestIndex,
				bestScore,
				bestScoreBreakdown
			}
		};
	}

	/** Whole line as one buffer of raw audio. */
	async speak(req: SpeakRequest): Promise<{ audio: Float32Array; stats: SpeakStats }> {
		const chunks: Float32Array[] = [];
		let stats: SpeakStats | undefined;
		for await (const ev of this.stream(req)) {
			if (ev.type === 'audio') chunks.push(ev.samples);
			else if (ev.type === 'done') stats = ev.stats;
		}
		const audio = new Float32Array(chunks.reduce((a, c) => a + c.length, 0));
		let o = 0;
		for (const c of chunks) {
			audio.set(c, o);
			o += c.length;
		}
		return { audio, stats: stats! };
	}

	destroy(): void {
		for (const g of this.gens.values()) g.destroy();
		this.gens.clear();
		this.vstream.destroy();
		this.ops.destroy();
		this.gpu.destroy();
	}
}
