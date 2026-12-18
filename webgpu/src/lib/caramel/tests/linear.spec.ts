/** Every linear-kernel path (baseline + fast safe Z2/Z3 kernels) vs a CPU reference. */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { defaultPerfOpts, Gpu, Program, resolvePerfOpts, view } from '../gpu';
import { Ops, type Linear } from '../ops';
import { quantize, type QuantFmt } from '../quant';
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

/** Dequantised weights exactly as the kernels see them. */
function dequant(words: Uint32Array, scales: Float32Array, N: number, K: number, fmt: QuantFmt, G: number) {
	const out = new Float32Array(N * K);
	const per = fmt === 'q8' ? 4 : 8;
	const bits = fmt === 'q8' ? 8 : 4;
	for (let i = 0; i < N * K; i++) {
		const w = words[Math.floor(i / per)];
		const sh = 32 - bits - (i % per) * bits;
		const q = (w << sh) >> (32 - bits);
		out[i] = q * scales[Math.floor(i / G)];
	}
	return out;
}

const cases: [string, number, number, number][] = [
	// label, M, N, K
	['gemv', 1, 320, 512],
	['tiled small', 5, 256, 1024],
	['tiled wide (flow)', 22, 4096, 256],
	['tiled split-K', 22, 128, 2048],
	['tiled multi m-tile', 70, 192, 256]
];

describe('linear kernels', () => {
	for (const fmt of ['bf16', 'f32', 'q8', 'q4'] as const) {
		it.each(cases)(`${fmt} %s`, async (_label, M, N, K) => {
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
				const q = quantize(toBf16(wf), N, K, fmt);
				lin = { fmt, N, K, G: q.G, w: gpu.upload(q.words), scales: gpu.upload(q.scales) };
				ref = dequant(q.words, q.scales, N, K, fmt, q.G);
				// Quantisation error itself stays small relative to the weights.
				let e = 0, n2 = 0;
				const wb = fromBf16(toBf16(wf));
				for (let i = 0; i < wb.length; i++) { e += (ref[i] - wb[i]) ** 2; n2 += wb[i] ** 2; }
				expect(Math.sqrt(e / n2)).toBeLessThan(fmt === 'q8' ? 0.01 : 0.12);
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
	it.each(['q8', 'q4'] as const)('%s matches the CPU reference', async (fmt) => {
		const N = 96, K = 512;
		const bf = toBf16(rand(N * K, 7));
		const cpu = quantize(bf, N, K, fmt);
		const per = fmt === 'q8' ? 4 : 8;
		const words = gpu.buffer((N * K * 4) / per);
		const scales = gpu.buffer((N * K * 4) / cpu.G);
		const prog = new Program();
		ops.quantize(prog, gpu.upload(bf), words, scales, N * K, fmt, cpu.G);
		await prog.run(gpu);
		const gs = new Float32Array(await gpu.read(scales, (N * K * 4) / cpu.G));
		const gw = new Uint32Array(await gpu.read(words, (N * K * 4) / per));
		gs.forEach((v, i) => expect(Math.abs(v - cpu.scales[i])).toBeLessThanOrEqual(Math.abs(cpu.scales[i]) * 1e-6));
		const a = dequant(gw, gs, N, K, fmt, cpu.G);
		const b = dequant(cpu.words, cpu.scales, N, K, fmt, cpu.G);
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
			l11Prune: true,
			pipelineSync: true
		});
		expect(mk({ f16: true, subgroups: true, subgroupSize: 16, sdot: true, info: { vendor: 'ARM' } as GPUAdapterInfo })).toEqual({
			vocMode: 'f16_repack',
			q8Mode: 'sdot',
			l11Prune: true,
			pipelineSync: true
		});
		// Non-ARM 32-wide sdot falls back to f16_sg.
		expect(mk({ f16: true, subgroups: true, subgroupSize: 32, sdot: true, info: { vendor: 'NVIDIA' } as GPUAdapterInfo }).q8Mode).toBe('f16_sg');
		// Subgroup-less / no-f16 fallback.
		expect(mk({})).toEqual({
			vocMode: 'f32_repack',
			q8Mode: 'baseline',
			l11Prune: true,
			pipelineSync: true
		});
	});

	it('resolvePerfOpts reports the modes that actually run', () => {
		const mk = (overrides: Partial<Gpu>) => ({ f16: false, subgroups: false, subgroupSize: 0, sdot: false, info: { vendor: '' }, ...overrides }) as Gpu;
		const mali = mk({ f16: true, subgroups: true, subgroupSize: 16, sdot: true, info: { vendor: 'arm' } as GPUAdapterInfo });
		expect(resolvePerfOpts(mali)).toEqual(defaultPerfOpts(mali));
		expect(resolvePerfOpts(mali, { q8Mode: 'baseline', l11Prune: false })).toEqual({
			vocMode: 'f16_repack',
			q8Mode: 'baseline',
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
		const refW = dequant(q.words, q.scales, N, K, 'q8', q.G);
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
				const refW = dequant(q.words, q.scales, N, K, 'q8', q.G);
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
				const refW = dequant(q.words, q.scales, N, K, 'q8', q.G);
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
