/**
 * Mixed-precision preset evaluation & Pareto tuning script.
 *
 * Evaluates candidate Group M (q4_k_m, 600-800 MB) and Group S (q4_k_s, ~500 MB) policies
 * on FIXTURE_CASES (or a single --case), reusing cached WebGPU bf16 reference takes from
 * webgpu/generations/baseline when present.
 *
 * Usage:
 *   tsx scripts/tune-presets.ts [--group m|s|all] [--case <name>] [--only <a,b>] [--out webgpu/generations/tune]
 */
import { existsSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
	uniformPolicy,
	type LinearFmt,
	type LinearQuant,
	type QuantPolicy
} from '../src/lib/caramel/quant';
import { ROOT, engineSources, webgpu } from '../src/lib/caramel/tests/harness';
import { decodeWav } from '../src/lib/caramel/wav';
import {
	EVAL_CASES,
	FIXTURE_CASES,
	evaluatePolicy,
	formatEvalMarkdown,
	type EvalCase,
	type PolicyEvalResult,
	type ReferenceTake
} from './eval';

export type PresetGroup = 'm' | 's';
type CliGroup = PresetGroup | 'all';
type CandidateFmt = LinearFmt | 'q4a' | 'q3a';
type StackId = 'base_lm' | 'residual_lm' | 'feat_encoder' | 'feat_decoder';
type ProjFamily = 'qkv' | 'o_proj' | 'gu' | 'down_proj';

interface ParsedLayerLinear {
	kind: 'layer';
	stack: StackId;
	layer: number;
	proj: ProjFamily;
}

interface ParsedBridgeLinear {
	kind: 'bridge';
	name: string;
}

type ParsedLinear = ParsedLayerLinear | ParsedBridgeLinear;

export interface PresetSpec {
	group: PresetGroup;
	description: string;
	policy: QuantPolicy;
}

interface CachedRefMeta {
	cases: Record<string, { patches: number; stopped: boolean; seconds: number }>;
}

const log = (...a: unknown[]) => process.stderr.write(a.join(' ') + '\n');
const MB = 1024 * 1024;
const BASELINE_DIR = path.join(ROOT, 'webgpu', 'generations', 'baseline');

const STACK_PREFIXES: readonly { stack: StackId; prefix: string }[] = [
	{ stack: 'base_lm', prefix: 'base_lm.' },
	{ stack: 'residual_lm', prefix: 'residual_lm.' },
	{ stack: 'feat_encoder', prefix: 'feat_encoder.encoder.' },
	{ stack: 'feat_decoder', prefix: 'feat_decoder.estimator.decoder.' }
];

const BRIDGE_NAMES = new Set([
	'enc_to_lm_proj.weight',
	'fusion_concat_proj.weight',
	'stop_proj.weight'
]);

const lq = (fmt: CandidateFmt, G?: number): LinearQuant =>
	G === undefined ? { fmt: fmt as LinearFmt } : { fmt: fmt as LinearFmt, G };

const BF16 = lq('bf16');
const Q8 = lq('q8', 64);

function parseProjFamily(name: string): ProjFamily {
	if (name.includes('.self_attn.q_proj.')) return 'qkv';
	if (name.includes('.self_attn.o_proj.')) return 'o_proj';
	if (name.includes('.mlp.gate_proj.')) return 'gu';
	if (name.includes('.mlp.down_proj.')) return 'down_proj';
	throw new Error(`Unrecognized linear projection tensor name: ${name}`);
}

function parseLinear(names: string[]): ParsedLinear {
	const head = names[0];
	if (BRIDGE_NAMES.has(head)) {
		return { kind: 'bridge', name: head };
	}
	for (const { stack, prefix } of STACK_PREFIXES) {
		if (head.startsWith(prefix)) {
			const m = head.match(/\.layers\.(\d+)\./);
			if (!m) throw new Error(`Missing layer index in tensor name: ${head}`);
			return {
				kind: 'layer',
				stack,
				layer: Number(m[1]),
				proj: parseProjFamily(head)
			};
		}
	}
	throw new Error(`Unrecognized linear tensor in QuantPolicy: ${names.join(', ')}`);
}

function makePolicy(
	name: string,
	resolve: (p: ParsedLinear) => LinearQuant
): QuantPolicy {
	return {
		name,
		linear: (names) => resolve(parseLinear(names)),
		small: BF16,
		vocoder: 'q8'
	};
}

function balancedPolicy(name: string, q4Fmt: 'q4a' | 'q4'): QuantPolicy {
	return makePolicy(name, (p) => {
		if (p.kind === 'bridge') return Q8;
		if (p.stack === 'feat_decoder' || p.stack === 'residual_lm') return Q8;
		if (p.stack === 'feat_encoder') return lq(q4Fmt, 64);
		// base_lm
		if (p.layer >= 12) return Q8;
		return p.proj === 'down_proj' ? Q8 : lq(q4Fmt, 32);
	});
}

function compactM2Linear(p: ParsedLinear): LinearQuant {
	if (p.kind === 'bridge') return Q8;
	if (p.stack === 'feat_decoder') return Q8;
	if (p.stack === 'feat_encoder') return lq('q4a', 64);
	if (p.stack === 'residual_lm') {
		return p.proj === 'qkv' || p.proj === 'o_proj' ? lq('q4a', 32) : Q8;
	}
	// base_lm
	if (p.proj === 'down_proj') return Q8;
	if (p.layer >= 12) return lq('q4a', 32);
	return p.proj === 'o_proj' ? lq('q4a', 32) : lq('q4a', 64);
}

function sRound2Linear(
	p: ParsedLinear,
	featDecoder: (layer: number, proj: ProjFamily) => LinearQuant,
	residualLm: (proj: ProjFamily) => LinearQuant
): LinearQuant {
	if (p.kind === 'bridge') return lq('q4a', 64);
	if (p.stack === 'feat_decoder') return featDecoder(p.layer, p.proj);
	if (p.stack === 'residual_lm') return residualLm(p.proj);
	if (p.stack === 'feat_encoder') return lq('q3a', 64);
	// base_lm
	if (p.proj === 'down_proj') {
		return p.layer >= 12 ? Q8 : lq('q4a', 64);
	}
	return lq('q3a', 64);
}

export const PRESET_SPECS: readonly PresetSpec[] = [
	// Group M (q4_k_m candidates — Target: 600-800 MB GPU VRAM, near-int8 quality)
	{
		group: 'm',
		description:
			'voc=q8, dec/res/bridge=q8, enc=q4a(G=64), base_lm[L12-13]=q8, base_lm[L0-11]: down=q8, gu/qkv/o=q4a(G=32)',
		policy: balancedPolicy('m1_asym_balanced', 'q4a')
	},
	{
		group: 'm',
		description:
			'voc/dec/bridge=q8, res[gu/down]=q8 qkv/o=q4a(G=32), enc=q4a(G=64), base[L12-13 down=q8 rest=q4a(G=32); L0-11 down=q8 o=q4a(G=32) gu/qkv=q4a(G=64)]',
		policy: makePolicy('m2_asym_compact', compactM2Linear)
	},
	{
		group: 'm',
		description:
			'm2_asym_compact + feat_decoder[L3-8].gu=q4a(G=32)',
		policy: makePolicy('m3_asym_flowmid', (p) => {
			if (
				p.kind === 'layer' &&
				p.stack === 'feat_decoder' &&
				p.layer >= 3 &&
				p.layer <= 8 &&
				p.proj === 'gu'
			) {
				return lq('q4a', 32);
			}
			return compactM2Linear(p);
		})
	},
	{
		group: 'm',
		description:
			'Symmetric q4 ablation of m1_asym_balanced (q4 instead of q4a)',
		policy: balancedPolicy('m4_sym_q4_balanced', 'q4')
	},
	// Group M Round-2
	{
		group: 'm',
		description:
			'voc/dec/res/bridge=q8, enc[L0-1=q4a(G=32) L2-11=q3a(G=64)], base[L12-13=q8; L0-11 down=q8 o=q4a(G=32) gu/qkv=q4a(G=64)]',
		policy: makePolicy('m_v2_tight', (p) => {
			if (p.kind === 'bridge') return Q8;
			if (p.stack === 'feat_decoder' || p.stack === 'residual_lm') return Q8;
			if (p.stack === 'feat_encoder') {
				return p.layer <= 1 ? lq('q4a', 32) : lq('q3a', 64);
			}
			// base_lm
			if (p.layer >= 12 || p.proj === 'down_proj') return Q8;
			return p.proj === 'o_proj' ? lq('q4a', 32) : lq('q4a', 64);
		})
	},
	{
		group: 'm',
		description:
			'voc/dec/bridge=q8, res[gu/down=q8 qkv/o=q4a(G=32)], enc=q3a(G=64), base[L12-13=q8; L0-11 down=q8 o=q4a(G=64) gu/qkv=q3a(G=64)]',
		policy: makePolicy('m_v3_700', (p) => {
			if (p.kind === 'bridge') return Q8;
			if (p.stack === 'feat_decoder') return Q8;
			if (p.stack === 'residual_lm') {
				return p.proj === 'qkv' || p.proj === 'o_proj' ? lq('q4a', 32) : Q8;
			}
			if (p.stack === 'feat_encoder') return lq('q3a', 64);
			// base_lm
			if (p.layer >= 12 || p.proj === 'down_proj') return Q8;
			return p.proj === 'o_proj' ? lq('q4a', 64) : lq('q3a', 64);
		})
	},
	// Group M Round-3
	{
		group: 'm',
		description:
			'voc/dec/res/bridge=q8, enc=q4a(G=64), base[L12-13=q8; L0-11 down=q8 o=q4a(G=32) gu/qkv=q4a(G=64)]',
		policy: makePolicy('m_v4_q4m', (p) => {
			if (p.kind === 'bridge') return Q8;
			if (p.stack === 'feat_decoder' || p.stack === 'residual_lm') return Q8;
			if (p.stack === 'feat_encoder') return lq('q4a', 64);
			// base_lm
			if (p.layer >= 12 || p.proj === 'down_proj') return Q8;
			return p.proj === 'o_proj' ? lq('q4a', 32) : lq('q4a', 64);
		})
	},

	// Group S (q4_k_s candidates — Target: ~500 MB GPU VRAM, low-power)
	{
		group: 's',
		description:
			'voc=q8, dec[L0-1,L10-11]=q8 dec[L2-9]=q4a(G=32), res=q4a(G=32), enc=q4a(G=64), base[L12-13 down=q8 rest=q4a(G=64)], bridge=q4a(G=32)',
		policy: makePolicy('s1_q4a_pure', (p) => {
			if (p.kind === 'bridge') return lq('q4a', 32);
			if (p.stack === 'feat_decoder') {
				return p.layer <= 1 || p.layer >= 10 ? Q8 : lq('q4a', 32);
			}
			if (p.stack === 'residual_lm') return lq('q4a', 32);
			if (p.stack === 'feat_encoder') return lq('q4a', 64);
			// base_lm
			return p.layer >= 12 && p.proj === 'down_proj' ? Q8 : lq('q4a', 64);
		})
	},
	{
		group: 's',
		description:
			'voc=q8, dec[L0-1,L10-11]=q8 dec[L2-9]=q4a(G=32), res=q4a(G=32), enc[L0-1=q4a(G=32) L2-11=q3a(G=64)], base[L12-13 down=q8 rest=q4a(G=64); L0-11 down=q4a(G=32) gu/qkv=q3a(G=64) o=q4a(G=64)], bridge=q4a(G=32)',
		policy: makePolicy('s2_q3a_enc_lm', (p) => {
			if (p.kind === 'bridge') return lq('q4a', 32);
			if (p.stack === 'feat_decoder') {
				return p.layer <= 1 || p.layer >= 10 ? Q8 : lq('q4a', 32);
			}
			if (p.stack === 'residual_lm') return lq('q4a', 32);
			if (p.stack === 'feat_encoder') {
				return p.layer <= 1 ? lq('q4a', 32) : lq('q3a', 64);
			}
			// base_lm
			if (p.layer >= 12) return p.proj === 'down_proj' ? Q8 : lq('q4a', 64);
			if (p.proj === 'down_proj') return lq('q4a', 32);
			return p.proj === 'gu' || p.proj === 'qkv' ? lq('q3a', 64) : lq('q4a', 64);
		})
	},
	{
		group: 's',
		description:
			'voc=q8, dec[L0,L11]=q8 dec[L1-10]=q4a(G=64), res=q4a(G=64), enc=q3a(G=64), base[L12-13 down=q4a(G=32); L0-11 down=q4a(G=64); gu/qkv/o=q3a(G=64)], bridge=q4a(G=64), small=bf16',
		policy: makePolicy('s3_q3a_ultra', (p) => {
			if (p.kind === 'bridge') return lq('q4a', 64);
			if (p.stack === 'feat_decoder') {
				return p.layer === 0 || p.layer === 11 ? Q8 : lq('q4a', 64);
			}
			if (p.stack === 'residual_lm') return lq('q4a', 64);
			if (p.stack === 'feat_encoder') return lq('q3a', 64);
			// base_lm
			if (p.proj === 'down_proj') {
				return p.layer >= 12 ? lq('q4a', 32) : lq('q4a', 64);
			}
			return lq('q3a', 64);
		})
	},
	{
		group: 's',
		description:
			'Uniform q4a(G=64) + vocoder q8 + small bf16 ablation',
		policy: makePolicy('s4_q4a_uniform', () => lq('q4a', 64))
	},
	// Group S Round-2
	{
		group: 's',
		description:
			'voc/dec=q8, res[gu/down=q4a(G=64) qkv/o=q3a(G=64)], enc=q3a(G=64), base[L12-13 down=q8; L0-11 down=q4a(G=64); gu/qkv/o=q3a(G=64)], bridge=q4a(G=64)',
		policy: makePolicy('s_v1_flowq8', (p) =>
			sRound2Linear(
				p,
				() => Q8,
				(proj) => (proj === 'gu' || proj === 'down_proj' ? lq('q4a', 64) : lq('q3a', 64))
			)
		)
	},
	{
		group: 's',
		description:
			'voc=q8, dec[L0-1,L10-11=q8; L2-9 qkv/o=q8 gu/down=q4a(G=32)], res/enc=q3a(G=64), base[L12-13 down=q8; L0-11 down=q4a(G=64); gu/qkv/o=q3a(G=64)], bridge=q4a(G=64)',
		policy: makePolicy('s_v2_500ac', (p) =>
			sRound2Linear(
				p,
				(layer, proj) =>
					layer <= 1 || layer >= 10 || proj === 'qkv' || proj === 'o_proj' ? Q8 : lq('q4a', 32),
				() => lq('q3a', 64)
			)
		)
	},
	{
		group: 's',
		description:
			'voc=q8, dec[L0,L11=q8; L1-10 qkv/o=q8 gu/down=q4a(G=64)], res/enc=q3a(G=64), base[L12-13 down=q8; L0-11 down=q4a(G=64); gu/qkv/o=q3a(G=64)], bridge=q4a(G=64)',
		policy: makePolicy('s_v3_sub500', (p) =>
			sRound2Linear(
				p,
				(layer, proj) =>
					layer === 0 || layer === 11 || proj === 'qkv' || proj === 'o_proj' ? Q8 : lq('q4a', 64),
				() => lq('q3a', 64)
			)
		)
	},
	// Group S Round-3
	{
		group: 's',
		description:
			'voc=q8, dec/res/bridge=q4a(G=32), enc[L0-1=q4a(G=32) L2-11=q3a(G=64)], base[L12-13 down=q8; L0-11 down=q4a(G=32); gu/qkv/o=q4a(G=64)]',
		policy: makePolicy('s_v4_q4s_g32', (p) => {
			if (p.kind === 'bridge') return lq('q4a', 32);
			if (p.stack === 'feat_decoder' || p.stack === 'residual_lm') return lq('q4a', 32);
			if (p.stack === 'feat_encoder') {
				return p.layer <= 1 ? lq('q4a', 32) : lq('q3a', 64);
			}
			// base_lm
			if (p.proj === 'down_proj') {
				return p.layer >= 12 ? Q8 : lq('q4a', 32);
			}
			return lq('q4a', 64);
		})
	},
	{
		group: 's',
		description:
			'voc=q8, dec/res/bridge=q4a(G=32), enc=q3a(G=64), base[L12-13 down=q8; L0-11 down=q4a(G=32); o=q4a(G=64) gu/qkv=q3a(G=64)]',
		policy: makePolicy('s_v5_500_total', (p) => {
			if (p.kind === 'bridge') return lq('q4a', 32);
			if (p.stack === 'feat_decoder' || p.stack === 'residual_lm') return lq('q4a', 32);
			if (p.stack === 'feat_encoder') return lq('q3a', 64);
			// base_lm
			if (p.proj === 'down_proj') {
				return p.layer >= 12 ? Q8 : lq('q4a', 32);
			}
			return p.proj === 'o_proj' ? lq('q4a', 64) : lq('q3a', 64);
		})
	}
];

function loadCachedBf16Ref(dir: string, cases: readonly EvalCase[]): Map<string, ReferenceTake> | null {
	const metaPath = path.join(dir, 'bf16-ref.json');
	if (!existsSync(metaPath)) return null;
	try {
		const meta = JSON.parse(readFileSync(metaPath, 'utf8')) as CachedRefMeta;
		const map = new Map<string, ReferenceTake>();
		for (const c of cases) {
			const entry = meta.cases?.[c.name];
			const wavPath = path.join(dir, `bf16_${c.name}.wav`);
			if (!entry || !existsSync(wavPath)) return null;
			const buf = readFileSync(wavPath);
			const { samples } = decodeWav(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength));
			map.set(c.name, {
				audio: samples,
				patches: entry.patches,
				stopped: entry.stopped,
				seconds: entry.seconds
			});
		}
		return map;
	} catch {
		return null;
	}
}

function saveCachedBf16Ref(dir: string, takes: Map<string, ReferenceTake>): void {
	mkdirSync(dir, { recursive: true });
	const metaPath = path.join(dir, 'bf16-ref.json');
	let existing: CachedRefMeta = { cases: {} };
	if (existsSync(metaPath)) {
		try {
			existing = JSON.parse(readFileSync(metaPath, 'utf8')) as CachedRefMeta;
			if (!existing.cases) existing.cases = {};
		} catch {
			existing = { cases: {} };
		}
	}
	for (const [name, take] of takes) {
		existing.cases[name] = { patches: take.patches, stopped: take.stopped, seconds: take.seconds };
	}
	writeFileSync(metaPath, JSON.stringify(existing, null, 2));
}

const fmtMb = (bytes: number) => (bytes / MB).toFixed(1);
const fmtSci = (v: number | null | undefined) =>
	v === null || v === undefined || !Number.isFinite(v) ? '-' : v.toExponential(2);
const fmtNum = (v: number | null | undefined, digits = 2) =>
	v === null || v === undefined || !Number.isFinite(v) ? '-' : v.toFixed(digits);

export function formatParetoMarkdown(
	results: PolicyEvalResult[],
	cases: readonly EvalCase[],
	group: CliGroup,
	bf16RefSource: string
): string {
	const lines: string[] = [
		'# Mixed-Precision Preset Tuning',
		'',
		`Group: \`${group}\` | Cases: ${cases.map((c) => c.name).join(', ')} | bf16 reference: ${bf16RefSource}`,
		'',
		'## Pareto Summary',
		'',
		'| Policy | Acoustic MiB | Vocoder MiB | Total Weights MiB | Live VRAM MiB | Infer Peak MiB | Flow Med | AR LM Med | AR Res Med | Stop Exact | DTW Mel vs bf16 | Mel vs bf16 | Spec Dist | \\|dPatches\\| | Sanity |',
		'| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- |'
	];

	for (const r of results) {
		const m = r.memory;
		const tf = r.teacherForcedSummary;
		const fr = r.freeRunSummary;
		const totalWeightBytes = m.acousticWeightBytes + m.vocoderWeightBytes;
		const stopStr = tf ? `${(tf.stopExactRate * 100).toFixed(1)}%` : '-';
		const sanityStr = fr ? `${fr.sanityOkCount}/${fr.cases}` : '-';

		lines.push(
			`| ${r.policyName} | ${fmtMb(m.acousticWeightBytes)} | ${fmtMb(m.vocoderWeightBytes)} | ${fmtMb(totalWeightBytes)} | ${fmtMb(m.liveBytes)} | ${fmtMb(m.inferPeakBytes)} | ${fmtSci(tf?.flowMedianRelL2)} | ${fmtSci(tf?.arLmMedianRelL2)} | ${fmtSci(tf?.arResMedianRelL2)} | ${stopStr} | ${fmtNum(fr?.meanDtwMelDb)} | ${fmtNum(fr?.meanMelDb)} | ${fmtNum(fr?.meanSpecDist, 3)} | ${fmtNum(fr?.meanAbsPatchDelta)} | ${sanityStr} |`
		);
	}

	lines.push('', '---', '', formatEvalMarkdown(results));
	return lines.join('\n');
}

function parseCliArgs(argv: string[]) {
	let group: CliGroup = 'all';
	let caseName: string | undefined;
	let only: string[] | undefined;
	let outDir = path.join(ROOT, 'webgpu', 'generations', 'tune');

	for (let i = 0; i < argv.length; i++) {
		const a = argv[i];
		if (a === '--group' && argv[i + 1]) {
			group = argv[++i].toLowerCase() as CliGroup;
		} else if (a.startsWith('--group=')) {
			group = a.slice('--group='.length).toLowerCase() as CliGroup;
		} else if (a === '--case' && argv[i + 1]) {
			caseName = argv[++i];
		} else if (a.startsWith('--case=')) {
			caseName = a.slice('--case='.length);
		} else if (a === '--only' && argv[i + 1]) {
			only = argv[++i]
				.split(',')
				.map((s) => s.trim())
				.filter(Boolean);
		} else if (a.startsWith('--only=')) {
			only = a
				.slice('--only='.length)
				.split(',')
				.map((s) => s.trim())
				.filter(Boolean);
		} else if (a === '--out' && argv[i + 1]) {
			outDir = path.resolve(argv[++i]);
		} else if (a.startsWith('--out=')) {
			outDir = path.resolve(a.slice('--out='.length));
		} else if (a === '--help' || a === '-h') {
			console.log(
				'Usage: tsx scripts/tune-presets.ts [--group m|s|all] [--case <name>] [--only <a,b>] [--out <dir>]'
			);
			process.exit(0);
		} else {
			throw new Error(`Unknown CLI argument: ${a}`);
		}
	}

	if (!['m', 's', 'all'].includes(group)) {
		throw new Error(`Invalid --group "${group}". Expected m | s | all.`);
	}

	return { group, caseName, only, outDir };
}

function selectPresets(group: CliGroup, only?: string[]): PresetSpec[] {
	let selected = PRESET_SPECS.filter((p) => group === 'all' || p.group === group);
	if (only && only.length > 0) {
		const byName = new Map(PRESET_SPECS.map((p) => [p.policy.name, p]));
		for (const name of only) {
			if (!byName.has(name)) {
				throw new Error(
					`Unknown preset "${name}" in --only. Available: ${PRESET_SPECS.map((p) => p.policy.name).join(', ')}`
				);
			}
		}
		const onlySet = new Set(only);
		selected = PRESET_SPECS.filter((p) => onlySet.has(p.policy.name) && (group === 'all' || p.group === group));
		if (selected.length === 0) {
			throw new Error(`No presets matched both --group ${group} and --only ${only.join(',')}.`);
		}
	}
	return selected;
}

function stripAudioTakes(r: PolicyEvalResult) {
	return {
		policyName: r.policyName,
		memory: r.memory,
		teacherForced: r.teacherForced,
		teacherForcedSummary: r.teacherForcedSummary,
		freeRun: r.freeRun,
		freeRunSummary: r.freeRunSummary
	};
}

async function main() {
	const { group, caseName, only, outDir } = parseCliArgs(process.argv.slice(2));
	const presets = selectPresets(group, only);
	const cases: readonly EvalCase[] = caseName
		? (() => {
				const found = EVAL_CASES.find((c) => c.name === caseName);
				if (!found) {
					throw new Error(
						`Unknown --case "${caseName}". Available: ${EVAL_CASES.map((c) => c.name).join(', ')}`
					);
				}
				return [found];
			})()
		: FIXTURE_CASES;

	mkdirSync(outDir, { recursive: true });
	const gpuApi = await webgpu();
	const sources = await engineSources();

	let webgpuRef = loadCachedBf16Ref(BASELINE_DIR, cases);
	let bf16RefSource = `cached (${BASELINE_DIR})`;

	if (!webgpuRef) {
		webgpuRef = loadCachedBf16Ref(outDir, cases);
		if (webgpuRef) bf16RefSource = `cached (${outDir})`;
	}

	if (webgpuRef) {
		log(`Reusing cached WebGPU bf16 reference (${bf16RefSource}, ${webgpuRef.size} cases)`);
	} else {
		log('No cached WebGPU bf16 reference found; running bf16 reference pass first...');
		const bf16Policy: QuantPolicy = { ...uniformPolicy('bf16', undefined, 'f32'), name: 'bf16' };
		const bf16Res = await evaluatePolicy(gpuApi, sources, bf16Policy, {
			cases,
			teacherForced: false,
			outWavDir: outDir,
			includeAudio: true,
			onProgress: (msg) => log(msg)
		});
		webgpuRef = bf16Res.audioTakes!;
		saveCachedBf16Ref(outDir, webgpuRef);
		bf16RefSource = `freshly evaluated (${outDir})`;
	}

	const results: PolicyEvalResult[] = [];
	for (let idx = 0; idx < presets.length; idx++) {
		const spec = presets[idx];
		log(`[${idx + 1}/${presets.length}] Evaluating ${spec.policy.name} (group ${spec.group.toUpperCase()})...`);
		const res = await evaluatePolicy(gpuApi, sources, spec.policy, {
			cases,
			webgpuRef,
			outWavDir: outDir,
			includeAudio: false,
			onProgress: (msg) => log(msg)
		});
		results.push(res);
	}

	const md = formatParetoMarkdown(results, cases, group, bf16RefSource);
	console.log(md);

	const groupByName = new Map(presets.map((p) => [p.policy.name, p.group]));
	const jsonPayload = {
		generatedAt: new Date().toISOString(),
		group,
		cases: cases.map((c) => c.name),
		bf16RefSource,
		presets: presets.map((p) => ({
			name: p.policy.name,
			group: p.group,
			description: p.description,
			vocoder: p.policy.vocoder ?? 'f32',
			small: p.policy.small ?? BF16
		})),
		results: results.map((r) => ({
			group: groupByName.get(r.policyName),
			...stripAudioTakes(r)
		}))
	};

	writeFileSync(path.join(outDir, 'tune.json'), JSON.stringify(jsonPayload, null, 2));
	writeFileSync(path.join(outDir, 'tune.md'), md);
	log(`Wrote tune.json and tune.md (plus WAVs) to ${outDir}`);
}

const isMain = (() => {
	if (!process.argv[1]) return false;
	try {
		return realpathSync(path.resolve(process.argv[1])) === realpathSync(fileURLToPath(import.meta.url));
	} catch {
		return false;
	}
})();

if (isMain) {
	main().catch((err) => {
		console.error(err);
		process.exit(1);
	});
}
