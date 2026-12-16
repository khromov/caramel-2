/**
 * Stand-in engine for designing and testing the UI without a GPU (open any page with ?mock).
 * It "speaks" a hummed, syllable-shaped tone at roughly the pace Caramel-2 would.
 */
import type { SpeakEvent, SpeakRequest, SpeakStats } from '../caramel/engine';
import { SAMPLE_RATE } from './audio';

const PATCH = 7680; // samples per 160 ms patch

export class MockEngine {
	readonly label = 'Mock engine (no GPU, ?mock)';
	readonly lost = new Promise<string>(() => {});

	async *stream(req: SpeakRequest): AsyncGenerator<SpeakEvent> {
		const t0 = performance.now();
		const bestOf = Math.max(1, Math.min(4, Math.floor(req.bestOf ?? 1)));
		const seed = req.seed ?? 697;
		const bestIndex = bestOf > 1 ? 1 : 0;
		const usedSeed = seed + bestIndex;
		const words = req.text.replace(/<p:\d+>/g, ' ').split(/\s+/).filter(Boolean).length;
		const pauses = [...req.text.matchAll(/<p:(\d+)>/g)].reduce((a, m) => a + Number(m[1]) / 1000, 0);
		const seconds = Math.max(1, words * 0.29 + pauses + 0.4) * (0.9 + (usedSeed % 7) / 30);
		const patches = Math.max(4, Math.round(seconds / 0.16));
		const delay = ((req.steps ?? 16) >= 12 ? 120 : 55) * (bestOf > 1 ? 1.5 : 1);
		const f0 = req.voice === 'caramel-2-male' ? 118 : 205;
		let firstAudio = 0;
		let phase = 0;
		let donePatches = 0;
		const chunks: Float32Array[] = [];
		for (let p = 0; p < patches; p += 2) {
			if (req.signal?.aborted) break;
			await new Promise((r) => setTimeout(r, delay * 2));
			if (req.signal?.aborted) break;
			const stepPatches = Math.min(2, patches - p);
			donePatches = p + stepPatches;
			const n = stepPatches * PATCH;
			const out = new Float32Array(n);
			for (let i = 0; i < n; i++) {
				const t = (p * PATCH + i) / SAMPLE_RATE;
				const syl = Math.max(0, Math.sin(2 * Math.PI * 4.2 * t)) ** 1.5;
				const fade = Math.min(1, t / 0.05, (seconds - t) / 0.15);
				phase += (2 * Math.PI * f0 * (1 + 0.04 * Math.sin(2 * Math.PI * 0.7 * t))) / SAMPLE_RATE;
				const v = Math.sin(phase) + 0.5 * Math.sin(2 * phase) + 0.25 * Math.sin(3 * phase);
				out[i] = 0.22 * v * syl * Math.max(0, fade);
			}
			if (bestOf > 1) {
				chunks.push(out);
				const doneCount = donePatches >= patches ? bestOf : Math.min(bestOf - 1, Math.floor((donePatches / patches) * bestOf));
				yield { type: 'progress', seconds: (donePatches * PATCH) / SAMPLE_RATE, finished: doneCount, total: bestOf };
			} else {
				if (!firstAudio) firstAudio = performance.now();
				yield { type: 'audio', samples: out };
			}
		}
		if (bestOf > 1 && !req.signal?.aborted && chunks.length) {
			const full = new Float32Array(chunks.reduce((a, c) => a + c.length, 0));
			let off = 0;
			for (const c of chunks) {
				full.set(c, off);
				off += c.length;
			}
			firstAudio = performance.now();
			yield { type: 'audio', samples: full };
		}
		const total = performance.now() - t0;
		const aborted = !!req.signal?.aborted;
		const outPatches = aborted && bestOf > 1 ? 0 : donePatches;
		const stats: SpeakStats = {
			patches: outPatches,
			cap: patches * 2,
			stopped: !aborted && donePatches === patches,
			seconds: (outPatches * PATCH) / SAMPLE_RATE,
			firstAudioMs: firstAudio ? firstAudio - t0 : 0,
			totalMs: total,
			prefillMs: 20,
			msPerPatch: outPatches > 0 ? total / outPatches : 0,
			seed: usedSeed,
			bestOf,
			bestIndex
		};
		yield { type: 'done', stats };
	}

	destroy(): void {}
}
