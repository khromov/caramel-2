/**
 * Fast Mali-G78 (Valhall) & subgroup-accelerated WGSL kernels.
 * Extended with full epilogue support (bias, acc, act, stride/offset views)
 * and 16/32 subgroup width compatibility.
 */
import type { Act } from './kernels';

const TANH = /* wgsl */ `fn tanh_safe(x: f32) -> f32 { return tanh(clamp(x, -15.0, 15.0)); }`;
const SILU = /* wgsl */ `fn silu(x: f32) -> f32 { return x * (1.0 / (1.0 + exp(-x))); }`;

function actExpr(act: Act, fsqScale = 9): string {
	if (act === 'silu') return 'v = silu(v);';
	if (act === 'fsq') {
		const sc = Number.isInteger(fsqScale) ? `${fsqScale}.0` : String(fsqScale);
		return `v = round(tanh_safe(v) * ${sc}) / ${sc};`;
	}
	return '';
}

function sg16Helper(sgSize: number, op: 'add' | 'max'): string {
	if (sgSize === 16) return '';
	if (op === 'add') {
		return /* wgsl */ `
fn sg16_add(v_in: f32) -> f32 {
  var v = v_in;
  v += subgroupShuffleXor(v, 8u);
  v += subgroupShuffleXor(v, 4u);
  v += subgroupShuffleXor(v, 2u);
  v += subgroupShuffleXor(v, 1u);
  return v;
}`;
	}
	return /* wgsl */ `
fn sg16_max(v_in: f32) -> f32 {
  var v = v_in;
  v = max(v, subgroupShuffleXor(v, 8u));
  v = max(v, subgroupShuffleXor(v, 4u));
  v = max(v, subgroupShuffleXor(v, 2u));
  v = max(v, subgroupShuffleXor(v, 1u));
  return v;
}`;
}

function storeScalar(yExpr: string, valExpr: string, bias: boolean, act: Act, acc: boolean, fsqScale?: number): string {
	return `{
      var v = ${valExpr}${bias ? ' + B[n]' : ''};
      ${actExpr(act, fsqScale)}
      let yi = ${yExpr};
      ${acc ? 'Y[yi] = Y[yi] + v;' : 'Y[yi] = v;'}
    }`;
}

function storeVec4(mExpr: string, nExpr: string, cExpr: string, bias: boolean, act: Act, acc: boolean, fsqScale?: number): string {
	if (!bias && act === 'none' && !acc) {
		return `
  if (${mExpr} < p.M) {
    let o = (${mExpr}) * p.ys + p.yo + (${nExpr});
    if (${nExpr} + 3u < p.N) { Y[o]=${cExpr}.x; Y[o+1u]=${cExpr}.y; Y[o+2u]=${cExpr}.z; Y[o+3u]=${cExpr}.w; }
    else {
      if (${nExpr} + 0u < p.N) { Y[o+0u]=${cExpr}.x; }
      if (${nExpr} + 1u < p.N) { Y[o+1u]=${cExpr}.y; }
      if (${nExpr} + 2u < p.N) { Y[o+2u]=${cExpr}.z; }
    }
  }`;
	}
	return `
  if (${mExpr} < p.M) {
    for (var j = 0u; j < 4u; j++) {
      let n = (${nExpr}) + j;
      if (n >= p.N) { break; }
      ${storeScalar(`(${mExpr}) * p.ys + p.yo + n`, `${cExpr}[j]`, bias, act, acc, fsqScale)}
    }
  }`;
}

// ============================================================================
// Vocoder Kernels: V2 (f32 direct/repack + sg), V3 (f16 W + f32 X/acc + sg)
// ============================================================================

export function v2RepackF32WGSL(o: { tm?: number; tn?: number; wgX?: number; wgY?: number; bias: boolean; acc: boolean }): string {
	const tm = o.tm ?? 4;
	const tn = o.tn ?? 4;
	const wgX = o.wgX ?? 8;
	const wgY = o.wgY ?? 8;
	const tileM = tm * wgY;
	const tileN = tn * wgX;
	const accDecls = Array.from({ length: tm }, (_, m) => `var c${m} = vec4<f32>(0.0);`).join('\n  ');
	const rows = Array.from({ length: tm }, (_, m) => `
    {
      let xm = select(vec4<f32>(0.0), X[(m0 + ${m}u) * xsVec + xoVec + k4], m0 + ${m}u < p.M);
      c${m} += vec4<f32>(dot(xm, w0), dot(xm, w1), dot(xm, w2), dot(xm, w3));
    }`).join('');
	const stores = Array.from({ length: tm }, (_, m) => storeVec4(`m0 + ${m}u`, 'n0', `c${m}`, o.bias, 'none', o.acc)).join('');

	return /* wgsl */ `
struct P { M: u32, N: u32, K: u32, xs: u32, xo: u32, ys: u32, yo: u32, _pad: u32 }
@group(0) @binding(0) var<uniform> p: P;
@group(0) @binding(1) var<storage, read> X: array<vec4<f32>>;
@group(0) @binding(2) var<storage, read> W: array<vec4<f32>>;
@group(0) @binding(3) var<storage, read_write> Y: array<f32>;
${o.bias ? '@group(0) @binding(4) var<storage, read> B: array<f32>;' : ''}

@compute @workgroup_size(${wgX}, ${wgY})
fn main(@builtin(workgroup_id) wid: vec3<u32>, @builtin(local_invocation_id) lid: vec3<u32>) {
  let m0 = wid.y * ${tileM}u + lid.y * ${tm}u;
  let n0 = wid.x * ${tileN}u + lid.x * ${tn}u;
  let kVec = p.K >> 2u;
  let xsVec = p.xs >> 2u;
  let xoVec = p.xo >> 2u;
  ${accDecls}
  for (var k4 = 0u; k4 < kVec; k4++) {
    let wBase = wid.x * (kVec * ${tileN}u) + k4 * ${tileN}u + lid.x;
    let w0 = W[wBase + 0u * ${wgX}u];
    let w1 = W[wBase + 1u * ${wgX}u];
    let w2 = W[wBase + 2u * ${wgX}u];
    let w3 = W[wBase + 3u * ${wgX}u];
    ${rows}
  }
  ${stores}
}`;
}

export function v2SgF32WGSL(o: { mt: number; rpt: number; sgsPerWg: number; sgSize: number; bias: boolean; acc: boolean }): string {
	const { mt, rpt, sgsPerWg, sgSize } = o;
	const wgSize = 16 * sgsPerWg;
	const redFn = sgSize === 16 ? 'subgroupAdd' : 'sg16_add';
	const accDecls: string[] = [];
	for (let m = 0; m < mt; m++) for (let r = 0; r < rpt; r++) accDecls.push(`var a_${m}_${r} = 0.0;`);
	const inner: string[] = [];
	for (let m = 0; m < mt; m++) inner.push(`let x${m} = select(vec4<f32>(0.0), X[(m0 + ${m}u) * xsVec + xoVec + k], m0 + ${m}u < p.M);`);
	for (let r = 0; r < rpt; r++) {
		inner.push(`if (n0 + ${r}u < p.N) { let w = W[(n0 + ${r}u) * kVec + k];`);
		for (let m = 0; m < mt; m++) inner.push(`  a_${m}_${r} += dot(x${m}, w);`);
		inner.push(`}`);
	}
	const stores: string[] = [];
	for (let m = 0; m < mt; m++) {
		for (let r = 0; r < rpt; r++) {
			stores.push(`{ let s = ${redFn}(a_${m}_${r}); if (lane == 0u && m0 + ${m}u < p.M && n0 + ${r}u < p.N) { let n = n0 + ${r}u; ${storeScalar(`(m0 + ${m}u) * p.ys + p.yo + n`, 's', o.bias, 'none', o.acc)} } }`);
		}
	}
	return /* wgsl */ `
enable subgroups;
struct P { M: u32, N: u32, K: u32, xs: u32, xo: u32, ys: u32, yo: u32, _pad: u32 }
@group(0) @binding(0) var<uniform> p: P;
@group(0) @binding(1) var<storage, read> X: array<vec4<f32>>;
@group(0) @binding(2) var<storage, read> W: array<vec4<f32>>;
@group(0) @binding(3) var<storage, read_write> Y: array<f32>;
${o.bias ? '@group(0) @binding(4) var<storage, read> B: array<f32>;' : ''}
${sg16Helper(sgSize, 'add')}

@compute @workgroup_size(${wgSize})
fn main(@builtin(workgroup_id) wid: vec3<u32>, @builtin(local_invocation_index) li: u32) {
  let sg = li >> 4u;
  let lane = li & 15u;
  let n0 = (wid.x * ${sgsPerWg}u + sg) * ${rpt}u;
  let m0 = wid.y * ${mt}u;
  let kVec = p.K >> 2u;
  let xsVec = p.xs >> 2u;
  let xoVec = p.xo >> 2u;
  ${accDecls.join('\n  ')}
  for (var k = lane; k < kVec; k += 16u) {
    ${inner.join('\n    ')}
  }
  ${stores.join('\n  ')}
}`;
}

export function v3DirectF16WGSL(o: { tm?: number; tn?: number; wgX?: number; wgY?: number; repack: boolean; bias: boolean; acc: boolean }): string {
	const tm = o.tm ?? 4;
	const tn = o.tn ?? 4;
	const wgX = o.wgX ?? 8;
	const wgY = o.wgY ?? 8;
	const tileM = tm * wgY;
	const tileN = tn * wgX;
	const accDecls = Array.from({ length: tm }, (_, m) => `var c${m} = vec4<f32>(0.0);`).join('\n  ');
	const wLoad = o.repack
		? `let wBase0 = wid.x * (kVec * ${tileN}u) + k8 * ${2 * tileN}u + lid.x;
    let wBase1 = wBase0 + ${tileN}u;
    let w0a = W[wBase0 + 0u * ${wgX}u]; let w0b = W[wBase1 + 0u * ${wgX}u];
    let w1a = W[wBase0 + 1u * ${wgX}u]; let w1b = W[wBase1 + 1u * ${wgX}u];
    let w2a = W[wBase0 + 2u * ${wgX}u]; let w2b = W[wBase1 + 2u * ${wgX}u];
    let w3a = W[wBase0 + 3u * ${wgX}u]; let w3b = W[wBase1 + 3u * ${wgX}u];`
		: `let n0k = n0 * kVec + k8 * 2u;
    let w0a = select(vec4<f16>(0.0h), W[n0k + 0u * kVec], n0 + 0u < p.N);
    let w0b = select(vec4<f16>(0.0h), W[n0k + 0u * kVec + 1u], n0 + 0u < p.N);
    let w1a = select(vec4<f16>(0.0h), W[n0k + 1u * kVec], n0 + 1u < p.N);
    let w1b = select(vec4<f16>(0.0h), W[n0k + 1u * kVec + 1u], n0 + 1u < p.N);
    let w2a = select(vec4<f16>(0.0h), W[n0k + 2u * kVec], n0 + 2u < p.N);
    let w2b = select(vec4<f16>(0.0h), W[n0k + 2u * kVec + 1u], n0 + 2u < p.N);
    let w3a = select(vec4<f16>(0.0h), W[n0k + 3u * kVec], n0 + 3u < p.N);
    let w3b = select(vec4<f16>(0.0h), W[n0k + 3u * kVec + 1u], n0 + 3u < p.N);`;
	const rows = Array.from({ length: tm }, (_, m) => `
    {
      let xa = select(vec4<f16>(0.0h), vec4<f16>(X[(m0 + ${m}u) * xsVec + xoVec + k8 * 2u]), m0 + ${m}u < p.M);
      let xb = select(vec4<f16>(0.0h), vec4<f16>(X[(m0 + ${m}u) * xsVec + xoVec + k8 * 2u + 1u]), m0 + ${m}u < p.M);
      c${m} += vec4<f32>(vec4<f16>(dot(xa, w0a) + dot(xb, w0b), dot(xa, w1a) + dot(xb, w1b), dot(xa, w2a) + dot(xb, w2b), dot(xa, w3a) + dot(xb, w3b)));
    }`).join('');
	const stores = Array.from({ length: tm }, (_, m) => storeVec4(`m0 + ${m}u`, 'n0', `c${m}`, o.bias, 'none', o.acc)).join('');

	return /* wgsl */ `
enable f16;
struct P { M: u32, N: u32, K: u32, xs: u32, xo: u32, ys: u32, yo: u32, _pad: u32 }
@group(0) @binding(0) var<uniform> p: P;
@group(0) @binding(1) var<storage, read> X: array<vec4<f32>>;
@group(0) @binding(2) var<storage, read> W: array<vec4<f16>>;
@group(0) @binding(3) var<storage, read_write> Y: array<f32>;
${o.bias ? '@group(0) @binding(4) var<storage, read> B: array<f32>;' : ''}

@compute @workgroup_size(${wgX}, ${wgY})
fn main(@builtin(workgroup_id) wid: vec3<u32>, @builtin(local_invocation_id) lid: vec3<u32>) {
  let m0 = wid.y * ${tileM}u + lid.y * ${tm}u;
  let n0 = wid.x * ${tileN}u + lid.x * ${tn}u;
  let kVec = p.K >> 2u;
  let k8Count = p.K >> 3u;
  let xsVec = p.xs >> 2u;
  let xoVec = p.xo >> 2u;
  ${accDecls}
  for (var k8 = 0u; k8 < k8Count; k8++) {
    ${wLoad}
    ${rows}
  }
  ${stores}
}`;
}

export function v3SgF16WGSL(o: { mt: number; rpt: number; sgsPerWg: number; sgSize: number; bias: boolean; acc: boolean }): string {
	const { mt, rpt, sgsPerWg, sgSize } = o;
	const wgSize = 16 * sgsPerWg;
	const redFn = sgSize === 16 ? 'subgroupAdd' : 'sg16_add';
	const accDecls: string[] = [];
	for (let m = 0; m < mt; m++) for (let r = 0; r < rpt; r++) accDecls.push(`var a_${m}_${r} = 0.0;`);
	const inner: string[] = [];
	for (let m = 0; m < mt; m++) inner.push(`let x${m} = select(vec4<f16>(0.0h), vec4<f16>(X[(m0 + ${m}u) * xsVec + xoVec + k]), m0 + ${m}u < p.M);`);
	for (let r = 0; r < rpt; r++) {
		inner.push(`if (n0 + ${r}u < p.N) { let w = W[(n0 + ${r}u) * kVec + k];`);
		for (let m = 0; m < mt; m++) inner.push(`  a_${m}_${r} += f32(dot(x${m}, w));`);
		inner.push(`}`);
	}
	const stores: string[] = [];
	for (let m = 0; m < mt; m++) {
		for (let r = 0; r < rpt; r++) {
			stores.push(`{ let s = ${redFn}(a_${m}_${r}); if (lane == 0u && m0 + ${m}u < p.M && n0 + ${r}u < p.N) { let n = n0 + ${r}u; ${storeScalar(`(m0 + ${m}u) * p.ys + p.yo + n`, 's', o.bias, 'none', o.acc)} } }`);
		}
	}
	return /* wgsl */ `
enable f16;
enable subgroups;
struct P { M: u32, N: u32, K: u32, xs: u32, xo: u32, ys: u32, yo: u32, _pad: u32 }
@group(0) @binding(0) var<uniform> p: P;
@group(0) @binding(1) var<storage, read> X: array<vec4<f32>>;
@group(0) @binding(2) var<storage, read> W: array<vec4<f16>>;
@group(0) @binding(3) var<storage, read_write> Y: array<f32>;
${o.bias ? '@group(0) @binding(4) var<storage, read> B: array<f32>;' : ''}
${sg16Helper(sgSize, 'add')}

@compute @workgroup_size(${wgSize})
fn main(@builtin(workgroup_id) wid: vec3<u32>, @builtin(local_invocation_index) li: u32) {
  let sg = li >> 4u;
  let lane = li & 15u;
  let n0 = (wid.x * ${sgsPerWg}u + sg) * ${rpt}u;
  let m0 = wid.y * ${mt}u;
  let kVec = p.K >> 2u;
  let xsVec = p.xs >> 2u;
  let xoVec = p.xo >> 2u;
  ${accDecls.join('\n  ')}
  for (var k = lane; k < kVec; k += 16u) {
    ${inner.join('\n    ')}
  }
  ${stores.join('\n  ')}
}`;
}

/**
 * Repack/convert f32 [N, K] vocoder weights on GPU:
 * - kind=0: f32 -> repacked f32 [nTiles, K/4, tn, wgX] of vec4<f32>
 * - kind=1: f32 -> row-major f16 [N, K/4] of vec4<f16>
 * - kind=2: f32 -> repacked f16 [nTiles, K/4, tn, wgX] of vec4<f16>
 */
export function repackVocoderWGSL(f16: boolean): string {
	return /* wgsl */ `
${f16 ? 'enable f16;' : ''}
struct P { N: u32, K: u32, tileN: u32, tn: u32, wgX: u32, nTiles: u32, kind: u32, _pad: u32 }
@group(0) @binding(0) var<uniform> p: P;
@group(0) @binding(1) var<storage, read> SRC: array<vec4<f32>>;
@group(0) @binding(2) var<storage, read_write> ${f16 ? 'DST_F16: array<vec4<f16>>' : 'DST_F32: array<vec4<f32>>'};

@compute @workgroup_size(64)
fn main(@builtin(global_invocation_id) gid: vec3<u32>, @builtin(num_workgroups) nwg: vec3<u32>) {
  let idx = gid.x + gid.y * nwg.x * 64u;
  let kVec = p.K >> 2u;
  if (p.kind == 1u) {
    let total = p.N * kVec;
    if (idx >= total) { return; }
    ${f16 ? 'DST_F16[idx] = vec4<f16>(SRC[idx]);' : ''}
    return;
  }
  let total = p.nTiles * kVec * p.tileN;
  if (idx >= total) { return; }
  let rem = idx % p.tileN;
  let lx = rem % p.wgX;
  let j = rem / p.wgX;
  let t = idx / p.tileN;
  let kOff = t % kVec;
  let tn = t / kVec;
  let n = tn * p.tileN + lx * p.tn + j;
  let v = select(vec4<f32>(0.0), SRC[n * kVec + kOff], n < p.N);
  ${f16 ? 'DST_F16[idx] = vec4<f16>(v);' : 'DST_F32[idx] = v;'}
}`;
}

// ============================================================================
// Q8 (G=64) Kernels: Q1_tiled_f16, Q4_sg, quantizeX64, Q5_sdot_repack, Q5_sdot_sg
// ============================================================================

export function q1TiledF16WGSL(o: {
	MQ: number;
	useF16: boolean;
	bias: boolean;
	act: Act;
	acc: boolean;
	split: boolean;
	fsqScale?: number;
}): string {
	const { MQ, useF16, bias, act, acc, split, fsqScale } = o;
	const T = 16 * MQ;
	const PAD = 17;
	const ft = useF16 ? 'f16' : 'f32';
	const vt = useF16 ? 'vec4<f16>' : 'vec4<f32>';

	let stores: string;
	if (split) {
		stores = `
  if (nb + 3u < p.N) {
    if (mb + 0u < p.M) { let o=(wid.z*p.M+mb+0u)*p.N+nb; PART[o]=c0.x; PART[o+1u]=c0.y; PART[o+2u]=c0.z; PART[o+3u]=c0.w; }
    if (mb + 1u < p.M) { let o=(wid.z*p.M+mb+1u)*p.N+nb; PART[o]=c1.x; PART[o+1u]=c1.y; PART[o+2u]=c1.z; PART[o+3u]=c1.w; }
    if (mb + 2u < p.M) { let o=(wid.z*p.M+mb+2u)*p.N+nb; PART[o]=c2.x; PART[o+1u]=c2.y; PART[o+2u]=c2.z; PART[o+3u]=c2.w; }
    if (mb + 3u < p.M) { let o=(wid.z*p.M+mb+3u)*p.N+nb; PART[o]=c3.x; PART[o+1u]=c3.y; PART[o+2u]=c3.z; PART[o+3u]=c3.w; }
  } else {
    for (var j = 0u; j < 4u; j++) {
      let n = nb + j; if (n >= p.N) { break; }
      if (mb + 0u < p.M) { PART[(wid.z * p.M + mb + 0u) * p.N + n] = c0[j]; }
      if (mb + 1u < p.M) { PART[(wid.z * p.M + mb + 1u) * p.N + n] = c1[j]; }
      if (mb + 2u < p.M) { PART[(wid.z * p.M + mb + 2u) * p.N + n] = c2[j]; }
      if (mb + 3u < p.M) { PART[(wid.z * p.M + mb + 3u) * p.N + n] = c3[j]; }
    }
  }`;
	} else {
		stores =
			storeVec4('mb + 0u', 'nb', 'c0', bias, act, acc, fsqScale) +
			storeVec4('mb + 1u', 'nb', 'c1', bias, act, acc, fsqScale) +
			storeVec4('mb + 2u', 'nb', 'c2', bias, act, acc, fsqScale) +
			storeVec4('mb + 3u', 'nb', 'c3', bias, act, acc, fsqScale);
	}

	return /* wgsl */ `
${useF16 ? 'enable f16;' : ''}
struct P { M: u32, N: u32, K: u32, xs: u32, xo: u32, ys: u32, yo: u32, kPer: u32 }
@group(0) @binding(0) var<uniform> p: P;
@group(0) @binding(1) var<storage, read> X: array<f32>;
@group(0) @binding(2) var<storage, read> W: array<u32>;
@group(0) @binding(3) var<storage, read_write> ${split ? 'PART' : 'Y'}: array<f32>;
@group(0) @binding(4) var<storage, read> S: array<f32>;
${bias && !split ? '@group(0) @binding(5) var<storage, read> B: array<f32>;' : ''}
${TANH}
${SILU}
var<workgroup> As: array<${vt}, ${32 * MQ}>;
var<workgroup> Bs: array<${vt}, ${32 * PAD}>;

@compute @workgroup_size(${T})
fn main(@builtin(workgroup_id) wid: vec3<u32>, @builtin(local_invocation_index) li: u32) {
  let n0 = wid.x * 64u;
  let m0 = wid.y * ${4 * MQ}u;
  let kBeg = wid.z * p.kPer;
  let kEnd = min(p.K, kBeg + p.kPer);
  let tm = li >> 4u;
  let tn = li & 15u;
  let nG = p.K >> 6u;
  let kWords = p.K >> 2u;
  var c0 = vec4<f32>(0.0);
  var c1 = vec4<f32>(0.0);
  var c2 = vec4<f32>(0.0);
  var c3 = vec4<f32>(0.0);
  for (var k0 = kBeg; k0 < kEnd; k0 += 32u) {
    for (var e = li; e < ${32 * MQ}u; e += ${T}u) {
      let q = e % ${MQ}u;
      let kk = e / ${MQ}u;
      let mb = m0 + q * 4u;
      let x0 = select(0.0, X[(mb + 0u) * p.xs + p.xo + k0 + kk], mb + 0u < p.M);
      let x1 = select(0.0, X[(mb + 1u) * p.xs + p.xo + k0 + kk], mb + 1u < p.M);
      let x2 = select(0.0, X[(mb + 2u) * p.xs + p.xo + k0 + kk], mb + 2u < p.M);
      let x3 = select(0.0, X[(mb + 3u) * p.xs + p.xo + k0 + kk], mb + 3u < p.M);
      As[e] = ${useF16 ? 'vec4<f16>(vec4<f32>(x0, x1, x2, x3))' : 'vec4<f32>(x0, x1, x2, x3)'};
    }
    for (var e = li; e < 128u; e += ${T}u) {
      let kq = e & 7u;
      let nq = e >> 3u;
      let nb = n0 + nq * 4u;
      let g = k0 >> 6u;
      let kw = (k0 >> 2u) + kq;
      let r0 = select(${vt}(0.0), ${vt}(unpack4xI8(W[(nb + 0u) * kWords + kw])) * ${ft}(S[(nb + 0u) * nG + g]), nb + 0u < p.N);
      let r1 = select(${vt}(0.0), ${vt}(unpack4xI8(W[(nb + 1u) * kWords + kw])) * ${ft}(S[(nb + 1u) * nG + g]), nb + 1u < p.N);
      let r2 = select(${vt}(0.0), ${vt}(unpack4xI8(W[(nb + 2u) * kWords + kw])) * ${ft}(S[(nb + 2u) * nG + g]), nb + 2u < p.N);
      let r3 = select(${vt}(0.0), ${vt}(unpack4xI8(W[(nb + 3u) * kWords + kw])) * ${ft}(S[(nb + 3u) * nG + g]), nb + 3u < p.N);
      let bBase = kq * 4u * ${PAD}u + nq;
      Bs[bBase + 0u * ${PAD}u] = ${vt}(r0.x, r1.x, r2.x, r3.x);
      Bs[bBase + 1u * ${PAD}u] = ${vt}(r0.y, r1.y, r2.y, r3.y);
      Bs[bBase + 2u * ${PAD}u] = ${vt}(r0.z, r1.z, r2.z, r3.z);
      Bs[bBase + 3u * ${PAD}u] = ${vt}(r0.w, r1.w, r2.w, r3.w);
    }
    workgroupBarrier();
    ${
			useF16
				? `var h0 = vec4<f16>(0.0h); var h1 = vec4<f16>(0.0h); var h2 = vec4<f16>(0.0h); var h3 = vec4<f16>(0.0h);
    for (var kk = 0u; kk < 32u; kk++) {
      let a = As[kk * ${MQ}u + tm];
      let b = Bs[kk * ${PAD}u + tn];
      h0 = fma(vec4<f16>(a.x), b, h0);
      h1 = fma(vec4<f16>(a.y), b, h1);
      h2 = fma(vec4<f16>(a.z), b, h2);
      h3 = fma(vec4<f16>(a.w), b, h3);
    }
    c0 += vec4<f32>(h0); c1 += vec4<f32>(h1); c2 += vec4<f32>(h2); c3 += vec4<f32>(h3);`
				: `for (var kk = 0u; kk < 32u; kk++) {
      let a = As[kk * ${MQ}u + tm];
      let b = Bs[kk * ${PAD}u + tn];
      c0 = fma(vec4<f32>(a.x), b, c0);
      c1 = fma(vec4<f32>(a.y), b, c1);
      c2 = fma(vec4<f32>(a.z), b, c2);
      c3 = fma(vec4<f32>(a.w), b, c3);
    }`
		}
    workgroupBarrier();
  }
  let mb = m0 + tm * 4u;
  let nb = n0 + tn * 4u;
  ${stores}
}`;
}

export function q4SgQ8WGSL(o: {
	mt: number;
	rpt: number;
	sgsPerWg?: number;
	mode?: '64' | '256';
	useF16: boolean;
	sgSize: number;
	bias: boolean;
	act: Act;
	acc: boolean;
	fsqScale?: number;
}): string {
	const { mt, rpt, useF16, sgSize, bias, act, acc, fsqScale } = o;
	const sgsPerWg = o.sgsPerWg ?? 4;
	const mode = o.mode ?? '256';
	const wgSize = 16 * sgsPerWg;
	const vt = useF16 ? 'vec4<f16>' : 'vec4<f32>';
	const redFn = sgSize === 16 ? 'subgroupAdd' : 'sg16_add';

	const accDecls: string[] = [];
	for (let m = 0; m < mt; m++) for (let r = 0; r < rpt; r++) accDecls.push(`var a_${m}_${r} = 0.0;`);

	let kLoop: string;
	if (mode === '64') {
		const loadX = Array.from({ length: mt }, (_, m) =>
			`let x${m} = select(${vt}(0.0), ${vt}(X[(m0 + ${m}u) * xsVec + xoVec + g * 16u + lane]), m0 + ${m}u < p.M);`
		).join('\n    ');
		const rLoop = Array.from({ length: rpt }, (_, r) => {
			const mAdds = Array.from({ length: mt }, (_, m) =>
				`a_${m}_${r} = fma(${useF16 ? `f32(dot(x${m}, q))` : `dot(x${m}, q)`}, sc, a_${m}_${r});`
			).join(' ');
			return `if (n0 + ${r}u < p.N) {
      let q = ${vt}(unpack4xI8(W[(n0 + ${r}u) * kWords + g * 16u + lane]));
      let sc = S[(n0 + ${r}u) * nG + g];
      ${mAdds}
    }`;
		}).join('\n    ');
		kLoop = `
  for (var g = 0u; g < nG; g++) {
    ${loadX}
    ${rLoop}
  }`;
	} else {
		const loadX = Array.from({ length: mt }, (_, m) => `
    var x${m}a = ${vt}(0.0); var x${m}b = ${vt}(0.0); var x${m}c = ${vt}(0.0); var x${m}d = ${vt}(0.0);
    if (m0 + ${m}u < p.M) {
      let xb = (m0 + ${m}u) * xsVec + xoVec + gBase * 16u + lane * 4u;
      x${m}a = ${vt}(X[xb]); x${m}b = ${vt}(X[xb+1u]); x${m}c = ${vt}(X[xb+2u]); x${m}d = ${vt}(X[xb+3u]);
    }`).join('');
		const rLoop = Array.from({ length: rpt }, (_, r) => {
			const mAdds = Array.from({ length: mt }, (_, m) => {
				const d = useF16
					? `f32(dot(x${m}a, q0) + dot(x${m}b, q1) + dot(x${m}c, q2) + dot(x${m}d, q3))`
					: `dot(x${m}a, q0) + dot(x${m}b, q1) + dot(x${m}c, q2) + dot(x${m}d, q3)`;
				return `a_${m}_${r} = fma(${d}, sc, a_${m}_${r});`;
			}).join(' ');
			return `if (n0 + ${r}u < p.N) {
      let w = W[(n0 + ${r}u) * k16 + k256 * 16u + lane];
      let q0 = ${vt}(unpack4xI8(w.x)); let q1 = ${vt}(unpack4xI8(w.y));
      let q2 = ${vt}(unpack4xI8(w.z)); let q3 = ${vt}(unpack4xI8(w.w));
      let sc = S[(n0 + ${r}u) * nG + gBase + (lane >> 2u)];
      ${mAdds}
    }`;
		}).join('\n    ');
		kLoop = `
  let k16 = p.K >> 4u;
  let k256Total = p.K >> 8u;
  for (var k256 = 0u; k256 < k256Total; k256++) {
    let gBase = k256 * 4u;
    ${loadX}
    ${rLoop}
  }`;
	}

	const stores: string[] = [];
	for (let m = 0; m < mt; m++) {
		for (let r = 0; r < rpt; r++) {
			stores.push(`{ let s = ${redFn}(a_${m}_${r}); if (lane == 0u && m0 + ${m}u < p.M && n0 + ${r}u < p.N) { let n = n0 + ${r}u; ${storeScalar(`(m0 + ${m}u) * p.ys + p.yo + n`, 's', bias, act, acc, fsqScale)} } }`);
		}
	}

	const wType = mode === '64' ? 'u32' : 'vec4<u32>';
	return /* wgsl */ `
${useF16 ? 'enable f16;' : ''}
enable subgroups;
struct P { M: u32, N: u32, K: u32, xs: u32, xo: u32, ys: u32, yo: u32, _pad: u32 }
@group(0) @binding(0) var<uniform> p: P;
@group(0) @binding(1) var<storage, read> X: array<vec4<f32>>;
@group(0) @binding(2) var<storage, read> W: array<${wType}>;
@group(0) @binding(3) var<storage, read_write> Y: array<f32>;
@group(0) @binding(4) var<storage, read> S: array<f32>;
${bias ? '@group(0) @binding(5) var<storage, read> B: array<f32>;' : ''}
${TANH}
${SILU}
${sg16Helper(sgSize, 'add')}

@compute @workgroup_size(${wgSize})
fn main(@builtin(workgroup_id) wid: vec3<u32>, @builtin(local_invocation_index) li: u32) {
  let sg = li >> 4u;
  let lane = li & 15u;
  let n0 = (wid.x * ${sgsPerWg}u + sg) * ${rpt}u;
  let m0 = wid.y * ${mt}u;
  let xsVec = p.xs >> 2u;
  let xoVec = p.xo >> 2u;
  let nG = p.K >> 6u;
  let kWords = p.K >> 2u;
  ${accDecls.join('\n  ')}
  ${kLoop}
  ${stores.join('\n  ')}
}`;
}

// ============================================================================
// Valhall SDOT (G=64): quantizeX64WGSL, Q5_sdot_repack, Q5_sdot_sg, repackQ8
// ============================================================================

export function quantizeX64WGSL(sgSize: number): string {
	const maxFn = sgSize === 16 ? 'subgroupMax' : 'sg16_max';
	return /* wgsl */ `
enable subgroups;
struct P { M: u32, K: u32, nG: u32, xs: u32, xo: u32, _a: u32, _b: u32, _c: u32 }
@group(0) @binding(0) var<uniform> p: P;
@group(0) @binding(1) var<storage, read> X: array<vec4<f32>>;
@group(0) @binding(2) var<storage, read_write> XQ: array<u32>;
@group(0) @binding(3) var<storage, read_write> XS: array<f32>;
${sg16Helper(sgSize, 'max')}

@compute @workgroup_size(64)
fn main(@builtin(workgroup_id) wid: vec3<u32>, @builtin(local_invocation_index) li: u32) {
  let sg = li >> 4u;
  let lane = li & 15u;
  let m = wid.y;
  let g = wid.x * 4u + sg;
  let isActive = (m < p.M) && (g < p.nG);
  let kVec = p.K >> 2u;
  let idxX = m * (p.xs >> 2u) + (p.xo >> 2u) + g * 16u + lane;
  let idxQ = m * kVec + g * 16u + lane;
  var xv = vec4<f32>(0.0);
  if (isActive) { xv = X[idxX]; }
  let amax = ${maxFn}(max(max(abs(xv.x), abs(xv.y)), max(abs(xv.z), abs(xv.w))));
  let sc = amax / 127.0;
  let inv = select(0.0, 127.0 / amax, amax > 0.0);
  if (isActive) {
    if (lane == 0u) { XS[m * p.nG + g] = sc; }
    let q = vec4<i32>(clamp(round(xv * inv), vec4<f32>(-127.0), vec4<f32>(127.0)));
    let packed = (u32(q.x) & 0xffu) | ((u32(q.y) & 0xffu) << 8u) | ((u32(q.z) & 0xffu) << 16u) | ((u32(q.w) & 0xffu) << 24u);
    XQ[idxQ] = packed;
  }
}`;
}

export function q5SdotDirectQ8WGSL(o: {
	tm: number;
	wgX: number;
	wgY: number;
	repack?: boolean;
	splitK?: number;
	bias: boolean;
	act: Act;
	acc: boolean;
	fsqScale?: number;
}): string {
	const { tm, wgX, wgY, bias, act, acc, fsqScale } = o;
	const repack = o.repack ?? true;
	const split = (o.splitK ?? 1) > 1;
	const tileM = tm * wgY;
	const tileN = 4 * wgX;
	const accDecls = Array.from({ length: tm }, (_, m) => `var c${m} = vec4<f32>(0.0);`).join('\n  ');

	const sLoad = repack
		? `let sBase = wid.x * (nG * ${tileN}u) + g * ${tileN}u + lid.x;
    let ws = vec4<f32>(WS[sBase], WS[sBase + ${wgX}u], WS[sBase + ${2 * wgX}u], WS[sBase + ${3 * wgX}u]);`
		: `let ws = vec4<f32>(
      select(0.0, WS[(n0 + 0u) * nG + g], n0 + 0u < p.N),
      select(0.0, WS[(n0 + 1u) * nG + g], n0 + 1u < p.N),
      select(0.0, WS[(n0 + 2u) * nG + g], n0 + 2u < p.N),
      select(0.0, WS[(n0 + 3u) * nG + g], n0 + 3u < p.N)
    );`;

	const wLoad = repack
		? `let wBase = wid.x * (k16Total * ${tileN}u) + (g * 4u + c) * ${tileN}u + lid.x;
      let w0 = W[wBase + 0u * ${wgX}u];
      let w1 = W[wBase + 1u * ${wgX}u];
      let w2 = W[wBase + 2u * ${wgX}u];
      let w3 = W[wBase + 3u * ${wgX}u];`
		: `let wOff = g * 4u + c;
      let w0 = select(vec4<u32>(0u), W[(n0 + 0u) * k16Total + wOff], n0 + 0u < p.N);
      let w1 = select(vec4<u32>(0u), W[(n0 + 1u) * k16Total + wOff], n0 + 1u < p.N);
      let w2 = select(vec4<u32>(0u), W[(n0 + 2u) * k16Total + wOff], n0 + 2u < p.N);
      let w3 = select(vec4<u32>(0u), W[(n0 + 3u) * k16Total + wOff], n0 + 3u < p.N);`;

	const idotDecls = Array.from({ length: tm }, (_, m) => `var i${m} = vec4<i32>(0);`).join('\n    ');
	const mLoop = Array.from({ length: tm }, (_, m) => `
      if (m0 + ${m}u < p.M) {
        let xq = XQ[(m0 + ${m}u) * k16Total + g * 4u + c];
        i${m}.x += dot4I8Packed(xq.x, w0.x) + dot4I8Packed(xq.y, w0.y) + dot4I8Packed(xq.z, w0.z) + dot4I8Packed(xq.w, w0.w);
        i${m}.y += dot4I8Packed(xq.x, w1.x) + dot4I8Packed(xq.y, w1.y) + dot4I8Packed(xq.z, w1.z) + dot4I8Packed(xq.w, w1.w);
        i${m}.z += dot4I8Packed(xq.x, w2.x) + dot4I8Packed(xq.y, w2.y) + dot4I8Packed(xq.z, w2.z) + dot4I8Packed(xq.w, w2.w);
        i${m}.w += dot4I8Packed(xq.x, w3.x) + dot4I8Packed(xq.y, w3.y) + dot4I8Packed(xq.z, w3.z) + dot4I8Packed(xq.w, w3.w);
      }`).join('');
	const accUpdate = Array.from({ length: tm }, (_, m) => `
    {
      let xs = select(0.0, XS[(m0 + ${m}u) * nG + g], m0 + ${m}u < p.M);
      c${m} = fma(vec4<f32>(i${m}), ws * xs, c${m});
    }`).join('');

	const stores = Array.from({ length: tm }, (_, m) => {
		if (split) {
			return `
  if (m0 + ${m}u < p.M) {
    let o = (wid.z * p.M + m0 + ${m}u) * p.N + n0;
    if (n0 + 3u < p.N) { PART[o]=c${m}.x; PART[o+1u]=c${m}.y; PART[o+2u]=c${m}.z; PART[o+3u]=c${m}.w; }
    else {
      if (n0 + 0u < p.N) { PART[o+0u]=c${m}.x; }
      if (n0 + 1u < p.N) { PART[o+1u]=c${m}.y; }
      if (n0 + 2u < p.N) { PART[o+2u]=c${m}.z; }
    }
  }`;
		}
		return storeVec4(`m0 + ${m}u`, 'n0', `c${m}`, bias, act, acc, fsqScale);
	}).join('');

	return /* wgsl */ `
struct P { M: u32, N: u32, K: u32, xs: u32, xo: u32, ys: u32, yo: u32, kPer: u32 }
@group(0) @binding(0) var<uniform> p: P;
@group(0) @binding(1) var<storage, read> XQ: array<vec4<u32>>;
@group(0) @binding(2) var<storage, read> W: array<vec4<u32>>;
@group(0) @binding(3) var<storage, read_write> ${split ? 'PART' : 'Y'}: array<f32>;
@group(0) @binding(4) var<storage, read> WS: array<f32>;
@group(0) @binding(5) var<storage, read> XS: array<f32>;
${bias && !split ? '@group(0) @binding(6) var<storage, read> B: array<f32>;' : ''}
${TANH}
${SILU}

@compute @workgroup_size(${wgX}, ${wgY})
fn main(@builtin(workgroup_id) wid: vec3<u32>, @builtin(local_invocation_id) lid: vec3<u32>) {
  let m0 = wid.y * ${tileM}u + lid.y * ${tm}u;
  let n0 = wid.x * ${tileN}u + lid.x * 4u;
  let nG = p.K >> 6u;
  let k16Total = p.K >> 4u;
  let gBeg = (wid.z * p.kPer) >> 6u;
  let gEnd = min(nG, ((wid.z + 1u) * p.kPer) >> 6u);
  ${accDecls}
  for (var g = gBeg; g < gEnd; g++) {
    ${sLoad}
    ${idotDecls}
    for (var c = 0u; c < 4u; c++) {
      ${wLoad}
      ${mLoop}
    }
    ${accUpdate}
  }
  ${stores}
}`;
}

export function q5SdotSgQ8WGSL(o: {
	mt: number;
	rpt: number;
	sgsPerWg?: number;
	sgSize: number;
	bias: boolean;
	act: Act;
	acc: boolean;
	fsqScale?: number;
}): string {
	const { mt, rpt, sgSize, bias, act, acc, fsqScale } = o;
	const sgsPerWg = o.sgsPerWg ?? 4;
	const wgSize = 16 * sgsPerWg;
	const redFn = sgSize === 16 ? 'subgroupAdd' : 'sg16_add';
	const accDecls: string[] = [];
	for (let m = 0; m < mt; m++) for (let r = 0; r < rpt; r++) accDecls.push(`var a_${m}_${r} = 0.0;`);

	const loadX = Array.from({ length: mt }, (_, m) => `
    var xq${m} = vec4<u32>(0u); var xs${m} = 0.0;
    if (m0 + ${m}u < p.M) {
      xq${m} = XQ[(m0 + ${m}u) * k16 + k256 * 16u + lane];
      xs${m} = XS[(m0 + ${m}u) * nG + g];
    }`).join('');
	const rLoop = Array.from({ length: rpt }, (_, r) => {
		const mAdds = Array.from({ length: mt }, (_, m) =>
			`{ let id = dot4I8Packed(xq${m}.x, w.x) + dot4I8Packed(xq${m}.y, w.y) + dot4I8Packed(xq${m}.z, w.z) + dot4I8Packed(xq${m}.w, w.w);
      a_${m}_${r} = fma(f32(id), xs${m} * ws, a_${m}_${r}); }`
		).join('\n      ');
		return `if (n0 + ${r}u < p.N) {
      let w = W[(n0 + ${r}u) * k16 + k256 * 16u + lane];
      let ws = WS[(n0 + ${r}u) * nG + g];
      ${mAdds}
    }`;
	}).join('\n    ');

	const stores: string[] = [];
	for (let m = 0; m < mt; m++) {
		for (let r = 0; r < rpt; r++) {
			stores.push(`{ let s = ${redFn}(a_${m}_${r}); if (lane == 0u && m0 + ${m}u < p.M && n0 + ${r}u < p.N) { let n = n0 + ${r}u; ${storeScalar(`(m0 + ${m}u) * p.ys + p.yo + n`, 's', bias, act, acc, fsqScale)} } }`);
		}
	}

	return /* wgsl */ `
enable subgroups;
struct P { M: u32, N: u32, K: u32, xs: u32, xo: u32, ys: u32, yo: u32, _pad: u32 }
@group(0) @binding(0) var<uniform> p: P;
@group(0) @binding(1) var<storage, read> XQ: array<vec4<u32>>;
@group(0) @binding(2) var<storage, read> W: array<vec4<u32>>;
@group(0) @binding(3) var<storage, read_write> Y: array<f32>;
@group(0) @binding(4) var<storage, read> WS: array<f32>;
@group(0) @binding(5) var<storage, read> XS: array<f32>;
${bias ? '@group(0) @binding(6) var<storage, read> B: array<f32>;' : ''}
${TANH}
${SILU}
${sg16Helper(sgSize, 'add')}

@compute @workgroup_size(${wgSize})
fn main(@builtin(workgroup_id) wid: vec3<u32>, @builtin(local_invocation_index) li: u32) {
  let sg = li >> 4u;
  let lane = li & 15u;
  let n0 = (wid.x * ${sgsPerWg}u + sg) * ${rpt}u;
  let m0 = wid.y * ${mt}u;
  let nG = p.K >> 6u;
  let k16 = p.K >> 4u;
  let k256Total = p.K >> 8u;
  ${accDecls.join('\n  ')}
  for (var k256 = 0u; k256 < k256Total; k256++) {
    let g = k256 * 4u + (lane >> 2u);
    ${loadX}
    ${rLoop}
  }
  ${stores.join('\n  ')}
}`;
}

export const repackQ8WGSL = /* wgsl */ `
struct P { N: u32, K: u32, tileN: u32, tn: u32, wgX: u32, nTiles: u32, _a: u32, _b: u32 }
@group(0) @binding(0) var<uniform> p: P;
@group(0) @binding(1) var<storage, read> SRC_W: array<vec4<u32>>;
@group(0) @binding(2) var<storage, read_write> DST_W: array<vec4<u32>>;
@group(0) @binding(3) var<storage, read> SRC_S: array<f32>;
@group(0) @binding(4) var<storage, read_write> DST_S: array<f32>;

@compute @workgroup_size(64)
fn main(@builtin(global_invocation_id) gid: vec3<u32>, @builtin(num_workgroups) nwg: vec3<u32>) {
  let idx = gid.x + gid.y * nwg.x * 64u;
  let k16 = p.K >> 4u;
  let total = p.nTiles * k16 * p.tileN;
  if (idx < total) {
    let rem = idx % p.tileN;
    let lx = rem % p.wgX;
    let j = rem / p.wgX;
    let t = idx / p.tileN;
    let c = t % k16;
    let tn = t / k16;
    let n = tn * p.tileN + lx * p.tn + j;
    DST_W[idx] = select(vec4<u32>(0u), SRC_W[n * k16 + c], n < p.N);
  }
  let nG = p.K >> 6u;
  let totalS = p.nTiles * nG * p.tileN;
  if (idx < totalS) {
    let rem = idx % p.tileN;
    let lx = rem % p.wgX;
    let j = rem / p.wgX;
    let t = idx / p.tileN;
    let g = t % nG;
    let tn = t / nG;
    let n = tn * p.tileN + lx * p.tn + j;
    DST_S[idx] = select(0.0, SRC_S[n * nG + g], n < p.N);
  }
}`;

// ============================================================================
// Subgroup RMSNorm & Guidance (works for sgSize 16 or 32)
// ============================================================================

export function rmsnormSgWGSL(sgSize: number): string {
	const numSgs = 256 / sgSize;
	const shift = sgSize === 16 ? 4 : 5;
	const mask = sgSize - 1;
	return /* wgsl */ `
enable subgroups;
struct P { N: u32, xs: u32, xo: u32, ys: u32, yo: u32, eps: f32, _a: u32, _b: u32 }
@group(0) @binding(0) var<uniform> p: P;
@group(0) @binding(1) var<storage, read> X: array<f32>;
@group(0) @binding(2) var<storage, read> Wn: array<f32>;
@group(0) @binding(3) var<storage, read_write> Y: array<f32>;
var<workgroup> part: array<f32, ${numSgs}>;
var<workgroup> total: f32;

@compute @workgroup_size(256)
fn main(@builtin(workgroup_id) wid: vec3<u32>, @builtin(local_invocation_index) li: u32) {
  let xb = wid.x * p.xs + p.xo;
  let yb = wid.x * p.ys + p.yo;
  var ss = 0.0;
  for (var i = li; i < p.N; i += 256u) { let v = X[xb + i]; ss = fma(v, v, ss); }
  ss = subgroupAdd(ss);
  let sg = li >> ${shift}u;
  let lane = li & ${mask}u;
  if (lane == 0u) { part[sg] = ss; }
  workgroupBarrier();
  var tot = select(0.0, part[lane], lane < ${numSgs}u);
  tot = subgroupAdd(tot);
  // Separate slot: other subgroups may still be reading part[0] here.
  if (li == 0u) { total = tot; }
  workgroupBarrier();
  let inv = inverseSqrt(total / f32(p.N) + p.eps);
  for (var i = li; i < p.N; i += 256u) { Y[yb + i] = X[xb + i] * inv * Wn[i]; }
}`;
}

export function guidanceSgWGSL(sgSize: number): string {
	const numSgs = 256 / sgSize;
	const shift = sgSize === 16 ? 4 : 5;
	const mask = sgSize - 1;
	return /* wgsl */ `
enable subgroups;
struct P { posRow: u32, negRow: u32, w: f32, dt: f32, seq: u32, _a: u32, _b: u32, _c: u32 }
@group(0) @binding(0) var<uniform> p: P;
@group(0) @binding(1) var<storage, read> VEL: array<f32>;
@group(0) @binding(2) var<storage, read_write> X: array<f32>;
var<workgroup> r1: array<f32, ${numSgs}>;
var<workgroup> r2: array<f32, ${numSgs}>;
var<workgroup> tots: vec2<f32>;

@compute @workgroup_size(256)
fn main(@builtin(workgroup_id) wid: vec3<u32>, @builtin(local_invocation_index) i: u32) {
  let b = wid.x;
  let pv = VEL[(p.posRow + b * p.seq) * 64u + i];
  let nv = VEL[(p.negRow + b * p.seq) * 64u + i];
  let s1 = subgroupAdd(pv * nv);
  let s2 = subgroupAdd(nv * nv);
  let sg = i >> ${shift}u;
  let lane = i & ${mask}u;
  if (lane == 0u) { r1[sg] = s1; r2[sg] = s2; }
  workgroupBarrier();
  var t1 = select(0.0, r1[lane], lane < ${numSgs}u);
  var t2 = select(0.0, r2[lane], lane < ${numSgs}u);
  t1 = subgroupAdd(t1);
  t2 = subgroupAdd(t2);
  // Separate slot: other subgroups may still be reading r1[0]/r2[0] here.
  if (i == 0u) { tots = vec2<f32>(t1, t2); }
  workgroupBarrier();
  let st = tots.x / (tots.y + 1e-8);
  let base = nv * st;
  let guided = base + p.w * (pv - base);
  X[b * 256u + i] = X[b * 256u + i] - p.dt * guided;
}`;
}

// ============================================================================
// Direct q4a / q3a kernels (barrier-free, no workgroup memory)
// ============================================================================

/**
 * Low-bit (q4a / q3a) GEMM, Y[M, N] (+)= act(X W^T + b), without workgroup memory or barriers.
 *
 * Every output is computed with exactly the arithmetic of `tiledWGSL` (kernels.ts), so the result
 * is bit-identical to it: each weight is dequantised as `f32(q) * scale + min` (the same mul-add
 * form, not fma), each output accumulates `acc = fma(x, w, acc)` from 0 in ascending K order over
 * the same split-K range [z * kPer, z * kPer + kPer), and the epilogue (bias, act, acc) or the
 * split-K partial store is the same. Only the work assignment and the weight layout differ.
 *
 * Each thread computes `tm` rows x `tn` columns: column j of thread (lid.x) is n = wid.x * tn * wgX + j * wgX + lid.x.
 * - repack = false: row-major weights (as loaded).
 * - repack = true (q4a only, wgX = 16): weights and scales tile-interleaved at load
 *   (`repackLowBitWGSL` / `repackLowBitCpu`) so the 16 lanes of a row group read 16 adjacent words.
 * X must be 4-aligned (stride and offset); rows past M are clamped on load and never stored.
 */
export function lowBitDirectWGSL(o: {
	fmt: 'q4a' | 'q3a';
	G: number;
	tm: number;
	tn: number;
	wgX: number;
	wgY: number;
	repack: boolean;
	split: boolean;
	bias: boolean;
	act: Act;
	acc: boolean;
	fsqScale?: number;
}): string {
	const { fmt, G, tm, tn, wgX, wgY, repack, split } = o;
	if (repack && (fmt !== 'q4a' || wgX !== 16)) throw new Error('lowBitDirectWGSL: repack needs q4a and wgX = 16');
	const L: string[] = [];
	const accs: string[] = [];
	for (let m = 0; m < tm; m++) for (let j = 0; j < tn; j++) accs.push(`var a${m}_${j} = 0.0;`);
	const xRows: string[] = [];
	for (let m = 0; m < tm; m++) xRows.push(`let xr${m} = min(m0 + ${m}u, p.M - 1u) * xsV + xoV;`);
	const nDecl: string[] = [];
	for (let j = 0; j < tn; j++) {
		nDecl.push(`let n${j} = nb + ${j * wgX}u;`);
		if (!repack) nDecl.push(`let nr${j} = min(n${j}, p.N - 1u);`);
	}
	// One k8 step: 8 consecutive K values; xa/xb hold them for each row as two vec4s.
	const fmaStep = (k8: string, deq: (j: number, e: number) => string, xHalf: boolean) => {
		const f: string[] = [];
		for (let half = 0; half < 2; half++) {
			for (let m = 0; m < tm; m++) f.push(`let x${half}_${m} = X[xr${m} + ${k8} * 2u + ${half}u];`);
			for (let e = half * 4; e < half * 4 + 4; e++) {
				for (let j = 0; j < tn; j++) f.push(`let w${j}_${e} = ${deq(j, e)};`);
				for (let m = 0; m < tm; m++) for (let j = 0; j < tn; j++) f.push(`a${m}_${j} = fma(x${half}_${m}[${e - half * 4}], w${j}_${e}, a${m}_${j});`);
			}
		}
		void xHalf;
		return f;
	};
	let loop: string;
	if (fmt === 'q4a') {
		const wl: string[] = [];
		for (let j = 0; j < tn; j++) {
			if (repack) {
				wl.push(`let u${j} = W[((wid.x * KW + k8) * ${tn}u + ${j}u) * 16u + lid.x];`);
				wl.push(`let sm${j} = unpack2x16float(S[((wid.x * nG + (k8 * 8u) / G) * ${tn}u + ${j}u) * 16u + lid.x]);`);
			} else {
				wl.push(`let u${j} = W[nr${j} * KW + k8];`);
				wl.push(`let sm${j} = unpack2x16float(S[nr${j} * nG + (k8 * 8u) / G]);`);
			}
		}
		const f = fmaStep('k8', (j, e) => `f32((u${j} >> ${4 * e}u) & 0xfu) * sm${j}.x + sm${j}.y`, true);
		loop = `for (var k8 = kBeg / 8u; k8 < kEnd / 8u; k8++) {
    ${wl.join('\n    ')}
    ${f.join('\n    ')}
  }`;
	} else {
		const wl: string[] = [];
		for (let j = 0; j < tn; j++) {
			wl.push(`let b${j} = (nr${j} * KB + k32) * 3u;`);
			wl.push(`let r0_${j} = W[b${j}]; let r1_${j} = W[b${j} + 1u]; let r2_${j} = W[b${j} + 2u];`);
			wl.push(`let sm${j} = unpack2x16float(S[nr${j} * nG + (k32 * 32u) / G]);`);
		}
		const subs: string[] = [];
		for (let q = 0; q < 4; q++) {
			const f = fmaStep(`(k32 * 4u + ${q}u)`, (j, e) => `f32(unpack3(r0_${j}, r1_${j}, r2_${j}, ${q * 8 + e}u)) * sm${j}.x + sm${j}.y`, true);
			subs.push(`{\n    ${f.join('\n    ')}\n    }`);
		}
		loop = `for (var k32 = kBeg / 32u; k32 < kEnd / 32u; k32++) {
    ${wl.join('\n    ')}
    ${subs.join('\n    ')}
  }`;
	}
	const stores: string[] = [];
	for (let m = 0; m < tm; m++)
		for (let j = 0; j < tn; j++) {
			const body = split
				? `PART[(wid.z * p.M + m0 + ${m}u) * p.N + n${j}] = a${m}_${j};`
				: `let n = n${j};
      var v = a${m}_${j}${o.bias ? ' + B[n]' : ''};
      ${actExpr(o.act, o.fsqScale)}
      let yi = (m0 + ${m}u) * p.ys + p.yo + n;
      ${o.acc ? 'Y[yi] = Y[yi] + v;' : 'Y[yi] = v;'}`;
			stores.push(`if (m0 + ${m}u < p.M && n${j} < p.N) {
      ${body}
    }`);
		}
	void L;
	return /* wgsl */ `
struct P { M: u32, N: u32, K: u32, xs: u32, xo: u32, ys: u32, yo: u32, kPer: u32 }
@group(0) @binding(0) var<uniform> p: P;
@group(0) @binding(1) var<storage, read> X: array<vec4<f32>>;
@group(0) @binding(2) var<storage, read> W: array<u32>;
@group(0) @binding(3) var<storage, read_write> ${split ? 'PART' : 'Y'}: array<f32>;
@group(0) @binding(4) var<storage, read> S: array<u32>;
${o.bias && !split ? '@group(0) @binding(5) var<storage, read> B: array<f32>;' : ''}
${TANH}
${SILU}
${fmt === 'q3a' ? UNPACK3 : ''}
const G = ${G}u;

@compute @workgroup_size(${wgX}, ${wgY})
fn main(@builtin(workgroup_id) wid: vec3<u32>, @builtin(local_invocation_id) lid: vec3<u32>) {
  let nb = wid.x * ${tn * wgX}u + lid.x;
  let m0 = (wid.y * ${wgY}u + lid.y) * ${tm}u;
  let kBeg = wid.z * p.kPer;
  let kEnd = min(p.K, kBeg + p.kPer);
  let KW = p.K / 8u;
  let KB = p.K / 32u;
  let nG = p.K / G;
  let xsV = p.xs / 4u;
  let xoV = p.xo / 4u;
  ${nDecl.join('\n  ')}
  ${xRows.join('\n  ')}
  ${accs.join('\n  ')}
  ${loop}
  ${stores.join('\n  ')}
}`;
}

/** Same as kernels.ts UNPACK3 (q3a: 32 uint3 values in 3 words). */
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

/**
 * Tile-interleave row-major q4a words [N, K/8] and scales [N, K/G] for `lowBitDirectWGSL` with
 * repack = true: word (n, k8) -> ((t * K/8 + k8) * tn + j) * 16 + l where n = t * tn * 16 + j * 16 + l.
 * Rows past N (tile padding) are zero and never stored.
 */
export const repackLowBitWGSL = /* wgsl */ `
struct P { N: u32, KW: u32, nG: u32, tn: u32, nT: u32, _a: u32, _b: u32, _c: u32 }
@group(0) @binding(0) var<uniform> p: P;
@group(0) @binding(1) var<storage, read> SRC_W: array<u32>;
@group(0) @binding(2) var<storage, read_write> DST_W: array<u32>;
@group(0) @binding(3) var<storage, read> SRC_S: array<u32>;
@group(0) @binding(4) var<storage, read_write> DST_S: array<u32>;

@compute @workgroup_size(64)
fn main(@builtin(global_invocation_id) gid: vec3<u32>, @builtin(num_workgroups) nwg: vec3<u32>) {
  let idx = gid.x + gid.y * nwg.x * 64u;
  let tileN = p.tn * 16u;
  let l = idx % 16u;
  let j = (idx / 16u) % p.tn;
  if (idx < p.nT * p.KW * tileN) {
    let rest = idx / tileN;
    let k8 = rest % p.KW;
    let n = (rest / p.KW) * tileN + j * 16u + l;
    DST_W[idx] = select(0u, SRC_W[n * p.KW + k8], n < p.N);
  }
  if (idx < p.nT * p.nG * tileN) {
    let rest = idx / tileN;
    let g = rest % p.nG;
    let n = (rest / p.nG) * tileN + j * 16u + l;
    DST_S[idx] = select(0u, SRC_S[n * p.nG + g], n < p.N);
  }
}`;

/** CPU version of `repackLowBitWGSL` (for weights that arrive pre-quantised: no GPU staging copy). */
export function repackLowBitCpu(words: Uint32Array, scales: Uint32Array, N: number, K: number, G: number, tn: number): { w: Uint32Array; s: Uint32Array } {
	const KW = K / 8;
	const nG = K / G;
	const tileN = tn * 16;
	const nT = Math.ceil(N / tileN);
	const w = new Uint32Array(nT * KW * tileN);
	const s = new Uint32Array(nT * nG * tileN);
	for (let n = 0; n < N; n++) {
		const t = Math.floor(n / tileN);
		const r = n % tileN;
		const lane = (Math.floor(r / 16) % tn) * 16 + (r % 16);
		for (let k8 = 0; k8 < KW; k8++) w[(t * KW + k8) * tileN + lane] = words[n * KW + k8];
		for (let g = 0; g < nG; g++) s[(t * nG + g) * tileN + lane] = scales[n * nG + g];
	}
	return { w, s };
}

/** Bytes of the tile-interleaved q4a weights and scales (`repackLowBitWGSL`). */
export function lowBitRepackBytes(N: number, K: number, G: number, tn: number): { wBytes: number; sBytes: number } {
	const tileN = tn * 16;
	const nT = Math.ceil(N / tileN);
	return { wBytes: nT * (K / 8) * tileN * 4, sBytes: nT * (K / G) * tileN * 4 };
}

/**
 * `linearWGSL` for q4a / q3a at M = 1 (the AR LM steps at best-of-1) without workgroup memory or
 * barriers, giving the same bits as linearWGSL's workgroup-tree reduction (the path it takes when
 * subgroups are not 32 wide). A row group's 32 lanes become the 16 lanes of a subgroup, each running
 * lanes l and l + 16 with linearWGSL's exact per-lane FMA chains (same dequant and FMA nesting); the
 * two are added (the tree's first level, lower + upper) and the remaining levels 8, 4, 2, 1 use
 * subgroupShuffleXor (lower + upper again). Lane 0 applies the same epilogue.
 * Needs 16- or 32-wide subgroups (lanes are li & 15, as in the other subgroup kernels).
 */
export function lowBitGemvWGSL(o: { fmt: 'q4a' | 'q3a'; G: number; rpt: number; sgsPerWg: number; bias: boolean; act: Act; acc: boolean; fsqScale?: number }): string {
	const { fmt, G, rpt, sgsPerWg } = o;
	const q4 = fmt === 'q4a';
	const lanes = ['A', 'B'];
	const accDecl: string[] = [];
	for (const L of lanes) for (let r = 0; r < rpt; r++) accDecl.push(`var a${L}${r} = 0.0;`);
	const body = (L: string, laneExpr: string) => {
		const f: string[] = [];
		if (q4) {
			f.push(`for (var k = ${laneExpr}; k < KW; k += 32u) {`);
			f.push(`  let xb = p.xo / 4u + k * 2u; let xv = X[xb]; let xv2 = X[xb + 1u];`);
			for (let r = 0; r < rpt; r++) {
				f.push(`  {
    let u = W[rows${r} + k];
    let sm = unpack2x16float(S[srow${r} + (k * 8u) / G]);
    let qa = vec4<f32>(vec4<u32>(u & 0xfu, (u >> 4u) & 0xfu, (u >> 8u) & 0xfu, (u >> 12u) & 0xfu));
    let qb = vec4<f32>(vec4<u32>((u >> 16u) & 0xfu, (u >> 20u) & 0xfu, (u >> 24u) & 0xfu, (u >> 28u) & 0xfu));
    let wa = fma(qa, vec4<f32>(sm.x), vec4<f32>(sm.y));
    let wb = fma(qb, vec4<f32>(sm.x), vec4<f32>(sm.y));
    a${L}${r} = fma(xv.x, wa.x, fma(xv.y, wa.y, fma(xv.z, wa.z, fma(xv.w, wa.w, a${L}${r}))));
    a${L}${r} = fma(xv2.x, wb.x, fma(xv2.y, wb.y, fma(xv2.z, wb.z, fma(xv2.w, wb.w, a${L}${r}))));
  }`);
			}
			f.push('}');
		} else {
			f.push(`for (var k = 0u; k < KW; k++) {`);
			f.push(`  let xv = X[p.xo + k * 32u + ${laneExpr}];`);
			for (let r = 0; r < rpt; r++) {
				f.push(`  {
    let wb = (rows${r} + k) * 3u;
    let sm = unpack2x16float(S[srow${r} + (k * 32u) / G]);
    let wa = f32(unpack3(W[wb], W[wb + 1u], W[wb + 2u], ${laneExpr})) * sm.x + sm.y;
    a${L}${r} = fma(xv, wa, a${L}${r});
  }`);
			}
			f.push('}');
		}
		return f.join('\n  ');
	};
	const rowDecl: string[] = [];
	for (let r = 0; r < rpt; r++) {
		rowDecl.push(`let rows${r} = min(n0 + ${r}u, p.N - 1u) * KW;`);
		rowDecl.push(`let srow${r} = min(n0 + ${r}u, p.N - 1u) * (p.K / G);`);
	}
	const reduce: string[] = [];
	for (let r = 0; r < rpt; r++) {
		reduce.push(`{
    var t = aA${r} + aB${r};
    t = t + subgroupShuffleXor(t, 8u);
    t = t + subgroupShuffleXor(t, 4u);
    t = t + subgroupShuffleXor(t, 2u);
    t = t + subgroupShuffleXor(t, 1u);
    if (lane == 0u && n0 + ${r}u < p.N) {
      let n = n0 + ${r}u;
      var v = t${o.bias ? ' + B[n]' : ''};
      ${actExpr(o.act, o.fsqScale)}
      let yi = p.yo + n;
      ${o.acc ? 'Y[yi] = Y[yi] + v;' : 'Y[yi] = v;'}
    }
  }`);
	}
	return /* wgsl */ `
enable subgroups;
struct P { M: u32, N: u32, K: u32, xs: u32, xo: u32, ys: u32, yo: u32, _pad: u32 }
@group(0) @binding(0) var<uniform> p: P;
@group(0) @binding(1) var<storage, read> X: array<${q4 ? 'vec4<f32>' : 'f32'}>;
@group(0) @binding(2) var<storage, read> W: array<u32>;
@group(0) @binding(3) var<storage, read_write> Y: array<f32>;
@group(0) @binding(4) var<storage, read> S: array<u32>;
${o.bias ? '@group(0) @binding(5) var<storage, read> B: array<f32>;' : ''}
${TANH}
${SILU}
${q4 ? '' : UNPACK3}
const G = ${G}u;

@compute @workgroup_size(${16 * sgsPerWg})
fn main(@builtin(workgroup_id) wid: vec3<u32>, @builtin(local_invocation_index) li: u32) {
  let lane = li & 15u;
  let n0 = (wid.x * ${sgsPerWg}u + (li >> 4u)) * ${rpt}u;
  let KW = p.K / ${q4 ? 8 : 32}u;
  ${rowDecl.join('\n  ')}
  ${accDecl.join('\n  ')}
  ${body('A', 'lane')}
  ${body('B', '(lane + 16u)')}
  ${reduce.join('\n  ')}
}`;
}

// ============================================================================
// rmsnorm / siluMul fused with the SDOT activation quantiser (quantizeX64WGSL)
// ============================================================================

/**
 * rmsnormSgWGSL followed by quantizeX64WGSL on its output, in one dispatch (one workgroup per row),
 * without writing the normalised row: the same expressions in the same order, so XQ/XS are bit-
 * identical to rmsnorm + quantizeX64 (the normalised value is `X * inv * Wn` as in rmsnormSgWGSL;
 * each group of 64 is quantised by a 16-lane subgroup exactly as in quantizeX64WGSL).
 */
export function rmsnormQuantX64WGSL(sgSize: number): string {
	const numSgs = 256 / sgSize;
	const shift = sgSize === 16 ? 4 : 5;
	const mask = sgSize - 1;
	const maxFn = sgSize === 16 ? 'subgroupMax' : 'sg16_max';
	return /* wgsl */ `
enable subgroups;
struct P { N: u32, xs: u32, xo: u32, nG: u32, _a: u32, eps: f32, _b: u32, _c: u32 }
@group(0) @binding(0) var<uniform> p: P;
@group(0) @binding(1) var<storage, read> X: array<f32>;
@group(0) @binding(2) var<storage, read> Wn: array<f32>;
@group(0) @binding(3) var<storage, read_write> XQ: array<u32>;
@group(0) @binding(4) var<storage, read_write> XS: array<f32>;
var<workgroup> part: array<f32, ${numSgs}>;
var<workgroup> total: f32;
${sg16Helper(sgSize, 'max')}

@compute @workgroup_size(256)
fn main(@builtin(workgroup_id) wid: vec3<u32>, @builtin(local_invocation_index) li: u32) {
  let xb = wid.x * p.xs + p.xo;
  var ss = 0.0;
  for (var i = li; i < p.N; i += 256u) { let v = X[xb + i]; ss = fma(v, v, ss); }
  ss = subgroupAdd(ss);
  let sg = li >> ${shift}u;
  let lane = li & ${mask}u;
  if (lane == 0u) { part[sg] = ss; }
  workgroupBarrier();
  var tot = select(0.0, part[lane], lane < ${numSgs}u);
  tot = subgroupAdd(tot);
  // Separate slot: other subgroups may still be reading part[0] here.
  if (li == 0u) { total = tot; }
  workgroupBarrier();
  let inv = inverseSqrt(total / f32(p.N) + p.eps);
  let m = wid.x;
  let kVec = p.N >> 2u;
  let lane16 = li & 15u;
  for (var gBase = 0u; gBase < p.nG; gBase += 16u) {
    let g = gBase + (li >> 4u);
    let isActive = g < p.nG;
    var xv = vec4<f32>(0.0);
    if (isActive) {
      let i0 = (g * 16u + lane16) * 4u;
      xv = vec4<f32>(X[xb + i0] * inv * Wn[i0], X[xb + i0 + 1u] * inv * Wn[i0 + 1u], X[xb + i0 + 2u] * inv * Wn[i0 + 2u], X[xb + i0 + 3u] * inv * Wn[i0 + 3u]);
    }
    let amax = ${maxFn}(max(max(abs(xv.x), abs(xv.y)), max(abs(xv.z), abs(xv.w))));
    let sc = amax / 127.0;
    let qinv = select(0.0, 127.0 / amax, amax > 0.0);
    if (isActive) {
      if (lane16 == 0u) { XS[m * p.nG + g] = sc; }
      let q = vec4<i32>(clamp(round(xv * qinv), vec4<f32>(-127.0), vec4<f32>(127.0)));
      let packed = (u32(q.x) & 0xffu) | ((u32(q.y) & 0xffu) << 8u) | ((u32(q.z) & 0xffu) << 16u) | ((u32(q.w) & 0xffu) << 24u);
      XQ[m * kVec + g * 16u + lane16] = packed;
    }
  }
}`;
}

/**
 * siluMulWGSL followed by quantizeX64WGSL on its output, in one dispatch, without writing the
 * activation: each value is `silu(g) * u` as in siluMulWGSL and each group of 64 is quantised by
 * a 16-lane subgroup exactly as in quantizeX64WGSL, so XQ/XS are bit-identical.
 */
export function siluMulQuantX64WGSL(sgSize: number): string {
	const maxFn = sgSize === 16 ? 'subgroupMax' : 'sg16_max';
	return /* wgsl */ `
enable subgroups;
struct P { M: u32, I: u32, nG: u32, _a: u32 }
@group(0) @binding(0) var<uniform> p: P;
@group(0) @binding(1) var<storage, read> G: array<f32>;
@group(0) @binding(2) var<storage, read_write> XQ: array<u32>;
@group(0) @binding(3) var<storage, read_write> XS: array<f32>;
${SILU}
${sg16Helper(sgSize, 'max')}

@compute @workgroup_size(64)
fn main(@builtin(workgroup_id) wid: vec3<u32>, @builtin(local_invocation_index) li: u32) {
  let sg = li >> 4u;
  let lane = li & 15u;
  let m = wid.y;
  let g = wid.x * 4u + sg;
  let isActive = (m < p.M) && (g < p.nG);
  let kVec = p.I >> 2u;
  var xv = vec4<f32>(0.0);
  if (isActive) {
    let i0 = (g * 16u + lane) * 4u;
    let gb = m * 2u * p.I;
    xv = vec4<f32>(
      silu(G[gb + i0]) * G[gb + p.I + i0],
      silu(G[gb + i0 + 1u]) * G[gb + p.I + i0 + 1u],
      silu(G[gb + i0 + 2u]) * G[gb + p.I + i0 + 2u],
      silu(G[gb + i0 + 3u]) * G[gb + p.I + i0 + 3u]
    );
  }
  let amax = ${maxFn}(max(max(abs(xv.x), abs(xv.y)), max(abs(xv.z), abs(xv.w))));
  let sc = amax / 127.0;
  let inv = select(0.0, 127.0 / amax, amax > 0.0);
  if (isActive) {
    if (lane == 0u) { XS[m * p.nG + g] = sc; }
    let q = vec4<i32>(clamp(round(xv * inv), vec4<f32>(-127.0), vec4<f32>(127.0)));
    let packed = (u32(q.x) & 0xffu) | ((u32(q.y) & 0xffu) << 8u) | ((u32(q.z) & 0xffu) << 16u) | ((u32(q.w) & 0xffu) << 24u);
    XQ[m * kVec + g * 16u + lane] = packed;
  }
}`;
}

// ============================================================================
// PowerVR: exact replacement for q1TiledF16WGSL (q8, M > 4)
// ============================================================================

/**
 * q8 linear (G = 64) that gives the same bits as `q1TiledF16WGSL` with `useF16` **as Imagination's
 * PowerVR compiler executes it**, without workgroup memory or barriers.
 *
 * This reproduces measured compiler behaviour, not the WGSL specification. On PowerVR (D-Series,
 * Chrome 159) a probe kernel showed:
 * - f16 conversions and scalar f16 arithmetic kept in registers are not rounded: they run in f32;
 * - `vec4<f16>` arithmetic is an f32 operation rounded to f16 (round to nearest even) after each op;
 * - stores to workgroup / storage memory and `pack2x16float` round to f16 (nearest even).
 * So q1TiledF16WGSL, which stages activations and dequantised weights in f16 workgroup memory and
 * runs `vec4<f16>` FMAs, computes on this GPU, for each output and each 32-wide K tile:
 *   x16 = rne16(x); w16 = rne16(f32(q) * s) (s, the f32 group scale, is never rounded);
 *   h = 0; h = rne16(fma(x16, w16, h)) for k ascending in the tile; c += h (f32),
 * over the same split-K ranges and with the same epilogue. This kernel computes exactly that, with
 * f32 arithmetic and explicit rounding through `pack2x16float` / `unpack2x16float`.
 *
 * On a GPU with IEEE f16 (Apple, Mali, lavapipe ...) it does not match q1TiledF16WGSL bit for bit,
 * and a different driver could compile q1TiledF16WGSL differently. Ops therefore uses it only when
 * `q8F16Emu` is on (PowerVR by default) and the engine's load-time self-test
 * (`q8F16EmuSelfTest`) found it bit-identical to q1TiledF16WGSL on the device; otherwise
 * q1TiledF16WGSL runs as before.
 *
 * Each thread computes `tm` rows x 4 adjacent columns (nb .. nb + 3, one vec4 as q1TiledF16WGSL).
 * - repack = false: row-major [N, K / 4] words and [N, K / 64] scales.
 * - repack = true: the `repackQ8WGSL` tile layout with tn = 4 and this kernel's wgX, so the wgX
 *   lanes of a row read adjacent vec4<u32> words.
 * X must be 4-aligned (stride and offset); rows past M are clamped on load and never stored.
 */
export function q8F16EmuWGSL(o: {
	tm: number;
	wgX: number;
	wgY: number;
	repack: boolean;
	split: boolean;
	bias: boolean;
	act: Act;
	acc: boolean;
	fsqScale?: number;
}): string {
	const { tm, wgX, wgY, repack, split, bias, act, acc, fsqScale } = o;
	const tileN = 4 * wgX;
	const decl: string[] = [];
	for (let m = 0; m < tm; m++) decl.push(`let xr${m} = min(m0 + ${m}u, p.M - 1u) * xsV + xoV;`);
	for (let m = 0; m < tm; m++) decl.push(`var c${m} = vec4<f32>(0.0);`);
	if (!repack) for (let j = 0; j < 4; j++) decl.push(`let nr${j} = min(nb + ${j}u, p.N - 1u);`);
	const inner: string[] = [];
	for (let j = 0; j < 4; j++) {
		inner.push(
			repack
				? `let w${j} = W[wBase + ${j * wgX}u];`
				: `let w${j} = vec4<u32>(W[nr${j} * KW + c * 4u], W[nr${j} * KW + c * 4u + 1u], W[nr${j} * KW + c * 4u + 2u], W[nr${j} * KW + c * 4u + 3u]);`
		);
	}
	for (let wd = 0; wd < 4; wd++) {
		const cc = 'xyzw'[wd];
		for (let j = 0; j < 4; j++) inner.push(`let r${j}_${wd} = rne16(vec4<f32>(unpack4xI8(w${j}.${cc})) * s${j});`);
		for (let m = 0; m < tm; m++) inner.push(`let x${m}_${wd} = rne16(X[xr${m} + c * 4u + ${wd}u]);`);
		for (let e = 0; e < 4; e++) {
			const ce = 'xyzw'[e];
			inner.push(`let b${wd}_${e} = vec4<f32>(r0_${wd}.${ce}, r1_${wd}.${ce}, r2_${wd}.${ce}, r3_${wd}.${ce});`);
			for (let m = 0; m < tm; m++) inner.push(`h${m} = rne16(fma(vec4<f32>(x${m}_${wd}.${ce}), b${wd}_${e}, h${m}));`);
		}
	}
	const tile: string[] = ['let g = k0 >> 6u;'];
	if (repack) tile.push(`let sBase = (wid.x * nG + g) * ${tileN}u + lid.x;`);
	for (let j = 0; j < 4; j++) tile.push(`let s${j} = S[${repack ? `sBase + ${j * wgX}u` : `nr${j} * nG + g`}];`);
	for (let m = 0; m < tm; m++) tile.push(`var h${m} = vec4<f32>(0.0);`);
	const stores: string[] = [];
	for (let m = 0; m < tm; m++) {
		stores.push(
			split
				? `if (m0 + ${m}u < p.M) {
    if (nb + 3u < p.N) { let o = (wid.z * p.M + m0 + ${m}u) * p.N + nb; PART[o] = c${m}.x; PART[o + 1u] = c${m}.y; PART[o + 2u] = c${m}.z; PART[o + 3u] = c${m}.w; }
    else { for (var j = 0u; j < 4u; j++) { let n = nb + j; if (n >= p.N) { break; } PART[(wid.z * p.M + m0 + ${m}u) * p.N + n] = c${m}[j]; } }
  }`
				: storeVec4(`m0 + ${m}u`, 'nb', `c${m}`, bias, act, acc, fsqScale)
		);
	}
	return /* wgsl */ `
struct P { M: u32, N: u32, K: u32, xs: u32, xo: u32, ys: u32, yo: u32, kPer: u32 }
@group(0) @binding(0) var<uniform> p: P;
@group(0) @binding(1) var<storage, read> X: array<vec4<f32>>;
@group(0) @binding(2) var<storage, read> W: array<${repack ? 'vec4<u32>' : 'u32'}>;
@group(0) @binding(3) var<storage, read_write> ${split ? 'PART' : 'Y'}: array<f32>;
@group(0) @binding(4) var<storage, read> S: array<f32>;
${bias && !split ? '@group(0) @binding(5) var<storage, read> B: array<f32>;' : ''}
${TANH}
${SILU}
fn rne16(v: vec4<f32>) -> vec4<f32> {
  return vec4<f32>(unpack2x16float(pack2x16float(v.xy)), unpack2x16float(pack2x16float(v.zw)));
}

@compute @workgroup_size(${wgX}, ${wgY})
fn main(@builtin(workgroup_id) wid: vec3<u32>, @builtin(local_invocation_id) lid: vec3<u32>) {
  let nb = wid.x * ${tileN}u + lid.x * 4u;
  let m0 = (wid.y * ${wgY}u + lid.y) * ${tm}u;
  let kBeg = wid.z * p.kPer;
  let kEnd = min(p.K, kBeg + p.kPer);
  ${repack ? 'let k16 = p.K >> 4u;' : 'let KW = p.K >> 2u;'}
  let nG = p.K >> 6u;
  let xsV = p.xs >> 2u;
  let xoV = p.xo >> 2u;
  ${decl.join('\n  ')}
  for (var k0 = kBeg; k0 < kEnd; k0 += 32u) {
    ${tile.join('\n    ')}
    for (var c = k0 >> 4u; c < (k0 >> 4u) + 2u; c++) {
      ${repack ? `let wBase = (wid.x * k16 + c) * ${tileN}u + lid.x;` : ''}
      ${inner.join('\n      ')}
    }
    ${Array.from({ length: tm }, (_, m) => `c${m} += h${m};`).join(' ')}
  }
  ${stores.join('\n  ')}
}`;
}

/** CPU version of `repackQ8WGSL` (q8 words [N, K / 4] + f32 scales [N, K / 64]); weights that arrive pre-quantised need no GPU staging. */
export function repackQ8Cpu(words: Uint32Array, scales: Float32Array, N: number, K: number, tn: number, wgX: number): { w: Uint32Array; s: Float32Array } {
	const tileN = tn * wgX;
	const nT = Math.ceil(N / tileN);
	const k16 = K / 16;
	const nG = K / 64;
	const w = new Uint32Array(nT * k16 * tileN * 4);
	const s = new Float32Array(nT * nG * tileN);
	for (let n = 0; n < N; n++) {
		const t = Math.floor(n / tileN);
		const r = n % tileN;
		const lane = (r % tn) * wgX + Math.floor(r / tn); // n = t * tileN + lx * tn + j -> j * wgX + lx
		for (let c = 0; c < k16; c++) for (let q = 0; q < 4; q++) w[((t * k16 + c) * tileN + lane) * 4 + q] = words[n * (K / 4) + c * 4 + q];
		for (let g = 0; g < nG; g++) s[(t * nG + g) * tileN + lane] = scales[n * nG + g];
	}
	return { w, s };
}

// ============================================================================
// Direct (barrier-free) bf16 / q8 GEMM, bit-identical to tiledWGSL
// ============================================================================

/**
 * bf16 or q8 GEMM, Y[M, N] (+)= act(X W^T + b), without workgroup memory or barriers, computing
 * every output with exactly the arithmetic of `tiledWGSL` (kernels.ts): each weight is decoded as
 * tiledWGSL does (bf16: the bits shifted into an f32; q8: `f32(q) * scale`), each output
 * accumulates `acc = fma(x, w, acc)` from 0 in ascending K order over the same split-K range
 * [z * kPer, z * kPer + kPer), and the epilogue (bias, act, acc) or the split-K partial store is the
 * same. Only the work assignment differs: each thread computes `tm` rows x `tn` columns, column j
 * of thread lid.x being n = wid.x * tn * wgX + j * wgX + lid.x, reading row-major weights.
 * X must be 4-aligned (stride and offset); rows past M are clamped on load and never stored.
 */
export function directF32WGSL(o: {
	fmt: 'bf16' | 'q8';
	G: number;
	tm: number;
	tn: number;
	wgX: number;
	wgY: number;
	split: boolean;
	bias: boolean;
	act: Act;
	acc: boolean;
	fsqScale?: number;
}): string {
	const { fmt, G, tm, tn, wgX, wgY, split } = o;
	const q8 = fmt === 'q8';
	const accs: string[] = [];
	for (let m = 0; m < tm; m++) for (let j = 0; j < tn; j++) accs.push(`var a${m}_${j} = 0.0;`);
	const decl: string[] = [];
	for (let j = 0; j < tn; j++) decl.push(`let n${j} = nb + ${j * wgX}u;`, `let nr${j} = min(n${j}, p.N - 1u);`);
	for (let m = 0; m < tm; m++) decl.push(`let xr${m} = min(m0 + ${m}u, p.M - 1u) * xsV + xoV;`);
	const body: string[] = [];
	for (let j = 0; j < tn; j++) body.push(q8 ? `let u${j} = W[nr${j} * KW + k4]; let sc${j} = S[nr${j} * nG + (k4 * 4u) / G];` : `let u${j} = W[nr${j} * KW + k4];`);
	for (let m = 0; m < tm; m++) body.push(`let x${m} = X[xr${m} + k4];`);
	const dq = (j: number, e: number) =>
		q8
			? [`f32(i32(u${j} << 24u) >> 24u)`, `f32(i32(u${j} << 16u) >> 24u)`, `f32(i32(u${j} << 8u) >> 24u)`, `f32(i32(u${j}) >> 24u)`][e] + ` * sc${j}`
			: [`bitcast<f32>(u${j}.x << 16u)`, `bitcast<f32>(u${j}.x & 0xffff0000u)`, `bitcast<f32>(u${j}.y << 16u)`, `bitcast<f32>(u${j}.y & 0xffff0000u)`][e];
	for (let e = 0; e < 4; e++) {
		for (let j = 0; j < tn; j++) body.push(`let w${j}_${e} = ${dq(j, e)};`);
		for (let m = 0; m < tm; m++) for (let j = 0; j < tn; j++) body.push(`a${m}_${j} = fma(x${m}[${e}], w${j}_${e}, a${m}_${j});`);
	}
	const stores: string[] = [];
	for (let m = 0; m < tm; m++)
		for (let j = 0; j < tn; j++) {
			const st = split
				? `PART[(wid.z * p.M + m0 + ${m}u) * p.N + n${j}] = a${m}_${j};`
				: `let n = n${j};
      var v = a${m}_${j}${o.bias ? ' + B[n]' : ''};
      ${actExpr(o.act, o.fsqScale)}
      let yi = (m0 + ${m}u) * p.ys + p.yo + n;
      ${o.acc ? 'Y[yi] = Y[yi] + v;' : 'Y[yi] = v;'}`;
			stores.push(`if (m0 + ${m}u < p.M && n${j} < p.N) {
      ${st}
    }`);
		}
	return /* wgsl */ `
struct P { M: u32, N: u32, K: u32, xs: u32, xo: u32, ys: u32, yo: u32, kPer: u32 }
@group(0) @binding(0) var<uniform> p: P;
@group(0) @binding(1) var<storage, read> X: array<vec4<f32>>;
@group(0) @binding(2) var<storage, read> W: array<${q8 ? 'u32' : 'vec2<u32>'}>;
@group(0) @binding(3) var<storage, read_write> ${split ? 'PART' : 'Y'}: array<f32>;
${q8 ? '@group(0) @binding(4) var<storage, read> S: array<f32>;' : ''}
${o.bias && !split ? `@group(0) @binding(${q8 ? 5 : 4}) var<storage, read> B: array<f32>;` : ''}
${TANH}
${SILU}
${q8 ? `const G = ${G}u;` : ''}

@compute @workgroup_size(${wgX}, ${wgY})
fn main(@builtin(workgroup_id) wid: vec3<u32>, @builtin(local_invocation_id) lid: vec3<u32>) {
  let nb = wid.x * ${tn * wgX}u + lid.x;
  let m0 = (wid.y * ${wgY}u + lid.y) * ${tm}u;
  let kBeg = wid.z * p.kPer;
  let kEnd = min(p.K, kBeg + p.kPer);
  let KW = p.K / 4u;
  ${q8 ? 'let nG = p.K / G;' : ''}
  let xsV = p.xs / 4u;
  let xoV = p.xo / 4u;
  ${decl.join('\n  ')}
  ${accs.join('\n  ')}
  for (var k4 = kBeg / 4u; k4 < kEnd / 4u; k4++) {
    ${body.join('\n    ')}
  }
  ${stores.join('\n  ')}
}`;
}
