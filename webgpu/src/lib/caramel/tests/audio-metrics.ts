/** Log-mel spectrogram distance: how different two takes sound, insensitive to phase. */

function fft(re: Float64Array, im: Float64Array) {
	const n = re.length;
	for (let i = 1, j = 0; i < n; i++) {
		let bit = n >> 1;
		for (; j & bit; bit >>= 1) j ^= bit;
		j ^= bit;
		if (i < j) {
			[re[i], re[j]] = [re[j], re[i]];
			[im[i], im[j]] = [im[j], im[i]];
		}
	}
	for (let len = 2; len <= n; len <<= 1) {
		const ang = (-2 * Math.PI) / len;
		for (let i = 0; i < n; i += len)
			for (let k = 0; k < len / 2; k++) {
				const wr = Math.cos(ang * k), wi = Math.sin(ang * k);
				const ar = re[i + k + len / 2], ai = im[i + k + len / 2];
				const tr = ar * wr - ai * wi, ti = ar * wi + ai * wr;
				re[i + k + len / 2] = re[i + k] - tr;
				im[i + k + len / 2] = im[i + k] - ti;
				re[i + k] += tr;
				im[i + k] += ti;
			}
	}
}

const hz2mel = (f: number) => 2595 * Math.log10(1 + f / 700);
const mel2hz = (m: number) => 700 * (10 ** (m / 2595) - 1);

/** [frames][bands] log10 mel power in dB (n_fft 2048, hop 10 ms, 80 bands up to 12 kHz). */
export function logMel(x: Float32Array, sr = 48000, nFft = 2048, hop = 480, bands = 80, fmax = 12000): Float64Array[] {
	const edges = Array.from({ length: bands + 2 }, (_, i) => mel2hz((hz2mel(fmax) * i) / (bands + 1)));
	const bin = (f: number) => (f * nFft) / sr;
	const win = Float64Array.from({ length: nFft }, (_, i) => 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / nFft));
	const frames: Float64Array[] = [];
	for (let s = 0; s + nFft <= x.length; s += hop) {
		const re = new Float64Array(nFft), im = new Float64Array(nFft);
		for (let i = 0; i < nFft; i++) re[i] = x[s + i] * win[i];
		fft(re, im);
		const out = new Float64Array(bands);
		for (let b = 0; b < bands; b++) {
			const [lo, mid, hi] = [bin(edges[b]), bin(edges[b + 1]), bin(edges[b + 2])];
			let acc = 0;
			for (let k = Math.ceil(lo); k <= Math.floor(hi); k++) {
				const w = k <= mid ? (k - lo) / (mid - lo) : (hi - k) / (hi - mid);
				acc += Math.max(0, w) * (re[k] * re[k] + im[k] * im[k]);
			}
			out[b] = 10 * Math.log10(acc + 1e-10);
		}
		frames.push(out);
	}
	return frames;
}

/** Mean |dB| difference over frames both takes have, ignoring near-silent cells (< -60 dB in both). */
export function melDistance(a: Float32Array, b: Float32Array): number {
	const A = logMel(a), B = logMel(b);
	const n = Math.min(A.length, B.length);
	let s = 0, c = 0;
	for (let f = 0; f < n; f++)
		for (let k = 0; k < A[f].length; k++) {
			if (A[f][k] < -60 && B[f][k] < -60) continue;
			s += Math.abs(Math.max(A[f][k], -60) - Math.max(B[f][k], -60));
			c++;
		}
	return s / Math.max(1, c);
}

function melFrameCost(fa: Float64Array, fb: Float64Array): number {
	let s = 0, c = 0;
	for (let k = 0; k < fa.length; k++) {
		if (fa[k] <= -60 && fb[k] <= -60) continue;
		s += Math.abs(Math.max(fa[k], -60) - Math.max(fb[k], -60));
		c++;
	}
	return c === 0 ? 0 : s / c;
}

/**
 * Sakoe-Chiba banded DTW mean |dB| distance between two log-mel spectrograms.
 * Tolerates minor timing/duration drift while matching melDistance's -60 dB floor.
 */
export function dtwMelDistance(a: Float32Array, b: Float32Array, bandRatio = 0.25): number {
	const A = logMel(a), B = logMel(b);
	const N = A.length, M = B.length;
	if (N === 0 && M === 0) return 0;
	if (N === 0 || M === 0) return Infinity;

	const ratio = Math.max(0, bandRatio);
	// Guarantee the band stays connected from (0, 0) to (N - 1, M - 1) even when lengths differ.
	const radius = Math.max(1, Math.ceil(Math.max(N, M) * ratio), Math.ceil(Math.abs(M - N) / Math.max(1, N - 1)));

	let prevCost = new Float64Array(M).fill(Infinity);
	let currCost = new Float64Array(M).fill(Infinity);
	let prevLen = new Int32Array(M);
	let currLen = new Int32Array(M);

	const jHi0 = Math.min(M - 1, Math.floor(radius));
	currCost[0] = melFrameCost(A[0], B[0]);
	currLen[0] = 1;
	for (let j = 1; j <= jHi0; j++) {
		currCost[j] = currCost[j - 1] + melFrameCost(A[0], B[j]);
		currLen[j] = currLen[j - 1] + 1;
	}

	for (let i = 1; i < N; i++) {
		[prevCost, currCost] = [currCost, prevCost];
		[prevLen, currLen] = [currLen, prevLen];
		currCost.fill(Infinity);
		currLen.fill(0);

		const center = N > 1 ? (i * (M - 1)) / (N - 1) : 0;
		const jLo = Math.max(0, Math.floor(center - radius));
		const jHi = Math.min(M - 1, Math.ceil(center + radius));

		for (let j = jLo; j <= jHi; j++) {
			let bestCost = prevCost[j];
			let bestLen = prevLen[j];
			if (j > 0) {
				const diag = prevCost[j - 1];
				if (diag <= bestCost) {
					bestCost = diag;
					bestLen = prevLen[j - 1];
				}
				const left = currCost[j - 1];
				if (left < bestCost) {
					bestCost = left;
					bestLen = currLen[j - 1];
				}
			}
			currCost[j] = melFrameCost(A[i], B[j]) + bestCost;
			currLen[j] = bestLen + 1;
		}
	}

	return currCost[M - 1] / Math.max(1, currLen[M - 1]);
}

/**
 * Linear STFT spectral convergence: ||magA - magB||_F / max(||magB||_F, 1e-8)
 * over overlapping Hann-windowed 2048-pt FFT frames (hop 480) on min(lenA, lenB).
 */
export function spectralDistance(a: Float32Array, b: Float32Array): number {
	const nFft = 2048, hop = 480;
	const len = Math.min(a.length, b.length);
	if (len < nFft) return 0;

	const win = Float64Array.from({ length: nFft }, (_, i) => 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / nFft));
	const reA = new Float64Array(nFft), imA = new Float64Array(nFft);
	const reB = new Float64Array(nFft), imB = new Float64Array(nFft);

	let diffSq = 0, refSq = 0;
	for (let s = 0; s + nFft <= len; s += hop) {
		for (let i = 0; i < nFft; i++) {
			reA[i] = a[s + i] * win[i];
			imA[i] = 0;
			reB[i] = b[s + i] * win[i];
			imB[i] = 0;
		}
		fft(reA, imA);
		fft(reB, imB);
		for (let k = 0; k <= nFft / 2; k++) {
			const magA = Math.hypot(reA[k], imA[k]);
			const magB = Math.hypot(reB[k], imB[k]);
			const d = magA - magB;
			diffSq += d * d;
			refSq += magB * magB;
		}
	}
	return Math.sqrt(diffSq) / Math.max(Math.sqrt(refSq), 1e-8);
}

function computeRmsDb(x: Float32Array): number {
	if (x.length === 0) return 20 * Math.log10(1e-10);
	let sumSq = 0;
	for (let i = 0; i < x.length; i++) sumSq += x[i] * x[i];
	return 20 * Math.log10(Math.sqrt(sumSq / x.length) + 1e-10);
}

/** Difference in overall RMS level in dB: rmsDb(a) - rmsDb(b). */
export function rmsDbDiff(a: Float32Array, b: Float32Array): number {
	return computeRmsDb(a) - computeRmsDb(b);
}

/** Basic signal sanity metrics: NaN/Inf count, peak amplitude, RMS dB, clipped samples, and overall pass flag. */
export function audioSanity(x: Float32Array): { ok: boolean; nanCount: number; peak: number; rmsDb: number; clipped: number } {
	let nanCount = 0;
	let peak = 0;
	let clipped = 0;
	let sumSq = 0;
	for (let i = 0; i < x.length; i++) {
		const v = x[i];
		if (!Number.isFinite(v)) {
			nanCount++;
			continue;
		}
		const a = Math.abs(v);
		if (a > peak) peak = a;
		if (a >= 0.999) clipped++;
		sumSq += v * v;
	}
	const rmsDb = x.length > 0 ? 20 * Math.log10(Math.sqrt(sumSq / x.length) + 1e-10) : 20 * Math.log10(1e-10);
	const ok = nanCount === 0 && x.length > 0 && rmsDb > -55 && peak < 2.0;
	return { ok, nanCount, peak, rmsDb, clipped };
}
