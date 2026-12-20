/**
 * Expanded WebGPU evaluation harness: measures memory, load/inference speed, per-component
 * teacher-forced drift vs MLX f32 fixtures, and free-running audio quality vs WebGPU bf16
 * (plus MLX f32/bf16 on fixture cases).
 *
 * Usage:
 *   tsx scripts/eval.ts [--fast] [--formats bf16,q8,q4,q4_k_m,q4_k_s] [--out webgpu/generations/eval] [--no-wav]
 *                       [--perf '{"q8Direct":true}']
 *   --perf applies PerfOpts to every format in --formats, bf16 included (then the bf16 run, which is
 *   also the free-run reference for the other formats, uses them too). A cached or implicit bf16
 *   reference keeps the defaults. Unknown keys are rejected.
 */
import { existsSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { CaramelEngine, SAMPLE_RATE, type EngineSources, type PerfOpts, type SpeakStats } from '../src/lib/caramel/engine';
import { defaultPerfOpts, type Gpu } from '../src/lib/caramel/gpu';
import { policyForFormat, uniformPolicy, type LinearFmt, type QuantPolicy } from '../src/lib/caramel/quant';
import { promptIds, type Style, type Voice } from '../src/lib/caramel/text';
import {
	audioSanity,
	dtwMelDistance,
	melDistance,
	rmsDbDiff,
	spectralDistance
} from '../src/lib/caramel/tests/audio-metrics';
import { Fixture, ROOT, compare, engineSources, webgpu } from '../src/lib/caramel/tests/harness';
import type { VocoderStream } from '../src/lib/caramel/vocoder';
import { decodeWav, encodeWav } from '../src/lib/caramel/wav';

export interface EvalCase {
	name: string;
	voice: Voice;
	style: Style;
	steps: number;
	seed: number;
	text: string;
	isFixture: boolean;
}

export const EVAL_CASES: readonly EvalCase[] = [
	// 3 MLX reference fixture cases
	{
		name: 'female_normal',
		voice: 'caramel-2-female',
		style: 'normal',
		steps: 16,
		seed: 697,
		text: "Hey, um... I'm Caramel. This is actually my voice.",
		isFixture: true
	},
	{
		name: 'male_happy_pause',
		voice: 'caramel-2-male',
		style: 'happy',
		steps: 16,
		seed: 42,
		text: 'Wait, hold on... <p:500> you actually got the apartment?',
		isFixture: true
	},
	{
		name: 'female_stream',
		voice: 'caramel-2-female',
		style: 'normal',
		steps: 7,
		seed: 697,
		text: "Okay. Let's try that again.",
		isFixture: true
	},
	// 5 expanded free-run cases
	{
		name: 'female_excited',
		voice: 'caramel-2-female',
		style: 'excited',
		steps: 16,
		seed: 101,
		text: 'Wait, you actually pulled that off? That is incredible!',
		isFixture: false
	},
	{
		name: 'male_serious_long',
		voice: 'caramel-2-male',
		style: 'serious',
		steps: 16,
		seed: 202,
		text: 'Before we make any final decision, <p:500> we need to look closely at every single number on the table.',
		isFixture: false
	},
	{
		name: 'female_thinking_pause',
		voice: 'caramel-2-female',
		style: 'thinking',
		steps: 16,
		seed: 303,
		text: 'Hmm... <p:200> I think if we restructure the pipeline, <p:500> it might run twice as fast.',
		isFixture: false
	},
	{
		name: 'male_shout',
		voice: 'caramel-2-male',
		style: 'shout',
		steps: 16,
		seed: 404,
		text: 'Hey! Watch out! The gate is closing right now!',
		isFixture: false
	},
	{
		name: 'male_stream',
		voice: 'caramel-2-male',
		style: 'normal',
		steps: 7,
		seed: 505,
		text: "Sounds good to me. Let's get started right away.",
		isFixture: false
	}
];

export const FIXTURE_CASES: readonly EvalCase[] = EVAL_CASES.filter((c) => c.isFixture);

export interface ReferenceTake {
	audio: Float32Array;
	patches: number;
	stopped: boolean;
	seconds: number;
}

export interface MemoryReport {
	loadTimeSec: number;
	acousticWeightBytes: number;
	vocoderWeightBytes: number;
	liveBytes: number;
	loadPeakBytes: number;
	inferPeakBytes: number;
}

export interface TeacherForcedCaseResult {
	caseName: string;
	nPatches: number;
	prefillBaseRelL2: number;
	prefillResRelL2: number;
	flowMedianRelL2: number;
	flowMaxRelL2: number;
	arLmMedianRelL2: number;
	arResMedianRelL2: number;
	stopExactRate: number;
	vocoderMelDb: number;
	vocoderRelL2: number;
}

export interface TeacherForcedSummary {
	prefillBaseRelL2: number;
	prefillResRelL2: number;
	flowMedianRelL2: number;
	flowMaxRelL2: number;
	arLmMedianRelL2: number;
	arResMedianRelL2: number;
	stopExactRate: number;
	vocoderMelDb: number;
	vocoderRelL2: number;
}

export interface AudioComparisonMetrics {
	melDb: number;
	dtwMelDb: number;
	specDist: number;
	rmsDbDiff: number;
	refPatches: number;
	patchDelta: number;
	durationRatio: number;
}

export type AudioSanityReport = ReturnType<typeof audioSanity>;

export interface FreeRunCaseResult {
	caseName: string;
	patches: number;
	stopped: boolean;
	seconds: number;
	msPerPatch: number;
	prefillMs: number;
	firstAudioMs: number;
	totalMs: number;
	sanity: AudioSanityReport;
	vsBf16?: AudioComparisonMetrics;
	vsMlxF32?: AudioComparisonMetrics;
	vsMlxBf16?: AudioComparisonMetrics;
}

export interface FreeRunSummary {
	cases: number;
	meanMelDb: number | null;
	meanDtwMelDb: number | null;
	maxDtwMelDb: number | null;
	meanSpecDist: number | null;
	meanRmsDbDiff: number | null;
	meanAbsPatchDelta: number | null;
	meanDurationRatio: number | null;
	meanMsPerPatch: number;
	stoppedRate: number;
	sanityOkCount: number;
	meanMlxF32MelDb: number | null;
	meanMlxF32DtwMelDb: number | null;
	meanMlxBf16MelDb: number | null;
	meanMlxBf16DtwMelDb: number | null;
}

export interface PolicyEvalResult {
	policyName: string;
	memory: MemoryReport;
	teacherForced: TeacherForcedCaseResult[];
	teacherForcedSummary?: TeacherForcedSummary;
	freeRun: FreeRunCaseResult[];
	freeRunSummary?: FreeRunSummary;
	audioTakes?: Map<string, ReferenceTake>;
}

export interface EvaluatePolicyOpts {
	cases?: readonly EvalCase[];
	webgpuRef?: Map<string, ReferenceTake>;
	teacherForced?: boolean;
	freeRun?: boolean;
	vocoderOnly?: boolean;
	outWavDir?: string;
	includeAudio?: boolean;
	onProgress?: (msg: string) => void;
	/** PerfOpts overrides for the engine (e.g. to evaluate a kernel option off its default device). */
	perf?: PerfOpts;
}

const log = (...a: unknown[]) => process.stderr.write(a.join(' ') + '\n');
const MB = 1024 * 1024;
const fixtureCache = new Map<string, Promise<Fixture>>();

async function getFixture(dtype: 'f32' | 'bf16', name: string): Promise<Fixture> {
	const key = `${dtype}:${name}`;
	let p = fixtureCache.get(key);
	if (!p) {
		p = Fixture.open(dtype, name);
		fixtureCache.set(key, p);
	}
	return p;
}

async function tryGetFixture(dtype: 'f32' | 'bf16', name: string): Promise<Fixture | null> {
	try {
		return await getFixture(dtype, name);
	} catch {
		return null;
	}
}

function median(xs: number[]): number {
	if (xs.length === 0) return 0;
	const s = [...xs].sort((a, b) => a - b);
	const mid = s.length >> 1;
	return s.length % 2 === 1 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
}

function mean(xs: number[]): number {
	return xs.length === 0 ? 0 : xs.reduce((a, b) => a + b, 0) / xs.length;
}

function meanNullable(xs: (number | undefined)[]): number | null {
	const vals = xs.filter((x): x is number => x !== undefined && Number.isFinite(x));
	return vals.length === 0 ? null : mean(vals);
}

/** Sanitize a policy name for safe use in WAV filenames. */
export function sanitizeName(name: string): string {
	return name.replace(/[^a-zA-Z0-9._-]+/g, '_');
}

/** Parse a CLI format token like `bf16`, `q8`, `q4`, `q4_k_m`, `q4_k_s`, `q4_g64`, `q8_g32` into a QuantPolicy. */
export function parsePolicyName(spec: string): QuantPolicy {
	const norm = spec.trim().toLowerCase();
	if (norm === 'q4_k_m' || norm === 'q4_k_s') {
		return policyForFormat(norm);
	}
	const m = norm.match(/^(bf16|q8|q4)(?:[_-]?g(\d+))?$/);
	if (!m) {
		throw new Error(`Unknown format "${spec}". Expected bf16, q8, q4, q4_k_m, q4_k_s, or <fmt>_g<size>.`);
	}
	const fmt = m[1] as LinearFmt;
	const G = m[2] ? Number(m[2]) : undefined;
	const policy = uniformPolicy(fmt, G);
	return { ...policy, name: spec.trim() };
}

/** Compute full audio comparison metrics against a reference take. */
export function compareAudio(
	audio: Float32Array,
	refAudio: Float32Array,
	patches: number,
	refPatches: number
): AudioComparisonMetrics {
	return {
		melDb: melDistance(audio, refAudio),
		dtwMelDb: dtwMelDistance(audio, refAudio),
		specDist: spectralDistance(audio, refAudio),
		rmsDbDiff: rmsDbDiff(audio, refAudio),
		refPatches,
		patchDelta: patches - refPatches,
		durationRatio: refAudio.length > 0 ? audio.length / refAudio.length : 1
	};
}

/**
 * Evaluate per-component teacher-forced drift on one MLX f32 fixture case:
 * prefill (base_lm + residual_lm), flow, stop flag, AR (base_lm + residual_lm), and vocoder.
 */
export async function evaluateTeacherForcedCase(
	engine: CaramelEngine,
	caseName: string,
	vs?: VocoderStream,
	vocoderOnly = false
): Promise<TeacherForcedCaseResult> {
	const fx = await getFixture('f32', caseName);
	const m = fx.meta;
	const pred = await fx.f32('trace.pred');
	const wav = await fx.f32('wav');

	const stream = vs ?? engine.vocoder.stream(8);
	stream.reset();
	const vocGot = await stream.decode(pred);
	const vocoderRelL2 = compare(vocGot, wav).relL2;
	const vocoderMelDb = melDistance(vocGot, wav);

	if (vocoderOnly) {
		return {
			caseName,
			nPatches: m.n_patches,
			prefillBaseRelL2: 0,
			prefillResRelL2: 0,
			flowMedianRelL2: 0,
			flowMaxRelL2: 0,
			arLmMedianRelL2: 0,
			arResMedianRelL2: 0,
			stopExactRate: 1,
			vocoderMelDb,
			vocoderRelL2
		};
	}

	const g = engine.gpu;
	const ids = promptIds(engine.helpers, m.text, m.style);
	const lim = engine.model.limits(ids.length, m.voice);
	const gen = engine.generator(lim.cacheLen, m.steps);
	await gen.buildTables();
	gen.setNoise(await fx.f32('noise'));

	const pre = await gen.prefill(ids, m.voice);
	const H = engine.model.cfg.backbone.hidden_size;
	const P = engine.model.cfg.patch_size * engine.model.cfg.feat_dim;
	const L = ids.length;
	let prefillBaseRelL2 = 0;
	let prefillResRelL2 = 0;
	try {
		const encRaw = await g.readF32(pre.encOut, L * 2 * H);
		const enc = new Float32Array(L * H);
		for (let r = 0; r < L; r++) enc.set(encRaw.subarray(r * 2 * H, r * 2 * H + H), r * H);
		prefillBaseRelL2 = compare(enc, await fx.f32('prefill.enc_out')).relL2;
		prefillResRelL2 = compare(await g.readF32(pre.resOut, L * H), await fx.f32('prefill.res_out')).relL2;
	} finally {
		g.release(pre.encOut);
		g.release(pre.resOut);
	}

	const lmH = await fx.f32('trace.lm_h');
	const resH = await fx.f32('trace.res_h');
	const stop = await fx.i32('trace.stop');

	const flowRel: number[] = [];
	const arLmRel: number[] = [];
	const arResRel: number[] = [];
	let stopMatches = 0;
	const zeroPrefix = new Float32Array(P);

	for (let i = 0; i < m.n_patches; i++) {
		g.write(gen.lmH, 0, lmH.subarray(i * H, (i + 1) * H));
		g.write(gen.resH, 0, resH.subarray(i * H, (i + 1) * H));
		g.write(gen.prefixCond, 0, i === 0 ? zeroPrefix : pred.subarray((i - 1) * P, i * P));
		engine.ops.setPos(m.prefix_len + i, i);
		await gen.flowProgram.run(g);

		flowRel.push(compare(await g.readF32(gen.x, P), pred.subarray(i * P, (i + 1) * P)).relL2);
		const flag = new Uint32Array(await g.read(gen.stopFlags, 4, i * 4))[0];
		if (flag === stop[i]) stopMatches++;

		// Pin gen.x to reference patch before arProgram to isolate feat_encoder + enc_to_lm + base_lm (lmH)
		// and fsq + residual_lm (resH).
		g.write(gen.x, 0, pred.subarray(i * P, (i + 1) * P));
		await gen.arProgram.run(g);

		arLmRel.push(compare(await g.readF32(gen.lmH, H), lmH.subarray((i + 1) * H, (i + 2) * H)).relL2);
		arResRel.push(compare(await g.readF32(gen.resH, H), resH.subarray((i + 1) * H, (i + 2) * H)).relL2);
	}

	return {
		caseName,
		nPatches: m.n_patches,
		prefillBaseRelL2,
		prefillResRelL2,
		flowMedianRelL2: median(flowRel),
		flowMaxRelL2: flowRel.length ? Math.max(...flowRel) : 0,
		arLmMedianRelL2: median(arLmRel),
		arResMedianRelL2: median(arResRel),
		stopExactRate: m.n_patches > 0 ? stopMatches / m.n_patches : 1,
		vocoderMelDb,
		vocoderRelL2
	};
}

export function summarizeTeacherForced(rows: TeacherForcedCaseResult[]): TeacherForcedSummary | undefined {
	if (rows.length === 0) return undefined;
	return {
		prefillBaseRelL2: mean(rows.map((r) => r.prefillBaseRelL2)),
		prefillResRelL2: mean(rows.map((r) => r.prefillResRelL2)),
		flowMedianRelL2: mean(rows.map((r) => r.flowMedianRelL2)),
		flowMaxRelL2: Math.max(...rows.map((r) => r.flowMaxRelL2)),
		arLmMedianRelL2: mean(rows.map((r) => r.arLmMedianRelL2)),
		arResMedianRelL2: mean(rows.map((r) => r.arResMedianRelL2)),
		stopExactRate: mean(rows.map((r) => r.stopExactRate)),
		vocoderMelDb: mean(rows.map((r) => r.vocoderMelDb)),
		vocoderRelL2: mean(rows.map((r) => r.vocoderRelL2))
	};
}

export function summarizeFreeRun(rows: FreeRunCaseResult[]): FreeRunSummary | undefined {
	if (rows.length === 0) return undefined;
	const dtws = rows.map((r) => r.vsBf16?.dtwMelDb).filter((x): x is number => x !== undefined);
	return {
		cases: rows.length,
		meanMelDb: meanNullable(rows.map((r) => r.vsBf16?.melDb)),
		meanDtwMelDb: meanNullable(rows.map((r) => r.vsBf16?.dtwMelDb)),
		maxDtwMelDb: dtws.length ? Math.max(...dtws) : null,
		meanSpecDist: meanNullable(rows.map((r) => r.vsBf16?.specDist)),
		meanRmsDbDiff: meanNullable(rows.map((r) => r.vsBf16?.rmsDbDiff)),
		meanAbsPatchDelta: meanNullable(rows.map((r) => (r.vsBf16 ? Math.abs(r.vsBf16.patchDelta) : undefined))),
		meanDurationRatio: meanNullable(rows.map((r) => r.vsBf16?.durationRatio)),
		meanMsPerPatch: mean(rows.map((r) => r.msPerPatch)),
		stoppedRate: rows.filter((r) => r.stopped).length / rows.length,
		sanityOkCount: rows.filter((r) => r.sanity.ok).length,
		meanMlxF32MelDb: meanNullable(rows.map((r) => r.vsMlxF32?.melDb)),
		meanMlxF32DtwMelDb: meanNullable(rows.map((r) => r.vsMlxF32?.dtwMelDb)),
		meanMlxBf16MelDb: meanNullable(rows.map((r) => r.vsMlxBf16?.melDb)),
		meanMlxBf16DtwMelDb: meanNullable(rows.map((r) => r.vsMlxBf16?.dtwMelDb))
	};
}

/**
 * Load an engine with `policy`, evaluate teacher-forced fixture drift and free-running takes,
 * track load + inference memory, and cleanly destroy the engine.
 */
export async function evaluatePolicy(
	gpuApi: GPU,
	sources: EngineSources,
	policy: QuantPolicy,
	opts: EvaluatePolicyOpts = {}
): Promise<PolicyEvalResult> {
	const cases = opts.cases ?? EVAL_CASES;
	const runTF = opts.teacherForced ?? true;
	const runFR = opts.freeRun ?? true;
	const vocoderOnly = opts.vocoderOnly ?? false;

	const tLoad0 = performance.now();
	const engine = await CaramelEngine.load(gpuApi, sources, { ...opts.perf, policy });
	const loadTimeSec = (performance.now() - tLoad0) / 1000;

	const loadMem = engine.memoryStats();
	engine.gpu.resetPeak();

	const teacherForced: TeacherForcedCaseResult[] = [];
	const freeRun: FreeRunCaseResult[] = [];
	const audioTakes = opts.includeAudio ? new Map<string, ReferenceTake>() : undefined;

	try {
		if (runTF) {
			const fixtureCases = cases.filter((c) => c.isFixture);
			const vs = fixtureCases.length > 0 ? engine.vocoder.stream(8) : undefined;
			for (const c of fixtureCases) {
				opts.onProgress?.(`[${policy.name}] teacher-forced ${c.name}`);
				teacherForced.push(await evaluateTeacherForcedCase(engine, c.name, vs, vocoderOnly));
			}
		}

		if (runFR) {
			if (opts.outWavDir) mkdirSync(opts.outWavDir, { recursive: true });
			for (const c of cases) {
				opts.onProgress?.(`[${policy.name}] free-run ${c.name}`);
				const { audio, stats } = await engine.speak({
					text: c.text,
					voice: c.voice,
					style: c.style,
					seed: c.seed,
					steps: c.steps
				});
				if (opts.outWavDir) {
					const wavPath = path.join(opts.outWavDir, `${sanitizeName(policy.name)}_${c.name}.wav`);
					writeFileSync(wavPath, encodeWav(audio, SAMPLE_RATE));
				}
				if (audioTakes) {
					audioTakes.set(c.name, {
						audio,
						patches: stats.patches,
						stopped: stats.stopped,
						seconds: stats.seconds
					});
				}

				const refTake = opts.webgpuRef?.get(c.name);
				const vsBf16 = refTake
					? compareAudio(audio, refTake.audio, stats.patches, refTake.patches)
					: policy.name === 'bf16'
						? compareAudio(audio, audio, stats.patches, stats.patches)
						: undefined;

				let vsMlxF32: AudioComparisonMetrics | undefined;
				let vsMlxBf16: AudioComparisonMetrics | undefined;
				if (c.isFixture) {
					const fx32 = await tryGetFixture('f32', c.name);
					if (fx32) {
						vsMlxF32 = compareAudio(audio, await fx32.f32('wav'), stats.patches, fx32.meta.n_patches);
					}
					const fx16 = await tryGetFixture('bf16', c.name);
					if (fx16) {
						vsMlxBf16 = compareAudio(audio, await fx16.f32('wav'), stats.patches, fx16.meta.n_patches);
					}
				}

				freeRun.push({
					caseName: c.name,
					patches: stats.patches,
					stopped: stats.stopped,
					seconds: stats.seconds,
					msPerPatch: stats.msPerPatch,
					prefillMs: stats.prefillMs,
					firstAudioMs: stats.firstAudioMs,
					totalMs: stats.totalMs,
					sanity: audioSanity(audio),
					vsBf16,
					vsMlxF32,
					vsMlxBf16
				});
			}
		}

		const inferMem = engine.memoryStats();
		const memory: MemoryReport = {
			loadTimeSec,
			acousticWeightBytes: loadMem.acousticWeightBytes,
			vocoderWeightBytes: loadMem.vocoderWeightBytes,
			liveBytes: loadMem.liveBytes,
			loadPeakBytes: loadMem.peakBytes,
			inferPeakBytes: inferMem.peakBytes
		};

		return {
			policyName: policy.name,
			memory,
			teacherForced,
			teacherForcedSummary: summarizeTeacherForced(teacherForced),
			freeRun,
			freeRunSummary: summarizeFreeRun(freeRun),
			audioTakes
		};
	} finally {
		engine.destroy();
	}
}

const fmtMb = (bytes: number) => `${(bytes / MB).toFixed(1)}`;
const fmtSci = (v: number) => v.toExponential(2);
const fmtNum = (v: number | null | undefined, digits = 2, suffix = '') =>
	v === null || v === undefined || !Number.isFinite(v) ? '-' : `${v.toFixed(digits)}${suffix}`;

/** Render clean Markdown tables summarizing memory/speed, teacher-forced drift, and free-run takes. */
export function formatEvalMarkdown(results: PolicyEvalResult[]): string {
	const lines: string[] = [];

	lines.push('# WebGPU Evaluation Report', '');

	// 1. Memory & Speed
	lines.push('## Memory & Speed', '');
	lines.push(
		'| Format | Load (s) | Acoustic (MB) | Vocoder (MB) | Live (MB) | Load Peak (MB) | Infer Peak (MB) | Mean ms/patch |'
	);
	lines.push('| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |');
	for (const r of results) {
		const m = r.memory;
		lines.push(
			`| ${r.policyName} | ${m.loadTimeSec.toFixed(2)} | ${fmtMb(m.acousticWeightBytes)} | ${fmtMb(m.vocoderWeightBytes)} | ${fmtMb(m.liveBytes)} | ${fmtMb(m.loadPeakBytes)} | ${fmtMb(m.inferPeakBytes)} | ${fmtNum(r.freeRunSummary?.meanMsPerPatch, 1)} |`
		);
	}
	lines.push('');

	// 2. Teacher-Forced Component Drift
	const tfRows = results.filter((r) => r.teacherForcedSummary);
	if (tfRows.length > 0) {
		lines.push('## Teacher-Forced Component Drift (Mean across fixture cases vs MLX f32)', '');
		lines.push(
			'| Format | Prefill Base | Prefill Res | Flow Med | Flow Max | AR LM Med | AR Res Med | Stop Exact | Vocoder Mel | Vocoder relL2 |'
		);
		lines.push('| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |');
		for (const r of tfRows) {
			const s = r.teacherForcedSummary!;
			lines.push(
				`| ${r.policyName} | ${fmtSci(s.prefillBaseRelL2)} | ${fmtSci(s.prefillResRelL2)} | ${fmtSci(s.flowMedianRelL2)} | ${fmtSci(s.flowMaxRelL2)} | ${fmtSci(s.arLmMedianRelL2)} | ${fmtSci(s.arResMedianRelL2)} | ${(s.stopExactRate * 100).toFixed(1)}% | ${s.vocoderMelDb.toFixed(3)} dB | ${fmtSci(s.vocoderRelL2)} |`
			);
		}
		lines.push('');
	}

	// 3. Free-Run Summary (averaged across cases)
	const frRows = results.filter((r) => r.freeRunSummary);
	if (frRows.length > 0) {
		lines.push('## Free-Run Summary (Mean across evaluated cases vs WebGPU bf16)', '');
		lines.push(
			'| Format | Cases | Mel (dB) | DTW Mel (dB) | Max DTW (dB) | Spec Dist | RMS dB Diff | Mean \\|dPatches\\| | Dur Ratio | Stopped | Sanity OK | vs MLX f32 DTW | vs MLX bf16 DTW |'
		);
		lines.push('| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |');
		for (const r of frRows) {
			const s = r.freeRunSummary!;
			lines.push(
				`| ${r.policyName} | ${s.cases} | ${fmtNum(s.meanMelDb)} | ${fmtNum(s.meanDtwMelDb)} | ${fmtNum(s.maxDtwMelDb)} | ${fmtNum(s.meanSpecDist, 3)} | ${fmtNum(s.meanRmsDbDiff)} | ${fmtNum(s.meanAbsPatchDelta)} | ${fmtNum(s.meanDurationRatio, 3)} | ${(s.stoppedRate * 100).toFixed(0)}% | ${s.sanityOkCount}/${s.cases} | ${fmtNum(s.meanMlxF32DtwMelDb)} | ${fmtNum(s.meanMlxBf16DtwMelDb)} |`
			);
		}
		lines.push('');

		// 4. Per-Case Free-Run Detail
		lines.push('## Free-Run Per-Case Detail', '');
		lines.push(
			'| Case | Format | Patches (Ref) | dPatches | Stopped | Dur Ratio | Mel (dB) | DTW Mel (dB) | Spec Dist | RMS Diff | ms/patch | Peak | Sanity |'
		);
		lines.push('| --- | --- | ---: | ---: | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- |');
		for (const r of frRows) {
			for (const c of r.freeRun) {
				const refP = c.vsBf16 ? String(c.vsBf16.refPatches) : '-';
				const dP = c.vsBf16 ? (c.vsBf16.patchDelta >= 0 ? `+${c.vsBf16.patchDelta}` : `${c.vsBf16.patchDelta}`) : '-';
				lines.push(
					`| ${c.caseName} | ${r.policyName} | ${c.patches} (${refP}) | ${dP} | ${c.stopped ? 'yes' : 'no'} | ${fmtNum(c.vsBf16?.durationRatio, 3)} | ${fmtNum(c.vsBf16?.melDb)} | ${fmtNum(c.vsBf16?.dtwMelDb)} | ${fmtNum(c.vsBf16?.specDist, 3)} | ${fmtNum(c.vsBf16?.rmsDbDiff)} | ${c.msPerPatch.toFixed(1)} | ${c.sanity.peak.toFixed(3)} | ${c.sanity.ok ? 'ok' : `FAIL(nan=${c.sanity.nanCount},clip=${c.sanity.clipped})`} |`
				);
			}
		}
		lines.push('');
	}

	return lines.join('\n');
}

interface CachedRefMeta {
	cases: Record<string, { patches: number; stopped: boolean; seconds: number }>;
}

function loadCachedBf16Ref(outDir: string, cases: readonly EvalCase[]): Map<string, ReferenceTake> | null {
	const metaPath = path.join(outDir, 'bf16-ref.json');
	if (!existsSync(metaPath)) return null;
	try {
		const meta = JSON.parse(readFileSync(metaPath, 'utf8')) as CachedRefMeta;
		const map = new Map<string, ReferenceTake>();
		for (const c of cases) {
			const entry = meta.cases?.[c.name];
			const wavPath = path.join(outDir, `bf16_${c.name}.wav`);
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

function saveCachedBf16Ref(outDir: string, takes: Map<string, ReferenceTake>): void {
	mkdirSync(outDir, { recursive: true });
	const metaPath = path.join(outDir, 'bf16-ref.json');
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

/** PerfOpts from a JSON object, rejecting keys PerfOpts does not have. */
function parsePerf(json: string): PerfOpts {
	const v = JSON.parse(json) as Record<string, unknown>;
	if (!v || typeof v !== 'object' || Array.isArray(v)) throw new Error(`--perf: expected a JSON object, got ${json}`);
	// The keys of a fully resolved PerfOpts (defaultPerfOpts fills every one).
	const known = Object.keys(defaultPerfOpts({ info: {}, f16: false, subgroups: false, subgroupSize: 0, sdot: false } as unknown as Gpu));
	const unknown = Object.keys(v).filter((k) => !known.includes(k));
	if (unknown.length) throw new Error(`--perf: unknown option(s) ${unknown.join(', ')}; known: ${known.join(', ')}`);
	return v as PerfOpts;
}

function parseCliArgs(argv: string[]) {
	let fast = false;
	let formatSpecs = ['bf16', 'q8', 'q4'];
	let outDir = path.join(ROOT, 'webgpu', 'generations', 'eval');
	let noWav = false;
	let perf: PerfOpts | undefined;

	for (let i = 0; i < argv.length; i++) {
		const a = argv[i];
		if (a === '--fast') fast = true;
		else if (a === '--perf' && argv[i + 1]) perf = parsePerf(argv[++i]);
		else if (a.startsWith('--perf=')) perf = parsePerf(a.slice('--perf='.length));
		else if (a === '--no-wav') noWav = true;
		else if (a === '--formats' && argv[i + 1]) {
			formatSpecs = argv[++i]
				.split(',')
				.map((s) => s.trim())
				.filter(Boolean);
		} else if (a.startsWith('--formats=')) {
			formatSpecs = a
				.slice('--formats='.length)
				.split(',')
				.map((s) => s.trim())
				.filter(Boolean);
		} else if (a === '--out' && argv[i + 1]) {
			outDir = path.resolve(argv[++i]);
		} else if (a.startsWith('--out=')) {
			outDir = path.resolve(a.slice('--out='.length));
		} else if (a === '--help' || a === '-h') {
			console.log(
				'Usage: tsx scripts/eval.ts [--fast] [--formats bf16,q8,q4,q4_k_m,q4_k_s] [--out <dir>] [--no-wav] [--perf <PerfOpts JSON>]'
			);
			process.exit(0);
		} else {
			throw new Error(`Unknown CLI argument: ${a}`);
		}
	}
	return { fast, formatSpecs, outDir, noWav, perf };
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
	const { fast, formatSpecs, outDir, noWav, perf } = parseCliArgs(process.argv.slice(2));
	const cases = fast ? FIXTURE_CASES : EVAL_CASES;
	const policies = formatSpecs.map(parsePolicyName);

	mkdirSync(outDir, { recursive: true });
	const gpuApi = await webgpu();
	const sources = await engineSources();

	const hasBf16Requested = policies.some((p) => p.name === 'bf16');
	let webgpuRef: Map<string, ReferenceTake> | undefined;
	const resultsByName = new Map<string, PolicyEvalResult>();

	// Ensure WebGPU bf16 reference is available first (either run it now or load cached WAVs).
	if (hasBf16Requested) {
		const bf16Policy = policies.find((p) => p.name === 'bf16')!;
		const res = await evaluatePolicy(gpuApi, sources, bf16Policy, {
			cases,
			perf,
			outWavDir: noWav ? undefined : outDir,
			includeAudio: true,
			onProgress: (msg) => log(msg)
		});
		webgpuRef = res.audioTakes;
		if (!noWav && webgpuRef) saveCachedBf16Ref(outDir, webgpuRef);
		resultsByName.set(bf16Policy.name, res);
	} else {
		const cached = loadCachedBf16Ref(outDir, cases);
		if (cached) {
			log(`Loaded cached WebGPU bf16 reference from ${outDir} (${cached.size} cases)`);
			webgpuRef = cached;
		} else {
			log('No cached WebGPU bf16 reference found; running bf16 reference pass first...');
			const bf16Res = await evaluatePolicy(gpuApi, sources, uniformPolicy('bf16'), {
				cases,
				teacherForced: false,
				outWavDir: noWav ? undefined : outDir,
				includeAudio: true,
				onProgress: (msg) => log(msg)
			});
			webgpuRef = bf16Res.audioTakes;
			if (!noWav && webgpuRef) saveCachedBf16Ref(outDir, webgpuRef);
		}
	}

	for (const policy of policies) {
		if (resultsByName.has(policy.name)) continue;
		const res = await evaluatePolicy(gpuApi, sources, policy, {
			cases,
			webgpuRef,
			perf,
			outWavDir: noWav ? undefined : outDir,
			includeAudio: false,
			onProgress: (msg) => log(msg)
		});
		resultsByName.set(policy.name, res);
	}

	const orderedResults = policies.map((p) => resultsByName.get(p.name)!);
	const md = formatEvalMarkdown(orderedResults);
	console.log(md);

	const jsonPayload = {
		generatedAt: new Date().toISOString(),
		fast,
		cases: cases.map((c) => c.name),
		results: orderedResults.map(stripAudioTakes)
	};
	writeFileSync(path.join(outDir, 'report.json'), JSON.stringify(jsonPayload, null, 2));
	writeFileSync(path.join(outDir, 'report.md'), md);
	log(`Wrote report.json and report.md to ${outDir}`);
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
