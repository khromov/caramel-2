/**
 * WebGPU runtime vs the MLX reference fixtures (webgpu/reference/make_fixtures.py), run
 * headless through Dawn. Needs the weights in ../weights. Thresholds are against the f32
 * fixtures (same math as the WebGPU runtime); the bf16 numbers are reported for context.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { CaramelEngine } from '../engine';
import { promptIds } from '../text';
import { CASES, Fixture, compare, engineSources, fmt, haveWeights, webgpu } from './harness';

const FORMAT = (process.env.CARAMEL_FORMAT ?? 'bf16') as 'bf16' | 'q8' | 'q4_k_m' | 'q4_k_s';
let engine: CaramelEngine;

describe.skipIf(!haveWeights)(`WebGPU runtime (${FORMAT}) vs MLX`, () => {
	beforeAll(async () => {
		const t = performance.now();
		engine = await CaramelEngine.load(await webgpu(), await engineSources(), { format: FORMAT });
		console.log(`loaded in ${((performance.now() - t) / 1000).toFixed(1)}s, subgroups=${engine.gpu.subgroups}`);
	}, 900_000);
	afterAll(() => engine?.destroy());

	it.each(CASES)('vocoder decodes reference patches: %s', async (name) => {
		const fx = await Fixture.open('f32', name);
		const pred = await fx.f32('trace.pred');
		const wav = await fx.f32('wav');
		const vs = engine.vocoder.stream(8);
		vs.reset();
		const got = await vs.decode(pred);
		// The grouped decode (one command buffer and map per GROUP_CHUNKS chunks) gives the same bits.
		const lens = [pred.length / 64, 1, 4, 5, 8, 9, 33];
		const prevGroup = (vs.constructor as unknown as { GROUP_CHUNKS: number }).GROUP_CHUNKS;
		try {
			for (const group of [prevGroup, 2]) {
				(vs.constructor as unknown as { GROUP_CHUNKS: number }).GROUP_CHUNKS = group;
				for (const frames of lens) {
					const lat = pred.subarray(0, Math.min(pred.length, frames * 64));
					vs.reset();
					const want = await vs.decode(lat);
					const got2 = await vs.begin(lat)();
					expect(got2.length).toBe(want.length);
					expect(Buffer.compare(Buffer.from(got2.buffer), Buffer.from(want.buffer))).toBe(0);
				}
			}
		} finally {
			(vs.constructor as unknown as { GROUP_CHUNKS: number }).GROUP_CHUNKS = prevGroup;
		}
		const c = compare(got, wav);
		console.log(`[${name}] vocoder ${fmt(c)}`);
		expect(got.length).toBe(wav.length);
		expect(c.relL2).toBeLessThan(engine.perf.vocMode === 'f16_repack' ? 2e-3 : 1e-4);
		expect(c.cos).toBeGreaterThan(0.99999);
	}, 120_000);

	describe.each(CASES)('%s', (name) => {
		let fx: Fixture;
		beforeAll(async () => {
			fx = await Fixture.open('f32', name);
		});

		it('time embeddings and prefill', async () => {
			const m = fx.meta;
			const ids = promptIds(engine.helpers, m.text, m.style);
			const lim = engine.model.limits(ids.length, m.voice);
			expect(lim).toEqual({ ref: m.ref_len, prefixLen: m.prefix_len, cap: m.cap, cacheLen: m.cache_len });
			const gen = engine.generator(lim.cacheLen, m.steps);
			await gen.buildTables();
			const D = engine.model.cfg.flow.hidden_size;
			const temb = compare(await engine.gpu.readF32(gen.tEmbs, m.steps * D), await fx.f32('sched.t_embs'));
			console.log(`[${name}] t_embs ${fmt(temb)}`);
			expect(temb.relL2).toBeLessThan(1e-5);

			const pre = await gen.prefill(ids, m.voice);
			const H = engine.model.cfg.backbone.hidden_size;
			const L = ids.length;
			const encRaw = await engine.gpu.readF32(pre.encOut, L * 2 * H);
			const enc = new Float32Array(L * H);
			for (let r = 0; r < L; r++) enc.set(encRaw.subarray(r * 2 * H, r * 2 * H + H), r * H);
			const ce = compare(enc, await fx.f32('prefill.enc_out'));
			const cr = compare(await engine.gpu.readF32(pre.resOut, L * H), await fx.f32('prefill.res_out'));
			console.log(`[${name}] prefill enc_out ${fmt(ce)}\n[${name}] prefill res_out ${fmt(cr)}`);
			pre.encOut.destroy();
			pre.resOut.destroy();
			expect(ce.relL2).toBeLessThan(1e-4);
			expect(cr.relL2).toBeLessThan(1e-4);
		}, 300_000);

		it('teacher-forced patches: flow, stop flag and AR step', async () => {
			const m = fx.meta;
			const g = engine.gpu;
			const ids = promptIds(engine.helpers, m.text, m.style);
			const lim = engine.model.limits(ids.length, m.voice);
			const gen = engine.generator(lim.cacheLen, m.steps);
			await gen.buildTables();
			gen.setNoise(await fx.f32('noise'));
			const pre = await gen.prefill(ids, m.voice);
			pre.encOut.destroy();
			pre.resOut.destroy();
			const H = engine.model.cfg.backbone.hidden_size;
			const P = 256;
			const pred = await fx.f32('trace.pred');
			const lmH = await fx.f32('trace.lm_h');
			const resH = await fx.f32('trace.res_h');
			const stop = await fx.i32('trace.stop');
			const flowRel: number[] = [];
			const lmRel: number[] = [];
			const resRel: number[] = [];
			for (let i = 0; i < m.n_patches; i++) {
				// Pin the inputs of patch i to the reference.
				g.write(gen.lmH, 0, lmH.subarray(i * H, (i + 1) * H));
				g.write(gen.resH, 0, resH.subarray(i * H, (i + 1) * H));
				g.write(gen.prefixCond, 0, i === 0 ? new Float32Array(P) : pred.subarray((i - 1) * P, i * P));
				engine.ops.setPos(m.prefix_len + i, i);
				await gen.flowProgram.run(g);
				flowRel.push(compare(await g.readF32(gen.x, P), pred.subarray(i * P, (i + 1) * P)).relL2);
				const flag = new Uint32Array(await g.read(gen.stopFlags, 4, i * 4))[0];
				expect(flag, `stop flag ${i}`).toBe(stop[i]);
				g.write(gen.x, 0, pred.subarray(i * P, (i + 1) * P));
				await gen.arProgram.run(g);
				lmRel.push(compare(await g.readF32(gen.lmH, H), lmH.subarray((i + 1) * H, (i + 2) * H)).relL2);
				resRel.push(compare(await g.readF32(gen.resH, H), resH.subarray((i + 1) * H, (i + 2) * H)).relL2);
			}
			const s = (a: number[]) => `max=${Math.max(...a).toExponential(2)} median=${[...a].sort((x, y) => x - y)[a.length >> 1].toExponential(2)}`;
			console.log(`[${name}] teacher-forced flow ${s(flowRel)}\n[${name}] lm_h ${s(lmRel)}\n[${name}] res_h ${s(resRel)}`);
			const tol = FORMAT === 'bf16' ? 1 : 50;
			expect(Math.max(...flowRel)).toBeLessThan(2e-3 * tol);
			expect(Math.max(...resRel)).toBeLessThan(2e-3 * tol);
			// lm_h is FSQ-quantised: a value sitting on a rounding boundary can flip a level.
			expect(Math.max(...lmRel)).toBeLessThan(2e-2 * tol);
		}, 600_000);

		it('free-running generation matches the reference take', async () => {
			const m = fx.meta;
			const { audio, stats } = await engine.speak({ text: m.text, voice: m.voice, style: m.style, seed: m.seed, steps: m.steps });
			const ref32 = await fx.f32('wav');
			const ref16 = await (await Fixture.open('bf16', name)).f32('wav');
			const c32 = compare(audio, ref32);
			const c16 = compare(audio, ref16);
			console.log(
				`[${name}] free-run: ${stats.patches} patches (ref ${m.n_patches}), stopped=${stats.stopped}, ` +
					`${stats.msPerPatch.toFixed(0)} ms/patch, first audio ${stats.firstAudioMs.toFixed(0)} ms\n` +
					`[${name}]   vs f32 ${fmt(c32)}\n[${name}]   vs bf16 ${fmt(c16)}`
			);
			expect(stats.stopped).toBe(m.stopped);
			expect(Math.abs(stats.patches - m.n_patches)).toBeLessThanOrEqual(FORMAT === 'bf16' ? 0 : 6);
		}, 600_000);
	});

	it('batched bestOf=4 matches single-take generation for its winning seed', async () => {
		// The fast q8 kernels (f16_sg, sdot) round activations to f16/int8, so the M-dependent kernel
		// choices of a 4-row batch vs 1 row grow into a different take (relL2 0.09-0.7): Recreate of a
		// best-of-4 winner is close, not verbatim. Only the baseline kernels keep batch == single, so
		// check batching itself there (prune and pipelined sync stay on).
		const fast = FORMAT === 'q8' && engine.perf.q8Mode !== 'baseline';
		const e = fast ? await CaramelEngine.load(await webgpu(), await engineSources(), { format: FORMAT, q8Mode: 'baseline' }) : engine;
		try {
			const req = { text: 'That was a really good day. Tired, but really good.', voice: 'caramel-2-female', style: 'happy' as const, seed: 81481, steps: 7 };
			const batch = await e.speak({ ...req, bestOf: 4 });
			expect(batch.stats.bestOf).toBe(4);
			expect(batch.stats.seed).toBeDefined();
			expect(batch.stats.seed).not.toBe(81481); // rejects the broken 81481 seed
			const single = await e.speak({ ...req, seed: batch.stats.seed!, bestOf: 1 });
			const c = compare(batch.audio, single.audio);
			console.log(`[bestOf=4 ${e.perf.q8Mode}] winner=${batch.stats.seed} (idx ${batch.stats.bestIndex}) vs single ${fmt(c)}`);
			expect(batch.audio.length).toBe(single.audio.length);
			expect(c.relL2).toBeLessThan(FORMAT === 'bf16' ? 1e-3 : 5e-2);
		} finally {
			if (fast) e.destroy();
		}
	}, 900_000);
});

describe.skipIf(!haveWeights)(`lowMemory caching (${FORMAT})`, () => {
	let lm: CaramelEngine;
	beforeAll(async () => {
		lm = await CaramelEngine.load(await webgpu(), await engineSources(), { format: FORMAT, lowMemory: true });
	}, 900_000);
	afterAll(() => lm?.destroy());

	it('alternating best-of-4 / best-of-1 takes rebuild the one cached generator without growing memory or changing audio', async () => {
		// With lowMemory the engine keeps one generator, so every switch drops the other one (with its
		// KV allocation, vocoder programs and their uniforms) and builds it again.
		const req = { text: 'Hi there.', voice: 'caramel-2-female', style: 'normal' as const, seed: 697, steps: 7 };
		const live: Record<number, number[]> = { 1: [], 4: [] };
		const audio: Record<number, Float32Array[]> = { 1: [], 4: [] };
		for (let i = 0; i < 10; i++) {
			const bestOf = i % 2 === 0 ? 4 : 1;
			const r = await lm.speak({ ...req, bestOf });
			await lm.gpu.device.queue.onSubmittedWorkDone();
			live[bestOf].push(lm.memoryStats().liveBytes);
			audio[bestOf].push(r.audio);
		}
		console.log(`[lowMemory] liveBytes best-of-4: ${live[4].join(', ')}; best-of-1: ${live[1].join(', ')}`);
		for (const b of [1, 4]) {
			// After the first take of each kind (lazy one-time buffers), memory is flat.
			for (const v of live[b].slice(2)) expect(v).toBe(live[b][1]);
			for (const a of audio[b].slice(1)) expect(new Uint8Array(a.buffer)).toEqual(new Uint8Array(audio[b][0].buffer));
		}
	}, 900_000);
});
