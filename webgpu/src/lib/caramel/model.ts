import { Gpu, Program, SlabPool, StagingRing, UniformArena, cols, refBuffer, refOffset, refSize, rows, view, type BufRef, type Q8Mode, type View } from './gpu';
import { guidanceSchedule, ropeTables, sinEmb, bf16ToF32, type ScheduleName } from './math';
import { Ops, type Linear, type Pos, type Rope } from './ops';
import { lowBitRepackBytes, repackLowBitCpu, repackQ8Cpu } from './kernels_fast';
import { info, rawBytes, readF32, type SafeTensors } from './safetensors';
import type { WFmt } from './kernels';
import {
	GROUP,
	parseQuantMeta,
	policyForFormat,
	prequantMetaFor,
	resolvePrequantShape,
	weightBytesFor,
	type LinearFmt,
	type LinearQuant,
	type QuantCheckpointMeta,
	type QuantFmt,
	type QuantPolicy,
	type TensorQuantMeta,
	type WeightFormat
} from './quant';

export type { WeightFormat };

export interface StackCfg {
	hidden_size: number;
	intermediate_size: number;
	num_layers: number;
	num_heads: number;
	head_dim: number;
}

export interface CaramelConfig {
	sample_rate: number;
	patch_size: number;
	feat_dim: number;
	max_length: number;
	fsq_dim: number;
	fsq_scale: number;
	backbone: StackCfg & {
		vocab_size: number;
		num_kv_heads: number;
		rms_eps: number;
		rope_theta: number;
		max_pos: number;
		rope_orig_max_pos: number;
		rope_short_factor: number[];
		rope_long_factor: number[];
		residual_layers: number;
		residual_no_rope: boolean;
	};
	encoder: StackCfg;
	flow: StackCfg;
	vocoder_rates: number[];
}

interface Layer {
	ln1: GPUBuffer;
	ln2: GPUBuffer;
	qkv: Linear;
	o: Linear;
	gu: Linear;
	down: Linear;
}

export interface Stack {
	layers: Layer[];
	norm: GPUBuffer;
	hidden: number;
	inter: number;
	heads: number;
	kvh: number;
	eps: number;
}

/** Scratch buffers for running a stack on up to M rows (B sequences of L tokens, S key slots). */
interface StackScratch {
	hn: GPUBuffer;
	qkv: GPUBuffer;
	attn: GPUBuffer;
	scores: GPUBuffer;
	gu: GPUBuffer;
	act: GPUBuffer;
}

export interface LoadProgress {
	(loadedBytes: number, totalBytes: number, label: string): void;
}

const MB = 1024 * 1024;

const QUANT_SUFFIXES = [
	'.self_attn.q_proj.weight', '.self_attn.k_proj.weight', '.self_attn.v_proj.weight', '.self_attn.o_proj.weight',
	'.mlp.gate_proj.weight', '.mlp.up_proj.weight', '.mlp.down_proj.weight'
];
const QUANT_NAMES = new Set(['enc_to_lm_proj.weight', 'fusion_concat_proj.weight', 'stop_proj.weight']);

/** Linear weights the quantised formats store in int8 (everything else stays bf16). */
export function isQuantizedLinear(name: string): boolean {
	return QUANT_NAMES.has(name) || QUANT_SUFFIXES.some((s) => name.endsWith(s));
}

/** Loads checkpoint tensors into GPU buffers, fusing q/k/v and gate/up like load_checkpoint. Exported for tests. */
export class Loader {
	private gpu: Gpu;
	private ops: Ops;
	/** Staging uploads of 4 MiB or more (their own buffers), freed once the queue drains. */
	private staging: GPUBuffer[] = [];
	/** Bytes staged since the last drain, ring and own buffers together. */
	private stagingBytes = 0;
	/** Smaller staging uploads (see StagingRing); reused after each drain, released by finish(). */
	private ring: StagingRing;
	private st: SafeTensors;
	private policy: QuantPolicy;
	private quantMeta: QuantCheckpointMeta | null;
	private progress?: LoadProgress;
	private signal?: AbortSignal;
	/** Resident weights and scales, packed into slabs (see SlabPool). Staging stays separate. */
	private pool: SlabPool;
	loaded = 0;
	total = 0;
	weightBytes = 0;

	constructor(gpu: Gpu, ops: Ops, st: SafeTensors, policy: QuantPolicy, progress?: LoadProgress, signal?: AbortSignal) {
		this.gpu = gpu;
		this.ops = ops;
		this.pool = new SlabPool(gpu, 'weights');
		this.ring = new StagingRing(gpu);
		this.st = st;
		this.policy = policy;
		this.quantMeta = parseQuantMeta(st.metadata?.quantization);
		this.progress = progress;
		this.signal = signal;
		for (const [name, t] of st.tensors) if (!name.startsWith('base_lm.embed_tokens')) this.total += t.end - t.begin;
	}

	private prequantMeta(name: string, dtype: string): TensorQuantMeta | null {
		return prequantMetaFor(this.quantMeta, name, dtype);
	}

	private checkAbort() {
		if (this.signal?.aborted) throw new DOMException('Loading cancelled', 'AbortError');
	}

	private tick(bytes: number, label: string) {
		this.loaded += bytes;
		this.progress?.(this.loaded, this.total, label);
	}

	async f32(name: string): Promise<GPUBuffer> {
		this.checkAbort();
		const data = await readF32(this.st, name);
		this.tick(info(this.st, name).end - info(this.st, name).begin, name);
		const b = this.gpu.upload(data, name);
		this.weightBytes += b.size;
		return b;
	}

	/**
	 * Linear from one or more [Ni, K] bf16 or pre-quantized tensors stacked along N, optional bias.
	 * `repack` asks for the sdot tile layout: it applies only to q8 weights with the default group of
	 * 64 on GPUs with packed dot + subgroups, and is ignored for every other format.
	 * With `repack.emu` it asks for the same layout for q8F16EmuWGSL instead: q8 (G = 64) weights when
	 * Ops.q8F16Emu is on (PowerVR), ignored otherwise.
	 * `lowBitTn` asks for the tile layout of the direct q4a kernel (tn columns per thread): it applies
	 * only to q4a weights when the direct low-bit kernels are on (Ops.lowBit), and is ignored otherwise.
	 */
	async linear(
		names: string[],
		bias?: string,
		fmtOverride?: LinearQuant | LinearFmt,
		repack?: { tn: number; wgX: number; emu?: boolean },
		lowBitTn?: number
	): Promise<Linear> {
		this.checkAbort();
		const infos = names.map((n) => info(this.st, n));
		const pq = this.prequantMeta(names[0], infos[0].dtype);
		const wantEmuRepack = (fmt: QuantFmt, G: number, K: number) => fmt === 'q8' && G === 64 && !!repack?.emu && this.ops.q8F16Emu && K % 64 === 0;
		const wantRepack = (fmt: QuantFmt, G: number, K: number) =>
			wantEmuRepack(fmt, G, K) || (fmt === 'q8' && G === 64 && !!repack && !repack.emu && this.gpu.sdot && this.gpu.subgroups && K % 64 === 0);
		const wantLowBit = (fmt: QuantFmt, G: number, K: number) =>
			fmt === 'q4a' && !!lowBitTn && this.ops.lowBit === 'direct' && K % 32 === 0 && K % G === 0;
		let lin: Linear;
		if (pq) {
			const shapes = names.map((n, i) => {
				const pqi = this.prequantMeta(n, infos[i].dtype);
				if (!pqi || pqi.fmt !== pq.fmt || pqi.G !== pq.G) {
					throw new Error(
						`${n}: pre-quantized spec (${pqi ? `${pqi.fmt} G=${pqi.G}` : infos[i].dtype}) does not match ${names[0]} (${pq.fmt} G=${pq.G})`
					);
				}
				return resolvePrequantShape(n, infos[i], info(this.st, `${n}_scale`), pq);
			});
			const K = shapes[0].K;
			for (let i = 1; i < shapes.length; i++) {
				if (shapes[i].K !== K) throw new Error(`${names[i]}: K=${shapes[i].K} does not match ${names[0]} K=${K}`);
			}
			const N = shapes.reduce((a, s) => a + s.N, 0);
			const { wBytes, sBytes } = weightBytesFor(N, K, pq.fmt, pq.G);
			if (wantLowBit(pq.fmt, pq.G, K)) {
				// Tile-interleave on the CPU and upload once: no GPU staging copy.
				const words = new Uint32Array(wBytes / 4);
				const scales = new Uint32Array(sBytes / 4);
				let wo = 0;
				let so = 0;
				for (let i = 0; i < names.length; i++) {
					const wb = await rawBytes(this.st, names[i]);
					const sb = await rawBytes(this.st, `${names[i]}_scale`);
					if (wb.byteLength !== shapes[i].wBytes) throw new Error(`${names[i]}: expected ${shapes[i].wBytes} weight bytes, got ${wb.byteLength}`);
					if (sb.byteLength !== shapes[i].sBytes) throw new Error(`${names[i]}_scale: expected ${shapes[i].sBytes} scale bytes, got ${sb.byteLength}`);
					new Uint8Array(words.buffer).set(wb, wo);
					new Uint8Array(scales.buffer).set(sb, so);
					wo += wb.byteLength;
					so += sb.byteLength;
					this.tick(wb.byteLength + sb.byteLength, names[i]);
				}
				const rp = repackLowBitCpu(words, scales, N, K, pq.G, lowBitTn!);
				const w = this.pool.alloc(rp.w.byteLength, names[0] + '.qr');
				const sc = this.pool.alloc(rp.s.byteLength, names[0] + '.sr');
				this.gpu.write(w, 0, rp.w);
				this.gpu.write(sc, 0, rp.s);
				this.weightBytes += refSize(w) + refSize(sc);
				const lin: Linear = { fmt: 'q4a', N, K, G: pq.G, w, scales: sc, repack: { tn: lowBitTn!, wgX: 16 } };
				if (bias) lin.bias = await this.f32(bias);
				return lin;
			}
			if (wantEmuRepack(pq.fmt, pq.G, K)) {
				// Tile-interleave on the CPU and upload once: no GPU staging copy, and the same bytes as row-major.
				const words = new Uint32Array(wBytes / 4);
				const scales = new Float32Array(sBytes / 4);
				let wo = 0;
				let so = 0;
				for (let i = 0; i < names.length; i++) {
					const wb = await rawBytes(this.st, names[i]);
					const sb = await rawBytes(this.st, `${names[i]}_scale`);
					if (wb.byteLength !== shapes[i].wBytes) throw new Error(`${names[i]}: expected ${shapes[i].wBytes} weight bytes, got ${wb.byteLength}`);
					if (sb.byteLength !== shapes[i].sBytes) throw new Error(`${names[i]}_scale: expected ${shapes[i].sBytes} scale bytes, got ${sb.byteLength}`);
					new Uint8Array(words.buffer).set(wb, wo);
					new Uint8Array(scales.buffer).set(sb, so);
					wo += wb.byteLength;
					so += sb.byteLength;
					this.tick(wb.byteLength + sb.byteLength, names[i]);
				}
				const rp = repackQ8Cpu(words, scales, N, K, repack!.tn, repack!.wgX);
				const w = this.pool.alloc(rp.w.byteLength, names[0] + '.qr');
				const sc = this.pool.alloc(rp.s.byteLength, names[0] + '.sr');
				this.gpu.write(w, 0, rp.w);
				this.gpu.write(sc, 0, rp.s);
				this.weightBytes += refSize(w) + refSize(sc);
				const lin: Linear = { fmt: 'q8', N, K, G: 64, w, scales: sc, repack: { tn: repack!.tn, wgX: repack!.wgX, emu: true } };
				if (bias) lin.bias = await this.f32(bias);
				return lin;
			}
			// With the sdot repack these uploads are staging: the repacked copy is what stays resident.
			const doRepack = wantRepack(pq.fmt, pq.G, K);
			if (doRepack) await this.reserve([wBytes, sBytes]);
			const w = doRepack ? this.stage(wBytes, names[0] + '.q-raw') : this.pool.alloc(wBytes, names[0] + '.q');
			const sc = doRepack ? this.stage(sBytes, names[0] + '.s-raw') : this.pool.alloc(sBytes, names[0] + '.s');
			if (!doRepack) this.weightBytes += refSize(w) + refSize(sc);
			let wo = 0;
			let so = 0;
			for (let i = 0; i < names.length; i++) {
				const n = names[i];
				const wb = await rawBytes(this.st, n);
				const sb = await rawBytes(this.st, `${n}_scale`);
				if (wb.byteLength !== shapes[i].wBytes) {
					throw new Error(`${n}: expected ${shapes[i].wBytes} weight bytes, got ${wb.byteLength}`);
				}
				if (sb.byteLength !== shapes[i].sBytes) {
					throw new Error(`${n}_scale: expected ${shapes[i].sBytes} scale bytes, got ${sb.byteLength}`);
				}
				this.gpu.write(w, wo, wb);
				this.gpu.write(sc, so, sb);
				wo += wb.byteLength;
				so += sb.byteLength;
				this.tick(wb.byteLength + sb.byteLength, n);
			}
			if (doRepack) {
				const prog = new Program();
				lin = this.repackQ8(prog, names[0], w, sc, N, K, repack!);
				this.submit(prog);
				if (this.stagingBytes >= 32 * MB) await this.drain();
			} else {
				lin = { fmt: pq.fmt, N, K, G: pq.G, w, scales: sc };
			}
		} else {
			const lq: LinearQuant = fmtOverride
				? typeof fmtOverride === 'string'
					? { fmt: fmtOverride }
					: fmtOverride
				: this.policy.linear(names);
			let fmt: LinearFmt = lq.fmt;
			const K = infos[0].shape[1];
			const N = infos.reduce((a, t) => a + t.shape[0], 0);
			if (fmt !== 'bf16') {
				const q = fmt as QuantFmt;
				const G = lq.G ?? GROUP[q];
				const alignG = q === 'q8' ? 4 : q === 'q3a' ? 32 : 8;
				if (G <= 0 || G % alignG !== 0) throw new Error(`${names[0]}: group size G=${G} must be a positive multiple of ${alignG}`);
				if (K % G !== 0) fmt = 'bf16';
			}
			if (fmt === 'bf16') {
				const w = this.pool.alloc(N * K * 2, names[0]);
				this.weightBytes += refSize(w);
				let off = 0;
				for (let i = 0; i < names.length; i++) {
					const bytes = await rawBytes(this.st, names[i]);
					this.gpu.write(w, off, bytes);
					off += bytes.byteLength;
					this.tick(bytes.byteLength, names[i]);
				}
				lin = { fmt: 'bf16', N, K, w };
			} else {
				// Upload the bf16 bytes as-is, then quantise on the GPU.
				const q = fmt as QuantFmt;
				const G = lq.G ?? GROUP[q];
				const { wBytes, sBytes } = weightBytesFor(N, K, q, G);
				const doRepack = wantRepack(q, G, K);
				const doLowBit = wantLowBit(q, G, K);
				// Raw words that get repacked are staging too, in buffers of their own: the quantise pass
				// writes them while it reads `src` from the ring (see StagingRing). The rest stay in slabs.
				const raw = doRepack || doLowBit;
				await this.reserve([N * K * 2]);
				const src = this.stage(N * K * 2, 'q-staging');
				let off = 0;
				for (const n of names) {
					const bytes = await rawBytes(this.st, n);
					this.gpu.write(src, off, bytes);
					off += bytes.byteLength;
					this.tick(bytes.byteLength, n);
				}
				const w = raw ? this.stage(wBytes, names[0] + '.q-raw', true) : this.pool.alloc(wBytes, names[0] + '.q');
				const scales = raw ? this.stage(sBytes, names[0] + '.s-raw', true) : this.pool.alloc(sBytes, names[0] + '.s');
				const prog = new Program();
				this.ops.quantize(prog, src, w, scales, N * K, q, G);
				if (doRepack) {
					lin = this.repackQ8(prog, names[0], w, scales, N, K, repack!);
				} else if (doLowBit) {
					const rb = lowBitRepackBytes(N, K, G, lowBitTn!);
					const wr = this.pool.alloc(rb.wBytes, names[0] + '.qr');
					const sr = this.pool.alloc(rb.sBytes, names[0] + '.sr');
					this.weightBytes += refSize(wr) + refSize(sr);
					this.ops.repackLowBit(prog, w, scales, wr, sr, N, K, G, lowBitTn!);
					lin = { fmt: 'q4a', N, K, G, w: wr, scales: sr, repack: { tn: lowBitTn!, wgX: 16 } };
				} else {
					this.weightBytes += refSize(w) + refSize(scales);
					lin = { fmt: q, N, K, G, w, scales };
				}
				this.submit(prog);
				if (this.stagingBytes >= 32 * MB) await this.drain();
			}
		}
		if (bias) lin.bias = await this.f32(bias);
		return lin;
	}

	/** Make room in the ring for one program's staging uploads, draining first if they do not fit. */
	private async reserve(sizes: number[]): Promise<void> {
		if (!this.ring.fits(sizes)) await this.drain();
	}

	/**
	 * A staging buffer, freed by drain(): in the ring when it is under 4 MiB and only ever read by
	 * the GPU, else a buffer of its own. `gpuWrites` marks one a dispatch writes (a quantise output):
	 * the ring must never be bound writable, since the same dispatch reads its other inputs from it.
	 */
	private stage(bytes: number, label: string, gpuWrites = false): BufRef {
		if (!gpuWrites && !StagingRing.dedicated(bytes)) {
			const b = this.ring.alloc(bytes);
			this.stagingBytes += refSize(b);
			return b;
		}
		const b = this.gpu.buffer(bytes, label);
		this.staging.push(b);
		this.stagingBytes += b.size;
		return b;
	}

	async drain(): Promise<void> {
		await this.gpu.device.queue.onSubmittedWorkDone();
		for (const b of this.staging) this.gpu.release(b);
		this.staging = [];
		this.stagingBytes = 0;
		this.ring.reset();
	}

	/** Drain and give the ring back: loading is over. */
	async finish(): Promise<void> {
		await this.drain();
		this.ring.release();
	}

	releaseStaging(): void {
		for (const b of this.staging) this.gpu.release(b);
		this.staging = [];
		this.stagingBytes = 0;
		this.ring.release();
	}

	/**
	 * Queue the sdot tile repack of raw q8 (G = 64) words + scales onto `prog`, after any quantize
	 * pass already on it. The raw words are staging (see stage()); the repacked pair stays resident.
	 */
	private repackQ8(
		prog: Program,
		name: string,
		wRaw: BufRef,
		sRaw: BufRef,
		N: number,
		K: number,
		repack: { tn: number; wgX: number; emu?: boolean }
	): Linear {
		const tileN = repack.tn * repack.wgX;
		const nTiles = Math.ceil(N / tileN);
		const w = this.pool.alloc(nTiles * (K / 16) * tileN * 16, name + '.qr');
		const scales = this.pool.alloc(nTiles * (K / 64) * tileN * 4, name + '.sr');
		this.weightBytes += refSize(w) + refSize(scales);
		this.ops.repackQ8(prog, wRaw, sRaw, w, scales, N, K, repack.tn, repack.wgX);
		return { fmt: 'q8', N, K, G: 64, w, scales, repack };
	}

	private submit(prog: Program): void {
		const enc = this.gpu.device.createCommandEncoder();
		const pass = enc.beginComputePass();
		prog.encode(pass);
		pass.end();
		this.gpu.device.queue.submit([enc.finish()]);
	}

	async stack(
		prefix: string,
		cfg: StackCfg,
		kvh: number,
		eps: number,
		nLayers = cfg.num_layers,
		repackMode: 'none' | 'encoder' | 'decoder' | 'emu' = 'none',
		lowBitRepack = false
	): Promise<Stack> {
		const layers: Layer[] = [];
		const rep16 = repackMode === 'emu' ? { tn: 4, wgX: 16, emu: true } : repackMode !== 'none' ? { tn: 4, wgX: 16 } : undefined;
		const repGu = repackMode === 'decoder' ? { tn: 4, wgX: 8 } : rep16;
		// Columns per thread of the direct q4a kernel's tile layout (measured on Mali-G78 at M = 88).
		const lb = (tn: number) => (lowBitRepack ? tn : undefined);
		for (let i = 0; i < nLayers; i++) {
			const p = `${prefix}.layers.${i}`;
			layers.push({
				ln1: await this.f32(`${p}.input_layernorm.weight`),
				ln2: await this.f32(`${p}.post_attention_layernorm.weight`),
				qkv: await this.linear([`${p}.self_attn.q_proj.weight`, `${p}.self_attn.k_proj.weight`, `${p}.self_attn.v_proj.weight`], undefined, undefined, rep16, lb(4)),
				o: await this.linear([`${p}.self_attn.o_proj.weight`], undefined, undefined, rep16, lb(2)),
				gu: await this.linear([`${p}.mlp.gate_proj.weight`, `${p}.mlp.up_proj.weight`], undefined, undefined, repGu, lb(4)),
				down: await this.linear([`${p}.mlp.down_proj.weight`], undefined, undefined, rep16, lb(4))
			});
		}
		return {
			layers,
			norm: await this.f32(`${prefix}.norm.weight`),
			hidden: cfg.hidden_size,
			inter: cfg.intermediate_size,
			heads: cfg.num_heads,
			kvh,
			eps
		};
	}
}

export interface VoicePrefix {
	len: number;
	/** f32 [layers][kvh][len][128] */
	bk: Float32Array;
	bv: Float32Array;
	rk: Float32Array;
	rv: Float32Array;
	/** Speaker timbre reference vector in patch space [feat_dim]. */
	vec?: Float32Array;
}

/** The acoustic model (everything except the vocoder), resident on the GPU. */
export class AcousticModel {
	readonly cfg: CaramelConfig;
	readonly gpu: Gpu;
	readonly ops: Ops;
	readonly format: WeightFormat;
	readonly policy: QuantPolicy;
	private _weightBytes = 0;
	get weightBytes(): number {
		return this._weightBytes;
	}
	base!: Stack;
	residual!: Stack;
	encoder!: Stack;
	decoder!: Stack;
	enc = {} as { inProj: Linear; special: GPUBuffer };
	est = {} as { inProj: Linear; condProj: Linear; outProj: Linear; t1: Linear; t2: Linear; dt1: Linear; dt2: Linear };
	fsqIn!: Linear;
	fsqOut!: Linear;
	encToLm!: Linear;
	lmToDit!: Linear;
	resToDit!: Linear;
	fusion!: Linear;
	stopProj!: Linear;
	stopHead!: Linear;
	localRope!: Rope;
	private st: SafeTensors;
	voices = new Map<string, VoicePrefix>();

	private constructor(gpu: Gpu, ops: Ops, cfg: CaramelConfig, st: SafeTensors, format: WeightFormat, policy: QuantPolicy) {
		this.gpu = gpu;
		this.ops = ops;
		this.cfg = cfg;
		this.st = st;
		this.format = format;
		this.policy = policy;
	}

	static async load(
		gpu: Gpu,
		ops: Ops,
		cfg: CaramelConfig,
		model: SafeTensors,
		voices: SafeTensors,
		format: WeightFormat = 'bf16',
		progress?: LoadProgress,
		signal?: AbortSignal,
		policy?: QuantPolicy,
		q8Mode: Q8Mode = ops.q8Mode
	): Promise<AcousticModel> {
		const effectivePolicy = policy ?? policyForFormat(format);
		const m = new AcousticModel(gpu, ops, cfg, model, format, effectivePolicy);
		const L = new Loader(gpu, ops, model, effectivePolicy, progress, signal);
		const b = cfg.backbone;
		const kvh = b.num_kv_heads;
		// sdot tile repack for the encoder/decoder stacks. Loader.linear applies it only to layers that
		// end up q8 (G = 64), so it covers uniform q8 and the q8 layers of the mixed presets alike.
		const doSdotRepack = q8Mode === 'sdot' && gpu.sdot && gpu.subgroups;
		try {
			m.base = await L.stack('base_lm', b, kvh, b.rms_eps);
			m.residual = await L.stack('residual_lm', b, kvh, b.rms_eps, b.residual_layers);
			m.encoder = await L.stack('feat_encoder.encoder', cfg.encoder, kvh, b.rms_eps, cfg.encoder.num_layers, doSdotRepack ? 'encoder' : 'none');
			// The flow decoder always runs at M >= 8 (never the M = 1 GEMV), so its q4a layers can take the
			// tile layout of the direct low-bit kernel.
			// With q8F16Emu (PowerVR) its q8 layers take q8F16EmuWGSL's tile layout instead of row-major.
			m.decoder = await L.stack(
				'feat_decoder.estimator.decoder',
				cfg.flow,
				kvh,
				b.rms_eps,
				cfg.flow.num_layers,
				doSdotRepack ? 'decoder' : ops.q8F16Emu ? 'emu' : 'none',
				ops.lowBit === 'direct'
			);
			// Small projections stay bf16 by default: they are a tiny share of the bytes.
			const smallFmt = effectivePolicy.small ?? { fmt: 'bf16' as const };
			const small = (names: string[], bias?: string) => L.linear(names, bias, smallFmt);
			m.enc = {
				inProj: await small(['feat_encoder.in_proj.weight'], 'feat_encoder.in_proj.bias'),
				special: await L.f32('feat_encoder.special_token')
			};
			const e = 'feat_decoder.estimator';
			m.est = {
				inProj: await small([`${e}.in_proj.weight`], `${e}.in_proj.bias`),
				condProj: await small([`${e}.cond_proj.weight`], `${e}.cond_proj.bias`),
				outProj: await small([`${e}.out_proj.weight`], `${e}.out_proj.bias`),
				t1: await small([`${e}.time_mlp.linear_1.weight`], `${e}.time_mlp.linear_1.bias`),
				t2: await small([`${e}.time_mlp.linear_2.weight`], `${e}.time_mlp.linear_2.bias`),
				dt1: await small([`${e}.delta_time_mlp.linear_1.weight`], `${e}.delta_time_mlp.linear_1.bias`),
				dt2: await small([`${e}.delta_time_mlp.linear_2.weight`], `${e}.delta_time_mlp.linear_2.bias`)
			};
			m.fsqIn = await small(['fsq_layer.in_proj.weight'], 'fsq_layer.in_proj.bias');
			m.fsqOut = await small(['fsq_layer.out_proj.weight'], 'fsq_layer.out_proj.bias');
			m.encToLm = await L.linear(['enc_to_lm_proj.weight'], 'enc_to_lm_proj.bias');
			m.lmToDit = await small(['lm_to_dit_proj.weight'], 'lm_to_dit_proj.bias');
			m.resToDit = await small(['res_to_dit_proj.weight'], 'res_to_dit_proj.bias');
			m.fusion = await L.linear(['fusion_concat_proj.weight'], 'fusion_concat_proj.bias');
			m.stopProj = await L.linear(['stop_proj.weight'], 'stop_proj.bias');
			m.stopHead = await small(['stop_head.weight']);
			await L.finish();
			m._weightBytes = L.weightBytes;
		} catch (e) {
			L.releaseStaging();
			throw e;
		}

		const loc = ropeTables(cfg.flow.head_dim, b.rope_theta, b.max_pos, b.rope_orig_max_pos, b.rope_short_factor, b.rope_long_factor, 64);
		m.localRope = { cos: gpu.upload(loc.cos, 'loc_cos'), sin: gpu.upload(loc.sin, 'loc_sin') };

		for (const name of new Set([...voices.tensors.keys()].map((k) => k.split('.')[0]))) {
			if (!voices.tensors.has(`${name}.bk`)) continue;
			m.voices.set(name, {
				len: info(voices, `${name}.bk`).shape[3],
				bk: await readF32(voices, `${name}.bk`),
				bv: await readF32(voices, `${name}.bv`),
				rk: await readF32(voices, `${name}.rk`),
				rv: await readF32(voices, `${name}.rv`),
				vec: voices.tensors.has(`${name}.vec`) ? await readF32(voices, `${name}.vec`) : undefined
			});
		}
		return m;
	}

	/** Embedding rows for token ids, read from the checkpoint on demand (the table stays off the GPU). */
	async embed(ids: number[]): Promise<Float32Array> {
		const t = info(this.st, 'base_lm.embed_tokens.weight');
		const H = t.shape[1];
		const out = new Float32Array(ids.length * H);
		for (let i = 0; i < ids.length; i++) {
			const bytes = await this.st.source.read(t.begin + ids[i] * H * 2, H * 2);
			const row = bf16ToF32(new Uint16Array(new Uint8Array(bytes).buffer, 0, H));
			out.set(row, i * H);
		}
		return out;
	}

	scratch(st: Stack, M: number, scoreSlots: number): StackScratch {
		const g = this.gpu;
		const qkvDim = (st.heads + 2 * st.kvh) * 128;
		return {
			hn: g.f32(M * st.hidden, 'hn'),
			qkv: g.f32(M * qkvDim, 'qkv'),
			attn: g.f32(M * st.heads * 128, 'attn'),
			scores: g.f32(scoreSlots, 'scores'),
			gu: g.f32(M * 2 * st.inter, 'gu'),
			act: g.f32(M * st.inter, 'act')
		};
	}

	/**
	 * Record a transformer stack on the residual stream x (M = B * L rows, updated in place);
	 * the final norm of the first `normRows` rows goes to `out`.
	 */
	recordStack(
		prog: Program,
		st: Stack,
		x: View,
		out: View,
		sc: StackScratch,
		a: {
			B: number;
			L: number;
			rope: Rope | null;
			ropePos: Pos;
			causal: boolean;
			past: number;
			normRows?: number;
			pruneLast?: { start: number; count: number };
			kv?: { caches: { k: BufRef; v: BufRef }[]; len: number; pos: Pos; S: number };
		}
	): void {
		const ops = this.ops;
		const M = a.B * a.L;
		const H = st.heads;
		const qDim = H * 128;
		const qkvDim = qDim + 2 * st.kvh * 128;
		const hn = view(sc.hn, st.hidden);
		const qkv = view(sc.qkv, qkvDim);
		const attn = view(sc.attn, qDim);
		let finalX = x;
		let finalM = a.normRows ?? M;
		for (let li = 0; li < st.layers.length; li++) {
			const ly = st.layers[li];
			ops.normLinear(prog, x, ly.ln1, hn, ly.qkv, qkv, M, st.hidden, st.eps, { label: 'qkv' });
			if (a.rope) ops.rope(prog, qkv, M, a.L, H + st.kvh, a.rope, a.ropePos);
			const prune = a.pruneLast && !a.kv && li === st.layers.length - 1 ? a.pruneLast : null;
			if (prune) {
				const Mp = a.B * prune.count;
				ops.attention(prog, {
					qkv: { buf: qkv.buf, stride: qkv.stride, off: prune.start * qkv.stride },
					out: attn,
					scores: sc.scores,
					B: a.B,
					L: prune.count,
					H,
					kvh: st.kvh,
					S: a.L,
					causal: a.causal,
					past: 0,
					usePos: false,
					qBatchStride: a.L * qkv.stride
				});
				const xp = view(sc.qkv, st.hidden);
				ops.copy(
					prog,
					{ buf: x.buf, stride: a.L * x.stride, off: x.off + prune.start * x.stride },
					{ buf: xp.buf, stride: prune.count * st.hidden, off: 0 },
					a.B,
					prune.count * st.hidden
				);
				ops.linear(prog, attn, ly.o, xp, Mp, { acc: true, label: 'o_proj' });
				ops.normLinear(prog, xp, ly.ln2, hn, ly.gu, view(sc.gu, 2 * st.inter), Mp, st.hidden, st.eps, { label: 'gate_up' });
				ops.siluMulLinear(prog, sc.gu, sc.act, ly.down, xp, Mp, st.inter, { acc: true, label: 'down' });
				finalX = xp;
				finalM = Mp;
				break;
			}
			if (a.kv) {
				const cache = a.kv.caches[li];
				ops.kvWrite(prog, qkv, a.B, a.L, qDim, st.kvh, cache, a.kv.len, a.kv.pos);
				ops.attention(prog, {
					qkv, out: attn, scores: sc.scores, B: a.B, L: a.L, H, kvh: st.kvh, S: a.kv.S,
					causal: a.causal, past: a.past, usePos: a.kv.pos === 'buf', cache: { ...cache, len: a.kv.len }
				});
			} else {
				ops.attention(prog, {
					qkv, out: attn, scores: sc.scores, B: a.B, L: a.L, H, kvh: st.kvh, S: a.L,
					causal: a.causal, past: 0, usePos: false
				});
			}
			ops.linear(prog, attn, ly.o, x, M, { acc: true, label: 'o_proj' });
			ops.normLinear(prog, x, ly.ln2, hn, ly.gu, view(sc.gu, 2 * st.inter), M, st.hidden, st.eps, { label: 'gate_up' });
			ops.siluMulLinear(prog, sc.gu, sc.act, ly.down, x, M, st.inter, { acc: true, label: 'down' });
		}
		ops.rmsnorm(prog, finalX, st.norm, out, finalM, st.hidden, st.eps);
	}

	/** Generation limits exactly as CaramelEngine._prepare_prefix computes them. */
	limits(nTextIds: number, voice: string) {
		const ref = this.voice(voice).len;
		const prefixLen = ref + nTextIds;
		let cap = Math.min(4096, 6 * (nTextIds - 1) + 10);
		let cacheLen = 512;
		while (cacheLen < prefixLen + cap + 4) cacheLen *= 2;
		cacheLen = Math.min(cacheLen, this.cfg.max_length);
		cap = Math.min(cap, Math.max(1, cacheLen - prefixLen - 1));
		return { ref, prefixLen, cap, cacheLen };
	}

	voice(name: string): VoicePrefix {
		const v = this.voices.get(name);
		if (!v) throw new Error(`Unknown voice ${name}. Choose from: ${[...this.voices.keys()].join(', ')}`);
		return v;
	}
}

/**
 * Everything one utterance needs on the GPU for a given KV-cache length and step count:
 * caches, per-patch state, and the recorded per-patch program. Reused across utterances
 * with the same (cacheLen, steps).
 */
export class Generator {
	readonly m: AcousticModel;
	readonly cacheLen: number;
	readonly steps: number;
	readonly batchSize: number;
	readonly l11Prune: boolean;
	readonly maxPatches: number;
	readonly baseCaches: { k: BufRef; v: BufRef }[];
	readonly resCaches: { k: BufRef; v: BufRef }[];
	/** RoPE tables for positions [0, cacheLen): the only positions this generator's lines reach. */
	readonly lmRope: Rope;
	readonly lmH: GPUBuffer;
	readonly resH: GPUBuffer;
	readonly x: GPUBuffer;
	readonly prefixCond: GPUBuffer;
	readonly patches: GPUBuffer;
	readonly noise: GPUBuffer;
	readonly stopFlags: GPUBuffer;
	readonly tEmbs: GPUBuffer;
	readonly schedule: ReturnType<typeof guidanceSchedule>;
	readonly scheduleName: ScheduleName;
	/** Stop flag + all flow steps for one patch; leaves the patch in x, patches[i], prefix_cond. */
	readonly flowProgram: Program;
	/** AR step: encode x, advance both LMs, update lm_h / res_h. */
	readonly arProgram: Program;
	private arena: UniformArena;
	private ownedBufs: GPUBuffer[] = [];
	private tablesReady = false;

	constructor(
		m: AcousticModel,
		cacheLen: number,
		steps: number,
		scheduleName: ScheduleName = 'cosine125_180',
		batchSize = 1,
		l11Prune = true
	) {
		const g = m.gpu;
		const c = m.cfg;
		const b = c.backbone;
		const B = Math.max(1, Math.min(4, Math.floor(batchSize)));
		this.m = m;
		this.cacheLen = cacheLen;
		this.steps = steps;
		this.batchSize = B;
		this.l11Prune = l11Prune;
		this.maxPatches = Math.min(4096, cacheLen);
		this.arena = new UniformArena(g);
		const track = (buf: GPUBuffer) => {
			this.ownedBufs.push(buf);
			return buf;
		};
		try {
			// All K/V caches share as few allocations as possible (one, up to maxBufferSize), so a
			// generator's caches go back to the system whole when it is destroyed. Only kv_write
			// (writing K and V) and attention (reading one, writing other buffers) bind them, so no
			// dispatch binds this memory both read-only and writable.
			const kvBytes = B * b.num_kv_heads * cacheLen * 128 * 4;
			const nCaches = 2 * (b.num_layers + b.residual_layers);
			const perArena = Math.max(1, Math.floor(g.device.limits.maxBufferSize / kvBytes));
			const caches: BufRef[] = [];
			for (let i0 = 0; i0 < nCaches; i0 += perArena) {
				const n = Math.min(perArena, nCaches - i0);
				const arena = track(g.buffer(n * kvBytes, `kv${i0 / perArena}`));
				for (let i = 0; i < n; i++) caches.push({ buffer: arena, offset: i * kvBytes, size: kvBytes });
			}
			const mk = (n: number, first: number) =>
				Array.from({ length: n }, (_, i) => ({ k: caches[first + 2 * i], v: caches[first + 2 * i + 1] }));
			this.baseCaches = mk(b.num_layers, 0);
			this.resCaches = mk(b.residual_layers, 2 * b.num_layers);
			// Each position's values are computed on their own, so this table equals the first
			// cacheLen rows of a max_length one.
			const lm = ropeTables(b.head_dim, b.rope_theta, b.max_pos, b.rope_orig_max_pos, b.rope_short_factor, b.rope_long_factor, cacheLen);
			this.lmRope = { cos: track(g.upload(lm.cos, 'lm_cos')), sin: track(g.upload(lm.sin, 'lm_sin')) };
			const H = b.hidden_size;
			const P = c.patch_size * c.feat_dim;
			this.lmH = track(g.f32(B * H, 'lm_h'));
			this.resH = track(g.f32(B * H, 'res_h'));
			this.x = track(g.f32(B * P, 'x'));
			this.prefixCond = track(g.f32(B * P, 'prefix_cond'));
			this.patches = track(g.f32(this.maxPatches * B * P, 'patches'));
			this.noise = track(g.f32(this.maxPatches * B * P, 'noise'));
			this.stopFlags = track(g.f32(this.maxPatches * B, 'stop'));
			this.tEmbs = track(g.f32(steps * c.flow.hidden_size, 't_embs'));
			this.schedule = guidanceSchedule(steps, scheduleName);
			this.scheduleName = scheduleName;
			[this.flowProgram, this.arProgram] = m.ops.withArena(this.arena, () => this.recordPatch(track));
		} catch (e) {
			this.destroy();
			throw e;
		}
	}

	destroy(): void {
		for (const b of this.ownedBufs) this.m.gpu.release(b);
		this.ownedBufs = [];
		this.arena.destroy();
	}

	/** Time-embedding table (time_mlp(sin_emb(t_j)) + delta_time_mlp(sin_emb(0))). */
	async buildTables(): Promise<void> {
		if (this.tablesReady) return;
		const m = this.m;
		const g = m.gpu;
		const D = m.cfg.flow.hidden_size;
		const n = this.steps;
		const sin = new Float32Array((n + 1) * D);
		for (let j = 0; j < n; j++) sin.set(sinEmb(D, this.schedule.t[j]), j * D);
		sin.set(sinEmb(D, 0), n * D);
		const sinBuf = g.upload(sin, 'sin_emb');
		const h = g.f32((n + 1) * D, 'temb_h');
		const dt0 = g.f32(D, 'dt0');
		const arena = new UniformArena(g);
		const prog = new Program();
		const ops = m.ops;
		ops.withArena(arena, () => {
			ops.linear(prog, rows(view(sinBuf, D), n), m.est.dt1, rows(view(h, D), n), 1, { act: 'silu' });
			ops.linear(prog, rows(view(h, D), n), m.est.dt2, view(dt0, D), 1);
			ops.copy(prog, view(dt0, 0), view(this.tEmbs, D), n, D); // broadcast dt0 to every row
			ops.linear(prog, view(sinBuf, D), m.est.t1, view(h, D), n, { act: 'silu' });
			ops.linear(prog, view(h, D), m.est.t2, view(this.tEmbs, D), n, { acc: true });
		});
		try {
			await prog.run(g);
		} finally {
			g.release(sinBuf);
			g.release(h);
			g.release(dt0);
			arena.destroy();
		}
		this.tablesReady = true;
	}

	private recordPatch(track: (b: GPUBuffer) => GPUBuffer): [Program, Program] {
		const m = this.m;
		const ops = m.ops;
		const g = m.gpu;
		const c = m.cfg;
		const b = c.backbone;
		const B = this.batchSize;
		const H = b.hidden_size;
		const D = c.flow.hidden_size;
		const F = c.feat_dim;
		const P = c.patch_size; // rows of a patch
		let prog = new Program();
		const trackScratch = (sc: StackScratch) => {
			for (const buf of Object.values(sc)) track(buf);
			return sc;
		};

		// ---- 1. stop flag from the lm_h that conditions this patch ----
		const stopTmp = track(g.f32(B * H, 'stop_tmp'));
		const logits = track(g.f32(Math.max(4, B * 2), 'stop_logits'));
		ops.linear(prog, view(this.lmH, H), m.stopProj, view(stopTmp, H), B, { act: 'silu', label: 'stop_proj' });
		ops.linear(prog, view(stopTmp, H), m.stopHead, view(logits, 2), B, { label: 'stop_head' });
		ops.stop(prog, logits, this.stopFlags, B);

		// ---- 2. flow matching: 11 tokens per sequence, B cond + B uncond ----
		const SEQ = 2 + 1 + P + P; // mu(2), t, cond(4), x(4)
		const ctx = track(g.f32(2 * B * SEQ * D, 'flow_ctx'));
		const seq = track(g.f32(2 * B * SEQ * D, 'flow_seq'));
		const normed = track(g.f32(2 * B * SEQ * D, 'flow_norm'));
		const vel = track(g.f32(2 * B * SEQ * F, 'vel'));
		const condTmp = track(g.f32(B * P * D, 'cond_tmp'));
		const inTmp = track(g.f32(B * P * D, 'in_tmp'));
		const fsc = trackScratch(m.scratch(m.decoder, 2 * B * SEQ, 2 * B * m.decoder.heads * SEQ * SEQ));
		const ctxV = view(ctx, D);
		ops.linear(prog, view(this.lmH, H), m.lmToDit, { buf: ctx, stride: SEQ * D, off: 0 }, B, { label: 'lm_to_dit' });
		ops.linear(prog, view(this.resH, H), m.resToDit, { buf: ctx, stride: SEQ * D, off: D }, B, { label: 'res_to_dit' });
		ops.linear(prog, view(this.prefixCond, F), m.est.condProj, view(condTmp, D), B * P, { label: 'cond_proj' });
		ops.copy(prog, { buf: condTmp, stride: P * D, off: 0 }, { buf: ctx, stride: SEQ * D, off: 3 * D }, B, P * D);
		ops.copy(prog, { buf: condTmp, stride: P * D, off: 0 }, { buf: ctx, stride: SEQ * D, off: (B * SEQ + 3) * D }, B, P * D);
		ops.copy(prog, view(this.noise, 0), view(this.x, 0), 1, B * P * F, { sm: B * P * F });

		const seqV = view(seq, D);
		const { w, dts, zero } = this.schedule;
		for (let j = zero; j < this.steps; j++) {
			ops.copy(prog, ctxV, seqV, 2 * B * SEQ, D);
			ops.copy(prog, { buf: this.tEmbs, stride: 0, off: j * D }, { buf: seq, stride: SEQ * D, off: 2 * D }, 2 * B, D);
			ops.linear(prog, view(this.x, F), m.est.inProj, view(inTmp, D), B * P, { label: 'flow_in' });
			ops.copy(prog, { buf: inTmp, stride: P * D, off: 0 }, { buf: seq, stride: SEQ * D, off: (3 + P) * D }, B, P * D);
			ops.copy(prog, { buf: inTmp, stride: P * D, off: 0 }, { buf: seq, stride: SEQ * D, off: (B * SEQ + 3 + P) * D }, B, P * D);
			m.recordStack(prog, m.decoder, seqV, view(normed, D), fsc, {
				B: 2 * B,
				L: SEQ,
				rope: m.localRope,
				ropePos: 0,
				causal: false,
				past: 0,
				pruneLast: this.l11Prune ? { start: 3 + P, count: P } : undefined
			});
			if (this.l11Prune) {
				ops.linear(prog, view(normed, D), m.est.outProj, view(vel, F), 2 * B * P, { label: 'flow_out' });
				ops.guidance(prog, vel, this.x, 0, B * P, w[j], dts[j], B, P);
			} else {
				ops.linear(prog, view(normed, D), m.est.outProj, view(vel, F), 2 * B * SEQ, { label: 'flow_out' });
				ops.guidance(prog, vel, this.x, 3 + P, B * SEQ + 3 + P, w[j], dts[j], B, SEQ);
			}
		}
		ops.copy(prog, view(this.x, 0), view(this.patches, 0), 1, B * P * F, { dm: B * P * F });
		ops.copy(prog, view(this.x, 0), view(this.prefixCond, 0), 1, B * P * F);
		const flowProg = prog;
		prog = new Program();

		// ---- 3. AR step: encode the patch, advance base LM, FSQ, fuse, advance residual LM ----
		const E = c.encoder.hidden_size;
		const encSeq = track(g.f32(B * (P + 1) * E, 'enc_seq'));
		const encInTmp = track(g.f32(B * P * E, 'enc_in_tmp'));
		const encNorm = track(g.f32(B * (P + 1) * E, 'enc_norm'));
		const esc = trackScratch(m.scratch(m.encoder, B * (P + 1), B * m.encoder.heads * (P + 1) * (P + 1)));
		ops.copy(prog, view(m.enc.special, 0), { buf: encSeq, stride: (P + 1) * E, off: 0 }, B, E);
		ops.linear(prog, view(this.x, F), m.enc.inProj, view(encInTmp, E), B * P, { label: 'enc_in' });
		ops.copy(prog, { buf: encInTmp, stride: P * E, off: 0 }, { buf: encSeq, stride: (P + 1) * E, off: E }, B, P * E);
		m.recordStack(prog, m.encoder, view(encSeq, E), view(encNorm, E), esc, {
			B,
			L: P + 1,
			rope: m.localRope,
			ropePos: 0,
			causal: false,
			past: 0,
			normRows: B === 1 ? 1 : B * (P + 1),
			pruneLast: this.l11Prune ? { start: 0, count: 1 } : undefined
		});
		const cat = track(g.f32(B * 2 * H, 'cat'));
		ops.linear(
			prog,
			{ buf: encNorm, stride: this.l11Prune ? E : (P + 1) * E, off: 0 },
			m.encToLm,
			cols(view(cat, 2 * H), H),
			B,
			{ label: 'enc_to_lm' }
		);

		const bx = track(g.f32(B * H, 'bx'));
		const bnorm = track(g.f32(B * H, 'bnorm'));
		const bsc = trackScratch(m.scratch(m.base, B, B * m.base.heads * this.cacheLen));
		ops.copy(prog, cols(view(cat, 2 * H), H), view(bx, H), B, H);
		m.recordStack(prog, m.base, view(bx, H), view(bnorm, H), bsc, {
			B, L: 1, rope: this.lmRope, ropePos: 'buf', causal: false, past: 0,
			kv: { caches: this.baseCaches, len: this.cacheLen, pos: 'buf', S: this.cacheLen }
		});
		const fsqTmp = track(g.f32(B * c.fsq_dim, 'fsq'));
		ops.linear(prog, view(bnorm, H), m.fsqIn, view(fsqTmp, c.fsq_dim), B, { act: 'fsq', fsqScale: c.fsq_scale, label: 'fsq_in' });
		ops.linear(prog, view(fsqTmp, c.fsq_dim), m.fsqOut, view(this.lmH, H), B, { label: 'fsq_out' });
		ops.copy(prog, view(this.lmH, H), view(cat, 2 * H), B, H);

		const rx = track(g.f32(B * H, 'rx'));
		const resRope = b.residual_no_rope ? null : this.lmRope;
		ops.linear(prog, view(cat, 2 * H), m.fusion, view(rx, H), B, { label: 'fusion' });
		m.recordStack(prog, m.residual, view(rx, H), view(this.resH, H), bsc, {
			B, L: 1, rope: resRope, ropePos: resRope ? 'buf' : 0, causal: false, past: 0,
			kv: { caches: this.resCaches, len: this.cacheLen, pos: 'buf', S: this.cacheLen }
		});
		return [flowProg, prog];
	}

	/**
	 * Prefill for a line: voice KV prefix + text through both LMs. Leaves lm_h/res_h and the
	 * caches ready for patch 0. Returns the (normed) outputs for inspection.
	 */
	async prefill(textIds: number[], voice: string): Promise<{ encOut: GPUBuffer; resOut: GPUBuffer; L: number }> {
		const m = this.m;
		const g = m.gpu;
		const ops = m.ops;
		const b = m.cfg.backbone;
		const H = b.hidden_size;
		const v = m.voice(voice);
		const L = textIds.length;
		const ref = v.len;
		if (ref + L + 1 > this.cacheLen) throw new Error('text too long for the KV cache');

		// Voice prefix KV into cache rows [0, ref).
		const kvh = b.num_kv_heads;
		const put = (caches: { k: BufRef; v: BufRef }[], kk: Float32Array, vv: Float32Array) => {
			caches.forEach((cch, li) => {
				for (let h = 0; h < kvh; h++) {
					const src = (li * kvh + h) * ref * 128;
					const dst = h * this.cacheLen * 128 * 4;
					g.write(cch.k, dst, kk.subarray(src, src + ref * 128));
					g.write(cch.v, dst, vv.subarray(src, src + ref * 128));
				}
			});
		};
		put(this.baseCaches, v.bk, v.bv);
		put(this.resCaches, v.rk, v.rv);

		const emb = await m.embed(textIds);
		const encOut = g.f32(L * 2 * H, 'enc_out'); // [L, 2H]: enc_out | zeros (fusion input)
		const resOut = g.f32(L * H, 'res_out');
		try {
			// Chunk long prompts so attention scores stay well below maxStorageBufferBindingSize.
			const maxStorage = g.device.limits.maxStorageBufferBindingSize;
			const maxChunk = Math.max(1, Math.min(256, Math.floor((maxStorage * 0.75) / (m.base.heads * (ref + L) * 4))));
			const resRope = b.residual_no_rope ? null : this.lmRope;

			for (let off = 0; off < L; off += maxChunk) {
				const c = Math.min(maxChunk, L - off);
				const pos = ref + off;
				const S = pos + c;
				const px = g.upload(emb.subarray(off * H, (off + c) * H), 'prefill_x');
				const resIn = g.f32(c * H, 'res_in');
				const sc = m.scratch(m.base, c, m.base.heads * c * S);
				const arena = new UniformArena(g);
				const prog = new Program();
				const encChunk = rows(view(encOut, 2 * H), off);
				const resChunk = rows(view(resOut, H), off);
				ops.withArena(arena, () => {
					m.recordStack(prog, m.base, view(px, H), encChunk, sc, {
						B: 1, L: c, rope: this.lmRope, ropePos: pos, causal: true, past: pos,
						kv: { caches: this.baseCaches, len: this.cacheLen, pos, S }
					});
					ops.linear(prog, encChunk, m.fusion, view(resIn, H), c, { label: 'fusion' });
					m.recordStack(prog, m.residual, view(resIn, H), resChunk, sc, {
						B: 1, L: c, rope: resRope, ropePos: resRope ? pos : 0, causal: true, past: pos,
						kv: { caches: this.resCaches, len: this.cacheLen, pos, S }
					});
					if (off + c === L) {
						ops.copy(prog, { buf: encOut, stride: 0, off: (L - 1) * 2 * H }, view(this.lmH, H), this.batchSize, H);
						ops.copy(prog, { buf: resOut, stride: 0, off: (L - 1) * H }, view(this.resH, H), this.batchSize, H);
					}
				});
				try {
					await prog.run(g);
				} finally {
					for (const buf of Object.values(sc)) g.release(buf);
					g.release(px);
					g.release(resIn);
					arena.destroy();
				}
			}
			if (this.batchSize > 1) {
				// Replicate batch slot 0's prefix KV into slots 1..batchSize-1 via a staging slice
				// (WebGPU forbids copyBufferToBuffer with identical source and destination buffers).
				const sliceBytes = kvh * this.cacheLen * 128 * 4;
				const tmp = g.buffer(sliceBytes, 'kv_bcast');
				try {
					const enc = g.device.createCommandEncoder();
					for (const caches of [this.baseCaches, this.resCaches]) {
						for (const cch of caches) {
							for (const ref of [cch.k, cch.v]) {
								const buf = refBuffer(ref);
								const at = refOffset(ref);
								enc.copyBufferToBuffer(buf, at, tmp, 0, sliceBytes);
								for (let bi = 1; bi < this.batchSize; bi++) {
									enc.copyBufferToBuffer(tmp, 0, buf, at + bi * sliceBytes, sliceBytes);
								}
							}
						}
					}
					g.device.queue.submit([enc.finish()]);
					await g.device.queue.onSubmittedWorkDone();
				} finally {
					g.release(tmp);
				}
			}
			// prefix_cond starts as zeros.
			g.write(this.prefixCond, 0, new Float32Array(this.batchSize * m.cfg.patch_size * m.cfg.feat_dim));
			return { encOut, resOut, L };
		} catch (e) {
			g.release(encOut);
			g.release(resOut);
			throw e;
		}
	}

	setNoise(noise: Float32Array): void {
		this.m.gpu.write(this.noise, 0, noise);
	}
}
