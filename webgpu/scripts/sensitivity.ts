/**
 * Systematic mixed-precision sensitivity sweep script using QuantPolicy and eval.ts.
 *
 * Sweeps components, projection families, layer bands (or per-layer), and vocoder formats
 * to measure quality drift per MB saved.
 *
 * Usage:
 *   tsx scripts/sensitivity.ts [--mode components|projections|layers|vocoder|all] [--case female_normal] [--per-layer] [--out webgpu/generations/sensitivity]
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import type { EngineSources } from '../src/lib/caramel/engine';
import { uniformPolicy, type LinearQuant, type QuantPolicy, type VocoderFmt } from '../src/lib/caramel/quant';
import { ROOT, engineSources, webgpu } from '../src/lib/caramel/tests/harness';
import {
	EVAL_CASES,
	FIXTURE_CASES,
	evaluatePolicy,
	type EvalCase,
	type PolicyEvalResult,
	type ReferenceTake
} from './eval';

export type SweepMode = 'components' | 'projections' | 'layers' | 'vocoder';
type CliMode = SweepMode | 'all';

interface SweepSpec {
	mode: SweepMode;
	target: string;
	quant: string;
	policy: QuantPolicy;
	vocoderOnlyTF?: boolean;
}

export interface SensitivityEntry {
	mode: SweepMode;
	policyName: string;
	target: string;
	quant: string;
	acousticMb: number;
	vocoderMb: number;
	mbSaved: number;
	dtwMelDb: number | null;
	melDb: number | null;
	dtwPerMbSaved: number | null;
	specDist: number | null;
	meanAbsPatchDelta: number | null;
	flowMedianRelL2: number | null;
	arLmMedianRelL2: number | null;
	arResMedianRelL2: number | null;
	stopExactRate: number | null;
	vocoderMelDb: number | null;
	vocoderRelL2: number | null;
	msPerPatch: number | null;
}

const log = (...a: unknown[]) => process.stderr.write(a.join(' ') + '\n');
const MB = 1024 * 1024;
const Q8: LinearQuant = { fmt: 'q8', G: 64 };
const BRIDGE_NAMES = new Set(['enc_to_lm_proj.weight', 'fusion_concat_proj.weight', 'stop_proj.weight']);

function overridePolicy(
	name: string,
	matches: (names: string[]) => boolean,
	target: LinearQuant,
	small?: LinearQuant
): QuantPolicy {
	return {
		name,
		linear: (names) => (matches(names) ? target : Q8),
		...(small ? { small } : {})
	};
}

function layerIndex(name: string): number | null {
	const m = name.match(/\.layers\.(\d+)\./);
	return m ? Number(m[1]) : null;
}

function buildComponentSpecs(): SweepSpec[] {
	const specs: SweepSpec[] = [];
	const groups: { id: string; match: (names: string[]) => boolean }[] = [
		{ id: 'base_lm', match: (n) => n[0].startsWith('base_lm.') },
		{ id: 'residual_lm', match: (n) => n[0].startsWith('residual_lm.') },
		{ id: 'feat_encoder', match: (n) => n[0].startsWith('feat_encoder.encoder.') },
		{ id: 'feat_decoder', match: (n) => n[0].startsWith('feat_decoder.estimator.decoder.') },
		{ id: 'bridge_projs', match: (n) => BRIDGE_NAMES.has(n[0]) }
	];
	for (const g of groups) {
		for (const G of [32, 64] as const) {
			const name = `comp_${g.id}_q4_g${G}`;
			specs.push({
				mode: 'components',
				target: g.id,
				quant: `q4(G=${G})`,
				policy: overridePolicy(name, g.match, { fmt: 'q4', G })
			});
		}
	}
	const smallVariants: { label: string; small: LinearQuant }[] = [
		{ label: 'q8(G=64)', small: { fmt: 'q8', G: 64 } },
		{ label: 'q4(G=32)', small: { fmt: 'q4', G: 32 } },
		{ label: 'q4(G=64)', small: { fmt: 'q4', G: 64 } }
	];
	for (const v of smallVariants) {
		const slug = v.label.replace(/[^a-z0-9]+/gi, '_').replace(/_$/, '');
		specs.push({
			mode: 'components',
			target: 'small_projs',
			quant: v.label,
			policy: overridePolicy(`comp_small_projs_${slug}`, () => false, Q8, v.small)
		});
	}
	return specs;
}

function buildProjectionSpecs(): SweepSpec[] {
	const specs: SweepSpec[] = [];
	const stacks = [
		{ id: 'base_lm', prefix: 'base_lm.' },
		{ id: 'residual_lm', prefix: 'residual_lm.' },
		{ id: 'feat_encoder', prefix: 'feat_encoder.encoder.' },
		{ id: 'feat_decoder', prefix: 'feat_decoder.estimator.decoder.' }
	];
	const families = [
		{ id: 'qkv', match: (n: string) => n.includes('.self_attn.q_proj.') },
		{ id: 'o_proj', match: (n: string) => n.includes('.self_attn.o_proj.') },
		{ id: 'gu', match: (n: string) => n.includes('.mlp.gate_proj.') },
		{ id: 'down_proj', match: (n: string) => n.includes('.mlp.down_proj.') }
	];
	const target: LinearQuant = { fmt: 'q4', G: 32 };
	for (const st of stacks) {
		for (const fam of families) {
			specs.push({
				mode: 'projections',
				target: `${st.id}.${fam.id}`,
				quant: 'q4(G=32)',
				policy: overridePolicy(`proj_${st.id}_${fam.id}_q4_g32`, (n) => n[0].startsWith(st.prefix) && fam.match(n[0]), target)
			});
		}
	}
	return specs;
}

function buildLayerSpecs(sources: EngineSources, perLayer: boolean): SweepSpec[] {
	const specs: SweepSpec[] = [];
	const cfg = sources.config;
	const stacks = [
		{ id: 'base_lm', prefix: 'base_lm.', numLayers: cfg.backbone.num_layers },
		{ id: 'feat_encoder', prefix: 'feat_encoder.encoder.', numLayers: cfg.encoder.num_layers },
		{ id: 'feat_decoder', prefix: 'feat_decoder.estimator.decoder.', numLayers: cfg.flow.num_layers }
	];
	const target: LinearQuant = { fmt: 'q4', G: 32 };

	for (const st of stacks) {
		const mid0 = Math.floor(st.numLayers / 2) - 1;
		const bands: { label: string; layers: number[] }[] = [
			{ label: 'first', layers: [0, 1] },
			{ label: 'mid', layers: [mid0, mid0 + 1] },
			{ label: 'last', layers: [st.numLayers - 2, st.numLayers - 1] }
		];
		for (const b of bands) {
			const set = new Set(b.layers);
			const span = `${b.layers[0]}-${b.layers[b.layers.length - 1]}`;
			specs.push({
				mode: 'layers',
				target: `${st.id}[${b.label}:L${span}]`,
				quant: 'q4(G=32)',
				policy: overridePolicy(
					`layer_${st.id}_${b.label}_q4_g32`,
					(n) => {
						if (!n[0].startsWith(st.prefix)) return false;
						const li = layerIndex(n[0]);
						return li !== null && set.has(li);
					},
					target
				)
			});
		}
		if (perLayer) {
			for (let li = 0; li < st.numLayers; li++) {
				const pad = String(li).padStart(2, '0');
				specs.push({
					mode: 'layers',
					target: `${st.id}[L${pad}]`,
					quant: 'q4(G=32)',
					policy: overridePolicy(
						`layer_${st.id}_L${pad}_q4_g32`,
						(n) => n[0].startsWith(st.prefix) && layerIndex(n[0]) === li,
						target
					)
				});
			}
		}
	}
	return specs;
}

function buildVocoderSpecs(): SweepSpec[] {
	const fmts: VocoderFmt[] = ['f32', 'bf16', 'q8', 'q4'];
	return fmts.map((vfmt) => ({
		mode: 'vocoder',
		target: 'vocoder',
		quant: vfmt,
		policy: { ...uniformPolicy('bf16', undefined, vfmt), name: `vocoder_${vfmt}` },
		vocoderOnlyTF: vfmt !== 'f32'
	}));
}

function toEntry(
	spec: SweepSpec,
	res: PolicyEvalResult,
	baselineWeightBytes: number,
	isVocoderMode: boolean
): SensitivityEntry {
	const weightBytes = isVocoderMode ? res.memory.vocoderWeightBytes : res.memory.acousticWeightBytes;
	const mbSaved = (baselineWeightBytes - weightBytes) / MB;
	const dtwMelDb = res.freeRunSummary?.meanDtwMelDb ?? null;
	const dtwPerMbSaved =
		dtwMelDb !== null && mbSaved > 1e-4 ? dtwMelDb / mbSaved : null;

	return {
		mode: spec.mode,
		policyName: res.policyName,
		target: spec.target,
		quant: spec.quant,
		acousticMb: res.memory.acousticWeightBytes / MB,
		vocoderMb: res.memory.vocoderWeightBytes / MB,
		mbSaved,
		dtwMelDb,
		melDb: res.freeRunSummary?.meanMelDb ?? null,
		dtwPerMbSaved,
		specDist: res.freeRunSummary?.meanSpecDist ?? null,
		meanAbsPatchDelta: res.freeRunSummary?.meanAbsPatchDelta ?? null,
		flowMedianRelL2: res.teacherForcedSummary?.flowMedianRelL2 ?? null,
		arLmMedianRelL2: res.teacherForcedSummary?.arLmMedianRelL2 ?? null,
		arResMedianRelL2: res.teacherForcedSummary?.arResMedianRelL2 ?? null,
		stopExactRate: res.teacherForcedSummary?.stopExactRate ?? null,
		vocoderMelDb: res.teacherForcedSummary?.vocoderMelDb ?? null,
		vocoderRelL2: res.teacherForcedSummary?.vocoderRelL2 ?? null,
		msPerPatch: res.freeRunSummary?.meanMsPerPatch ?? null
	};
}

function sortEntries(entries: SensitivityEntry[]): SensitivityEntry[] {
	return [...entries].sort((a, b) => {
		const da = a.dtwPerMbSaved ?? Number.POSITIVE_INFINITY;
		const db = b.dtwPerMbSaved ?? Number.POSITIVE_INFINITY;
		if (da !== db) return da - db;
		const ta = (a.flowMedianRelL2 ?? 0) + (a.arLmMedianRelL2 ?? 0);
		const tb = (b.flowMedianRelL2 ?? 0) + (b.arLmMedianRelL2 ?? 0);
		return ta - tb;
	});
}

const fmt = (v: number | null | undefined, digits = 2) =>
	v === null || v === undefined || !Number.isFinite(v) ? '-' : v.toFixed(digits);
const fmtSci = (v: number | null | undefined) =>
	v === null || v === undefined || !Number.isFinite(v) ? '-' : v.toExponential(2);

function formatModeTable(title: string, entries: SensitivityEntry[], isVocoder = false): string {
	const sorted = sortEntries(entries);
	const lines: string[] = [
		`## ${title}`,
		'',
		'Sorted ascending by `dtwMelDb / MB saved` (lower = less drift per MB saved, better candidate for quantization; tie-broken by `flowMedianRelL2 + arLmMedianRelL2`).',
		''
	];
	if (isVocoder) {
		lines.push(
			'| Rank | Target | Vocoder Fmt | Vocoder (MB) | MB Saved | Voc-Only Mel (dB) | Voc-Only relL2 | Full DTW Mel (dB) | DTW / MB | Full Mel (dB) | Spec Dist | ms/patch |'
		);
		lines.push('| ---: | --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |');
		sorted.forEach((e, idx) => {
			lines.push(
				`| ${idx + 1} | ${e.target} | ${e.quant} | ${e.vocoderMb.toFixed(1)} | ${e.mbSaved.toFixed(2)} | ${fmt(e.vocoderMelDb, 3)} | ${fmtSci(e.vocoderRelL2)} | ${fmt(e.dtwMelDb)} | ${fmt(e.dtwPerMbSaved, 3)} | ${fmt(e.melDb)} | ${fmt(e.specDist, 3)} | ${fmt(e.msPerPatch, 1)} |`
			);
		});
	} else {
		lines.push(
			'| Rank | Policy | Target | Quant | Acoustic (MB) | MB Saved | DTW Mel (dB) | DTW / MB | Mel (dB) | \\|dPatches\\| | Flow Med | AR LM Med | AR Res Med | Stop Exact | ms/patch |'
		);
		lines.push(
			'| ---: | --- | --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |'
		);
		sorted.forEach((e, idx) => {
			const stopStr = e.stopExactRate === null ? '-' : `${(e.stopExactRate * 100).toFixed(1)}%`;
			lines.push(
				`| ${idx + 1} | ${e.policyName} | ${e.target} | ${e.quant} | ${e.acousticMb.toFixed(1)} | ${e.mbSaved.toFixed(2)} | ${fmt(e.dtwMelDb)} | ${fmt(e.dtwPerMbSaved, 3)} | ${fmt(e.melDb)} | ${fmt(e.meanAbsPatchDelta, 1)} | ${fmtSci(e.flowMedianRelL2)} | ${fmtSci(e.arLmMedianRelL2)} | ${fmtSci(e.arResMedianRelL2)} | ${stopStr} | ${fmt(e.msPerPatch, 1)} |`
			);
		});
	}
	lines.push('');
	return lines.join('\n');
}

function formatSensitivityMarkdown(
	cases: readonly EvalCase[],
	bf16Base: PolicyEvalResult,
	q8Base: PolicyEvalResult | null,
	byMode: Map<SweepMode, SensitivityEntry[]>
): string {
	const lines: string[] = [
		'# Mixed-Precision Sensitivity Sweep',
		'',
		`Cases: ${cases.map((c) => c.name).join(', ')}`,
		'',
		'## Baselines',
		'',
		'| Policy | Acoustic (MB) | Vocoder (MB) | Flow Med | AR LM Med | AR Res Med | DTW Mel vs bf16 (dB) | Mel vs bf16 (dB) | ms/patch |',
		'| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |'
	];

	const baselines = [bf16Base, ...(q8Base ? [q8Base] : [])];
	for (const b of baselines) {
		lines.push(
			`| ${b.policyName} | ${(b.memory.acousticWeightBytes / MB).toFixed(1)} | ${(b.memory.vocoderWeightBytes / MB).toFixed(1)} | ${fmtSci(b.teacherForcedSummary?.flowMedianRelL2)} | ${fmtSci(b.teacherForcedSummary?.arLmMedianRelL2)} | ${fmtSci(b.teacherForcedSummary?.arResMedianRelL2)} | ${fmt(b.freeRunSummary?.meanDtwMelDb)} | ${fmt(b.freeRunSummary?.meanMelDb)} | ${fmt(b.freeRunSummary?.meanMsPerPatch, 1)} |`
		);
	}
	lines.push('');

	const order: { mode: SweepMode; title: string }[] = [
		{ mode: 'components', title: 'Component Sensitivity (vs uniform q8 baseline)' },
		{ mode: 'projections', title: 'Projection Family Sensitivity (vs uniform q8 baseline)' },
		{ mode: 'layers', title: 'Layer Band / Per-Layer Sensitivity (vs uniform q8 baseline)' },
		{ mode: 'vocoder', title: 'Vocoder Quantization Sensitivity (vs f32 vocoder)' }
	];
	for (const { mode, title } of order) {
		const entries = byMode.get(mode);
		if (entries && entries.length > 0) {
			lines.push(formatModeTable(title, entries, mode === 'vocoder'));
		}
	}

	const acousticEntries = (['components', 'projections', 'layers'] as SweepMode[]).flatMap(
		(m) => byMode.get(m) ?? []
	);
	if (acousticEntries.length > 0 && byMode.size > 1) {
		lines.push(formatModeTable('Overall Acoustic Sensitivity Ranking', acousticEntries, false));
	}

	return lines.join('\n');
}

function parseCliArgs(argv: string[]) {
	let mode: CliMode = 'all';
	let caseName: string | undefined;
	let perLayer = false;
	let outDir = path.join(ROOT, 'webgpu', 'generations', 'sensitivity');

	for (let i = 0; i < argv.length; i++) {
		const a = argv[i];
		if (a === '--per-layer') perLayer = true;
		else if (a === '--mode' && argv[i + 1]) mode = argv[++i] as CliMode;
		else if (a.startsWith('--mode=')) mode = a.slice('--mode='.length) as CliMode;
		else if (a === '--case' && argv[i + 1]) caseName = argv[++i];
		else if (a.startsWith('--case=')) caseName = a.slice('--case='.length);
		else if (a === '--out' && argv[i + 1]) outDir = path.resolve(argv[++i]);
		else if (a.startsWith('--out=')) outDir = path.resolve(a.slice('--out='.length));
		else if (a === '--help' || a === '-h') {
			console.log(
				'Usage: tsx scripts/sensitivity.ts [--mode components|projections|layers|vocoder|all] [--case female_normal] [--per-layer] [--out <dir>]'
			);
			process.exit(0);
		} else {
			throw new Error(`Unknown CLI argument: ${a}`);
		}
	}
	if (!['components', 'projections', 'layers', 'vocoder', 'all'].includes(mode)) {
		throw new Error(`Invalid --mode "${mode}". Expected components | projections | layers | vocoder | all.`);
	}
	return { mode, caseName, perLayer, outDir };
}

async function main() {
	const { mode, caseName, perLayer, outDir } = parseCliArgs(process.argv.slice(2));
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

	const modes: SweepMode[] =
		mode === 'all' ? ['components', 'projections', 'layers', 'vocoder'] : [mode];
	const needQ8Baseline = modes.some((m) => m !== 'vocoder');

	// 1. Run WebGPU bf16 reference (+ f32 vocoder) once for free-run audio comparisons.
	log('Running WebGPU bf16 baseline reference...');
	const bf16Policy: QuantPolicy = { ...uniformPolicy('bf16', undefined, 'f32'), name: 'bf16' };
	const bf16Base = await evaluatePolicy(gpuApi, sources, bf16Policy, {
		cases,
		includeAudio: true,
		onProgress: (msg) => log(msg)
	});
	const webgpuRef: Map<string, ReferenceTake> = bf16Base.audioTakes!;

	// 2. Run uniform q8 baseline if any acoustic sweep mode is enabled.
	let q8Base: PolicyEvalResult | null = null;
	if (needQ8Baseline) {
		log('Running uniform q8 baseline...');
		const q8Policy: QuantPolicy = { ...uniformPolicy('q8'), name: 'q8' };
		q8Base = await evaluatePolicy(gpuApi, sources, q8Policy, {
			cases,
			webgpuRef,
			onProgress: (msg) => log(msg)
		});
	}

	// 3. Build sweep list.
	const specs: SweepSpec[] = [];
	if (modes.includes('components')) specs.push(...buildComponentSpecs());
	if (modes.includes('projections')) specs.push(...buildProjectionSpecs());
	if (modes.includes('layers')) specs.push(...buildLayerSpecs(sources, perLayer));
	if (modes.includes('vocoder')) specs.push(...buildVocoderSpecs());

	const byMode = new Map<SweepMode, SensitivityEntry[]>();
	const rawResults: { spec: Omit<SweepSpec, 'policy'>; result: PolicyEvalResult }[] = [];

	for (let idx = 0; idx < specs.length; idx++) {
		const spec = specs[idx];
		log(`[${idx + 1}/${specs.length}] Evaluating ${spec.policy.name}...`);
		// Reuse bf16Base for vocoder_f32 since bf16Policy already used vocoder='f32'.
		const res =
			spec.mode === 'vocoder' && spec.quant === 'f32'
				? { ...bf16Base, policyName: spec.policy.name, audioTakes: undefined }
				: await evaluatePolicy(gpuApi, sources, spec.policy, {
						cases,
						webgpuRef,
						vocoderOnly: spec.vocoderOnlyTF ?? false,
						onProgress: (msg) => log(msg)
					});

		const baseBytes =
			spec.mode === 'vocoder'
				? bf16Base.memory.vocoderWeightBytes
				: q8Base!.memory.acousticWeightBytes;
		const entry = toEntry(spec, res, baseBytes, spec.mode === 'vocoder');
		const list = byMode.get(spec.mode) ?? [];
		list.push(entry);
		byMode.set(spec.mode, list);
		rawResults.push({
			spec: { mode: spec.mode, target: spec.target, quant: spec.quant, vocoderOnlyTF: spec.vocoderOnlyTF },
			result: { ...res, audioTakes: undefined }
		});
	}

	const md = formatSensitivityMarkdown(cases, bf16Base, q8Base, byMode);
	console.log(md);

	const jsonPayload = {
		generatedAt: new Date().toISOString(),
		mode,
		perLayer,
		cases: cases.map((c) => c.name),
		baselines: {
			bf16: { ...bf16Base, audioTakes: undefined },
			q8: q8Base ? { ...q8Base, audioTakes: undefined } : null
		},
		rankedByMode: Object.fromEntries(
			[...byMode.entries()].map(([m, entries]) => [m, sortEntries(entries)])
		),
		runs: rawResults
	};

	writeFileSync(path.join(outDir, 'sensitivity.json'), JSON.stringify(jsonPayload, null, 2));
	writeFileSync(path.join(outDir, 'sensitivity.md'), md);
	log(`Wrote sensitivity.json and sensitivity.md to ${outDir}`);
}

main().catch((err) => {
	console.error(err);
	process.exit(1);
});
