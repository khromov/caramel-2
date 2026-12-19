/**
 * Thread: the chat model on top of the shared Studio core. UI-level only.
 *
 * A chat is a list of bubbles. A bubble is a line (speaker, tone, text) plus its versions:
 * every take made for that line, newest last, with a pager that picks the visible one.
 * Versions are LineTakes: the core's own (from speak/retake) or, for lines made by
 * renderConversation/regenerateLine, a LineTake wrapping the RenderedLine (negative ids).
 * Play all and Export assemble the visible versions into one ConversationTake.
 */
import { CONVERSATIONS, type LibraryConversation, type Phrase } from '../app/library';
import type { ExamplePhrase } from '../app/examples';
import type { ScriptLine, ParsedSpeaker, Voice } from '../app/script';
import { FORMATS, STEPS, type BestOf, type ConversationTake, type LineTake, type LiveState, type RenderedLine, type Status, type Steps, type Studio } from '../app/studio.svelte';
import type { Tone } from '../app/tones';
import type { HubProgress } from '../caramel/hub';
import type { SpeakStats } from '../caramel/engine';
import { decodeWav } from '../caramel/wav';
import { concat, envelope, SAMPLE_RATE, type AudioFormat } from '../app/audio';
import { randomSeed } from '../app/seed';
import { estSeconds, flip, sameTone, summarise, toneName, VOICE_LABEL } from './util';

let nextUid = 1;
let nextSynth = -1;

export class Bubble {
	readonly uid = nextUid++;
	speaker = $state<Voice>('female');
	tone = $state<Tone>({ id: 'normal' });
	text = $state('');
	/** Speaker name as written (pasted scripts, swapped voices); else the chat's name for the voice. */
	name = $state<string | undefined>(undefined);
	/** Per-line steps (bubble menu); null = the thread setting. */
	steps = $state<Steps | null>(null);
	versions = $state.raw<LineTake[]>([]);
	v = $state(0);
	failed = $state('');
	/** Bumped when the bubble changes side, to replay the slide. */
	flipped = $state(0);

	constructor(line: ScriptLine) {
		this.speaker = line.speaker;
		this.tone = line.tone;
		this.text = line.text;
		this.name = line.name;
	}

	get take(): LineTake | null {
		return this.versions[this.v] ?? null;
	}
	/** The visible take matches the line as written now. */
	get current(): boolean {
		const t = this.take;
		return !!t && t.voice === this.speaker && t.text === this.text && sameTone(t.tone, this.tone);
	}
	line(): ScriptLine {
		return { speaker: this.speaker, tone: $state.snapshot(this.tone) as Tone, text: this.text, ...(this.name ? { name: this.name } : {}) };
	}
}

export type ChatKind = 'solo' | 'mine' | 'library';

const NAMES: Record<string, [string, string][]> = {
	en: [['Anna', 'Ben'], ['Mia', 'Leo'], ['Nora', 'Sam'], ['Clara', 'Theo'], ['Ivy', 'Max'], ['Lena', 'Eli'], ['Zoe', 'Noah'], ['Maya', 'Oscar']]
};

/** What the Solo composer holds on a fresh visit (numbers as words: the model reads digits poorly). */
export const DEFAULT_LINE = "Hello, I am Caramel two. Um... I'm a voice that runs right here in your browser, on your own GPU.";

export class Chat {
	readonly synthId = nextSynth--;
	title = $state('');
	names = $state<Record<Voice, string>>({ female: 'Anna', male: 'Ben' });
	bubbles = $state<Bubble[]>([]);
	draft = $state('');
	/** Insert the next sent line at this index (the "+" between bubbles). */
	insertAt = $state<number | null>(null);
	lang = 'en';
	category = '';
	source: LibraryConversation | null = null;

	constructor(
		readonly id: string,
		readonly kind: ChatKind,
		o: { title: string; names?: Record<Voice, string>; lines?: ScriptLine[]; lang?: string; category?: string; source?: LibraryConversation }
	) {
		this.title = o.title;
		if (o.names) this.names = o.names;
		this.bubbles = (o.lines ?? []).map((l) => new Bubble(l));
		this.lang = o.lang ?? 'en';
		this.category = o.category ?? '';
		this.source = o.source ?? null;
	}

	nameOf(b: Bubble): string {
		return b.name ?? this.names[b.speaker];
	}
	get estimate(): number {
		return this.bubbles.reduce((a, b) => a + estSeconds(b.text), 0);
	}
	get renderedCount(): number {
		return this.bubbles.filter((b) => b.take).length;
	}
	get staleCount(): number {
		return this.bubbles.filter((b) => !b.current).length;
	}
	/** Silence between lines when joined (set from the studio by the app). */
	gapMs = $state(300);
	/** Real length (with the gaps between lines) when every line has a take, else null. */
	get duration(): number | null {
		if (!this.bubbles.length || this.bubbles.some((b) => !b.take)) return null;
		return this.bubbles.reduce((a, b) => a + b.take!.duration, 0) + ((this.bubbles.length - 1) * this.gapMs) / 1000;
	}
	get preview(): string {
		const last = this.kind === 'library' ? this.bubbles[0] : this.bubbles.at(-1);
		return last ? last.text.replace(/<p:\d+>/g, '…').replace(/\s+/g, ' ') : '';
	}
}

type GenMode = 'line' | 'render' | 'preview';
export interface Gen {
	chatId: string;
	uids: number[];
	mode: GenMode;
	phraseId?: string;
}
interface PlayMap {
	takeId: number;
	uids: number[];
	starts: number[];
	durs: number[];
}

export type EnginePhase = 'unsupported' | 'first-run' | 'download' | 'gpu' | 'cache' | 'ready' | 'load-error' | 'lost';

const STORE = 'caramel2.thread.v1';

export class ThreadApp {
	readonly s: Studio;
	chats = $state<Chat[]>([]);
	activeId = $state('solo');
	gen = $state.raw<Gen | null>(null);
	/** During Render all: seconds made for lines that are finished (before the take is assembled). */
	doneSecs = $state.raw<Record<number, number>>({});
	queue = $state.raw<{ chatId: string; uid: number; fresh: boolean }[]>([]);
	lastStats = $state.raw<SpeakStats | null>(null);
	playMap = $state.raw<PlayMap | null>(null);
	previews = $state.raw<Record<string, LineTake>>({});
	exampleTakes = $state.raw<Record<string, LineTake>>({});
	exampleLoading = $state<string | null>(null);
	customTones = $state<string[]>([]);
	announce = $state('');
	errorKind = $state<'load' | 'lost' | null>(null);
	/** Download rate (bytes/s) and time left, from successive progress values. */
	rate = $state(0);
	etaSec = $state(Infinity);
	downloaded = $state(false);
	/** Playback position and output level, polled from requestAnimationFrame by the page. */
	pos = $state(0);
	level = $state(0);
	private trackIdx = -1;
	private trackSecs = 0;
	private samples: { t: number; b: number }[] = [];
	private prevStatus: Status = 'idle';
	/** A Render all cut off by a GPU reset; Reconnect resumes it. */
	private interrupted: string | null = null;
	private lastPct = -1;
	private mineCount = 0;
	private exampleReq = 0;

	constructor(studio: Studio) {
		this.s = studio;
		const solo = new Chat('solo', 'solo', { title: 'Solo', names: { female: 'She', male: 'He' } });
		solo.draft = DEFAULT_LINE;
		const lib = CONVERSATIONS.map((c, i) => {
			const pool = NAMES[c.lang] ?? NAMES.en;
			const [f, m] = pool[i % pool.length];
			return new Chat(`lib-${c.id}`, 'library', { title: c.title, names: { female: f, male: m }, lines: c.lines, lang: c.lang, category: c.category, source: c });
		});
		this.chats = [solo, ...lib];
		this.restore();
	}

	// ── chats ────────────────────────────────────────────────────────────────

	get active(): Chat {
		return this.chats.find((c) => c.id === this.activeId) ?? this.chats[0];
	}
	get solo(): Chat {
		return this.chats[0];
	}
	get mine(): Chat[] {
		return this.chats.filter((c) => c.kind === 'mine');
	}
	get library(): Chat[] {
		return this.chats.filter((c) => c.kind === 'library');
	}
	chat(id: string): Chat | undefined {
		return this.chats.find((c) => c.id === id);
	}
	open(id: string) {
		this.activeId = id;
	}

	private addMine(o: ConstructorParameters<typeof Chat>[2]): Chat {
		const chat = new Chat(`mine-${Date.now().toString(36)}-${++this.mineCount}`, 'mine', o);
		this.chats.splice(1, 0, chat);
		return chat;
	}

	newChat(): Chat {
		const chat = this.addMine({ title: 'New chat', names: { female: 'Anna', male: 'Ben' } });
		this.open(chat.id);
		this.say('New chat. Write the first line or paste a script.');
		return chat;
	}

	/** Copy a library conversation into Mine (the library item stays unchanged). */
	useLibrary(chat: Chat): Chat {
		const copy = this.addMine({ title: chat.title, names: { ...chat.names }, lines: chat.bubbles.map((b) => b.line()), lang: chat.lang, category: chat.category });
		this.open(copy.id);
		this.say(`Copied “${chat.title}” to Mine. ${copy.bubbles.length} lines, ready to render.`);
		return copy;
	}

	startFromLines(lines: ScriptLine[], speakers: ParsedSpeaker[]): Chat {
		const chat = this.addMine({ title: summarise(lines[0]?.text ?? 'Pasted script'), lines });
		this.setNames(chat, speakers);
		this.open(chat.id);
		this.say(`New chat with ${lines.length} lines.`);
		return chat;
	}

	deleteChat(chat: Chat) {
		if (chat.kind !== 'mine') return;
		this.stopIfPlaying(chat);
		chat.bubbles.forEach((b) => b.versions.forEach((t) => t.id > 0 && this.s.removeTake(t)));
		this.chats = this.chats.filter((c) => c !== chat);
		if (this.activeId === chat.id) this.activeId = 'solo';
		this.say(`Deleted “${chat.title}”.`);
	}

	private setNames(chat: Chat, speakers: ParsedSpeaker[]) {
		const f = speakers.find((s) => s.voice === 'female');
		const m = speakers.find((s) => s.voice === 'male');
		chat.names = { female: f?.name ?? chat.names.female, male: m?.name ?? chat.names.male };
		for (const b of chat.bubbles) if (b.name && b.name === chat.names[b.speaker]) b.name = undefined;
	}

	// ── announcements and engine state ───────────────────────────────────────

	say(msg: string) {
		this.announce = '';
		queueMicrotask(() => (this.announce = msg));
	}

	phase(): EnginePhase {
		const s = this.s;
		if (!s.hasWebGPU) return 'unsupported';
		if (s.status === 'loading') return s.progress?.phase === 'gpu' ? (this.downloaded ? 'gpu' : 'cache') : 'download';
		if (s.status === 'error') return this.errorKind === 'lost' ? 'lost' : 'load-error';
		if (s.status === 'idle') return 'first-run';
		return 'ready';
	}

	/** Called from an effect whenever the studio status changes. */
	onStatus(status: Status) {
		const prev = this.prevStatus;
		this.prevStatus = status;
		if (status === prev) return;
		if (status === 'error') {
			this.errorKind = prev === 'loading' ? 'load' : 'lost';
			this.queue = [];
			this.say(this.errorKind === 'lost' ? 'Lost the GPU. Your text and takes are safe. Reconnect to continue.' : `Download stopped. ${this.s.error}`);
		} else if (status === 'loading') {
			this.errorKind = null;
			this.downloaded = false;
			this.lastPct = -1;
		} else if (status === 'ready' && prev === 'loading') {
			const fmt = this.s.loadedFormat;
			this.say(`Voice ready: ${fmt ? (FORMATS[fmt]?.short ?? fmt) : 'Ready'}. Say something.`);
			this.retryAllFailed();
		} else if (status === 'idle' && prev === 'loading') {
			this.say('Download cancelled. Files that finished stay in this browser.');
		} else if (status === 'ready' && prev === 'busy') {
			void this.pump();
		}
	}

	trackProgress(p: HubProgress | null) {
		if (!p || p.phase !== 'download') {
			if (p?.phase === 'gpu' && this.samples.length) this.downloaded = true;
			this.samples = [];
			this.rate = 0;
			this.etaSec = Infinity;
			return;
		}
		const now = performance.now();
		this.samples.push({ t: now, b: p.loaded });
		while (this.samples.length > 2 && now - this.samples[0].t > 4000) this.samples.shift();
		const a = this.samples[0];
		const z = this.samples[this.samples.length - 1];
		if (z.t - a.t > 200) {
			this.rate = (z.b - a.b) / ((z.t - a.t) / 1000);
			this.etaSec = this.rate > 0 ? (p.total - p.loaded) / this.rate : Infinity;
		}
		const pct = Math.floor((100 * p.loaded) / p.total / 10) * 10;
		if (pct !== this.lastPct) {
			this.lastPct = pct;
			if (pct > 0) this.say(`Downloading the voice: ${pct} percent.`);
		}
	}

	trackLive(l: LiveState | null) {
		const g = this.gen;
		if (!l || !g || g.mode !== 'render') return;
		if (l.lineIndex !== this.trackIdx) {
			if (this.trackIdx >= 0 && g.uids[this.trackIdx] !== undefined)
				this.doneSecs = { ...this.doneSecs, [g.uids[this.trackIdx]]: this.trackSecs };
			this.trackIdx = l.lineIndex;
			this.say(`Rendering line ${l.lineIndex + 1} of ${l.lineCount}.`);
		}
		this.trackSecs = l.seconds;
	}

	/** Which bubble is being made right now (for the streaming bubble). */
	liveUid(): number | null {
		const g = this.gen;
		const l = this.s.live;
		if (!g || g.mode === 'preview') return null;
		if (g.mode === 'render') return l ? (g.uids[l.lineIndex] ?? null) : (g.uids[0] ?? null);
		return g.uids[0] ?? null;
	}
	isQueued(uid: number): boolean {
		if (this.queue.some((q) => q.uid === uid)) return true;
		const g = this.gen;
		if (!g || g.mode !== 'render') return false;
		const i = g.uids.indexOf(uid);
		return i > (this.s.live?.lineIndex ?? 0);
	}

	// ── making takes ─────────────────────────────────────────────────────────

	/** Add a line to a chat; speak it now (or after the current one) when the voice is ready. */
	send(chat: Chat, text: string, speak = true): Bubble | null {
		const t = text.trim();
		if (!t || chat.kind === 'library') return null;
		const b = new Bubble({ speaker: this.s.voice, tone: $state.snapshot(this.s.tone) as Tone, text: t });
		const at = chat.insertAt;
		if (at !== null && at >= 0 && at <= chat.bubbles.length) chat.bubbles.splice(at, 0, b);
		else chat.bubbles.push(b);
		chat.insertAt = null;
		if (chat.kind === 'mine' && chat.title === 'New chat') chat.title = summarise(t);
		if (speak && (this.s.ready || this.s.busy)) this.enqueue(chat, b, false);
		else this.say(speak ? 'Line added. It will speak once the voice is ready.' : 'Line added without speaking.');
		return b;
	}

	/** First take of an unrendered line (random seed unless the seed is locked). */
	renderOne(chat: Chat, b: Bubble) {
		if (!this.s.ready && !this.s.busy) return;
		this.enqueue(chat, b, false);
	}

	/** A new take of a line: always a fresh random seed (the lock, if on, moves to it). */
	newTake(chat: Chat, b: Bubble) {
		if (!this.s.ready && !this.s.busy) return;
		this.enqueue(chat, b, true);
	}

	private enqueue(chat: Chat, b: Bubble, fresh: boolean) {
		if (this.queue.some((q) => q.uid === b.uid)) return;
		this.queue = [...this.queue, { chatId: chat.id, uid: b.uid, fresh }];
		if (this.gen) this.say('Queued. It will speak after the current line.');
		void this.pump();
	}

	private async pump() {
		if (this.gen || !this.s.ready || !this.queue.length) return;
		const [job, ...rest] = this.queue;
		this.queue = rest;
		const chat = this.chat(job.chatId);
		const b = chat?.bubbles.find((x) => x.uid === job.uid);
		if (chat && b) await this.make(chat, b, job.fresh);
		void this.pump();
	}

	private async make(chat: Chat, b: Bubble, fresh: boolean) {
		const s = this.s;
		b.failed = '';
		const steps = b.steps ?? s.steps;
		this.gen = { chatId: chat.id, uids: [b.uid], mode: 'line' };
		let take: LineTake | null = null;
		try {
			const prev = b.take;
			if (!prev) {
				// First take of a line: a random seed unless the seed is locked (core rule).
				take = await s.speak(b.text, { voice: b.speaker, tone: b.line().tone, steps, seed: fresh ? randomSeed() : undefined });
			} else if (chat.kind === 'solo') {
				take = b.current && (b.steps === null || b.steps === prev.steps) && s.bestOf === (prev.bestOf ?? 1)
					? await s.retake(prev)
					: await s.speak(b.text, { voice: b.speaker, tone: b.line().tone, steps, seed: randomSeed() });
			} else {
				// A conversation line that already has a take: regenerate it inside the conversation.
				const rendered = chat.bubbles.filter((x) => x.take);
				const idx = rendered.indexOf(b);
				const seed = randomSeed();
				const conv = this.assemble(chat, steps);
				const updated = await s.regenerateLine(conv, idx, { seed, text: b.text, tone: b.line().tone, speaker: b.speaker });
				if (updated) {
					take = this.wrap(updated.lines[idx], updated.steps, updated.format, updated.bestOf);
				}
			}
		} finally {
			this.gen = null;
		}
		if (take) {
			b.versions = [...b.versions, take];
			b.v = b.versions.length - 1;
			this.lastStats = take.stats;
			this.say(`${chat.nameOf(b)}: take ${b.v + 1} of ${b.versions.length}, seed ${take.seed}, ${take.duration.toFixed(1)} seconds.`);
		} else if (s.status === 'error') {
			b.failed = 'GPU reset';
		} else if (s.error) {
			b.failed = s.error;
			this.say(`That line failed: ${s.error}`);
		}
	}

	/** Render every line that has no current take (or every line again when all are current). */
	async renderAll(chat: Chat, every = false) {
		const s = this.s;
		if (!s.ready || chat.kind === 'library') return;
		this.queue = [];
		let targets = every ? chat.bubbles.slice() : chat.bubbles.filter((b) => !b.current);
		if (!targets.length) targets = chat.bubbles.slice();
		if (!targets.length) return;
		targets.forEach((b) => (b.failed = ''));
		this.gen = { chatId: chat.id, uids: targets.map((b) => b.uid), mode: 'render' };
		this.doneSecs = {};
		this.trackIdx = -1;
		let conv: ConversationTake | null = null;
		try {
			conv = await s.renderConversation(
				targets.map((b) => b.line()),
				{ title: chat.title }
			);
		} finally {
			this.gen = null;
			this.doneSecs = {};
		}
		const made = conv?.lines.length ?? 0;
		conv?.lines.forEach((rl, i) => {
			const b = targets[i];
			b.versions = [...b.versions, this.wrap(rl, conv!.steps, conv!.format, conv!.bestOf)];
			b.v = b.versions.length - 1;
		});
		if (conv?.lines.length) this.lastStats = conv.lines[conv.lines.length - 1].stats;
		if (made < targets.length && s.status === 'error') {
			targets[made].failed = 'GPU reset';
			this.interrupted = chat.id;
		}
		this.say(made === targets.length ? `Rendered ${made} lines.` : `Rendered ${made} of ${targets.length} lines.`);
	}

	private wrap(rl: RenderedLine, steps: Steps, format: LineTake['format'], bestOf?: BestOf): LineTake {
		const bo = rl.stats.bestOf;
		return {
			kind: 'line',
			id: nextSynth--,
			text: rl.line.text,
			voice: rl.line.speaker,
			tone: rl.line.tone,
			seed: rl.seed,
			steps,
			bestOf: bo === 4 ? 4 : bo === 1 ? 1 : (bestOf ?? 1),
			format,
			audio: rl.audio,
			peaks: rl.peaks,
			duration: rl.duration,
			stats: rl.stats,
			createdAt: Date.now()
		};
	}

	/** The chat's visible versions joined into one conversation (for Play all, Export, regenerateLine). */
	assemble(chat: Chat, steps?: Steps): ConversationTake {
		const s = this.s;
		const gap = s.gapMs / 1000;
		let at = 0;
		const lines: RenderedLine[] = chat.bubbles
			.filter((b) => b.take)
			.map((b) => {
				const t = b.take!;
				const rl: RenderedLine = { line: b.line(), seed: t.seed, audio: t.audio, peaks: t.peaks, duration: t.duration, start: at, stats: t.stats };
				at += t.duration + gap;
				return rl;
			});
		const audio = concat(lines.map((l) => l.audio), gap);
		return {
			kind: 'conversation',
			id: chat.synthId,
			title: chat.title,
			lines,
			gapMs: s.gapMs,
			steps: steps ?? s.steps,
			bestOf: s.bestOf,
			format: s.loadedFormat ?? s.format,
			audio,
			peaks: envelope(audio),
			duration: audio.length / SAMPLE_RATE,
			createdAt: Date.now()
		};
	}

	retryFailed(chat: Chat, b: Bubble) {
		b.failed = '';
		if (this.s.ready || this.s.busy) this.enqueue(chat, b, false);
		else void this.reconnect();
	}

	private retryAllFailed() {
		const resume = this.interrupted ? this.chat(this.interrupted) : undefined;
		this.interrupted = null;
		if (resume) {
			for (const b of resume.bubbles) b.failed = '';
			void this.renderAll(resume);
		}
		for (const c of this.chats) for (const b of c.bubbles) if (b.failed) this.retryFailed(c, b);
	}

	async reconnect() {
		await this.s.load();
	}

	stop() {
		this.queue = [];
		this.exampleReq++;
		this.exampleLoading = null;
		this.s.stop();
	}

	// ── playback and export ──────────────────────────────────────────────────

	playBubble(b: Bubble) {
		const t = b.take;
		if (!t) return;
		if (this.s.playing?.takeId === t.id) this.s.stopPlayback();
		else void this.s.play(t);
	}

	playTake(t: LineTake) {
		if (this.s.playing?.takeId === t.id) this.s.stopPlayback();
		else void this.s.play(t);
	}

	isPlayingChat(chat: Chat): boolean {
		return this.s.playing?.takeId === chat.synthId;
	}

	playAll(chat: Chat) {
		if (this.isPlayingChat(chat)) return this.s.stopPlayback();
		const conv = this.assemble(chat);
		if (!conv.lines.length) return;
		const rendered = chat.bubbles.filter((b) => b.take);
		this.playMap = { takeId: conv.id, uids: rendered.map((b) => b.uid), starts: conv.lines.map((l) => l.start), durs: conv.lines.map((l) => l.duration) };
		this.say(`Playing ${conv.lines.length} lines, ${conv.duration.toFixed(0)} seconds.`);
		void this.s.play(conv);
	}

	/** 0..1 progress of a bubble's visible take in the current playback, or null. */
	progressFor(b: Bubble): number | null {
		const p = this.s.playing;
		if (!p) return null;
		const t = b.take;
		if (t && p.takeId === t.id) return Math.min(1, this.pos / Math.max(0.01, t.duration));
		const m = this.playMap;
		if (m && p.takeId === m.takeId) {
			const i = m.uids.indexOf(b.uid);
			if (i < 0) return null;
			return Math.max(0, Math.min(1, (this.pos - m.starts[i]) / Math.max(0.01, m.durs[i])));
		}
		return null;
	}

	/** During Play all: the bubble being heard. */
	playAllUid(chat: Chat): number | null {
		const m = this.playMap;
		if (!m || !this.isPlayingChat(chat)) return null;
		let uid = m.uids[0];
		for (let i = 0; i < m.uids.length; i++) if (this.pos >= m.starts[i] - 0.05) uid = m.uids[i];
		return uid;
	}

	async exportChat(chat: Chat, f: AudioFormat) {
		const conv = this.assemble(chat);
		if (!conv.lines.length) return;
		this.say(`Exporting ${chat.title} as ${f.toUpperCase()}.`);
		await this.s.download(conv, f);
	}

	async downloadTake(t: LineTake, f: AudioFormat) {
		this.say(`Saving ${f.toUpperCase()}.`);
		await this.s.download(t, f);
	}

	private stopIfPlaying(chat: Chat) {
		const p = this.s.playing;
		if (!p) return;
		if (p.takeId === chat.synthId || chat.bubbles.some((b) => b.versions.some((t) => t.id === p.takeId))) this.s.stopPlayback();
	}

	// ── editing ──────────────────────────────────────────────────────────────

	removeVersion(b: Bubble, t: LineTake) {
		if (this.s.playing?.takeId === t.id) this.s.stopPlayback();
		if (t.id > 0) this.s.removeTake(t);
		const i = b.versions.indexOf(t);
		b.versions = b.versions.filter((x) => x !== t);
		if (b.v >= i && b.v > 0) b.v--;
		b.v = Math.min(b.v, Math.max(0, b.versions.length - 1));
		this.say('Take removed.');
	}

	deleteBubble(chat: Chat, b: Bubble) {
		const p = this.s.playing;
		if (p && b.versions.some((t) => t.id === p.takeId)) this.s.stopPlayback();
		b.versions.forEach((t) => t.id > 0 && this.s.removeTake(t));
		this.queue = this.queue.filter((q) => q.uid !== b.uid);
		chat.bubbles = chat.bubbles.filter((x) => x !== b);
		this.say('Line deleted.');
	}

	move(chat: Chat, b: Bubble, dir: -1 | 1) {
		const i = chat.bubbles.indexOf(b);
		const j = i + dir;
		if (i < 0 || j < 0 || j >= chat.bubbles.length) return;
		const next = chat.bubbles.slice();
		[next[i], next[j]] = [next[j], next[i]];
		chat.bubbles = next;
		this.say(`Moved to line ${j + 1}.`);
	}

	moveTo(chat: Chat, uid: number, to: number) {
		const i = chat.bubbles.findIndex((b) => b.uid === uid);
		if (i < 0) return;
		const next = chat.bubbles.slice();
		const [b] = next.splice(i, 1);
		next.splice(to > i ? to - 1 : to, 0, b);
		chat.bubbles = next;
		this.say(`Moved to line ${next.indexOf(b) + 1}.`);
	}

	switchSpeaker(chat: Chat, b: Bubble) {
		b.name = undefined;
		b.speaker = flip(b.speaker);
		b.flipped++;
		this.say(`Line now spoken by ${chat.nameOf(b)} (${VOICE_LABEL[b.speaker]}).`);
	}

	/** Swap which name uses which voice, for the whole thread. */
	swapVoices(chat: Chat) {
		for (const b of chat.bubbles) {
			b.name = b.name ?? chat.names[b.speaker];
			b.speaker = flip(b.speaker);
			b.flipped++;
		}
		chat.names = { female: chat.names.male, male: chat.names.female };
		for (const b of chat.bubbles) if (b.name === chat.names[b.speaker]) b.name = undefined;
		this.say(`${chat.names.female} now uses the female voice, ${chat.names.male} the male voice.`);
	}

	/** Re-tone a line: set the tone and make a new take with it when the voice is ready. */
	retone(chat: Chat, b: Bubble, tone: Tone) {
		b.tone = tone;
		if (tone.id === 'custom') this.rememberCustom(tone.text);
		if (this.s.ready || this.s.busy) this.enqueue(chat, b, true);
		else this.say(`Tone set to ${toneName(tone)}. Render the line to hear it.`);
	}

	editText(b: Bubble, text: string) {
		const t = text.trim();
		if (t && t !== b.text) {
			b.text = t;
			this.say('Line edited. Make a new take to hear it.');
		}
	}

	/**
	 * Script view → bubbles, without losing takes: unchanged lines keep theirs; an edited line
	 * (between the same neighbours) keeps its takes too, shown as "changed since this take".
	 */
	applyScript(chat: Chat, lines: ScriptLine[], speakers: ParsedSpeaker[]) {
		const old = chat.bubbles.slice();
		const used = new Set<Bubble>();
		const match: (Bubble | undefined)[] = new Array(lines.length);
		const same = (b: Bubble, l: ScriptLine) => b.text === l.text && b.speaker === l.speaker && sameTone(b.tone, l.tone);
		const take = (i: number, b: Bubble | undefined) => {
			if (b && !used.has(b)) {
				used.add(b);
				match[i] = b;
			}
		};
		// 1. identical lines (same place first), 2. same text, 3. edited in place (between matched neighbours).
		lines.forEach((l, i) => take(i, old[i] && same(old[i], l) && !used.has(old[i]) ? old[i] : old.find((b) => !used.has(b) && same(b, l))));
		lines.forEach((l, i) => match[i] ?? take(i, old.find((b) => !used.has(b) && b.text === l.text)));
		lines.forEach((_, i) => {
			if (match[i]) return;
			const prev = match.slice(0, i).reduce((a, b) => (b ? old.indexOf(b) : a), -1);
			const nextM = match.slice(i + 1).find(Boolean);
			const limit = nextM ? old.indexOf(nextM) : old.length;
			take(i, old.find((b, j) => j > prev && j < limit && !used.has(b)));
		});
		const next = lines.map((l, i) => {
			const m = match[i];
			if (!m) return new Bubble(l);
			m.speaker = l.speaker;
			m.tone = l.tone;
			m.name = l.name;
			m.text = l.text;
			return m;
		});
		const p = this.s.playing;
		for (const b of old) if (!used.has(b) && p && b.versions.some((t) => t.id === p.takeId)) this.s.stopPlayback();
		chat.bubbles = next;
		this.setNames(chat, speakers);
		if (chat.kind === 'mine' && chat.title === 'New chat' && next[0]) chat.title = summarise(next[0].text);
		this.say(`Script applied: ${next.length} lines.`);
	}

	addLines(chat: Chat, lines: ScriptLine[], speakers: ParsedSpeaker[], replace: boolean) {
		if (replace) {
			this.stopIfPlaying(chat);
			chat.bubbles = lines.map((l) => new Bubble(l));
		} else {
			chat.bubbles = [...chat.bubbles, ...lines.map((l) => new Bubble(l))];
		}
		if (replace || chat.bubbles.length === lines.length) this.setNames(chat, speakers);
		if (chat.title === 'New chat' && lines[0]) chat.title = summarise(lines[0].text);
		this.say(`${replace ? 'Replaced the thread with' : 'Added'} ${lines.length} lines.`);
	}

	// ── seeds ────────────────────────────────────────────────────────────────

	toggleLock() {
		const s = this.s;
		if (s.seedLocked) s.seedLocked = false;
		else s.lockSeed();
		this.say(s.seedLocked ? `Seed locked at ${s.seed}. New lines reuse it.` : 'Seed unlocked. Every line gets a fresh random seed.');
	}

	/** ⚿ on a take: lock to this take's seed (or unlock when it already is). */
	lockTake(t: LineTake) {
		const s = this.s;
		if (s.seedLocked && s.seed === t.seed) {
			s.seedLocked = false;
			this.say('Seed unlocked.');
		} else {
			s.lockSeed(t.seed);
			this.say(`Seed locked at ${t.seed}, this take's seed.`);
		}
	}

	/**
	 * Restore a take's text, voice, tone, steps and seed (lock on, single take). A single-take original
	 * comes back as it was; a best-of-N winner comes back close but not identical, because the fast q8
	 * kernels round differently when they generate N candidates at once than one at a time.
	 */
	recreate(chat: Chat, t: LineTake) {
		const s = this.s;
		if (chat.kind !== 'library') chat.draft = t.text;
		s.voice = t.voice;
		s.tone = t.tone;
		s.steps = t.steps;
		s.bestOf = 1;
		s.lockSeed(t.seed);
		const close = (t.bestOf ?? 1) > 1 ? ` A best-of-${t.bestOf} take comes back close to the original, not identical.` : '';
		this.say(`Recreate: text, voice, tone, ${STEPS[t.steps].label} quality (single take) and seed ${t.seed} restored. Press Speak.${close}`);
	}

	rememberCustom(text: string) {
		const t = text.trim();
		if (!t) return;
		this.customTones = [t, ...this.customTones.filter((x) => x !== t)].slice(0, 5);
	}

	// ── quick lines preview ──────────────────────────────────────────────────

	async preview(p: Phrase) {
		const s = this.s;
		const done = this.previews[p.id];
		if (done) return this.playTake(done);
		if (!s.ready) return;
		this.gen = { chatId: '', uids: [], mode: 'preview', phraseId: p.id };
		try {
			const take = await s.speak(p.text, { voice: p.voice, tone: { id: p.tone } });
			if (take) this.previews = { ...this.previews, [p.id]: take };
		} finally {
			this.gen = null;
		}
	}

	// ── pre-rendered example clips (playable before downloading weights) ─────

	playingExampleId(): string | null {
		const id = this.s.playing?.takeId;
		if (id === undefined) return null;
		for (const [k, t] of Object.entries(this.exampleTakes)) if (t.id === id) return k;
		return null;
	}

	exampleProgress(id: string): number | null {
		const t = this.exampleTakes[id];
		if (!t || this.s.playing?.takeId !== t.id) return null;
		return Math.min(1, this.pos / Math.max(0.01, t.duration));
	}

	async playExample(ex: ExamplePhrase, url: string) {
		const s = this.s;
		const cached = this.exampleTakes[ex.id];
		if (cached && s.playing?.takeId === cached.id) {
			s.stopPlayback();
			return;
		}
		if (this.exampleLoading === ex.id) {
			this.exampleReq++;
			this.exampleLoading = null;
			return;
		}
		const req = ++this.exampleReq;
		if (cached) {
			this.exampleLoading = null;
			this.say(`Playing example: ${ex.label}`);
			void s.play(cached);
			return;
		}
		this.exampleLoading = ex.id;
		s.stopPlayback();
		// Unlock Web Audio inside the user gesture before the async fetch.
		const resume = s.player.resume();
		try {
			const res = await fetch(url);
			if (!res.ok) throw new Error(`HTTP ${res.status}`);
			const { samples } = decodeWav(await res.arrayBuffer());
			await resume;
			const take: LineTake = {
				kind: 'line',
				id: nextSynth--,
				text: ex.text,
				voice: ex.voice,
				tone: { id: ex.tone },
				seed: 697,
				steps: 16,
				format: 'bf16',
				audio: samples,
				peaks: envelope(samples, 60),
				duration: samples.length / SAMPLE_RATE,
				stats: { patches: 0, cap: 0, stopped: true, seconds: samples.length / SAMPLE_RATE, firstAudioMs: 0, totalMs: 0, prefillMs: 0, msPerPatch: 0 },
				createdAt: Date.now()
			};
			this.exampleTakes = { ...this.exampleTakes, [ex.id]: take };
			if (this.exampleReq === req) {
				this.exampleLoading = null;
				this.say(`Playing example: ${ex.label}`);
				void s.play(take);
			}
		} catch {
			if (this.exampleReq === req) {
				this.exampleLoading = null;
				this.say(`Could not load example: ${ex.label}.`);
			}
		}
	}

	// ── takes list (Details) ─────────────────────────────────────────────────

	takesOf(chat: Chat): { b: Bubble; t: LineTake; line: number; n: number; of: number }[] {
		return chat.bubbles.flatMap((b, line) => b.versions.map((t, n) => ({ b, t, line, n, of: b.versions.length })));
	}

	// ── persistence (text only; audio lives for the session) ─────────────────

	snapshot(): string {
		const lines = (c: Chat) => c.bubbles.map((b) => ({ ...b.line(), ...(b.steps ? { steps: b.steps } : {}) }));
		return JSON.stringify({
			solo: lines(this.solo),
			mine: this.mine.map((c) => ({ id: c.id, title: c.title, names: c.names, lang: c.lang, lines: lines(c) })),
			customTones: this.customTones
		});
	}

	save() {
		try {
			localStorage.setItem(STORE, this.snapshot());
		} catch {
			/* storage full or blocked: nothing to do */
		}
	}

	private restore() {
		try {
			const raw = typeof window !== 'undefined' && typeof localStorage !== 'undefined' ? localStorage.getItem(STORE) : null;
			if (!raw) return;
			const d = JSON.parse(raw) as {
				solo?: (ScriptLine & { steps?: Steps })[];
				mine?: { id: string; title: string; names: Record<Voice, string>; lang?: string; lines: (ScriptLine & { steps?: Steps })[] }[];
				customTones?: string[];
			};
			const build = (ls: (ScriptLine & { steps?: Steps })[] = []) =>
				ls.filter((l) => l && typeof l.text === 'string' && l.text.trim()).map((l) => {
					const b = new Bubble(l);
					if (l.steps === 7 || l.steps === 16) b.steps = l.steps;
					return b;
				});
			this.solo.bubbles = build(d.solo);
			const mine = (d.mine ?? []).map((m) => {
				const c = new Chat(m.id, 'mine', { title: m.title, names: m.names, lang: m.lang });
				c.bubbles = build(m.lines);
				return c;
			});
			this.chats.splice(1, 0, ...mine);
			this.customTones = (d.customTones ?? []).filter((x) => typeof x === 'string').slice(0, 5);
		} catch {
			/* corrupt storage: start fresh */
		}
	}
}
