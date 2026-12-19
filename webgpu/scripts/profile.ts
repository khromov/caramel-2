/** Per-op GPU time for one patch (flow + AR) and one vocoder chunk. Usage: tsx scripts/profile.ts [bf16|q8|q4_k_m|q4_k_s] [steps] */
import { webgpu, engineSources } from '../src/lib/caramel/tests/harness';
import { CaramelEngine } from '../src/lib/caramel/engine';
import type { WeightFormat } from '../src/lib/caramel/model';
import { Program, type Dispatch } from '../src/lib/caramel/gpu';
import { promptIds } from '../src/lib/caramel/text';
const log = (...a: unknown[]) => process.stderr.write(a.join(' ') + '\n');
const FORMATS: WeightFormat[] = ['bf16', 'q8', 'q4_k_m', 'q4_k_s'];
const format = (process.argv[2] ?? 'bf16') as WeightFormat;
if (!FORMATS.includes(format)) throw new Error(`Unknown format ${format}; expected ${FORMATS.join(', ')}`);
const steps = Number(process.argv[3] ?? 16);
const engine = await CaramelEngine.load(await webgpu(), await engineSources(), { format });
const g = engine.gpu;
const ids = promptIds(engine.helpers, "Hey, um... I'm Caramel. This is actually my voice.", 'normal');
const lim = engine.model.limits(ids.length, 'caramel-2-female');
const gen = engine.generator(lim.cacheLen, steps);
await gen.buildTables();
gen.setNoise(engine.noise(697, lim.cap));
await gen.prefill(ids, 'caramel-2-female');
engine.ops.setPos(lim.prefixLen, 0);

async function timeProgram(name: string, prog: Program, reps = 5) {
	await prog.run(g);
	const t = performance.now();
	for (let r = 0; r < reps; r++) await prog.run(g);
	const ms = (performance.now() - t) / reps;
	log(`${name.padEnd(10)} ${ms.toFixed(2)} ms  (${prog.ops.length} dispatches)`);
	return ms;
}
async function breakdown(prog: Program) {
	const byKind = new Map<string, { ms: number; n: number }>();
	const seen = new Map<Dispatch, number>();
	for (const d of prog.ops) {
		const key = `${d.label} ${d.grid.join('x')}`;
		let ms = seen.get(d);
		if (ms === undefined) {
			const p = new Program();
			for (let r = 0; r < 30; r++) p.push(d);
			await p.run(g);
			const t = performance.now();
			await p.run(g);
			ms = (performance.now() - t) / 30;
			seen.set(d, ms);
		}
		const e = byKind.get(key) ?? { ms: 0, n: 0 };
		e.ms += ms;
		e.n++;
		byKind.set(key, e);
	}
	for (const [k, v] of [...byKind].sort((a, b) => b[1].ms - a[1].ms).slice(0, 12))
		log(`   ${k.padEnd(34)} x${String(v.n).padStart(4)} ${v.ms.toFixed(2).padStart(7)} ms  (${((v.ms / v.n) * 1000).toFixed(0)} us each)`);
}
const flow = await timeProgram('flow', gen.flowProgram);
const ar = await timeProgram('ar', gen.arProgram);
const vs = engine.vocoder.stream(8);
vs.reset();
const voc = await timeProgram('vocoder8', vs.program(8, gen.patches));
log(`=> ${(flow + ar).toFixed(1)} ms/patch + ${(voc / 2).toFixed(1)} ms vocoder per patch; real time is 160 ms/patch`);
if (process.argv.includes('--breakdown')) {
	log('flow breakdown:'); await breakdown(gen.flowProgram);
	log('ar breakdown:'); await breakdown(gen.arProgram);
	log('vocoder breakdown:'); await breakdown(vs.program(8, gen.patches));
}
engine.destroy();
