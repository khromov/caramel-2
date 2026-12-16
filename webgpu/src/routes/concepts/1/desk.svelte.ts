/**
 * The Broadsheet's own UI state around the shared Studio: the line being written, theme,
 * footnote numbers, interrupted takes, download speed and ETA, live chunks for the ink rule,
 * an animation-frame clock for playback, and the aria-live announcer.
 */
import { getContext, setContext, tick } from 'svelte';
import { FORMATS, type LineTake, type LiveState, type Status, type Steps, type Studio } from '../../../lib/app/studio.svelte';
import type { Tone } from '../../../lib/app/tones';
import type { Voice } from '../../../lib/app/script';
import type { Phrase } from '../../../lib/app/library';
import { reducedMotion, type Chunk } from './util';

export interface Interrupted {
	id: number;
	no: number;
	text: string;
	voice: Voice;
	tone: Tone;
	steps: Steps;
	seed: number;
}

type Progress = NonNullable<Studio['progress']>;

const THEME_KEY = 'caramel2-broadsheet-theme';

export class Desk {
	readonly studio: Studio;
	text = $state("Wait, hold on... you actually got the apartment? <p:500> I, um... I can't believe it.");
	/** Remembered custom tone text, so switching to a preset and back keeps it. */
	customText = $state('');
	theme = $state<'day' | 'night'>('day');
	announcement = $state('');
	/** Animation-frame clock while something streams or plays. */
	frame = $state.raw({ now: 0, pos: 0, level: 0 });
	/** Chunks of the line currently streaming (any kind), for ink rules. */
	liveChunks = $state.raw<Chunk[]>([]);
	interrupted = $state.raw<Interrupted[]>([]);
	initDone = $state(false);
	/** The model has been ready at least once since the page opened (or since Remove). */
	everReady = $state(false);
	deviceLost = $state(false);
	loadKind = $state<'download' | 'cache' | null>(null);
	loadNote = $state('');
	rate = $state(0);
	eta = $state<number | null>(null);
	previewId = $state<string | null>(null);
	section = $state('line');
	mobile = $state(false);
	motion = $state(true);

	quote: { focus(): void; insert(tag: string): void } | null = null;
	performScene: (() => void) | null = null;

	private fn = new Map<number, number>();
	private fnNext = 1;
	private liveKey = -1;
	private liveSec = 0;
	private liveMax = 0.05;
	private samples: { t: number; b: number }[] = [];
	private lastPct = -1;
	private lastPhase = '';
	private loadStart = 0;
	private raf = 0;
	private noteTimer: ReturnType<typeof setTimeout> | undefined;
	private announceTimer: ReturnType<typeof setTimeout> | undefined;

	constructor(studio: Studio) {
		this.studio = studio;
	}

	/** Footnote numbers are stable: the first line take is ¹, whatever is removed later. */
	numbers(): Map<number, number> {
		for (const t of [...this.studio.takes].reverse()) if (t.kind === 'line' && !this.fn.has(t.id)) this.fn.set(t.id, this.fnNext++);
		return this.fn;
	}

	say(msg: string): void {
		clearTimeout(this.announceTimer);
		this.announcement = '';
		this.announceTimer = setTimeout(() => (this.announcement = msg), 30);
	}

	initTheme(): void {
		const saved = localStorage.getItem(THEME_KEY);
		this.theme = saved === 'day' || saved === 'night' ? saved : matchMedia('(prefers-color-scheme: dark)').matches ? 'night' : 'day';
	}
	toggleTheme(): void {
		const next = this.theme === 'day' ? 'night' : 'day';
		const apply = async () => {
			this.theme = next;
			await tick();
		};
		localStorage.setItem(THEME_KEY, next);
		this.say(next === 'day' ? 'Day edition.' : 'Night edition.');
		// Cross-fade the whole page (200 ms) where the browser can; otherwise switch at once.
		const doc = document as Document & { startViewTransition?: (cb: () => Promise<void>) => { finished: Promise<void> } };
		if (!doc.startViewTransition || !this.dur(1)) {
			apply();
			return;
		}
		document.documentElement.classList.add('bs-theme-fade');
		doc
			.startViewTransition(apply)
			.finished.finally(() => document.documentElement.classList.remove('bs-theme-fade'));
	}

	/** A transition duration, or 0 when the reader prefers reduced motion. */
	dur(ms: number): number {
		return this.motion && !reducedMotion() ? ms : 0;
	}

	// ---------------------------------------------------------------- the line

	async speakLine(o: { seed?: number } = {}): Promise<void> {
		const s = this.studio;
		if (s.busy) {
			s.stop();
			this.say('Stopped.');
			return;
		}
		if (!s.ready) return;
		if (!this.text.trim()) {
			this.say('Write a line first.');
			this.quote?.focus();
			return;
		}
		const pending = { text: this.text, voice: s.voice, tone: $state.snapshot(s.tone) as Tone, steps: s.steps };
		this.say('Speaking.');
		const take = await s.speak(this.text, o.seed !== undefined ? { seed: o.seed } : {});
		if (take) this.say(`Footnote ${this.numbers().get(take.id)} set: ${take.duration.toFixed(1)} seconds, seed ${take.seed}.`);
		else if (s.error) this.markInterrupted({ ...pending, seed: s.seed });
	}

	/** A fresh seed, spoken right away; with the lock on, the lock moves to it. */
	newTake(): void {
		const s = this.studio;
		if (!s.ready || s.busy) return;
		const seed = s.newSeed();
		this.speakLine({ seed });
	}

	toggleLock(): void {
		const s = this.studio;
		s.seedLocked = !s.seedLocked;
		this.say(s.seedLocked ? `Seed ${s.seed} locked. Speak reuses it.` : 'Seed unlocked. Every Speak draws a new one.');
	}

	setTone(t: Tone): void {
		this.studio.tone = t.id === 'custom' ? { id: 'custom', text: t.text } : { id: t.id };
		if (t.id === 'custom') this.customText = t.text;
	}

	/** Restore a take's text, voice, tone, steps and seed, with the seed locked. */
	recreate(t: LineTake | Interrupted): void {
		const s = this.studio;
		this.text = t.text;
		s.voice = t.voice;
		this.setTone(t.tone);
		s.steps = t.steps;
		s.lockSeed(t.seed);
		const no = 'no' in t ? t.no : this.numbers().get(t.id);
		this.say(`Footnote ${no} restored to The Line, seed ${t.seed} locked.`);
		this.quote?.focus();
	}

	lockTakeSeed(seed: number): void {
		this.studio.lockSeed(seed);
		this.say(`Seed ${seed} locked.`);
	}

	private markInterrupted(p: Omit<Interrupted, 'id' | 'no'>): void {
		this.interrupted = [{ ...p, id: -Date.now(), no: this.fnNext++ }, ...this.interrupted];
		this.say('The take was interrupted.');
	}
	dismissInterrupted(id: number): void {
		this.interrupted = this.interrupted.filter((i) => i.id !== id);
	}

	// ---------------------------------------------------------------- the index

	sendPhrase(p: Phrase): void {
		this.text = p.text;
		this.studio.voice = p.voice;
		this.setTone({ id: p.tone });
		document.getElementById('line')?.scrollIntoView({ behavior: this.dur(1) ? 'smooth' : 'auto', block: 'start' });
		setTimeout(() => this.quote?.focus(), this.dur(450));
		this.say(`Sent to The Line: ${p.tone}, read by ${p.voice === 'female' ? 'she' : 'he'}.`);
	}

	async previewPhrase(p: Phrase): Promise<void> {
		const s = this.studio;
		if (s.busy) {
			s.stop();
			return;
		}
		if (!s.ready) return;
		this.previewId = p.id;
		const take = await s.speak(p.text, { voice: p.voice, tone: { id: p.tone } });
		this.previewId = null;
		if (take) this.say(`Preview set as footnote ${this.numbers().get(take.id)}.`);
	}

	// ---------------------------------------------------------------- model lifecycle

	onStatus(prev: Status, next: Status): void {
		const s = this.studio;
		if (next === 'loading' && prev !== 'loading') {
			this.loadStart = performance.now();
			this.loadKind = s.downloadBytes(s.format) > 0 ? 'download' : 'cache';
			this.lastPct = -1;
			this.lastPhase = '';
			this.say(this.loadKind === 'download' ? `Downloading the ${FORMATS[s.format].short} edition.` : 'Loading from this browser.');
		}
		if (next === 'ready' && prev === 'loading') {
			const secs = ((performance.now() - this.loadStart) / 1000).toFixed(1);
			this.loadNote = this.loadKind === 'download' ? `Downloaded and loaded in ${secs} s` : `Loaded from this browser in ${secs} s`;
			clearTimeout(this.noteTimer);
			this.noteTimer = setTimeout(() => (this.loadNote = ''), 4000);
			this.everReady = true;
			this.deviceLost = false;
			this.say(`Ready: ${FORMATS[s.loadedFormat ?? s.format].short} edition.`);
		}
		if (next === 'error' && (prev === 'ready' || prev === 'busy')) {
			this.deviceLost = true;
			this.say('Erratum: the GPU was reset. Your text and footnotes are safe.');
		}
		if (next === 'error' && prev === 'loading') this.say(`Erratum: ${s.error}`);
		if (next === 'idle' && prev === 'loading') this.say('Download cancelled.');
	}

	onProgress(p: Progress | null): void {
		if (!p) {
			this.samples = [];
			this.rate = 0;
			this.eta = null;
			return;
		}
		if (p.phase !== this.lastPhase) {
			this.lastPhase = p.phase;
			this.samples = [];
			this.lastPct = -1;
			if (p.phase === 'gpu') this.say('Loading onto your GPU.');
		}
		const pct = Math.floor((10 * p.loaded) / Math.max(1, p.total)) * 10;
		if (p.phase === 'download' && pct !== this.lastPct) {
			this.lastPct = pct;
			if (pct > 0 && pct < 100) this.say(`Downloaded ${pct} percent.`);
		}
		if (p.phase !== 'download') return;
		const t = performance.now();
		this.samples.push({ t, b: p.loaded });
		while (this.samples.length > 2 && t - this.samples[0].t > 4000) this.samples.shift();
		const a = this.samples[0];
		const dt = (t - a.t) / 1000;
		if (dt > 0.25 && p.loaded > a.b) {
			this.rate = (p.loaded - a.b) / dt;
			this.eta = (p.total - p.loaded) / this.rate;
		}
	}

	onLive(live: LiveState | null): void {
		if (!live) return;
		if (live.startedAt !== this.liveKey) {
			this.liveKey = live.startedAt;
			this.liveSec = 0;
			this.liveMax = 0.05;
			this.liveChunks = [];
		}
		if (live.seconds > this.liveSec + 1e-6) {
			this.liveChunks = [...this.liveChunks, { dur: live.seconds - this.liveSec, level: live.level }];
			this.liveSec = live.seconds;
			this.liveMax = Math.max(this.liveMax, live.level);
		}
	}

	async forget(): Promise<void> {
		await this.studio.forgetDownloads();
		this.everReady = false;
		this.deviceLost = false;
		this.say('The model files were removed from this browser.');
	}

	// ---------------------------------------------------------------- clock

	private tick = () => {
		const s = this.studio;
		this.frame = { now: performance.now(), pos: s.playbackPosition(), level: s.player.level() };
		if (s.live || s.playing) this.raf = requestAnimationFrame(this.tick);
		else {
			this.raf = 0;
			this.frame = { ...this.frame, level: 0 };
		}
	};
	ensureTicker(): void {
		if (!this.raf) this.raf = requestAnimationFrame(this.tick);
	}
	destroy(): void {
		if (typeof cancelAnimationFrame !== 'undefined') cancelAnimationFrame(this.raf);
		clearTimeout(this.noteTimer);
		clearTimeout(this.announceTimer);
	}
}

const KEY = Symbol('broadsheet-desk');
export const setDesk = (d: Desk) => setContext(KEY, d);
export const useDesk = () => getContext<Desk>(KEY);
