/** PCM WAV (mono) from float samples in [-1, 1]; 24-bit by default, like caramel.py. */
export function encodeWav(samples: Float32Array, sampleRate: number, bits: 16 | 24 = 24): Uint8Array {
	const n = samples.length;
	const bytes = bits / 8;
	const buf = new ArrayBuffer(44 + n * bytes);
	const v = new DataView(buf);
	const str = (o: number, s: string) => [...s].forEach((c, i) => v.setUint8(o + i, c.charCodeAt(0)));
	str(0, 'RIFF');
	v.setUint32(4, 36 + n * bytes, true);
	str(8, 'WAVE');
	str(12, 'fmt ');
	v.setUint32(16, 16, true);
	v.setUint16(20, 1, true);
	v.setUint16(22, 1, true);
	v.setUint32(24, sampleRate, true);
	v.setUint32(28, sampleRate * bytes, true);
	v.setUint16(32, bytes, true);
	v.setUint16(34, bits, true);
	str(36, 'data');
	v.setUint32(40, n * bytes, true);
	const half = 1 << (bits - 1);
	const max = half - 1;
	for (let i = 0; i < n; i++) {
		const s = Math.max(-1, Math.min(1, samples[i]));
		const q = Math.max(-half, Math.min(max, Math.round(s * half)));
		const o = 44 + i * bytes;
		if (bits === 16) v.setInt16(o, q, true);
		else {
			v.setUint8(o, q & 0xff);
			v.setUint8(o + 1, (q >> 8) & 0xff);
			v.setUint8(o + 2, (q >> 16) & 0xff);
		}
	}
	return new Uint8Array(buf);
}
