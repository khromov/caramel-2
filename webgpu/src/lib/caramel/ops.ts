import { Gpu, Program, UniformArena, view, type BufRef, type Grid, type LowBitMode, type PerfOpts, type Q8Mode, type View, type VocMode } from './gpu';
import * as K from './kernels';
import type { QuantFmt } from './quant';
import * as KF from './kernels_fast';

export type LinearFmt = K.WFmt | 'f16';

/** A linear layer y = x W^T (+ b). W is [N, K] in one of the supported formats. */
export interface Linear {
	fmt: LinearFmt;
	N: number;
	K: number;
	/** Weights: a buffer of their own, or a range of a shared slab (SlabPool). */
	w: BufRef;
	/** Per-group scales for q8/q4 (f32) or packed 2xf16 (scale, min) for q4a/q3a, [N, K / G]. */
	scales?: BufRef;
	G?: number;
	/** f32 bias [N]. */
	bias?: BufRef;
	/** Set when W (and scales) were repacked into coalesced [ceil(N, tn*wgX), ..., tn, wgX] layout. */
	repack?: { tn: number; wgX: number };
}

export interface Rope {
	cos: GPUBuffer;
	sin: GPUBuffer;
}

/** Position source: a constant, or posbuf[0] (the AR position written once per patch). */
export type Pos = number | 'buf';

const ceil = (a: number, b: number) => Math.ceil(a / b);

function grid1(n: number, per: number): Grid {
	const g = ceil(n, per);
	return g <= 65535 ? [g, 1, 1] : [65535, ceil(g, 65535), 1];
}

/**
 * Records ops into Programs. Owns the uniform arena and the per-patch position buffer
 * POS = [ar_position, patch_index] that position-dependent kernels read.
 */
export class Ops {
	readonly gpu: Gpu;
	arena: UniformArena;
	readonly pos: GPUBuffer;
	readonly vocMode: VocMode;
	readonly q8Mode: Q8Mode;
	readonly lowBit: LowBitMode;
	/** bf16 linears that would run tiledWGSL run directF32WGSL instead (bit-identical; see PerfOpts.bf16Direct). */
	readonly bf16Direct: boolean;
	/** q8 linears that would run tiledWGSL (M <= 32) run directF32WGSL instead (bit-identical; see PerfOpts.q8Direct). */
	readonly q8Direct: boolean;
	/** Attention over <= 32 keys without a KV cache uses attnPvSmallWGSL (bit-identical; see PerfOpts.attnSmall). */
	readonly attnSmall: boolean;
	/** Fuse rmsnorm / siluMul with the SDOT activation quantiser (bit-identical; see normLinear). */
	fuseQuantX = true;
	/** Tuning knobs for the skinny linear kernel (rows per thread by M). */
	rpt = (M: number) => (M === 1 ? 4 : 2);

	/**
	 * Shared split-K partial sums (ops run in order, so one buffer serves them all). Sized to the
	 * largest split linear recorded so far (well under 1M floats for this model), not a fixed 16 MiB.
	 */
	private part: GPUBuffer | null = null;
	private static PART_MAX_FLOATS = 4 * 1024 * 1024;
	/** Shared dynamic int8 X buffers for SDOT kernels (ops run sequentially). */
	private xq: GPUBuffer | null = null;
	private xs: GPUBuffer | null = null;
	/** Outgrown xq/xs buffers: programs recorded earlier still bind them, so they live until destroy(). */
	private retired: GPUBuffer[] = [];
	/** Target workgroups per linear before split-K kicks in. */
	targetWgs = 80;

	constructor(gpu: Gpu, perf: PerfOpts = {}) {
		this.gpu = gpu;
		this.arena = new UniformArena(gpu);
		this.pos = gpu.buffer(16, 'pos');
		this.vocMode = perf.vocMode ?? 'baseline';
		this.q8Mode = perf.q8Mode ?? 'baseline';
		this.lowBit = perf.lowBit ?? 'tiled';
		this.bf16Direct = perf.bf16Direct ?? false;
		this.q8Direct = perf.q8Direct ?? false;
		this.attnSmall = perf.attnSmall ?? false;
	}

	destroy(): void {
		if (this.xq) {
			this.gpu.release(this.xq);
			this.xq = null;
		}
		if (this.xs) {
			this.gpu.release(this.xs);
			this.xs = null;
		}
		for (const b of this.retired) this.gpu.release(b);
		this.retired = [];
		this.gpu.release(this.pos);
		if (this.part) {
			this.gpu.release(this.part);
			this.part = null;
		}
		this.arena.destroy();
	}

	private ensureXq(M: number, Kval: number): { xq: GPUBuffer; xs: GPUBuffer } {
		const needQ = Math.max(16, M * Kval);
		const needS = Math.max(16, (M * Kval * 4) / 64);
		if (!this.xq || this.xq.size < needQ) {
			if (this.xq) this.retired.push(this.xq);
			this.xq = this.gpu.buffer(Math.max(needQ, 128 * 4096), 'sdot_xq');
		}
		if (!this.xs || this.xs.size < needS) {
			if (this.xs) this.retired.push(this.xs);
			this.xs = this.gpu.buffer(Math.max(needS, 128 * 128 * 4), 'sdot_xs');
		}
		return { xq: this.xq, xs: this.xs };
	}

	/** The split-K partials buffer, grown (geometrically) to hold `floats`. */
	private ensurePart(floats: number, label: string): GPUBuffer {
		if (floats > Ops.PART_MAX_FLOATS) throw new Error(`${label}: split-K scratch too small`);
		if (!this.part || this.part.size < floats * 4) {
			// Programs recorded earlier still bind the old buffer, so it lives until destroy().
			const prev = this.part;
			if (prev) this.retired.push(prev);
			const n = Math.min(Ops.PART_MAX_FLOATS, Math.max(floats, 64 * 1024, prev ? (2 * prev.size) / 4 : 0));
			this.part = this.gpu.f32(n, 'splitk_part');
		}
		return this.part;
	}

	/** Run `fn` allocating uniforms from `arena` instead of the persistent arena. */
	withArena<T>(arena: UniformArena, fn: () => T): T {
		const prev = this.arena;
		this.arena = arena;
		try {
			return fn();
		} finally {
			this.arena = prev;
		}
	}

	setPos(arPos: number, patch: number): void {
		this.gpu.write(this.pos, 0, new Uint32Array([arPos, patch, 0, 0]));
	}

	private d(prog: Program, code: string, label: string, bindings: (GPUBuffer | GPUBufferBinding)[], grid: Grid) {
		const pipeline = this.gpu.pipeline(code, label);
		prog.push({ pipeline, bindGroup: this.gpu.bind(pipeline, bindings, label), grid, label });
	}

	static pickMT(M: number): number {
		for (const mt of [1, 2, 4, 8, 12, 16, 24, 32]) if (M <= mt) return mt;
		return 16;
	}

	/** y[M, N] (+)= act(x[M, K] W^T + b) */
	linear(
		prog: Program,
		x: View,
		lin: Linear,
		y: View,
		M: number,
		o: { act?: K.Act; acc?: boolean; label?: string; fsqScale?: number; preQuantized?: boolean } = {}
	): void {
		const act = o.act ?? 'none';
		const acc = !!o.acc;
		const label = o.label ?? `linear ${lin.N}x${lin.K}`;

		// ---- Vocoder f16 path ----
		if (lin.fmt === 'f16') {
			// The f16 and repacked kernels have no activation or FSQ epilogue, and no other kernel reads these layouts.
			if (act !== 'none' || o.fsqScale) throw new Error(`${label}: f16 linear supports no act/fsqScale`);
			if (x.stride % 4 || x.off % 4) throw new Error(`${label}: f16 linear requires 4-aligned x`);
			if (lin.repack) {
				const { tn, wgX } = lin.repack;
				const wgY = 8;
				const code = KF.v3DirectF16WGSL({ tm: 4, tn, wgX, wgY, repack: true, bias: !!lin.bias, acc });
				const u = this.arena.alloc([M, lin.N, lin.K, x.stride, x.off, y.stride, y.off, 0]);
				const b: (GPUBuffer | GPUBufferBinding)[] = [u, x.buf, lin.w, y.buf];
				if (lin.bias) b.push(lin.bias);
				this.d(prog, code, label, b, [ceil(lin.N, tn * wgX), ceil(M, 4 * wgY), 1]);
				return;
			}
			if (M <= 16 && this.gpu.subgroups && lin.K % 4 === 0) {
				const mt = M <= 4 ? M : Math.min(8, M);
				const rpt = 2;
				const sgsPerWg = 4;
				const code = KF.v3SgF16WGSL({ mt, rpt, sgsPerWg, sgSize: this.gpu.subgroupSize, bias: !!lin.bias, acc });
				const u = this.arena.alloc([M, lin.N, lin.K, x.stride, x.off, y.stride, y.off, 0]);
				const b: (GPUBuffer | GPUBufferBinding)[] = [u, x.buf, lin.w, y.buf];
				if (lin.bias) b.push(lin.bias);
				this.d(prog, code, label, b, [ceil(lin.N, sgsPerWg * rpt), ceil(M, mt), 1]);
				return;
			}
			const code = KF.v3DirectF16WGSL({ tm: 4, tn: 4, wgX: 8, wgY: 8, repack: false, bias: !!lin.bias, acc });
			const u = this.arena.alloc([M, lin.N, lin.K, x.stride, x.off, y.stride, y.off, 0]);
			const b: (GPUBuffer | GPUBufferBinding)[] = [u, x.buf, lin.w, y.buf];
			if (lin.bias) b.push(lin.bias);
			this.d(prog, code, label, b, [ceil(lin.N, 32), ceil(M, 32), 1]);
			return;
		}

		// ---- Vocoder f32_repack path ----
		if (lin.fmt === 'f32') {
			if (lin.repack) {
				if (act !== 'none' || o.fsqScale) throw new Error(`${label}: repacked f32 linear supports no act/fsqScale`);
				const { tn, wgX } = lin.repack;
				const wgY = 8;
				const code = KF.v2RepackF32WGSL({ tm: 4, tn, wgX, wgY, bias: !!lin.bias, acc });
				const u = this.arena.alloc([M, lin.N, lin.K, x.stride, x.off, y.stride, y.off, 0]);
				const b: (GPUBuffer | GPUBufferBinding)[] = [u, x.buf, lin.w, y.buf];
				if (lin.bias) b.push(lin.bias);
				this.d(prog, code, label, b, [ceil(lin.N, tn * wgX), ceil(M, 4 * wgY), 1]);
				return;
			}
			if (this.vocMode === 'f32_repack' && act === 'none' && !o.fsqScale && M <= 16 && this.gpu.subgroups && lin.K % 4 === 0 && x.stride % 4 === 0 && x.off % 4 === 0) {
				const mt = M <= 4 ? M : Math.min(8, M);
				const rpt = 2;
				const sgsPerWg = 4;
				const code = KF.v2SgF32WGSL({ mt, rpt, sgsPerWg, sgSize: this.gpu.subgroupSize, bias: !!lin.bias, acc });
				const u = this.arena.alloc([M, lin.N, lin.K, x.stride, x.off, y.stride, y.off, 0]);
				const b: (GPUBuffer | GPUBufferBinding)[] = [u, x.buf, lin.w, y.buf];
				if (lin.bias) b.push(lin.bias);
				this.d(prog, code, label, b, [ceil(lin.N, sgsPerWg * rpt), ceil(M, mt), 1]);
				return;
			}
			if (M > 32 && act === 'none') {
				const code = K.gemmWGSL({ bias: !!lin.bias, acc });
				const u = this.arena.alloc([M, lin.N, lin.K, x.stride, x.off, y.stride, y.off, 0]);
				const b: (GPUBuffer | GPUBufferBinding)[] = [u, x.buf, lin.w, y.buf];
				if (lin.bias) b.push(lin.bias);
				this.d(prog, code, label, b, [ceil(lin.N, 64), ceil(M, 64), 1]);
				return;
			}
		}

		// ---- Q8 fast paths (sdot / f16_sg) ----
		// These kernels index scales as K / 64, so they only take the default q8 group of 64
		// (every shipped format); other group sizes (eval-only specs) use the baseline kernels.
		if (lin.fmt === 'q8' && (lin.G ?? 64) === 64) {
			const aligned4 = x.stride % 4 === 0 && x.off % 4 === 0;
			if (lin.repack) {
				if (!this.gpu.sdot || !this.gpu.subgroups || lin.K % 64 !== 0 || !aligned4) {
					throw new Error(`${label}: repacked q8 requires sdot, subgroups, K%64, 4-aligned x`);
				}
				const nG = lin.K / 64;
				const { xq, xs } = this.ensureXq(M, lin.K);
				if (!o.preQuantized) {
					const uq = this.arena.alloc([M, lin.K, nG, x.stride, x.off, 0, 0, 0]);
					this.d(prog, KF.quantizeX64WGSL(this.gpu.subgroupSize), `${label} quantX`, [uq, x.buf, xq, xs], [ceil(nG, 4), M, 1]);
				}

				const { tn, wgX } = lin.repack;
				let tm = 4;
				let wgY = wgX === 8 ? 8 : 4;
				if (M === 20) {
					tm = 2;
					wgY = 5;
				} else if (M <= 4) {
					tm = M;
					wgY = 1;
				} else if (M <= 8) {
					tm = 2;
					wgY = 4;
				}
				const code = KF.q5SdotDirectQ8WGSL({
					tm,
					wgX,
					wgY,
					repack: true,
					splitK: 1,
					bias: !!lin.bias,
					act,
					acc,
					fsqScale: o.fsqScale
				});
				const u = this.arena.alloc([M, lin.N, lin.K, lin.K, 0, y.stride, y.off, lin.K]);
				const b: (GPUBuffer | GPUBufferBinding)[] = [u, xq, lin.w, y.buf, lin.scales!, xs];
				if (lin.bias) b.push(lin.bias);
				this.d(prog, code, label, b, [ceil(lin.N, tn * wgX), ceil(M, tm * wgY), 1]);
				return;
			}

			if (this.q8Mode === 'sdot' && this.gpu.sdot && this.gpu.subgroups && M <= 4 && lin.K % 256 === 0 && aligned4) {
				const nG = lin.K / 64;
				const { xq, xs } = this.ensureXq(M, lin.K);
				if (!o.preQuantized) {
					const uq = this.arena.alloc([M, lin.K, nG, x.stride, x.off, 0, 0, 0]);
					this.d(prog, KF.quantizeX64WGSL(this.gpu.subgroupSize), `${label} quantX`, [uq, x.buf, xq, xs], [ceil(nG, 4), M, 1]);
				}
				const rpt = lin.N >= 4096 ? 1 : 2;
				const sgsPerWg = 4;
				const code = KF.q5SdotSgQ8WGSL({
					mt: M,
					rpt,
					sgsPerWg,
					sgSize: this.gpu.subgroupSize,
					bias: !!lin.bias,
					act,
					acc,
					fsqScale: o.fsqScale
				});
				const u = this.arena.alloc([M, lin.N, lin.K, lin.K, 0, y.stride, y.off, 0]);
				const b: (GPUBuffer | GPUBufferBinding)[] = [u, xq, lin.w, y.buf, lin.scales!, xs];
				if (lin.bias) b.push(lin.bias);
				this.d(prog, code, label, b, [ceil(lin.N, sgsPerWg * rpt), 1, 1]);
				return;
			}

			if (this.q8Mode === 'f16_sg' || this.q8Mode === 'sdot') {
				if (M <= 4 && this.gpu.subgroups && lin.K % 256 === 0 && aligned4) {
					const rpt = 4;
					const sgsPerWg = 4;
					const mode = lin.N >= 4096 ? '64' : '256';
					const code = KF.q4SgQ8WGSL({
						mt: M,
						rpt,
						sgsPerWg,
						mode,
						useF16: false,
						sgSize: this.gpu.subgroupSize,
						bias: !!lin.bias,
						act,
						acc,
						fsqScale: o.fsqScale
					});
					const u = this.arena.alloc([M, lin.N, lin.K, x.stride, x.off, y.stride, y.off, 0]);
					const b: (GPUBuffer | GPUBufferBinding)[] = [u, x.buf, lin.w, y.buf, lin.scales!];
					if (lin.bias) b.push(lin.bias);
					this.d(prog, code, label, b, [ceil(lin.N, sgsPerWg * rpt), 1, 1]);
					return;
				}
				if (M > 4 && lin.K % 32 === 0) {
					const MQ = M % 44 === 0 ? 11 : M <= 20 ? Math.ceil(M / 4) : M <= 24 ? 6 : 8;
					const nT = ceil(lin.N, 64);
					const mT = ceil(M, 4 * MQ);
					const kTiles = lin.K / 32;
					let splits = nT * mT >= 24 ? 1 : Math.max(1, Math.min(2, Math.floor(kTiles / 4)));
					const kPer = Math.ceil(kTiles / splits) * 32;
					splits = Math.ceil(lin.K / kPer);
					const split = splits > 1;
					const part = split ? this.ensurePart(splits * M * lin.N, label) : null;
					const code = KF.q1TiledF16WGSL({
						MQ,
						useF16: this.gpu.f16,
						bias: !!lin.bias,
						act,
						acc,
						split,
						fsqScale: o.fsqScale
					});
					const u = this.arena.alloc([M, lin.N, lin.K, x.stride, x.off, y.stride, y.off, kPer]);
					const b: (GPUBuffer | GPUBufferBinding)[] = [u, x.buf, lin.w, part ?? y.buf, lin.scales!];
					if (lin.bias && !split) b.push(lin.bias);
					this.d(prog, code, label, b, [nT, mT, splits]);
					if (part) {
						const ur = this.arena.alloc([M, lin.N, splits, y.stride, y.off, 0, 0, 0]);
						const rb: (GPUBuffer | GPUBufferBinding)[] = [ur, part, y.buf];
						if (lin.bias) rb.push(lin.bias);
						this.d(prog, K.splitReduceWGSL({ bias: !!lin.bias, act, acc, fsqScale: o.fsqScale }), `${label} reduce`, rb, [ceil(lin.N, 256), M, 1]);
					}
					return;
				}
			}
		}

		if (o.preQuantized) throw new Error(`${label}: preQuantized input needs an SDOT linear`);

		// ---- q4a / q3a direct kernels (bit-identical to tiledWGSL) ----
		if ((lin.fmt === 'q4a' || lin.fmt === 'q3a') && M >= 2 && this.lowBitDirect(prog, x, lin, y, M, act, acc, label, o.fsqScale)) return;
		if (lin.repack) throw new Error(`${label}: repacked ${lin.fmt} weights need the direct low-bit kernel at M >= 2`);

		// ---- Baseline path (bf16 / q4 / f32<=32 / q8 baseline) ----
		const baseFmt = lin.fmt as K.WFmt;
		if (M >= 2 && this.directF32(prog, x, lin, y, M, act, acc, label, o.fsqScale)) return;
		if (M >= 2) {
			this.tiled(prog, x, lin, baseFmt, y, M, act, acc, label, o.fsqScale);
			return;
		}
		const MT = Ops.pickMT(M);
		const RPT = this.rpt(M);
		const align = baseFmt === 'q4' || baseFmt === 'q4a' ? 8 : baseFmt === 'q8' ? 4 : baseFmt === 'q3a' ? 1 : 2;
		if (x.stride % align || x.off % align) throw new Error(`${label}: x view not ${align}-aligned`);
		// Baseline linearWGSL uses LANES = 32, so only enable subgroups when hardware subgroupSize === 32.
		const sg32 = this.gpu.subgroups && this.gpu.subgroupSize === 32;
		if ((baseFmt === 'q4a' || baseFmt === 'q3a') && this.lowBit === 'direct' && this.gpu.subgroups && !sg32 && MT === 1 && RPT === 4) {
			// Same bits as linearWGSL's workgroup-tree reduction below, without barriers (lowBitGemvWGSL).
			const sgsPerWg = 8;
			const code = KF.lowBitGemvWGSL({ fmt: baseFmt, G: lin.G!, rpt: RPT, sgsPerWg, bias: !!lin.bias, act, acc, fsqScale: o.fsqScale });
			const u = this.arena.alloc([M, lin.N, lin.K, x.stride, x.off, y.stride, y.off, 0]);
			const b: (GPUBuffer | GPUBufferBinding)[] = [u, x.buf, lin.w, y.buf, lin.scales!];
			if (lin.bias) b.push(lin.bias);
			this.d(prog, code, label, b, [ceil(lin.N, sgsPerWg * RPT), 1, 1]);
			return;
		}
		const code = K.linearWGSL({ fmt: baseFmt, MT, RPT, bias: !!lin.bias, act, acc, sg: sg32, G: lin.G, fsqScale: o.fsqScale });
		const u = this.arena.alloc([M, lin.N, lin.K, x.stride, x.off, y.stride, y.off, 0]);
		const b: (GPUBuffer | GPUBufferBinding)[] = [u, x.buf, lin.w, y.buf];
		if (lin.scales) b.push(lin.scales);
		if (lin.bias) b.push(lin.bias);
		this.d(prog, code, label, b, [ceil(lin.N, K.GROUPS * RPT), ceil(M, MT), 1]);
	}

	/**
	 * q4a / q3a at M >= 2 with `lowBitDirectWGSL`: the same split-K (Ops.tileShape), partial sums,
	 * reduce and epilogue as `tiled`, so the output bits match it. Returns false when the direct
	 * kernel does not apply (then `tiled` runs); repacked weights always take it.
	 */
	private lowBitDirect(prog: Program, x: View, lin: Linear, y: View, M: number, act: K.Act, acc: boolean, label: string, fsqScale?: number): boolean {
		const fmt = lin.fmt as 'q4a' | 'q3a';
		const aligned = x.stride % 4 === 0 && x.off % 4 === 0 && lin.K % 32 === 0;
		if (!lin.repack && (this.lowBit !== 'direct' || M > 32 || !aligned)) return false;
		if (!aligned) throw new Error(`${label}: repacked ${fmt} needs 4-aligned x and K % 32 == 0`);
		const maxWg = this.gpu.device.limits.maxComputeWorkgroupStorageSize;
		const { splits, kPer } = Ops.tileShape(M, lin.N, lin.K, this.targetWgs, maxWg);
		const split = splits > 1;
		const part = split ? this.ensurePart(splits * M * lin.N, label) : null;
		let tm: number, tn: number, wgX: number, wgY: number;
		if (lin.repack) {
			tn = lin.repack.tn;
			wgX = 16;
			tm = tn >= 4 ? 4 : 8;
			wgY = Math.min(tn >= 4 ? 8 : 4, ceil(M, tm));
		} else if (M <= 4) {
			tm = M;
			tn = 1;
			wgX = 64;
			wgY = 1;
		} else {
			tm = 4;
			tn = 2;
			wgX = 32;
			wgY = ceil(M, tm);
		}
		const code = KF.lowBitDirectWGSL({ fmt, G: lin.G!, tm, tn, wgX, wgY, repack: !!lin.repack, split, bias: !!lin.bias, act, acc, fsqScale });
		const u = this.arena.alloc([M, lin.N, lin.K, x.stride, x.off, y.stride, y.off, kPer]);
		const b: (GPUBuffer | GPUBufferBinding)[] = [u, x.buf, lin.w, part ?? y.buf, lin.scales!];
		if (lin.bias && !split) b.push(lin.bias);
		this.d(prog, code, label, b, [ceil(lin.N, tn * wgX), ceil(M, tm * wgY), splits]);
		if (part) {
			const ur = this.arena.alloc([M, lin.N, splits, y.stride, y.off, 0, 0, 0]);
			const rb: (GPUBuffer | GPUBufferBinding)[] = [ur, part, y.buf];
			if (lin.bias) rb.push(lin.bias);
			this.d(prog, K.splitReduceWGSL({ bias: !!lin.bias, act, acc, fsqScale }), `${label} reduce`, rb, [ceil(lin.N, 256), M, 1]);
		}
		return true;
	}

	/**
	 * A linear that would take tiledWGSL, on `directF32WGSL` when its PerfOpts option is on (bf16Direct,
	 * or q8Direct for M <= 32):
	 * the same split-K (Ops.tileShape), partial sums, reduce and epilogue, so the output bits match
	 * tiledWGSL's. Returns false when it does not apply (then tiledWGSL runs). Tile shapes measured on
	 * the Pixel 10 Pro (PowerVR).
	 */
	private directF32(prog: Program, x: View, lin: Linear, y: View, M: number, act: K.Act, acc: boolean, label: string, fsqScale?: number): boolean {
		const want = lin.fmt === 'bf16' ? this.bf16Direct : lin.fmt === 'q8' ? this.q8Direct && M <= 32 && !!lin.G : false;
		if (!want || (lin.fmt !== 'bf16' && lin.fmt !== 'q8')) return false;
		if (x.stride % 4 || x.off % 4 || lin.K % 32) return false;
		const maxWg = this.gpu.device.limits.maxComputeWorkgroupStorageSize;
		const { splits, kPer } = Ops.tileShape(M, lin.N, lin.K, this.targetWgs, maxWg);
		const split = splits > 1;
		const part = split ? this.ensurePart(splits * M * lin.N, label) : null;
		const sh = M <= 4 ? { tm: M, tn: 2, wgX: 16, wgY: 1 } : { tm: 8, tn: 2, wgX: 16, wgY: 2 };
		const code = KF.directF32WGSL({ fmt: lin.fmt, G: lin.G ?? 64, ...sh, split, bias: !!lin.bias, act, acc, fsqScale });
		const u = this.arena.alloc([M, lin.N, lin.K, x.stride, x.off, y.stride, y.off, kPer]);
		const b: (GPUBuffer | GPUBufferBinding)[] = [u, x.buf, lin.w, part ?? y.buf];
		if (lin.scales) b.push(lin.scales);
		if (lin.bias && !split) b.push(lin.bias);
		this.d(prog, code, label, b, [ceil(lin.N, sh.tn * sh.wgX), ceil(M, sh.tm * sh.wgY), splits]);
		if (part) {
			const ur = this.arena.alloc([M, lin.N, splits, y.stride, y.off, 0, 0, 0]);
			const rb: (GPUBuffer | GPUBufferBinding)[] = [ur, part, y.buf];
			if (lin.bias) rb.push(lin.bias);
			this.d(prog, K.splitReduceWGSL({ bias: !!lin.bias, act, acc, fsqScale }), `${label} reduce`, rb, [ceil(lin.N, 256), M, 1]);
		}
		return true;
	}

	/** Tile-interleave row-major q4a words + scales for the repacked direct kernel (see repackLowBitWGSL). */
	repackLowBit(prog: Program, srcW: BufRef, srcS: BufRef, dstW: BufRef, dstS: BufRef, N: number, Kval: number, G: number, tn: number) {
		const tileN = tn * 16;
		const nT = ceil(N, tileN);
		const total = Math.max(nT * (Kval / 8) * tileN, nT * (Kval / G) * tileN);
		const u = this.arena.alloc([N, Kval / 8, Kval / G, tn, nT, 0, 0, 0]);
		this.d(prog, KF.repackLowBitWGSL, 'repack_lowbit', [u, srcW, dstW, srcS, dstS], grid1(total, 64));
	}

	/** Pick tile shape and split-K for an M x N x K product. */
	static tileShape(M: number, N: number, K: number, targetWgs: number, maxWgStorage = 32768) {
		// A 24-row tile with 4x8 per thread wins for wide outputs when M fits (the flow's M=22),
		// but needs 32*6*16 + 32*33*16 = 19,968 B of workgroup storage (> WebGPU's 16 KiB baseline).
		const wide = M > 16 && M <= 24 && N >= 4096 && maxWgStorage >= 19968;
		const MQ = wide ? 6 : 8;
		const NO = wide ? 2 : 1;
		const nT = Math.ceil(N / (64 * NO));
		const mT = Math.ceil(M / (4 * MQ));
		const kTiles = K / 32;
		// Split K only when the grid is too small to fill the GPU (narrow outputs like o_proj/down).
		let splits = nT * mT >= 40 ? 1 : Math.max(1, Math.min(Math.ceil(targetWgs / (nT * mT)), Math.floor(kTiles / 4)));
		const kPer = Math.ceil(kTiles / splits) * 32;
		splits = Math.ceil(K / kPer);
		return { MQ, NO, nT, mT, splits, kPer };
	}

	private tiled(prog: Program, x: View, lin: Linear, fmt: K.WFmt, y: View, M: number, act: K.Act, acc: boolean, label: string, fsqScale?: number) {
		if (lin.K % 32) throw new Error(`${label}: K=${lin.K} not a multiple of 32`);
		const maxWg = this.gpu.device.limits.maxComputeWorkgroupStorageSize;
		const { MQ, NO, nT, mT, splits, kPer } = Ops.tileShape(M, lin.N, lin.K, this.targetWgs, maxWg);
		const split = splits > 1;
		const part = split ? this.ensurePart(splits * M * lin.N, label) : null;
		const code = K.tiledWGSL({ fmt, bias: !!lin.bias, act, acc, split, MQ, NO, G: lin.G, fsqScale });
		const u = this.arena.alloc([M, lin.N, lin.K, x.stride, x.off, y.stride, y.off, kPer]);
		const b: (GPUBuffer | GPUBufferBinding)[] = [u, x.buf, lin.w, part ?? y.buf];
		if (lin.scales) b.push(lin.scales);
		if (lin.bias && !split) b.push(lin.bias);
		this.d(prog, code, label, b, [nT, mT, splits]);
		if (part) {
			const ur = this.arena.alloc([M, lin.N, splits, y.stride, y.off, 0, 0, 0]);
			const rb: (GPUBuffer | GPUBufferBinding)[] = [ur, part, y.buf];
			if (lin.bias) rb.push(lin.bias);
			this.d(prog, K.splitReduceWGSL({ bias: !!lin.bias, act, acc, fsqScale }), `${label} reduce`, rb, [ceil(lin.N, 256), M, 1]);
		}
	}

	/** Quantise a bf16 [N, K] buffer into words + scales (see quantizeWGSL). */
	quantize(prog: Program, src: BufRef, words: BufRef, scales: BufRef, nElems: number, fmt: QuantFmt, G: number) {
		const groups = nElems / G;
		const u = this.arena.alloc([groups, 0, 0, 0]);
		this.d(prog, K.quantizeWGSL(fmt, G), 'quantize', [u, src, words, scales], grid1(groups, 64));
	}

	/** Repack/convert f32 [N, K] vocoder weights on GPU. */
	repackVocoder(
		prog: Program,
		src: BufRef,
		dst: BufRef,
		N: number,
		Kval: number,
		kind: 'f32_repack' | 'f16_direct' | 'f16_repack',
		tn = 4,
		wgX = 8
	) {
		const tileN = tn * wgX;
		const nTiles = ceil(N, tileN);
		const kindId = kind === 'f32_repack' ? 0 : kind === 'f16_direct' ? 1 : 2;
		const total = kind === 'f16_direct' ? N * (Kval / 4) : nTiles * (Kval / 4) * tileN;
		const u = this.arena.alloc([N, Kval, tileN, tn, wgX, nTiles, kindId, 0]);
		this.d(prog, KF.repackVocoderWGSL(kind !== 'f32_repack'), 'repack_voc', [u, src, dst], grid1(total, 64));
	}

	/** Repack q8 [N, K] weights + scales into [ceil(N, tn*wgX), K/16, tn, wgX] layout. */
	repackQ8(prog: Program, srcW: BufRef, srcS: BufRef, dstW: BufRef, dstS: BufRef, N: number, Kval: number, tn = 4, wgX = 16) {
		const tileN = tn * wgX;
		const nTiles = ceil(N, tileN);
		const total = nTiles * (Kval / 16) * tileN;
		const u = this.arena.alloc([N, Kval, tileN, tn, wgX, nTiles, 0, 0]);
		this.d(prog, KF.repackQ8WGSL, 'repack_q8', [u, srcW, dstW, srcS, dstS], grid1(total, 64));
	}

	rmsnorm(prog: Program, x: View, w: GPUBuffer, y: View, M: number, N: number, eps: number): void {
		const u = this.arena.alloc([N, x.stride, x.off, y.stride, y.off, { f: eps }, 0, 0]);
		const code =
			this.q8Mode !== 'baseline' && this.gpu.subgroups
				? KF.rmsnormSgWGSL(this.gpu.subgroupSize)
				: K.rmsnormWGSL(false);
		this.d(prog, code, 'rmsnorm', [u, x.buf, w, y.buf], [M, 1, 1]);
	}

	/** RoPE on the q and k heads of fused qkv rows (row stride = qkv width). */
	rope(prog: Program, qkv: View, rows: number, L: number, heads: number, rope: Rope, pos: Pos): void {
		const u = this.arena.alloc([rows, L, pos === 'buf' ? 0 : pos, pos === 'buf' ? 1 : 0, qkv.stride, heads, 0, 0]);
		if (qkv.off !== 0) throw new Error('rope: qkv view must start at row 0');
		this.d(prog, K.ropeWGSL, 'rope', [u, qkv.buf, rope.cos, rope.sin, this.pos], [1, heads, rows]);
	}

	kvWrite(
		prog: Program,
		qkv: View,
		B: number,
		L: number,
		qDim: number,
		kvh: number,
		cache: { k: BufRef; v: BufRef },
		cacheLen: number,
		pos: Pos
	): void {
		const u = this.arena.alloc([
			L,
			qkv.stride,
			qDim,
			qDim + kvh * 128,
			cacheLen,
			pos === 'buf' ? 0 : pos,
			pos === 'buf' ? 1 : 0,
			kvh
		]);
		this.d(prog, K.kvWriteWGSL, 'kv_write', [u, qkv.buf, cache.k, cache.v, this.pos], [1, kvh, B * L]);
	}

	/**
	 * Multi-head attention for B sequences of L queries. Keys/values come either from the
	 * fused qkv rows (self-attention over the same L tokens) or from a KV cache.
	 */
	attention(
		prog: Program,
		a: {
			qkv: View;
			out: View;
			scores: GPUBuffer;
			B: number;
			L: number;
			H: number;
			kvh: number;
			/** Key slots to consider. */
			S: number;
			causal: boolean;
			past: number;
			usePos: boolean;
			qBatchStride?: number;
			cache?: { k: BufRef; v: BufRef; len: number };
		}
	): void {
		const qDim = a.H * 128;
		const group = a.H / a.kvh;
		const scale = 1 / Math.sqrt(128);
		let k: { buf: BufRef; s: number; o: number; b: number; h: number };
		let v: { buf: BufRef; s: number; o: number; b: number; h: number };
		if (a.cache) {
			const bStride = a.kvh * a.cache.len * 128;
			k = { buf: a.cache.k, s: 128, o: 0, b: bStride, h: a.cache.len * 128 };
			v = { buf: a.cache.v, s: 128, o: 0, b: bStride, h: a.cache.len * 128 };
		} else {
			const st = a.qkv.stride;
			k = { buf: a.qkv.buf, s: st, o: qDim, b: a.S * st, h: 128 };
			v = { buf: a.qkv.buf, s: st, o: qDim + a.kvh * 128, b: a.S * st, h: 128 };
		}
		const qb = a.qBatchStride ?? a.L * a.qkv.stride;
		const us = this.arena.alloc([
			a.L, a.S, a.H, group, a.causal ? 1 : 0, a.past, a.usePos ? 1 : 0, a.qkv.stride,
			a.qkv.off, k.s, k.o, k.b, k.h, { f: scale }, qb, 0
		]);
		this.d(prog, K.attnScoresWGSL, 'attn_scores', [us, a.qkv.buf, k.buf, a.scores, this.pos], [
			ceil(a.S, 64),
			a.L,
			a.B * a.H
		]);
		const up = this.arena.alloc([
			a.L, a.S, a.H, group, v.s, v.o, v.b, v.h, a.out.stride, a.out.off, a.usePos ? 1 : 0, 0, 0, 0, 0, 0
		]);
		// Without a cache the key count is S; small rows skip attnPvWGSL's barriers (same bits).
		const pv = this.attnSmall && !a.usePos && a.S <= 32 ? K.attnPvSmallWGSL(Math.max(1, 2 ** Math.ceil(Math.log2(a.S)))) : K.attnPvWGSL;
		this.d(prog, pv, 'attn_pv', [up, a.scores, v.buf, a.out.buf, this.pos], [a.L, a.H, a.B]);
	}

	/**
	 * True when linear(x, lin) at M rows starts by quantising x per 64 for an SDOT kernel: then the
	 * producer of x can write the quantised form directly (normLinear / siluMulLinear).
	 */
	private sdotQuantizesX(lin: Linear, M: number, x: View): boolean {
		if (lin.fmt !== 'q8' || (lin.G ?? 64) !== 64 || !this.gpu.sdot || !this.gpu.subgroups) return false;
		if (x.stride % 4 !== 0 || x.off % 4 !== 0 || lin.K % 64 !== 0) return false;
		if (lin.repack) return true;
		return this.q8Mode === 'sdot' && M <= 4 && lin.K % 256 === 0;
	}

	/** rmsnorm(x) into hn, then hn W^T into y. With an SDOT linear the two quantise in one pass (rmsnormQuantX64WGSL) and hn is not written. */
	normLinear(prog: Program, x: View, wn: GPUBuffer, hn: View, lin: Linear, y: View, M: number, N: number, eps: number, o: { act?: K.Act; acc?: boolean; label?: string } = {}): void {
		if (this.fuseQuantX && this.sdotQuantizesX(lin, M, hn) && hn.off === 0 && hn.stride === N && N === lin.K) {
			const nG = N / 64;
			const { xq, xs } = this.ensureXq(M, N);
			const u = this.arena.alloc([N, x.stride, x.off, nG, 0, { f: eps }, 0, 0]);
			this.d(prog, KF.rmsnormQuantX64WGSL(this.gpu.subgroupSize), 'rmsnorm_quantX', [u, x.buf, wn, xq, xs], [M, 1, 1]);
			this.linear(prog, hn, lin, y, M, { ...o, preQuantized: true });
			return;
		}
		this.rmsnorm(prog, x, wn, hn, M, N, eps);
		this.linear(prog, hn, lin, y, M, o);
	}

	/** silu(gate) * up into act, then act W^T into y. With an SDOT linear the two quantise in one pass (siluMulQuantX64WGSL) and act is not written. */
	siluMulLinear(prog: Program, gu: GPUBuffer, act: GPUBuffer, lin: Linear, y: View, M: number, I: number, o: { act?: K.Act; acc?: boolean; label?: string } = {}): void {
		const actView: View = { buf: act, off: 0, stride: I };
		if (this.fuseQuantX && this.sdotQuantizesX(lin, M, actView) && I === lin.K) {
			const nG = I / 64;
			const { xq, xs } = this.ensureXq(M, I);
			const u = this.arena.alloc([M, I, nG, 0]);
			this.d(prog, KF.siluMulQuantX64WGSL(this.gpu.subgroupSize), 'silu_mul_quantX', [u, gu, xq, xs], [ceil(nG, 4), M, 1]);
			this.linear(prog, actView, lin, y, M, { ...o, preQuantized: true });
			return;
		}
		this.siluMul(prog, gu, act, M, I);
		this.linear(prog, actView, lin, y, M, o);
	}

	siluMul(prog: Program, gu: GPUBuffer, out: GPUBuffer, M: number, I: number): void {
		const u = this.arena.alloc([M, I, 0, 0]);
		this.d(prog, K.siluMulWGSL, 'silu_mul', [u, gu, out], [ceil(I, 256), M, 1]);
	}

	/** dst rows <- src rows. sm/dm shift the source/destination by patch_index * sm/dm. */
	copy(
		prog: Program,
		src: View,
		dst: View,
		rows: number,
		cols: number,
		o: { sm?: number; dm?: number; pos?: GPUBuffer } = {}
	) {
		const u = this.arena.alloc([rows, cols, src.stride, src.off, dst.stride, dst.off, o.sm ?? 0, o.dm ?? 0]);
		this.d(prog, K.copyWGSL, 'copy', [u, src.buf, dst.buf, o.pos ?? this.pos], [ceil(cols, 256), rows, 1]);
	}

	stop(prog: Program, logits: GPUBuffer, flags: GPUBuffer, B = 1): void {
		const u = this.arena.alloc([B, 0, 0, 0]);
		this.d(prog, K.stopWGSL, 'stop', [u, logits, flags, this.pos], [B, 1, 1]);
	}

	guidance(prog: Program, vel: GPUBuffer, x: GPUBuffer, posRow: number, negRow: number, w: number, dt: number, B = 1, seq = 0) {
		const u = this.arena.alloc([posRow, negRow, { f: w }, { f: dt }, seq, 0, 0, 0]);
		const code =
			this.q8Mode !== 'baseline' && this.gpu.subgroups
				? KF.guidanceSgWGSL(this.gpu.subgroupSize)
				: K.guidanceWGSL(false);
		this.d(prog, code, 'guidance', [u, vel, x], [B, 1, 1]);
	}

	// ---- vocoder primitives -------------------------------------------------------------

	snake(prog: Program, x: GPUBuffer, y: GPUBuffer, n: number, C: number, a: GPUBuffer, affine?: [GPUBuffer, GPUBuffer]) {
		const u = this.arena.alloc([n, C, 0, 0]);
		const b: GPUBuffer[] = [x, y, a];
		if (affine) b.push(affine[0], affine[1]);
		this.d(prog, K.snakeWGSL(!!affine), 'snake', [u, ...b], grid1(n, 256));
	}

	private rowsGrid(T: number, perY: number, xCount: number, perX: number): Grid {
		const gy = ceil(T, perY);
		return gy <= 65535 ? [ceil(xCount, perX), gy, 1] : [ceil(xCount, perX), 65535, ceil(gy, 65535)];
	}

	dwconv(prog: Program, x: GPUBuffer, hist: GPUBuffer, w: GPUBuffer, b: GPUBuffer, y: GPUBuffer, T: number, C: number, dil: number) {
		const u = this.arena.alloc([T, C, dil, 6 * dil]);
		this.d(prog, K.dwconvWGSL, 'dwconv', [u, x, hist, w, b, y], this.rowsGrid(T, 4, C, 64));
	}

	/** hist <- last `pad` rows of concat(hist, x), via tmp. */
	histUpdate(prog: Program, x: GPUBuffer, hist: GPUBuffer, tmp: GPUBuffer, T: number, C: number, pad: number) {
		const u = this.arena.alloc([T, C, pad, 0]);
		this.d(prog, K.histWGSL, 'hist', [u, x, hist, tmp], [ceil(C, 64), ceil(pad, 4), 1]);
		this.copy(prog, { buf: tmp, off: 0, stride: C }, { buf: hist, off: 0, stride: C }, pad, C);
	}

	overlapAdd(prog: Program, z: GPUBuffer, tail: GPUBuffer, b: GPUBuffer, y: GPUBuffer, T: number, s: number, C: number) {
		const u = this.arena.alloc([T, s, C, 0]);
		this.d(prog, K.overlapWGSL, 'overlap_add', [u, z, tail, b, y], this.rowsGrid(T * s, 4, C, 64));
	}

	outconv(prog: Program, x: GPUBuffer, hist: GPUBuffer, w: GPUBuffer, b: GPUBuffer, y: GPUBuffer, T: number, C: number) {
		const u = this.arena.alloc([T, C, 6, 0]);
		this.d(prog, K.outconvWGSL, 'outconv', [u, x, hist, w, b, y], grid1(T, 256));
	}
}

/** Outcome of `attnSmallSelfTest`. */
export interface SelfTestResult {
	/** Every case gave the same bits with the new kernel as with the one it replaces. */
	ok: boolean;
	/** Wall time of the check. */
	ms: number;
	cases: number;
	/** Cases with at least one differing output bit. */
	failed: string[];
}

/**
 * Bitwise self-test of attnPvSmallWGSL against attnPvWGSL, run at engine load when `attnSmall` is
 * on. The two add the same exp terms in the same tree, but a compiler may reassociate the unrolled
 * sum (Apple's Metal compiler does, so on the Mac they differ in the last bits), so the engine uses
 * attnPvSmallWGSL only where this check finds them identical (it holds on PowerVR). Cases: the flow
 * decoder's and the feature encoder's shapes, the pruned last flow layer, causal masking, 1 and 32
 * keys, with scores wide enough that exp terms underflow.
 */
export async function attnSmallSelfTest(gpu: Gpu, perf: PerfOpts): Promise<SelfTestResult> {
	const t0 = performance.now();
	const ref = new Ops(gpu, { ...perf, attnSmall: false });
	const small = new Ops(gpu, { ...perf, attnSmall: true });
	const bufs: GPUBuffer[] = [];
	let seed = 0x6b43a9b5;
	const rnd = () => {
		seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
		return (seed + 0.5) / 4294967296;
	};
	const randn = () => Math.sqrt(-2 * Math.log(rnd())) * Math.cos(2 * Math.PI * rnd());
	// label, B, L, S, H, kvh, causal, first query row
	const cases: [string, number, number, number, number, number, boolean, number][] = [
		['flow', 8, 11, 11, 16, 2, false, 0],
		['flow, pruned layer', 8, 4, 11, 16, 2, false, 7],
		['encoder', 4, 5, 5, 16, 2, false, 0],
		['causal', 2, 9, 9, 16, 2, true, 0],
		['one key', 2, 1, 1, 16, 2, false, 0],
		['32 keys', 1, 3, 32, 8, 2, false, 0]
	];
	const prog = new Program();
	const outs: { label: string; n: number; ref: GPUBuffer; small: GPUBuffer }[] = [];
	const failed: string[] = [];
	try {
		for (const [label, B, L, S, H, kvh, causal, start] of cases) {
			const qDim = H * 128;
			const st = qDim + 2 * kvh * 128;
			const qkv = gpu.upload(new Float32Array(B * S * st).map(() => 4 * randn()), 'attn_check');
			bufs.push(qkv);
			const pair: GPUBuffer[] = [];
			for (const o of [ref, small]) {
				const out = gpu.f32(B * L * qDim, 'attn_check');
				const scores = gpu.f32(B * H * L * S, 'attn_check');
				bufs.push(out, scores);
				o.attention(prog, {
					qkv: { buf: qkv, stride: st, off: start * st },
					out: view(out, qDim),
					scores,
					B,
					L,
					H,
					kvh,
					S,
					causal,
					past: 0,
					usePos: false,
					qBatchStride: S * st
				});
				pair.push(out);
			}
			outs.push({ label, n: B * L * qDim, ref: pair[0], small: pair[1] });
		}
		const total = outs.reduce((a, o) => a + 2 * o.n, 0);
		const rb = gpu.device.createBuffer({ size: total * 4, usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST, label: 'attn_check_read' });
		try {
			const enc = gpu.device.createCommandEncoder();
			const pass = enc.beginComputePass();
			prog.encode(pass);
			pass.end();
			let off = 0;
			for (const o of outs) {
				enc.copyBufferToBuffer(o.ref, 0, rb, off * 4, o.n * 4);
				enc.copyBufferToBuffer(o.small, 0, rb, (off + o.n) * 4, o.n * 4);
				off += 2 * o.n;
			}
			gpu.device.queue.submit([enc.finish()]);
			await rb.mapAsync(GPUMapMode.READ);
			const all = new Uint32Array(rb.getMappedRange());
			off = 0;
			for (const o of outs) {
				for (let i = 0; i < o.n; i++) {
					if (all[off + i] !== all[off + o.n + i]) {
						failed.push(o.label);
						break;
					}
				}
				off += 2 * o.n;
			}
			rb.unmap();
		} finally {
			rb.destroy();
		}
	} finally {
		ref.destroy();
		small.destroy();
		for (const b of bufs) gpu.release(b);
	}
	return { ok: failed.length === 0, ms: performance.now() - t0, cases: cases.length, failed };
}
