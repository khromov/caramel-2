/** The pre-quantised checkpoint must give the same takes as quantising the bf16 one on load. */
import { webgpu, engineSources } from '../src/lib/caramel/tests/harness';
import { CaramelEngine } from '../src/lib/caramel/engine';
const int8Path = process.argv[2];
const req = { text: "Hey, um... I'm Caramel. This is actually my voice.", seed: 697, steps: 16 };
const take = async (model?: string) => {
	if (model) process.env.CARAMEL_MODEL = model;
	else delete process.env.CARAMEL_MODEL;
	const t = performance.now();
	const e = await CaramelEngine.load(await webgpu(), await engineSources(), { format: 'q8' });
	const loadS = (performance.now() - t) / 1000;
	const { audio, stats } = await e.speak(req);
	e.destroy();
	return { audio, stats, loadS };
};
const a = await take();
const b = await take(int8Path);
let maxDiff = 0;
for (let i = 0; i < Math.max(a.audio.length, b.audio.length); i++) maxDiff = Math.max(maxDiff, Math.abs((a.audio[i] ?? 9) - (b.audio[i] ?? 9)));
console.log(`on-the-fly q8: ${a.stats.patches} patches, load ${a.loadS.toFixed(1)}s | pre-quantised: ${b.stats.patches} patches, load ${b.loadS.toFixed(1)}s | max |diff| = ${maxDiff}`);
