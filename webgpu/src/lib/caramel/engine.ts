import { Gpu, type GpuOptions } from './gpu';
import { Helpers } from './helpers';
import { bf16ToF32 } from './math';
import { AcousticModel, Generator, type CaramelConfig, type LoadProgress, type WeightFormat } from './model';
import { Ops } from './ops';
import { openSafetensors, type ByteSource } from './safetensors';
import { promptIds, type Style } from './text';
import { Vocoder, type VocoderStream } from './vocoder';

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
}

export interface SpeakRequest {
	text: string;
	voice?: string;
	style?: Style;
	seed?: number;
	/** Flow steps. caramel.py uses 16 for files and 7 for streaming. */
	steps?: number;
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
}

export type SpeakEvent = { type: 'audio'; samples: Float32Array } | { type: 'done'; stats: SpeakStats };

export const SAMPLE_RATE = 48000;

/** Caramel-2 on WebGPU: one take, streamed in 2-patch (320 ms) chunks like CaramelEngine.stream. */
export class CaramelEngine {
	readonly gpu: Gpu;
	readonly ops: Ops;
	readonly helpers: Helpers;
	readonly model: AcousticModel;
	readonly vocoder: Vocoder;
	private vstream: VocoderStream;
	private gens = new Map<string, Generator>();
	private busy = false;

	private constructor(gpu: Gpu, ops: Ops, helpers: Helpers, model: AcousticModel, vocoder: Vocoder) {
		this.gpu = gpu;
		this.ops = ops;
		this.helpers = helpers;
		this.model = model;
		this.vocoder = vocoder;
		this.vstream = vocoder.stream(8);
	}

	static async load(gpuApi: GPU, src: EngineSources, opts: LoadOptions = {}): Promise<CaramelEngine> {
		const gpu = await Gpu.create(gpuApi, opts);
		const ops = new Ops(gpu);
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
		const am = await AcousticModel.load(gpu, ops, src.config, model, voices, opts.format ?? 'bf16', (l, t, label) => {
			modelTotal = t;
			p?.(l, t + vocBytes, label);
		});
		const voc = await Vocoder.load(gpu, ops, vocoder, src.config.vocoder_rates, (l) =>
			p?.(modelTotal + l, modelTotal + vocBytes, 'vocoder')
		);
		await gpu.device.queue.onSubmittedWorkDone();
		return new CaramelEngine(gpu, ops, helpers, am, voc);
	}

	get voices(): string[] {
		return [...this.model.voices.keys()];
	}

	generator(cacheLen: number, steps: number): Generator {
		const key = `${cacheLen}:${steps}`;
		let g = this.gens.get(key);
		if (!g) {
			g = new Generator(this.model, cacheLen, steps);
			this.gens.set(key, g);
		}
		return g;
	}

	/** Noise exactly as caramel.py draws it: seed, then normal((cap, 1, 4, 64), bfloat16). */
	noise(seed: number, cap: number): Float32Array {
		const P = this.model.cfg.patch_size * this.model.cfg.feat_dim;
		return bf16ToF32(this.helpers.normalBf16(seed, cap * P));
	}

	/**
	 * Speak one line, yielding raw (unmastered) 48 kHz audio as it is made. Equivalent to
	 * CaramelEngine._patches + streaming vocoder decode in caramel.py.
	 */
	async *stream(req: SpeakRequest): AsyncGenerator<SpeakEvent> {
		if (this.busy) throw new Error('engine is busy with another line');
		this.busy = true;
		try {
			yield* this.run(req);
		} finally {
			this.busy = false;
		}
	}

	private async *run(req: SpeakRequest): AsyncGenerator<SpeakEvent> {
		const voice = req.voice ?? 'caramel-2-female';
		const style = req.style ?? 'normal';
		const seed = req.seed ?? 697;
		const steps = req.steps ?? 16;
		if (steps < 2) throw new Error('steps must be at least 2');
		const t0 = performance.now();
		const ids = promptIds(this.helpers, req.text, style);
		const { prefixLen, cap, cacheLen } = this.model.limits(ids.length, voice);
		const gen = this.generator(cacheLen, steps);
		await gen.buildTables();
		gen.setNoise(this.noise(seed, cap));
		const pre = await gen.prefill(ids, voice);
		pre.encOut.destroy();
		pre.resOut.destroy();
		const tPrefill = performance.now();
		this.vstream.reset();
		const vprog2 = this.vstream.program(8, gen.patches);
		const vprog1 = this.vstream.program(4, gen.patches);
		const dev = this.gpu.device;
		const hop = this.vocoder.hop;

		let firstAudio = 0;
		let n = 0;
		let stopped = false;
		// Encode patch i's commands while the GPU is still busy with patch i - 1.
		const encodePatch = (i: number) => {
			const enc = dev.createCommandEncoder();
			let pass = enc.beginComputePass();
			gen.flowProgram.encode(pass);
			pass.end();
			const stopRead = dev.createBuffer({ size: 4, usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST });
			enc.copyBufferToBuffer(gen.stopFlags, i * 4, stopRead, 0, 4);
			pass = enc.beginComputePass();
			gen.arProgram.encode(pass);
			pass.end();
			return { cmd: enc.finish(), stopRead };
		};
		let next = encodePatch(0);
		for (let i = 0; i < cap; i++) {
			if (req.signal?.aborted) break;
			this.ops.setPos(prefixLen + i, i);
			const { cmd, stopRead } = next;
			dev.queue.submit([cmd]);
			if (i + 1 < cap) next = encodePatch(i + 1);
			await stopRead.mapAsync(GPUMapMode.READ);
			const stop = new Uint32Array(stopRead.getMappedRange())[0];
			stopRead.unmap();
			stopRead.destroy();
			n = i + 1;
			const last = i === cap - 1;
			const done = (i > 2 && stop === 1) || last || !!req.signal?.aborted;
			if (done) stopped = i > 2 && stop === 1;
			// Vocode pairs of patches (320 ms), plus a final odd patch.
			if (i % 2 === 1 || done) {
				const frames = i % 2 === 1 ? 8 : 4;
				const first = i % 2 === 1 ? i - 1 : i;
				this.vstream.setSourcePatch(first);
				const venc = dev.createCommandEncoder();
				const vpass = venc.beginComputePass();
				(frames === 8 ? vprog2 : vprog1).encode(vpass);
				vpass.end();
				const audioRead = dev.createBuffer({
					size: frames * hop * 4,
					usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST
				});
				venc.copyBufferToBuffer(this.vstream.audio, 0, audioRead, 0, frames * hop * 4);
				dev.queue.submit([venc.finish()]);
				await audioRead.mapAsync(GPUMapMode.READ);
				const samples = new Float32Array(audioRead.getMappedRange().slice(0));
				audioRead.unmap();
				audioRead.destroy();
				if (!firstAudio) firstAudio = performance.now();
				yield { type: 'audio', samples };
			}
			if (done) break;
		}
		next.stopRead.destroy();
		const t1 = performance.now();
		yield {
			type: 'done',
			stats: {
				patches: n,
				cap,
				stopped,
				seconds: (n * this.model.cfg.patch_size * hop) / SAMPLE_RATE,
				firstAudioMs: firstAudio - t0,
				totalMs: t1 - t0,
				prefillMs: tPrefill - t0,
				msPerPatch: (t1 - tPrefill) / n
			}
		};
	}

	/** Whole line as one buffer of raw audio. */
	async speak(req: SpeakRequest): Promise<{ audio: Float32Array; stats: SpeakStats }> {
		const chunks: Float32Array[] = [];
		let stats: SpeakStats | undefined;
		for await (const ev of this.stream(req)) {
			if (ev.type === 'audio') chunks.push(ev.samples);
			else stats = ev.stats;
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
		this.gpu.destroy();
	}
}
