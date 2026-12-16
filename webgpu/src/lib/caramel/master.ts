/**
 * Port of caramel._master_audio (float64, like numpy), minus the ffmpeg Opus round trip:
 * 72 Hz Butterworth high-pass, +1 dB presence peak at 2.7 kHz, single-gain normalisation to
 * -16 LUFS (pyloudnorm's BS.1770-4 meter) with a smoothed true-peak limiter at -1.35 dBFS.
 */

type Biquad = { b: [number, number, number]; a: [number, number, number] };

/** scipy.signal.lfilter for a biquad (direct form II transposed), normalised by a0. */
function biquad(x: Float64Array, { b, a }: Biquad): Float64Array {
	const [b0, b1, b2] = b.map((v) => v / a[0]);
	const [, a1, a2] = a.map((v) => v / a[0]);
	const y = new Float64Array(x.length);
	let z1 = 0;
	let z2 = 0;
	for (let n = 0; n < x.length; n++) {
		const xn = x[n];
		const yn = b0 * xn + z1;
		z1 = b1 * xn - a1 * yn + z2;
		z2 = b2 * xn - a2 * yn;
		y[n] = yn;
	}
	return y;
}

/** signal.butter(2, fc, 'highpass', fs=rate, output='sos'): one section via bilinear zpk. */
function butterHighpass2(fc: number, rate: number): Biquad {
	const fs = 2.0;
	const wn = (2 * fc) / rate;
	const warped = 2 * fs * Math.tan((Math.PI * wn) / fs);
	// Analog prototype poles -exp(+-j pi/4); high-pass transform p -> wo / p.
	const pr = -Math.SQRT1_2;
	const pi = Math.SQRT1_2;
	const den = pr * pr + pi * pi;
	const hr = (warped * pr) / den; // wo / (pr + j pi) = wo (pr - j pi) / |p|^2
	const hi = (-warped * pi) / den;
	const kHp = 1 / (pr * pr + pi * pi);
	// Bilinear: p_z = (4 + p) / (4 - p) for p = hr +- j hi.
	const fs2 = 2 * fs;
	const nr = fs2 + hr, dr = fs2 - hr;
	const dd = dr * dr + hi * hi;
	const zr = (nr * dr - hi * hi) / dd;
	const zi = (hi * dr + nr * hi) / dd;
	const kz = (kHp * fs2 * fs2) / dd;
	return { b: [kz, -2 * kz, kz], a: [1, -2 * zr, zr * zr + zi * zi] };
}

/** RBJ biquads as pyloudnorm's IIRfilter builds them. */
function rbj(type: 'high_shelf' | 'high_pass', G: number, Q: number, fc: number, rate: number): Biquad {
	const A = 10 ** (G / 40.0);
	const w0 = 2.0 * Math.PI * (fc / rate);
	const alpha = Math.sin(w0) / (2.0 * Q);
	const c = Math.cos(w0);
	if (type === 'high_shelf') {
		return {
			b: [A * (A + 1 + (A - 1) * c + 2 * Math.sqrt(A) * alpha), -2 * A * (A - 1 + (A + 1) * c), A * (A + 1 + (A - 1) * c - 2 * Math.sqrt(A) * alpha)],
			a: [A + 1 - (A - 1) * c + 2 * Math.sqrt(A) * alpha, 2 * (A - 1 - (A + 1) * c), A + 1 - (A - 1) * c - 2 * Math.sqrt(A) * alpha]
		};
	}
	return { b: [(1 + c) / 2, -(1 + c), (1 + c) / 2], a: [1 + alpha, -2 * c, 1 - alpha] };
}

/** numpy.round: half to even. */
function roundHalfEven(v: number): number {
	const r = Math.round(v);
	return Math.abs(v % 1) === 0.5 && r % 2 !== 0 ? r - 1 : r;
}

/** pyloudnorm.Meter(rate).integrated_loudness for mono float64 audio. */
export function integratedLoudness(data: Float64Array, rate: number): number {
	const x = biquad(biquad(data, rbj('high_shelf', 4.0, 1 / Math.SQRT2, 1500.0, rate)), rbj('high_pass', 0.0, 0.5, 38.0, rate));
	const Tg = 0.4;
	const step = 1.0 - 0.75;
	const T = x.length / rate;
	const nBlocks = roundHalfEven((T - Tg) / (Tg * step)) + 1;
	const z = new Float64Array(nBlocks);
	const lj = new Float64Array(nBlocks);
	for (let j = 0; j < nBlocks; j++) {
		const lo = Math.trunc(Tg * (j * step) * rate);
		const hi = Math.trunc(Tg * (j * step + 1) * rate);
		let s = 0;
		for (let i = lo; i < Math.min(hi, x.length); i++) s += x[i] * x[i];
		z[j] = (1.0 / (Tg * rate)) * s;
		lj[j] = -0.691 + 10.0 * Math.log10(z[j]);
	}
	const mean = (idx: number[]) => (idx.length ? idx.reduce((a, j) => a + z[j], 0) / idx.length : NaN);
	const abs = [...lj.keys()].filter((j) => lj[j] >= -70.0);
	const gammaR = -0.691 + 10.0 * Math.log10(mean(abs)) - 10.0;
	const rel = [...lj.keys()].filter((j) => lj[j] > gammaR && lj[j] > -70.0);
	const zAvg = mean(rel);
	return -0.691 + 10.0 * Math.log10(Number.isNaN(zAvg) ? 0 : zAvg);
}

function padTo(x: Float64Array, n: number): Float64Array {
	if (x.length >= n) return x;
	const out = new Float64Array(n);
	out.set(x);
	return out;
}

/** scipy.ndimage.minimum_filter1d(x, 45, origin=10, mode='nearest'): window [i-32, i+12]. */
function minFilter(x: Float64Array, left = 32, right = 12): Float64Array {
	const out = new Float64Array(x.length);
	const last = x.length - 1;
	for (let i = 0; i < x.length; i++) {
		let m = Infinity;
		for (let k = i - left; k <= i + right; k++) m = Math.min(m, x[Math.min(last, Math.max(0, k))]);
		out[i] = m;
	}
	return out;
}

/** scipy.ndimage.gaussian_filter1d(x, sigma, truncate, mode='nearest'). */
function gaussianFilter(x: Float64Array, sigma: number, truncate: number): Float64Array {
	const radius = Math.trunc(truncate * sigma + 0.5);
	const w = Array.from({ length: 2 * radius + 1 }, (_, i) => Math.exp((-0.5 / (sigma * sigma)) * (i - radius) ** 2));
	const sum = w.reduce((a, b) => a + b, 0);
	const out = new Float64Array(x.length);
	const last = x.length - 1;
	for (let i = 0; i < x.length; i++) {
		let s = 0;
		for (let k = 0; k < w.length; k++) s += (w[k] / sum) * x[Math.min(last, Math.max(0, i + k - radius))];
		out[i] = s;
	}
	return out;
}

export function masterAudio(audio: Float32Array, rate = 48000, targetLufs = -16.0): Float32Array {
	const x = Float64Array.from(audio);
	let peakIn = 0;
	for (const v of x) peakIn = Math.max(peakIn, Math.abs(v));
	if (peakIn < 0.001) return Float32Array.from(x);

	let y = biquad(x, butterHighpass2(72, rate));
	const w = (2.0 * Math.PI * 2700.0) / rate;
	const A = 10.0 ** (1.0 / 40.0);
	const alpha = Math.sin(w) / 1.6;
	const mid = -2.0 * Math.cos(w);
	y = biquad(y, { b: [1.0 + alpha * A, mid, 1.0 - alpha * A], a: [1.0 + alpha / A, mid, 1.0 - alpha / A] });

	const minLen = Math.round(rate * 0.4);
	const before = integratedLoudness(padTo(y, minLen), rate);
	let gain = Number.isFinite(before) && before > -55.0 ? Math.min(24.0, targetLufs - before) : 0.0;
	const size = Math.trunc(rate / 1000);
	const peaks = new Float64Array(Math.ceil(y.length / size));
	for (let i = 0; i < y.length; i++) peaks[(i / size) | 0] = Math.max(peaks[(i / size) | 0], Math.abs(y[i]));
	const ceiling = 10.0 ** (-1.35 / 20.0);
	let out = y;
	for (let it = 0; it < 3; it++) {
		const factor = 10.0 ** (gain / 20.0);
		const trim = peaks.map((p) => Math.min(0.0, 20.0 * Math.log10(ceiling / Math.max(p * factor, 1e-9))));
		let needsLimit = false;
		for (let i = 0; i < trim.length; i++) {
			if (trim[i] < 0.0) {
				needsLimit = true;
				break;
			}
		}
		if (needsLimit) {
			const smooth = gaussianFilter(minFilter(trim), 4, 2.5);
			out = new Float64Array(y.length);
			const lastIdx = smooth.length - 1;
			for (let i = 0; i < y.length; i++) {
				const pos = i / size;
				const k = Math.floor(pos);
				const env = k >= lastIdx ? smooth[lastIdx] : smooth[k] + (smooth[k + 1] - smooth[k]) * (pos - k);
				out[i] = y[i] * 10.0 ** ((gain + env) / 20.0);
			}
		} else {
			out = y.map((v) => v * factor);
		}
		const after = integratedLoudness(padTo(out, minLen), rate);
		if (!Number.isFinite(after) || !Number.isFinite(before) || before <= -55.0 || gain >= 24.0 || targetLufs - after < 0.06) break;
		gain = Math.min(24.0, gain + targetLufs - after);
	}
	let peak = 0;
	for (const v of out) peak = Math.max(peak, Math.abs(v));
	const scale = peak > ceiling ? ceiling / peak : 1;
	return Float32Array.from(out, (v) => v * scale);
}
