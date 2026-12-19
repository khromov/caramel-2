/**
 * WGSL kernels. Each generator returns source for one specialisation; Gpu.pipeline() caches
 * compiled pipelines by source text. All activations are f32. Matrices are row-major with an
 * explicit row stride and element offset (see View in gpu.ts), so ops can read and write
 * sub-blocks of larger buffers without copies.
 */

export type WFmt = 'bf16' | 'f32' | 'q8' | 'q4' | 'q4a' | 'q3a';
export type Act = 'none' | 'silu' | 'fsq';

const sgEnable = (sg: boolean) => (sg ? 'enable subgroups;\n' : '');

/** Clamped tanh: some backends evaluate tanh via exp and overflow for large |x|. */
const TANH = /* wgsl */ `fn tanh_safe(x: f32) -> f32 { return tanh(clamp(x, -15.0, 15.0)); }`;
const SILU = /* wgsl */ `fn silu(x: f32) -> f32 { return x * (1.0 / (1.0 + exp(-x))); }`;
const UNPACK3 = /* wgsl */ `fn unpack3(w0: u32, w1: u32, w2: u32, i: u32) -> u32 {
  let bit = i * 3u;
  let wi = bit >> 5u;
  let sh = bit & 31u;
  let lo = select(select(w0, w1, wi == 1u), w2, wi == 2u);
  let hi = select(w1, w2, wi == 1u);
  var v = lo >> sh;
  if (sh > 29u) { v |= hi << (32u - sh); }
  return v & 7u;
}`;

function actExpr(act: Act, fsqScale = 9): string {
	if (act === 'silu') return 'v = silu(v);';
	if (act === 'fsq') {
		const sc = Number.isInteger(fsqScale) ? `${fsqScale}.0` : String(fsqScale);
		return `v = round(tanh_safe(v) * ${sc}) / ${sc};`;
	}
	return '';
}

/** Lanes per output row group in the skinny linear kernel (one subgroup on Apple GPUs). */
export const LANES = 32;
/** Row groups per workgroup in the skinny linear kernel. */
export const GROUPS = 8;

export interface LinearSpec {
	fmt: WFmt;
	/** Rows of X handled per workgroup (accumulators per output column). */
	MT: number;
	/** Output columns per row group. */
	RPT: number;
	bias: boolean;
	act: Act;
	/** Y += result instead of Y = result. */
	acc: boolean;
	sg: boolean;
	/** Quantisation group size along K (q8/q4 only). */
	G?: number;
	fsqScale?: number;
}

/**
 * Y[m, n] (+)= act(sum_k X[m, k] * W[n, k] + bias[n]) for small M ("skinny" GEMM).
 * A row group of 32 lanes walks one weight row (coalesced), each lane keeping MT x RPT
 * partial sums that are reduced across the group at the end.
 *
 * Weight layouts (K is the inner dimension):
 *  - bf16: u32 words holding two bf16 values (k even in the low half)
 *  - f32 : vec2<f32>
 *  - q8  : u32 words holding four int8 values, plus f32 scales [N, K / G]
 *  - q4  : u32 words holding eight int4 values (two's complement, k ascending from the low
 *          nibble), plus f32 scales [N, K / G]
 *  - q4a : u32 words holding eight uint4 values [0..15], plus packed 2xf16 (scale, min) [N, K / G]
 *  - q3a : 3 u32 words holding 32 uint3 values [0..7], plus packed 2xf16 (scale, min) [N, K / G]
 */
export function linearWGSL(s: LinearSpec): string {
	const { MT, RPT } = s;
	const asym = s.fmt === 'q4a' || s.fmt === 'q3a';
	const quant = s.fmt === 'q8' || s.fmt === 'q4' || asym;
	const isQ4 = s.fmt === 'q4' || s.fmt === 'q4a';
	const perWord = s.fmt === 'bf16' || s.fmt === 'f32' ? 2 : s.fmt === 'q8' ? 4 : isQ4 ? 8 : 32;
	const xType = s.fmt === 'q3a' ? 'f32' : perWord === 2 ? 'vec2<f32>' : 'vec4<f32>';
	const wDecl = s.fmt === 'f32' ? 'array<vec2<f32>>' : 'array<u32>';
	let bindings = 4;
	const extra: string[] = [];
	if (quant) extra.push(`@group(0) @binding(${bindings++}) var<storage, read> S: array<${asym ? 'u32' : 'f32'}>;`);
	if (s.bias) extra.push(`@group(0) @binding(${bindings++}) var<storage, read> B: array<f32>;`);

	// Per lane step: load RPT weight words, then FMA them against MT rows of X.
	let loadW: string;
	let fmaBody: string;
	if (s.fmt === 'bf16' || s.fmt === 'f32') {
		loadW =
			s.fmt === 'bf16'
				? `let u = W[rows[r] + k]; wa[r] = vec2<f32>(bitcast<f32>(u << 16u), bitcast<f32>(u & 0xffff0000u));`
				: `wa[r] = W[rows[r] + k];`;
		fmaBody = `acc[i] = fma(xv.x, wa[r].x, fma(xv.y, wa[r].y, acc[i]));`;
	} else if (s.fmt === 'q8') {
		// unpack4x8snorm gives v/127 clamped; we want the raw int, so sign-extend manually.
		loadW = `let u = W[rows[r] + k];
          let q = vec4<f32>(vec4<i32>(i32(u << 24u) >> 24u, i32(u << 16u) >> 24u, i32(u << 8u) >> 24u, i32(u) >> 24u));
          wa[r] = q * S[srow[r] + (k * 4u) / G];`;
		fmaBody = `acc[i] = fma(xv.x, wa[r].x, fma(xv.y, wa[r].y, fma(xv.z, wa[r].z, fma(xv.w, wa[r].w, acc[i]))));`;
	} else if (s.fmt === 'q4') {
		loadW = `let u = W[rows[r] + k];
          let sc = S[srow[r] + (k * 8u) / G];
          wa[r] = vec4<f32>(vec4<i32>(i32(u << 28u) >> 28u, i32(u << 24u) >> 28u, i32(u << 20u) >> 28u, i32(u << 16u) >> 28u)) * sc;
          wb[r] = vec4<f32>(vec4<i32>(i32(u << 12u) >> 28u, i32(u << 8u) >> 28u, i32(u << 4u) >> 28u, i32(u) >> 28u)) * sc;`;
		fmaBody = `acc[i] = fma(xv.x, wa[r].x, fma(xv.y, wa[r].y, fma(xv.z, wa[r].z, fma(xv.w, wa[r].w, acc[i]))));
            acc[i] = fma(xv2.x, wb[r].x, fma(xv2.y, wb[r].y, fma(xv2.z, wb[r].z, fma(xv2.w, wb[r].w, acc[i]))));`;
	} else if (s.fmt === 'q4a') {
		loadW = `let u = W[rows[r] + k];
          let sm = unpack2x16float(S[srow[r] + (k * 8u) / G]);
          let qa = vec4<f32>(vec4<u32>(u & 0xfu, (u >> 4u) & 0xfu, (u >> 8u) & 0xfu, (u >> 12u) & 0xfu));
          let qb = vec4<f32>(vec4<u32>((u >> 16u) & 0xfu, (u >> 20u) & 0xfu, (u >> 24u) & 0xfu, (u >> 28u) & 0xfu));
          wa[r] = fma(qa, vec4<f32>(sm.x), vec4<f32>(sm.y));
          wb[r] = fma(qb, vec4<f32>(sm.x), vec4<f32>(sm.y));`;
		fmaBody = `acc[i] = fma(xv.x, wa[r].x, fma(xv.y, wa[r].y, fma(xv.z, wa[r].z, fma(xv.w, wa[r].w, acc[i]))));
            acc[i] = fma(xv2.x, wb[r].x, fma(xv2.y, wb[r].y, fma(xv2.z, wb[r].z, fma(xv2.w, wb[r].w, acc[i]))));`;
	} else {
		loadW = `let wb = (rows[r] + k) * 3u;
          let sm = unpack2x16float(S[srow[r] + (k * 32u) / G]);
          wa[r] = f32(unpack3(W[wb], W[wb + 1u], W[wb + 2u], lane)) * sm.x + sm.y;`;
		fmaBody = `acc[i] = fma(xv, wa[r], acc[i]);`;
	}
	const waDecl = isQ4 || s.fmt === 'q8' ? 'vec4<f32>' : s.fmt === 'q3a' ? 'f32' : 'vec2<f32>';
	const loadX = isQ4
		? `let xb = ((m0 + m) * p.xs + p.xo) / 4u + k * 2u; let xv = X[xb]; let xv2 = X[xb + 1u];`
		: s.fmt === 'q3a'
			? `let xv = X[(m0 + m) * p.xs + p.xo + k * 32u + lane];`
			: `let xv = X[((m0 + m) * p.xs + p.xo) / ${perWord}u + k];`;
	const kLoop = s.fmt === 'q3a' ? `for (var k = 0u; k < KW; k++)` : `for (var k = lane; k < KW; k += ${LANES}u)`;

	const reduce = s.sg
		? `let tot = subgroupAdd(acc[i]);`
		: `red[li] = acc[i];
      workgroupBarrier();
      for (var off = ${LANES / 2}u; off > 0u; off = off >> 1u) {
        if (lane < off) { red[li] = red[li] + red[li + off]; }
        workgroupBarrier();
      }
      let tot = red[g * ${LANES}u];
      workgroupBarrier();`;
	const writer = s.sg ? `lane == i % ${LANES}u` : `lane == 0u`;

	return /* wgsl */ `${sgEnable(s.sg)}
struct P { M: u32, N: u32, K: u32, xs: u32, xo: u32, ys: u32, yo: u32, _pad: u32 }
@group(0) @binding(0) var<uniform> p: P;
@group(0) @binding(1) var<storage, read> X: array<${xType}>;
@group(0) @binding(2) var<storage, read> W: ${wDecl};
@group(0) @binding(3) var<storage, read_write> Y: array<f32>;
${extra.join('\n')}
${TANH}
${SILU}
${s.fmt === 'q3a' ? UNPACK3 : ''}
const MT = ${MT}u;
const RPT = ${RPT}u;
${quant ? `const G = ${s.G}u;` : ''}
${s.sg ? '' : `var<workgroup> red: array<f32, ${LANES * GROUPS}>;`}

@compute @workgroup_size(${LANES * GROUPS})
fn main(@builtin(workgroup_id) wid: vec3<u32>, @builtin(local_invocation_index) li: u32) {
  let lane = li % ${LANES}u;
  let g = li / ${LANES}u;
  let n0 = (wid.x * ${GROUPS}u + g) * RPT;
  let m0 = wid.y * MT;
  let KW = p.K / ${perWord}u;
  let mcount = min(MT, p.M - m0);
  var rows: array<u32, ${RPT}>;
  ${quant ? `var srow: array<u32, ${RPT}>;` : ''}
  for (var r = 0u; r < RPT; r++) {
    let n = min(n0 + r, p.N - 1u);
    rows[r] = n * KW;
    ${quant ? 'srow[r] = n * (p.K / G);' : ''}
  }
  var acc: array<f32, ${MT * RPT}>;
  ${kLoop} {
    var wa: array<${waDecl}, ${RPT}>;
    ${isQ4 ? `var wb: array<vec4<f32>, ${RPT}>;` : ''}
    for (var r = 0u; r < RPT; r++) {
      ${loadW}
    }
    for (var m = 0u; m < MT; m++) {
      if (m < mcount) {
        ${loadX}
        for (var r = 0u; r < RPT; r++) {
          let i = m * RPT + r;
          ${fmaBody}
        }
      }
    }
  }
  for (var i = 0u; i < ${MT * RPT}u; i++) {
    ${reduce}
    let m = i / RPT;
    let r = i % RPT;
    if (${writer} && m < mcount && n0 + r < p.N) {
      let n = n0 + r;
      var v = tot${s.bias ? ' + B[n]' : ''};
      ${actExpr(s.act, s.fsqScale)}
      let yi = (m0 + m) * p.ys + p.yo + n;
      ${s.acc ? 'Y[yi] = Y[yi] + v;' : 'Y[yi] = v;'}
    }
  }
}`;
}

/**
 * Tiled f32 GEMM for large M (vocoder convolutions): Y = X W^T + bias, optional Y +=.
 * 64x64 output tile per workgroup, 16x16 threads with a 4x4 micro-tile each, BK = 16.
 */
export function gemmWGSL(o: { bias: boolean; acc: boolean }): string {
	return /* wgsl */ `
struct P { M: u32, N: u32, K: u32, xs: u32, xo: u32, ys: u32, yo: u32, _pad: u32 }
@group(0) @binding(0) var<uniform> p: P;
@group(0) @binding(1) var<storage, read> X: array<f32>;
@group(0) @binding(2) var<storage, read> W: array<f32>;
@group(0) @binding(3) var<storage, read_write> Y: array<f32>;
${o.bias ? '@group(0) @binding(4) var<storage, read> B: array<f32>;' : ''}
var<workgroup> As: array<array<f32, 64>, 16>;
var<workgroup> Bs: array<array<f32, 64>, 16>;

@compute @workgroup_size(16, 16)
fn main(@builtin(workgroup_id) wid: vec3<u32>, @builtin(local_invocation_id) lid: vec3<u32>,
        @builtin(local_invocation_index) li: u32) {
  let mBase = wid.y * 64u;
  let nBase = wid.x * 64u;
  var acc: array<array<f32, 4>, 4>;
  for (var k0 = 0u; k0 < p.K; k0 += 16u) {
    // Each thread loads 4 elements of the A tile (64 x 16) and 4 of the B tile (64 x 16).
    for (var e = 0u; e < 4u; e++) {
      let idx = li + e * 256u;
      let r = idx / 16u;
      let c = idx % 16u;
      let gm = mBase + r;
      let gk = k0 + c;
      var a = 0.0;
      if (gm < p.M && gk < p.K) { a = X[gm * p.xs + p.xo + gk]; }
      As[c][r] = a;
      let gn = nBase + r;
      var b = 0.0;
      if (gn < p.N && gk < p.K) { b = W[gn * p.K + gk]; }
      Bs[c][r] = b;
    }
    workgroupBarrier();
    for (var kk = 0u; kk < 16u; kk++) {
      var av: array<f32, 4>;
      var bv: array<f32, 4>;
      for (var i = 0u; i < 4u; i++) {
        av[i] = As[kk][lid.y + i * 16u];
        bv[i] = Bs[kk][lid.x + i * 16u];
      }
      for (var i = 0u; i < 4u; i++) {
        for (var j = 0u; j < 4u; j++) {
          acc[i][j] = fma(av[i], bv[j], acc[i][j]);
        }
      }
    }
    workgroupBarrier();
  }
  for (var i = 0u; i < 4u; i++) {
    let m = mBase + lid.y + i * 16u;
    if (m >= p.M) { continue; }
    for (var j = 0u; j < 4u; j++) {
      let n = nBase + lid.x + j * 16u;
      if (n >= p.N) { continue; }
      var v = acc[i][j]${o.bias ? ' + B[n]' : ''};
      let yi = m * p.ys + p.yo + n;
      ${o.acc ? 'Y[yi] = Y[yi] + v;' : 'Y[yi] = v;'}
    }
  }
}`;
}

/** RMSNorm over rows: Y = X * rsqrt(mean(X^2) + eps) * w. One workgroup per row. */
export function rmsnormWGSL(sg: boolean): string {
	return /* wgsl */ `${sgEnable(sg)}
struct P { N: u32, xs: u32, xo: u32, ys: u32, yo: u32, eps: f32, _a: u32, _b: u32 }
@group(0) @binding(0) var<uniform> p: P;
@group(0) @binding(1) var<storage, read> X: array<f32>;
@group(0) @binding(2) var<storage, read> Wn: array<f32>;
@group(0) @binding(3) var<storage, read_write> Y: array<f32>;
var<workgroup> part: array<f32, 256>;

@compute @workgroup_size(256)
fn main(@builtin(workgroup_id) wid: vec3<u32>, @builtin(local_invocation_index) li: u32) {
  let xb = wid.x * p.xs + p.xo;
  let yb = wid.x * p.ys + p.yo;
  var ss = 0.0;
  for (var i = li; i < p.N; i += 256u) { let v = X[xb + i]; ss = fma(v, v, ss); }
  part[li] = ss;
  workgroupBarrier();
  for (var off = 128u; off > 0u; off = off >> 1u) {
    if (li < off) { part[li] = part[li] + part[li + off]; }
    workgroupBarrier();
  }
  let inv = inverseSqrt(part[0] / f32(p.N) + p.eps);
  for (var i = li; i < p.N; i += 256u) { Y[yb + i] = X[xb + i] * inv * Wn[i]; }
}`;
}

/**
 * Rotary embedding, in place on fused qkv rows. Heads 0..nh-1 cover q and k (contiguous at
 * the start of each row). Position = base + row % L, base from the uniform or posbuf[0].
 */
export const ropeWGSL = /* wgsl */ `
struct P { rows: u32, L: u32, pos0: u32, usePos: u32, stride: u32, nh: u32, _a: u32, _b: u32 }
@group(0) @binding(0) var<uniform> p: P;
@group(0) @binding(1) var<storage, read_write> QKV: array<f32>;
@group(0) @binding(2) var<storage, read> COS: array<f32>;
@group(0) @binding(3) var<storage, read> SIN: array<f32>;
@group(0) @binding(4) var<storage, read> POS: array<u32>;

@compute @workgroup_size(64)
fn main(@builtin(global_invocation_id) gid: vec3<u32>) {
  let i = gid.x;          // 0..63 within a head
  let h = gid.y;          // head
  let row = gid.z;
  if (i >= 64u || h >= p.nh || row >= p.rows) { return; }
  var base = p.pos0;
  if (p.usePos != 0u) { base = POS[0]; }
  let pos = base + row % p.L;
  let o = row * p.stride + h * 128u;
  let a = QKV[o + i];
  let b = QKV[o + i + 64u];
  let c = COS[pos * 64u + i];
  let s = SIN[pos * 64u + i];
  QKV[o + i] = a * c - b * s;
  QKV[o + i + 64u] = b * c + a * s;
}`;

/** Write K and V rows from fused qkv ([B, L, stride]) into a [B][kvh][cacheLen][128] cache at pos0 + l. */
export const kvWriteWGSL = /* wgsl */ `
struct P { L: u32, stride: u32, koff: u32, voff: u32, cacheLen: u32, pos0: u32, usePos: u32, kvh: u32 }
@group(0) @binding(0) var<uniform> p: P;
@group(0) @binding(1) var<storage, read> QKV: array<f32>;
@group(0) @binding(2) var<storage, read_write> KC: array<f32>;
@group(0) @binding(3) var<storage, read_write> VC: array<f32>;
@group(0) @binding(4) var<storage, read> POS: array<u32>;

@compute @workgroup_size(128)
fn main(@builtin(global_invocation_id) gid: vec3<u32>) {
  let d = gid.x;
  let h = gid.y;
  let bl = gid.z;
  if (d >= 128u || h >= p.kvh) { return; }
  let b = bl / p.L;
  let l = bl % p.L;
  var base = p.pos0;
  if (p.usePos != 0u) { base = POS[0]; }
  let dst = ((b * p.kvh + h) * p.cacheLen + base + l) * 128u + d;
  let src = bl * p.stride + h * 128u + d;
  KC[dst] = QKV[src + p.koff];
  VC[dst] = QKV[src + p.voff];
}`;

/**
 * Attention scores: S[b, h, l, s] = scale * <q[b, l, h], k[b, h / group, s]>, -inf where masked.
 * Keys visible to query l: s < nkeys and, if causal, s <= past + l. With usePos, nkeys = POS[0] + 1.
 */
export const attnScoresWGSL = /* wgsl */ `
struct P {
  L: u32, S: u32, H: u32, group: u32, causal: u32, past: u32, usePos: u32, qs: u32,
  qo: u32, ks: u32, ko: u32, kb: u32, kh: u32, scale: f32, qb: u32, _b: u32
}
@group(0) @binding(0) var<uniform> p: P;
@group(0) @binding(1) var<storage, read> Q: array<vec4<f32>>;
@group(0) @binding(2) var<storage, read> Kb: array<vec4<f32>>;
@group(0) @binding(3) var<storage, read_write> SC: array<f32>;
@group(0) @binding(4) var<storage, read> POS: array<u32>;

@compute @workgroup_size(64)
fn main(@builtin(global_invocation_id) gid: vec3<u32>) {
  let s = gid.x;
  let l = gid.y;
  let bh = gid.z;   // b * H + h
  if (s >= p.S || l >= p.L) { return; }
  let h = bh % p.H;
  let b = bh / p.H;
  var nkeys = p.S;
  if (p.usePos != 0u) { nkeys = POS[0] + 1u; }
  let out = ((b * p.H + h) * p.L + l) * p.S + s;
  var visible = s < nkeys;
  if (p.causal != 0u && s > p.past + l) { visible = false; }
  if (!visible) { SC[out] = -3.0e38; return; }
  let qb = (b * p.qb + l * p.qs + p.qo + h * 128u) / 4u;
  let kb = (b * p.kb + (h / p.group) * p.kh + s * p.ks + p.ko) / 4u;
  var acc = 0.0;
  for (var d = 0u; d < 32u; d++) { acc += dot(Q[qb + d], Kb[kb + d]); }
  SC[out] = acc * p.scale;
}`;

/** Softmax over scores and weighted sum of V. One workgroup (128 threads = head dim) per (b, l, h). */
export const attnPvWGSL = /* wgsl */ `
struct P {
  L: u32, S: u32, H: u32, group: u32, vs: u32, vo: u32, vb: u32, vh: u32,
  os: u32, oo: u32, usePos: u32, _a: u32, _b: u32, _c: u32, _d: u32, _e: u32
}
@group(0) @binding(0) var<uniform> p: P;
@group(0) @binding(1) var<storage, read> SC: array<f32>;
@group(0) @binding(2) var<storage, read> V: array<f32>;
@group(0) @binding(3) var<storage, read_write> O: array<f32>;
@group(0) @binding(4) var<storage, read> POS: array<u32>;
var<workgroup> red: array<f32, 128>;

@compute @workgroup_size(128)
fn main(@builtin(workgroup_id) wid: vec3<u32>, @builtin(local_invocation_index) d: u32) {
  let l = wid.x;
  let h = wid.y;
  let b = wid.z;
  var nkeys = p.S;
  if (p.usePos != 0u) { nkeys = POS[0] + 1u; }
  let sb = ((b * p.H + h) * p.L + l) * p.S;
  var mx = -3.4e38;
  for (var s = d; s < nkeys; s += 128u) { mx = max(mx, SC[sb + s]); }
  red[d] = mx;
  workgroupBarrier();
  for (var off = 64u; off > 0u; off = off >> 1u) {
    if (d < off) { red[d] = max(red[d], red[d + off]); }
    workgroupBarrier();
  }
  mx = red[0];
  workgroupBarrier();
  var sum = 0.0;
  for (var s = d; s < nkeys; s += 128u) { sum += exp(SC[sb + s] - mx); }
  red[d] = sum;
  workgroupBarrier();
  for (var off = 64u; off > 0u; off = off >> 1u) {
    if (d < off) { red[d] = red[d] + red[d + off]; }
    workgroupBarrier();
  }
  let inv = 1.0 / red[0];
  let vbase = b * p.vb + (h / p.group) * p.vh + p.vo + d;
  var acc = 0.0;
  for (var s = 0u; s < nkeys; s++) {
    acc = fma(exp(SC[sb + s] - mx), V[vbase + s * p.vs], acc);
  }
  O[(b * p.L + l) * p.os + p.oo + h * 128u + d] = acc * inv;
}`;

/**
 * `attnPvWGSL` for rows of at most `T` keys (T a power of two <= 128, the key count fixed by p.S),
 * without workgroup memory or barriers, giving the same bits: every thread finds the row maximum
 * itself (max is exact in any order) and adds the exp terms in the exact tree attnPvWGSL's 128 lanes
 * use (lane s holds term s, lanes >= the key count hold 0, then lower + upper halves at offsets
 * T/2 .. 1; the levels above T only add those zeros). The weighted sum of V and the final scale are
 * the same expressions. One workgroup of 128 threads (head dim) per (query, head, sequence).
 */
export function attnPvSmallWGSL(T: number): string {
	if (T < 1 || T > 128 || (T & (T - 1)) !== 0) throw new Error(`attnPvSmallWGSL: T=${T} must be a power of two <= 128`);
	const terms: string[] = [];
	for (let i = 0; i < T; i++) terms.push(`var e${i} = select(0.0, exp(SC[sb + ${i}u] - mx), ${i}u < nkeys);`);
	for (let off = T / 2; off >= 1; off /= 2) for (let i = 0; i < off; i++) terms.push(`e${i} = e${i} + e${i + off};`);
	return /* wgsl */ `
struct P {
  L: u32, S: u32, H: u32, group: u32, vs: u32, vo: u32, vb: u32, vh: u32,
  os: u32, oo: u32, usePos: u32, _a: u32, _b: u32, _c: u32, _d: u32, _e: u32
}
@group(0) @binding(0) var<uniform> p: P;
@group(0) @binding(1) var<storage, read> SC: array<f32>;
@group(0) @binding(2) var<storage, read> V: array<f32>;
@group(0) @binding(3) var<storage, read_write> O: array<f32>;
@group(0) @binding(4) var<storage, read> POS: array<u32>;

@compute @workgroup_size(128)
fn main(@builtin(workgroup_id) wid: vec3<u32>, @builtin(local_invocation_index) d: u32) {
  let l = wid.x;
  let h = wid.y;
  let b = wid.z;
  var nkeys = p.S;
  if (p.usePos != 0u) { nkeys = POS[0] + 1u; }
  let sb = ((b * p.H + h) * p.L + l) * p.S;
  var mx = -3.4e38;
  for (var s = 0u; s < nkeys; s++) { mx = max(mx, SC[sb + s]); }
  ${terms.join('\n  ')}
  let inv = 1.0 / e0;
  let vbase = b * p.vb + (h / p.group) * p.vh + p.vo + d;
  var acc = 0.0;
  for (var s = 0u; s < nkeys; s++) {
    acc = fma(exp(SC[sb + s] - mx), V[vbase + s * p.vs], acc);
  }
  O[(b * p.L + l) * p.os + p.oo + h * 128u + d] = acc * inv;
}`;
}

/** SwiGLU gate: Y[m, i] = silu(G[m, i]) * G[m, I + i]. */
export const siluMulWGSL = /* wgsl */ `
struct P { M: u32, I: u32, _a: u32, _b: u32 }
@group(0) @binding(0) var<uniform> p: P;
@group(0) @binding(1) var<storage, read> G: array<f32>;
@group(0) @binding(2) var<storage, read_write> Y: array<f32>;
${SILU}
@compute @workgroup_size(256)
fn main(@builtin(global_invocation_id) gid: vec3<u32>) {
  let i = gid.x;
  let m = gid.y;
  if (i >= p.I || m >= p.M) { return; }
  let g = G[m * 2u * p.I + i];
  let u = G[m * 2u * p.I + p.I + i];
  Y[m * p.I + i] = silu(g) * u;
}`;

/**
 * Strided 2-D copy: D[r * ds + do + c] = S[r * ss + so + c]. The offsets can be shifted by
 * POS[1] (the patch index) times sm / dm, which is how per-patch rows are addressed without
 * re-recording. ss = 0 broadcasts one source row.
 */
export const copyWGSL = /* wgsl */ `
struct P { rows: u32, cols: u32, ss: u32, so: u32, ds: u32, do_: u32, sm: u32, dm: u32 }
@group(0) @binding(0) var<uniform> p: P;
@group(0) @binding(1) var<storage, read> S: array<f32>;
@group(0) @binding(2) var<storage, read_write> D: array<f32>;
@group(0) @binding(3) var<storage, read> POS: array<u32>;

@compute @workgroup_size(256)
fn main(@builtin(global_invocation_id) gid: vec3<u32>) {
  let c = gid.x;
  let r = gid.y;
  if (c >= p.cols || r >= p.rows) { return; }
  let i = POS[1];
  D[r * p.ds + p.do_ + i * p.dm + c] = S[r * p.ss + p.so + i * p.sm + c];
}`;

/** stop[POS[1] * B + b] = argmax(logits[b, 0..2]) (first index wins ties, like mx.argmax). */
export const stopWGSL = /* wgsl */ `
struct P { B: u32, _a: u32, _b: u32, _c: u32 }
@group(0) @binding(0) var<uniform> p: P;
@group(0) @binding(1) var<storage, read> LG: array<f32>;
@group(0) @binding(2) var<storage, read_write> STOP: array<u32>;
@group(0) @binding(3) var<storage, read> POS: array<u32>;
@compute @workgroup_size(1)
fn main(@builtin(workgroup_id) wid: vec3<u32>) {
  let b = wid.x;
  STOP[POS[1] * p.B + b] = select(0u, 1u, LG[b * 2u + 1u] > LG[b * 2u]);
}`;

/**
 * Orthogonal-projection CFG + Euler step (CaramelEngine._get_flow_step):
 * st = <pos, neg> / (<neg, neg> + 1e-8); guided = neg*st + w*(pos - neg*st); x -= dt * guided.
 * Workgroup b handles batch element b: cond rows [posRow + b*seq .. +4), uncond [negRow + b*seq .. +4).
 */
export function guidanceWGSL(sg: boolean): string {
	return /* wgsl */ `${sgEnable(sg)}
struct P { posRow: u32, negRow: u32, w: f32, dt: f32, seq: u32, _a: u32, _b: u32, _c: u32 }
@group(0) @binding(0) var<uniform> p: P;
@group(0) @binding(1) var<storage, read> VEL: array<f32>;
@group(0) @binding(2) var<storage, read_write> X: array<f32>;
var<workgroup> r1: array<f32, 256>;
var<workgroup> r2: array<f32, 256>;

@compute @workgroup_size(256)
fn main(@builtin(workgroup_id) wid: vec3<u32>, @builtin(local_invocation_index) i: u32) {
  let b = wid.x;
  let pv = VEL[(p.posRow + b * p.seq) * 64u + i];
  let nv = VEL[(p.negRow + b * p.seq) * 64u + i];
  r1[i] = pv * nv;
  r2[i] = nv * nv;
  workgroupBarrier();
  for (var off = 128u; off > 0u; off = off >> 1u) {
    if (i < off) { r1[i] = r1[i] + r1[i + off]; r2[i] = r2[i] + r2[i + off]; }
    workgroupBarrier();
  }
  let st = r1[0] / (r2[0] + 1e-8);
  let base = nv * st;
  let guided = base + p.w * (pv - base);
  X[b * 256u + i] = X[b * 256u + i] - p.dt * guided;
}`;
}

/** Snake activation, optionally after a per-channel affine: y = z + sin(a z)^2 / (a + 1e-9). */
export function snakeWGSL(affine: boolean): string {
	return /* wgsl */ `
struct P { n: u32, C: u32, _a: u32, _b: u32 }
@group(0) @binding(0) var<uniform> p: P;
@group(0) @binding(1) var<storage, read> X: array<f32>;
@group(0) @binding(2) var<storage, read_write> Y: array<f32>;
@group(0) @binding(3) var<storage, read> A: array<f32>;
${affine ? '@group(0) @binding(4) var<storage, read> SCL: array<f32>;\n@group(0) @binding(5) var<storage, read> SB: array<f32>;' : ''}
@compute @workgroup_size(256)
fn main(@builtin(global_invocation_id) gid: vec3<u32>, @builtin(num_workgroups) nwg: vec3<u32>) {
  let i = gid.x + gid.y * nwg.x * 256u;
  if (i >= p.n) { return; }
  let c = i % p.C;
  var z = X[i];
  ${affine ? 'z = z * SCL[c] + SB[c];' : ''}
  let a = A[c];
  let s = sin(a * z);
  Y[i] = z + (1.0 / (a + 1e-9)) * (s * s);
}`;
}

/**
 * Causal depthwise conv (kernel 7, dilation d) with left context from HIST (pad = 6d rows):
 * Y[t, c] = b[c] + sum_j w[c, j] * in(t + j d - pad, c), in(i < 0) = HIST[pad + i, c].
 */
export const dwconvWGSL = /* wgsl */ `
struct P { T: u32, C: u32, dil: u32, pad: u32 }
@group(0) @binding(0) var<uniform> p: P;
@group(0) @binding(1) var<storage, read> X: array<f32>;
@group(0) @binding(2) var<storage, read> HIST: array<f32>;
@group(0) @binding(3) var<storage, read> Wt: array<f32>;
@group(0) @binding(4) var<storage, read> Bc: array<f32>;
@group(0) @binding(5) var<storage, read_write> Y: array<f32>;
@compute @workgroup_size(64, 4)
fn main(@builtin(global_invocation_id) gid: vec3<u32>) {
  let c = gid.x;
  let t = gid.y + gid.z * 4u * 65535u;
  if (c >= p.C || t >= p.T) { return; }
  var acc = Bc[c];
  for (var j = 0u; j < 7u; j++) {
    let src = i32(t + j * p.dil) - i32(p.pad);
    var v: f32;
    if (src < 0) { v = HIST[u32(i32(p.pad) + src) * p.C + c]; } else { v = X[u32(src) * p.C + c]; }
    acc = fma(Wt[c * 7u + j], v, acc);
  }
  Y[t * p.C + c] = acc;
}`;

/** New causal-conv history: the last `pad` rows of concat(HIST, X). Writes to TMP. */
export const histWGSL = /* wgsl */ `
struct P { T: u32, C: u32, pad: u32, _a: u32 }
@group(0) @binding(0) var<uniform> p: P;
@group(0) @binding(1) var<storage, read> X: array<f32>;
@group(0) @binding(2) var<storage, read> HIST: array<f32>;
@group(0) @binding(3) var<storage, read_write> TMP: array<f32>;
@compute @workgroup_size(64, 4)
fn main(@builtin(global_invocation_id) gid: vec3<u32>) {
  let c = gid.x;
  let r = gid.y;
  if (c >= p.C || r >= p.pad) { return; }
  let src = i32(p.T) - i32(p.pad) + i32(r);
  var v: f32;
  if (src < 0) { v = HIST[u32(i32(p.pad) + src) * p.C + c]; } else { v = X[u32(src) * p.C + c]; }
  TMP[r * p.C + c] = v;
}`;

/**
 * Transposed-conv overlap-add. Z[t] holds 2s output rows (k, co) for input frame t:
 * Y[t s + r, co] = Z[t, r, co] + (t > 0 ? Z[t-1, s + r, co] : TAIL[r, co]) + b[co].
 */
export const overlapWGSL = /* wgsl */ `
struct P { T: u32, s: u32, C: u32, _a: u32 }
@group(0) @binding(0) var<uniform> p: P;
@group(0) @binding(1) var<storage, read> Z: array<f32>;
@group(0) @binding(2) var<storage, read> TAIL: array<f32>;
@group(0) @binding(3) var<storage, read> Bc: array<f32>;
@group(0) @binding(4) var<storage, read_write> Y: array<f32>;
@compute @workgroup_size(64, 4)
fn main(@builtin(global_invocation_id) gid: vec3<u32>) {
  let co = gid.x;
  let o = gid.y + gid.z * 4u * 65535u;   // output row
  if (co >= p.C || o >= p.T * p.s) { return; }
  let t = o / p.s;
  let r = o % p.s;
  let zrow = 2u * p.s * p.C;
  var v = Z[t * zrow + r * p.C + co];
  if (t > 0u) { v += Z[(t - 1u) * zrow + (p.s + r) * p.C + co]; } else { v += TAIL[r * p.C + co]; }
  Y[o * p.C + co] = v + Bc[co];
}`;

/** Final causal conv 32 -> 1 (kernel 7) with history, then tanh. */
export const outconvWGSL = /* wgsl */ `
struct P { T: u32, C: u32, pad: u32, _a: u32 }
@group(0) @binding(0) var<uniform> p: P;
@group(0) @binding(1) var<storage, read> X: array<f32>;
@group(0) @binding(2) var<storage, read> HIST: array<f32>;
@group(0) @binding(3) var<storage, read> Wt: array<f32>;
@group(0) @binding(4) var<storage, read> Bc: array<f32>;
@group(0) @binding(5) var<storage, read_write> Y: array<f32>;
${TANH}
@compute @workgroup_size(256)
fn main(@builtin(global_invocation_id) gid: vec3<u32>, @builtin(num_workgroups) nwg: vec3<u32>) {
  let t = gid.x + gid.y * nwg.x * 256u;
  if (t >= p.T) { return; }
  var acc = Bc[0];
  for (var j = 0u; j < 7u; j++) {
    let src = i32(t + j) - i32(p.pad);
    for (var c = 0u; c < p.C; c++) {
      var v: f32;
      if (src < 0) { v = HIST[u32(i32(p.pad) + src) * p.C + c]; } else { v = X[u32(src) * p.C + c]; }
      acc = fma(Wt[j * p.C + c], v, acc);
    }
  }
  Y[t] = tanh_safe(acc);
}`;

export interface TiledSpec {
	fmt: WFmt;
	bias: boolean;
	act: Act;
	acc: boolean;
	/** Write raw partial sums to PART[split] instead of the epilogue (split-K). */
	split: boolean;
	/** m-quads per tile (BM = 4 MQ); threads = 16 MQ. */
	MQ: number;
	/** n-quads per thread (BN = 64 NO). */
	NO: number;
	G?: number;
	fsqScale?: number;
}

/**
 * Register-tiled GEMM for M >= 2: Y[M, N] = X[M, K] W[N, K]^T. A workgroup of 16 MQ threads
 * computes a (4 MQ) x (64 NO) tile, each thread 4 rows x 4 NO columns, staging a 32-wide K
 * slice of X and of W (dequantised to f32) through workgroup memory. Workgroup memory is only
 * ever written as whole vec4s: per-component writes from different threads compile to racy
 * read-modify-writes on Metal. wid.z selects a K range for split-K.
 */
export function tiledWGSL(s: TiledSpec): string {
	const { MQ, NO } = s;
	const T = 16 * MQ;
	const NQ = 16 * NO;
	const PAD = NQ + 1;
	const asym = s.fmt === 'q4a' || s.fmt === 'q3a';
	const quant = s.fmt === 'q8' || s.fmt === 'q4' || asym;
	const KC = s.fmt === 'q4' || s.fmt === 'q4a' || s.fmt === 'q3a' ? 8 : 4; // k values per W staging item
	const wDecl = {
		bf16: 'array<vec2<u32>>',
		f32: 'array<vec4<f32>>',
		q8: 'array<u32>',
		q4: 'array<u32>',
		q4a: 'array<u32>',
		q3a: 'array<u32>'
	}[s.fmt];
	// Row n, elements [e, e + KC) -> r[i][0..KC)
	const loadRow = {
		bf16: `let u = W[e / 4u];
        r[i][0] = bitcast<f32>(u.x << 16u); r[i][1] = bitcast<f32>(u.x & 0xffff0000u);
        r[i][2] = bitcast<f32>(u.y << 16u); r[i][3] = bitcast<f32>(u.y & 0xffff0000u);`,
		f32: `let u = W[e / 4u]; r[i][0] = u.x; r[i][1] = u.y; r[i][2] = u.z; r[i][3] = u.w;`,
		q8: `let u = W[e / 4u]; let sc = S[e / G];
        r[i][0] = f32(i32(u << 24u) >> 24u) * sc; r[i][1] = f32(i32(u << 16u) >> 24u) * sc;
        r[i][2] = f32(i32(u << 8u) >> 24u) * sc; r[i][3] = f32(i32(u) >> 24u) * sc;`,
		q4: `let u = W[e / 8u]; let sc = S[e / G];
        r[i][0] = f32(i32(u << 28u) >> 28u) * sc; r[i][1] = f32(i32(u << 24u) >> 28u) * sc;
        r[i][2] = f32(i32(u << 20u) >> 28u) * sc; r[i][3] = f32(i32(u << 16u) >> 28u) * sc;
        r[i][4] = f32(i32(u << 12u) >> 28u) * sc; r[i][5] = f32(i32(u << 8u) >> 28u) * sc;
        r[i][6] = f32(i32(u << 4u) >> 28u) * sc; r[i][7] = f32(i32(u) >> 28u) * sc;`,
		q4a: `let u = W[e / 8u]; let sm = unpack2x16float(S[e / G]);
        r[i][0] = f32(u & 0xfu) * sm.x + sm.y; r[i][1] = f32((u >> 4u) & 0xfu) * sm.x + sm.y;
        r[i][2] = f32((u >> 8u) & 0xfu) * sm.x + sm.y; r[i][3] = f32((u >> 12u) & 0xfu) * sm.x + sm.y;
        r[i][4] = f32((u >> 16u) & 0xfu) * sm.x + sm.y; r[i][5] = f32((u >> 20u) & 0xfu) * sm.x + sm.y;
        r[i][6] = f32((u >> 24u) & 0xfu) * sm.x + sm.y; r[i][7] = f32((u >> 28u) & 0xfu) * sm.x + sm.y;`,
		q3a: `let blk = e / 32u;
        let w0 = W[blk * 3u]; let w1 = W[blk * 3u + 1u]; let w2 = W[blk * 3u + 2u];
        let sm = unpack2x16float(S[e / G]);
        let base3 = kq * 8u;
        for (var j = 0u; j < 8u; j++) { r[i][j] = f32(unpack3(w0, w1, w2, base3 + j)) * sm.x + sm.y; }`
	}[s.fmt];
	let b = 4;
	const extra: string[] = [];
	if (quant) extra.push(`@group(0) @binding(${b++}) var<storage, read> S: array<${asym ? 'u32' : 'f32'}>;`);
	if (s.bias && !s.split) extra.push(`@group(0) @binding(${b++}) var<storage, read> B: array<f32>;`);
	const fma: string[] = [];
	for (let o = 0; o < NO; o++) {
		fma.push(`let b${o} = Bs[kk * ${PAD}u + ${o * 16}u + tn];`);
		for (let i = 0; i < 4; i++) fma.push(`acc[${i + 4 * o}] = fma(vec4<f32>(a[${i}]), b${o}, acc[${i + 4 * o}]);`);
	}
	const store = s.split
		? `PART[(wid.z * p.M + m) * p.N + n] = acc[i + 4u * o][j];`
		: `var v = acc[i + 4u * o][j]${s.bias ? ' + B[n]' : ''};
          ${actExpr(s.act, s.fsqScale)}
          let yi = m * p.ys + p.yo + n;
          ${s.acc ? 'Y[yi] = Y[yi] + v;' : 'Y[yi] = v;'}`;
	return /* wgsl */ `
struct P { M: u32, N: u32, K: u32, xs: u32, xo: u32, ys: u32, yo: u32, kPer: u32 }
@group(0) @binding(0) var<uniform> p: P;
@group(0) @binding(1) var<storage, read> X: array<f32>;
@group(0) @binding(2) var<storage, read> W: ${wDecl};
@group(0) @binding(3) var<storage, read_write> ${s.split ? 'PART' : 'Y'}: array<f32>;
${extra.join('\n')}
${TANH}
${SILU}
${s.fmt === 'q3a' ? UNPACK3 : ''}
${quant ? `const G = ${s.G}u;` : ''}
var<workgroup> As: array<vec4<f32>, ${32 * MQ}>;   // [k][m-quad]
var<workgroup> Bs: array<vec4<f32>, ${32 * PAD}>;  // [k][n-quad], padded rows

@compute @workgroup_size(${T})
fn main(@builtin(workgroup_id) wid: vec3<u32>, @builtin(local_invocation_index) li: u32) {
  let n0 = wid.x * ${64 * NO}u;
  let m0 = wid.y * ${4 * MQ}u;
  let kBeg = wid.z * p.kPer;
  let kEnd = min(p.K, kBeg + p.kPer);
  let tm = li / 16u;
  let tn = li % 16u;
  var acc: array<vec4<f32>, ${4 * NO}>;
  for (var k0 = kBeg; k0 < kEnd; k0 += 32u) {
    for (var e = li; e < ${32 * MQ}u; e += ${T}u) {
      let q = e % ${MQ}u;
      let kk = e / ${MQ}u;
      var v = vec4<f32>(0.0);
      for (var i = 0u; i < 4u; i++) {
        let m = m0 + q * 4u + i;
        if (m < p.M) { v[i] = X[m * p.xs + p.xo + k0 + kk]; }
      }
      As[e] = v;
    }
    for (var e = li; e < ${NQ * (32 / KC)}u; e += ${T}u) {
      let kq = e % ${32 / KC}u;
      let nq = e / ${32 / KC}u;
      var r: array<array<f32, ${KC}>, 4>;
      for (var i = 0u; i < 4u; i++) {
        let n = n0 + nq * 4u + i;
        if (n < p.N) {
          let e = n * p.K + k0 + kq * ${KC}u;
          ${loadRow}
        }
      }
      for (var j = 0u; j < ${KC}u; j++) {
        Bs[(kq * ${KC}u + j) * ${PAD}u + nq] = vec4<f32>(r[0][j], r[1][j], r[2][j], r[3][j]);
      }
    }
    workgroupBarrier();
    for (var kk = 0u; kk < 32u; kk++) {
      let a = As[kk * ${MQ}u + tm];
      ${fma.join('\n      ')}
    }
    workgroupBarrier();
  }
  for (var i = 0u; i < 4u; i++) {
    let m = m0 + tm * 4u + i;
    if (m >= p.M) { continue; }
    for (var o = 0u; o < ${NO}u; o++) {
      for (var j = 0u; j < 4u; j++) {
        let n = n0 + o * 64u + tn * 4u + j;
        if (n >= p.N) { continue; }
        ${store}
      }
    }
  }
}`;
}

/** Sum split-K partials and apply the epilogue: Y[m, n] (+)= act(sum_s PART[s, m, n] + b[n]). */
export function splitReduceWGSL(o: { bias: boolean; act: Act; acc: boolean; fsqScale?: number }): string {
	return /* wgsl */ `
struct P { M: u32, N: u32, splits: u32, ys: u32, yo: u32, _a: u32, _b: u32, _c: u32 }
@group(0) @binding(0) var<uniform> p: P;
@group(0) @binding(1) var<storage, read> PART: array<f32>;
@group(0) @binding(2) var<storage, read_write> Y: array<f32>;
${o.bias ? '@group(0) @binding(3) var<storage, read> B: array<f32>;' : ''}
${TANH}
${SILU}
@compute @workgroup_size(256)
fn main(@builtin(global_invocation_id) gid: vec3<u32>) {
  let n = gid.x;
  let m = gid.y;
  if (n >= p.N || m >= p.M) { return; }
  var v = 0.0;
  for (var s = 0u; s < p.splits; s++) { v += PART[(s * p.M + m) * p.N + n]; }
  ${o.bias ? 'v += B[n];' : ''}
  ${actExpr(o.act, o.fsqScale)}
  let yi = m * p.ys + p.yo + n;
  ${o.acc ? 'Y[yi] = Y[yi] + v;' : 'Y[yi] = v;'}
}`;
}

/**
 * Group quantisation of bf16 weights on the GPU (same formats as quant.ts):
 * one thread per group of G values.
 */
export function quantizeWGSL(fmt: 'q8' | 'q4' | 'q4a' | 'q3a', G: number): string {
	const asym = fmt === 'q4a' || fmt === 'q3a';
	const per = fmt === 'q8' ? 4 : 8;
	const bits = fmt === 'q8' ? 8 : 4;
	const qmax = fmt === 'q8' ? 127 : fmt === 'q4a' ? 15 : 7;
	const body = asym
		? `var minVal = val(base);
  var maxVal = minVal;
  for (var j = 1u; j < ${G}u; j++) {
    let v = val(base + j);
    minVal = min(minVal, v);
    maxVal = max(maxVal, v);
  }
  let scale = (maxVal - minVal) / ${qmax}.0;
  let sm_packed = pack2x16float(vec2<f32>(scale, minVal));
  SC[g] = sm_packed;
  let sm = unpack2x16float(sm_packed);
  var inv = 0.0;
  if (sm.x > 0.0) { inv = 1.0 / sm.x; }
  ${
		fmt === 'q4a'
			? `for (var j = 0u; j < ${G}u; j += 8u) {
    var word = 0u;
    for (var e = 0u; e < 8u; e++) {
      let q = select(0.0, clamp(floor((val(base + j + e) - sm.y) * inv + 0.5), 0.0, 15.0), sm.x > 0.0);
      word = word | ((u32(q) & 15u) << (e * 4u));
    }
    WQ[(base + j) / 8u] = word;
  }`
			: `for (var b = 0u; b < ${G / 32}u; b++) {
    var w0 = 0u;
    var w1 = 0u;
    var w2 = 0u;
    let bbase = base + b * 32u;
    for (var i = 0u; i < 32u; i++) {
      let q = u32(select(0.0, clamp(floor((val(bbase + i) - sm.y) * inv + 0.5), 0.0, 7.0), sm.x > 0.0));
      let bit = i * 3u;
      let wi = bit >> 5u;
      let sh = bit & 31u;
      if (wi == 0u) {
        w0 |= q << sh;
        if (sh > 29u) { w1 |= q >> (32u - sh); }
      } else if (wi == 1u) {
        w1 |= q << sh;
        if (sh > 29u) { w2 |= q >> (32u - sh); }
      } else {
        w2 |= q << sh;
      }
    }
    let wbase = (bbase / 32u) * 3u;
    WQ[wbase] = w0;
    WQ[wbase + 1u] = w1;
    WQ[wbase + 2u] = w2;
  }`
	}`
		: `var amax = 0.0;
  for (var j = 0u; j < ${G}u; j++) { amax = max(amax, abs(val(base + j))); }
  let scale = amax / ${qmax}.0;
  SC[g] = scale;
  var inv = 0.0;
  if (scale > 0.0) { inv = 1.0 / scale; }
  for (var j = 0u; j < ${G}u; j += ${per}u) {
    var word = 0u;
    for (var e = 0u; e < ${per}u; e++) {
      let q = clamp(floor(val(base + j + e) * inv + 0.5), -${qmax}.0, ${qmax}.0);
      word = word | ((u32(i32(q)) & ${(1 << bits) - 1}u) << (e * ${bits}u));
    }
    WQ[(base + j) / ${per}u] = word;
  }`;
	return /* wgsl */ `
struct P { groups: u32, _a: u32, _b: u32, _c: u32 }
@group(0) @binding(0) var<uniform> p: P;
@group(0) @binding(1) var<storage, read> SRC: array<u32>;
@group(0) @binding(2) var<storage, read_write> WQ: array<u32>;
@group(0) @binding(3) var<storage, read_write> SC: array<${asym ? 'u32' : 'f32'}>;
fn val(i: u32) -> f32 {
  let u = SRC[i / 2u];
  return select(bitcast<f32>(u & 0xffff0000u), bitcast<f32>(u << 16u), i % 2u == 0u);
}
@compute @workgroup_size(64)
fn main(@builtin(global_invocation_id) gid: vec3<u32>, @builtin(num_workgroups) nwg: vec3<u32>) {
  let g = gid.x + gid.y * nwg.x * 64u;
  if (g >= p.groups) { return; }
  let base = g * ${G}u;
  ${body}
}`;
}
