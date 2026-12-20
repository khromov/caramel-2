/** Every linear-kernel path (baseline GEMV / tiled / split-K x bf16 / f32 / q8 / q4 / q4a / q3a, plus the fast safe Z2/Z3 kernels) vs a CPU reference. */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { defaultPerfOpts, encodeSplit, Gpu, Program, refBuffer, refOffset, resolvePerfOpts, SlabPool, view, WorkBudget, type BufRef } from '../gpu';
import { Loader } from '../model';
import { memorySource, openSafetensors } from '../safetensors';
import { Ops, type Linear } from '../ops';
import { dequantize, quantize, unpack2x16float, weightBytesFor, type QuantFmt } from '../quant';
import { directLinearWGSL, lowBitGemvWGSL, lowBitRepackBytes, repackLowBitCpu } from '../kernels_fast';
import { GROUPS, linearWGSL } from '../kernels';
import { webgpu } from './harness';

let gpu: Gpu;
let ops: Ops;
beforeAll(async () => {
	gpu = await Gpu.create(await webgpu());
	ops = new Ops(gpu);
});
afterAll(() => {
	ops?.destroy();
	gpu?.destroy();
});

function rand(n: number, seed: number) {
	const a = new Float32Array(n);
	let s = seed >>> 0;
	for (let i = 0; i < n; i++) {
		s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
		a[i] = (s / 2 ** 32 - 0.5) * 2;
	}
	return a;
}
const toBf16 = (a: Float32Array) => {
	const u = new Uint32Array(a.buffer.slice(0));
	return Uint16Array.from(u, (v) => (v + 0x7fff + ((v >> 16) & 1)) >>> 16);
};
const fromBf16 = (b: Uint16Array) => new Float32Array(Uint32Array.from(b, (v) => v << 16).buffer);

const cases: [string, number, number, number][] = [
	// label, M, N, K
	['gemv', 1, 320, 512],
	['tiled small', 5, 256, 1024],
	['tiled wide (flow)', 22, 4096, 256],
	['tiled split-K', 22, 128, 2048],
	['tiled split-K M=2', 2, 256, 2048],
	['tiled multi m-tile', 70, 192, 256]
];

const linearConfigs: { label: string; fmt: 'bf16' | 'f32' | QuantFmt; G?: number }[] = [
	{ label: 'bf16', fmt: 'bf16' },
	{ label: 'f32', fmt: 'f32' },
	{ label: 'q8', fmt: 'q8' },
	{ label: 'q4', fmt: 'q4' },
	{ label: 'q4a-g32', fmt: 'q4a', G: 32 },
	{ label: 'q4a-g64', fmt: 'q4a', G: 64 },
	{ label: 'q3a-g32', fmt: 'q3a', G: 32 },
	{ label: 'q3a-g64', fmt: 'q3a', G: 64 }
];

describe('linear kernels', () => {
	for (const { label: fmtLabel, fmt, G } of linearConfigs) {
		it.each(cases)(`${fmtLabel} %s`, async (_label, M, N, K) => {
			const wf = rand(N * K, N * 7 + K);
			const x = rand(M * K, M + 3);
			const bias = rand(N, 99);
			const y0 = rand(M * N, 5);
			let lin: Linear;
			let ref: Float32Array;
			if (fmt === 'bf16') {
				const b = toBf16(wf);
				lin = { fmt, N, K, w: gpu.upload(b) };
				ref = fromBf16(b);
			} else if (fmt === 'f32') {
				lin = { fmt, N, K, w: gpu.upload(wf) };
				ref = wf;
			} else {
				const q = quantize(toBf16(wf), N, K, fmt, G);
				lin = { fmt, N, K, G: q.G, w: gpu.upload(q.words), scales: gpu.upload(q.scales) };
				ref = dequantize(q.words, q.scales, N, K, fmt, q.G);
				// Quantisation error itself stays small relative to the weights.
				let e = 0, n2 = 0;
				const wb = fromBf16(toBf16(wf));
				for (let i = 0; i < wb.length; i++) { e += (ref[i] - wb[i]) ** 2; n2 += wb[i] ** 2; }
				const maxRel = fmt === 'q8' ? 0.01 : fmt === 'q3a' ? 0.2 : 0.12;
				expect(Math.sqrt(e / n2)).toBeLessThan(maxRel);
			}
			lin.bias = gpu.upload(bias);
			// Write into a strided, offset view with accumulate + silu to cover the epilogue.
			const ys = N + 8;
			const ybuf = gpu.f32(M * ys + 4);
			const yinit = new Float32Array(M * ys + 4);
			for (let m = 0; m < M; m++) yinit.set(y0.subarray(m * N, (m + 1) * N), m * ys + 4);
			gpu.write(ybuf, 0, yinit);
			const prog = new Program();
			ops.linear(prog, view(gpu.upload(x), K), lin, { buf: ybuf, stride: ys, off: 4 }, M, { act: 'silu', acc: true });
			await prog.run(gpu);
			const got = await gpu.readF32(ybuf, M * ys + 4);
			let maxErr = 0;
			for (let m = 0; m < M; m++)
				for (let n = 0; n < N; n++) {
					let s = bias[n];
					for (let k = 0; k < K; k++) s += x[m * K + k] * ref[n * K + k];
					const want = y0[m * N + n] + s / (1 + Math.exp(-s));
					maxErr = Math.max(maxErr, Math.abs(got[m * ys + 4 + n] - want) / (1 + Math.abs(want)));
				}
			expect(maxErr).toBeLessThan(2e-5);
		});
	}
});

describe('GPU quantiser', () => {
	const qCases: [QuantFmt, number | undefined][] = [
		['q8', undefined],
		['q4', undefined],
		['q4a', 32],
		['q4a', 64],
		['q3a', 32],
		['q3a', 64]
	];

	it.each(qCases)('%s (G=%s) matches the CPU reference', async (fmt, G) => {
		const N = 96, K = 512;
		const bf = toBf16(rand(N * K, 7));
		const cpu = quantize(bf, N, K, fmt, G);
		const { wBytes, sBytes } = weightBytesFor(N, K, fmt, cpu.G);
		const words = gpu.buffer(wBytes);
		const scales = gpu.buffer(sBytes);
		const prog = new Program();
		ops.quantize(prog, gpu.upload(bf), words, scales, N * K, fmt, cpu.G);
		await prog.run(gpu);
		const rawScales = await gpu.read(scales, sBytes);
		const gw = new Uint32Array(await gpu.read(words, wBytes));
		const asym = fmt === 'q4a' || fmt === 'q3a';
		const gs = asym ? new Uint32Array(rawScales) : new Float32Array(rawScales);
		if (asym) {
			for (let i = 0; i < gs.length; i++) {
				const [gsx, gsy] = unpack2x16float(gs[i]);
				const [csx, csy] = unpack2x16float(cpu.scales[i]);
				expect(Math.abs(gsx - csx)).toBeLessThanOrEqual(Math.abs(csx) * 1e-3 + 1e-6);
				expect(Math.abs(gsy - csy)).toBeLessThanOrEqual(Math.abs(csy) * 1e-3 + 1e-6);
			}
		} else {
			for (let i = 0; i < gs.length; i++) {
				expect(Math.abs(gs[i] - cpu.scales[i])).toBeLessThanOrEqual(Math.abs(cpu.scales[i]) * 1e-6);
			}
		}
		const a = dequantize(gw, gs, N, K, fmt, cpu.G);
		const b = dequantize(cpu.words, cpu.scales, N, K, fmt, cpu.G);
		let diff = 0;
		for (let i = 0; i < a.length; i++) if (Math.abs(a[i] - b[i]) > 1e-6 * (1 + Math.abs(b[i]))) diff++;
		// f32 vs f64 rounding can flip an exact tie; anything more is a bug.
		expect(diff / a.length).toBeLessThan(1e-3);
	});
});

function cpuLinear(x: Float32Array, w: Float32Array, bias: Float32Array, y0: Float32Array, M: number, N: number, K: number, act: 'none' | 'silu', acc: boolean) {
	const out = new Float32Array(M * N);
	for (let m = 0; m < M; m++) {
		for (let n = 0; n < N; n++) {
			let s = bias[n];
			for (let k = 0; k < K; k++) s += x[m * K + k] * w[n * K + k];
			const v = act === 'silu' ? s / (1 + Math.exp(-s)) : s;
			out[m * N + n] = (acc ? y0[m * N + n] : 0) + v;
		}
	}
	return out;
}

describe('fast safe Z2/Z3 kernels', () => {
	it('defaultPerfOpts selects safe defaults by adapter capabilities', () => {
		const mk = (overrides: Partial<Gpu>) => defaultPerfOpts({ f16: false, subgroups: false, subgroupSize: 0, sdot: false, info: { vendor: '' }, ...overrides } as Gpu);
		expect(mk({ f16: true, subgroups: true, subgroupSize: 32, sdot: false, info: { vendor: 'Apple' } as GPUAdapterInfo })).toEqual({
			vocMode: 'f16_repack',
			q8Mode: 'f16_sg',
			lowBit: 'direct',
			bf16Direct: false,
			q8Direct: false,
			attnSmall: false,
			l11Prune: true,
			pipelineSync: true
		});
		expect(mk({ f16: true, subgroups: true, subgroupSize: 16, sdot: true, info: { vendor: 'ARM' } as GPUAdapterInfo })).toEqual({
			vocMode: 'f16_repack',
			q8Mode: 'sdot',
			lowBit: 'direct',
			bf16Direct: false,
			q8Direct: false,
			attnSmall: false,
			l11Prune: true,
			pipelineSync: true
		});
		// Non-ARM 32-wide sdot falls back to f16_sg.
		expect(mk({ f16: true, subgroups: true, subgroupSize: 32, sdot: true, info: { vendor: 'NVIDIA' } as GPUAdapterInfo }).q8Mode).toBe('f16_sg');
		// Subgroup-less / no-f16 fallback.
		expect(mk({})).toEqual({
			vocMode: 'f32_repack',
			q8Mode: 'baseline',
			lowBit: 'direct',
			bf16Direct: false,
			q8Direct: false,
			attnSmall: false,
			l11Prune: true,
			pipelineSync: true
		});
		// PowerVR (Pixel 10 Pro: 32..128-wide subgroups, so none enabled) takes the direct kernels.
		const dev = (overrides: Partial<Gpu>) => ({ f16: false, subgroups: false, subgroupSize: 0, sdot: false, info: { vendor: '' }, ...overrides }) as Gpu;
		const pvr = dev({ f16: true, subgroups: false, sdot: true, info: { vendor: 'img-tec', architecture: 'd-series' } as GPUAdapterInfo });
		expect(defaultPerfOpts(pvr)).toMatchObject({ q8Mode: 'f16_sg', bf16Direct: true, q8Direct: true, attnSmall: true });
		// attnSmall only on the measured architecture; the explicit-fma linear kernels vendor-wide.
		const otherPvr = dev({ f16: true, info: { vendor: 'img-tec', architecture: 'b-series' } as GPUAdapterInfo });
		expect(defaultPerfOpts(otherPvr)).toMatchObject({ bf16Direct: true, q8Direct: true, attnSmall: false });
		// Other vendors only when asked for.
		const apple = dev({ f16: true, info: { vendor: 'apple' } as GPUAdapterInfo });
		expect(resolvePerfOpts(apple)).toMatchObject({ bf16Direct: false, q8Direct: false, attnSmall: false });
		expect(resolvePerfOpts(apple, { bf16Direct: true, q8Direct: true }).bf16Direct).toBe(true);
	});

	it('resolvePerfOpts reports the modes that actually run', () => {
		const mk = (overrides: Partial<Gpu>) => ({ f16: false, subgroups: false, subgroupSize: 0, sdot: false, info: { vendor: '' }, ...overrides }) as Gpu;
		const mali = mk({ f16: true, subgroups: true, subgroupSize: 16, sdot: true, info: { vendor: 'arm' } as GPUAdapterInfo });
		expect(resolvePerfOpts(mali)).toEqual(defaultPerfOpts(mali));
		expect(resolvePerfOpts(mali, { q8Mode: 'baseline', l11Prune: false })).toEqual({
			vocMode: 'f16_repack',
			q8Mode: 'baseline',
			lowBit: 'direct',
			bf16Direct: false,
			q8Direct: false,
			attnSmall: false,
			l11Prune: false,
			pipelineSync: true
		});
		// Explicit choices the device cannot run are downgraded to the kernels that do run.
		const plain = mk({ subgroups: true, subgroupSize: 32 });
		expect(resolvePerfOpts(plain, { vocMode: 'f16_repack', q8Mode: 'sdot' })).toMatchObject({ vocMode: 'f32_repack', q8Mode: 'f16_sg' });
		expect(resolvePerfOpts(mk({ sdot: true }), { q8Mode: 'sdot' }).q8Mode).toBe('f16_sg');
	});

	it('vocoder fast linears never drop an activation', async () => {
		const vocOps = new Ops(gpu, { vocMode: 'f32_repack' });
		try {
			const M = 8, N = 64, K = 64;
			const wf = rand(N * K, 7), x = rand(M * K, 8), bias = rand(N, 9), y0 = new Float32Array(M * N);
			const prog = new Program();
			const ybuf = gpu.upload(y0);
			const lin: Linear = { fmt: 'f32', N, K, w: gpu.upload(wf), bias: gpu.upload(bias) };
			vocOps.linear(prog, view(gpu.upload(x), K), lin, view(ybuf, N), M, { act: 'silu' });
			await prog.run(gpu);
			const got = await gpu.readF32(ybuf, M * N);
			const want = cpuLinear(x, wf, bias, y0, M, N, K, 'silu', false);
			let maxErr = 0;
			for (let i = 0; i < want.length; i++) maxErr = Math.max(maxErr, Math.abs(got[i] - want[i]) / (1 + Math.abs(want[i])));
			expect(maxErr).toBeLessThan(2e-5);
			const f16: Linear = { fmt: 'f16', N, K, w: gpu.buffer(N * K * 2) };
			expect(() => vocOps.linear(new Program(), view(gpu.upload(x), K), f16, view(ybuf, N), M, { act: 'silu' })).toThrow(/act/);
		} finally {
			vocOps.destroy();
		}
	});

	it.each([
		['sg mode=256', 1, 320, 512],
		['sg mode=64', 3, 4096, 256],
		['tiled f16 small', 5, 256, 1024],
		['tiled f16 flow', 22, 4096, 256],
		['tiled f16 split-K', 22, 128, 2048]
	] as const)('q8 f16_sg %s matches CPU reference', async (_label, M, N, K) => {
		const wf = rand(N * K, N * 13 + K);
		const x = rand(M * K, M + 11);
		const bias = rand(N, 73);
		const y0 = rand(M * N, 19);
		const q = quantize(toBf16(wf), N, K, 'q8');
		const refW = dequantize(q.words, q.scales, N, K, 'q8', q.G);
		const lin: Linear = { fmt: 'q8', N, K, G: q.G, w: gpu.upload(q.words), scales: gpu.upload(q.scales), bias: gpu.upload(bias) };
		const f16Ops = new Ops(gpu, { q8Mode: 'f16_sg' });
		const ys = N + 8;
		const ybuf = gpu.f32(M * ys + 4);
		const yinit = new Float32Array(M * ys + 4);
		for (let m = 0; m < M; m++) yinit.set(y0.subarray(m * N, (m + 1) * N), m * ys + 4);
		gpu.write(ybuf, 0, yinit);
		const prog = new Program();
		f16Ops.linear(prog, view(gpu.upload(x), K), lin, { buf: ybuf, stride: ys, off: 4 }, M, { act: 'silu', acc: true });
		await prog.run(gpu);
		const got = await gpu.readF32(ybuf, M * ys + 4);
		f16Ops.destroy();
		const want = cpuLinear(x, refW, bias, y0, M, N, K, 'silu', true);
		let maxErr = 0, err = 0, norm = 0;
		for (let m = 0; m < M; m++) {
			for (let n = 0; n < N; n++) {
				const w = want[m * N + n];
				const g = got[m * ys + 4 + n];
				maxErr = Math.max(maxErr, Math.abs(g - w) / (1 + Math.abs(w)));
				err += (g - w) ** 2;
				norm += w ** 2;
			}
		}
		if (M > 4 && gpu.f16) {
			expect(Math.sqrt(err / norm)).toBeLessThan(5e-3);
			expect(maxErr).toBeLessThan(5e-2);
		} else {
			expect(maxErr).toBeLessThan(2e-5);
		}
	});

	it('q8 sdot (subgroup & repacked direct) matches CPU reference when supported', async (ctx) => {
		// skip(), not return: requireAssertions fails a test that asserts nothing.
		if (!gpu.sdot || !gpu.subgroups) ctx.skip();
		const sdotOps = new Ops(gpu, { q8Mode: 'sdot' });
		try {
			// Subgroup path (M <= 4)
			{
				const M = 3, N = 320, K = 512;
				const q = quantize(toBf16(rand(N * K, 29)), N, K, 'q8');
				const refW = dequantize(q.words, q.scales, N, K, 'q8', q.G);
				const x = rand(M * K, 37);
				const bias = rand(N, 43);
				const y0 = rand(M * N, 53);
				const lin: Linear = { fmt: 'q8', N, K, G: q.G, w: gpu.upload(q.words), scales: gpu.upload(q.scales), bias: gpu.upload(bias) };
				const ybuf = gpu.upload(y0);
				const prog = new Program();
				sdotOps.linear(prog, view(gpu.upload(x), K), lin, view(ybuf, N), M, { act: 'silu', acc: true });
				await prog.run(gpu);
				const got = await gpu.readF32(ybuf, M * N);
				const want = cpuLinear(x, refW, bias, y0, M, N, K, 'silu', true);
				let err = 0, norm = 0;
				for (let i = 0; i < want.length; i++) { err += (got[i] - want[i]) ** 2; norm += want[i] ** 2; }
				expect(Math.sqrt(err / norm)).toBeLessThan(0.02);
			}
			// Repacked direct path (M > 4, incl. M = 20 and M = 22)
			for (const [M, N, K, tn, wgX] of [[5, 256, 1024, 4, 16], [20, 256, 1024, 4, 8], [22, 512, 512, 4, 8]] as const) {
				const q = quantize(toBf16(rand(N * K, M * 31)), N, K, 'q8');
				const refW = dequantize(q.words, q.scales, N, K, 'q8', q.G);
				const x = rand(M * K, M + 7);
				const bias = rand(N, 61);
				const y0 = rand(M * N, 67);
				const tileN = tn * wgX;
				const nTiles = Math.ceil(N / tileN);
				const wRep = gpu.buffer(nTiles * (K / 16) * tileN * 16);
				const sRep = gpu.buffer(nTiles * (K / 64) * tileN * 4);
				const ybuf = gpu.upload(y0);
				const prog = new Program();
				sdotOps.repackQ8(prog, gpu.upload(q.words), gpu.upload(q.scales), wRep, sRep, N, K, tn, wgX);
				const lin: Linear = { fmt: 'q8', N, K, G: q.G, w: wRep, scales: sRep, bias: gpu.upload(bias), repack: { tn, wgX } };
				sdotOps.linear(prog, view(gpu.upload(x), K), lin, view(ybuf, N), M, { act: 'silu', acc: true });
				await prog.run(gpu);
				const got = await gpu.readF32(ybuf, M * N);
				const want = cpuLinear(x, refW, bias, y0, M, N, K, 'silu', true);
				let err = 0, norm = 0;
				for (let i = 0; i < want.length; i++) { err += (got[i] - want[i]) ** 2; norm += want[i] ** 2; }
				expect(Math.sqrt(err / norm)).toBeLessThan(0.02);
			}
		} finally {
			sdotOps.destroy();
		}
	});

	it('vocoder f32_repack (subgroup & repacked) matches CPU reference', async () => {
		const vocOps = new Ops(gpu, { vocMode: 'f32_repack' });
		try {
			const runAndCheck = async (M: number, N: number, K: number, repackTile: boolean) => {
				const wf = rand(N * K, N * 5 + K);
				const x = rand(M * K, M + 9);
				const bias = rand(N, 81);
				const y0 = rand(M * N, 13);
				let lin: Linear;
				const prog = new Program();
				if (repackTile) {
					const tn = 4, wgX = 8, tileN = tn * wgX, nTiles = Math.ceil(N / tileN);
					const dst = gpu.buffer(nTiles * (K / 4) * tileN * 16);
					vocOps.repackVocoder(prog, gpu.upload(wf), dst, N, K, 'f32_repack', tn, wgX);
					lin = { fmt: 'f32', N, K, w: dst, bias: gpu.upload(bias), repack: { tn, wgX } };
				} else {
					lin = { fmt: 'f32', N, K, w: gpu.upload(wf), bias: gpu.upload(bias) };
				}
				const ybuf = gpu.upload(y0);
				vocOps.linear(prog, view(gpu.upload(x), K), lin, view(ybuf, N), M, { acc: true });
				await prog.run(gpu);
				const got = await gpu.readF32(ybuf, M * N);
				const want = cpuLinear(x, wf, bias, y0, M, N, K, 'none', true);
				let maxErr = 0;
				for (let i = 0; i < want.length; i++) maxErr = Math.max(maxErr, Math.abs(got[i] - want[i]) / (1 + Math.abs(want[i])));
				expect(maxErr).toBeLessThan(2e-5);
			};
			if (gpu.subgroups) await runAndCheck(8, 128, 64, false);
			await runAndCheck(32, 100, 64, true);
		} finally {
			vocOps.destroy();
		}
	});

	it('vocoder f16_repack (subgroup, direct f16, repacked f16) matches CPU reference', async (ctx) => {
		if (!gpu.f16) ctx.skip();
		const vocOps = new Ops(gpu, { vocMode: 'f16_repack' });
		try {
			for (const [M, N, K, kind] of [
				[4, 128, 64, 'f16_direct'],
				[32, 100, 64, 'f16_direct'],
				[32, 100, 64, 'f16_repack']
			] as const) {
				const wf = rand(N * K, N * 9 + K);
				const x = rand(M * K, M + 15);
				const bias = rand(N, 89);
				const y0 = rand(M * N, 21);
				const tn = 4, wgX = 8, tileN = tn * wgX, nTiles = Math.ceil(N / tileN);
				const bytes = kind === 'f16_direct' ? N * K * 2 : nTiles * (K / 4) * tileN * 8;
				const dst = gpu.buffer(bytes);
				const prog = new Program();
				vocOps.repackVocoder(prog, gpu.upload(wf), dst, N, K, kind, tn, wgX);
				const lin: Linear = {
					fmt: 'f16',
					N,
					K,
					w: dst,
					bias: gpu.upload(bias),
					repack: kind === 'f16_repack' ? { tn, wgX } : undefined
				};
				const ybuf = gpu.upload(y0);
				vocOps.linear(prog, view(gpu.upload(x), K), lin, view(ybuf, N), M, { acc: true });
				await prog.run(gpu);
				const got = await gpu.readF32(ybuf, M * N);
				const want = cpuLinear(x, wf, bias, y0, M, N, K, 'none', true);
				let err = 0, norm = 0;
				for (let i = 0; i < want.length; i++) { err += (got[i] - want[i]) ** 2; norm += want[i] ** 2; }
				expect(Math.sqrt(err / norm)).toBeLessThan(5e-3);
			}
		} finally {
			vocOps.destroy();
		}
	});

	it('subgroup rmsnorm and guidance match baseline', async (ctx) => {
		if (!gpu.subgroups) ctx.skip();
		const sgOps = new Ops(gpu, { q8Mode: 'f16_sg' });
		try {
			// RMSNorm
			const M = 4, N = 2048;
			const x = rand(M * N, 101);
			const w = rand(N, 103);
			const yBase = gpu.f32(M * N);
			const ySg = gpu.f32(M * N);
			const p1 = new Program();
			const p2 = new Program();
			const xBuf = gpu.upload(x);
			const wBuf = gpu.upload(w);
			ops.rmsnorm(p1, view(xBuf, N), wBuf, view(yBase, N), M, N, 1e-5);
			sgOps.rmsnorm(p2, view(xBuf, N), wBuf, view(ySg, N), M, N, 1e-5);
			await p1.run(gpu);
			await p2.run(gpu);
			const gBase = await gpu.readF32(yBase, M * N);
			const gSg = await gpu.readF32(ySg, M * N);
			let maxDiff = 0;
			for (let i = 0; i < gBase.length; i++) maxDiff = Math.max(maxDiff, Math.abs(gBase[i] - gSg[i]));
			expect(maxDiff).toBeLessThan(1e-5);

			// Guidance
			const B = 2, seq = 4;
			const vel = rand(2 * B * seq * 64, 107);
			const xInit = rand(B * 256, 109);
			const xBase = gpu.upload(xInit);
			const xSg = gpu.upload(xInit);
			const velBuf = gpu.upload(vel);
			const gp1 = new Program();
			const gp2 = new Program();
			ops.guidance(gp1, velBuf, xBase, 0, B * seq, 2.0, 0.0625, B, seq);
			sgOps.guidance(gp2, velBuf, xSg, 0, B * seq, 2.0, 0.0625, B, seq);
			await gp1.run(gpu);
			await gp2.run(gpu);
			const gb = await gpu.readF32(xBase, B * 256);
			const gs = await gpu.readF32(xSg, B * 256);
			let gDiff = 0;
			for (let i = 0; i < gb.length; i++) gDiff = Math.max(gDiff, Math.abs(gb[i] - gs[i]));
			expect(gDiff).toBeLessThan(1e-5);
		} finally {
			sgOps.destroy();
		}
	});
});

/** Bitwise equality of two f32 arrays (as raw bits): the zero-functional-change check. */
function sameBits(a: Float32Array, b: Float32Array): number {
	const ua = new Uint32Array(a.buffer, a.byteOffset, a.length);
	const ub = new Uint32Array(b.buffer, b.byteOffset, b.length);
	let diff = 0;
	for (let i = 0; i < ua.length; i++) if (ua[i] !== ub[i]) diff++;
	return diff;
}

describe('direct q4a/q3a kernels are bit-identical to tiledWGSL', () => {
	// label, M, N, K: covers M = 2..4 (AR LMs), 5..32 (encoder, pruned flow), split-K, partial tiles.
	const shapes: [string, number, number, number][] = [
		['M=2 split-K', 2, 256, 2048],
		['M=4', 4, 320, 512],
		['M=4 split-K', 4, 192, 1536],
		['M=5', 5, 256, 1024],
		['M=20 wide', 20, 4096, 256],
		['M=20 split-K', 20, 128, 2048],
		['M=32 split-K', 32, 128, 1024],
		['M=22 partial N', 22, 100, 512],
		['M=70 (tiled fallback)', 70, 192, 256],
		['M=88 (tiled fallback)', 88, 96, 1024],
		['M=1 GEMV', 1, 320, 2048],
		['M=1 GEMV partial', 1, 100, 512]
	];
	// [fmt, G, epilogues]: the presets' formats get every epilogue.
	const fmts: [QuantFmt, number, string[]][] = [
		['q4a', 32, ['bias+silu+acc', 'plain', 'fsq']],
		['q4a', 64, ['bias+silu+acc']],
		['q3a', 64, ['bias+silu+acc', 'plain', 'fsq']],
		['q3a', 32, ['plain']]
	];
	const epilogues = [
		{ label: 'bias+silu+acc', bias: true, act: 'silu' as const, acc: true },
		{ label: 'plain', bias: false, act: 'none' as const, acc: false },
		{ label: 'fsq', bias: true, act: 'fsq' as const, acc: false }
	];
	let tiledOps: Ops;
	let directOps: Ops;
	beforeAll(() => {
		tiledOps = new Ops(gpu, { lowBit: 'tiled' });
		directOps = new Ops(gpu, { lowBit: 'direct' });
	});
	afterAll(() => {
		tiledOps?.destroy();
		directOps?.destroy();
	});

	const run = async (o: Ops, lin: Linear, x: Float32Array, y0: Float32Array, M: number, ep: (typeof epilogues)[number]) => {
		const N = lin.N, K = lin.K;
		const ys = N + 8;
		const ybuf = gpu.f32(M * ys + 4);
		const yinit = new Float32Array(M * ys + 4);
		for (let m = 0; m < M; m++) yinit.set(y0.subarray(m * N, (m + 1) * N), m * ys + 4);
		gpu.write(ybuf, 0, yinit);
		const prog = new Program();
		o.linear(prog, view(gpu.upload(x), K), lin, { buf: ybuf, stride: ys, off: 4 }, M, { act: ep.act, acc: ep.acc, fsqScale: 9 });
		await prog.run(gpu);
		return gpu.readF32(ybuf, M * ys + 4);
	};

	for (const [fmt, G, eps] of fmts) {
		for (const ep of epilogues.filter((e) => eps.includes(e.label))) {
			// Every shape with the full epilogue; a few shapes for the others (CI's lavapipe compiles slowly).
			const sh = ep.label === 'bias+silu+acc' ? shapes : shapes.filter(([l]) => ['M=4', 'M=20 split-K', 'M=70 (tiled fallback)', 'M=1 GEMV'].includes(l));
			it.each(sh)(`${fmt}-g${G} ${ep.label} %s`, async (_label, M, N, K) => {
				const q = quantize(toBf16(rand(N * K, N * 11 + K + G)), N, K, fmt, G);
				const lin: Linear = { fmt, N, K, G, w: gpu.upload(q.words), scales: gpu.upload(q.scales) };
				if (ep.bias) lin.bias = gpu.upload(rand(N, 77));
				const x = rand(M * K, M * 5 + 1);
				const y0 = rand(M * N, 3);
				const want = await run(tiledOps, lin, x, y0, M, ep);
				const got = await run(directOps, lin, x, y0, M, ep);
				expect(sameBits(got, want)).toBe(0);
				// Tile-interleaved weights (the flow decoder's layout, never used at M = 1), from the GPU and the CPU repack.
				if (fmt !== 'q4a' || M === 1) return;
				for (const tn of [2, 4]) {
					const rb = lowBitRepackBytes(N, K, G, tn);
					const wr = gpu.buffer(rb.wBytes);
					const sr = gpu.buffer(rb.sBytes);
					const prog = new Program();
					directOps.repackLowBit(prog, lin.w, lin.scales!, wr, sr, N, K, G, tn);
					await prog.run(gpu);
					const cpu = repackLowBitCpu(q.words, q.scales as Uint32Array, N, K, G, tn);
					expect(sameBits(new Float32Array(await gpu.read(wr, rb.wBytes)), new Float32Array(cpu.w.buffer))).toBe(0);
					expect(sameBits(new Float32Array(await gpu.read(sr, rb.sBytes)), new Float32Array(cpu.s.buffer))).toBe(0);
					const rep: Linear = { ...lin, w: wr, scales: sr, repack: { tn, wgX: 16 } };
					expect(sameBits(await run(directOps, rep, x, y0, M, ep), want)).toBe(0);
				}
			});
		}
	}
});

describe('M = 1 q4a/q3a GEMV is bit-identical to linearWGSL (workgroup-tree reduction)', () => {
	const cases: ['q4a' | 'q3a', number, number, number, boolean][] = [
		['q4a', 32, 320, 2048, true],
		['q4a', 64, 100, 512, false],
		['q3a', 64, 320, 2048, true],
		['q3a', 32, 100, 512, false]
	];
	for (const [fmt, G, N, K, epi] of cases) it(`${fmt} G=${G} N=${N} K=${K} epilogue=${epi}`, async (ctx) => {
		if (!gpu.subgroups) ctx.skip();
		const q = quantize(toBf16(rand(N * K, N + K + G)), N, K, fmt, G);
		const w = gpu.upload(q.words);
		const sc = gpu.upload(q.scales);
		const bias = gpu.upload(rand(N, 31));
		const x = gpu.upload(rand(K + 8, 17));
		const y0 = rand(N + 4, 23);
		const RPT = 4;
		const outs: Float32Array[] = [];
		for (const which of ['tree', 'port']) {
			const code =
				which === 'tree'
					? linearWGSL({ fmt, MT: 1, RPT, bias: epi, act: epi ? 'silu' : 'none', acc: epi, sg: false, G })
					: lowBitGemvWGSL({ fmt, G, rpt: RPT, sgsPerWg: 8, bias: epi, act: epi ? 'silu' : 'none', acc: epi });
			const pipe = gpu.pipeline(code, which);
			const ybuf = gpu.upload(y0);
			const u = ops.arena.alloc([1, N, K, K, 8, N, 4, 0]);
			const b: (GPUBuffer | GPUBufferBinding)[] = [u, x, w, ybuf, sc];
			if (epi) b.push(bias);
			const prog = new Program();
			const per = which === 'tree' ? GROUPS * RPT : 8 * RPT;
			prog.push({ pipeline: pipe, bindGroup: gpu.bind(pipe, b), grid: [Math.ceil(N / per), 1, 1], label: which });
			await prog.run(gpu);
			outs.push(await gpu.readF32(ybuf, N + 4));
		}
		expect(sameBits(outs[1], outs[0])).toBe(0);
	});
});

describe('rmsnorm / siluMul fused with the SDOT quantiser are bit-identical', () => {
	// [label, M, hidden N, inter I, repacked]: flow decoder and encoder (repacked), base LM (M <= 4).
	const shapes: [string, number, number, number, boolean][] = [
		['flow M=88', 88, 1024, 4096, true],
		['encoder M=20', 20, 1024, 4096, true],
		['pruned M=4 repacked', 4, 1024, 4096, true],
		['LM M=4', 4, 2048, 3072, false],
		['LM M=1', 1, 2048, 3072, false]
	];
	for (const [label, M, N, I, repacked] of shapes) {
		it(label, async (ctx) => {
			if (!gpu.sdot || !gpu.subgroups) ctx.skip();
			const mk = (n: number, k: number, seed: number): Linear => {
				const q = quantize(toBf16(rand(n * k, seed)), n, k, 'q8');
				if (!repacked) return { fmt: 'q8', N: n, K: k, G: 64, w: gpu.upload(q.words), scales: gpu.upload(q.scales) };
				const tn = 4, wgX = 16, tileN = tn * wgX, nT = Math.ceil(n / tileN);
				const w = gpu.buffer(nT * (k / 16) * tileN * 16);
				const s = gpu.buffer(nT * (k / 64) * tileN * 4);
				const p = new Program();
				ops.repackQ8(p, gpu.upload(q.words), gpu.upload(q.scales), w, s, n, k, tn, wgX);
				void p.run(gpu);
				return { fmt: 'q8', N: n, K: k, G: 64, w, scales: s, repack: { tn, wgX } };
			};
			const gu = mk(2 * I, N, 11);
			const down = mk(N, I, 13);
			const x = gpu.upload(rand(M * N, 17).map((v) => v * 4));
			const wn = gpu.upload(rand(N, 19));
			const outs: Float32Array[] = [];
			for (const fuse of [false, true]) {
				const o = new Ops(gpu, { q8Mode: 'sdot' });
				o.fuseQuantX = fuse;
				const hn = gpu.f32(M * N);
				const guOut = gpu.f32(M * 2 * I);
				const act = gpu.f32(M * I);
				const y = gpu.upload(rand(M * N, 23));
				const prog = new Program();
				o.normLinear(prog, view(x, N), wn, view(hn, N), gu, view(guOut, 2 * I), M, N, 1e-5);
				o.siluMulLinear(prog, guOut, act, down, view(y, N), M, I, { acc: true });
				const labels = prog.ops.map((d) => d.label);
				expect(labels.includes('rmsnorm_quantX') && labels.includes('silu_mul_quantX')).toBe(fuse);
				await prog.run(gpu);
				outs.push(new Float32Array([...(await gpu.readF32(guOut, M * 2 * I)), ...(await gpu.readF32(y, M * N))]));
				o.destroy();
			}
			expect(sameBits(outs[1], outs[0])).toBe(0);
		});
	}
});

describe('direct q4a/q3a kernels with offset / strided x views match tiledWGSL', () => {
	// [label, fmt, G, M, N, K, x row stride, x element offset, repack tn]. The model reads x at an offset,
	// e.g. the prefill fusion over rows(view(encOut, 2H), off); 4-aligned views take the direct kernels,
	// others fall back to tiledWGSL. The last case is a real flow-decoder shape (o_proj, repacked).
	const cases: [string, 'q4a' | 'q3a', number, number, number, number, number, number, number][] = [
		['M=4 rows at an offset', 'q4a', 32, 4, 192, 512, 512, 3 * 512, 4],
		['M=20 strided + offset', 'q3a', 64, 20, 128, 1024, 2048, 64, 0],
		['M=5 strided + offset', 'q4a', 64, 5, 96, 512, 1024, 512, 2],
		['M=1 at an offset', 'q4a', 32, 1, 320, 1024, 1024, 2 * 1024, 0],
		['M=1 q3a at an offset', 'q3a', 64, 1, 100, 512, 512, 512, 0],
		['M=4 unaligned (tiled fallback)', 'q4a', 32, 4, 64, 256, 258, 2, 0],
		['flow o_proj M=88 (repacked)', 'q4a', 32, 88, 1024, 2048, 2048, 0, 2]
	];
	for (const [label, fmt, G, M, N, K, xs, xo, tn] of cases) {
		it(label, async () => {
			const q = quantize(toBf16(rand(N * K, N + K + M)), N, K, fmt, G);
			const lin: Linear = { fmt, N, K, G, w: gpu.upload(q.words), scales: gpu.upload(q.scales), bias: gpu.upload(rand(N, 5)) };
			const xbuf = gpu.upload(rand(xo + M * xs, 41));
			const y0 = rand(M * N, 43);
			const runWith = async (o: Ops, l: Linear) => {
				const ybuf = gpu.upload(y0);
				const prog = new Program();
				o.linear(prog, { buf: xbuf, stride: xs, off: xo }, l, view(ybuf, N), M, { act: 'silu', acc: true });
				await prog.run(gpu);
				return gpu.readF32(ybuf, M * N);
			};
			const tiledOps = new Ops(gpu, { lowBit: 'tiled' });
			const directOps = new Ops(gpu, { lowBit: 'direct' });
			try {
				const want = await runWith(tiledOps, lin);
				expect(sameBits(await runWith(directOps, lin), want)).toBe(0);
				if (tn) {
					const rb = lowBitRepackBytes(N, K, G, tn);
					const cpu = repackLowBitCpu(q.words, q.scales as Uint32Array, N, K, G, tn);
					const rep: Linear = { ...lin, w: gpu.upload(cpu.w), scales: gpu.upload(cpu.s), repack: { tn, wgX: 16 } };
					expect(rb.wBytes).toBe(cpu.w.byteLength);
					expect(sameBits(await runWith(directOps, rep), want)).toBe(0);
				}
			} finally {
				tiledOps.destroy();
				directOps.destroy();
			}
		});
	}
});

/** A safetensors file in memory holding the given bf16 tensors. */
function bf16Safetensors(tensors: Record<string, { shape: number[]; data: Uint16Array }>): Uint8Array {
	const header: Record<string, unknown> = {};
	let off = 0;
	for (const [name, t] of Object.entries(tensors)) {
		header[name] = { dtype: 'BF16', shape: t.shape, data_offsets: [off, off + t.data.byteLength] };
		off += t.data.byteLength;
	}
	let json = JSON.stringify(header);
	while ((8 + json.length) % 8) json += ' ';
	const out = new Uint8Array(8 + json.length + off);
	new DataView(out.buffer).setBigUint64(0, BigInt(json.length), true);
	out.set(new TextEncoder().encode(json), 8);
	let o = 8 + json.length;
	for (const t of Object.values(tensors)) {
		out.set(new Uint8Array(t.data.buffer, t.data.byteOffset, t.data.byteLength), o);
		o += t.data.byteLength;
	}
	return out;
}

const readRef = async (r: BufRef, bytes: number) => new Uint8Array(await gpu.read(refBuffer(r), bytes, refOffset(r)));

describe('load-time staging ring and weight slabs', () => {
	// Small tensors keep every staging upload under 4 MiB, so the Loader stages them in the
	// StagingRing and places the weights in slabs. The reference quantises and repacks the same
	// bf16 bytes with buffers of their own, as before either existed.
	let fastOps: Ops;
	beforeAll(() => {
		fastOps = new Ops(gpu, resolvePerfOpts(gpu));
	});
	afterAll(() => fastOps?.destroy());

	const loadCases: { label: string; fmt: QuantFmt | 'bf16'; G?: number; parts: number[]; K: number; lowBitTn?: number; sdotRepack?: boolean }[] = [
		{ label: 'q4a G32, GPU low-bit repack, two fused parts', fmt: 'q4a', G: 32, parts: [96, 64], K: 256, lowBitTn: 4 },
		{ label: 'q4a G64, GPU low-bit repack', fmt: 'q4a', G: 64, parts: [128], K: 512, lowBitTn: 2 },
		{ label: 'q8 G64, sdot repack when supported', fmt: 'q8', G: 64, parts: [128, 64], K: 256, sdotRepack: true },
		{ label: 'q3a G64, no repack', fmt: 'q3a', G: 64, parts: [96], K: 256 },
		{ label: 'bf16', fmt: 'bf16', parts: [80], K: 128 }
	];
	for (const c of loadCases) {
		it(c.label, async () => {
			const N = c.parts.reduce((a, b) => a + b, 0);
			const tensors: Record<string, { shape: number[]; data: Uint16Array }> = {};
			c.parts.forEach((n, i) => (tensors[`w${i}`] = { shape: [n, c.K], data: toBf16(rand(n * c.K, 31 + i * 7 + c.K)) }));
			const st = await openSafetensors(memorySource(bf16Safetensors(tensors)));
			const names = Object.keys(tensors);
			const repack = c.sdotRepack ? { tn: 4, wgX: 16 } : undefined;
			gpu.device.pushErrorScope('validation');
			const L = new Loader(gpu, fastOps, st, { name: 'test', linear: () => ({ fmt: c.fmt }) });
			const lin = await L.linear(names, undefined, c.fmt === 'bf16' ? 'bf16' : { fmt: c.fmt, G: c.G }, repack, c.lowBitTn);
			await L.finish();
			await gpu.device.queue.onSubmittedWorkDone();
			const err = await gpu.device.popErrorScope();
			expect(err?.message ?? null).toBeNull();

			// Reference: the same bf16 bytes through quantise (+ repack) in buffers of their own.
			const all = new Uint16Array(N * c.K);
			let o = 0;
			for (const t of Object.values(tensors)) {
				all.set(t.data, o);
				o += t.data.length;
			}
			if (c.fmt === 'bf16') {
				expect(lin.fmt).toBe('bf16');
				expect(await readRef(lin.w, N * c.K * 2)).toEqual(new Uint8Array(all.buffer));
				return;
			}
			const G = c.G!;
			const { wBytes, sBytes } = weightBytesFor(N, c.K, c.fmt, G);
			const src = gpu.upload(all);
			const w = gpu.buffer(wBytes);
			const sc = gpu.buffer(sBytes);
			const prog = new Program();
			fastOps.quantize(prog, src, w, sc, N * c.K, c.fmt, G);
			let refW: BufRef = w;
			let refS: BufRef = sc;
			let bytesW = wBytes;
			let bytesS = sBytes;
			if (lin.repack && c.fmt === 'q4a') {
				const rb = lowBitRepackBytes(N, c.K, G, c.lowBitTn!);
				refW = gpu.buffer(rb.wBytes);
				refS = gpu.buffer(rb.sBytes);
				bytesW = rb.wBytes;
				bytesS = rb.sBytes;
				fastOps.repackLowBit(prog, w, sc, refW, refS, N, c.K, G, c.lowBitTn!);
			} else if (lin.repack && c.fmt === 'q8') {
				const tileN = repack!.tn * repack!.wgX;
				const nTiles = Math.ceil(N / tileN);
				bytesW = nTiles * (c.K / 16) * tileN * 16;
				bytesS = nTiles * (c.K / 64) * tileN * 4;
				refW = gpu.buffer(bytesW);
				refS = gpu.buffer(bytesS);
				fastOps.repackQ8(prog, w, sc, refW, refS, N, c.K, repack!.tn, repack!.wgX);
			}
			await prog.run(gpu);
			if (c.lowBitTn && fastOps.lowBit === 'direct') expect(lin.repack?.tn).toBe(c.lowBitTn);
			expect(await readRef(lin.w, bytesW)).toEqual(await readRef(refW, bytesW));
			expect(await readRef(lin.scales!, bytesS)).toEqual(await readRef(refS, bytesS));
		});
	}

	// Slab-bound weights (non-zero binding offsets) give the same output bits as weights in buffers of their own.
	const slabFormats: { label: string; fmt: 'bf16' | 'f32' | QuantFmt; G?: number }[] = [
		{ label: 'bf16', fmt: 'bf16' },
		{ label: 'f32', fmt: 'f32' },
		{ label: 'q8', fmt: 'q8', G: 64 },
		{ label: 'q4a G32', fmt: 'q4a', G: 32 },
		{ label: 'q3a G64', fmt: 'q3a', G: 64 }
	];
	for (const f of slabFormats) {
		it.each([1, 4, 22])(`Ops.linear ${f.label}: slab-bound weights match own buffers bitwise, M=%i`, async (M) => {
			const N = 192;
			const K = 256;
			const wf = rand(N * K, 17 + M);
			const x = gpu.upload(rand(M * K, 5 + M));
			const biasData = rand(N, 3);
			let words: ArrayBufferView;
			let scales: ArrayBufferView | null = null;
			let G: number | undefined;
			if (f.fmt === 'bf16') words = toBf16(wf);
			else if (f.fmt === 'f32') words = wf;
			else {
				const q = quantize(toBf16(wf), N, K, f.fmt, f.G);
				words = q.words;
				scales = q.scales;
				G = q.G;
			}
			const own: Linear = { fmt: f.fmt, N, K, G, w: gpu.upload(words), bias: gpu.upload(biasData) };
			if (scales) own.scales = gpu.upload(scales);
			const pool = new SlabPool(gpu, 'test-slab');
			pool.alloc(1000); // something before, so the weights sit at a non-zero offset
			const put = (d: ArrayBufferView) => {
				const r = pool.alloc(d.byteLength);
				gpu.write(r, 0, d);
				return r;
			};
			const slab: Linear = { fmt: f.fmt, N, K, G, w: put(words), bias: put(biasData) };
			if (scales) slab.scales = put(scales);
			expect(refOffset(slab.w)).toBeGreaterThan(0);
			const outs: Uint8Array[] = [];
			for (const lin of [own, slab]) {
				const y = gpu.f32(M * N);
				const prog = new Program();
				fastOps.linear(prog, view(x, K), lin, view(y, N), M, { act: 'silu' });
				await prog.run(gpu);
				outs.push(new Uint8Array(await gpu.read(y, M * N * 4)));
			}
			expect(outs[1]).toEqual(outs[0]);
		});
	}
});

describe('directLinearWGSL (bf16Direct, q8Direct) is bit-identical to tiledWGSL', () => {
	// label, M, N, K, x stride pad, x offset: AR (M = 2..4), encoder / pruned flow (M = 5..32), flow
	// (M = 88), vocoder (M = 15360, K = 32), split-K, partial tiles, strided and unaligned views.
	const shapes: [string, number, number, number, number, number][] = [
		['M=2 split-K', 2, 256, 2048, 0, 0],
		['M=4', 4, 320, 512, 0, 0],
		['M=4 split-K', 4, 192, 1536, 0, 0],
		['M=5', 5, 256, 1024, 0, 0],
		['M=20 wide', 20, 4096, 256, 0, 0],
		['M=22 split-K', 22, 128, 2048, 0, 0],
		['M=22 partial N', 22, 100, 512, 0, 0],
		['M=88', 88, 1024, 512, 0, 0],
		['M=88 partial N', 88, 96, 1024, 0, 0],
		['M=1500 K=32', 1500, 32, 32, 0, 0],
		['M=4 strided x', 4, 256, 512, 64, 32],
		['M=20 strided x split-K', 20, 128, 1024, 32, 4],
		['M=4 unaligned x (tiledWGSL)', 4, 128, 256, 1, 3]
	];
	const epilogues = [
		{ label: 'bias+silu+acc', bias: true, act: 'silu' as const, acc: true },
		{ label: 'plain', bias: false, act: 'none' as const, acc: false },
		{ label: 'bias+fsq', bias: true, act: 'fsq' as const, acc: false }
	];
	// q8Mode baseline sends q8 at every M >= 2 to tiledWGSL, which q8Direct replaces bit for bit (on
	// PowerVR that is M = 2..4), so the comparison runs on any GPU.
	let tiledOps: Ops;
	let directOps: Ops;
	beforeAll(() => {
		tiledOps = new Ops(gpu, { q8Mode: 'baseline' });
		directOps = new Ops(gpu, { q8Mode: 'baseline', bf16Direct: true, q8Direct: true });
	});
	afterAll(() => {
		tiledOps?.destroy();
		directOps?.destroy();
	});
	const q8Shapes: [string, number, number, number, number, number][] = [...shapes.filter(([, M]) => M <= 88), ['M=33', 33, 128, 256, 0, 0]];
	const cases: { fmt: 'bf16' | 'q8'; G?: number; ep: (typeof epilogues)[number] }[] = [];
	for (const ep of epilogues) cases.push({ fmt: 'bf16', ep }, { fmt: 'q8', G: 64, ep });
	cases.push({ fmt: 'q8', G: 32, ep: epilogues[0] });

	// The direct kernel reads one scale per 8 K values, so q8 groups that are not whole 8-value
	// steps (eval-only specs; shipped q8 is G = 64) keep tiledWGSL, with tiledWGSL's bits.
	it.each([4, 12, 20])('q8 G=%i keeps tiledWGSL (bitwise, same pipelines)', async (G) => {
		const M = 4;
		const N = 96;
		const K = 32 * G; // a multiple of both G and the 32-wide K tile
		const q = quantize(toBf16(rand(N * K, G)), N, K, 'q8', G);
		const lin: Linear = { fmt: 'q8', N, K, G, w: gpu.upload(q.words), scales: gpu.upload(q.scales), bias: gpu.upload(rand(N, 5)) };
		const x = gpu.upload(rand(M * K, 7));
		const outs: Float32Array[] = [];
		const pipes: GPUComputePipeline[][] = [];
		for (const o of [tiledOps, directOps]) {
			const y = gpu.upload(rand(M * N, 3));
			const prog = new Program();
			o.linear(prog, view(x, K), lin, view(y, N), M, { act: 'silu', acc: true });
			await prog.run(gpu);
			outs.push(await gpu.readF32(y, M * N));
			pipes.push(prog.ops.map((d) => d.pipeline));
		}
		expect(sameBits(outs[1], outs[0])).toBe(0);
		expect(pipes[1].every((p, i) => p === pipes[0][i]) && pipes[1].length === pipes[0].length).toBe(true);
		// The generator refuses such a group outright.
		expect(() => directLinearWGSL({ fmt: 'q8', G, tm: 4, tn: 2, wgX: 16, wgY: 1, repack: false, split: false, bias: false, act: 'none', acc: false })).toThrow();
	});
	for (const { fmt, G, ep } of cases) {
		const all = fmt === 'bf16' ? shapes : q8Shapes;
		const sh = ep.label === 'bias+silu+acc' && G !== 32 ? all : all.filter(([l]) => ['M=4', 'M=22 split-K', 'M=88', 'M=4 strided x'].includes(l));
		it.each(sh)(`${fmt}${G ? '-g' + G : ''} ${ep.label} %s`, async (_l, M, N, K, pad, xo) => {
			let lin: Linear;
			if (fmt === 'bf16') lin = { fmt: 'bf16', N, K, w: gpu.upload(toBf16(rand(N * K, N + K))) };
			else {
				const q = quantize(toBf16(rand(N * K, N + K)), N, K, 'q8', G);
				lin = { fmt: 'q8', N, K, G, w: gpu.upload(q.words), scales: gpu.upload(q.scales) };
			}
			if (ep.bias) lin.bias = gpu.upload(rand(N, 77));
			const xs = K + pad;
			const x = gpu.upload(rand(M * xs + xo, M * 5 + 1));
			const y0 = rand(M * N, 3);
			const outs: Float32Array[] = [];
			const kernels: GPUComputePipeline[][] = [];
			for (const o of [tiledOps, directOps]) {
				const y = gpu.upload(y0);
				const prog = new Program();
				o.linear(prog, { buf: x, stride: xs, off: xo }, lin, view(y, N), M, { act: ep.act, acc: ep.acc, fsqScale: 9 });
				await prog.run(gpu);
				outs.push(await gpu.readF32(y, M * N));
				kernels.push(prog.ops.map((d) => d.pipeline));
			}
			expect(sameBits(outs[1], outs[0])).toBe(0);
			// The direct kernel really ran (except for the unaligned view, which keeps tiledWGSL).
			const samePipelines = kernels[1].length === kernels[0].length && kernels[1].every((p, i) => p === kernels[0][i]);
			expect(samePipelines).toBe(pad % 4 !== 0 || xo % 4 !== 0);
		});
	}
});

/**
 * attnPvSmallWGSL adds attnPvWGSL's exp terms in the same tree, but compilers may reassociate an
 * unrolled sum: on Apple's Metal the last bits differ, on PowerVR (where it is enabled) they match.
 * So the outputs must be bit-identical on PowerVR and within f32 rounding elsewhere.
 */
describe('attnPvSmallWGSL (attnSmall) vs attnPvWGSL', () => {
	// label, B, L (queries), S (keys), H, kvh, causal, query rows offset (pruned last flow layer)
	const cases: [string, number, number, number, number, number, boolean, number][] = [
		['flow, best-of-4 (CFG doubles B)', 8, 11, 11, 16, 2, false, 0],
		['flow, pruned last layer', 8, 4, 11, 16, 2, false, 7],
		['encoder', 4, 5, 5, 16, 2, false, 0],
		['causal', 2, 9, 9, 16, 2, true, 0],
		['one key', 2, 1, 1, 16, 2, false, 0],
		['32 keys', 1, 3, 32, 8, 2, false, 0],
		['33 keys (attnPvWGSL)', 1, 3, 33, 8, 2, false, 0]
	];
	let refOps: Ops;
	let newOps: Ops;
	beforeAll(() => {
		refOps = new Ops(gpu, {});
		newOps = new Ops(gpu, { attnSmall: true });
	});
	afterAll(() => {
		refOps?.destroy();
		newOps?.destroy();
	});
	it.each(cases)('%s', async (_l, B, L, S, H, kvh, causal, start) => {
		const qDim = H * 128;
		const st = qDim + 2 * kvh * 128;
		// Scores spread wide enough that some exp terms underflow and the maximum matters.
		const qkv = gpu.upload(rand(B * S * st, B * 31 + S).map((v) => v * 4));
		const outs: Float32Array[] = [];
		for (const o of [refOps, newOps]) {
			const out = gpu.f32(B * L * qDim);
			const scores = gpu.f32(B * H * L * S);
			const prog = new Program();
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
			await prog.run(gpu);
			outs.push(await gpu.readF32(out, B * L * qDim));
		}
		if (/img-tec|imagination/i.test(gpu.info.vendor ?? '') || S > 32) expect(sameBits(outs[1], outs[0])).toBe(0);
		let maxDiff = 0;
		let maxRef = 0;
		for (let i = 0; i < outs[0].length; i++) {
			maxDiff = Math.max(maxDiff, Math.abs(outs[0][i] - outs[1][i]));
			maxRef = Math.max(maxRef, Math.abs(outs[0][i]));
		}
		expect(maxDiff).toBeLessThanOrEqual(1e-5 * maxRef);
	});
});

/** A safetensors file in memory holding tensors of any dtype (raw little-endian bytes). */
function rawSafetensors(tensors: Record<string, { dtype: string; shape: number[]; data: ArrayBufferView }>): Uint8Array {
	const header: Record<string, unknown> = {};
	let off = 0;
	for (const [name, t] of Object.entries(tensors)) {
		header[name] = { dtype: t.dtype, shape: t.shape, data_offsets: [off, off + t.data.byteLength] };
		off += t.data.byteLength;
	}
	let json = JSON.stringify(header);
	while ((8 + json.length) % 8) json += ' ';
	const out = new Uint8Array(8 + json.length + off);
	new DataView(out.buffer).setBigUint64(0, BigInt(json.length), true);
	out.set(new TextEncoder().encode(json), 8);
	let o = 8 + json.length;
	for (const t of Object.values(tensors)) {
		out.set(new Uint8Array(t.data.buffer, t.data.byteOffset, t.data.byteLength), o);
		o += t.data.byteLength;
	}
	return out;
}

/**
 * q8Direct at M > 4 replaces q1TiledF16WGSL (f16 activations, weights and 32-wide partial sums) with
 * the shared direct kernel in f32: a deliberate, validated divergence (more precise). Checked on any
 * GPU: the output stays within f16 rounding of q1TiledF16WGSL and is closer to an exact (f64)
 * product; the tile layout gives the same bits as row-major; the Loader lays it out at row-major size.
 */
describe('q8Direct at M > 4: f32 instead of q1TiledF16WGSL', () => {
	let f16Ops: Ops;
	let directOps: Ops;
	beforeAll(() => {
		f16Ops = new Ops(gpu, { q8Mode: 'f16_sg' });
		directOps = new Ops(gpu, { q8Mode: 'f16_sg', q8Direct: true });
	});
	afterAll(() => {
		f16Ops?.destroy();
		directOps?.destroy();
	});
	// label, M, N, K, bias, act, acc: flow decoder (M = 88 / 32 / 22 / 8), encoder (20 / 5), vocoder (64).
	const shapes: [string, number, number, number, boolean, 'none' | 'silu', boolean][] = [
		['M=88', 88, 512, 1024, false, 'none', false],
		['M=32 acc', 32, 256, 2048, false, 'none', true],
		['M=22 split-K acc', 22, 128, 1024, false, 'none', true],
		['M=20 bias silu', 20, 192, 512, true, 'silu', false],
		['M=8', 8, 256, 1024, false, 'none', false],
		['M=5 bias acc', 5, 100, 256, true, 'none', true],
		['M=64 bias', 64, 512, 256, true, 'none', false]
	];
	it.each(shapes)('%s', async (_l, M, N, K, bias, act, acc) => {
		const q = quantize(toBf16(rand(N * K, M + N + K)), N, K, 'q8', 64);
		const lin: Linear = { fmt: 'q8', N, K, G: 64, w: gpu.upload(q.words), scales: gpu.upload(q.scales) };
		const biasData = rand(N, 77);
		if (bias) lin.bias = gpu.upload(biasData);
		const x = rand(M * K, M * 5 + 1);
		const y0 = rand(M * N, 3);
		const run = async (o: Ops, l: Linear) => {
			const y = gpu.upload(y0);
			const prog = new Program();
			o.linear(prog, view(gpu.upload(x), K), l, view(y, N), M, { act, acc });
			await prog.run(gpu);
			return gpu.readF32(y, M * N);
		};
		const f16 = await run(f16Ops, lin);
		const f32 = await run(directOps, lin);
		// Exact reference from the same dequantised weights.
		const sc = q.scales as Float32Array;
		const wq = new Int8Array(q.words.buffer);
		let errF16 = 0;
		let errF32 = 0;
		let ref2 = 0;
		for (let m = 0; m < M; m++)
			for (let n = 0; n < N; n++) {
				let t = 0;
				for (let k = 0; k < K; k++) t += x[m * K + k] * wq[n * K + k] * sc[n * (K / 64) + (k >> 6)];
				if (bias) t += biasData[n];
				if (act === 'silu') t = t / (1 + Math.exp(-t));
				if (acc) t += y0[m * N + n];
				const i = m * N + n;
				errF16 += (f16[i] - t) ** 2;
				errF32 += (f32[i] - t) ** 2;
				ref2 += t * t;
			}
		const relF16 = Math.sqrt(errF16 / ref2);
		const relF32 = Math.sqrt(errF32 / ref2);
		expect(relF32).toBeLessThan(1e-5); // f32 rounding
		// q1TiledF16WGSL rounds to f16 where it can (IEEE f16 GPUs); some GPUs keep more precision.
		expect(relF16).toBeLessThan(5e-3);
		// Without shader-f16, q1TiledF16WGSL runs in f32 too, so only an f16 GPU can be compared.
		if (gpu.f16) expect(relF32).toBeLessThanOrEqual(relF16);
		// Tile layout: the same bits as row-major.
		const rp = repackLowBitCpu(q.words, new Uint32Array((q.scales as Float32Array).buffer), N, K, 64, 4, 2);
		const tiled: Linear = { ...lin, w: gpu.upload(rp.w), scales: gpu.upload(rp.s), repack: { tn: 4, wgX: 16, direct: true } };
		expect(sameBits(await run(directOps, tiled), f32)).toBe(0);
	});

	it.each([true, false])('Loader lays pre-quantised q8 out for the direct kernel at row-major size (q8Direct %s)', async (on) => {
		const K = 256;
		const N = 192;
		const q = quantize(toBf16(rand(N * K, 41)), N, K, 'q8', 64);
		const bytes = new Uint8Array(q.words.buffer);
		const sc = q.scales as Float32Array;
		const st = await openSafetensors(
			memorySource(
				rawSafetensors({
					w0: { dtype: 'I8', shape: [128, K], data: bytes.subarray(0, 128 * K) },
					w0_scale: { dtype: 'F32', shape: [128, K / 64], data: sc.subarray(0, 128 * (K / 64)) },
					w1: { dtype: 'I8', shape: [64, K], data: bytes.subarray(128 * K) },
					w1_scale: { dtype: 'F32', shape: [64, K / 64], data: sc.subarray(128 * (K / 64)) }
				})
			)
		);
		const ops = on ? directOps : f16Ops;
		gpu.device.pushErrorScope('validation');
		const L = new Loader(gpu, ops, st, { name: 'test', linear: () => ({ fmt: 'q8', G: 64 }) });
		const lin = await L.linear(['w0', 'w1'], undefined, { fmt: 'q8', G: 64 }, { tn: 4, wgX: 16, direct: true });
		await L.finish();
		expect((await gpu.device.popErrorScope())?.message ?? null).toBeNull();
		expect(L.weightBytes).toBe(N * K + N * (K / 64) * 4);
		if (on) {
			const want = repackLowBitCpu(q.words, new Uint32Array(sc.buffer), N, K, 64, 4, 2);
			expect(lin.repack).toEqual({ tn: 4, wgX: 16, direct: true });
			expect(await readRef(lin.w, want.w.byteLength)).toEqual(new Uint8Array(want.w.buffer));
			expect(await readRef(lin.scales!, want.s.byteLength)).toEqual(new Uint8Array(want.s.buffer));
		} else {
			expect(lin.repack).toBeUndefined();
			expect(await readRef(lin.w, N * K)).toEqual(bytes);
		}
	});
});

describe('vocoder f32 weights repacked in row blocks', () => {
	// Vocoder.load stages large f32 weights in row blocks (whole tiles each) and repacks each block
	// into its own part of the destination. That must give the bytes of one pass over the matrix.
	for (const [N, K, kind] of [
		[100, 64, 'f16_direct'],
		[100, 64, 'f16_repack'],
		[100, 64, 'f32_repack'],
		[200, 128, 'f16_repack']
	] as const) {
		it(`${kind} N=${N} K=${K}: blocks of 32 and 64 rows equal one pass`, async (ctx) => {
			if (kind !== 'f32_repack' && !gpu.f16) ctx.skip();
			const tn = 4, wgX = 8, tileN = tn * wgX, nTiles = Math.ceil(N / tileN);
			const elt = kind === 'f32_repack' ? 4 : 2;
			const bytes = kind === 'f16_direct' ? N * K * 2 : nTiles * (K / 4) * tileN * 4 * elt;
			const wf = rand(N * K, N + K);
			const outs: Uint8Array[] = [];
			const one = gpu.buffer(bytes);
			const prog = new Program();
			ops.repackVocoder(prog, gpu.upload(wf), one, N, K, kind, tn, wgX);
			await prog.run(gpu);
			outs.push(new Uint8Array(await gpu.read(one, bytes)));
			for (const blockRows of [32, 64]) {
				const dst = gpu.buffer(bytes + 512);
				const at = 256; // a non-zero base offset, as for a slab item
				const p = new Program();
				for (let r0 = 0; r0 < N; r0 += blockRows) {
					const n = Math.min(blockRows, N - r0);
					const part = kind === 'f16_direct' ? n * K * 2 : Math.ceil(n / tileN) * (K / 4) * tileN * 4 * elt;
					ops.repackVocoder(p, gpu.upload(wf.subarray(r0 * K, (r0 + n) * K)), { buffer: dst, offset: at + r0 * K * elt, size: part }, n, K, kind, tn, wgX);
				}
				await p.run(gpu);
				outs.push(new Uint8Array(await gpu.read(dst, bytes, at)));
			}
			expect(outs[1]).toEqual(outs[0]);
			expect(outs[2]).toEqual(outs[0]);
		});
	}
});

describe('programs split over several command buffers', () => {
	it('encodeSplit runs the same dispatches in the same order (bitwise, with copies in place)', async () => {
		// Two dependent linear chains: y1 = W1 x, y2 = W2 y1 (acc), a copy of y1 between them.
		const K = 256, N = 256, M = 4;
		const lin = (seed: number): Linear => ({ fmt: 'f32', N, K, w: gpu.upload(rand(N * K, seed)) });
		const x = gpu.upload(rand(M * K, 3));
		const run = async (parts: number) => {
			const y1 = gpu.f32(M * N);
			const y2 = gpu.upload(rand(M * N, 9));
			const copy = gpu.f32(M * N);
			const a = new Program();
			const b = new Program();
			const l1 = lin(1), l2 = lin(2), l3 = lin(3);
			for (let i = 0; i < 5; i++) ops.linear(a, view(x, K), l1, view(y1, N), M, { acc: i > 0 });
			ops.linear(b, view(y1, N), l2, view(y2, N), M, { acc: true });
			ops.linear(b, view(y2, N), l3, view(y1, N), M, { acc: true });
			const cmds = encodeSplit(
				gpu.device,
				[{ prog: a }, { copy: (e) => e.copyBufferToBuffer(y1, 0, copy, 0, M * N * 4) }, { prog: b }],
				parts
			);
			expect(cmds.length).toBe(Math.min(parts, a.ops.length + b.ops.length));
			for (const c of cmds) gpu.device.queue.submit([c]);
			await gpu.device.queue.onSubmittedWorkDone();
			return [await gpu.read(y1, M * N * 4), await gpu.read(y2, M * N * 4), await gpu.read(copy, M * N * 4)].map((r) => new Uint8Array(r));
		};
		const ref = await run(1);
		for (const parts of [2, 3, 5, 7, 100]) expect(await run(parts)).toEqual(ref);
	});

	it('WorkBudget splits and paces by measured time', async () => {
		const budget = new WorkBudget(gpu.device, 100);
		expect(budget.parts('x')).toBe(1);
		expect(budget.fit('x', 16)).toBe(16);
		const p = new Program();
		const l: Linear = { fmt: 'f32', N: 512, K: 512, w: gpu.upload(rand(512 * 512, 5)) };
		const xb = gpu.upload(rand(32 * 512, 6));
		const yb = gpu.f32(32 * 512);
		for (let i = 0; i < 4; i++) ops.linear(p, view(xb, 512), l, view(yb, 512), 32, { acc: true });
		// Not timed yet: counts as the whole budget, so a second submission waits for the first.
		for (let i = 0; i < 3; i++) {
			const enc = gpu.device.createCommandEncoder();
			const pass = enc.beginComputePass();
			p.encode(pass);
			pass.end();
			await budget.submit([enc.finish()], 'x');
			expect(budget.queuedMs()).toBeLessThanOrEqual(budget.budgetMs);
		}
		await budget.drain();
		expect(budget.queuedMs()).toBe(0);
		const e = budget.estimate('x')!;
		expect(e).toBeGreaterThan(0);
		expect(budget.parts('x')).toBe(Math.max(1, Math.min(8, Math.ceil(e / 50))));
		expect(budget.fit('x', 16)).toBe(Math.max(1, Math.min(16, Math.floor(50 / e))));
	});
});

/**
 * PowerVR's q8 route on any GPU: with subgroups off and q8Mode f16_sg (what main picks on PowerVR),
 * q8Direct sends q8 at M = 2..4 (tiledWGSL) and M > 4 (q1TiledF16WGSL) to the direct kernel. Both
 * must give the bits of main's q8Mode baseline path (tiledWGSL at every M >= 2; linearWGSL at M = 1).
 */
describe("PowerVR's q8 route equals main's q8Mode baseline bit for bit", () => {
	let noSg: Gpu;
	let routeOps: Ops;
	let baseOps: Ops;
	beforeAll(async () => {
		noSg = await Gpu.create(await webgpu(), { subgroups: false });
		routeOps = new Ops(noSg, { q8Mode: 'f16_sg', q8Direct: true });
		baseOps = new Ops(noSg, { q8Mode: 'baseline' });
	});
	afterAll(() => {
		routeOps?.destroy();
		baseOps?.destroy();
		noSg?.destroy();
	});
	// label, M, N, K, layout
	const shapes: [string, number, number, number, 'row' | 'tile'][] = [
		['M=1 (linearWGSL both)', 1, 256, 512, 'row'],
		['M=4', 4, 320, 2048, 'row'],
		['M=4 split-K', 4, 192, 1536, 'row'],
		['M=5', 5, 256, 1024, 'row'],
		['M=22 split-K', 22, 128, 2048, 'row'],
		['M=88', 88, 512, 512, 'row'],
		['M=88 tile layout', 88, 512, 512, 'tile'],
		['M=8 tile layout, N % 64 != 0', 8, 100, 512, 'tile']
	];
	it.each(shapes)('%s', async (_l, M, N, K, layout) => {
		const q = quantize(toBf16(rand(N * K, M + N)), N, K, 'q8', 64);
		const lin: Linear = { fmt: 'q8', N, K, G: 64, w: noSg.upload(q.words), scales: noSg.upload(q.scales), bias: noSg.upload(rand(N, 9)) };
		let routeLin = lin;
		if (layout === 'tile') {
			const rp = repackLowBitCpu(q.words, new Uint32Array((q.scales as Float32Array).buffer), N, K, 64, 4, 2);
			routeLin = { ...lin, w: noSg.upload(rp.w), scales: noSg.upload(rp.s), repack: { tn: 4, wgX: 16, direct: true } };
		}
		const x = noSg.upload(rand(M * K, 3));
		const y0 = rand(M * N, 4);
		const outs: Float32Array[] = [];
		for (const [o, l] of [
			[baseOps, lin],
			[routeOps, routeLin]
		] as const) {
			const y = noSg.upload(y0);
			const prog = new Program();
			o.linear(prog, view(x, K), l, view(y, N), M, { act: 'silu', acc: true });
			await prog.run(noSg);
			outs.push(await noSg.readF32(y, M * N));
		}
		expect(sameBits(outs[1], outs[0])).toBe(0);
	});

	it("Loader.stack(..., 'direct') lays pre-quantised q8 layers out for the direct kernel, with the same outputs", async () => {
		// One layer: hidden 128, one head (head dim 128) and one KV head, intermediate 192.
		const H = 128;
		const I = 192;
		const shapes: Record<string, [number, number]> = {
			'self_attn.q_proj': [128, H],
			'self_attn.k_proj': [128, H],
			'self_attn.v_proj': [128, H],
			'self_attn.o_proj': [H, 128],
			'mlp.gate_proj': [I, H],
			'mlp.up_proj': [I, H],
			'mlp.down_proj': [H, I]
		};
		const tensors: Record<string, { dtype: string; shape: number[]; data: ArrayBufferView }> = {};
		let seed = 1;
		for (const [n, [N, K]] of Object.entries(shapes)) {
			const q = quantize(toBf16(rand(N * K, seed++)), N, K, 'q8', 64);
			tensors[`m.layers.0.${n}.weight`] = { dtype: 'I8', shape: [N, K], data: new Uint8Array(q.words.buffer) };
			tensors[`m.layers.0.${n}.weight_scale`] = { dtype: 'F32', shape: [N, K / 64], data: q.scales };
		}
		tensors['m.layers.0.input_layernorm.weight'] = { dtype: 'F32', shape: [H], data: rand(H, 50) };
		tensors['m.layers.0.post_attention_layernorm.weight'] = { dtype: 'F32', shape: [H], data: rand(H, 51) };
		tensors['m.norm.weight'] = { dtype: 'F32', shape: [H], data: rand(H, 52) };
		const st = await openSafetensors(memorySource(rawSafetensors(tensors)));
		const cfg = { hidden_size: H, intermediate_size: I, num_layers: 1, num_heads: 1, head_dim: 128 };
		const policy = { name: 'test', linear: () => ({ fmt: 'q8' as const, G: 64 }) };
		const rowLoader = new Loader(noSg, baseOps, st, policy);
		const row = await rowLoader.stack('m', cfg, 1, 1e-5, 1, 'none');
		await rowLoader.finish();
		const tileLoader = new Loader(noSg, routeOps, st, policy);
		const tiled = await tileLoader.stack('m', cfg, 1, 1e-5, 1, 'direct');
		await tileLoader.finish();
		expect(tileLoader.weightBytes).toBe(rowLoader.weightBytes);
		for (const k of ['qkv', 'o', 'gu', 'down'] as const) {
			const a = row.layers[0][k];
			const b = tiled.layers[0][k];
			expect(a.repack).toBeUndefined();
			expect(b.repack).toEqual({ tn: 4, wgX: 16, direct: true });
			const M = 22;
			const x = noSg.upload(rand(M * a.K, 11));
			const outs: Float32Array[] = [];
			for (const [o, l] of [
				[baseOps, a],
				[routeOps, b]
			] as const) {
				const y = noSg.f32(M * a.N);
				const prog = new Program();
				o.linear(prog, view(x, a.K), l, view(y, a.N), M, {});
				await prog.run(noSg);
				outs.push(await noSg.readF32(y, M * a.N));
			}
			expect(sameBits(outs[1], outs[0])).toBe(0);
		}
	});
});
