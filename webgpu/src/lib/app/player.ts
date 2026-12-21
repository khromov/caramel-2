import { SAMPLE_RATE } from './audio';

/**
 * On iOS Safari, pure Web Audio defaults to the 'ambient' audio session, which is muted when the
 * hardware Ring/Silent switch is on. Switching to 'playback' routes it like media elements.
 */
function ensurePlaybackSession(): void {
	if (typeof navigator === 'undefined' || !('audioSession' in navigator)) return;
	try {
		const session = (navigator as Navigator & { audioSession?: { type: string } }).audioSession;
		if (session && session.type !== 'playback') session.type = 'playback';
	} catch {
		/* unsupported or rejected */
	}
}

/**
 * Web Audio output for live streaming (chunks scheduled back to back) and for playing finished
 * takes. Everything goes through `analyser`, so visualisers can draw whatever is playing.
 */
export class Player {
	private ctx: AudioContext | null = null;
	private out: GainNode | null = null;
	analyser: AnalyserNode | null = null;
	private next = 0;
	private sources = new Set<AudioBufferSourceNode>();
	underruns = 0;
	/** Audio-clock time the current live stream started / is scheduled to end. */
	streamStart = 0;
	get streamEnd(): number {
		return this.next;
	}

	private ensure(): AudioContext {
		ensurePlaybackSession();
		if (!this.ctx) {
			this.ctx = new AudioContext({ sampleRate: SAMPLE_RATE });
			this.out = this.ctx.createGain();
			this.analyser = this.ctx.createAnalyser();
			this.analyser.fftSize = 2048;
			this.out.connect(this.analyser);
			this.analyser.connect(this.ctx.destination);
		}
		return this.ctx;
	}

	/** Call from a user gesture (click) before the first sound. */
	async resume(): Promise<void> {
		ensurePlaybackSession();
		const ctx = this.ensure();
		if (ctx.state !== 'running') await ctx.resume();
	}

	get currentTime(): number {
		return this.ctx?.currentTime ?? 0;
	}

	private source(samples: Float32Array, at: number): AudioBufferSourceNode {
		const ctx = this.ensure();
		const buf = ctx.createBuffer(1, samples.length, SAMPLE_RATE);
		buf.copyToChannel(samples as Float32Array<ArrayBuffer>, 0);
		const src = ctx.createBufferSource();
		src.buffer = buf;
		src.connect(this.out!);
		src.start(at);
		this.sources.add(src);
		src.onended = () => this.sources.delete(src);
		return src;
	}

	/** Start a new live stream (stops anything playing). */
	beginStream(): void {
		this.stop();
		this.next = 0;
		this.streamStart = 0;
		this.underruns = 0;
	}

	/** Queue a streamed chunk right after the previous one. */
	push(samples: Float32Array): void {
		const now = this.ensure().currentTime;
		if (this.next < now + 0.02) {
			// First chunk, or generation fell behind playback: restart slightly ahead of now.
			if (this.next > 0) this.underruns++;
			this.next = now + 0.06;
			if (!this.streamStart) this.streamStart = this.next;
		}
		this.source(samples, this.next);
		this.next += samples.length / SAMPLE_RATE;
	}

	/** Leave a gap in the live stream (between conversation lines). */
	pushSilence(seconds: number): void {
		if (this.next > 0) this.next += seconds;
	}

	/** Play a finished buffer from `offset` seconds; resolves when it ends or is stopped. */
	play(samples: Float32Array, offset = 0): Promise<void> {
		this.stop();
		const start = Math.max(0, Math.floor(offset * SAMPLE_RATE));
		if (start >= samples.length) return Promise.resolve();
		const ctx = this.ensure();
		const src = this.source(samples.subarray(start), ctx.currentTime + 0.02);
		return new Promise((resolve) => src.addEventListener('ended', () => resolve()));
	}

	stop(): void {
		for (const s of this.sources) {
			s.onended = null;
			try {
				s.stop();
			} catch {
				/* not started */
			}
			s.dispatchEvent(new Event('ended'));
		}
		this.sources.clear();
	}

	/** Current output level 0..1 (for meters); 0 when silent. */
	level(): number {
		if (!this.analyser) return 0;
		const a = new Float32Array(this.analyser.fftSize);
		this.analyser.getFloatTimeDomainData(a);
		let s = 0;
		for (const v of a) s += v * v;
		return Math.min(1, Math.sqrt(s / a.length) * 4);
	}
}
