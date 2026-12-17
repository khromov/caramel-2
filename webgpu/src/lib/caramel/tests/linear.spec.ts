/** Every linear-kernel path (GEMV / tiled / split-K x bf16 / f32 / q8 / q4 / q4a / q3a) vs a CPU reference. */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Gpu, Program, view } from '../gpu';
import { Ops, type Linear } from '../ops';
import { dequantize, quantize, unpack2x16float, weightBytesFor, type QuantFmt } from '../quant';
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
