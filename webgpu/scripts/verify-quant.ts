/**
 * Verify that a pre-quantized checkpoint (and optional pre-quantized vocoder) produces
 * bit-identical audio and matching GPU memoryStats() compared to on-the-fly quantization.
 *
 * Usage:
 *   tsx scripts/verify-quant.ts --format q4_k_m|q4_k_s|q8 --model <prequant model.safetensors> [--vocoder <prequant vocoder.safetensors>]
 */
import path from 'node:path';
import { CaramelEngine, type EngineSources } from '../src/lib/caramel/engine';
import type { WeightFormat } from '../src/lib/caramel/quant';
import { WEIGHTS, engineSources, fileSource, webgpu } from '../src/lib/caramel/tests/harness';

type VerifyFormat = Exclude<WeightFormat, 'bf16'>;
const VERIFY_FORMATS: readonly VerifyFormat[] = ['q4_k_m', 'q4_k_s', 'q8', 'q4'];

interface CliArgs {
	format: VerifyFormat;
	modelPath: string;
	vocoderPath?: string;
}

function usage(): string {
	return [
		'Usage:',
		'  tsx scripts/verify-quant.ts --format q4_k_m|q4_k_s|q8 --model <prequant model.safetensors> [--vocoder <prequant vocoder.safetensors>]'
	].join('\n');
}

function parseCliArgs(argv: string[]): CliArgs {
	let formatRaw: string | undefined;
	let modelPath: string | undefined;
	let vocoderPath: string | undefined;

	const takeValue = (flag: string, i: number): [string, number] => {
		const arg = argv[i];
		if (arg.startsWith(`${flag}=`)) return [arg.slice(flag.length + 1), i];
		const next = argv[i + 1];
		if (!next || next.startsWith('--')) throw new Error(`Missing value for ${flag}`);
		return [next, i + 1];
	};

	for (let i = 0; i < argv.length; i++) {
		const a = argv[i];
		if (a === '--help' || a === '-h') {
			console.log(usage());
			process.exit(0);
		} else if (a === '--format' || a.startsWith('--format=')) {
			[formatRaw, i] = takeValue('--format', i);
		} else if (a === '--model' || a.startsWith('--model=')) {
			[modelPath, i] = takeValue('--model', i);
		} else if (a === '--vocoder' || a.startsWith('--vocoder=')) {
			[vocoderPath, i] = takeValue('--vocoder', i);
		} else {
			throw new Error(`Unknown CLI argument: ${a}\n\n${usage()}`);
		}
	}

	if (!formatRaw) throw new Error(`Missing --format\n\n${usage()}`);
	const norm = formatRaw.trim().toLowerCase() as VerifyFormat;
	if (!VERIFY_FORMATS.includes(norm)) {
		throw new Error(`Invalid --format "${formatRaw}". Expected one of: ${VERIFY_FORMATS.join(', ')}`);
	}
	if (!modelPath) throw new Error(`Missing --model\n\n${usage()}`);

	return { format: norm, modelPath, vocoderPath };
}

const TEST_REQ = {
	text: "Hey, um... I'm Caramel. This is actually my voice.",
	seed: 697,
	steps: 16
};

async function runTake(gpuApi: GPU, sources: EngineSources, format: WeightFormat) {
	const t0 = performance.now();
	const engine = await CaramelEngine.load(gpuApi, sources, { format });
	const loadS = (performance.now() - t0) / 1000;
	try {
		const { audio, stats } = await engine.speak(TEST_REQ);
		const mem = engine.memoryStats();
		return { audio, stats, mem, loadS };
	} finally {
		engine.destroy();
	}
}

async function main() {
	const { format, modelPath, vocoderPath } = parseCliArgs(process.argv.slice(2));
	const gpuApi = await webgpu();
	const base = await engineSources();

	const refSources: EngineSources = {
		...base,
		model: await fileSource(path.join(WEIGHTS, 'model.safetensors')),
		vocoder: await fileSource(path.join(WEIGHTS, 'vocoder.safetensors'))
	};
	const preSources: EngineSources = {
		...base,
		model: await fileSource(modelPath),
		vocoder: vocoderPath ? await fileSource(vocoderPath) : refSources.vocoder
	};

	const a = await runTake(gpuApi, refSources, format);
	const b = await runTake(gpuApi, preSources, format);

	let maxDiff = 0;
	const n = Math.max(a.audio.length, b.audio.length);
	for (let i = 0; i < n; i++) {
		const d = Math.abs((a.audio[i] ?? 9) - (b.audio[i] ?? 9));
		if (Number.isNaN(d)) {
			maxDiff = NaN;
			break;
		}
		if (d > maxDiff) maxDiff = d;
	}

	console.log(
		`on-the-fly ${format}: ${a.stats.patches} patches, ${a.audio.length} samples, load ${a.loadS.toFixed(2)}s, mem=${JSON.stringify(a.mem)}`
	);
	console.log(
		`pre-quant  ${format}: ${b.stats.patches} patches, ${b.audio.length} samples, load ${b.loadS.toFixed(2)}s, mem=${JSON.stringify(b.mem)}`
	);
	console.log(`max |diff| = ${Number.isNaN(maxDiff) ? 'NaN' : maxDiff.toExponential(3)}`);

	const failures: string[] = [];
	if (a.audio.length !== b.audio.length) {
		failures.push(`sample length mismatch: ${a.audio.length} vs ${b.audio.length}`);
	}
	if (a.stats.patches !== b.stats.patches) {
		failures.push(`patch count mismatch: ${a.stats.patches} vs ${b.stats.patches}`);
	}
	if (a.stats.stopped !== b.stats.stopped) {
		failures.push(`stopped mismatch: ${a.stats.stopped} vs ${b.stats.stopped}`);
	}
	if (!Number.isFinite(maxDiff) || maxDiff >= 1e-6) {
		failures.push(`max |diff| ${maxDiff} >= 1e-6`);
	}
	if (a.mem.acousticWeightBytes !== b.mem.acousticWeightBytes) {
		failures.push(`acousticWeightBytes mismatch: ${a.mem.acousticWeightBytes} vs ${b.mem.acousticWeightBytes}`);
	}
	if (a.mem.vocoderWeightBytes !== b.mem.vocoderWeightBytes) {
		failures.push(`vocoderWeightBytes mismatch: ${a.mem.vocoderWeightBytes} vs ${b.mem.vocoderWeightBytes}`);
	}
	if (a.mem.liveBytes !== b.mem.liveBytes) {
		failures.push(`liveBytes mismatch: ${a.mem.liveBytes} vs ${b.mem.liveBytes}`);
	}

	if (failures.length > 0) {
		console.error(`FAIL (${format}):\n  - ${failures.join('\n  - ')}`);
		process.exit(1);
	}
	console.log(`PASS (${format})`);
}

main().catch((err) => {
	console.error(err instanceof Error ? err.message : err);
	process.exit(1);
});
