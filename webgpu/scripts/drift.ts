/**
 * Quantisation drift and speed. For each weight format: teacher-forced per-step error vs the
 * f32 reference, free-running takes compared by log-mel distance against MLX f32 and bf16,
 * and WAVs written to webgpu/generations/ for listening.
 * Usage: tsx scripts/drift.ts [bf16] [q8] [q4_k_m] [q4_k_s]   (default: all four)
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { webgpu, engineSources, Fixture, CASES, compare, ROOT } from '../src/lib/caramel/tests/harness';
import { melDistance } from '../src/lib/caramel/tests/audio-metrics';
import { CaramelEngine } from '../src/lib/caramel/engine';
import type { WeightFormat } from '../src/lib/caramel/model';
import { promptIds } from '../src/lib/caramel/text';
import { encodeWav } from '../src/lib/caramel/wav';
const log = (...a: unknown[]) => process.stderr.write(a.join(' ') + '\n');
const out = path.join(ROOT, 'webgpu', 'generations');
mkdirSync(out, { recursive: true });

const FORMATS: WeightFormat[] = ['bf16', 'q8', 'q4_k_m', 'q4_k_s'];
const args = process.argv.slice(2);
const bad = args.filter((a) => !(FORMATS as string[]).includes(a));
if (bad.length) throw new Error(`Unknown format(s) ${bad.join(', ')}; expected ${FORMATS.join(', ')}`);
const formats = (args.length ? args : FORMATS) as WeightFormat[];
const rows: string[] = [];
for (const name of CASES) {
	const a = await (await Fixture.open('f32', name)).f32('wav');
	const b = await (await Fixture.open('bf16', name)).f32('wav');
	rows.push(`| ${name} | MLX bf16 vs MLX f32 (baseline) | ${(await Fixture.open('bf16', name)).meta.n_patches} | ${melDistance(b, a).toFixed(2)} dB | - | - |`);
	writeFileSync(path.join(out, `mlx-bf16_${name}.wav`), encodeWav(b, 48000));
}
for (const format of formats) {
	const t = performance.now();
	const engine = await CaramelEngine.load(await webgpu(), await engineSources(), { format });
	log(`${format}: loaded in ${((performance.now() - t) / 1000).toFixed(1)}s`);
	for (const name of CASES) {
		const fx = await Fixture.open('f32', name);
		const m = fx.meta;
		// Teacher-forced flow error (one step of drift, no compounding).
		const g = engine.gpu;
		const ids = promptIds(engine.helpers, m.text, m.style);
		const lim = engine.model.limits(ids.length, m.voice);
		const gen = engine.generator(lim.cacheLen, m.steps);
		await gen.buildTables();
		gen.setNoise(await fx.f32('noise'));
		const pre = await gen.prefill(ids, m.voice);
		pre.encOut.destroy();
		pre.resOut.destroy();
		const H = 2048, P = 256;
		const pred = await fx.f32('trace.pred'), lmH = await fx.f32('trace.lm_h'), resH = await fx.f32('trace.res_h');
		const errs: number[] = [];
		for (let i = 0; i < m.n_patches; i++) {
			g.write(gen.lmH, 0, lmH.subarray(i * H, (i + 1) * H));
			g.write(gen.resH, 0, resH.subarray(i * H, (i + 1) * H));
			g.write(gen.prefixCond, 0, i === 0 ? new Float32Array(P) : pred.subarray((i - 1) * P, i * P));
			engine.ops.setPos(m.prefix_len + i, i);
			await gen.flowProgram.run(g);
			errs.push(compare(await g.readF32(gen.x, P), pred.subarray(i * P, (i + 1) * P)).relL2);
			g.write(gen.x, 0, pred.subarray(i * P, (i + 1) * P));
			await gen.arProgram.run(g);
		}
		const med = [...errs].sort((x, y) => x - y)[errs.length >> 1];
		const { audio, stats } = await engine.speak({ text: m.text, voice: m.voice, style: m.style, seed: m.seed, steps: m.steps });
		const ref32 = await fx.f32('wav');
		const ref16 = await (await Fixture.open('bf16', name)).f32('wav');
		const d32 = melDistance(audio, ref32), d16 = melDistance(audio, ref16);
		writeFileSync(path.join(out, `webgpu-${format}_${name}.wav`), encodeWav(audio, 48000));
		rows.push(`| ${name} | WebGPU ${format} | ${stats.patches} | ${d32.toFixed(2)} dB | ${d16.toFixed(2)} dB | ${med.toExponential(1)} |`);
		log(rows[rows.length - 1]);
	}
	engine.destroy();
}
console.log('| case | take | patches | mel dist vs MLX f32 | vs MLX bf16 | teacher-forced patch err (median rel L2) |');
console.log('| --- | --- | ---: | ---: | ---: | ---: |');
for (const r of rows.sort()) console.log(r);
