/**
 * Crate's UI state on top of the shared Studio core: which view is open, the remix drawer, the
 * play-after-download queue, conversation drafts (lines ⇄ script text), download speed and the
 * live chunk track. All behaviour (generation, seeds, takes, export) stays in the core.
 */
import { getContext, setContext } from 'svelte';
import { SvelteMap, SvelteSet } from 'svelte/reactivity';
import { FORMATS, type ConversationTake, type LineTake, type LiveState, type Status, type Studio, type Take } from '../../../lib/app/studio.svelte';
import { CONVERSATIONS, PHRASES, type LibraryConversation, type Phrase } from '../../../lib/app/library';
import { formatScript, parseScript, type ScriptLine, type Voice } from '../../../lib/app/script';
import type { Tone, ToneId } from '../../../lib/app/tones';
import type { HubProgress } from '../../../lib/caramel/hub';
import { fmtSec, otherVoice, quote, sameTone, VOICE_LABEL } from './util';

export const NO_GPU =
	"This browser can't run Caramel-2 (no WebGPU). You can still browse and write; try desktop Chrome or Edge to listen.";
export const EXPERIMENTAL_TIP = 'Caramel-2 is trained on English only; other languages may sound wrong.';

export type View =
	| { name: 'discover'; category: string | null }
	| { name: 'conversations'; scope: 'library' | 'yours' }
	| { name: 'draft'; id: string }
	| { name: 'takes' };

export interface Row extends ScriptLine {
	key: string;
	/** Seed this line keeps when it is re-rendered (set from a rendered take). */
	lockedSeed?: number;
}

export interface Draft {
	id: string;
	title: string;
	/** Library conversation this was copied from. */
	sourceId?: string;
	category?: string;
	lang?: string;
	rows: Row[];
	/** Shown under Yours (edited, rendered or created by you). */
	saved: boolean;
	mode: 'lines' | 'text';
	/** Script text while in Text mode (regenerated from the rows when entering it). */
	text: string;
	/** Speaker name → voice, passed to parseScript so swaps survive re-parsing. */
	mapping: Record<string, Voice>;
	/** Custom tones the user confirmed ("Use as custom"). */
	accepted: string[];
	/** The conversation take and which rows its lines came from. */
	render: { takeId: number; keys: string[] } | null;
	failed: string | null;
	createdAt: number;
}

export interface Sheet {
	tab: 'paste' | 'blank' | 'library';
	text: string;
	title: string;
	mapping: Record<string, Voice>;
	accepted: string[];
}

interface Queued {
	label: string;
	key: string;
	run: () => void;
}

const FEMALE_WORD = /^(she|her|female|woman|f)$/i;
const MALE_WORD = /^(he|him|male|man|m)$/i;
const isVoiceWord = (name: string | undefined): boolean => !!name && (FEMALE_WORD.test(name) || MALE_WORD.test(name));
const matchesVoice = (name: string | undefined, v: Voice) => !!name && (v === 'female' ? FEMALE_WORD : MALE_WORD).test(name);
export const SCRIPT_NAMES: Record<Voice, string> = { female: 'She', male: 'He' };

export const SAMPLE_SCRIPT = `Anna: Wait, hold on... you actually got the apartment?
Ben (happy): I did. <p:500> I, um... I still can't believe it.
  And honestly, the rent is fine.
Anna [grumpy]: Fine? Fine how?
Ben (thinking): Well... it's a little bit far from everything.`;

const PHRASE_BY_ID = new Map(PHRASES.map((p) => [p.id, p]));

export class Crate {
	readonly studio: Studio;

	/* navigation and filters */
	view = $state<View>({ name: 'discover', category: null });
	lang = $state('en');
	query = $state('');
	layout = $state<'grid' | 'list'>('grid');
	sort = $state<'library' | 'short' | 'long'>('library');
	theme = $state<'dark' | 'light'>('dark');
	banner = $state(true);
	checked = $state(false);

	/* remix drawer */
	drawer = $state(false);
	text = $state('');
	source = $state<{ phraseId: string; category: string; lang: string } | null>(null);
	focusRemix = $state(0);

	/* dialogs and feedback */
	dialog = $state(false);
	sheet = $state<Sheet | null>(null);
	queued = $state<Queued | null>(null);
	toasts = $state<{ id: number; text: string; tone: 'info' | 'error' | 'ok' }[]>([]);
	said = $state('');

	/* generation bookkeeping */
	activeId = $state<string | null>(null);
	interrupted = $state<string | null>(null);
	renderingKeys = $state<string[]>([]);
	currentId = $state<number | null>(null);
	loadFailed = $state(false);
	loadStartedAt = 0;

	/* takes */
	starred = new SvelteSet<number>();
	phraseTakes = new SvelteMap<string, number>();
	drafts = $state<Draft[]>([]);

	/* live meters (updated from requestAnimationFrame by the page) */
	pos = $state(0);
	now = $state(0);
	meter = $state.raw<number[]>(new Array(12).fill(0));
	liveTrack = $state.raw<{ startedAt: number; lineIndex: number; chunks: number[]; lineSecs: number[]; lineChunks: number[][] } | null>(null);

	/* download speed */
	rate = $state(0);

	/**
	 * Generation runs faster than real time, so streamed audio keeps playing after speak()
	 * resolves; the core reports neither `live` nor `playing` then. Track that tail here.
	 */
	tail = $state.raw<{ takeId: number; lineIndex?: number; start: number; duration: number } | null>(null);
	private jobAudioStart: number | null = null;
	/** Line index of the latest live update (kept after `live` clears, to mark a failed line). */
	private lastLine = 0;
	private tailTimer: ReturnType<typeof setTimeout> | undefined;

	private pending: Promise<unknown> | null = null;
	private cancelled = false;
	private lastLive: LiveState | null = null;
	private prevStatus: Status = 'idle';
	private samples: { t: number; b: number }[] = [];
	private uid = 0;
	private toastId = 0;
	private lastPct = -1;

	constructor(studio: Studio) {
		this.studio = studio;
	}

	/* ---------------- feedback ---------------- */

	toast(text: string, tone: 'info' | 'error' | 'ok' = 'info', ms = 4200): void {
		const id = ++this.toastId;
		this.toasts = [...this.toasts.slice(-2), { id, text, tone }];
		setTimeout(() => (this.toasts = this.toasts.filter((t) => t.id !== id)), ms);
	}

	announce(msg: string): void {
		// Alternate a zero-width space so repeating a message is still announced.
		this.said = this.said.endsWith('\u200b') ? msg : `${msg}\u200b`;
	}

	/* ---------------- model lifecycle ---------------- */

	onStatus(s: Status): void {
		const prev = this.prevStatus;
		this.prevStatus = s;
		if (s === prev) return;
		const studio = this.studio;
		if (s === 'loading') {
			this.loadFailed = false;
			this.loadStartedAt = performance.now();
			this.lastPct = -1;
		}
		if (s === 'ready' && prev === 'loading') {
			const short = FORMATS[studio.loadedFormat ?? studio.format].short;
			const q = this.queued;
			this.queued = null;
			this.banner = false;
			if (q) {
				this.toast(`Voice ready, playing “${q.label}”`, 'ok');
				this.announce(`Voice ready. Playing ${q.label}`);
				q.run();
			} else {
				this.toast(`Voice ready · ${short}. Loaded in ${fmtSec((performance.now() - this.loadStartedAt) / 1000)}`, 'ok');
				this.announce(`Voice ready, ${short} format`);
			}
		}
		if (s === 'idle' && prev === 'loading') {
			if (this.queued) this.toast('Download cancelled. Nothing will play until the voice is downloaded.');
			this.queued = null;
			this.announce('Download cancelled');
		}
		if (s === 'error') {
			this.loadFailed = prev === 'loading';
			if (this.activeId) this.interrupted = this.activeId;
			this.announce(this.loadFailed ? `Download stopped: ${studio.error}` : 'The GPU reset. Your text and takes are safe.');
		}
	}

	onProgress(p: HubProgress | null): void {
		if (!p || p.phase !== 'download') {
			this.samples = [];
			if (!p) this.rate = 0;
			if (p?.phase === 'gpu' && this.lastPct !== 101) {
				this.lastPct = 101;
				this.announce('Loading the voice from this browser');
			}
			return;
		}
		const now = performance.now();
		const last = this.samples[this.samples.length - 1];
		if (last && p.loaded < last.b) this.samples = [];
		this.samples.push({ t: now, b: p.loaded });
		while (this.samples.length > 2 && now - this.samples[0].t > 4000) this.samples.shift();
		const a = this.samples[0];
		const z = this.samples[this.samples.length - 1];
		if (z.t - a.t > 200) this.rate = (z.b - a.b) / ((z.t - a.t) / 1000);
		const pct = Math.floor((10 * p.loaded) / p.total) * 10;
		if (pct !== this.lastPct) {
			this.lastPct = pct;
			this.announce(`Downloading the voice: ${pct} percent`);
		}
	}

	/** True when the voice can be used now; otherwise queue `run` and start the download flow. */
	needVoice(label: string, key: string, run: () => void): boolean {
		const s = this.studio;
		if (s.ready || s.busy) return true;
		if (!s.hasWebGPU) {
			this.toast(NO_GPU, 'error', 6000);
			return false;
		}
		this.queued = { label, key, run };
		if (s.status === 'idle') this.dialog = true;
		else if (s.status === 'error') void s.load(s.format);
		else this.toast(`Queued: “${label}” plays when the voice is ready`);
		return false;
	}

	isQueued(key: string): boolean {
		return this.queued?.key === key;
	}

	/* ---------------- generation ---------------- */

	/** Run one generation job; stops whatever else is generating first. */
	private async exec<T>(key: string, fn: () => Promise<T | null>): Promise<T | null> {
		if (this.studio.busy || this.pending) {
			this.studio.stop();
			await this.pending?.catch(() => {});
		}
		if (!this.studio.ready) return null;
		this.cancelled = false;
		this.activeId = key;
		this.clearTail();
		this.jobAudioStart = null;
		if (this.interrupted === key) this.interrupted = null;
		const p = fn();
		this.pending = p;
		try {
			const r = await p;
			if (this.studio.status === 'error') this.interrupted = key;
			else if (r === null && this.studio.error && !this.cancelled) this.toast(this.studio.error, 'error', 6000);
			return r;
		} finally {
			if (this.pending === p) {
				this.pending = null;
				this.activeId = null;
			}
		}
	}

	stop(): void {
		this.cancelled = true;
		this.clearTail();
		this.studio.stop();
	}

	/** Called with a finished take whose audio was streamed while it was made. */
	private streamed(take: Take, lineIndex?: number): void {
		if (!this.studio.playWhileGenerating || this.cancelled || this.jobAudioStart === null || this.studio.status === 'error') return;
		const duration = lineIndex !== undefined && take.kind === 'conversation' ? take.lines[lineIndex].duration : take.duration;
		const left = this.jobAudioStart + duration * 1000 - performance.now();
		if (left < 120) return;
		this.tail = { takeId: take.id, lineIndex, start: this.jobAudioStart, duration };
		clearTimeout(this.tailTimer);
		this.tailTimer = setTimeout(() => (this.tail = null), left);
	}

	private clearTail(): void {
		clearTimeout(this.tailTimer);
		this.tail = null;
	}

	/** What is audible: a finished take playing, or the tail of a streamed one. */
	get playingNow(): { takeId: number; lineIndex?: number; duration: number } | null {
		return this.studio.playing ?? this.tail;
	}

	/** Seconds into whatever is audible. */
	position(): number {
		if (this.studio.playing) return this.studio.playbackPosition();
		return this.tail ? Math.max(0, (performance.now() - this.tail.start) / 1000) : 0;
	}

	isActive(key: string): boolean {
		return this.activeId === key;
	}

	takeById(id: number | null | undefined): Take | null {
		if (id == null) return null;
		return this.studio.takes.find((t) => t.id === id) ?? null;
	}

	get current(): Take | null {
		const s = this.studio;
		return this.takeById(this.playingNow?.takeId ?? this.currentId) ?? s.takes[0] ?? null;
	}

	isPlaying(take: Take | null, lineIndex?: number): boolean {
		const p = this.playingNow;
		return !!take && !!p && p.takeId === take.id && p.lineIndex === lineIndex;
	}

	async togglePlay(take: Take, lineIndex?: number): Promise<void> {
		if (this.isPlaying(take, lineIndex)) {
			this.clearTail();
			this.studio.stopPlayback();
			return;
		}
		if (this.studio.busy) this.stop();
		this.clearTail();
		this.currentId = take.id;
		await this.studio.play(take, lineIndex);
	}

	/* phrases */

	phrase(id: string): Phrase | undefined {
		return PHRASE_BY_ID.get(id);
	}

	takeForPhrase(id: string): LineTake | null {
		const t = this.takeById(this.phraseTakes.get(id));
		return t?.kind === 'line' ? t : null;
	}

	async preview(p: Phrase): Promise<void> {
		const key = `phrase:${p.id}`;
		if (this.isActive(key)) return this.stop();
		const existing = this.takeForPhrase(p.id);
		if (existing) return this.togglePlay(existing);
		if (!this.needVoice(quote(p.text, 34), key, () => void this.preview(p))) return;
		const t = await this.exec(key, () => this.studio.speak(p.text, { voice: p.voice, tone: { id: p.tone } }));
		if (t) {
			this.phraseTakes.set(p.id, t.id);
			this.currentId = t.id;
			this.streamed(t);
			this.announce(`Take ${t.id} ready, ${t.duration.toFixed(1)} seconds`);
		}
	}

	/* remix */

	openRemix(p?: Phrase): void {
		if (p) {
			this.text = p.text;
			this.studio.voice = p.voice;
			this.studio.tone = { id: p.tone };
			this.source = { phraseId: p.id, category: p.category, lang: p.lang };
		}
		this.drawer = true;
		this.focusRemix++;
	}

	blankRemix(): void {
		this.text = '';
		this.source = null;
		this.drawer = true;
		this.focusRemix++;
	}

	async speakRemix(): Promise<void> {
		if (this.isActive('remix')) return this.stop();
		if (!this.text.trim()) {
			this.toast('Type a line first, or pick one from the library.');
			this.focusRemix++;
			return;
		}
		if (!this.needVoice(quote(this.text, 34), 'remix', () => void this.speakRemix())) return;
		const t = await this.exec('remix', () => this.studio.speak(this.text));
		if (t) this.doneLine(t);
	}

	/** Fresh seed, then speak right away; a locked seed moves to the new one. */
	async newTake(): Promise<void> {
		if (!this.text.trim()) {
			this.toast('Type a line first, or pick one from the library.');
			return;
		}
		if (!this.needVoice(quote(this.text, 34), 'remix', () => void this.newTake())) return;
		const seed = this.studio.newSeed();
		const t = await this.exec('remix', () => this.studio.speak(this.text, { seed }));
		if (t) this.doneLine(t);
	}

	/** Roll a seed to use next, and lock it (rolling only matters if the next take uses it). */
	rollSeed(): void {
		this.studio.newSeed();
		this.studio.seedLocked = true;
		this.announce(`Seed ${this.studio.seed}, locked`);
	}

	toggleLock(): void {
		this.studio.seedLocked = !this.studio.seedLocked;
		this.announce(this.studio.seedLocked ? `Seed ${this.studio.seed} locked` : 'Seed unlocked: every take gets a new seed');
	}

	private doneLine(t: LineTake): void {
		this.currentId = t.id;
		this.streamed(t);
		this.announce(`Take ${t.id} ready, ${t.duration.toFixed(1)} seconds, seed ${t.seed}`);
	}

	async retake(take: LineTake): Promise<void> {
		const key = `take:${take.id}`;
		if (this.isActive(key)) return this.stop();
		if (!this.needVoice(quote(take.text, 34), key, () => void this.retake(take))) return;
		const t = await this.exec(key, () => this.studio.retake(take));
		if (t) this.doneLine(t);
	}

	recreate(take: LineTake): void {
		this.text = take.text;
		this.studio.voice = take.voice;
		this.studio.tone = take.tone.id === 'custom' ? { id: 'custom', text: take.tone.text } : { id: take.tone.id };
		this.studio.steps = take.steps;
		this.studio.lockSeed(take.seed);
		this.source = null;
		this.drawer = true;
		this.focusRemix++;
		this.toast(`Recreated take #${take.id}: seed ${take.seed} is locked`, 'ok');
	}

	lockTakeSeed(seed: number): void {
		this.studio.lockSeed(seed);
		this.toast(`Seed ${seed} locked. Every take now reuses it.`, 'ok');
		this.announce(`Seed ${seed} locked`);
	}

	removeTake(take: Take): void {
		this.studio.removeTake(take);
		this.starred.delete(take.id);
		for (const [k, v] of this.phraseTakes) if (v === take.id) this.phraseTakes.delete(k);
		for (const d of this.drafts) if (d.render?.takeId === take.id) d.render = null;
		if (this.currentId === take.id) this.currentId = null;
	}

	/* ---------------- conversations ---------------- */

	newKey(): string {
		return `r${++this.uid}`;
	}

	draft(id: string): Draft | undefined {
		return this.drafts.find((d) => d.id === id);
	}

	createDraft(lines: ScriptLine[], o: { title: string; sourceId?: string; category?: string; lang?: string; saved?: boolean }): Draft {
		const d: Draft = {
			id: `d${++this.uid}`,
			title: o.title,
			sourceId: o.sourceId,
			category: o.category,
			lang: o.lang,
			rows: lines.map((l) => this.row(l)),
			saved: o.saved ?? false,
			mode: 'lines',
			text: '',
			mapping: {},
			accepted: [],
			render: null,
			failed: null,
			createdAt: Date.now()
		};
		d.mapping = mappingOf(d.rows);
		this.drafts.push(d);
		return this.drafts[this.drafts.length - 1];
	}

	private row(l: ScriptLine): Row {
		const tone: Tone = l.tone.id === 'custom' ? { id: 'custom', text: l.tone.text } : { id: l.tone.id };
		const name = matchesVoice(l.name, l.speaker) ? undefined : l.name;
		return { key: this.newKey(), speaker: l.speaker, tone, text: l.text, ...(name && { name }) };
	}

	/** The working copy of a library conversation (one per library item until you edit it). */
	libraryDraft(c: LibraryConversation, create = true): Draft | undefined {
		return (
			this.drafts.find((d) => d.sourceId === c.id && !d.saved) ??
			(create ? this.createDraft(c.lines, { title: c.title, sourceId: c.id, category: c.category, lang: c.lang }) : undefined)
		);
	}

	openDraft(d: Draft): void {
		this.view = { name: 'draft', id: d.id };
		if (typeof window !== 'undefined' && window.innerWidth < 1200) this.drawer = false;
	}

	openLibrary(c: LibraryConversation): void {
		const d = this.libraryDraft(c)!;
		this.openDraft(d);
	}

	/** Cover ▶: play the rendered copy, or render it (which plays as it goes). */
	async playLibrary(c: LibraryConversation): Promise<void> {
		const d = this.libraryDraft(c)!;
		const t = this.draftTake(d);
		if (t && this.fresh(d)) return this.togglePlay(t);
		return this.renderDraft(d);
	}

	nameOf(d: Draft, r: Row): string {
		return r.name ?? this.voiceName(d, r.speaker);
	}

	/** Display name for a voice in this conversation: the first named speaker using it. */
	voiceName(d: Draft, v: Voice): string {
		return d.rows.find((r) => r.speaker === v && r.name)?.name ?? VOICE_LABEL[v];
	}

	touch(d: Draft): void {
		d.saved = true;
	}

	switchSpeaker(d: Draft, r: Row): void {
		const v = otherVoice(r.speaker);
		const name = d.rows.find((x) => x !== r && x.speaker === v && x.name)?.name;
		r.speaker = v;
		if (name) r.name = name;
		else delete r.name;
		d.mapping = mappingOf(d.rows);
		this.syncText(d);
		this.touch(d);
	}

	swapVoices(d: Draft): void {
		const words = d.rows.some((r) => isVoiceWord(r.name)) || d.rows.some((r) => !r.name);
		d.mapping = Object.fromEntries(Object.entries(d.mapping).map(([k, v]) => [k, otherVoice(v)]));
		if (d.mode === 'text' && !words) {
			// Named speakers only: keep the text as typed and re-parse with the swapped mapping.
			this.setText(d, d.text);
		} else {
			for (const r of d.rows) {
				r.speaker = otherVoice(r.speaker);
				if (isVoiceWord(r.name)) delete r.name;
			}
			this.syncText(d);
		}
		this.touch(d);
		this.announce('Voices swapped');
	}

	setSpeakerVoice(d: Draft, name: string, v: Voice): void {
		d.mapping = { ...d.mapping, [name]: v };
		if (d.mode === 'text') this.setText(d, d.text);
		else for (const r of d.rows) if ((r.name ?? '') === name) r.speaker = v;
		this.touch(d);
	}

	setMode(d: Draft, mode: 'lines' | 'text'): void {
		if (mode === d.mode) return;
		if (mode === 'text') {
			d.mapping = mappingOf(d.rows);
			d.text = formatScript($state.snapshot(d.rows) as ScriptLine[], SCRIPT_NAMES);
		}
		d.mode = mode;
	}

	/** Text view edit: re-parse into rows (keys kept by position, so renders stay mapped). */
	setText(d: Draft, text: string): void {
		d.text = text;
		const parsed = parseScript(text, d.mapping);
		d.rows = parsed.lines.map((l, i) => {
			const r = this.row(l);
			const old = d.rows[i];
			if (old) {
				r.key = old.key;
				if (old.lockedSeed !== undefined) r.lockedSeed = old.lockedSeed;
			}
			return r;
		});
		this.touch(d);
	}

	/** In Text mode, rewrite the script from the rows (after a structural change). */
	syncText(d: Draft): void {
		if (d.mode === 'text') d.text = formatScript($state.snapshot(d.rows) as ScriptLine[], SCRIPT_NAMES);
	}

	acceptCustom(d: Draft | Sheet, tone: string): void {
		if (!d.accepted.includes(tone)) d.accepted = [...d.accepted, tone];
	}

	/** Replace an unknown (custom) tone with a preset, in the rows and in the script text. */
	pickPreset(d: Draft, tone: string, preset: ToneId): void {
		for (const r of d.rows) if (r.tone.id === 'custom' && r.tone.text.trim() === tone) r.tone = { id: preset };
		if (d.mode === 'text') d.text = replaceTone(d.text, tone, preset);
		this.touch(d);
	}

	addRow(d: Draft): Row {
		const last = d.rows[d.rows.length - 1];
		const speaker = last ? otherVoice(last.speaker) : 'female';
		const name = d.rows.find((r) => r.speaker === speaker && r.name)?.name;
		d.rows.push({ key: this.newKey(), speaker, tone: { id: 'normal' }, text: '', ...(name && { name }) });
		this.syncText(d);
		this.touch(d);
		return d.rows[d.rows.length - 1];
	}

	deleteRow(d: Draft, r: Row): void {
		d.rows = d.rows.filter((x) => x.key !== r.key);
		this.syncText(d);
		this.touch(d);
	}

	moveRow(d: Draft, from: number, to: number): void {
		if (to < 0 || to >= d.rows.length || from === to) return;
		const rows = d.rows.slice();
		const [r] = rows.splice(from, 1);
		rows.splice(to, 0, r);
		d.rows = rows;
		this.syncText(d);
		this.touch(d);
		this.announce(`Moved line to position ${to + 1}`);
	}

	draftTake(d: Draft): ConversationTake | null {
		const t = d.render ? this.takeById(d.render.takeId) : null;
		return t?.kind === 'conversation' ? t : null;
	}

	/** Index of a row's line in the rendered take, or -1. */
	takeIndex(d: Draft, r: Row): number {
		return this.draftTake(d) ? (d.render?.keys.indexOf(r.key) ?? -1) : -1;
	}

	/** Has this row changed since it was rendered? */
	edited(d: Draft, r: Row): boolean {
		const t = this.draftTake(d);
		const i = this.takeIndex(d, r);
		if (!t || i < 0) return false;
		const l = t.lines[i].line;
		return l.text !== r.text || l.speaker !== r.speaker || !sameTone(l.tone, r.tone);
	}

	/** Rendered take matches the rows' order and count (lines may still be edited). */
	sameShape(d: Draft): boolean {
		const t = this.draftTake(d);
		if (!t || !d.render) return false;
		const keys = d.rows.filter((r) => r.text.trim()).map((r) => r.key);
		return keys.length === d.render.keys.length && keys.every((k, i) => k === d.render!.keys[i]);
	}

	/** The take holds only the first lines (the render was stopped or the GPU was lost). */
	partial(d: Draft): boolean {
		const t = this.draftTake(d);
		if (!t || !d.render) return false;
		const keys = d.rows.filter((r) => r.text.trim()).map((r) => r.key);
		return d.render.keys.length < keys.length && d.render.keys.every((k, i) => k === keys[i]);
	}

	fresh(d: Draft): boolean {
		return this.sameShape(d) && !d.rows.some((r) => this.edited(d, r));
	}

	async renderDraft(d: Draft): Promise<void> {
		const key = `draft:${d.id}`;
		if (this.isActive(key)) return this.stop();
		const rows = d.rows.filter((r) => r.text.trim());
		if (!rows.length) {
			this.toast('Add a line with some text first.');
			return;
		}
		if (!this.needVoice(d.title, key, () => void this.renderDraft(d))) return;
		const lines = $state.snapshot(rows) as Row[];
		const keys = lines.map((r) => r.key);
		d.failed = null;
		this.touch(d);
		// Keys are set inside the job, so a render this one replaces can't clear them.
		const t = await this.exec(key, () => {
			this.renderingKeys = keys;
			this.lastLine = 0;
			return this.studio.renderConversation(
				lines.map(({ speaker, tone, text, name }) => ({ speaker, tone, text, ...(name && { name }) })),
				{ title: d.title }
			);
		});
		const at = this.lastLine;
		if (this.renderingKeys === keys) this.renderingKeys = [];
		if (t) {
			d.render = { takeId: t.id, keys: lines.slice(0, t.lines.length).map((r) => r.key) };
			this.currentId = t.id;
			this.streamed(t);
			this.announce(`${d.title} rendered: ${t.lines.length} lines, ${t.duration.toFixed(0)} seconds`);
		}
		// GPU lost mid-render: mark the line that didn't finish (the take may hold the lines before it).
		if (this.studio.status === 'error' && (!t || t.lines.length < lines.length)) d.failed = lines[t ? t.lines.length : at]?.key ?? null;
	}

	/** Re-make edited lines of a rendered conversation, one by one. */
	async updateEdited(d: Draft): Promise<void> {
		const key = `draft:${d.id}`;
		if (this.isActive(key)) return this.stop();
		if (!this.needVoice(d.title, key, () => void this.updateEdited(d))) return;
		const todo = d.rows.filter((r) => this.edited(d, r));
		let mine: string[] = [];
		await this.exec(key, async () => {
			let last: ConversationTake | null = null;
			for (const r of todo) {
				const take = this.draftTake(d);
				const i = this.takeIndex(d, r);
				if (!take || i < 0 || this.cancelled) break;
				this.renderingKeys = mine = [r.key];
				last = await this.studio.regenerateLine(take, i, {
					text: r.text,
					tone: $state.snapshot(r.tone) as Tone,
					speaker: r.speaker,
					...(r.lockedSeed !== undefined && { seed: r.lockedSeed })
				});
				if (!last) {
					if (this.studio.status === 'error') d.failed = r.key;
					break;
				}
			}
			return last;
		});
		if (this.renderingKeys === mine) this.renderingKeys = [];
	}

	/** ⟳ on a row: a new take of that line (new seed; a locked line seed moves to it). */
	async regenerateRow(d: Draft, r: Row): Promise<void> {
		const key = `row:${d.id}:${r.key}`;
		if (this.isActive(key)) return this.stop();
		const take = this.draftTake(d);
		const i = this.takeIndex(d, r);
		if (!take || i < 0) return this.renderDraft(d);
		if (!this.needVoice(quote(r.text, 34), key, () => void this.regenerateRow(d, r))) return;
		d.failed = null;
		const t = await this.exec(key, () =>
			this.studio.regenerateLine(take, i, { text: r.text, tone: $state.snapshot(r.tone) as Tone, speaker: r.speaker })
		);
		if (t) {
			if (r.lockedSeed !== undefined) r.lockedSeed = t.lines[i].seed;
			this.currentId = t.id;
			this.streamed(t, i);
			this.announce(`Line ${i + 1} re-made with seed ${t.lines[i].seed}`);
		} else if (this.studio.status === 'error') d.failed = r.key;
	}

	toggleRowSeed(d: Draft, r: Row): void {
		const t = this.draftTake(d);
		const i = this.takeIndex(d, r);
		if (r.lockedSeed !== undefined) {
			delete r.lockedSeed;
			this.toast('Line seed unlocked');
		} else if (t && i >= 0) {
			r.lockedSeed = t.lines[i].seed;
			this.toast(`Line keeps seed ${r.lockedSeed} when you edit and update it`, 'ok');
		}
	}

	/** Row → rendering / queued / done state while a render runs. */
	rowLive(d: Draft, r: Row): 'rendering' | 'queued' | 'done' | null {
		const id = this.activeId;
		if (!id) return null;
		if (id === `row:${d.id}:${r.key}`) return 'rendering';
		if (id !== `draft:${d.id}`) return null;
		const i = this.renderingKeys.indexOf(r.key);
		if (i < 0) return null;
		const at = this.studio.live?.kind === 'conversation' ? (this.renderingKeys.length === 1 ? 0 : this.studio.live.lineIndex) : 0;
		return i < at ? 'done' : i === at ? 'rendering' : 'queued';
	}

	get yours(): Draft[] {
		return this.drafts.filter((d) => d.saved).sort((a, b) => b.createdAt - a.createdAt);
	}

	/* ---------------- new conversation sheet ---------------- */

	openSheet(tab: Sheet['tab'] = 'paste'): void {
		this.sheet = { tab, text: '', title: '', mapping: {}, accepted: [] };
	}

	createFromSheet(): void {
		const s = this.sheet;
		if (!s) return;
		const parsed = parseScript(s.text, s.mapping);
		if (!parsed.lines.length) return;
		const title = s.title.trim() || summarise(parsed.lines[0].text);
		const d = this.createDraft(parsed.lines, { title, saved: true });
		d.mapping = { ...mappingOf(d.rows), ...s.mapping };
		d.accepted = [...s.accepted];
		this.sheet = null;
		this.openDraft(d);
		this.announce(`Created ${title} with ${d.rows.length} lines`);
	}

	createBlank(): void {
		const d = this.createDraft(
			[
				{ speaker: 'female', tone: { id: 'normal' }, text: '' },
				{ speaker: 'male', tone: { id: 'normal' }, text: '' }
			],
			{ title: 'Untitled conversation', saved: true }
		);
		this.sheet = null;
		this.openDraft(d);
	}

	copyLibrary(c: LibraryConversation): void {
		const d = this.createDraft(c.lines, { title: `${c.title} (copy)`, sourceId: c.id, category: c.category, lang: c.lang, saved: true });
		this.sheet = null;
		this.openDraft(d);
	}

	/* ---------------- live tracking ---------------- */

	trackLive(l: LiveState | null): void {
		const prev = this.lastLive;
		this.lastLive = l;
		if (!l) {
			this.liveTrack = null;
			return;
		}
		let chunks = this.liveTrack?.chunks ?? [];
		let lineSecs = this.liveTrack?.lineSecs ?? [];
		let lineChunks = this.liveTrack?.lineChunks ?? [];
		this.lastLine = l.lineIndex;
		if (this.jobAudioStart === null && l.firstAudioMs !== null) this.jobAudioStart = l.startedAt + l.firstAudioMs + 60;
		const fresh = !prev || prev.startedAt !== l.startedAt;
		if (fresh) {
			if (prev && l.kind === 'conversation' && l.lineIndex === prev.lineIndex + 1) {
				lineSecs = lineSecs.slice();
				lineSecs[prev.lineIndex] = prev.seconds;
				lineChunks = lineChunks.slice();
				lineChunks[prev.lineIndex] = chunks;
			} else if (!prev || l.lineIndex === 0) {
				lineSecs = [];
				lineChunks = [];
			}
			chunks = l.seconds > 0 ? [l.level] : [];
		} else if (prev && l.seconds > prev.seconds) chunks = [...chunks, l.level];
		this.liveTrack = { startedAt: l.startedAt, lineIndex: l.lineIndex, chunks, lineSecs, lineChunks };
	}

	/** Title for whatever is generating right now. */
	get liveTitle(): string {
		const id = this.activeId ?? '';
		if (id.startsWith('phrase:')) return `“${quote(this.phrase(id.slice(7))?.text ?? '', 60)}”`;
		if (id === 'remix') return `“${quote(this.text, 60)}”`;
		if (id.startsWith('take:')) {
			const t = this.takeById(Number(id.slice(5)));
			return t?.kind === 'line' ? `“${quote(t.text, 60)}”` : 'New take';
		}
		if (id.startsWith('draft:') || id.startsWith('row:')) {
			const d = this.draft(id.split(':')[1]);
			return d?.title ?? 'Conversation';
		}
		return 'Generating';
	}
}

function mappingOf(rows: Row[]): Record<string, Voice> {
	const m: Record<string, Voice> = {};
	for (const r of rows) if (r.name && !(r.name in m)) m[r.name] = r.speaker;
	return m;
}

function escapeRe(s: string): string {
	return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** `Name (grumpy):` → `Name (happy):` for every line using that tone. */
export function replaceTone(text: string, tone: string, preset: string): string {
	const re = new RegExp(`([([]\\s*)${escapeRe(tone)}(\\s*[)\\]])(?=\\s*:)`, 'gi');
	return text.replace(re, `$1${preset}$2`);
}

function summarise(text: string): string {
	const words = text.replace(/<p:\d+>/g, '').split(/\s+/).filter(Boolean);
	return words.slice(0, 5).join(' ') + (words.length > 5 ? '…' : '');
}

export const LIBRARY_BY_ID = new Map(CONVERSATIONS.map((c) => [c.id, c]));

const KEY = Symbol('crate');
export const setCrate = (c: Crate) => setContext(KEY, c);
export const getCrate = (): Crate => getContext(KEY);
