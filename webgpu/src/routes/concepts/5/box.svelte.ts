/**
 * Caramel Box UI state: everything the instrument adds on top of the shared Studio core.
 * Modes (SOLO / DUET), the LCD message line, the tape (takes + interrupted slots), the duet
 * step sequencer and its mapping onto a ConversationTake, the paper roll (pasted scripts),
 * download speed/ETA, and the aria-live announcements.
 */
import type { ConversationTake, Format, LineTake, RenderedLine, Studio, Take } from '../../../lib/app/studio.svelte';
import { FORMATS } from '../../../lib/app/studio.svelte';
import { CUSTOM_TONE_IDEAS, toneLabel, type Tone } from '../../../lib/app/tones';
import { formatScript, parseScript, type ScriptLine, type Voice } from '../../../lib/app/script';
import type { LibraryConversation, Phrase } from '../../../lib/app/library';
import { randomSeed } from '../../../lib/app/seed';
import { other, replaceTone, speedX, toneName, VOICE_NAME } from './ui';

export type Mode = 'solo' | 'duet';
export type Level = 'info' | 'ok' | 'warn' | 'err';

export interface Step {
	uid: number;
	line: ScriptLine;
	/** Pinned seed (LOCK on a selected step), kept across re-renders. */
	pin: number | null;
}

/** A take that was being made when the GPU went away. */
export interface Ghost {
	id: string;
	text: string;
	voice: Voice;
	tone: Tone;
	steps: 7 | 16;
	seed: number;
	createdAt: number;
}

export type StepState = 'empty' | 'queued' | 'rendering' | 'done' | 'dirty' | 'failed';

type Op = { kind: 'speak'; preview?: string } | { kind: 'render'; uids: number[] } | { kind: 'regen'; uid: number };

const MAX_TAPE = 64;
const sameTone = (a: Tone, b: Tone) => a.id === b.id && (a.id !== 'custom' || (b.id === 'custom' && a.text === b.text));
const sameLine = (a: ScriptLine, b: ScriptLine) => a.speaker === b.speaker && a.text === b.text && sameTone(a.tone, b.tone);

export class Box {
	readonly studio: Studio;

	/** init() finished (avoids a flash of the first-run state while checking). */
	booted = $state(false);
	mode = $state<Mode>('solo');
	text = $state("Wait, hold on... you actually got the apartment? <p:500> I, um... I can't believe it.");
	/** The custom pad's masking-tape text. */
	custom = $state(CUSTOM_TONE_IDEAS[0]);
	private idea = 0;

	/** Transient LCD message (bottom line) and the hover description. */
	flash = $state<{ text: string; level: Level } | null>(null);
	hint = $state('');
	/** Polite live-region text. */
	announce = $state('');
	private flashTimer: ReturnType<typeof setTimeout> | undefined;

	cartsOpen = $state(false);
	cartsTab = $state<'phrases' | 'duets' | 'voice'>('phrases');
	lang = $state('en');
	category = $state('');

	/** Tape */
	selectedTakeId = $state<number | null>(null);
	ghosts = $state<Ghost[]>([]);
	/** Seconds into the current playback (updated every frame while playing). */
	pos = $state(0);

	/** Duet sequencer */
	steps = $state<Step[]>([]);
	sel = $state<number | null>(null);
	title = $state('');
	/** The duet mix on the tape (joined from the steps' own audio). */
	takeId = $state<number | null>(null);
	/** Each step's own rendered audio, independent of order (so reordering never re-renders). */
	lineOf = $state.raw<Record<number, RenderedLine>>({});
	/** A mix opened from the tape is kept there when the sequencer re-joins. */
	private keepId: number | null = null;
	/** A single step playing on its own. */
	private stepPlay: { takeId: number; uid: number } | null = null;
	failedUid = $state<number | null>(null);
	private uid = 1;

	/** Paper roll (paste a script) */
	paperOpen = $state(false);
	paperText = $state('');
	mapping = $state<Record<string, Voice>>({});
	acceptedCustom = $state<string[]>([]);
	private paperStart = '';
	/** "Looks like a script" offer after a paste in SOLO mode. */
	offer = $state<{ text: string; before: string } | null>(null);

	/** What we started (for per-step LEDs); the promise lets a pad hit wait for a stop. */
	op = $state<Op | null>(null);
	private pending: Promise<unknown> | null = null;
	/** Counts Stop presses (to tell a stopped render from a finished one). */
	private stopAt = 0;
	/** Last live line index seen (to mark the failed step after a GPU loss). */
	private lastLiveIndex = 0;

	/** Download rate */
	rate = $state<{ bps: number; eta: number } | null>(null);
	private samples: [number, number][] = [];
	/** Status we came from, to tell a download error from a lost device. */
	lostDevice = $state(false);
	sweep = $state(0);

	/** Set by the page: focus the LCD text field. */
	focusLcd: () => void = () => {};

	constructor(studio: Studio) {
		this.studio = studio;
	}

	/* ---------------- lifecycle ---------------- */

	get inserted(): Format | null {
		const s = this.studio;
		if (s.loadedFormat) return s.loadedFormat;
		if (s.status === 'loading' || (s.status === 'error' && !this.lostDevice && s.error)) return s.format;
		return null;
	}

	/** First visit: nothing loaded, no full cache; the cartridges sit beside the device. */
	get firstRun(): boolean {
		const s = this.studio;
		if (!this.booted || !s.hasWebGPU || s.loadedFormat) return false;
		if (s.status === 'loading') return this.freshDownload;
		if (s.status === 'error') return !this.lostDevice;
		return true;
	}

	/** The current load includes a download (not just reading the browser cache). */
	freshDownload = $state(false);

	get powered(): boolean {
		const s = this.studio;
		return s.hasWebGPU && (s.status !== 'idle' || !!s.loadedFormat);
	}

	async load(format: Format) {
		const s = this.studio;
		if (!s.hasWebGPU || s.status === 'loading' || s.busy) return;
		this.freshDownload = s.downloadBytes(format) > 0;
		this.lostDevice = false;
		this.flash = null;
		this.samples = [];
		this.rate = null;
		this.say(
			this.freshDownload
				? `Downloading the ${FORMATS[format].short} voice, ${(s.downloadBytes(format) / 1e9).toFixed(2)} GB. It stays in this browser.`
				: `Loading the ${FORMATS[format].short} voice from this browser.`,
			'info',
			false
		);
		await s.load(format);
		if (s.ready) {
			this.sweep++;
			this.say(`Voice ready: ${FORMATS[format].short}. Type, then hit a pad.`, 'ok');
		} else if (s.status === 'idle') {
			this.say('Download cancelled. Finished files stay in this browser.', 'warn');
		} else if (s.status === 'error') {
			this.say(`Download failed: ${s.error}`, 'err');
		}
	}

	cancel() {
		this.studio.cancelLoad();
	}

	/** Called from an effect whenever studio.progress changes. */
	track() {
		const p = this.studio.progress;
		if (!p || p.phase !== 'download') {
			this.samples = [];
			if (!p) this.rate = null;
			return;
		}
		const now = performance.now();
		this.samples.push([now, p.loaded]);
		while (this.samples.length > 2 && now - this.samples[0][0] > 4000) this.samples.shift();
		const [t0, b0] = this.samples[0];
		if (now - t0 > 250 && p.loaded > b0) {
			const bps = ((p.loaded - b0) * 1000) / (now - t0);
			this.rate = { bps, eta: (p.total - p.loaded) / bps };
		}
	}

	/** Watch for the device being lost while we had a model. */
	noteStatus(prev: string, next: string) {
		if (next === 'error' && (prev === 'ready' || prev === 'busy')) {
			this.lostDevice = true;
			this.say('The GPU reset. Your text and takes are safe. Press Reload.', 'err');
		}
	}

	/* ---------------- LCD message line ---------------- */

	say(text: string, level: Level = 'info', show = true) {
		this.announce = text;
		if (!show) return;
		this.flash = { text: text.toUpperCase(), level };
		clearTimeout(this.flashTimer);
		this.flashTimer = setTimeout(() => (this.flash = null), level === 'err' ? 7000 : 3600);
	}

	/** Can we make sound right now? Explains why not on the LCD. */
	gate(): boolean {
		const s = this.studio;
		if (s.ready || s.busy) return true;
		if (!s.hasWebGPU) this.say('No GPU in this browser: speaking is off. Try desktop Chrome or Edge.', 'err');
		else if (s.status === 'loading') this.say('Still loading the voice…', 'warn');
		else if (s.status === 'error') this.say(this.lostDevice ? 'GPU lost: press Reload first.' : 'Download failed: press Retry.', 'err');
		else this.say('Insert a cartridge first: pick Fast or Reference.', 'warn');
		return false;
	}

	/** Stop whatever is generating (or playing) and wait for it to wind down. */
	async halt() {
		const s = this.studio;
		if (s.busy) s.stop();
		else s.stopPlayback();
		if (this.pending) await this.pending;
	}

	private run<T>(op: Op, fn: () => Promise<T>): Promise<T> {
		this.op = op;
		const p = fn();
		this.pending = p;
		const done = () => {
			if (this.pending === p) {
				this.pending = null;
				this.op = null;
			}
		};
		p.then(done, done);
		return p;
	}

	noteLive() {
		const l = this.studio.live;
		if (l) this.lastLiveIndex = l.lineIndex;
	}

	/* ---------------- SOLO ---------------- */

	get customTone(): Tone {
		return { id: 'custom', text: this.custom.trim() || CUSTOM_TONE_IDEAS[0] };
	}

	nextIdea() {
		this.idea = (this.idea + 1) % CUSTOM_TONE_IDEAS.length;
		this.custom = CUSTOM_TONE_IDEAS[this.idea];
		if (this.studio.tone.id === 'custom') this.studio.tone = this.customTone;
	}

	async speak(o: { seed?: number; tone?: Tone } = {}) {
		const s = this.studio;
		if (!this.gate()) return;
		const text = this.text;
		if (!text.trim()) {
			this.say('Type a line on the screen first.', 'warn');
			this.focusLcd();
			return;
		}
		await this.halt();
		if (!s.ready) return;
		const tone = o.tone ?? s.tone;
		const meta = { text, voice: s.voice, tone, steps: s.steps };
		const take = await this.run({ kind: 'speak' }, () => s.speak(text, { tone, seed: o.seed }));
		this.afterTake(take, meta);
	}

	private afterTake(take: LineTake | null, meta: Omit<Ghost, 'id' | 'seed' | 'createdAt'>) {
		const s = this.studio;
		if (take) {
			this.selectedTakeId = take.id;
			this.trimTape();
			const x = speedX(take.stats.msPerPatch);
			this.say(
				`Take ${take.id}: ${take.duration.toFixed(1)} s, first sound ${(take.stats.firstAudioMs / 1000).toFixed(2)} s, ${x.toFixed(1)}× real time.${x < 1 ? ` Slower than real time on this GPU.${take.steps === 16 ? ' 7 steps plays live.' : ''}` : ''}`,
				x < 1 ? 'warn' : 'ok',
				false
			);
		} else if (s.status === 'error') {
			this.ghosts = [{ id: `g${Date.now()}`, ...meta, seed: s.seed, createdAt: Date.now() }, ...this.ghosts];
		} else if (s.error) {
			this.say(s.error, 'err');
		}
	}

	/** Pad hit: pick the tone, and speak unless `selectOnly`. */
	async hitPad(tone: Tone, selectOnly = false) {
		const s = this.studio;
		if (this.paperOpen) return this.resolveTone(tone);
		if (this.mode === 'duet') {
			const st = this.selected;
			s.tone = tone;
			if (!st) return this.say(`${toneName(tone)} selected for new steps.`, 'info');
			st.line.tone = tone.id === 'custom' ? { ...tone } : { id: tone.id };
			this.say(`Step ${this.stepNo(st)}: ${toneName(tone)}.`, 'info');
			if (!selectOnly && this.hasAudio(st) && s.ready) await this.regen(st, st.pin ?? undefined);
			return;
		}
		s.tone = tone;
		if (selectOnly) return this.say(`${toneName(tone)} selected. Press Speak.`, 'info');
		await this.speak({ tone });
	}

	/** DICE: a new take with a fresh seed, right away (the lock moves with it). */
	async dice() {
		const s = this.studio;
		if (s.status === 'loading') return this.cancel();
		if (this.paperOpen) return this.swapVoices();
		if (!this.gate()) return;
		if (this.mode === 'duet') {
			const st = this.selected;
			if (st) {
				if (!this.hasAudio(st)) return this.say('This step has no audio yet: Speak renders it.', 'warn');
				return this.regen(st, randomSeed(), true);
			}
			s.newSeed();
			return this.renderAll();
		}
		await this.speak({ seed: s.newSeed() });
	}

	toggleLock() {
		const s = this.studio;
		const st = this.mode === 'duet' ? this.selected : undefined;
		if (st) {
			if (st.pin !== null) {
				st.pin = null;
				this.say(`Step ${this.stepNo(st)} seed unpinned.`, 'info');
			} else {
				st.pin = this.lineOf[st.uid]?.seed ?? s.seed;
				this.say(`Step ${this.stepNo(st)} seed pinned: ${st.pin}.`, 'ok');
			}
			return;
		}
		s.seedLocked = !s.seedLocked;
		this.say(s.seedLocked ? `Seed locked: ${s.seed}. Speak repeats it.` : 'Seed unlocked: every take is new.', s.seedLocked ? 'ok' : 'info');
	}

	/** The odometer was rolled or typed. */
	setSeed(v: number) {
		const seed = Math.max(0, Math.min(99_999_999, Math.round(v) || 0));
		const st = this.mode === 'duet' ? this.selected : undefined;
		if (st) {
			st.pin = seed;
			return;
		}
		this.studio.lockSeed(seed);
	}

	get seedShown(): number {
		const st = this.mode === 'duet' ? this.selected : undefined;
		if (st) {
			if (st.pin !== null) return st.pin;
			const rl = this.lineOf[st.uid];
			if (rl) return rl.seed;
		}
		return this.studio.seed;
	}

	get lockOn(): boolean {
		const st = this.mode === 'duet' ? this.selected : undefined;
		return st ? st.pin !== null : this.studio.seedLocked;
	}

	/* ---------------- TAPE ---------------- */

	trimTape() {
		const s = this.studio;
		const extra = s.takes.filter((t) => t.id !== this.takeId).slice(MAX_TAPE);
		for (const t of extra) s.removeTake(t);
	}

	recall(t: LineTake) {
		const s = this.studio;
		this.mode = 'solo';
		this.text = t.text;
		s.voice = t.voice;
		s.tone = t.tone;
		if (t.tone.id === 'custom') this.custom = t.tone.text;
		s.steps = t.steps;
		s.lockSeed(t.seed);
		this.selectedTakeId = t.id;
		this.say(`Recalled take ${t.id}: seed ${t.seed} locked.`, 'ok');
	}

	recallGhost(g: Ghost) {
		const s = this.studio;
		this.mode = 'solo';
		this.text = g.text;
		s.voice = g.voice;
		s.tone = g.tone;
		s.steps = g.steps;
		s.lockSeed(g.seed);
		this.say(`Recalled the interrupted take: seed ${g.seed} locked.`, 'ok');
	}

	lockTake(t: LineTake) {
		this.studio.lockSeed(t.seed);
		this.say(`Seed ${t.seed} locked: Speak repeats take ${t.id}.`, 'ok');
	}

	async retake(t: LineTake) {
		if (!this.gate()) return;
		await this.halt();
		const take = await this.run({ kind: 'speak' }, () => this.studio.retake(t));
		this.afterTake(take, { text: t.text, voice: t.voice, tone: t.tone, steps: t.steps });
	}

	async togglePlay(t: Take, line?: number) {
		const s = this.studio;
		if (s.playing?.takeId === t.id && s.playing.lineIndex === line) return s.stopPlayback();
		if (s.busy) await this.halt();
		this.selectedTakeId = t.id;
		await s.play(t, line);
	}

	async save(t: Take, f: 'wav' | 'mp3', line?: number) {
		this.say(`Saving ${f.toUpperCase()}…`, 'info');
		try {
			await this.studio.download(t, f, line);
			this.say(`Saved ${this.studio.fileName(t, f, line)}`, 'ok');
		} catch (e) {
			this.say(`Could not save: ${(e as Error).message}`, 'err');
		}
	}

	info(t: LineTake) {
		const x = speedX(t.stats.msPerPatch);
		this.say(
			`Take ${t.id} · seed ${t.seed} · ${t.steps} steps · ${t.duration.toFixed(1)} s · 1st ${(t.stats.firstAudioMs / 1000).toFixed(2)} s · RT×${x.toFixed(1)}`,
			x < 1 ? 'warn' : 'info'
		);
	}

	remove(t: Take) {
		this.studio.removeTake(t);
		if (this.selectedTakeId === t.id) this.selectedTakeId = null;
		if (this.takeId === t.id) this.takeId = null;
		this.say(`Take ${t.id} removed.`, 'info');
	}

	/* ---------------- LIBRARY ---------------- */

	usePhrase(p: Phrase) {
		const s = this.studio;
		this.mode = 'solo';
		this.text = p.text;
		s.voice = p.voice;
		s.tone = { id: p.tone };
		this.cartsOpen = false;
		this.say(`Loaded: ${VOICE_NAME[p.voice]} · ${toneName({ id: p.tone })}. Hit a pad or Speak.`, 'ok');
		queueMicrotask(() => this.focusLcd());
	}

	async preview(p: Phrase) {
		const s = this.studio;
		if (this.op?.kind === 'speak' && this.op.preview === p.id) return this.halt();
		if (!this.gate()) return;
		await this.halt();
		const tone: Tone = { id: p.tone };
		const take = await this.run({ kind: 'speak', preview: p.id }, () => s.speak(p.text, { voice: p.voice, tone }));
		this.afterTake(take, { text: p.text, voice: p.voice, tone, steps: s.steps });
	}

	loadConversation(c: LibraryConversation) {
		this.steps = c.lines.map((l) => this.newStep({ speaker: l.speaker, tone: { ...l.tone }, text: l.text }));
		this.title = c.title;
		this.takeId = null;
		this.lineOf = {};
		this.failedUid = null;
		this.sel = null;
		this.mode = 'duet';
		this.paperOpen = false;
		this.cartsOpen = false;
		this.say(`Duet loaded: “${c.title}”, ${c.lines.length} steps. Press Speak to render.`, 'ok');
	}

	/* ---------------- DUET ---------------- */

	private newStep(line: ScriptLine, pin: number | null = null): Step {
		return { uid: this.uid++, line, pin };
	}

	get selected(): Step | undefined {
		return this.steps.find((x) => x.uid === this.sel);
	}

	stepNo(st: Step) {
		return this.steps.indexOf(st) + 1;
	}

	/** The current duet mix, if it is still on the tape. */
	get take(): ConversationTake | null {
		const t = this.studio.takes.find((x) => x.id === this.takeId);
		return t && t.kind === 'conversation' ? t : null;
	}

	get active(): Step[] {
		return this.steps.filter((x) => x.line.text.trim());
	}

	hasAudio(st: Step): boolean {
		return !!this.lineOf[st.uid];
	}

	isDirty(st: Step): boolean {
		const rl = this.lineOf[st.uid];
		return !!rl && !sameLine(rl.line, st.line);
	}

	/** Every step has fresh audio (the mix can be joined instantly). */
	get complete(): boolean {
		const a = this.active;
		return a.length > 0 && a.every((x) => this.hasAudio(x) && !this.isDirty(x));
	}

	/** The mix on the tape matches the steps, in order. */
	get inSync(): boolean {
		const t = this.take;
		const a = this.active;
		return !!t && this.complete && t.lines.length === a.length && a.every((x, i) => this.lineOf[x.uid].audio === t.lines[i].audio);
	}

	get dirty(): Step[] {
		return this.active.filter((x) => this.isDirty(x));
	}

	stepState(st: Step): StepState {
		const s = this.studio;
		const op = this.op;
		if (!st.line.text.trim()) return 'empty';
		if (op && s.busy) {
			if (op.kind === 'render') {
				const i = op.uids.indexOf(st.uid);
				if (i >= 0) {
					if (this.lineOf[st.uid] && !this.isDirty(st)) return 'done';
					const li = s.live?.kind === 'conversation' ? s.live.lineIndex : 0;
					return i === li ? 'rendering' : 'queued';
				}
			} else if (op.kind === 'regen' && op.uid === st.uid) return 'rendering';
		}
		if (this.failedUid === st.uid) return 'failed';
		if (!this.hasAudio(st)) return 'queued';
		return this.isDirty(st) ? 'dirty' : 'done';
	}

	stepDuration(st: Step): number | null {
		return this.lineOf[st.uid]?.duration ?? null;
	}

	/** Length of the duet as it stands (rendered steps plus gaps). */
	get duetSeconds(): number {
		const a = this.active.filter((x) => this.hasAudio(x));
		return a.reduce((t, x) => t + this.lineOf[x.uid].duration, 0) + (Math.max(0, a.length - 1) * this.studio.gapMs) / 1000;
	}

	/** Which step the playhead is on (rendering, a single step, the mix, or a streamed tail). */
	get playingUid(): number | null {
		const s = this.studio;
		if (s.busy && s.live?.kind === 'conversation' && this.op) {
			if (this.op.kind === 'render') return this.op.uids[s.live.lineIndex] ?? null;
			if (this.op.kind === 'regen') return this.op.uid;
		}
		const p = s.playing;
		if (!p) return null;
		if (this.stepPlay && p.takeId === this.stepPlay.takeId) return this.stepPlay.uid;
		const t = s.takes.find((x) => x.id === p.takeId);
		if (!t || t.kind !== 'conversation') return null;
		let idx = p.lineIndex ?? 0;
		if (p.lineIndex === undefined) t.lines.forEach((l, i) => this.pos >= l.start && (idx = i));
		const audio = t.lines[idx]?.audio;
		return this.steps.find((x) => this.lineOf[x.uid]?.audio === audio)?.uid ?? null;
	}

	get names(): Partial<Record<Voice, string>> {
		const n: Partial<Record<Voice, string>> = {};
		for (const st of this.steps) if (st.line.name && !n[st.line.speaker]) n[st.line.speaker] = st.line.name;
		return n;
	}

	select(uid: number | null) {
		this.sel = this.sel === uid ? null : uid;
		const st = this.selected;
		if (st) {
			const s = this.studio;
			s.tone = st.line.tone.id === 'custom' ? { ...st.line.tone } : { id: st.line.tone.id };
			if (st.line.tone.id === 'custom') this.custom = st.line.tone.text;
		}
	}

	addStep(voice: Voice) {
		const s = this.studio;
		const st = this.newStep({ speaker: voice, tone: s.tone.id === 'custom' ? { ...s.tone } : { id: s.tone.id }, text: '', name: this.names[voice] });
		this.steps.push(st);
		this.sel = st.uid;
		this.say(`Step ${this.steps.length} added for ${VOICE_NAME[voice]}: type its line on the screen.`, 'info');
		queueMicrotask(() => this.focusLcd());
	}

	removeStep(st: Step) {
		const i = this.steps.indexOf(st);
		if (i < 0) return;
		this.steps.splice(i, 1);
		if (this.sel === st.uid) this.sel = this.steps[Math.min(i, this.steps.length - 1)]?.uid ?? null;
		this.say(`Step ${i + 1} deleted.`, 'info');
	}

	moveStep(st: Step, dir: -1 | 1) {
		const i = this.steps.indexOf(st);
		const j = i + dir;
		if (i < 0 || j < 0 || j >= this.steps.length) return;
		const arr = this.steps;
		[arr[i], arr[j]] = [arr[j], arr[i]];
		this.say(`Step moved to position ${j + 1}.`, 'info');
	}

	/** Drag-and-drop: move a step to `index`, optionally onto the other row. */
	placeStep(uid: number, index: number, voice?: Voice) {
		const i = this.steps.findIndex((x) => x.uid === uid);
		if (i < 0) return;
		const [st] = this.steps.splice(i, 1);
		this.steps.splice(Math.min(index, this.steps.length), 0, st);
		if (voice && voice !== st.line.speaker) this.flipStep(st, false);
		this.sel = uid;
	}

	flipStep(st: Step, announce = true) {
		const to = other(st.line.speaker);
		const n = this.names[to];
		st.line.speaker = to;
		st.line.name = n;
		if (announce) this.say(`Step ${this.stepNo(st)} moved to ${VOICE_NAME[to]}.`, 'info');
	}

	/** A duet mix from the tape back into the sequencer (its audio comes along). */
	openTake(t: ConversationTake) {
		this.steps = t.lines.map((l) => this.newStep({ ...l.line, tone: { ...l.line.tone } }));
		const lineOf: Record<number, RenderedLine> = {};
		this.steps.forEach((x, i) => (lineOf[x.uid] = t.lines[i]));
		this.lineOf = lineOf;
		this.takeId = t.id;
		this.keepId = t.id;
		this.title = t.title;
		this.sel = null;
		this.failedUid = null;
		this.mode = 'duet';
		this.say(`“${t.title}” is back in the sequencer.`, 'ok');
	}

	newDuet() {
		this.steps = [];
		this.title = '';
		this.takeId = null;
		this.lineOf = {};
		this.sel = null;
		this.failedUid = null;
	}

	/**
	 * The mix for the tape: the steps' own audio joined in order (no generation). Replaces the
	 * previous mix of this sequence unless that one was opened from the tape.
	 */
	private join(): ConversationTake | null {
		const s = this.studio;
		if (!this.complete) return null;
		if (this.inSync) return this.take;
		const cur = this.take;
		if (cur && cur.id !== this.keepId) s.removeTake(cur);
		const t = s.joinLines(
			this.active.map((x) => this.lineOf[x.uid]),
			{ title: this.title || undefined, add: true }
		);
		this.takeId = t.id;
		this.keepId = null;
		this.trimTape();
		return t;
	}

	/** SPEAK in DUET: render what is missing or changed, otherwise play the whole duet. */
	async duetSpeak() {
		if (!this.gate()) return;
		const act = this.active;
		if (!act.length) return this.say('Add a step, paste a script, or pick a duet in CARTS.', 'warn');
		if (!this.complete) return this.renderNeeded();
		const t = this.join();
		if (t) await this.togglePlay(t);
	}

	get duetAction(): 'render' | 'update' | 'play' {
		if (this.complete) return 'play';
		return this.active.some((x) => this.hasAudio(x)) ? 'update' : 'render';
	}

	/** DICE with no step selected: every step again, with new seeds. */
	async renderAll() {
		this.lineOf = {};
		await this.renderNeeded();
	}

	/**
	 * Render the steps that have no audio (in one pass, streaming like the finished duet), then
	 * re-make changed ones, then join the mix. Stopping keeps what finished; Speak resumes.
	 */
	async renderNeeded() {
		const s = this.studio;
		if (!this.gate()) return;
		await this.halt();
		if (!s.ready) return;
		this.failedUid = null;
		const missing = this.active.filter((x) => !this.hasAudio(x));
		if (missing.length) {
			const uids = missing.map((x) => x.uid);
			const lines = missing.map((x) => $state.snapshot(x.line) as ScriptLine);
			this.say(`Rendering ${missing.length} step${missing.length > 1 ? 's' : ''}…`, 'info', false);
			const asked = this.stopAt;
			const batch = await this.run({ kind: 'render', uids }, () =>
				s.renderConversation(lines, {
					title: this.title || undefined,
					// Pinned steps keep their seed.
					seeds: missing.map((x) => x.pin),
					onLine: (rl, i) => (this.lineOf = { ...this.lineOf, [uids[i]]: rl })
				})
			);
			// After Stop, the core still reports the cut-off stream as playing: clear it.
			if (this.stopAt !== asked && s.playing?.takeId === batch?.id) s.stopPlayback();
			if (batch) this.settleBatch(batch);
			const done = uids.filter((u) => this.lineOf[u]).length;
			if (done < uids.length) {
				if (s.status === 'error') {
					this.failedUid = uids[this.lastLiveIndex] ?? null;
					this.say(`The GPU reset mid-render (${done} of ${uids.length} kept). Reload, then Speak to finish.`, 'err');
				} else this.say(`Stopped: ${done} of ${uids.length} steps rendered. Speak finishes the rest.`, 'warn');
				return;
			}
		}
		for (const st of this.dirty) {
			if (!(await this.regen(st, st.pin ?? undefined, false, true))) return;
		}
		const t = this.join();
		if (t) this.say(`Duet ready: ${t.lines.length} steps, ${t.duration.toFixed(1)} s. Speak plays it.`, 'ok');
	}

	/**
	 * A render pass makes its own conversation take, and its streamed tail may still be sounding.
	 * If it covers the whole duet in order it simply becomes the mix; otherwise it leaves the tape
	 * once it is quiet (the steps keep their audio).
	 */
	private settleBatch(batch: ConversationTake) {
		const s = this.studio;
		const act = this.active;
		const whole = batch.lines.length === act.length && act.every((x, i) => this.lineOf[x.uid]?.audio === batch.lines[i].audio);
		if (whole) {
			const cur = this.take;
			if (cur && cur.id !== batch.id && cur.id !== this.keepId) s.removeTake(cur);
			this.takeId = batch.id;
			this.keepId = null;
			return;
		}
		const later = () => (s.playing?.takeId === batch.id ? setTimeout(later, 250) : s.removeTake(batch));
		later();
	}

	/** Re-make one step as a new take (seed: given, else random), on its own. */
	async regen(st: Step, seed?: number, movePin = false, quiet = false): Promise<RenderedLine | null> {
		const s = this.studio;
		const rl = this.lineOf[st.uid];
		if (!rl) {
			this.say('This step has no audio yet: Speak renders it.', 'warn');
			return null;
		}
		await this.halt();
		if (!s.ready) return null;
		const line = $state.snapshot(st.line) as ScriptLine;
		this.failedUid = null;
		const solo = s.joinLines([rl]);
		this.stepPlay = { takeId: solo.id, uid: st.uid };
		const r = await this.run({ kind: 'regen', uid: st.uid }, () =>
			s.regenerateLine(solo, 0, { seed, text: line.text, tone: line.tone, speaker: line.speaker, steps: s.steps })
		);
		const fresh = r?.lines[0] ?? null;
		if (fresh) {
			this.lineOf = { ...this.lineOf, [st.uid]: fresh };
			if (movePin && st.pin !== null) st.pin = fresh.seed;
			if (!quiet) this.say(`Step ${this.stepNo(st)}: new take, seed ${fresh.seed}, ${fresh.duration.toFixed(1)} s.`, 'ok');
			if (this.complete) this.join();
		} else if (s.status === 'error') this.failedUid = st.uid;
		return fresh;
	}

	async playStep(st: Step) {
		const s = this.studio;
		const rl = this.lineOf[st.uid];
		if (!rl) return this.say('This step has no audio yet: press Speak to render it.', 'warn');
		if (s.playing && this.stepPlay?.uid === st.uid && s.playing.takeId === this.stepPlay.takeId) return s.stopPlayback();
		if (s.busy) await this.halt();
		const t = s.joinLines([rl]);
		this.stepPlay = { takeId: t.id, uid: st.uid };
		await s.play(t);
	}

	async bounce(f: 'wav' | 'mp3') {
		if (this.mode === 'duet') {
			if (!this.active.length) return this.say('Nothing to bounce yet: add steps first.', 'warn');
			if (!this.complete) return this.say('Some steps are not rendered (or changed): Speak first, then bounce.', 'warn');
			const t = this.join();
			return t && this.save(t, f);
		}
		const t = this.studio.takes.find((x) => x.id === this.selectedTakeId) ?? this.studio.takes[0];
		if (!t) return this.say('No takes on the tape yet.', 'warn');
		return this.save(t, f);
	}

	/* ---------------- PAPER ROLL ---------------- */

	openPaper(text?: string) {
		this.mode = 'duet';
		const names = this.names;
		const lines = this.steps.map((x) => $state.snapshot(x.line) as ScriptLine).filter((l) => l.text.trim());
		this.paperText = text ?? formatScript(lines, { female: names.female ?? 'She', male: names.male ?? 'He' });
		const mapping: Record<string, Voice> = {};
		for (const l of lines) if (l.name && !mapping[l.name]) mapping[l.name] = l.speaker;
		this.mapping = text ? {} : mapping;
		this.acceptedCustom = [];
		this.paperStart = text ? '' : this.paperText;
		this.paperOpen = true;
		this.sel = null;
		this.say('Script roll out: paste or type. The screen shows how it reads.', 'info', false);
	}

	/** Live parse of the roll (shared core rules). */
	parsed = $derived(parseScript(this.paperText, this.mapping));

	/** Custom tones in the script that the user hasn't confirmed yet. */
	unknownTones = $derived.by(() => {
		const seen = new Set<string>();
		for (const l of this.parsed.lines) if (l.tone.id === 'custom') seen.add(l.tone.text);
		return [...seen].filter((t) => !this.acceptedCustom.includes(t.toLowerCase()));
	});

	swapVoices() {
		const m: Record<string, Voice> = {};
		for (const sp of this.parsed.speakers) m[sp.name] = other(sp.voice);
		this.mapping = m;
		this.say('Voices swapped.', 'info');
	}

	flipSpeaker(name: string) {
		const sp = this.parsed.speakers.find((x) => x.name === name);
		if (!sp) return;
		const m: Record<string, Voice> = {};
		for (const x of this.parsed.speakers) m[x.name] = x.voice;
		m[name] = other(sp.voice);
		this.mapping = m;
	}

	/** A pad hit while the roll is out answers the first unknown tone. */
	resolveTone(tone: Tone) {
		const u = this.unknownTones[0];
		if (!u) {
			this.studio.tone = tone;
			return;
		}
		if (tone.id === 'custom') {
			this.acceptedCustom = [...this.acceptedCustom, u.toLowerCase()];
			this.say(`“${u}” kept as a custom tone (experimental).`, 'info');
		} else {
			this.paperText = replaceTone(this.paperText, u, tone.id);
			this.say(`“${u}” → ${toneLabel(tone)}.`, 'ok');
		}
	}

	/** LOAD: parsed lines into the sequencer (unchanged lines keep their renders), roll back. */
	loadPaper() {
		if (this.paperText !== this.paperStart || Object.keys(this.mapping).length) {
			const lines = this.parsed.lines;
			const old = this.steps;
			this.steps = lines.map((l, i) => {
				const prev = old[i];
				if (prev && (old.length === lines.length || sameLine(prev.line, l))) return { uid: prev.uid, line: l, pin: prev.pin };
				return this.newStep(l);
			});
			if (!this.title) this.title = 'Pasted script';
			this.failedUid = null;
			this.say(`Loaded ${lines.length} steps into the sequencer.`, 'ok');
		}
		this.paperOpen = false;
		this.sel = null;
	}

	/** Paste in SOLO: offer to switch to DUET when it looks like a script. */
	offerScript(text: string, before: string) {
		this.offer = { text, before };
		this.say('Looks like a script: duet? Speak = yes.', 'info', false);
	}

	acceptOffer() {
		const o = this.offer;
		if (!o) return;
		this.offer = null;
		this.text = o.before;
		this.openPaper(o.text);
	}

	/* ---------------- SPEAK key ---------------- */

	get speakLabel(): string {
		const s = this.studio;
		if (!s.hasWebGPU) return 'SPEAK';
		if (s.status === 'error') return this.lostDevice ? 'RELOAD' : 'RETRY';
		if (s.busy || s.playing) return 'STOP';
		if (this.paperOpen) return 'LOAD';
		if (this.offer) return 'YES';
		if (this.mode === 'duet' && s.ready) return { render: 'RENDER', update: 'UPDATE', play: 'PLAY' }[this.duetAction];
		return 'SPEAK';
	}

	/** Stop generating and playback (Speak as Stop, Esc). */
	stopAll() {
		this.stopAt++;
		this.studio.stop();
		this.say('Stopped.', 'info', false);
	}

	async speakKey() {
		const s = this.studio;
		if (s.status === 'error') return this.load(s.format);
		if (s.busy || s.playing) return this.stopAll();
		if (this.paperOpen) return this.loadPaper();
		if (this.offer) return this.acceptOffer();
		if (this.mode === 'duet') return this.duetSpeak();
		return this.speak();
	}

}
