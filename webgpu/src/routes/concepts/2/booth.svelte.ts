/**
 * Booth's own model on top of the shared Studio core: sessions (tabs) of clips on two lanes,
 * per-clip take history (comping), and the render jobs that feed them. All audio is made by
 * the core (speak, renderConversation, regenerateLine); this file only keeps track of which
 * take belongs to which clip and which one sits on the timeline.
 */
import type {
	ConversationTake,
	LineTake,
	LiveState,
	RenderedLine,
	Studio,
	Take
} from '../../../lib/app/studio.svelte';
import { formatScript, parseScript, type ScriptLine, type Voice } from '../../../lib/app/script';
import type { LibraryConversation, Phrase } from '../../../lib/app/library';
import type { Tone } from '../../../lib/app/tones';
import { concat, envelope, SAMPLE_RATE } from '../../../lib/app/audio';
import { estimateSeconds, otherVoice, speedX, toneKey } from './ui';

/** Ids for take objects Booth builds itself (wrappers and session mixes); the core counts up from 1. */
let localId = -1;

/** One take of one clip: a core LineTake, or a line of a core ConversationTake wrapped as one. */
export class ClipTake {
	constructor(
		readonly take: LineTake,
		/** True when `take` is the core's own LineTake (it is also in studio.takes). */
		readonly real: boolean,
		/** The core conversation take and line this came from, for regenerateLine. */
		readonly conv: { id: number; index: number } | null,
		readonly n: number
	) {}
	get key(): string {
		return `${this.real ? 'l' : 'c'}${this.take.id}`;
	}
	static fromLine(t: LineTake, n: number): ClipTake {
		return new ClipTake(t, true, null, n);
	}
	static fromConversation(c: ConversationTake, index: number, n: number): ClipTake {
		const rl = c.lines[index];
		const take: LineTake = {
			kind: 'line',
			id: localId--,
			text: rl.line.text,
			voice: rl.line.speaker,
			tone: rl.line.tone,
			seed: rl.seed,
			steps: c.steps,
			format: c.format,
			audio: rl.audio,
			peaks: rl.peaks,
			duration: rl.duration,
			stats: rl.stats,
			createdAt: Date.now()
		};
		return new ClipTake(take, false, { id: c.id, index }, n);
	}
}

let clipSeq = 1;
export class Clip {
	readonly id = clipSeq++;
	text = $state('');
	speaker = $state<Voice>('female');
	tone = $state.raw<Tone>({ id: 'normal' });
	/** Speaker name from a pasted script ("Anna"), kept for round-tripping the text view. */
	name = $state<string | undefined>(undefined);
	/** Remembered custom tone text, so flipping between presets and custom keeps it. */
	customText = $state('');
	/** Oldest first. */
	takes = $state.raw<ClipTake[]>([]);
	activeKey = $state<string | null>(null);
	/** The GPU was lost while this clip was rendering. */
	interrupted = $state(false);
	private count = 0;

	constructor(init: Partial<ScriptLine> = {}) {
		this.text = init.text ?? '';
		this.speaker = init.speaker ?? 'female';
		this.tone = init.tone ? { ...init.tone } : { id: 'normal' };
		this.name = init.name;
		if (this.tone.id === 'custom') this.customText = this.tone.text;
	}

	get active(): ClipTake | null {
		return this.takes.find((t) => t.key === this.activeKey) ?? this.takes.at(-1) ?? null;
	}
	get estimate(): number {
		return estimateSeconds(this.text);
	}
	get duration(): number {
		return this.active?.take.duration ?? this.estimate;
	}
	/** Text, voice or tone changed since the take on the timeline was made. */
	get stale(): boolean {
		const a = this.active?.take;
		return !!a && (a.text !== this.text || a.voice !== this.speaker || toneKey(a.tone) !== toneKey(this.tone));
	}
	get pending(): boolean {
		return !!this.text.trim() && (!this.active || this.stale || this.interrupted);
	}
	line(): ScriptLine {
		return { speaker: this.speaker, tone: { ...this.tone }, text: this.text, ...(this.name ? { name: this.name } : {}) };
	}
	nextN(): number {
		return ++this.count;
	}
	add(ct: ClipTake): void {
		this.takes = [...this.takes, ct];
		this.activeKey = ct.key;
		this.interrupted = false;
	}
	remove(ct: ClipTake): void {
		this.takes = this.takes.filter((t) => t !== ct);
		if (this.activeKey === ct.key) this.activeKey = this.takes.at(-1)?.key ?? null;
	}
}

const SCRIPT_NAMES = { female: 'She', male: 'He' } as const;
const sig = (clips: Clip[]) => clips.map((c) => `${c.name ?? ''}|${c.speaker}|${toneKey(c.tone)}|${c.text}`).join('\n');

let sessionSeq = 1;
export class Session {
	readonly id = sessionSeq++;
	title = $state('Untitled');
	clips = $state<Clip[]>([]);
	selectedId = $state<number | null>(null);
	view = $state<'lanes' | 'script'>('lanes');
	/** Text view of the clips (kept in step with them, see syncScript/applyScript). */
	script = $state('');
	/** Speaker name → voice overrides for parseScript (the Parse panel's swap and pickers). */
	mapping = $state<Record<string, Voice>>({});
	/** Unknown tones the user accepted as custom tones. */
	acceptedTones = $state<string[]>([]);
	libraryId: string | null = null;
	private scriptSig = '';

	constructor(title = 'Untitled', lines: Partial<ScriptLine>[] = []) {
		this.title = title;
		this.clips = lines.map((l) => new Clip(l));
	}

	get selected(): Clip | null {
		return this.clips.find((c) => c.id === this.selectedId) ?? null;
	}
	get pendingClips(): Clip[] {
		return this.clips.filter((c) => c.pending);
	}
	get renderedCount(): number {
		return this.clips.filter((c) => c.active).length;
	}

	/** Regenerate the text view from the clips unless it already says the same thing. */
	syncScript(): void {
		const s = sig(this.clips);
		if (s === this.scriptSig && this.script) return;
		this.mapping = Object.fromEntries(this.clips.filter((c) => c.name).map((c) => [c.name!, c.speaker]));
		this.script = formatScript(
			this.clips.map((c) => c.line()),
			SCRIPT_NAMES
		);
		this.scriptSig = sig(this.clips);
	}

	/**
	 * Parse the text view into clips. Existing clips are kept where the text still matches (so
	 * their takes survive), then paired in order with edited lines; new lines get new clips.
	 */
	applyScript(text = this.script): void {
		this.script = text;
		const parsed = parseScript(text, this.mapping);
		const pool = this.clips.slice();
		const used = new Set<Clip>();
		const match: (Clip | null)[] = parsed.lines.map((l) => {
			const c =
				pool.find((x) => !used.has(x) && x.text === l.text && x.speaker === l.speaker) ??
				pool.find((x) => !used.has(x) && x.text === l.text);
			if (c) used.add(c);
			return c ?? null;
		});
		const spare = pool.filter((x) => !used.has(x));
		const next = parsed.lines.map((l, i) => {
			const c = match[i] ?? spare.shift() ?? new Clip();
			c.text = l.text;
			c.speaker = l.speaker;
			if (toneKey(c.tone) !== toneKey(l.tone)) c.tone = { ...l.tone };
			if (l.tone.id === 'custom') c.customText = l.tone.text;
			c.name = l.name;
			return c;
		});
		this.clips = next;
		if (this.selectedId !== null && !next.some((c) => c.id === this.selectedId)) this.selectedId = null;
		this.scriptSig = sig(next);
	}
}

export interface Job {
	kind: 'clip' | 'batch' | 'preview';
	sessionId: number;
	clipIds: number[];
	phraseId?: string;
	/** What streamed so far per line: seconds and one level per chunk. */
	lines: { seconds: number; levels: number[] }[];
}

export interface Mix {
	take: ConversationTake;
	sessionId: number;
	map: { clipId: number; start: number; duration: number }[];
}

export type ClipState = 'empty' | 'idle' | 'queued' | 'rendering' | 'streamed' | 'done' | 'stale' | 'interrupted';

export interface LastStats {
	firstAudioMs: number;
	speed: number;
}

export class Booth {
	readonly studio: Studio;
	sessions = $state<Session[]>([]);
	currentId = $state(0);
	job = $state<Job | null>(null);
	mix = $state.raw<Mix | null>(null);
	last = $state<LastStats | null>(null);
	/** Messages for the aria-live region. */
	announcement = $state('');
	/** Bumped when a new clip wants keyboard focus in the inspector's text field. */
	focusReq = $state(0);
	private gen = 0;

	constructor(studio: Studio) {
		this.studio = studio;
		const s = new Session('Untitled', [
			{ speaker: 'female', tone: { id: 'thinking' }, text: "Hey, um... I'm Caramel. <p:500> This is actually my voice, running on your GPU." }
		]);
		s.selectedId = s.clips[0].id;
		this.sessions = [s];
		this.currentId = s.id;
	}

	get current(): Session {
		return this.sessions.find((s) => s.id === this.currentId) ?? this.sessions[0];
	}

	say(msg: string): void {
		// Re-announce identical messages too.
		this.announcement = this.announcement === msg ? `${msg} ` : msg;
	}

	/* ---------- sessions ---------- */

	newSession(lines: Partial<ScriptLine>[] = [{}], title?: string): Session {
		const n = this.sessions.filter((s) => s.title.startsWith('Untitled')).length;
		const s = new Session(title ?? (n ? `Untitled ${n + 1}` : 'Untitled'), lines);
		if (s.clips.length === 1) s.selectedId = s.clips[0].id;
		this.sessions = [...this.sessions, s];
		this.currentId = s.id;
		return s;
	}

	openScene(c: LibraryConversation): Session {
		const s = this.newSession(c.lines, c.title);
		s.libraryId = c.id;
		s.selectedId = null;
		this.say(`Opened “${c.title}”, ${c.lines.length} lines, as a new session.`);
		return s;
	}

	closeSession(id: number): void {
		if (this.job?.sessionId === id) this.studio.stop();
		const i = this.sessions.findIndex((s) => s.id === id);
		const rest = this.sessions.filter((s) => s.id !== id);
		this.sessions = rest.length ? rest : [new Session('Untitled', [{}])];
		if (this.currentId === id || !rest.length) this.currentId = this.sessions[Math.max(0, Math.min(i, this.sessions.length - 1))].id;
	}

	/* ---------- clips ---------- */

	select(clip: Clip | null, s = this.current): void {
		s.selectedId = clip?.id ?? null;
	}

	addClip(s: Session, init: Partial<ScriptLine> = {}, at = s.clips.length): Clip {
		const c = new Clip(init);
		// Keep the speaker's script name ("Anna") so the text view stays consistent.
		if (!init.name) c.name = s.clips.find((x) => x.speaker === c.speaker && x.name)?.name;
		const next = s.clips.slice();
		next.splice(at, 0, c);
		s.clips = next;
		s.selectedId = c.id;
		this.focusReq++;
		return c;
	}

	removeClip(s: Session, c: Clip): void {
		const i = s.clips.indexOf(c);
		if (i < 0 || this.job?.clipIds.includes(c.id)) return;
		s.clips = s.clips.filter((x) => x !== c);
		if (s.selectedId === c.id) s.selectedId = (s.clips[i] ?? s.clips[i - 1])?.id ?? null;
		this.say(`Deleted line ${i + 1}.`);
	}

	moveClip(s: Session, c: Clip, to: number): void {
		const from = s.clips.indexOf(c);
		if (from < 0) return;
		const next = s.clips.slice();
		next.splice(from, 1);
		const k = Math.max(0, Math.min(next.length, to));
		next.splice(k, 0, c);
		s.clips = next;
		if (k !== from) this.say(`Moved to position ${k + 1} of ${next.length}.`);
	}

	/** Change a clip's voice (moves it to the other lane). Named speakers swap to the other name. */
	setSpeaker(s: Session, c: Clip, v: Voice): void {
		if (c.speaker === v) return;
		c.speaker = v;
		if (c.name) c.name = s.clips.find((x) => x !== c && x.speaker === v && x.name)?.name;
	}

	switchSpeaker(s: Session, c: Clip): void {
		this.setSpeaker(s, c, otherVoice(c.speaker));
	}

	setTone(c: Clip, t: Tone): void {
		c.tone = t;
		if (t.id === 'custom') c.customText = t.text;
	}

	/* ---------- phrases ---------- */

	/** Fill the selected clip (or a fresh empty one) with a phrase; otherwise add it as a new clip. */
	usePhrase(p: Phrase): void {
		const s = this.current;
		const target = s.selected ?? (s.clips.length === 1 && !s.clips[0].text.trim() ? s.clips[0] : null);
		if (target) {
			target.text = p.text;
			this.setSpeaker(s, target, p.voice);
			this.setTone(target, { id: p.tone });
			s.selectedId = target.id;
			this.say(`Loaded the phrase into line ${s.clips.indexOf(target) + 1}: ${p.voice === 'female' ? 'she' : 'he'}, ${p.tone}.`);
		} else this.addPhrase(p);
	}

	addPhrase(p: Phrase, at?: number, speaker?: Voice): Clip {
		const s = this.current;
		const c = this.addClip(s, { text: p.text, speaker: speaker ?? p.voice, tone: { id: p.tone } }, at);
		this.say(`Added line ${s.clips.indexOf(c) + 1}.`);
		return c;
	}

	/* ---------- rendering ---------- */

	clipState(c: Clip): ClipState {
		const j = this.job;
		if (j && j.kind !== 'preview') {
			const k = j.clipIds.indexOf(c.id);
			if (k >= 0) {
				const cur = j.kind === 'batch' ? (this.studio.live?.lineIndex ?? 0) : 0;
				return k < cur ? 'streamed' : k === cur ? 'rendering' : 'queued';
			}
		}
		if (c.interrupted) return 'interrupted';
		if (!c.text.trim() && !c.active) return 'empty';
		if (!c.active) return 'idle';
		return c.stale ? 'stale' : 'done';
	}

	/** Streamed audio so far for a clip in the running job (for drawing it as it grows). */
	streamed(c: Clip): { seconds: number; levels: number[] } | null {
		const j = this.job;
		if (!j || j.kind === 'preview') return null;
		const k = j.clipIds.indexOf(c.id);
		return k < 0 ? null : (j.lines[j.kind === 'batch' ? k : 0] ?? null);
	}

	/** Called on every studio.live change. */
	recordLive(l: LiveState | null): void {
		const j = this.job;
		if (!j || !l) return;
		const slot = j.kind === 'batch' ? l.lineIndex : 0;
		const rec = j.lines[slot];
		if (!rec) j.lines[slot] = { seconds: l.seconds, levels: l.seconds > 0 ? [l.level] : [] };
		else if (l.seconds > rec.seconds) {
			rec.seconds = l.seconds;
			rec.levels.push(l.level);
		}
	}

	get canRender(): boolean {
		return this.studio.ready && !this.job;
	}

	private begin(job: Omit<Job, 'lines'>): number {
		this.job = { ...job, lines: [] };
		return ++this.gen;
	}

	private finish(gen: number): boolean {
		if (gen !== this.gen) return false;
		this.job = null;
		return true;
	}

	private noteStats(stats: { firstAudioMs: number; msPerPatch: number }[]): void {
		if (!stats.length) return;
		const ms = stats.reduce((a, s) => a + s.msPerPatch, 0) / stats.length;
		this.last = { firstAudioMs: stats[0].firstAudioMs, speed: speedX(ms) };
	}

	private findConversation(id: number): ConversationTake | null {
		const t = this.studio.takes.find((x) => x.id === id);
		return t?.kind === 'conversation' ? t : null;
	}

	/**
	 * Make a new take of one clip. Seed: the locked seed, or a new random one; `fresh` (New take)
	 * always draws a new seed, and moves the lock to it when the lock is on. A clip that came
	 * from a conversation render is re-made with regenerateLine; others with speak.
	 */
	async speakClip(s: Session, c: Clip, fresh = false): Promise<void> {
		if (!this.canRender || !c.text.trim()) return;
		const studio = this.studio;
		let seed: number | undefined;
		if (fresh) {
			seed = studio.newSeed();
			if (studio.seedLocked) studio.lockSeed(seed);
		} else if (studio.seedLocked) seed = studio.seed;
		const idx = s.clips.indexOf(c) + 1;
		this.say(`Rendering line ${idx}${s.clips.length > 1 ? ` of ${s.clips.length}` : ''}…`);
		const gen = this.begin({ kind: 'clip', sessionId: s.id, clipIds: [c.id] });
		const from = [...c.takes].reverse().find((t) => t.conv)?.conv ?? null;
		const conv = from ? this.findConversation(from.id) : null;
		let made: ClipTake | null = null;
		if (conv && conv.steps === studio.steps && conv.lines[from!.index]) {
			const updated = await studio.regenerateLine(conv, from!.index, { seed, text: c.text, tone: { ...c.tone }, speaker: c.speaker });
			if (updated) {
				made = ClipTake.fromConversation(updated, from!.index, c.nextN());
				studio.seed = made.take.seed;
			}
		} else {
			const t = await studio.speak(c.text, { voice: c.speaker, tone: { ...c.tone }, steps: studio.steps, seed });
			if (t) made = ClipTake.fromLine(t, c.nextN());
		}
		if (!this.finish(gen)) return;
		if (made) {
			c.add(made);
			this.noteStats([made.take.stats]);
			this.say(`Take ${made.n} of line ${idx} ready, ${made.take.duration.toFixed(1)} seconds, seed ${made.take.seed}.`);
		} else if (!studio.error) this.say('Stopped.');
	}

	/** Render several clips in order as one conversation (one take per clip). */
	async renderClips(s: Session, clips: Clip[]): Promise<void> {
		const todo = clips.filter((c) => c.text.trim());
		if (!this.canRender || !todo.length) return;
		this.say(`Rendering ${todo.length} line${todo.length > 1 ? 's' : ''}…`);
		const gen = this.begin({ kind: 'batch', sessionId: s.id, clipIds: todo.map((c) => c.id) });
		const take = await this.studio.renderConversation(
			todo.map((c) => c.line()),
			{ title: s.title, steps: this.studio.steps }
		);
		if (!this.finish(gen)) return;
		if (!take) {
			if (!this.studio.error) this.say('Stopped.');
			return;
		}
		take.lines.forEach((_, i) => todo[i].add(ClipTake.fromConversation(take, i, todo[i].nextN())));
		this.noteStats(take.lines.map((l) => l.stats));
		this.say(
			take.lines.length < todo.length
				? `Stopped after ${take.lines.length} of ${todo.length} lines.`
				: `Rendered ${todo.length} line${todo.length > 1 ? 's' : ''}, ${take.duration.toFixed(1)} seconds.`
		);
	}

	renderPending(s = this.current): Promise<void> {
		return this.renderClips(s, s.pendingClips);
	}

	renderAll(s = this.current): Promise<void> {
		return this.renderClips(s, s.clips);
	}

	/** SPEAK in the transport: the selected clip, or every clip that still needs a take. */
	speak(fresh = false): Promise<void> {
		const s = this.current;
		const c = s.selected;
		if (c) return this.speakClip(s, c, fresh);
		return fresh ? this.renderAll(s) : this.renderPending(s);
	}

	async previewPhrase(p: Phrase): Promise<void> {
		if (!this.canRender) return;
		const gen = this.begin({ kind: 'preview', sessionId: this.currentId, clipIds: [], phraseId: p.id });
		this.say('Previewing the phrase…');
		const t = await this.studio.speak(p.text, { voice: p.voice, tone: { id: p.tone } });
		if (this.finish(gen) && t) this.noteStats([t.stats]);
	}

	/** Core retake (same line and settings, new seed); the take joins its clip if it has one. */
	async retake(t: LineTake): Promise<void> {
		if (!this.canRender) return;
		const owner = this.owner(t.id);
		const gen = this.begin(
			owner ? { kind: 'clip', sessionId: owner.session.id, clipIds: [owner.clip.id] } : { kind: 'preview', sessionId: this.currentId, clipIds: [] }
		);
		const nt = await this.studio.retake(t);
		if (!this.finish(gen) || !nt) return;
		this.noteStats([nt.stats]);
		if (owner) owner.clip.add(ClipTake.fromLine(nt, owner.clip.nextN()));
		this.say(`New take ready, seed ${nt.seed}.`);
	}

	/** The GPU went away mid-render: mark what was rendering, drop the job. */
	interrupt(): void {
		const j = this.job;
		if (!j) return;
		if (j.kind !== 'preview') {
			const cur = j.kind === 'batch' ? (this.studio.live?.lineIndex ?? 0) : 0;
			const id = j.clipIds[cur];
			for (const s of this.sessions) for (const c of s.clips) if (c.id === id) c.interrupted = true;
		}
		this.gen++;
		this.job = null;
	}

	get interruptedCount(): number {
		return this.sessions.reduce((a, s) => a + s.clips.filter((c) => c.interrupted).length, 0);
	}

	resume(): Promise<void> {
		const s = this.sessions.find((x) => x.clips.some((c) => c.interrupted)) ?? this.current;
		this.currentId = s.id;
		return this.renderPending(s);
	}

	/* ---------- takes ---------- */

	owner(takeId: number): { session: Session; clip: Clip; ct: ClipTake } | null {
		for (const session of this.sessions)
			for (const clip of session.clips) {
				const ct = clip.takes.find((t) => t.real && t.take.id === takeId);
				if (ct) return { session, clip, ct };
			}
		return null;
	}

	removeClipTake(c: Clip, ct: ClipTake): void {
		if (this.studio.playing?.takeId === ct.take.id) this.studio.stopPlayback();
		c.remove(ct);
		if (ct.real) this.studio.removeTake(ct.take);
		this.say(`Removed take ${ct.n}.`);
	}

	removeTake(t: Take): void {
		const o = this.owner(t.id);
		if (o) o.clip.remove(o.ct);
		this.studio.removeTake(t);
		this.say('Take removed.');
	}

	/** Restore a take's text, voice, tone, steps and seed, lock the seed and put it on the timeline. */
	recreate(s: Session, c: Clip, ct: ClipTake): void {
		const t = ct.take;
		c.text = t.text;
		this.setSpeaker(s, c, t.voice);
		this.setTone(c, { ...t.tone });
		this.studio.steps = t.steps;
		this.studio.lockSeed(t.seed);
		c.activeKey = ct.key;
		this.say(`Recreated take ${ct.n}: seed ${t.seed} locked.`);
	}

	lockTakeSeed(ct: ClipTake): void {
		this.studio.lockSeed(ct.take.seed);
		this.say(`Seed ${ct.take.seed} locked.`);
	}

	toggleLock(): void {
		this.studio.seedLocked = !this.studio.seedLocked;
		this.say(this.studio.seedLocked ? `Seed ${this.studio.seed} locked.` : 'Seed unlocked: every take gets a new random seed.');
	}

	/* ---------- playback and export ---------- */

	/** Join the takes on the timeline into one conversation take (not added to the core history). */
	buildMix(s: Session): Mix | null {
		const parts = s.clips.filter((c) => c.active).map((c) => ({ c, t: c.active!.take }));
		if (!parts.length) return null;
		const gapMs = this.studio.gapMs;
		let at = 0;
		const lines: RenderedLine[] = parts.map(({ t }) => {
			const rl: RenderedLine = {
				line: { speaker: t.voice, tone: t.tone, text: t.text },
				seed: t.seed,
				audio: t.audio,
				peaks: t.peaks,
				duration: t.duration,
				start: at,
				stats: t.stats
			};
			at += t.duration + gapMs / 1000;
			return rl;
		});
		const audio = concat(
			parts.map((p) => p.t.audio),
			gapMs / 1000
		);
		const take: ConversationTake = {
			kind: 'conversation',
			id: localId--,
			title: s.title,
			lines,
			gapMs,
			steps: parts[0].t.steps,
			format: parts[0].t.format,
			audio,
			peaks: envelope(audio),
			duration: audio.length / SAMPLE_RATE,
			createdAt: Date.now()
		};
		return { take, sessionId: s.id, map: parts.map((p, i) => ({ clipId: p.c.id, start: lines[i].start, duration: p.t.duration })) };
	}

	get mixPlaying(): boolean {
		return !!this.mix && this.studio.playing?.takeId === this.mix.take.id;
	}

	playSession(s = this.current): void {
		if (this.mixPlaying && this.mix?.sessionId === s.id) {
			this.studio.stopPlayback();
			return;
		}
		const m = this.buildMix(s);
		if (!m) {
			this.say('Nothing rendered yet. Press SPEAK first.');
			return;
		}
		this.mix = m;
		this.studio.play(m.take);
		this.say(`Playing ${s.title}, ${m.take.duration.toFixed(1)} seconds.`);
	}

	playTake(t: Take, lineIndex?: number): void {
		const p = this.studio.playing;
		if (p && p.takeId === t.id && p.lineIndex === lineIndex) this.studio.stopPlayback();
		else this.studio.play(t, lineIndex);
	}

	async exportSession(s: Session, fmt: 'wav' | 'mp3'): Promise<void> {
		if (s.pendingClips.length && this.canRender) await this.renderPending(s);
		const m = this.buildMix(s);
		if (!m) {
			this.say('Nothing to export yet: render the session first.');
			return;
		}
		this.say(`Exporting ${s.title} as ${fmt.toUpperCase()}…`);
		await this.studio.download(m.take, fmt);
	}

	async exportClip(c: Clip, fmt: 'wav' | 'mp3'): Promise<void> {
		const t = c.active?.take;
		if (!t) return;
		this.say(`Exporting take ${c.active!.n} as ${fmt.toUpperCase()}…`);
		await this.studio.download(t, fmt);
	}
}
