/**
 * Symmetric group-wise weight quantisation of bf16 [N, K] matrices, done at load time from
 * the original checkpoint (so nothing extra has to be hosted).
 *  - q8: int8 in [-127, 127], 4 per u32 word (k ascending from the low byte)
 *  - q4: int4 in [-7, 7], 8 per u32 word (k ascending from the low nibble)
 * One f32 scale per (row, group of G along K): scale = max|w| / qmax.
 */

export type QuantFmt = 'q8' | 'q4';

export const GROUP: Record<QuantFmt, number> = { q8: 64, q4: 32 };

export function quantize(
	bf16: Uint16Array,
	N: number,
	K: number,
	fmt: QuantFmt,
	G = GROUP[fmt]
): { words: Uint32Array; scales: Float32Array; G: number } {
	if (K % G) throw new Error(`K=${K} not a multiple of group ${G}`);
	const per = fmt === 'q8' ? 4 : 8;
	const bits = fmt === 'q8' ? 8 : 4;
	const mask = (1 << bits) - 1;
	const qmax = fmt === 'q8' ? 127 : 7;
	const words = new Uint32Array((N * K) / per);
	const scales = new Float32Array((N * K) / G);
	const f32 = new Float32Array(1);
	const u32 = new Uint32Array(f32.buffer);
	const val = (i: number) => {
		u32[0] = bf16[i] << 16;
		return f32[0];
	};
	const groupVals = new Float32Array(G);
	for (let n = 0; n < N; n++) {
		for (let g0 = 0; g0 < K; g0 += G) {
			const base = n * K + g0;
			let amax = 0;
			for (let j = 0; j < G; j++) {
				const v = val(base + j);
				groupVals[j] = v;
				const a = Math.abs(v);
				if (a > amax) amax = a;
			}
			const scale = amax / qmax;
			scales[base / G] = scale;
			const inv = scale > 0 ? 1 / scale : 0;
			for (let j = 0; j < G; j += per) {
				let word = 0;
				for (let e = 0; e < per; e++) {
					let q = Math.round(groupVals[j + e] * inv);
					if (q > qmax) q = qmax;
					else if (q < -qmax) q = -qmax;
					word |= (q & mask) << (e * bits);
				}
				words[(base + j) / per] = word >>> 0;
			}
		}
	}
	return { words, scales, G };
}
