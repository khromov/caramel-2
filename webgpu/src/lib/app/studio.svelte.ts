/**
 * Studio: the app state every UI concept shares. Loading the model, settings (voice, tone,
 * steps, seed lock), one-off lines, conversations, takes, playback and export. Reactive via
 * Svelte 5 runes, so components can read fields directly and call methods.
 *
 *   const studio = createStudio();        // ?mock in the URL gives a GPU-free stand-in
 *   onMount(() => studio.init());
 *   await studio.load();                   // studio.recommended by default (int8 unless memory is low)
 *   await studio.speak('Hey, um... hi.');  // random take unless studio.seedLocked
 */
import { masterAudio } from '../caramel/master';
import type { SpeakEvent, SpeakRequest, SpeakStats } from '../caramel/engine';
import { loadEngine, cachedBytes, clearCache, FILES, totalBytes, uniqueCachedBytes, type HubProgress } from '../caramel/hub';
import { audioBlob, concat, envelope, level, saveBlob, SAMPLE_RATE, type AudioFormat } from './audio';
import { MockEngine } from './mock';
import { Player } from './player';
import { randomSeed } from './seed';
import { toneLabel, toneRequest, type Tone } from './tones';
import type { ScriptLine, Voice } from './script';

export type Format = 'bf16' | 'q8' | 'q4_k_m' | 'q4_k_s';
/** Display order: int8 first, then smaller, then the original. */
export const FORMAT_ORDER: readonly Format[] = ['q8', 'q4_k_m', 'q4_k_s', 'bf16'];
export type Steps = 7 | 16;
export type BestOf = 1 | 4;
export type Status = 'idle' | 'loading' | 'ready' | 'busy' | 'error';

export interface FormatInfo {
	label: string;
	short: string;
	/** Precision as people know it: int8, Q4_K_M, ... */
	tag: string;
	/** GPU memory once loaded (WebGPU on desktop, f16 vocoder); generating adds ~70 MB. */
	gpu: string;
	/** A few words on what it trades. */
	desc: string;
}

export const FORMATS: Record<Format, FormatInfo> = {
	q8: { label: 'Fast (int8)', short: 'Fast', tag: 'int8', gpu: '~1.15 GB', desc: 'Near-original' },
	q4_k_m: { label: 'Balanced (Q4_K_M)', short: 'Balanced', tag: 'Q4_K_M', gpu: '~0.85 GB', desc: 'Less memory, close to int8' },
	q4_k_s: { label: 'Compact (Q4_K_S)', short: 'Compact', tag: 'Q4_K_S', gpu: '~0.6 GB', desc: 'Least memory, more drift' },
	bf16: { label: 'Reference (bf16)', short: 'Reference', tag: 'bf16', gpu: '~2.0 GB', desc: 'Original weights' }
};

/**
 * Devices that report this little RAM (`navigator.deviceMemory` ≤ 2 GiB, e.g. 2 GB phones) make one
 * take per line by default: best of 4 is several times slower there and close to the memory limit.
 */
export function isLowMemory(deviceMemoryGB?: number): boolean {
	return typeof deviceMemoryGB === 'number' && deviceMemoryGB > 0 && deviceMemoryGB <= 2;
}

/** Shown wherever the low-memory single-take default applies. */
export const LOW_MEMORY_NOTE = 'Low memory on this device, so I make one take per line instead of the best of 4. Takes can be slightly worse.';

/**
 * iPhone and iPad browsers (all WebKit). They report no `deviceMemory`, and Safari caps a tab at
 * about 1.5 GiB including GPU memory: on an iPhone SE int8 leaves almost no headroom, while
 * Balanced fits comfortably and is faster there. iPadOS sends a Mac user agent, so a "Mac" with
 * touch points counts too; real Macs report none and keep the normal default.
 */
export function isAppleMobile(userAgent: string, platform: string, maxTouchPoints: number): boolean {
	return /iPhone|iPad|iPod/.test(userAgent) || (/Mac/.test(platform) && maxTouchPoints > 1);
}

/**
 * The format to offer first on this device. `navigator.deviceMemory` (Chromium only) reports RAM
 * as the nearest power of two in GiB, capped at 8: a 6 GB phone (≈5.5 GiB usable) reports 4.
 * 4 or more, or a browser that doesn't report it, gets int8; 2 → Q4_K_M; 1 or less → Q4_K_S.
 * iPhones and iPads get Q4_K_M (see isAppleMobile). The 4-bit/3-bit layers are slower than int8 on
 * some phones (a Pixel 6a), so elsewhere the smaller formats are only the default where int8 may
 * not fit.
 */
export function recommendedFormat(deviceMemoryGB?: number, appleMobile = false): Format {
	if (appleMobile) return 'q4_k_m';
	if (typeof deviceMemoryGB !== 'number' || !(deviceMemoryGB > 0)) return 'q8';
	if (deviceMemoryGB <= 1) return 'q4_k_s';
	if (deviceMemoryGB <= 2) return 'q4_k_m';
	return 'q8';
}

const emptyCached = (): Record<Format, number> =>
	Object.fromEntries(FORMAT_ORDER.map((f) => [f, 0])) as Record<Format, number>;

/** Quality presets (flow steps under the hood: 7 like caramel.py streaming, 16 like its files). */
export const STEPS: Record<Steps, { label: string; note: string }> = {
	7: { label: 'Live', note: 'Fastest. Plays while it is being made when Best of 4 is off.' },
	16: { label: 'Best', note: 'Higher detail. On slower GPUs a line plays once it is finished.' }
};

export interface LineTake {
	kind: 'line';
	id: number;
	text: string;
	voice: Voice;
	tone: Tone;
	seed: number;
	steps: Steps;
	bestOf?: BestOf;
	format: Format;
	/** Mastered audio (caramel.py's file mastering), 48 kHz mono. */
	audio: Float32Array;
	peaks: number[];
	duration: number;
	stats: SpeakStats;
	createdAt: number;
}

export interface RenderedLine {
	line: ScriptLine;
	seed: number;
	audio: Float32Array;
	peaks: number[];
	duration: number;
	/** Start time of this line in the conversation's audio, seconds. */
	start: number;
	stats: SpeakStats;
}

export interface ConversationTake {
	kind: 'conversation';
	id: number;
	title: string;
	lines: RenderedLine[];
	gapMs: number;
	steps: Steps;
	bestOf?: BestOf;
	format: Format;
	audio: Float32Array;
	peaks: number[];
	duration: number;
	createdAt: number;
}

export type Take = LineTake | ConversationTake;

export interface LiveState {
	kind: 'line' | 'conversation';
	/** Seconds of audio made so far (current line for conversations). */
	seconds: number;
	/** Level of the latest chunk, 0..1, and a short history for meters. */
	level: number;
	levels: number[];
	firstAudioMs: number | null;
	lineIndex: number;
	lineCount: number;
	seed: number;
	bestOf: BestOf;
	/** Candidates finished so far when bestOf > 1. */
	finishedTakes?: number;
	startedAt: number;
	/**
	 * What the speakers are doing while generating: `live` streams as it is made; `held` means
	 * this GPU is slower than real time here (or best-of-4 is picking the cleanest take), so the
	 * line plays once it is finished; `deciding` is the first moments of the first line before the
	 * speed is known; `off` when playWhileGenerating is false.
	 */
	playback: PlaybackMode;
}

export type PlaybackMode = 'live' | 'held' | 'deciding' | 'off';

/** Stream live only when generation runs at least this much faster than real time. */
const LIVE_MIN_SPEED = 1.1;

/**
 * Decides, per generation job, whether audio is streamed to the speakers as it is made or held
 * until the job is finished (so a GPU slower than real time doesn't stutter).
 */
class StreamPolicy {
	mode: PlaybackMode;
	/** Seconds of the job's audio (including conversation gaps) already handed to the player. */
	pushed = 0;
	private pending: Float32Array[] = [];
	private lastT = 0;
	private firstOfLine = true;
	private player: Player;

	constructor(player: Player, enabled: boolean, knownSpeed: number | undefined, hold = false) {
		this.player = player;
		this.mode = !enabled ? 'off' : hold ? 'held' : knownSpeed === undefined ? 'deciding' : knownSpeed >= LIVE_MIN_SPEED ? 'live' : 'held';
	}

	/** Call when a line starts generating (its first chunk also includes the prefill). */
	beginLine(): void {
		this.lastT = performance.now();
		this.firstOfLine = true;
	}

	chunk(samples: Float32Array): void {
		const now = performance.now();
		const rate = samples.length / SAMPLE_RATE / Math.max(0.001, (now - this.lastT) / 1000);
		const first = this.firstOfLine;
		this.lastT = now;
		this.firstOfLine = false;
		if (this.mode === 'deciding') {
			this.pending.push(samples);
			// A first chunk that beats real time even with the prefill proves the GPU keeps up;
			// otherwise the second chunk (steady state) decides.
			if (rate >= LIVE_MIN_SPEED || this.pending.length >= 2) {
				this.mode = rate >= LIVE_MIN_SPEED ? 'live' : 'held';
				if (this.mode === 'live') for (const p of this.pending.splice(0)) this.push(p);
			}
		} else if (this.mode === 'live') {
			this.push(samples);
			// Falling behind mid-stream: stop feeding the speakers; the rest plays when finished.
			if (!first && rate < 1 && this.player.streamEnd - this.player.currentTime < 0.25) this.mode = 'held';
		}
	}

	gap(seconds: number): void {
		if (this.mode === 'live') {
			this.player.pushSilence(seconds);
			this.pushed += seconds;
		}
	}

	private push(samples: Float32Array): void {
		this.player.push(samples);
		this.pushed += samples.length / SAMPLE_RATE;
	}
}

export interface PlayingState {
	takeId: number;
	/** Set when a single conversation line is playing. */
	lineIndex?: number;
	startedAt: number;
	duration: number;
}

interface EngineLike {
	stream(req: SpeakRequest): AsyncGenerator<SpeakEvent>;
	destroy(): void;
	label: string;
	lost: Promise<string>;
}

const VOICE_ID: Record<Voice, string> = { female: 'caramel-2-female', male: 'caramel-2-male' };
const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'take';

export class Studio {
	readonly mock: boolean;
	readonly player = new Player();

	hasWebGPU = $state(true);
	status = $state<Status>('idle');
	error = $state('');
	/** Weight format to load (and the one loaded, once ready). */
	format = $state<Format>('q8');
	/** Default for this device (see recommendedFormat); set by init(). */
	recommended = $state<Format>('q8');
	/** Little RAM on this device (see isLowMemory): one take per line by default. Set by init(). */
	lowMemory = $state(false);
	loadedFormat = $state<Format | null>(null);
	progress = $state<HubProgress | null>(null);
	gpuName = $state('');
	/** Bytes of each format already cached in this browser. */
	cached = $state<Record<Format, number>>(emptyCached());
	/** Deduplicated total bytes cached across all formats (shared files counted once). */
	cachedTotalBytes = $state(0);

	voice = $state<Voice>('female');
	tone = $state<Tone>({ id: 'normal' });
	steps = $state<Steps>(7);
	/** Candidates generated in parallel per line (4 picks the cleanest; 1 streams single takes). */
	bestOf = $state<BestOf>(4);
	/** Seed of the last (or next, when locked) take. */
	seed = $state(697);
	/** When false, every generation draws a new random seed. */
	seedLocked = $state(false);
	playWhileGenerating = $state(true);
	/** Silence between conversation lines. */
	gapMs = $state(300);

	live = $state.raw<LiveState | null>(null);
	/** Measured generation speed (audio seconds per second) by `format:steps`; > 1 is faster than real time. */
	speeds = $state<Record<string, number>>({});
	takes = $state.raw<Take[]>([]);
	playing = $state.raw<PlayingState | null>(null);

	private engine: EngineLike | null = null;
	private abort: AbortController | null = null;
	private loadAbort: AbortController | null = null;
	private loadPromise: Promise<void> | null = null;
	private playbackTimer: ReturnType<typeof setTimeout> | null = null;
	private requestSeq = 0;
	private playSeq = 0;
	private nextId = 1;

	constructor(opts: { mock?: boolean } = {}) {
		this.mock = !!opts.mock;
	}

	get ready(): boolean {
		return this.status === 'ready';
	}
	get busy(): boolean {
		return this.status === 'busy';
	}
	totalBytes(format: Format = this.format): number {
		return totalBytes(format);
	}
	/** Bytes still to download for `format` (0 when cached). */
	downloadBytes(format: Format = this.format): number {
		return Math.max(0, totalBytes(format) - this.cached[format]);
	}

	/** Detect WebGPU and what is cached. Call once from onMount. */
	async init(): Promise<void> {
		this.hasWebGPU = this.mock || (typeof navigator !== 'undefined' && 'gpu' in navigator);
		const mem = typeof navigator !== 'undefined' ? (navigator as Navigator & { deviceMemory?: number }).deviceMemory : undefined;
		const appleMobile =
			typeof navigator !== 'undefined' && isAppleMobile(navigator.userAgent ?? '', navigator.platform ?? '', navigator.maxTouchPoints ?? 0);
		this.recommended = recommendedFormat(mem, appleMobile);
		this.format = this.recommended;
		this.lowMemory = isLowMemory(mem);
		if (this.lowMemory) this.bestOf = 1;
		if (this.mock) return;
		await this.refreshCached();
	}

	private async refreshCached(): Promise<void> {
		if (this.mock) {
			const seen = new Set<string>();
			let total = 0;
			for (const f of FORMAT_ORDER) {
				if (this.cached[f] < totalBytes(f)) continue;
				for (const file of Object.values(FILES[f])) {
					const key = `${file.repo}@${file.revision}/${file.name}`;
					if (!seen.has(key)) {
						seen.add(key);
						total += file.size;
					}
				}
			}
			this.cachedTotalBytes = total;
			return;
		}
		const [entries, total] = await Promise.all([
			Promise.all(FORMAT_ORDER.map(async (f) => [f, await cachedBytes(f)] as const)),
			uniqueCachedBytes()
		]);
		this.cached = Object.fromEntries(entries) as Record<Format, number>;
		this.cachedTotalBytes = total;
	}

	/**
	 * Download (first time) and load the model onto the GPU. When switching formats, the loaded
	 * model keeps working through the download and is only released when the new one starts
	 * moving to the GPU, so cancelling a switch during the download keeps the old one.
	 */
	async load(format: Format = this.format): Promise<void> {
		if (this.status === 'loading' || this.status === 'busy') return;
		const job = this.runLoad(format);
		this.loadPromise = job;
		try {
			await job;
		} finally {
			if (this.loadPromise === job) this.loadPromise = null;
		}
	}

	private async runLoad(format: Format): Promise<void> {
		const prev = this.engine ? { engine: this.engine, format: this.loadedFormat, label: this.gpuName } : null;
		let released = false;
		const release = () => {
			if (prev && !released) {
				released = true;
				prev.engine.destroy();
				if (this.engine === prev.engine) this.engine = null;
				this.loadedFormat = null;
			}
		};
		this.format = format;
		this.error = '';
		this.status = 'loading';
		this.progress = { phase: 'download', loaded: 0, total: totalBytes(format) };
		const abort = (this.loadAbort = new AbortController());
		const onProgress = (p: HubProgress) => {
			if (p.phase === 'gpu') release();
			this.progress = p;
		};
		try {
			const engine = this.mock ? await this.mockLoad(format, abort.signal, onProgress) : await this.realLoad(format, abort.signal, onProgress);
			if (abort.signal.aborted) {
				engine.destroy();
				throw new DOMException('Loading cancelled', 'AbortError');
			}
			release();
			this.engine = engine;
			this.engine.lost.then((msg) => {
				if (this.engine !== engine) return;
				this.error = `The GPU stopped responding (${msg}). Load the model again.`;
				this.status = 'error';
				this.engine = null;
				this.loadedFormat = null;
			});
			this.loadedFormat = format;
			this.gpuName = engine.label;
			if (this.mock) this.cached = { ...this.cached, [format]: totalBytes(format) };
			await this.refreshCached();
			this.status = 'ready';
		} catch (e) {
			if (prev && !released) {
				// Still have the previous model: go back to it.
				this.engine = prev.engine;
				this.loadedFormat = prev.format;
				this.format = prev.format ?? this.format;
				this.gpuName = prev.label;
				this.status = 'ready';
				if (!abort.signal.aborted) this.error = e instanceof Error ? e.message : String(e);
			} else if (abort.signal.aborted) {
				this.status = 'idle';
			} else {
				this.error = e instanceof Error ? e.message : String(e);
				this.status = 'error';
			}
			if (!this.mock) await this.refreshCached();
		} finally {
			this.progress = null;
			this.loadAbort = null;
		}
	}

	/** Cancel a download or load in progress (completed files stay cached). */
	cancelLoad(): void {
		this.loadAbort?.abort();
	}

	private async realLoad(format: Format, signal: AbortSignal, onProgress: (p: HubProgress) => void): Promise<EngineLike> {
		const e = await loadEngine({ format, signal, onProgress });
		const info = e.gpu.info;
		return {
			stream: (r) => e.stream(r),
			destroy: () => e.destroy(),
			label: [info.vendor, info.architecture].filter(Boolean).join(' ') || 'GPU',
			lost: e.gpu.device.lost.then((i) => (i.reason === 'destroyed' ? new Promise<string>(() => {}) : i.message))
		};
	}

	private async mockLoad(format: Format, signal: AbortSignal, onProgress: (p: HubProgress) => void): Promise<EngineLike> {
		const total = totalBytes(format);
		const fresh = this.cached[format] < total;
		for (const phase of fresh ? (['download', 'gpu'] as const) : (['gpu'] as const)) {
			for (let i = 1; i <= 20; i++) {
				// Slow enough in the download phase to see progress and try Cancel (about 6 s).
				await new Promise((r) => setTimeout(r, phase === 'download' ? 300 : 40));
				if (signal.aborted) throw new DOMException('Loading cancelled', 'AbortError');
				onProgress({ phase, loaded: (total * i) / 20, total });
			}
		}
		return new MockEngine();
	}

	newSeed(): number {
		this.seed = randomSeed();
		return this.seed;
	}

	lockSeed(seed: number = this.seed): void {
		this.seed = seed;
		this.seedLocked = true;
	}

	private resolveSeed(explicit?: number): number {
		return explicit ?? (this.seedLocked ? this.seed : randomSeed());
	}

	/** Stop generating and stop playback. */
	stop(): void {
		this.abort?.abort();
		this.stopPlayback();
	}

	/**
	 * Run one line through the engine, streaming to the speakers. Returns raw audio + stats,
	 * or null if stopped before any audio.
	 */
	private policy(steps: Steps, bestOf: BestOf = 1): StreamPolicy {
		return new StreamPolicy(this.player, this.playWhileGenerating, this.speeds[`${this.loadedFormat}:${steps}`], bestOf > 1);
	}

	private async run(
		req: SpeakRequest,
		live: Omit<LiveState, 'seconds' | 'level' | 'levels' | 'firstAudioMs' | 'startedAt' | 'playback' | 'finishedTakes'>,
		policy: StreamPolicy
	): Promise<{ raw: Float32Array; stats: SpeakStats } | null> {
		const chunks: Float32Array[] = [];
		let stats: SpeakStats | null = null;
		const startedAt = performance.now();
		policy.beginLine();
		this.live = { ...live, seconds: 0, level: 0, levels: [], firstAudioMs: null, startedAt, playback: policy.mode };
		for await (const ev of this.engine!.stream(req)) {
			if (ev.type === 'progress') {
				const prev: LiveState = this.live!;
				this.live = {
					...prev,
					playback: policy.mode,
					seconds: ev.seconds,
					finishedTakes: ev.finished
				};
			} else if (ev.type === 'audio') {
				chunks.push(ev.samples);
				if (!req.signal?.aborted) policy.chunk(ev.samples);
				const l = level(ev.samples);
				const prev: LiveState = this.live!;
				this.live = {
					...prev,
					playback: policy.mode,
					seconds: live.bestOf > 1 ? ev.samples.length / SAMPLE_RATE : prev.seconds + ev.samples.length / SAMPLE_RATE,
					level: l,
					levels: [...prev.levels.slice(-63), l],
					firstAudioMs: prev.firstAudioMs ?? performance.now() - startedAt
				};
			} else stats = ev.stats;
		}
		if (!chunks.length || !stats) return null;
		if ((req.bestOf ?? 1) === 1) {
			this.speeds = { ...this.speeds, [`${this.loadedFormat}:${req.steps ?? 7}`]: 160 / stats.msPerPatch };
		}
		return { raw: concat(chunks), stats };
	}

	/**
	 * After a job: if it streamed live, report the still-sounding tail as `playing`; if it was
	 * held (slower than real time), play the finished audio, continuing after whatever already
	 * played live.
	 */
	private clearPlaybackTimer(): void {
		if (this.playbackTimer !== null) {
			clearTimeout(this.playbackTimer);
			this.playbackTimer = null;
		}
	}

	private finishPlayback(take: Take, policy: StreamPolicy, aborted: boolean, lineIndex?: number): void {
		if (aborted || policy.mode === 'off') return;
		if (policy.mode === 'live') {
			this.followStream(take, lineIndex);
			return;
		}
		const wait = Math.max(0, this.player.streamEnd - this.player.currentTime);
		const offset = policy.pushed;
		const seq = this.playSeq;
		this.clearPlaybackTimer();
		this.playbackTimer = setTimeout(() => {
			this.playbackTimer = null;
			const stillValid = take.id <= 0 || this.takes.some((t) => t.id === take.id);
			if (seq === this.playSeq && !this.busy && !this.playing && stillValid) {
				void this.play(take, lineIndex, offset);
			}
		}, wait * 1000);
	}

	private async begin(): Promise<AbortSignal> {
		const ticket = ++this.requestSeq;
		while (this.status === 'busy') {
			// A new request replaces the one in progress.
			this.abort?.abort();
			await new Promise((r) => setTimeout(r, 15));
			if (ticket !== this.requestSeq) throw new DOMException('Superseded by newer request', 'AbortError');
		}
		if (ticket !== this.requestSeq) throw new DOMException('Superseded by newer request', 'AbortError');
		if (!this.engine || this.status !== 'ready') throw new Error('Load the model first.');
		this.error = '';
		this.status = 'busy';
		this.abort = new AbortController();
		this.stopPlayback();
		await this.player.resume();
		if (this.abort.signal.aborted || ticket !== this.requestSeq) {
			this.end();
			throw new DOMException('Cancelled', 'AbortError');
		}
		this.player.beginStream();
		return this.abort.signal;
	}

	private end(): void {
		this.live = null;
		this.abort = null;
		if (this.status === 'busy') this.status = 'ready';
	}

	/**
	 * Speak one line. Uses the current voice/tone/steps unless overridden, and a new random
	 * seed unless the seed is locked (or one is passed). The take is added to `takes`.
	 */
	async speak(
		text: string,
		o: { voice?: Voice; tone?: Tone; seed?: number; steps?: Steps; bestOf?: BestOf } = {}
	): Promise<LineTake | null> {
		if (!text.trim()) return null;
		let signal: AbortSignal;
		try {
			signal = await this.begin();
		} catch (e) {
			if ((e as DOMException)?.name !== 'AbortError') this.error = (e as Error).message;
			return null;
		}
		const voice = o.voice ?? this.voice;
		const tone = o.tone ?? this.tone;
		const steps = o.steps ?? this.steps;
		const bestOf = o.bestOf ?? this.bestOf;
		const seed = this.resolveSeed(o.seed);
		const policy = this.policy(steps, bestOf);
		try {
			const r = await this.run(
				{ text, voice: VOICE_ID[voice], ...toneRequest(tone), seed, steps, bestOf, signal },
				{ kind: 'line', lineIndex: 0, lineCount: 1, seed, bestOf },
				policy
			);
			if (!r || signal.aborted) return null;
			const usedSeed = r.stats.seed ?? seed;
			if (!this.seedLocked || o.seed !== undefined) this.seed = usedSeed;
			const audio = masterAudio(r.raw);
			const take: LineTake = {
				kind: 'line',
				id: this.nextId++,
				text,
				voice,
				tone,
				seed: usedSeed,
				steps,
				bestOf,
				format: this.loadedFormat!,
				audio,
				peaks: envelope(audio),
				duration: audio.length / SAMPLE_RATE,
				stats: r.stats,
				createdAt: Date.now()
			};
			this.takes = [take, ...this.takes];
			this.end();
			this.finishPlayback(take, policy, signal.aborted);
			return take;
		} catch (e) {
			this.error = e instanceof Error ? e.message : String(e);
			return null;
		} finally {
			this.end();
		}
	}

	/** Same line, settings and voice as `take`, with a new random seed. */
	retake(take: LineTake): Promise<LineTake | null> {
		return this.speak(take.text, { voice: take.voice, tone: take.tone, steps: take.steps, bestOf: take.bestOf, seed: randomSeed() });
	}

	/**
	 * Make a two-voice conversation: each line is its own take (random seed per line unless the
	 * seed is locked, then seed + line index), mastered, and joined with `gapMs` of silence.
	 */
	async renderConversation(
		lines: ScriptLine[],
		o: {
			title?: string;
			gapMs?: number;
			steps?: Steps;
			bestOf?: BestOf;
			/** Called as each line finishes (index into the non-empty lines). */
			onLine?: (line: RenderedLine, index: number) => void;
			/** Seeds per line (index into the non-empty lines); missing entries follow the usual rule. */
			seeds?: (number | null | undefined)[];
		} = {}
	): Promise<ConversationTake | null> {
		const todo = lines.filter((l) => l.text.trim());
		if (!todo.length) return null;
		let signal: AbortSignal;
		try {
			signal = await this.begin();
		} catch (e) {
			if ((e as DOMException)?.name !== 'AbortError') this.error = (e as Error).message;
			return null;
		}
		const steps = o.steps ?? this.steps;
		const bestOf = o.bestOf ?? this.bestOf;
		const gapMs = o.gapMs ?? this.gapMs;
		const base = this.seedLocked ? this.seed : null;
		const policy = this.policy(steps, bestOf);
		const rendered: RenderedLine[] = [];
		const finish = (): ConversationTake | null => {
			if (!rendered.length) return null;
			const take = this.assemble({
				kind: 'conversation',
				id: this.nextId++,
				title: o.title?.trim() || summarise(todo),
				lines: rendered,
				gapMs,
				steps,
				bestOf,
				format: this.loadedFormat ?? this.format,
				audio: new Float32Array(0),
				peaks: [],
				duration: 0,
				createdAt: Date.now()
			});
			this.takes = [take, ...this.takes];
			this.end();
			// After Stop the streamed audio was cut, so there is nothing more to play.
			this.finishPlayback(take, policy, signal.aborted);
			return take;
		};
		try {
			for (let i = 0; i < todo.length; i++) {
				if (signal.aborted) break;
				const line = todo[i];
				const seed = o.seeds?.[i] ?? (base !== null ? base + i : randomSeed());
				const r = await this.run(
					{ text: line.text, voice: VOICE_ID[line.speaker], ...toneRequest(line.tone), seed, steps, bestOf, signal },
					{ kind: 'conversation', lineIndex: i, lineCount: todo.length, seed, bestOf },
					policy
				);
				if (!r || signal.aborted) break;
				if (i < todo.length - 1) policy.gap(gapMs / 1000);
				const usedSeed = r.stats.seed ?? seed;
				const audio = masterAudio(r.raw);
				const done: RenderedLine = { line, seed: usedSeed, audio, peaks: envelope(audio, 100), duration: audio.length / SAMPLE_RATE, start: 0, stats: r.stats };
				rendered.push(done);
				o.onLine?.(done, i);
			}
			return finish();
		} catch (e) {
			this.error = e instanceof Error ? e.message : String(e);
			// Keep the lines that finished before the failure (e.g. the GPU was reset).
			return finish();
		} finally {
			this.end();
		}
	}

	/**
	 * Build a conversation take from already-rendered lines (e.g. takes picked per line in the
	 * UI) without generating anything, and add it to `takes` if `add` is set.
	 */
	joinLines(lines: RenderedLine[], o: { title?: string; gapMs?: number; add?: boolean } = {}): ConversationTake {
		const take = this.assemble({
			kind: 'conversation',
			id: this.nextId++,
			title: o.title?.trim() || (lines.length ? summarise(lines.map((l) => l.line)) : 'Conversation'),
			lines,
			gapMs: o.gapMs ?? this.gapMs,
			steps: this.steps,
			format: this.loadedFormat ?? this.format,
			audio: new Float32Array(0),
			peaks: [],
			duration: 0,
			createdAt: Date.now()
		});
		if (o.add) this.takes = [take, ...this.takes];
		return take;
	}

	/**
	 * When audio was streamed while generating, the end of it is still sounding after the take
	 * is made: report that stretch as `playing` so the UI can show it (and Stop ends it).
	 */
	private followStream(take: Take, lineIndex?: number): void {
		if (!this.playWhileGenerating) return;
		const p = this.player;
		const left = p.streamEnd - p.currentTime;
		if (!p.streamStart || left < 0.05) return;
		const dur = lineIndex === undefined || take.kind === 'line' ? take.duration : take.lines[lineIndex].duration;
		const state: PlayingState = { takeId: take.id, lineIndex, startedAt: p.streamStart, duration: Math.max(dur, p.streamEnd - p.streamStart) };
		this.playing = state;
		this.clearPlaybackTimer();
		this.playbackTimer = setTimeout(() => {
			this.playbackTimer = null;
			if (this.playing === state) this.playing = null;
		}, left * 1000 + 50);
	}

	/** Join a conversation's lines and recompute timings. */
	private assemble(t: ConversationTake): ConversationTake {
		let at = 0;
		const lines = t.lines.map((l) => {
			const out = { ...l, start: at };
			at += l.duration + t.gapMs / 1000;
			return out;
		});
		const audio = concat(lines.map((l) => l.audio), t.gapMs / 1000);
		return { ...t, lines, audio, peaks: envelope(audio), duration: audio.length / SAMPLE_RATE };
	}

	/**
	 * Re-make one line of a conversation (new random seed by default; text, tone or speaker can
	 * change too). The conversation take is updated in place in `takes` and returned.
	 */
	async regenerateLine(
		take: ConversationTake,
		index: number,
		o: { seed?: number; text?: string; tone?: Tone; speaker?: Voice; steps?: Steps; bestOf?: BestOf } = {}
	): Promise<ConversationTake | null> {
		const old = take.lines[index];
		if (!old) return null;
		const line: ScriptLine = { ...old.line, ...(o.text !== undefined && { text: o.text }), ...(o.tone && { tone: o.tone }), ...(o.speaker && { speaker: o.speaker }) };
		if (!line.text.trim()) return null;
		let signal: AbortSignal;
		try {
			signal = await this.begin();
		} catch (e) {
			if ((e as DOMException)?.name !== 'AbortError') this.error = (e as Error).message;
			return null;
		}
		const seed = o.seed ?? randomSeed();
		const steps = o.steps ?? take.steps;
		const bestOf = o.bestOf ?? this.bestOf;
		const policy = this.policy(steps, bestOf);
		try {
			const r = await this.run(
				{ text: line.text, voice: VOICE_ID[line.speaker], ...toneRequest(line.tone), seed, steps, bestOf, signal },
				{ kind: 'conversation', lineIndex: index, lineCount: take.lines.length, seed, bestOf },
				policy
			);
			if (!r || signal.aborted) return null;
			const usedSeed = r.stats.seed ?? seed;
			if (!this.seedLocked || o.seed !== undefined) this.seed = usedSeed;
			const audio = masterAudio(r.raw);
			const lines = take.lines.slice();
			lines[index] = { line, seed: usedSeed, audio, peaks: envelope(audio, 100), duration: audio.length / SAMPLE_RATE, start: 0, stats: r.stats };
			const updated = this.assemble({ ...take, lines, bestOf });
			this.takes = this.takes.map((t) => (t.id === take.id ? updated : t));
			this.end();
			this.finishPlayback(updated, policy, signal.aborted, index);
			return updated;
		} catch (e) {
			this.error = e instanceof Error ? e.message : String(e);
			return null;
		} finally {
			this.end();
		}
	}

	/** Play a finished take (or one line of a conversation), optionally from `offset` seconds. */
	async play(take: Take, lineIndex?: number, offset = 0): Promise<void> {
		this.clearPlaybackTimer();
		const seq = ++this.playSeq;
		await this.player.resume();
		if (seq !== this.playSeq) return;
		const audio = lineIndex === undefined || take.kind === 'line' ? take.audio : take.lines[lineIndex].audio;
		const duration = audio.length / SAMPLE_RATE;
		const from = Math.max(0, Math.min(offset, duration));
		if (from >= duration) {
			this.stopPlayback();
			return;
		}
		// startedAt is shifted back by the offset so playbackPosition() reads from the take's start.
		const state: PlayingState = { takeId: take.id, lineIndex, startedAt: this.player.currentTime - from, duration };
		this.playing = state;
		try {
			await this.player.play(audio, from);
		} finally {
			if (this.playing === state) this.playing = null;
		}
	}

	stopPlayback(): void {
		this.playSeq++;
		this.clearPlaybackTimer();
		this.player.stop();
		this.playing = null;
	}

	/** Seconds into the current playback (poll from requestAnimationFrame for progress bars). */
	playbackPosition(): number {
		return this.playing ? Math.max(0, this.player.currentTime - this.playing.startedAt) : 0;
	}

	fileName(take: Take, format: AudioFormat, lineIndex?: number): string {
		if (take.kind === 'line') return `caramel-2_${take.voice}_${slug(toneLabel(take.tone))}_${take.seed}.${format}`;
		const base = `caramel-2_${slug(take.title)}`;
		return lineIndex === undefined ? `${base}.${format}` : `${base}_line-${lineIndex + 1}.${format}`;
	}

	/** Save a take (or one conversation line) as WAV (24-bit) or MP3 (128 kbps). */
	async download(take: Take, format: AudioFormat, lineIndex?: number): Promise<void> {
		const audio = lineIndex === undefined || take.kind === 'line' ? take.audio : take.lines[lineIndex].audio;
		saveBlob(await audioBlob(audio, format), this.fileName(take, format, lineIndex));
	}

	removeTake(take: Take): void {
		if (this.playing?.takeId === take.id) this.stopPlayback();
		this.takes = this.takes.filter((t) => t.id !== take.id);
	}

	clearTakes(): void {
		this.stopPlayback();
		this.takes = [];
	}

	/** Delete the downloaded model files from this browser and unload the model. */
	async forgetDownloads(): Promise<void> {
		this.requestSeq++;
		this.cancelLoad();
		this.stop();
		if (this.loadPromise) await this.loadPromise.catch(() => {});
		while (this.status === 'busy') await new Promise((r) => setTimeout(r, 15));
		this.engine?.destroy();
		this.engine = null;
		this.loadedFormat = null;
		this.status = 'idle';
		if (!this.mock) await clearCache();
		this.cached = emptyCached();
		this.cachedTotalBytes = 0;
	}

	destroy(): void {
		this.requestSeq++;
		this.cancelLoad();
		this.stop();
		this.engine?.destroy();
		this.engine = null;
	}
}

function summarise(lines: ScriptLine[]): string {
	const words = lines[0].text.replace(/<p:\d+>/g, '').split(/\s+/).filter(Boolean).slice(0, 6).join(' ');
	return words.length < lines[0].text.length ? `${words}…` : words;
}

/** A Studio for the current page; `?mock` in the URL swaps in the GPU-free mock engine. */
export function createStudio(): Studio {
	const mock = typeof location !== 'undefined' && new URLSearchParams(location.search).has('mock');
	const studio = new Studio({ mock });
	// Dev server only: lets end-to-end checks drive any concept with the real engine.
	if (import.meta.env.DEV && typeof window !== 'undefined') (window as unknown as { __studio: Studio }).__studio = studio;
	return studio;
}
