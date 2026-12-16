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
