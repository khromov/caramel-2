function ensurePlaybackSession(): void {
	if (typeof navigator === 'undefined' || !('audioSession' in navigator)) return;
	try {
		const session = (navigator as Navigator & { audioSession?: { type: string } }).audioSession;
		if (session && session.type !== 'playback') session.type = 'playback';
	} catch {
		/* unsupported or rejected */
	}
}

/** Plays streamed chunks back to back with Web Audio. */
export class StreamPlayer {
	private ctx: AudioContext;
	private next = 0;
	private sources: AudioBufferSourceNode[] = [];
	underruns = 0;

	constructor(sampleRate = 48000) {
		ensurePlaybackSession();
		this.ctx = new AudioContext({ sampleRate });
	}

	async resume(): Promise<void> {
		ensurePlaybackSession();
		if (this.ctx.state !== 'running') await this.ctx.resume();
	}

	/** Restart the timeline (call before each line). */
	reset(): void {
		this.stop();
		this.next = 0;
		this.underruns = 0;
	}

	push(samples: Float32Array): void {
		const buf = this.ctx.createBuffer(1, samples.length, this.ctx.sampleRate);
		buf.copyToChannel(samples as Float32Array<ArrayBuffer>, 0);
		const src = this.ctx.createBufferSource();
		src.buffer = buf;
		src.connect(this.ctx.destination);
		const now = this.ctx.currentTime;
		if (this.next < now + 0.02) {
			// First chunk, or generation fell behind playback: start a little ahead of now.
			if (this.next > 0) this.underruns++;
			this.next = now + 0.06;
		}
		src.start(this.next);
		this.next += buf.duration;
		this.sources.push(src);
		src.onended = () => (this.sources = this.sources.filter((s) => s !== src));
	}

	stop(): void {
		for (const s of this.sources) s.stop();
		this.sources = [];
	}
}
