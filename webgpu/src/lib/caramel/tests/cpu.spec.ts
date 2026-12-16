import { describe, expect, it } from 'vitest';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { Helpers } from '../helpers';
import { encodeText, promptIds, type Style } from '../text';
import { guidanceSchedule } from '../math';
import { masterAudio } from '../master';
import { medianDuration, normalizeRefVec, scoreCandidate, scoreCandidates } from '../score';
import { decodeWav, encodeWav } from '../wav';
import { Ops } from '../ops';
import { memorySource, openSafetensors } from '../safetensors';
import { compare } from './harness';
import { CASES, FIXTURES, Fixture, WASM, WEIGHTS, haveWeights } from './harness';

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
});
