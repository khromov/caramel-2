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

/** Decode a PCM (16- or 24-bit) or IEEE float (32-bit) WAV into mono float samples in [-1, 1]. */
export function decodeWav(buf: ArrayBuffer): { samples: Float32Array; sampleRate: number } {
	const v = new DataView(buf);
	const u8 = new Uint8Array(buf);
	const tag = (o: number) => String.fromCharCode(u8[o], u8[o + 1], u8[o + 2], u8[o + 3]);
	if (buf.byteLength < 44 || tag(0) !== 'RIFF' || tag(8) !== 'WAVE') throw new Error('Invalid WAV header');

	let format = 0;
	let channels = 0;
	let sampleRate = 0;
	let bits = 0;
	let dataOff = -1;
	let dataLen = 0;

	let off = 12;
	while (off + 8 <= buf.byteLength) {
		const id = tag(off);
		const size = v.getUint32(off + 4, true);
		const body = off + 8;
		if (body + size > buf.byteLength) break;
		if (id === 'fmt ' && size >= 16) {
			format = v.getUint16(body, true);
			channels = v.getUint16(body + 2, true);
			sampleRate = v.getUint32(body + 4, true);
			bits = v.getUint16(body + 14, true);
		} else if (id === 'data') {
			dataOff = body;
			dataLen = size;
		}
		off = body + size + (size & 1);
	}

	if (dataOff < 0 || !channels || !sampleRate) throw new Error('Incomplete WAV file');
	const bps = bits / 8;
	const frames = Math.floor(dataLen / (bps * channels));
	const out = new Float32Array(frames);

	if (format === 1 && bits === 16) {
		for (let i = 0; i < frames; i++) {
			let sum = 0;
			for (let c = 0; c < channels; c++) sum += v.getInt16(dataOff + (i * channels + c) * 2, true) / 32768;
			out[i] = sum / channels;
		}
	} else if (format === 1 && bits === 24) {
		for (let i = 0; i < frames; i++) {
			let sum = 0;
			for (let c = 0; c < channels; c++) {
				const o = dataOff + (i * channels + c) * 3;
				const u = u8[o] | (u8[o + 1] << 8) | (u8[o + 2] << 16);
				sum += (u >= 0x800000 ? u - 0x1000000 : u) / 8388608;
			}
			out[i] = sum / channels;
		}
	} else if (format === 3 && bits === 32) {
		for (let i = 0; i < frames; i++) {
			let sum = 0;
			for (let c = 0; c < channels; c++) sum += v.getFloat32(dataOff + (i * channels + c) * 4, true);
			out[i] = sum / channels;
		}
	} else {
		throw new Error(`Unsupported WAV format: ${format} (${bits}-bit)`);
	}

	return { samples: out, sampleRate };
}
