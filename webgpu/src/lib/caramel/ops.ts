import { Gpu, Program, UniformArena, type Grid, type PerfOpts, type Q8Mode, type View, type VocMode } from './gpu';
import * as K from './kernels';
import * as KF from './kernels_fast';

export type LinearFmt = K.WFmt | 'f16';

/** A linear layer y = x W^T (+ b). W is [N, K] in one of the supported formats. */
export interface Linear {
	fmt: LinearFmt;
	N: number;
	K: number;
	w: GPUBuffer;
	/** Per-group scales for q8/q4, [N, K / G] f32. */
	scales?: GPUBuffer;
	G?: number;
	/** f32 bias [N]. */
	bias?: GPUBuffer;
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
	vocMode: VocMode;
	q8Mode: Q8Mode;
	/** Tuning knobs for the skinny linear kernel (rows per thread by M). */
	rpt = (M: number) => (M === 1 ? 4 : 2);

	/** Shared split-K partial sums (ops run in order, so one buffer serves them all). */
	private part: GPUBuffer;
	private static PART_FLOATS = 4 * 1024 * 1024;
	/** Shared dynamic int8 X buffers for SDOT kernels (ops run sequentially). */
	private xq: GPUBuffer | null = null;
	private xs: GPUBuffer | null = null;
	/** Target workgroups per linear before split-K kicks in. */
	targetWgs = 80;

	constructor(gpu: Gpu, perf: PerfOpts = {}) {
		this.gpu = gpu;
		this.arena = new UniformArena(gpu);
		this.pos = gpu.buffer(16, 'pos');
		this.part = gpu.f32(Ops.PART_FLOATS, 'splitk_part');
		this.vocMode = perf.vocMode ?? 'baseline';
		this.q8Mode = perf.q8Mode ?? 'baseline';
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
		this.gpu.release(this.pos);
		this.gpu.release(this.part);
		this.arena.destroy();
	}

	private ensureXq(M: number, Kval: number, G = 64): { xq: GPUBuffer; xs: GPUBuffer } {
		const needQ = Math.max(16, M * Kval);
		const needS = Math.max(16, (M * Kval * 4) / G);
		if (!this.xq || this.xq.size < needQ) {
			if (this.xq) this.gpu.release(this.xq);
			this.xq = this.gpu.buffer(Math.max(needQ, 128 * 4096), 'sdot_xq');
		}
		if (!this.xs || this.xs.size < needS) {
			if (this.xs) this.gpu.release(this.xs);
			this.xs = this.gpu.buffer(Math.max(needS, 128 * 128 * 4), 'sdot_xs');
		}
		return { xq: this.xq, xs: this.xs };
	}

	get quantX(): { xq: GPUBuffer | null; xs: GPUBuffer | null } {
		return { xq: this.xq, xs: this.xs };
	}

	canSdotQ8(lin: Linear, M: number, xStride = lin.K, xOff = 0): boolean {
		if (lin.fmt !== 'q8' || !this.gpu.sdot || !this.gpu.subgroups || lin.K % 64 !== 0) return false;
		if (xStride % 4 !== 0 || xOff % 4 !== 0) return false;
		if (lin.repack) return true;
		return this.q8Mode === 'sdot' && M <= 4 && lin.K % 256 === 0;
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
				const { tn, wgX } = lin.repack;
				const wgY = 8;
				const code = KF.v2RepackF32WGSL({ tm: 4, tn, wgX, wgY, bias: !!lin.bias, acc });
				const u = this.arena.alloc([M, lin.N, lin.K, x.stride, x.off, y.stride, y.off, 0]);
				const b: (GPUBuffer | GPUBufferBinding)[] = [u, x.buf, lin.w, y.buf];
				if (lin.bias) b.push(lin.bias);
				this.d(prog, code, label, b, [ceil(lin.N, tn * wgX), ceil(M, 4 * wgY), 1]);
				return;
			}
			if (this.vocMode === 'f32_repack' && M <= 16 && this.gpu.subgroups && lin.K % 4 === 0 && x.stride % 4 === 0 && x.off % 4 === 0) {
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
		if (lin.fmt === 'q8') {
			const aligned4 = x.stride % 4 === 0 && x.off % 4 === 0;
			if (lin.repack) {
				if (!this.gpu.sdot || !this.gpu.subgroups || lin.K % 64 !== 0 || !aligned4) {
					throw new Error(`${label}: repacked q8 requires sdot, subgroups, K%64, 4-aligned x`);
				}
				let xq: GPUBuffer;
				let xs: GPUBuffer;
				if (o.preQuantized) {
					if (!this.xq || !this.xs) throw new Error(`${label}: preQuantized requires prior rmsnormQuantX64/siluMulQuantX64`);
					xq = this.xq;
					xs = this.xs;
				} else {
					const nG = lin.K / 64;
					({ xq, xs } = this.ensureXq(M, lin.K));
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
				let xq: GPUBuffer;
				let xs: GPUBuffer;
				if (o.preQuantized) {
					if (!this.xq || !this.xs) throw new Error(`${label}: preQuantized requires prior rmsnormQuantX64/siluMulQuantX64`);
					xq = this.xq;
					xs = this.xs;
				} else {
					const nG = lin.K / 64;
					({ xq, xs } = this.ensureXq(M, lin.K));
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
					if (split && splits * M * lin.N > Ops.PART_FLOATS) throw new Error(`${label}: split-K scratch too small`);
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
					const b: (GPUBuffer | GPUBufferBinding)[] = [u, x.buf, lin.w, split ? this.part : y.buf, lin.scales!];
					if (lin.bias && !split) b.push(lin.bias);
					this.d(prog, code, label, b, [nT, mT, splits]);
					if (split) {
						const ur = this.arena.alloc([M, lin.N, splits, y.stride, y.off, 0, 0, 0]);
						const rb: (GPUBuffer | GPUBufferBinding)[] = [ur, this.part, y.buf];
						if (lin.bias) rb.push(lin.bias);
						this.d(prog, K.splitReduceWGSL({ bias: !!lin.bias, act, acc, fsqScale: o.fsqScale }), `${label} reduce`, rb, [ceil(lin.N, 256), M, 1]);
					}
					return;
				}
			}
		}

		// ---- Baseline path (bf16 / q4 / f32<=32 / q8 baseline) ----
		const baseFmt = lin.fmt as K.WFmt;
		if (M >= 2) {
			this.tiled(prog, x, lin, baseFmt, y, M, act, acc, label, o.fsqScale);
			return;
		}
		const MT = Ops.pickMT(M);
		const RPT = this.rpt(M);
		const align = baseFmt === 'q4' ? 8 : baseFmt === 'q8' ? 4 : 2;
		if (x.stride % align || x.off % align) throw new Error(`${label}: x view not ${align}-aligned`);
		// Baseline linearWGSL uses LANES = 32, so only enable subgroups when hardware subgroupSize === 32.
		const sg32 = this.gpu.subgroups && this.gpu.subgroupSize === 32;
		const code = K.linearWGSL({ fmt: baseFmt, MT, RPT, bias: !!lin.bias, act, acc, sg: sg32, G: lin.G, fsqScale: o.fsqScale });
		const u = this.arena.alloc([M, lin.N, lin.K, x.stride, x.off, y.stride, y.off, 0]);
		const b: (GPUBuffer | GPUBufferBinding)[] = [u, x.buf, lin.w, y.buf];
		if (lin.scales) b.push(lin.scales);
		if (lin.bias) b.push(lin.bias);
		this.d(prog, code, label, b, [ceil(lin.N, K.GROUPS * RPT), ceil(M, MT), 1]);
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
		if (split && splits * M * lin.N > Ops.PART_FLOATS) throw new Error(`${label}: split-K scratch too small`);
		const code = K.tiledWGSL({ fmt, bias: !!lin.bias, act, acc, split, MQ, NO, G: lin.G, fsqScale });
		const u = this.arena.alloc([M, lin.N, lin.K, x.stride, x.off, y.stride, y.off, kPer]);
		const b: (GPUBuffer | GPUBufferBinding)[] = [u, x.buf, lin.w, split ? this.part : y.buf];
		if (lin.scales) b.push(lin.scales);
		if (lin.bias && !split) b.push(lin.bias);
		this.d(prog, code, label, b, [nT, mT, splits]);
		if (split) {
			const ur = this.arena.alloc([M, lin.N, splits, y.stride, y.off, 0, 0, 0]);
			const rb: (GPUBuffer | GPUBufferBinding)[] = [ur, this.part, y.buf];
			if (lin.bias) rb.push(lin.bias);
			this.d(prog, K.splitReduceWGSL({ bias: !!lin.bias, act, acc, fsqScale }), `${label} reduce`, rb, [ceil(lin.N, 256), M, 1]);
		}
	}

	/** Quantise a bf16 [N, K] buffer into words + scales (see quantizeWGSL). */
	quantize(prog: Program, src: GPUBuffer, words: GPUBuffer, scales: GPUBuffer, nElems: number, fmt: 'q8' | 'q4', G: number) {
		const groups = nElems / G;
		const u = this.arena.alloc([groups, 0, 0, 0]);
		this.d(prog, K.quantizeWGSL(fmt, G), 'quantize', [u, src, words, scales], grid1(groups, 64));
	}

	/** Quantise an f32 [N, K] buffer into q8 (G=64) words + scales on GPU. */
	quantizeF32toQ8(prog: Program, src: GPUBuffer, words: GPUBuffer, scales: GPUBuffer, nElems: number) {
		const groups = nElems / 64;
		const u = this.arena.alloc([groups, 0, 0, 0]);
		this.d(prog, KF.quantizeF32toQ8WGSL, 'quantize_f32_q8', [u, src, words, scales], grid1(groups, 64));
	}

	/** Repack/convert f32 [N, K] vocoder weights on GPU. */
	repackVocoder(
		prog: Program,
		src: GPUBuffer,
		dst: GPUBuffer,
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
	repackQ8(prog: Program, srcW: GPUBuffer, srcS: GPUBuffer, dstW: GPUBuffer, dstS: GPUBuffer, N: number, Kval: number, tn = 4, wgX = 16) {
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

	/** Fused RMSNorm + per-64 int8 quantization writing directly into ops.xq / ops.xs. */
	rmsnormQuantX64(prog: Program, x: View, w: GPUBuffer, M: number, N: number, eps: number): void {
		if (!this.gpu.subgroups || N % 64 !== 0) {
			throw new Error('rmsnormQuantX64 requires subgroups and N % 64 === 0');
		}
		const nG = N / 64;
		const { xq, xs } = this.ensureXq(M, N);
		const u = this.arena.alloc([N, x.stride, x.off, nG, M, { f: eps }, 0, 0]);
		this.d(prog, KF.rmsnormQuantX64WGSL(this.gpu.subgroupSize), 'rmsnorm_quant_x64', [u, x.buf, w, xq, xs], [M, 1, 1]);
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
		cache: { k: GPUBuffer; v: GPUBuffer },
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
			cache?: { k: GPUBuffer; v: GPUBuffer; len: number };
		}
	): void {
		const qDim = a.H * 128;
		const group = a.H / a.kvh;
		const scale = 1 / Math.sqrt(128);
		let k: { buf: GPUBuffer; s: number; o: number; b: number; h: number };
		let v: { buf: GPUBuffer; s: number; o: number; b: number; h: number };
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
		if (
			!a.cache &&
			!a.causal &&
			!a.usePos &&
			a.S >= 1 &&
			a.S <= 16 &&
			this.gpu.subgroups &&
			a.qkv.stride % 4 === 0 &&
			a.qkv.off % 4 === 0 &&
			a.out.stride % 4 === 0 &&
			a.out.off % 4 === 0
		) {
			const uf = this.arena.alloc([
				a.L, a.S, a.H, group, a.qkv.stride, a.qkv.off, qb, k.s,
				k.o, k.b, k.h, v.s, v.o, v.b, v.h, a.out.stride,
				a.out.off, { f: scale }, 0, 0
			]);
			this.d(prog, KF.flashAttnSmallWGSL({ S: a.S, sgSize: this.gpu.subgroupSize }), 'flash_attn_small', [uf, a.qkv.buf, a.out.buf], [a.kvh, a.B, 1]);
			return;
		}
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
		this.d(prog, K.attnPvWGSL, 'attn_pv', [up, a.scores, v.buf, a.out.buf, this.pos], [a.L, a.H, a.B]);
	}

	siluMul(prog: Program, gu: GPUBuffer, out: GPUBuffer, M: number, I: number): void {
		const u = this.arena.alloc([M, I, 0, 0]);
		this.d(prog, K.siluMulWGSL, 'silu_mul', [u, gu, out], [ceil(I, 256), M, 1]);
	}

	/** Fused SwiGLU + per-64 int8 quantization writing directly into ops.xq / ops.xs. */
	siluMulQuantX64(prog: Program, gu: GPUBuffer, M: number, I: number): void {
		if (!this.gpu.subgroups || I % 64 !== 0) {
			throw new Error('siluMulQuantX64 requires subgroups and I % 64 === 0');
		}
		const nG = I / 64;
		const { xq, xs } = this.ensureXq(M, I);
		const u = this.arena.alloc([M, I, nG, 0]);
		this.d(prog, KF.siluMulQuantX64WGSL(this.gpu.subgroupSize), 'silu_mul_quant_x64', [u, gu, xq, xs], [ceil(nG, 4), M, 1]);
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
