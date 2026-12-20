import { describe, expect, it } from 'vitest';
import { createHash } from 'node:crypto';
import { attnPvWGSL } from '../kernels';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { Helpers } from '../helpers';
import { encodeText, promptIds, type Style } from '../text';
import { guidanceSchedule, ropeTables } from '../math';
import { CaramelEngine } from '../engine';
import { masterAudio } from '../master';
import { medianDuration, normalizeRefVec, scoreCandidate, scoreCandidates } from '../score';
import { decodeWav, encodeWav } from '../wav';
import { Ops } from '../ops';
import {
	dequantize,
	f16ToF32,
	f32ToBf16,
	f32ToF16,
	pack2x16float,
	parseQuantMeta,
	policyForFormat,
	prequantMetaFor,
	PRESETS,
	quantize,
	resolvePrequantShape,
	unpack2x16float,
	weightBytesFor
} from '../quant';
import { linearWGSL, quantizeWGSL, tiledWGSL } from '../kernels';
import { memorySource, openSafetensors } from '../safetensors';
import { compare } from './harness';
import { CASES, FIXTURES, Fixture, WASM, WEIGHTS, haveWeights } from './harness';
import { audioSanity, dtwMelDistance, melDistance, rmsDbDiff, spectralDistance } from './audio-metrics';

async function helpers() {
	const h = await Helpers.load(new Uint8Array(await readFile(WASM)));
	h.loadTokenizer(new Uint8Array(await readFile(path.join(WEIGHTS, 'tokenizer.json'))));
	return h;
}

describe.skipIf(!haveWeights)('CPU helpers vs caramel.py', () => {
	it('tokenizes exactly like CaramelTokenizer (incl. tone prefix and pause tags)', async () => {
		const h = await helpers();
		const cases = JSON.parse(await readFile(path.join(FIXTURES, 'tokenizer.json'), 'utf8')) as {
			text: string;
			style: Style;
			ids: number[];
		}[];
		for (const c of cases) expect(promptIds(h, c.text, c.style), JSON.stringify(c.text)).toEqual(c.ids);
	});

	it('draws the same bf16 noise as mx.random.normal for a seed', async () => {
		const h = await helpers();
		const cases = JSON.parse(await readFile(path.join(FIXTURES, 'rng.json'), 'utf8')) as {
			seed: number;
			shape: number[];
			bf16_bits: number[];
		}[];
		for (const c of cases) {
			const n = c.shape.reduce((a, b) => a * b, 1);
			expect(Array.from(h.normalBf16(c.seed, n)), `seed ${c.seed}`).toEqual(c.bf16_bits);
		}
	});

	it.each(CASES)('matches fixture tokens, noise and schedule: %s', async (name) => {
		const h = await helpers();
		const fx = await Fixture.open('f32', name);
		expect(promptIds(h, fx.meta.text, fx.meta.style)).toEqual(Array.from(await fx.i32('text_ids')));
		const noise = await fx.f32('noise');
		const bits = h.normalBf16(fx.meta.seed, noise.length);
		const got = new Float32Array(new Uint32Array(Array.from(bits, (b) => b << 16)).buffer);
		expect(Array.from(got)).toEqual(Array.from(noise));
		const s = guidanceSchedule(fx.meta.steps);
		expect(s.zero).toBe(fx.meta.zero);
		// numpy's SIMD float32 cos is not always correctly rounded, so allow one ulp.
		const dts = await fx.f32('sched.dts');
		s.dts.forEach((v, i) => expect(Math.abs(v - dts[i]), `dt[${i}]`).toBeLessThanOrEqual(1.2e-7));
		expect(Array.from(s.w)).toEqual(Array.from(await fx.f32('sched.ws')));
	});

	it.each(CASES)('masters audio like _master_audio (without the Opus round trip): %s', async (name) => {
		const fx = await Fixture.open('f32', name);
		const got = masterAudio(await fx.f32('wav'));
		const c = compare(got, await fx.f32('wav_master'));
		expect(got.length).toBe(c.lenB);
		expect(c.relL2).toBeLessThan(1e-6);
	});

	it('handles Object.prototype words and Python whitespace (NEL/BOM) in encodeText', async () => {
		const h = await helpers();
		for (const word of ['constructor', 'toString', 'valueOf']) {
			const ids = encodeText(h, word);
			expect(ids.every((id) => typeof id === 'number' && Number.isInteger(id))).toBe(true);
		}
		expect(encodeText(h, 'a\u0085b')).toEqual(encodeText(h, 'a b'));
		expect(encodeText(h, '\uFEFFabc\uFEFF')).not.toEqual(encodeText(h, 'abc'));
	});
});

describe('runtime utilities', () => {
	it('encodes 16-bit and 24-bit WAV PCM matching soundfile scaling', () => {
		const x = new Float32Array([-1.0, -0.5, 0.0, 0.5, 1.0]);
		const w16 = encodeWav(x, 48000, 16);
		const v16 = new DataView(w16.buffer, w16.byteOffset + 44);
		expect(Array.from({ length: 5 }, (_, i) => v16.getInt16(i * 2, true))).toEqual([-32768, -16384, 0, 16384, 32767]);
		const w24 = encodeWav(x, 48000, 24);
		const vals24 = Array.from({ length: 5 }, (_, i) => {
			const o = 44 + i * 3;
			const u = w24[o] | (w24[o + 1] << 8) | (w24[o + 2] << 16);
			return u >= 0x800000 ? u - 0x1000000 : u;
		});
		expect(vals24).toEqual([-8388608, -4194304, 0, 4194304, 8388607]);
		const d16 = decodeWav(w16.buffer as ArrayBuffer);
		expect(d16.sampleRate).toBe(48000);
		d16.samples.forEach((s, i) => expect(Math.abs(s - x[i])).toBeLessThan(1e-4));
		const d24 = decodeWav(w24.buffer as ArrayBuffer);
		expect(d24.sampleRate).toBe(48000);
		d24.samples.forEach((s, i) => expect(Math.abs(s - x[i])).toBeLessThan(1e-6));
	});

	it('decodes all pre-rendered static example WAVs at 48 kHz', async () => {
		const { EXAMPLES } = await import('../../app/examples');
		for (const ex of EXAMPLES) {
			const raw = await readFile(path.resolve('static', ex.file));
			const buf = raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.byteLength);
			const { samples, sampleRate } = decodeWav(buf);
			expect(sampleRate, ex.file).toBe(48000);
			expect(samples.length / sampleRate, ex.file).toBeGreaterThan(2);
			let peak = 0;
			for (const s of samples) peak = Math.max(peak, Math.abs(s));
			expect(peak, ex.file).toBeGreaterThan(0.3);
			expect(peak, ex.file).toBeLessThanOrEqual(0.9);
		}
	});

	it('falls back from wide tile when maxComputeWorkgroupStorageSize is 16 KiB', () => {
		expect(Ops.tileShape(22, 8192, 1024, 80, 32768)).toMatchObject({ MQ: 6, NO: 2 });
		expect(Ops.tileShape(22, 8192, 1024, 80, 16384)).toMatchObject({ MQ: 8, NO: 1 });
	});

	it('validates safetensors bounds and normalizes null __metadata__', async () => {
		const header = new TextEncoder().encode(JSON.stringify({ __metadata__: null, a: { dtype: 'F32', shape: [1], data_offsets: [0, 4] } }));
		const buf = new Uint8Array(8 + header.length + 4);
		new DataView(buf.buffer).setBigUint64(0, BigInt(header.length), true);
		buf.set(header, 8);
		const st = await openSafetensors(memorySource(buf));
		expect(st.metadata).toEqual({});
		await expect(openSafetensors(memorySource(buf.subarray(0, 8 + header.length + 2)))).rejects.toThrow();
	});

	it('ranks clean harmonic speech above noisy/bleedy or unstopped candidates', () => {
		const sr = 48000;
		const n = sr * 2;
		const clean = new Float32Array(n);
		const noisy = new Float32Array(n);
		// Speech bursts with silent pauses between them (low bleed, high HNR at 200 Hz).
		for (let i = 0; i < n; i++) {
			const t = i / sr;
			const active = (t > 0.2 && t < 0.8) || (t > 1.2 && t < 1.8);
			const tone = 0.25 * Math.sin(2 * Math.PI * 200 * t) + 0.1 * Math.sin(2 * Math.PI * 400 * t);
			clean[i] = active ? tone : 0;
			// Deterministic broadband buzz even during pauses (high bleed, low HNR).
			const buzz = (((i * 1103515245 + 12345) >>> 16) / 32768 - 1) * 0.2;
			noisy[i] = active ? tone + buzz : buzz * 0.7;
		}
		const refVec = new Float32Array(64).fill(1);
		const goodPatches = new Float32Array(64 * 8).fill(1);
		const badPatches = new Float32Array(64 * 8).fill(-1);

		const res = scoreCandidates(
			[
				{ patches: badPatches, wav: noisy, stopped: true },
				{ patches: goodPatches, wav: clean, stopped: false },
				{ patches: goodPatches, wav: clean, stopped: true }
			],
			refVec,
			sr
		);
		expect(res.bestIndex).toBe(2);
		expect(res.scores[2]).toBeGreaterThan(res.scores[0]);
		expect(res.scores[2]).toBeGreaterThan(res.scores[1]);

		// NaN-corrupted audio or patches must be rejected (-Infinity), even against an unstopped valid take.
		const nanWav = clean.slice();
		nanWav[100] = NaN;
		const nanPatches = goodPatches.slice();
		nanPatches[5] = NaN;
		const nanRes = scoreCandidates(
			[
				{ patches: goodPatches, wav: nanWav, stopped: true },
				{ patches: nanPatches, wav: clean, stopped: true },
				{ patches: goodPatches, wav: clean, stopped: false }
			],
			refVec,
			sr
		);
		expect(nanRes.scores[0]).toBe(-Infinity);
		expect(nanRes.scores[1]).toBe(-Infinity);
		expect(nanRes.bestIndex).toBe(2);

		// Incremental scoring matches batch scoreCandidates bit-for-bit.
		const medDur = medianDuration([2, 2, 2], [true, false, true]);
		const refUnit = normalizeRefVec(refVec);
		const inc = [
			scoreCandidate({ patches: badPatches, wav: noisy, stopped: true }, medDur, refUnit, sr),
			scoreCandidate({ patches: goodPatches, wav: clean, stopped: false }, medDur, refUnit, sr),
			scoreCandidate({ patches: goodPatches, wav: clean, stopped: true }, medDur, refUnit, sr)
		];
		expect(inc).toEqual(res.scores);
	});

	it('computes DTW mel distance, spectral convergence, RMS dB diff, and audio sanity', () => {
		const sr = 48000;
		const n = sr; // 1 second = ~96 mel frames
		const pulse = new Float32Array(n);
		const shifted = new Float32Array(n);
		// Burst of 440 Hz + 880 Hz centered around 0.25s..0.45s, shifted by 100 ms (10 frames) in `shifted`.
		const shiftSamples = Math.round(0.1 * sr);
		for (let i = 0; i < n; i++) {
			const t = i / sr;
			if (t >= 0.2 && t <= 0.4) {
				pulse[i] = 0.4 * Math.sin(2 * Math.PI * 440 * t) + 0.2 * Math.sin(2 * Math.PI * 880 * t);
			}
			if (i >= shiftSamples) shifted[i] = pulse[i - shiftSamples];
		}

		// dtwMelDistance: identical audio = 0; time-shifted audio is aligned much closer than raw melDistance.
		expect(dtwMelDistance(pulse, pulse)).toBe(0);
		const rawMel = melDistance(pulse, shifted);
		const dtwMel = dtwMelDistance(pulse, shifted);
		expect(rawMel).toBeGreaterThan(5);
		expect(dtwMel).toBeLessThan(rawMel * 0.25);

		// Empty / too-short audio edge cases do not produce NaN.
		expect(dtwMelDistance(new Float32Array(0), new Float32Array(0))).toBe(0);
		expect(dtwMelDistance(new Float32Array(512), new Float32Array(512))).toBe(0);
		expect(dtwMelDistance(pulse, new Float32Array(0))).toBe(Infinity);

		// spectralDistance: identical = 0; different frequency content > 0; gain scaling reflected.
		expect(spectralDistance(pulse, pulse)).toBe(0);
		const halfPulse = pulse.map((v) => v * 0.5);
		expect(spectralDistance(halfPulse, pulse)).toBeCloseTo(0.5, 4);
		const otherTone = new Float32Array(n);
		for (let i = 0; i < n; i++) otherTone[i] = 0.4 * Math.sin(2 * Math.PI * 1000 * (i / sr));
		expect(spectralDistance(pulse, otherTone)).toBeGreaterThan(0.5);
		expect(spectralDistance(new Float32Array(100), new Float32Array(100))).toBe(0);

		// rmsDbDiff: identical = 0; 2x amplitude = +6.02 dB; 0.5x amplitude = -6.02 dB.
		const sine = new Float32Array(n);
		for (let i = 0; i < n; i++) sine[i] = 0.25 * Math.sin(2 * Math.PI * 440 * (i / sr));
		expect(rmsDbDiff(sine, sine)).toBe(0);
		expect(rmsDbDiff(sine.map((v) => v * 2), sine)).toBeCloseTo(20 * Math.log10(2), 2);
		expect(rmsDbDiff(sine.map((v) => v * 0.5), sine)).toBeCloseTo(-20 * Math.log10(2), 2);

		// audioSanity: normal sine wave, silent array, NaN/Inf array, clipped/over-range array.
		const okRes = audioSanity(sine);
		expect(okRes.ok).toBe(true);
		expect(okRes.nanCount).toBe(0);
		expect(okRes.clipped).toBe(0);
		expect(okRes.peak).toBeCloseTo(0.25, 3);
		expect(okRes.rmsDb).toBeGreaterThan(-55);

		const silentRes = audioSanity(new Float32Array(1000));
		expect(silentRes.ok).toBe(false);
		expect(silentRes.nanCount).toBe(0);
		expect(silentRes.peak).toBe(0);
		expect(silentRes.rmsDb).toBeLessThan(-55);

		const emptyRes = audioSanity(new Float32Array(0));
		expect(emptyRes.ok).toBe(false);

		const bad = sine.slice();
		bad[10] = NaN;
		bad[20] = Infinity;
		bad[30] = -1.0;
		const nanRes = audioSanity(bad);
		expect(nanRes.ok).toBe(false);
		expect(nanRes.nanCount).toBe(2);
		expect(nanRes.clipped).toBe(1);
		expect(Number.isFinite(nanRes.peak)).toBe(true);
		expect(Number.isFinite(nanRes.rmsDb)).toBe(true);

		const overPeak = sine.slice();
		overPeak[0] = 2.5;
		expect(audioSanity(overPeak).ok).toBe(false);
	});

	it('packs/unpacks f16 pairs and computes exact weight byte sizes', () => {
		expect(f16ToF32(f32ToF16(0))).toBe(0);
		expect(f16ToF32(f32ToF16(-0))).toBe(-0);
		expect(f16ToF32(f32ToF16(1.5))).toBe(1.5);
		expect(f16ToF32(f32ToF16(-3.25))).toBe(-3.25);
		expect(f16ToF32(f32ToF16(65504))).toBe(65504);
		expect(f16ToF32(f32ToF16(65520))).toBe(Infinity);
		expect(f16ToF32(f32ToF16(2 ** -24))).toBeCloseTo(2 ** -24, 10);
		expect(f16ToF32(f32ToF16(2 ** -25))).toBe(0);
		expect(Number.isNaN(f16ToF32(f32ToF16(NaN)))).toBe(true);

		const packed = pack2x16float(0.125, -0.75);
		expect(unpack2x16float(packed)).toEqual([0.125, -0.75]);

		expect(weightBytesFor(64, 128, 'bf16')).toEqual({ wBytes: 64 * 128 * 2, sBytes: 0 });
		expect(weightBytesFor(64, 128, 'q8')).toEqual({ wBytes: 64 * 128, sBytes: ((64 * 128) / 64) * 4 });
		expect(weightBytesFor(64, 128, 'q4')).toEqual({ wBytes: (64 * 128) / 2, sBytes: ((64 * 128) / 32) * 4 });
		expect(weightBytesFor(64, 128, 'q4a', 32)).toEqual({ wBytes: (64 * 128) / 2, sBytes: ((64 * 128) / 32) * 4 });
		expect(weightBytesFor(64, 128, 'q4a', 64)).toEqual({ wBytes: (64 * 128) / 2, sBytes: ((64 * 128) / 64) * 4 });
		expect(weightBytesFor(64, 128, 'q3a', 32)).toEqual({ wBytes: (64 * 128 * 3) / 8, sBytes: ((64 * 128) / 32) * 4 });
		expect(weightBytesFor(64, 128, 'q3a', 64)).toEqual({ wBytes: (64 * 128 * 3) / 8, sBytes: ((64 * 128) / 64) * 4 });
	});

	it('quantises and dequantises q4a and q3a (G=32 and G=64) with lower error than q4 on skewed weights', () => {
		const N = 16;
		const K = 256;
		const skewed = new Float32Array(N * K);
		let s = 1234567;
		for (let i = 0; i < skewed.length; i++) {
			s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
			// Positive-skewed weights in [0.5, 1.5], plus one flat group at row 0, col 0..63.
			skewed[i] = i < 64 ? 0.375 : 0.5 + s / 2 ** 32;
		}
		const bf = f32ToBf16(skewed);
		const ref = new Float32Array(Uint32Array.from(bf, (b) => b << 16).buffer);
		const rmse = (got: Float32Array) => {
			let sum = 0;
			for (let i = 0; i < ref.length; i++) sum += (got[i] - ref[i]) ** 2;
			return Math.sqrt(sum / ref.length);
		};

		const q4 = quantize(bf, N, K, 'q4', 32);
		const q4Err = rmse(dequantize(q4.words, q4.scales, N, K, 'q4', 32));

		for (const G of [32, 64] as const) {
			const q4a = quantize(bf, N, K, 'q4a', G);
			expect(q4a.words.byteLength).toBe((N * K) / 2);
			expect(q4a.scales.byteLength).toBe(((N * K) / G) * 4);
			const q4aDec = dequantize(q4a.words, q4a.scales, N, K, 'q4a', G);
			const q4aErr = rmse(q4aDec);
			expect(q4aErr).toBeLessThan(0.03);
			if (G === 32) expect(q4aErr).toBeLessThan(q4Err * 0.5);
			// Flat group must reconstruct cleanly without NaN.
			for (let i = 0; i < 64; i++) expect(q4aDec[i]).toBeCloseTo(0.375, 3);

			const q3a = quantize(bf, N, K, 'q3a', G);
			expect(q3a.words.byteLength).toBe((N * K * 3) / 8);
			expect(q3a.scales.byteLength).toBe(((N * K) / G) * 4);
			const q3aDec = dequantize(q3a.words, q3a.scales, N, K, 'q3a', G);
			expect(rmse(q3aDec)).toBeLessThan(0.06);
			for (let i = 0; i < 64; i++) expect(q3aDec[i]).toBeCloseTo(0.375, 3);
		}
	});

	it('packs and unpacks q3a 3-bit values exactly at every element index 0..31', () => {
		// Values 0..7 are exact integers when scale=1, min=0 (so q_i == vals[i] exactly).
		const vals = new Float32Array(32);
		for (let i = 0; i < 32; i++) vals[i] = i % 8;
		const q = quantize(f32ToBf16(vals), 1, 32, 'q3a', 32);
		expect(q.words.length).toBe(3);
		const dec = dequantize(q.words, q.scales, 1, 32, 'q3a', 32);
		for (let i = 0; i < 32; i++) expect(dec[i], `index ${i}`).toBe(i % 8);

		// Exhaustively test every value 0..7 at every index 0..31 (including boundary indices 10, 11, 21, 22, 31)
		// with non-zero surrounding bits to catch any shift/mask cross-word bug.
		const probeIndices = Array.from({ length: 32 }, (_, i) => i);
		expect(probeIndices).toEqual(expect.arrayContaining([10, 11, 21, 22, 31]));
		for (const idx of probeIndices) {
			for (let v = 0; v < 8; v++) {
				const arr = new Float32Array(32);
				for (let j = 0; j < 32; j++) arr[j] = j === idx ? v : j % 2 === 0 ? 7 : 0;
				const p = quantize(f32ToBf16(arr), 1, 32, 'q3a', 32);
				const out = dequantize(p.words, p.scales, 1, 32, 'q3a', 32);
				expect(out[idx], `idx=${idx}, v=${v}`).toBe(v);
				for (let j = 0; j < 32; j++) {
					if (j !== idx) expect(out[j], `neighbor j=${j} for idx=${idx}`).toBe(j % 2 === 0 ? 7 : 0);
				}
			}
		}
	});

	it('emits core WGSL for q4a/q3a without shader-f16 extension', () => {
		for (const fmt of ['q4a', 'q3a'] as const) {
			for (const src of [
				linearWGSL({ fmt, MT: 1, RPT: 4, bias: true, act: 'silu', acc: true, sg: true, G: 32 }),
				tiledWGSL({ fmt, bias: true, act: 'none', acc: false, split: true, MQ: 8, NO: 1, G: 64 }),
				quantizeWGSL(fmt, 32),
				quantizeWGSL(fmt, 64)
			]) {
				expect(src).not.toContain('enable f16');
				expect(src).toContain('pack2x16float');
			}
		}
	});

	it('resolves PRESETS.q4_k_m, PRESETS.q4_k_s, and policyForFormat across fused and single tensor names', () => {
		const checkLayer = (
			policy: ReturnType<typeof policyForFormat>,
			prefix: string,
			layer: number,
			expected: { qkv: unknown; o: unknown; gu: unknown; down: unknown }
		) => {
			const p = `${prefix}.layers.${layer}`;
			// Fused arrays
			expect(policy.linear([`${p}.self_attn.q_proj.weight`, `${p}.self_attn.k_proj.weight`, `${p}.self_attn.v_proj.weight`])).toEqual(expected.qkv);
			expect(policy.linear([`${p}.mlp.gate_proj.weight`, `${p}.mlp.up_proj.weight`])).toEqual(expected.gu);
			// Single tensor names (e.g. export-quant.ts iterating safetensors entries)
			expect(policy.linear([`${p}.self_attn.q_proj.weight`])).toEqual(expected.qkv);
			expect(policy.linear([`${p}.self_attn.k_proj.weight`])).toEqual(expected.qkv);
			expect(policy.linear([`${p}.self_attn.v_proj.weight`])).toEqual(expected.qkv);
			expect(policy.linear([`${p}.self_attn.o_proj.weight`])).toEqual(expected.o);
			expect(policy.linear([`${p}.mlp.gate_proj.weight`])).toEqual(expected.gu);
			expect(policy.linear([`${p}.mlp.up_proj.weight`])).toEqual(expected.gu);
			expect(policy.linear([`${p}.mlp.down_proj.weight`])).toEqual(expected.down);
		};

		const Q8 = { fmt: 'q8', G: 64 };
		const Q4A_32 = { fmt: 'q4a', G: 32 };
		const Q4A_64 = { fmt: 'q4a', G: 64 };
		const Q3A_64 = { fmt: 'q3a', G: 64 };

		// q4_k_m
		const m = PRESETS.q4_k_m;
		expect(policyForFormat('q4_k_m')).toBe(m);
		expect(m.name).toBe('q4_k_m');
		expect(m.vocoder).toBe('q8');
		expect(m.small).toEqual({ fmt: 'bf16' });
		for (const b of ['enc_to_lm_proj.weight', 'fusion_concat_proj.weight', 'stop_proj.weight']) {
			expect(m.linear([b])).toEqual(Q8);
		}
		for (let l = 0; l < 12; l++) checkLayer(m, 'feat_decoder.estimator.decoder', l, { qkv: Q8, o: Q8, gu: Q8, down: Q8 });
		for (let l = 0; l < 4; l++) checkLayer(m, 'residual_lm', l, { qkv: Q8, o: Q8, gu: Q8, down: Q8 });
		for (let l = 0; l < 12; l++) {
			const enc = l <= 1 ? Q4A_32 : Q3A_64;
			checkLayer(m, 'feat_encoder.encoder', l, { qkv: enc, o: enc, gu: enc, down: enc });
		}
		for (let l = 0; l < 14; l++) {
			checkLayer(
				m,
				'base_lm',
				l,
				l >= 12 ? { qkv: Q8, o: Q8, gu: Q8, down: Q8 } : { qkv: Q4A_64, o: Q4A_32, gu: Q4A_64, down: Q8 }
			);
		}
		expect(m.linear(['lm_to_dit_proj.weight'])).toEqual({ fmt: 'bf16' });

		// q4_k_s
		const s = PRESETS.q4_k_s;
		expect(policyForFormat('q4_k_s')).toBe(s);
		expect(s.name).toBe('q4_k_s');
		expect(s.vocoder).toBe('q8');
		expect(s.small).toEqual({ fmt: 'bf16' });
		for (const b of ['enc_to_lm_proj.weight', 'fusion_concat_proj.weight', 'stop_proj.weight']) {
			expect(s.linear([b])).toEqual(Q4A_32);
		}
		for (let l = 0; l < 12; l++) checkLayer(s, 'feat_decoder.estimator.decoder', l, { qkv: Q4A_32, o: Q4A_32, gu: Q4A_32, down: Q4A_32 });
		for (let l = 0; l < 4; l++) checkLayer(s, 'residual_lm', l, { qkv: Q4A_32, o: Q4A_32, gu: Q4A_32, down: Q4A_32 });
		for (let l = 0; l < 12; l++) checkLayer(s, 'feat_encoder.encoder', l, { qkv: Q3A_64, o: Q3A_64, gu: Q3A_64, down: Q3A_64 });
		for (let l = 0; l < 14; l++) {
			checkLayer(s, 'base_lm', l, { qkv: Q3A_64, o: Q4A_64, gu: Q3A_64, down: l >= 12 ? Q8 : Q4A_32 });
		}
		expect(s.linear(['stop_head.weight'])).toEqual({ fmt: 'bf16' });

		// uniform formats via policyForFormat
		expect(policyForFormat('bf16').linear(['base_lm.layers.0.self_attn.q_proj.weight'])).toEqual({ fmt: 'bf16' });
		expect(policyForFormat('bf16').vocoder).toBe('f32');
		expect(policyForFormat('q8').linear(['base_lm.layers.0.self_attn.k_proj.weight'])).toEqual({ fmt: 'q8', G: 64 });
		expect(policyForFormat('q8').vocoder).toBe('f32');
	});

	it('parses checkpoint quantization metadata and resolves packed U32/I8 shapes', () => {
		const meta = parseQuantMeta(
			JSON.stringify({
				version: 1,
				preset: 'q4_k_m',
				group_size: 64,
				tensors: {
					'a.weight': { fmt: 'q4a', G: 32 },
					'b.weight': { fmt: 'q3a', G: 64 }
				}
			})
		);
		expect(meta?.preset).toBe('q4_k_m');
		expect(parseQuantMeta(undefined)).toBeNull();
		expect(parseQuantMeta('{invalid')).toBeNull();

		expect(prequantMetaFor(meta, 'a.weight', 'U32')).toEqual({ fmt: 'q4a', G: 32 });
		expect(prequantMetaFor(meta, 'b.weight', 'U32')).toEqual({ fmt: 'q3a', G: 64 });
		expect(prequantMetaFor(null, 'legacy.weight', 'I8')).toEqual({ fmt: 'q8', G: 64 });
		expect(prequantMetaFor(meta, 'plain.weight', 'BF16')).toBeNull();

		// q8 I8 2D & 3D
		expect(resolvePrequantShape('q8', { dtype: 'I8', shape: [128, 256] }, { shape: [128, 4] }, { fmt: 'q8', G: 64 })).toEqual({
			N: 128,
			K: 256,
			wBytes: 128 * 256,
			sBytes: 128 * 4 * 4
		});
		expect(resolvePrequantShape('voc', { dtype: 'I8', shape: [128, 1, 64] }, { shape: [128, 1] }, { fmt: 'q8', G: 64 })).toEqual({
			N: 128,
			K: 64,
			wBytes: 128 * 64,
			sBytes: 128 * 4
		});
		// q4a U32: K=2048 -> packedCols=256, scaleCols=2048/32=64
		expect(resolvePrequantShape('q4a', { dtype: 'U32', shape: [512, 256] }, { shape: [512, 64] }, { fmt: 'q4a', G: 32 })).toEqual({
			N: 512,
			K: 2048,
			wBytes: (512 * 2048) / 2,
			sBytes: 512 * 64 * 4
		});
		// q3a U32: K=2048 -> packedCols=(2048/32)*3=192, scaleCols=2048/64=32
		expect(resolvePrequantShape('q3a', { dtype: 'U32', shape: [512, 192] }, { shape: [512, 32] }, { fmt: 'q3a', G: 64 })).toEqual({
			N: 512,
			K: 2048,
			wBytes: ((512 * 2048) / 32) * 12,
			sBytes: 512 * 32 * 4
		});
		// Reject mismatched packed columns
		expect(() =>
			resolvePrequantShape('bad', { dtype: 'U32', shape: [512, 191] }, { shape: [512, 32] }, { fmt: 'q3a', G: 64 })
		).toThrow();
	});
});

describe('generator sizing (KV slots, RoPE tables)', () => {
	it('kvSlots is the smallest power of two >= 64 that holds prefix + cap + 4, capped at cacheLen', () => {
		for (const prefixLen of [62, 70, 81, 120, 300, 700]) {
			for (const cap of [10, 28, 124, 400, 1200]) {
				// limits(): cacheLen = max(512, next power of two >= prefix + cap + 4), at most max_length 8192.
				let cacheLen = 512;
				while (cacheLen < prefixLen + cap + 4) cacheLen *= 2;
				cacheLen = Math.min(cacheLen, 8192);
				const n = CaramelEngine.kvSlots(prefixLen, cap, cacheLen);
				expect(n & (n - 1)).toBe(0);
				expect(n).toBeGreaterThanOrEqual(64);
				expect(n).toBeLessThanOrEqual(cacheLen);
				if (cacheLen >= prefixLen + cap + 4) expect(n).toBeGreaterThanOrEqual(prefixLen + cap + 4);
				if (n > 64 && n < cacheLen) expect(n / 2).toBeLessThan(prefixLen + cap + 4);
			}
		}
		// The 512 floor only matters for cap: a short line needs a 128-slot cache, the reference line 256.
		expect(CaramelEngine.kvSlots(65, 28, 512)).toBe(128);
		expect(CaramelEngine.kvSlots(81, 124, 512)).toBe(256);
		expect(CaramelEngine.kvSlots(300, 400, 1024)).toBe(1024);
	});

	it('a RoPE table for the first n positions equals the first n rows of the max_length table', () => {
		const short = Array.from({ length: 64 }, (_, i) => 1 + i * 0.37);
		const long = Array.from({ length: 64 }, (_, i) => 1.5 + i * 0.91);
		for (const [maxPos, origMaxPos] of [
			[32768, 32768],
			[131072, 4096]
		]) {
			const full = ropeTables(128, 10000, maxPos, origMaxPos, short, long, 8192);
			for (const n of [64, 128, 256, 512, 4096]) {
				const part = ropeTables(128, 10000, maxPos, origMaxPos, short, long, n);
				expect(new Uint32Array(part.cos.buffer)).toEqual(new Uint32Array(full.cos.buffer, 0, n * 64));
				expect(new Uint32Array(part.sin.buffer)).toEqual(new Uint32Array(full.sin.buffer, 0, n * 64));
			}
		}
	});
});

describe('attnPvWGSL emits the attention kernels PR #10 measured on the phone', () => {
	// SHA-256 of the WGSL text of attnPvWGSL and of its small-row variant (then attnPvSmallWGSL(T)) at
	// commit fbc14f9, whose kernels were checked bit for bit on the Pixel 10 Pro (PowerVR). Folding the
	// two into one generator must not change a character, so those results still hold.
	const want: Record<string, string> = {
		normal: '58a729dcc1e9848b8af9c81e03e9dab7974756f2b995809766ac0ce39c197416',
		1: 'eddfabf354d3f51bc0543d506a612777e79d2040916b69389d41c1ee8f166f36',
		2: '480592d62977c979a937870e078db855283311f5b17cd61761ec91c704edb465',
		4: '7f7d9fd2751d23e0e660701ec5bfad56cdada27b7a18bc824429ebbe83d3e3c3',
		8: 'eddf4bdf53ade522b52a0627c6f212df52791bd597ec467877595c91861869a0',
		16: '955e476a81d243a0d771c89f981062e40b179d498b6e237cd26ada8a0bd5c9b5',
		32: '232bf8580e365a83dc372c3870acfbb42e36db3f39d2ff8a9375dd10108aedae',
		64: 'bd71ebc6bd569b51aa58cf88ab254ce8e67b29d799fee1b27b3e3ed14ebc1059',
		128: 'b5d9293302f69a27c5cacedb15549651433a068bd112cd9d845d0e8583ba0ee1',
	};
	const sha = (s: string) => createHash('sha256').update(s).digest('hex');
	it('normal and small-row variants are character-identical', () => {
		expect(sha(attnPvWGSL())).toBe(want.normal);
		for (const T of [1, 2, 4, 8, 16, 32, 64, 128]) expect(sha(attnPvWGSL(T))).toBe(want[T]);
		expect(() => attnPvWGSL(3)).toThrow();
	});
});
