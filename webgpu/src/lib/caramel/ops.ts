import { Gpu, Program, UniformArena, type Grid, type View } from './gpu';
import * as K from './kernels';
import type { QuantFmt } from './quant';

/** A linear layer y = x W^T (+ b). W is [N, K] in one of the supported formats. */
export interface Linear {
	fmt: K.WFmt;
	N: number;
	K: number;
	w: GPUBuffer;
	/** Per-group scales for q8/q4 (f32) or packed 2xf16 (scale, min) for q4a/q3a, [N, K / G]. */
	scales?: GPUBuffer;
	G?: number;
	/** f32 bias [N]. */
	bias?: GPUBuffer;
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
	/** Tuning knobs for the skinny linear kernel (rows per thread by M). */
	rpt = (M: number) => (M === 1 ? 4 : 2);

	/** Shared split-K partial sums (ops run in order, so one buffer serves them all). */
	private part: GPUBuffer;
	private static PART_FLOATS = 4 * 1024 * 1024;
	/** Target workgroups per linear before split-K kicks in. */
	targetWgs = 80;

	constructor(gpu: Gpu) {
		this.gpu = gpu;
		this.arena = new UniformArena(gpu);
		this.pos = gpu.buffer(16, 'pos');
		this.part = gpu.f32(Ops.PART_FLOATS, 'splitk_part');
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
		o: { act?: K.Act; acc?: boolean; label?: string; fsqScale?: number } = {}
	): void {
		const act = o.act ?? 'none';
		const acc = !!o.acc;
		const label = o.label ?? `linear ${lin.N}x${lin.K}`;
		if (lin.fmt === 'f32' && M > 32 && act === 'none') {
			const code = K.gemmWGSL({ bias: !!lin.bias, acc });
			const u = this.arena.alloc([M, lin.N, lin.K, x.stride, x.off, y.stride, y.off, 0]);
			const b: (GPUBuffer | GPUBufferBinding)[] = [u, x.buf, lin.w, y.buf];
			if (lin.bias) b.push(lin.bias);
			this.d(prog, code, label, b, [ceil(lin.N, 64), ceil(M, 64), 1]);
			return;
		}
		if (M >= 2) {
			this.tiled(prog, x, lin, y, M, act, acc, label, o.fsqScale);
			return;
		}
		const MT = Ops.pickMT(M);
		const RPT = this.rpt(M);
		const align = lin.fmt === 'q4' || lin.fmt === 'q4a' ? 8 : lin.fmt === 'q8' ? 4 : lin.fmt === 'q3a' ? 1 : 2;
		if (x.stride % align || x.off % align) throw new Error(`${label}: x view not ${align}-aligned`);
		const code = K.linearWGSL({ fmt: lin.fmt, MT, RPT, bias: !!lin.bias, act, acc, sg: this.gpu.subgroups, G: lin.G, fsqScale: o.fsqScale });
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

	private tiled(prog: Program, x: View, lin: Linear, y: View, M: number, act: K.Act, acc: boolean, label: string, fsqScale?: number) {
		if (lin.K % 32) throw new Error(`${label}: K=${lin.K} not a multiple of 32`);
		const maxWg = this.gpu.device.limits.maxComputeWorkgroupStorageSize;
		const { MQ, NO, nT, mT, splits, kPer } = Ops.tileShape(M, lin.N, lin.K, this.targetWgs, maxWg);
		const split = splits > 1;
		if (split && splits * M * lin.N > Ops.PART_FLOATS) throw new Error(`${label}: split-K scratch too small`);
		const code = K.tiledWGSL({ fmt: lin.fmt, bias: !!lin.bias, act, acc, split, MQ, NO, G: lin.G, fsqScale });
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
	quantize(prog: Program, src: GPUBuffer, words: GPUBuffer, scales: GPUBuffer, nElems: number, fmt: QuantFmt, G: number) {
		const groups = nElems / G;
		const u = this.arena.alloc([groups, 0, 0, 0]);
		this.d(prog, K.quantizeWGSL(fmt, G), 'quantize', [u, src, words, scales], grid1(groups, 64));
	}

	rmsnorm(prog: Program, x: View, w: GPUBuffer, y: View, M: number, N: number, eps: number): void {
		const u = this.arena.alloc([N, x.stride, x.off, y.stride, y.off, { f: eps }, 0, 0]);
		this.d(prog, K.rmsnormWGSL(false), 'rmsnorm', [u, x.buf, w, y.buf], [M, 1, 1]);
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
			k = { buf: a.qkv.buf, s: st, o: qDim, b: a.L * st, h: 128 };
			v = { buf: a.qkv.buf, s: st, o: qDim + a.kvh * 128, b: a.L * st, h: 128 };
		}
		const us = this.arena.alloc([
			a.L, a.S, a.H, group, a.causal ? 1 : 0, a.past, a.usePos ? 1 : 0, a.qkv.stride,
			a.qkv.off, k.s, k.o, k.b, k.h, { f: scale }, 0, 0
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
		this.d(prog, K.guidanceWGSL(false), 'guidance', [u, vel, x], [B, 1, 1]);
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
