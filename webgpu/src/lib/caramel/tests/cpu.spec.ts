import { describe, expect, it } from 'vitest';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { Helpers } from '../helpers';
import { promptIds, type Style } from '../text';
import { guidanceSchedule } from '../math';
import { masterAudio } from '../master';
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
});
