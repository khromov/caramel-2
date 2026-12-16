/** Every linear-kernel path (GEMV / tiled / split-K x bf16 / f32 / q8 / q4) vs a CPU reference. */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Gpu, Program, view } from '../gpu';
import { Ops, type Linear } from '../ops';
import { quantize, type QuantFmt } from '../quant';
import { webgpu } from './harness';

let gpu: Gpu;
let ops: Ops;
beforeAll(async () => {
	gpu = await Gpu.create(await webgpu());
	ops = new Ops(gpu);
});
afterAll(() => gpu?.destroy());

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
