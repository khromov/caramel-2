/**
 * Port of caramel._score_candidates: ranks batched candidates by single-voice harmonic clarity
 * (HNR), vocal fry, pause-gap crosstalk/bleed, speaker timbre match in patch space, pace
 * consensus, and clean stopping.
 */

export interface Candidate {
	/** Flattened latent patches [nFrames * featDim] (featDim = 64). */
	patches: Float32Array;
	/** Raw (unmastered) 48 kHz mono audio. */
	wav: Float32Array;
	/** Whether the candidate emitted a clean stop flag before hitting the cap. */
	stopped: boolean;
}

export interface ScoreResult {
	bestIndex: number;
	scores: number[];
}

export interface ScoreBreakdown {
	score: number;
	hnr: number;
	fry: number;
	bleed: number;
	bleedPen: number;
	sim: number;
	durDev: number;
	stopPen: number;
	dur: number;
}

type SosSection = readonly [number, number, number, number, number, number];

// scipy.signal.butter(3, [80.0, 3400.0], btype="bandpass", fs=48000, output="sos")
const SOS_VOICE_48K: readonly SosSection[] = [
	[0.006943801821902068, 0.013887603643804137, 0.006943801821902068, 1.0, -1.5005972555873819, 0.6588804861803759],
	[1.0, 0.0, -1.0, 1.0, -1.6344202901568865, 0.6382977865575413],
	[1.0, -2.0, 1.0, 1.0, -1.9897271723243035, 0.9898386792150385]
];

// scipy.signal.butter(3, [150.0, 3400.0], btype="bandpass", fs=48000, output="sos")
const SOS_MID_48K: readonly SosSection[] = [
	[0.0065619867731327676, 0.013123973546265535, 0.0065619867731327676, 1.0, -1.5134523924469516, 0.6702929876557594],
	[1.0, 0.0, -1.0, 1.0, -1.6374732201197375, 0.6447648420403876],
	[1.0, -2.0, 1.0, 1.0, -1.9810974239501877, 0.9814944027499259]
];

/**
 * scipy.signal.sosfilt for 3 cascaded biquad sections (direct form II transposed, float64
 * internal state -> float32 output) fused in a single pass with no intermediate float64 array.
 */
function sosfilt3(sos: readonly SosSection[], x: Float32Array): Float32Array {
	const n = x.length;
	const out = new Float32Array(n);
	const [s0, s1, s2] = sos;
	const [b00, b10, b20, , a10, a20] = s0;
	const [b01, b11, b21, , a11, a21] = s1;
	const [b02, b12, b22, , a12, a22] = s2;
	let z10 = 0, z20 = 0;
	let z11 = 0, z21 = 0;
	let z12 = 0, z22 = 0;
	for (let i = 0; i < n; i++) {
		const x0 = x[i];
		const y0 = b00 * x0 + z10;
		z10 = b10 * x0 - a10 * y0 + z20;
		z20 = b20 * x0 - a20 * y0;

		const y1 = b01 * y0 + z11;
		z11 = b11 * y0 - a11 * y1 + z21;
		z21 = b21 * y0 - a21 * y1;

		const y2 = b02 * y1 + z12;
		z12 = b12 * y1 - a12 * y2 + z22;
		z22 = b22 * y1 - a22 * y2;

		out[i] = y2;
	}
	return out;
}

/** numpy.percentile (linear interpolation, NaN-propagating). Does not mutate `values`. */
function percentile(values: ArrayLike<number>, q: number): number {
	const n = values.length;
	if (n === 0) return 0;
	const sorted = new Float64Array(n);
	for (let i = 0; i < n; i++) {
		const v = values[i];
		if (Number.isNaN(v)) return NaN;
		sorted[i] = v;
	}
	sorted.sort();
	if (n === 1) return sorted[0];
	const idx = (q / 100) * (n - 1);
	const lo = Math.floor(idx);
	const hi = Math.ceil(idx);
	return lo === hi ? sorted[lo] : sorted[lo] + (sorted[hi] - sorted[lo]) * (idx - lo);
}

function allFinite(arr: ArrayLike<number>): boolean {
	for (let i = 0; i < arr.length; i++) if (!Number.isFinite(arr[i])) return false;
	return true;
}

const NFFT = 4096;
let bitRev: Uint16Array | null = null;
let twCos: Float64Array | null = null;
let twSin: Float64Array | null = null;

function ensureFftTables() {
	if (bitRev) return;
	bitRev = new Uint16Array(NFFT);
	for (let i = 1, j = 0; i < NFFT; i++) {
		let bit = NFFT >> 1;
		for (; j & bit; bit >>= 1) j ^= bit;
		j ^= bit;
		bitRev[i] = j;
	}
	twCos = new Float64Array(NFFT / 2);
	twSin = new Float64Array(NFFT / 2);
	for (let k = 0; k < NFFT / 2; k++) {
		const ang = (-2 * Math.PI * k) / NFFT;
		twCos[k] = Math.cos(ang);
		twSin[k] = Math.sin(ang);
	}
}

/** In-place radix-2 Cooley-Tukey FFT of length NFFT = 4096. */
function fft4096(re: Float64Array, im: Float64Array, inverse: boolean): void {
	ensureFftTables();
	const rev = bitRev!;
	const cos = twCos!;
	const sin = twSin!;
	for (let i = 0; i < NFFT; i++) {
		const j = rev[i];
		if (i < j) {
			const tr = re[i];
			re[i] = re[j];
			re[j] = tr;
			const ti = im[i];
			im[i] = im[j];
			im[j] = ti;
		}
	}
	const sign = inverse ? -1 : 1;
	for (let len = 2; len <= NFFT; len <<= 1) {
		const half = len >> 1;
		const step = NFFT / len;
		for (let i = 0; i < NFFT; i += len) {
			for (let k = 0; k < half; k++) {
				const wr = cos[k * step];
				const wi = sign * sin[k * step];
				const u = i + k;
				const v = u + half;
				const tr = re[v] * wr - im[v] * wi;
				const ti = re[v] * wi + im[v] * wr;
				re[v] = re[u] - tr;
				im[v] = im[u] - ti;
				re[u] += tr;
				im[u] += ti;
			}
		}
	}
	if (inverse) {
		const invN = 1 / NFFT;
		for (let i = 0; i < NFFT; i++) {
			re[i] *= invN;
			im[i] *= invN;
		}
	}
}

/** Unit-normalize a voice reference vector for speaker similarity scoring. */
export function normalizeRefVec(refVec?: Float32Array): Float32Array | null {
	if (!refVec || refVec.length === 0 || !allFinite(refVec)) return null;
	let normSq = 0;
	for (let i = 0; i < refVec.length; i++) normSq += refVec[i] * refVec[i];
	const inv = 1 / (Math.sqrt(normSq) + 1e-8);
	const out = new Float32Array(refVec.length);
	for (let i = 0; i < refVec.length; i++) out[i] = refVec[i] * inv;
	return out;
}

/** Median duration (seconds) across cleanly stopped candidates, or all candidates if none stopped. */
export function medianDuration(durations: readonly number[], stopped: readonly boolean[]): number {
	const clean: number[] = [];
	for (let i = 0; i < durations.length; i++) if (stopped[i]) clean.push(durations[i]);
	return percentile(clean.length ? clean : durations, 50);
}

/** Score a single candidate against a precomputed batch median duration and unit refVec, with component breakdown. */
export function scoreCandidateDetailed(
	cand: Candidate,
	medDur: number,
	refUnit: Float32Array | null,
	sr = 48000,
	scratch?: { re: Float64Array; im: Float64Array }
): ScoreBreakdown {
	if (sr !== 48000) throw new Error(`scoreCandidate expects sr=48000, got ${sr}`);
	const { patches, wav, stopped } = cand;
	const win = Math.trunc(0.03 * sr);
	const hop = Math.trunc(0.01 * sr);
	const lagLo = Math.trunc(sr / 400);
	const lagHi = Math.trunc(sr / 65);
	const fryLag = Math.trunc(sr / 79);

	if (wav.length < win * 4 || !allFinite(wav) || !allFinite(patches)) {
		return { score: -Infinity, hnr: 0, fry: 1, bleed: 0, bleedPen: 0, sim: 0, durDev: 0, stopPen: stopped ? 0 : 3.5, dur: wav.length / sr };
	}

	const dur = wav.length / sr;
	const re = scratch?.re ?? new Float64Array(NFFT);
	const im = scratch?.im ?? new Float64Array(NFFT);

	// 1. Single-voice harmonic clarity (HNR) & creaky vocal fry penalty
	const band = sosfilt3(SOS_VOICE_48K, wav);
	const nF = Math.floor((band.length - win) / hop) + 1;
	const frms = new Float32Array(nF);
	for (let f = 0; f < nF; f++) {
		const off = f * hop;
		let sq = 0;
		for (let i = 0; i < win; i++) {
			const v = band[off + i];
			sq += v * v;
		}
		frms[f] = Math.sqrt(sq / win);
	}
	const p90 = percentile(frms, 90) + 1e-8;
	const thresh = Math.max(0.012, 0.25 * p90);
	const voicedIdx: number[] = [];
	for (let f = 0; f < nF; f++) if (frms[f] > thresh) voicedIdx.push(f);

	let hnr = 0;
	let fryFrac = 1;
	if (voicedIdx.length >= 4) {
		const peaks = new Float64Array(voicedIdx.length);
		let fryCount = 0;
		const half = NFFT >> 1;
		for (let k = 0; k < voicedIdx.length; k += 2) {
			const hasB = k + 1 < voicedIdx.length;
			const offA = voicedIdx[k] * hop;
			let meanA = 0;
			for (let i = 0; i < win; i++) meanA += band[offA + i];
			meanA /= win;
			re.fill(0);
			im.fill(0);
			for (let i = 0; i < win; i++) re[i] = band[offA + i] - meanA;
			if (hasB) {
				const offB = voicedIdx[k + 1] * hop;
				let meanB = 0;
				for (let i = 0; i < win; i++) meanB += band[offB + i];
				meanB /= win;
				for (let i = 0; i < win; i++) im[i] = band[offB + i] - meanB;
			}
			fft4096(re, im, false);
			const r0 = re[0];
			const i0 = im[0];
			re[0] = r0 * r0;
			im[0] = i0 * i0;
			const rh = re[half];
			const ih = im[half];
			re[half] = rh * rh;
			im[half] = ih * ih;
			for (let j = 1; j < half; j++) {
				const j2 = NFFT - j;
				const rk = re[j];
				const ik = im[j];
				const rk2 = re[j2];
				const ik2 = im[j2];
				const ar = rk + rk2;
				const ai = ik - ik2;
				const br = ik + ik2;
				const bi = rk - rk2;
				const pa = 0.25 * (ar * ar + ai * ai);
				const pb = 0.25 * (br * br + bi * bi);
				re[j] = pa;
				re[j2] = pa;
				im[j] = pb;
				im[j2] = pb;
			}
			fft4096(re, im, true);

			const e0A = re[0] + 1e-8;
			let maxValA = -Infinity;
			let maxLagA = lagLo;
			for (let lag = lagLo; lag < lagHi; lag++) {
				const r = re[lag] / e0A;
				if (r > maxValA) {
					maxValA = r;
					maxLagA = lag;
				}
			}
			peaks[k] = maxValA;
			if (maxLagA > fryLag) fryCount++;

			if (hasB) {
				const e0B = im[0] + 1e-8;
				let maxValB = -Infinity;
				let maxLagB = lagLo;
				for (let lag = lagLo; lag < lagHi; lag++) {
					const r = im[lag] / e0B;
					if (r > maxValB) {
						maxValB = r;
						maxLagB = lag;
					}
				}
				peaks[k + 1] = maxValB;
				if (maxLagB > fryLag) fryCount++;
			}
		}
		hnr = percentile(peaks, 50);
		fryFrac = fryCount / voicedIdx.length;
	}

	// 2. Pause-gap crosstalk / background murmur penalty
	const mid = sosfilt3(SOS_MID_48K, wav);
	const mrms = new Float32Array(nF);
	for (let f = 0; f < nF; f++) {
		const off = f * hop;
		let sq = 0;
		for (let i = 0; i < win; i++) {
			const v = mid[off + i];
			sq += v * v;
		}
		mrms[f] = Math.sqrt(sq / win);
	}
	const inner = mrms.length > 40 ? mrms.subarray(15, mrms.length - 15) : mrms;
	const mp90 = percentile(inner, 90) + 1e-8;
	const q35 = percentile(inner, 35);
	const quiet: number[] = [];
	for (let i = 0; i < inner.length; i++) if (inner[i] <= q35) quiet.push(inner[i]);
	const bleed = quiet.length ? percentile(quiet, 75) / mp90 : 0;
	const bleedPen = Math.max(0, bleed - 0.03);

	// 3. Speaker timbre fidelity in latent patch space
	let sim = 0;
	if (refUnit && patches.length >= refUnit.length) {
		const dim = refUnit.length;
		const nFrames = Math.floor(patches.length / dim);
		const norms = new Float32Array(nFrames);
		for (let t = 0; t < nFrames; t++) {
			let sq = 0;
			const off = t * dim;
			for (let d = 0; d < dim; d++) sq += patches[off + d] * patches[off + d];
			norms[t] = Math.sqrt(sq);
		}
		const normCut = nFrames > 4 ? percentile(norms, 25) : -1;
		const candVec = new Float64Array(dim);
		let count = 0;
		for (let t = 0; t < nFrames; t++) {
			if (norms[t] >= normCut) {
				const off = t * dim;
				for (let d = 0; d < dim; d++) candVec[d] += patches[off + d];
				count++;
			}
		}
		if (count > 0) {
			let dot = 0;
			let candSq = 0;
			for (let d = 0; d < dim; d++) {
				const v = candVec[d] / count;
				dot += v * refUnit[d];
				candSq += v * v;
			}
			sim = dot / (Math.sqrt(candSq) + 1e-8);
		}
	}

	// 4. Batch duration consensus & clean stop
	const durDev = Math.abs(dur - medDur) / Math.max(medDur, 1.0);
	const stopPen = stopped ? 0.0 : 3.5;

	const score = 2.6 * hnr - 2.2 * fryFrac - 3.5 * bleedPen + 1.6 * sim - 2.2 * durDev - stopPen;
	return {
		score: Number.isFinite(score) ? score : -Infinity,
		hnr,
		fry: fryFrac,
		bleed,
		bleedPen,
		sim,
		durDev,
		stopPen,
		dur
	};
}

/** Score a single candidate against a precomputed batch median duration and unit refVec. */
export function scoreCandidate(
	cand: Candidate,
	medDur: number,
	refUnit: Float32Array | null,
	sr = 48000,
	scratch?: { re: Float64Array; im: Float64Array }
): number {
	return scoreCandidateDetailed(cand, medDur, refUnit, sr, scratch).score;
}

/** Rank candidates identically to caramel._score_candidates (sr = 48000). */
export function scoreCandidates(candidates: readonly Candidate[], refVec?: Float32Array, sr = 48000): ScoreResult {
	if (candidates.length <= 1) return { bestIndex: 0, scores: candidates.map(() => 0) };
	if (sr !== 48000) throw new Error(`scoreCandidates expects sr=48000, got ${sr}`);

	const refUnit = normalizeRefVec(refVec);
	const medDur = medianDuration(
		candidates.map((c) => c.wav.length / sr),
		candidates.map((c) => c.stopped)
	);
	const scratch = { re: new Float64Array(NFFT), im: new Float64Array(NFFT) };
	const scores: number[] = [];
	let bestIndex = 0;
	let bestScore = -1e9;

	for (let idx = 0; idx < candidates.length; idx++) {
		const score = scoreCandidate(candidates[idx], medDur, refUnit, sr, scratch);
		scores.push(score);
		if (Number.isFinite(score) && score > bestScore) {
			bestScore = score;
			bestIndex = idx;
		}
	}

	return { bestIndex, scores };
}
