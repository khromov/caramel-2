import { encodeWav } from '../caramel/wav';

export const SAMPLE_RATE = 48000;
export type AudioFormat = 'wav' | 'mp3';

/** Downsampled peak envelope in [0, 1] for drawing a waveform. */
export function envelope(samples: Float32Array, points = 200): number[] {
	const out = new Array<number>(points).fill(0);
	if (!samples.length) return out;
	const per = samples.length / points;
	for (let i = 0; i < points; i++) {
		let m = 0;
		const end = Math.min(samples.length, Math.floor((i + 1) * per));
		for (let j = Math.floor(i * per); j < end; j++) m = Math.max(m, Math.abs(samples[j]));
		out[i] = Math.min(1, m);
	}
	return out;
}

/** RMS level of a chunk, for live meters. */
export function level(samples: Float32Array): number {
	let s = 0;
	for (let i = 0; i < samples.length; i++) s += samples[i] * samples[i];
	return Math.min(1, Math.sqrt(s / Math.max(1, samples.length)) * 4);
}

export function concat(parts: Float32Array[], gapSeconds = 0): Float32Array {
	const gap = Math.round(gapSeconds * SAMPLE_RATE);
	const n = parts.reduce((a, p) => a + p.length, 0) + gap * Math.max(0, parts.length - 1);
	const out = new Float32Array(n);
	let o = 0;
	parts.forEach((p, i) => {
		out.set(p, o);
		o += p.length + (i < parts.length - 1 ? gap : 0);
	});
	return out;
}

export function wavBlob(samples: Float32Array): Blob {
	return new Blob([encodeWav(samples, SAMPLE_RATE) as Uint8Array<ArrayBuffer>], { type: 'audio/wav' });
}

/** MP3 via LAME compiled to WebAssembly (133 KB, loaded the first time it is needed). */
export async function mp3Blob(samples: Float32Array, bitrate: 96 | 128 | 192 = 128): Promise<Blob> {
	const [{ createEncoder }, { default: wasmUrl }] = await Promise.all([
		import('wasm-media-encoders'),
		import('wasm-media-encoders/wasm/mp3?url')
	]);
	const enc = await createEncoder('audio/mpeg', wasmUrl);
	enc.configure({ channels: 1, sampleRate: SAMPLE_RATE, bitrate });
	const parts: Uint8Array<ArrayBuffer>[] = [];
	const block = SAMPLE_RATE; // encode a second at a time; the encoder reuses its output buffer
	for (let i = 0; i < samples.length; i += block) parts.push(enc.encode([samples.subarray(i, i + block)]).slice());
	parts.push(enc.finalize().slice());
	return new Blob(parts, { type: 'audio/mpeg' });
}

export async function audioBlob(samples: Float32Array, format: AudioFormat): Promise<Blob> {
	return format === 'mp3' ? mp3Blob(samples) : wavBlob(samples);
}

export function saveBlob(blob: Blob, filename: string): void {
	const url = URL.createObjectURL(blob);
	const a = document.createElement('a');
	a.href = url;
	a.download = filename;
	a.click();
	setTimeout(() => URL.revokeObjectURL(url), 10_000);
}
