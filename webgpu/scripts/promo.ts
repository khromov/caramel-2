/**
 * Render the promo conversation (promo/) the way the app's renderConversation does: bf16, Best of 4
 * per line, mastered, joined with 300 ms gaps. Writes lineN.wav, conversation.wav and timeline.json.
 * Needs ../weights, like the GPU tests. Usage: npm run promo -- <outDir> [steps]
 */
import { readFileSync } from 'node:fs';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { randomInt } from 'node:crypto';
import { webgpu, engineSources } from '../src/lib/caramel/tests/harness';
import { CaramelEngine, type SpeakStats } from '../src/lib/caramel/engine';
import { masterAudio } from '../src/lib/caramel/master';
import { encodeWav } from '../src/lib/caramel/wav';
import { concat, envelope, SAMPLE_RATE } from '../src/lib/app/audio';
import { toneRequest, type Tone } from '../src/lib/app/tones';

const out = path.resolve(process.argv[2] ?? 'promo-out');
const steps = Number(process.argv[3] ?? 16);
const gapMs = 300;
const FPS = 30;
const log = (...a: unknown[]) => process.stderr.write(a.join(' ') + '\n');

/** text is what the model reads; display is what the video shows (defaults to text). seed is the requested (batch) seed. */
type Line = { speaker: 'female' | 'male'; tone: Tone['id']; text: string; display?: string; seed?: number };
/** The script to render: promo/script.json, or PROMO_LINES (the same JSON) to try other lines. */
const LINES: Line[] = JSON.parse(process.env.PROMO_LINES ?? readFileSync(new URL('../promo/script.json', import.meta.url), 'utf8'));
const VOICE_ID = { female: 'caramel-2-female', male: 'caramel-2-male' } as const;

await mkdir(out, { recursive: true });
const engine = await CaramelEngine.load(await webgpu(), await engineSources(), { format: 'bf16' });
log(`loaded bf16; steps ${steps}, best of 4`);

const rendered: { line: Line; seed: number; reqSeed: number; audio: Float32Array; stats: SpeakStats }[] = [];
for (const [i, line] of LINES.entries()) {
	const seed = line.seed ?? randomInt(1, 1_000_000);
	const chunks: Float32Array[] = [];
	let stats: SpeakStats | null = null;
	const t0 = performance.now();
	for await (const ev of engine.stream({
		text: line.text,
		voice: VOICE_ID[line.speaker],
		...toneRequest({ id: line.tone } as Tone),
		seed,
		steps,
		bestOf: 4
	})) {
		if (ev.type === 'audio') chunks.push(ev.samples);
		else if (ev.type === 'done') stats = ev.stats;
	}
	if (!stats) throw new Error(`line ${i} produced no stats`);
	const audio = masterAudio(concat(chunks));
	const used = stats.seed ?? seed;
	rendered.push({ line, seed: used, reqSeed: seed, audio, stats });
	await writeFile(path.join(out, `line${i + 1}.wav`), encodeWav(audio, SAMPLE_RATE));
	log(
		`line ${i + 1}: ${(audio.length / SAMPLE_RATE).toFixed(2)} s, seed ${used} (req ${seed}, pick ${stats.bestIndex}), ` +
			`stopped ${stats.stopped},${((performance.now() - t0) / 1000).toFixed(1)} s`
	);
}

const all = concat(rendered.map((r) => r.audio), gapMs / 1000);
await writeFile(path.join(out, 'conversation.wav'), encodeWav(all, SAMPLE_RATE));

// Timeline for the video: line starts, durations, a 100-point envelope (as the app draws) and a
// per-frame RMS level for animating meters.
let at = 0;
const timeline = rendered.map((r) => {
	const duration = r.audio.length / SAMPLE_RATE;
	const per = SAMPLE_RATE / FPS;
	const levels: number[] = [];
	for (let f = 0; f * per < r.audio.length; f++) {
		let s = 0;
		const a = Math.floor(f * per);
		const b = Math.min(r.audio.length, Math.floor((f + 1) * per));
		for (let j = a; j < b; j++) s += r.audio[j] * r.audio[j];
		levels.push(+Math.sqrt(s / Math.max(1, b - a)).toFixed(4));
	}
	const item = {
		speaker: r.line.speaker,
		tone: r.line.tone,
		text: r.line.text,
		display: r.line.display ?? r.line.text,
		seed: r.seed,
		reqSeed: r.reqSeed,
		start: +at.toFixed(4),
		duration: +duration.toFixed(4),
		peaks: envelope(r.audio, 100).map((v) => +v.toFixed(3)),
		levels,
		bestIndex: r.stats.bestIndex,
		stopped: r.stats.stopped,
		patches: r.stats.patches,
		cap: r.stats.cap
	};
	at += duration + gapMs / 1000;
	return item;
});
await writeFile(
	path.join(out, 'timeline.json'),
	JSON.stringify({ format: 'bf16', steps, bestOf: 4, gapMs, fps: FPS, total: all.length / SAMPLE_RATE, lines: timeline }, null, 1)
);
log(`conversation: ${(all.length / SAMPLE_RATE).toFixed(2)} s -> ${out}`);
process.exit(0);
