/**
 * Group-wise weight quantisation of bf16 [N, K] matrices, done at load time from
 * the original checkpoint (so nothing extra has to be hosted).
 *  - q8 : symmetric int8 in [-127, 127], 4 per u32 word; f32 scale per group
 *  - q4 : symmetric int4 in [-7, 7], 8 per u32 word; f32 scale per group
 *  - q4a: asymmetric uint4 in [0, 15], 8 per u32 word; packed 2xf16 (scale, min) per group
 *  - q3a: asymmetric uint3 in [0, 7], 32 per 3 u32 words; packed 2xf16 (scale, min) per group
 */

export type QuantFmt = 'q8' | 'q4' | 'q4a' | 'q3a';

export type LinearFmt = 'bf16' | QuantFmt;
export type VocoderFmt = 'f32' | LinearFmt;
export type MixedPreset = 'q4_k_m' | 'q4_k_s';
export type WeightFormat = 'bf16' | 'q8' | 'q4' | MixedPreset;

export interface LinearQuant {
	fmt: LinearFmt;
	/** Group size along K (defaults to GROUP[fmt] when quantised). */
	G?: number;
}

export interface QuantPolicy {
	name: string;
	/** Resolve quantization for a (possibly fused) linear layer given its safetensors weight names. */
	linear: (names: string[]) => LinearQuant;
	/** Quantization for the small projections (defaults to bf16). */
	small?: LinearQuant;
	/** Quantization for vocoder's 25 Linear tensors (defaults to f32). Non-linear conv/snake stay f32. */
	vocoder?: VocoderFmt;
}

export interface TensorQuantMeta {
	fmt: QuantFmt;
	G: number;
}

export interface QuantCheckpointMeta {
	version?: number;
	preset?: string;
	method?: string;
	group_size?: number;
	tensors?: Record<string, TensorQuantMeta>;
}

export const GROUP: Record<QuantFmt, number> = { q8: 64, q4: 32, q4a: 32, q3a: 32 };

export function uniformPolicy(fmt: LinearFmt, G?: number, vocoder: VocoderFmt = 'f32'): QuantPolicy {
	const lq: LinearQuant = fmt === 'bf16' || G === undefined ? { fmt } : { fmt, G };
	const gTag = fmt !== 'bf16' && G !== undefined && G !== GROUP[fmt] ? `-g${G}` : '';
	const vTag = vocoder !== 'f32' ? `+voc-${vocoder}` : '';
	return {
		name: `${fmt}${gTag}${vTag}`,
		linear: () => lq,
		vocoder
	};
}

type StackId = 'base_lm' | 'residual_lm' | 'feat_encoder' | 'feat_decoder';
type ProjKind = 'qkv' | 'o_proj' | 'gu' | 'down_proj';

const BRIDGE_PROJS = new Set(['enc_to_lm_proj.weight', 'fusion_concat_proj.weight', 'stop_proj.weight']);

const STACK_PREFIXES: readonly { stack: StackId; prefix: string }[] = [
	{ stack: 'base_lm', prefix: 'base_lm.' },
	{ stack: 'residual_lm', prefix: 'residual_lm.' },
	{ stack: 'feat_encoder', prefix: 'feat_encoder.encoder.' },
	{ stack: 'feat_decoder', prefix: 'feat_decoder.estimator.decoder.' }
];

function parseProjKind(name: string): ProjKind {
	if (/\b(q_proj|k_proj|v_proj)\b/.test(name)) return 'qkv';
	if (/\b(gate_proj|up_proj)\b/.test(name)) return 'gu';
	if (/\bo_proj\b/.test(name)) return 'o_proj';
	if (/\bdown_proj\b/.test(name)) return 'down_proj';
	throw new Error(`Unrecognized linear projection tensor name: ${name}`);
}

function makePresetPolicy(
	name: MixedPreset,
	bridge: LinearQuant,
	resolveLayer: (stack: StackId, layer: number, proj: ProjKind) => LinearQuant
): QuantPolicy {
	return {
		name,
		small: { fmt: 'bf16' },
		vocoder: 'q8',
		linear: (names: string[]) => {
			const head = names[0];
			if (!head) throw new Error(`${name}: empty tensor name list`);
			if (BRIDGE_PROJS.has(head)) return bridge;
			for (const { stack, prefix } of STACK_PREFIXES) {
				if (head.startsWith(prefix)) {
					const m = head.match(/\.layers\.(\d+)\./);
					if (!m) throw new Error(`${name}: missing layer index in ${head}`);
					return resolveLayer(stack, Number(m[1]), parseProjKind(head));
				}
			}
			return { fmt: 'bf16' };
		}
	};
}

const Q8_64: LinearQuant = { fmt: 'q8', G: 64 };
const Q4A_32: LinearQuant = { fmt: 'q4a', G: 32 };
const Q4A_64: LinearQuant = { fmt: 'q4a', G: 64 };
const Q3A_64: LinearQuant = { fmt: 'q3a', G: 64 };

export const PRESETS: Record<MixedPreset, QuantPolicy> = {
	q4_k_m: makePresetPolicy('q4_k_m', Q8_64, (stack, layer, proj) => {
		if (stack === 'feat_decoder' || stack === 'residual_lm') return Q8_64;
		if (stack === 'feat_encoder') return layer <= 1 ? Q4A_32 : Q3A_64;
		// base_lm
		if (layer >= 12 || proj === 'down_proj') return Q8_64;
		return proj === 'o_proj' ? Q4A_32 : Q4A_64;
	}),
	q4_k_s: makePresetPolicy('q4_k_s', Q4A_32, (stack, layer, proj) => {
		if (stack === 'feat_decoder' || stack === 'residual_lm') return Q4A_32;
		if (stack === 'feat_encoder') return Q3A_64;
		// base_lm
		if (proj === 'down_proj') return layer >= 12 ? Q8_64 : Q4A_32;
		return proj === 'o_proj' ? Q4A_64 : Q3A_64;
	})
};

export function policyForFormat(format: WeightFormat): QuantPolicy {
	switch (format) {
		case 'bf16':
			return uniformPolicy('bf16', undefined, 'f32');
		case 'q8':
			return uniformPolicy('q8', GROUP.q8, 'f32');
		case 'q4':
			return uniformPolicy('q4', GROUP.q4, 'f32');
		case 'q4_k_m':
			return PRESETS.q4_k_m;
		case 'q4_k_s':
			return PRESETS.q4_k_s;
	}
}

export function parseQuantMeta(raw?: string): QuantCheckpointMeta | null {
	if (!raw) return null;
	try {
		const parsed = JSON.parse(raw);
		return parsed && typeof parsed === 'object' ? (parsed as QuantCheckpointMeta) : null;
	} catch {
		return null;
	}
}

export function prequantMetaFor(meta: QuantCheckpointMeta | null, name: string, dtype: string): TensorQuantMeta | null {
	const entry = meta?.tensors?.[name];
	if (entry) return entry;
	if (dtype === 'I8') return { fmt: 'q8', G: meta?.group_size ?? GROUP.q8 };
	return null;
}

/** Validate pre-quantized weight & scale shapes and recover logical [N, K] (handling packed U32 columns). */
export function resolvePrequantShape(
	name: string,
	t: { dtype: string; shape: number[] },
	s: { shape: number[] },
	pq: TensorQuantMeta
): { N: number; K: number; wBytes: number; sBytes: number } {
	const alignG = pq.fmt === 'q8' ? 4 : pq.fmt === 'q3a' ? 32 : 8;
	if (pq.G <= 0 || pq.G % alignG !== 0) {
		throw new Error(`${name}: invalid group size G=${pq.G} for ${pq.fmt}`);
	}
	const packedCols = t.shape.length === 2 ? t.shape[1] : t.shape.length === 3 && t.shape[1] === 1 ? t.shape[2] : -1;
	if (packedCols < 0) {
		throw new Error(`${name}: unsupported pre-quantized shape [${t.shape.join(', ')}]`);
	}
	const N = t.shape[0];
	if (s.shape.length !== 2 || s.shape[0] !== N || s.shape[1] <= 0) {
		throw new Error(`${name}_scale: unexpected shape [${s.shape.join(', ')}] for N=${N}`);
	}
	const expectedDtype = pq.fmt === 'q8' ? 'I8' : 'U32';
	if (t.dtype !== expectedDtype) {
		throw new Error(`${name}: expected dtype ${expectedDtype} for ${pq.fmt}, got ${t.dtype}`);
	}
	const K = pq.fmt === 'q8' ? packedCols : s.shape[1] * pq.G;
	if (K <= 0 || K % pq.G !== 0 || s.shape[1] * pq.G !== K) {
		throw new Error(`${name}_scale: group size is not ${pq.G} for K=${K}`);
	}
	if (pq.fmt === 'q4' || pq.fmt === 'q4a') {
		if (packedCols * 8 !== K) {
			throw new Error(`${name}: packed U32 cols ${packedCols} do not match K=${K} for ${pq.fmt}`);
		}
	} else if (pq.fmt === 'q3a') {
		if (K % 32 !== 0 || packedCols * 32 !== K * 3) {
			throw new Error(`${name}: packed U32 cols ${packedCols} do not match K=${K} for q3a`);
		}
	}
	const { wBytes, sBytes } = weightBytesFor(N, K, pq.fmt, pq.G);
	return { N, K, wBytes, sBytes };
}

/** Round f32 to bf16 (IEEE round-to-nearest-even, preserving NaNs). */
export function f32ToBf16(src: Float32Array): Uint16Array {
	const out = new Uint16Array(src.length);
	const u32 = new Uint32Array(src.buffer, src.byteOffset, src.length);
	for (let i = 0; i < src.length; i++) {
		const u = u32[i];
		if ((u & 0x7fffffff) > 0x7f800000) {
			out[i] = (u >>> 16) | 0x0040;
			continue;
		}
		const lsb = (u >>> 16) & 1;
		out[i] = (u + 0x7fff + lsb) >>> 16;
	}
	return out;
}

/** Weight and scale buffer byte sizes for an [N, K] linear layer. */
export function weightBytesFor(N: number, K: number, fmt: LinearFmt, G?: number): { wBytes: number; sBytes: number } {
	if (fmt === 'bf16') return { wBytes: N * K * 2, sBytes: 0 };
	const g = G ?? GROUP[fmt];
	const sBytes = ((N * K) / g) * 4;
	const wBytes = fmt === 'q8' ? N * K : fmt === 'q3a' ? ((N * K) / 32) * 12 : (N * K) / 2;
	return { wBytes, sBytes };
}

const _f32 = new Float32Array(1);
const _u32 = new Uint32Array(_f32.buffer);

/** Round a number (as f32) to IEEE-754 binary16 bits (round-to-nearest-even). */
export function f32ToF16(val: number): number {
	_f32[0] = val;
	const x = _u32[0];
	const sign = (x >>> 16) & 0x8000;
	const abs = x & 0x7fffffff;
	if (abs >= 0x7f800000) {
		return sign | 0x7c00 | (abs > 0x7f800000 ? 0x0200 | ((abs >>> 13) & 0x03ff) : 0);
	}
	if (abs < 0x38800000) {
		if (abs < 0x33000000) return sign;
		const exp = abs >>> 23;
		const mant = (abs & 0x007fffff) | 0x00800000;
		const shift = 126 - exp;
		const half = 1 << (shift - 1);
		const rem = mant & ((1 << shift) - 1);
		let res = mant >>> shift;
		if (rem > half || (rem === half && (res & 1) !== 0)) res++;
		return sign | res;
	}
	if (abs >= 0x47800000) return sign | 0x7c00;
	const exp = ((abs >>> 23) - 112) << 10;
	const mant = abs & 0x007fffff;
	const round = mant + 0x00000fff + ((mant >>> 13) & 1);
	return sign | (exp + (round >>> 13));
}

/** Decode IEEE-754 binary16 bits to an f32 number. */
export function f16ToF32(h: number): number {
	const sign = (h & 0x8000) << 16;
	const exp = (h >>> 10) & 0x1f;
	const mant = h & 0x03ff;
	if (exp === 0) {
		if (mant === 0) {
			_u32[0] = sign;
			return _f32[0];
		}
		let e = 113;
		let m = mant;
		while ((m & 0x0400) === 0) {
			m <<= 1;
			e--;
		}
		_u32[0] = sign | (e << 23) | ((m & 0x03ff) << 13);
		return _f32[0];
	}
	if (exp === 31) {
		_u32[0] = sign | 0x7f800000 | (mant ? 0x00400000 | (mant << 13) : 0);
		return _f32[0];
	}
	_u32[0] = sign | ((exp + 112) << 23) | (mant << 13);
	return _f32[0];
}

/** Pack two f32 values as WGSL `pack2x16float(vec2<f32>(x, y))` (x in low 16 bits, y in high 16 bits). */
export function pack2x16float(x: number, y: number): number {
	return (f32ToF16(x) | (f32ToF16(y) << 16)) >>> 0;
}

/** Unpack a `u32` as WGSL `unpack2x16float(u)` -> `[x, y]`. */
export function unpack2x16float(u: number): [number, number] {
	return [f16ToF32(u & 0xffff), f16ToF32((u >>> 16) & 0xffff)];
}

export function quantize(
	bf16: Uint16Array,
	N: number,
	K: number,
	fmt: QuantFmt,
	G = GROUP[fmt]
): { words: Uint32Array; scales: Float32Array | Uint32Array; G: number } {
	if (K % G) throw new Error(`K=${K} not a multiple of group ${G}`);
	const alignG = fmt === 'q8' ? 4 : fmt === 'q3a' ? 32 : 8;
	if (G <= 0 || G % alignG !== 0) throw new Error(`Group size G=${G} must be a positive multiple of ${alignG} for ${fmt}`);
	const { wBytes, sBytes } = weightBytesFor(N, K, fmt, G);
	const words = new Uint32Array(wBytes / 4);
	const asym = fmt === 'q4a' || fmt === 'q3a';
	const scales = asym ? new Uint32Array(sBytes / 4) : new Float32Array(sBytes / 4);
	const val = (i: number) => {
		_u32[0] = bf16[i] << 16;
		return _f32[0];
	};
	const groupVals = new Float32Array(G);

	for (let n = 0; n < N; n++) {
		for (let g0 = 0; g0 < K; g0 += G) {
			const base = n * K + g0;
			if (asym) {
				const qmax = fmt === 'q4a' ? 15 : 7;
				let minVal = Infinity;
				let maxVal = -Infinity;
				for (let j = 0; j < G; j++) {
					const v = val(base + j);
					groupVals[j] = v;
					if (v < minVal) minVal = v;
					if (v > maxVal) maxVal = v;
				}
				const scale = (maxVal - minVal) / qmax;
				const packed = pack2x16float(scale, minVal);
				scales[base / G] = packed;
				const [s16, m16] = unpack2x16float(packed);
				const inv = s16 > 0 ? 1 / s16 : 0;
				const qAt = (j: number) => {
					if (s16 <= 0) return 0;
					let q = Math.round((groupVals[j] - m16) * inv);
					if (q < 0) q = 0;
					else if (q > qmax) q = qmax;
					return q;
				};
				if (fmt === 'q4a') {
					for (let j = 0; j < G; j += 8) {
						let word = 0;
						for (let e = 0; e < 8; e++) word |= (qAt(j + e) & 0xf) << (e * 4);
						words[(base + j) / 8] = word >>> 0;
					}
				} else {
					for (let b = 0; b < G; b += 32) {
						let w0 = 0;
						let w1 = 0;
						let w2 = 0;
						for (let i = 0; i < 32; i++) {
							const q = qAt(b + i);
							const bit = i * 3;
							const wi = bit >>> 5;
							const sh = bit & 31;
							if (wi === 0) {
								w0 |= q << sh;
								if (sh > 29) w1 |= q >>> (32 - sh);
							} else if (wi === 1) {
								w1 |= q << sh;
								if (sh > 29) w2 |= q >>> (32 - sh);
							} else {
								w2 |= q << sh;
							}
						}
						const wb = ((base + b) / 32) * 3;
						words[wb] = w0 >>> 0;
						words[wb + 1] = w1 >>> 0;
						words[wb + 2] = w2 >>> 0;
					}
				}
			} else {
				const per = fmt === 'q8' ? 4 : 8;
				const bits = fmt === 'q8' ? 8 : 4;
				const mask = (1 << bits) - 1;
				const qmax = fmt === 'q8' ? 127 : 7;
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
	}
	return { words, scales, G };
}

/** Dequantise packed weights + scales into f32 [N, K], matching the GPU kernels. */
export function dequantize(
	words: Uint32Array,
	scales: Float32Array | Uint32Array,
	N: number,
	K: number,
	fmt: QuantFmt,
	G = GROUP[fmt]
): Float32Array {
	const out = new Float32Array(N * K);
	if (fmt === 'q8' || fmt === 'q4') {
		const per = fmt === 'q8' ? 4 : 8;
		const bits = fmt === 'q8' ? 8 : 4;
		for (let i = 0; i < N * K; i++) {
			const w = words[Math.floor(i / per)];
			const sh = 32 - bits - (i % per) * bits;
			const q = (w << sh) >> (32 - bits);
			out[i] = q * scales[Math.floor(i / G)];
		}
		return out;
	}
	if (fmt === 'q4a') {
		for (let i = 0; i < N * K; i++) {
			const w = words[Math.floor(i / 8)];
			const q = (w >>> ((i % 8) * 4)) & 0xf;
			const [sc, mn] = unpack2x16float(scales[Math.floor(i / G)]);
			out[i] = q * sc + mn;
		}
		return out;
	}
	for (let i = 0; i < N * K; i++) {
		const blk = Math.floor(i / 32);
		const elem = i % 32;
		const bit = elem * 3;
		const wi = bit >>> 5;
		const sh = bit & 31;
		const lo = words[blk * 3 + wi];
		let q = lo >>> sh;
		if (sh > 29) q |= words[blk * 3 + wi + 1] << (32 - sh);
		q &= 7;
		const [sc, mn] = unpack2x16float(scales[Math.floor(i / G)]);
		out[i] = q * sc + mn;
	}
	return out;
}
