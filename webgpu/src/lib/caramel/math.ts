/**
 * CPU-side numerics that mirror caramel.py's numpy code in float32, step by step, so tables
 * built here match the reference bit for bit (or within an ulp where numpy's own float32
 * transcendental functions round differently from JS's float64 ones).
 */

const f = Math.fround;

export function bf16ToF32(src: Uint16Array): Float32Array {
	const out = new Float32Array(src.length);
	const u = new Uint32Array(out.buffer);
	for (let i = 0; i < src.length; i++) u[i] = src[i] << 16;
	return out;
}

/** Rotary tables as in caramel.RotaryTable: [len][64] cos and sin (both halves are equal). */
export function ropeTables(
	headDim: number,
	theta: number,
	maxPos: number,
	origMaxPos: number,
	shortFactor: number[],
	longFactor: number[],
	len: number
): { cos: Float32Array; sin: Float32Array } {
	const half = headDim / 2;
	const scale = maxPos / origMaxPos;
	const factor = Math.sqrt(1.0 + Math.log(scale) / Math.log(origMaxPos));
	const ext = maxPos > origMaxPos ? longFactor : shortFactor;
	const inv = new Float32Array(half);
	const rext = new Float32Array(half);
	for (let i = 0; i < half; i++) {
		inv[i] = f(1 / f(Math.pow(theta, f((2 * i) / headDim))));
		rext[i] = f(1 / f(ext[i]));
	}
	const cos = new Float32Array(len * half);
	const sin = new Float32Array(len * half);
	const ff = f(factor);
	for (let p = 0; p < len; p++) {
		for (let i = 0; i < half; i++) {
			const a = f(f(p * rext[i]) * inv[i]);
			cos[p * half + i] = f(f(Math.cos(a)) * ff);
			sin[p * half + i] = f(f(Math.sin(a)) * ff);
		}
	}
	return { cos, sin };
}

export const SCHEDULES = {
	cosine125_180: ['cosine', 1.25, 1.8],
	cosine130_185: ['cosine', 1.3, 1.85],
	linear120_185: ['linear', 1.2, 1.85],
	flat125: ['flat', 1.25, 1.25]
} as const satisfies Record<string, readonly ['cosine' | 'linear' | 'flat', number, number]>;
export type ScheduleName = keyof typeof SCHEDULES;

/** caramel._guidance_schedule: time grid t (n+1), guidance weights w (n), and `zero`. */
export function guidanceSchedule(nSteps: number, name: ScheduleName = 'cosine125_180', zeroOverride?: number) {
	const [kind, lo, hi] = SCHEDULES[name];
	const t = new Float32Array(nSteps + 1);
	const step = -1 / nSteps;
	for (let i = 0; i <= nSteps; i++) t[i] = i === nSteps ? 0 : f(i * step + 1.0);
	const halfPi = f(Math.PI / 2.0);
	for (let i = 0; i <= nSteps; i++) {
		const c = f(Math.cos(f(halfPi * t[i])));
		t[i] = f(t[i] + f(f(c - 1.0) + t[i]));
	}
	const zero =
		zeroOverride !== undefined
			? Math.max(0, Math.min(nSteps - 1, Math.floor(zeroOverride)))
			: Math.max(1, Math.floor((nSteps + 1) * 0.04));
	const w = new Float32Array(nSteps);
	for (let i = 0; i < nSteps - zero; i++) {
		let u = i / Math.max(1, nSteps - zero - 1);
		if (kind === 'cosine') u = (1.0 - Math.cos(Math.PI * u)) / 2.0;
		else if (kind === 'flat') u = 0.0;
		w[zero + i] = f(lo + (hi - lo) * u);
	}
	const dts = new Float32Array(nSteps);
	for (let i = 0; i < nSteps; i++) dts[i] = f(t[i] - t[i + 1]);
	return { t, w, dts, zero };
}

/** FlowEstimator._sin_emb in float32: [sin(ang), cos(ang)] with ang = 1000 t freq. */
export function sinEmb(hidden: number, val: number): Float32Array {
	const half = hidden / 2;
	const out = new Float32Array(hidden);
	const k = f(-(Math.log(10000.0) / (half - 1)));
	const s = f(1000.0 * val);
	for (let i = 0; i < half; i++) {
		const fr = f(Math.exp(f(i * k)));
		const ang = f(s * fr);
		out[i] = f(Math.sin(ang));
		out[half + i] = f(Math.cos(ang));
	}
	return out;
}
