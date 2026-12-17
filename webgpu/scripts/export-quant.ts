/**
 * Export a pre-quantized Caramel-2 checkpoint (and optionally a pre-quantized vocoder)
 * using the exact GPU `ops.quantize` kernels so pre-quantized checkpoints produce
 * bit-identical takes to on-the-fly quantization.
 *
 * Usage:
 *   tsx scripts/export-quant.ts --format q4_k_m|q4_k_s|q8|q4 \
 *     --in <bf16 model.safetensors> --out <out model.safetensors> \
 *     [--vocoder-in <vocoder.safetensors> --vocoder-out <out vocoder-q8.safetensors>]
 */
import { closeSync, mkdirSync, openSync, writeSync } from 'node:fs';
import path from 'node:path';
import { Gpu, Program } from '../src/lib/caramel/gpu';
import { isQuantizedLinear } from '../src/lib/caramel/model';
import { Ops } from '../src/lib/caramel/ops';
import {
	f32ToBf16,
	GROUP,
	policyForFormat,
	weightBytesFor,
	type QuantCheckpointMeta,
	type QuantFmt,
	type TensorQuantMeta,
	type WeightFormat
} from '../src/lib/caramel/quant';
import { openSafetensors, rawBytes, readF32 } from '../src/lib/caramel/safetensors';
import { fileSource, webgpu } from '../src/lib/caramel/tests/harness';

type ExportFormat = Exclude<WeightFormat, 'bf16'>;
const EXPORT_FORMATS: readonly ExportFormat[] = ['q4_k_m', 'q4_k_s', 'q8', 'q4'];
const MODEL_SOURCE = 'naklecha/caramel-2@c9d3330b16626cbbf49339387c67386326aed792';
const MIB = 1024 * 1024;

const DTYPE_BYTES: Record<string, number> = {
	I8: 1,
	U8: 1,
	I16: 2,
	U16: 2,
	F16: 2,
	BF16: 2,
	I32: 4,
	U32: 4,
	F32: 4,
	I64: 8,
	U64: 8,
	F64: 8
};

interface CliArgs {
	format: ExportFormat;
	inPath: string;
	outPath: string;
	vocoderIn?: string;
	vocoderOut?: string;
}

interface Entry {
	name: string;
	dtype: string;
	shape: number[];
	bytes: () => Promise<Uint8Array>;
}

function usage(): string {
	return [
		'Usage:',
		'  tsx scripts/export-quant.ts --format q4_k_m|q4_k_s|q8|q4 \\',
		'    --in <bf16 model.safetensors> --out <out model.safetensors> \\',
		'    [--vocoder-in <vocoder.safetensors> --vocoder-out <out vocoder-q8.safetensors>]'
	].join('\n');
}

function parseCliArgs(argv: string[]): CliArgs {
	let formatRaw: string | undefined;
	let inPath: string | undefined;
	let outPath: string | undefined;
	let vocoderIn: string | undefined;
	let vocoderOut: string | undefined;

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
		} else if (a === '--in' || a.startsWith('--in=')) {
			[inPath, i] = takeValue('--in', i);
		} else if (a === '--out' || a.startsWith('--out=')) {
			[outPath, i] = takeValue('--out', i);
		} else if (a === '--vocoder-in' || a.startsWith('--vocoder-in=')) {
			[vocoderIn, i] = takeValue('--vocoder-in', i);
		} else if (a === '--vocoder-out' || a.startsWith('--vocoder-out=')) {
			[vocoderOut, i] = takeValue('--vocoder-out', i);
		} else {
			throw new Error(`Unknown CLI argument: ${a}\n\n${usage()}`);
		}
	}

	if (!formatRaw) throw new Error(`Missing --format\n\n${usage()}`);
	const norm = formatRaw.trim().toLowerCase() as ExportFormat;
	if (!EXPORT_FORMATS.includes(norm)) {
		throw new Error(`Invalid --format "${formatRaw}". Expected one of: ${EXPORT_FORMATS.join(', ')}`);
	}
	if (!inPath) throw new Error(`Missing --in\n\n${usage()}`);
	if (!outPath) throw new Error(`Missing --out\n\n${usage()}`);
	if (Boolean(vocoderIn) !== Boolean(vocoderOut)) {
		throw new Error('Both --vocoder-in and --vocoder-out must be specified together');
	}

	return { format: norm, inPath, outPath, vocoderIn, vocoderOut };
}

function entryByteSize(e: Entry): number {
	const bpe = DTYPE_BYTES[e.dtype];
	if (bpe === undefined) throw new Error(`Unsupported dtype "${e.dtype}" for tensor ${e.name}`);
	return e.shape.reduce((a, b) => a * b, 1) * bpe;
}

function quantTensorSpec(
	fmt: QuantFmt,
	N: number,
	K: number,
	G: number
): { wDtype: string; wShape: number[]; sDtype: string; sShape: number[] } {
	switch (fmt) {
		case 'q8':
			return { wDtype: 'I8', wShape: [N, K], sDtype: 'F32', sShape: [N, K / G] };
		case 'q4':
			return { wDtype: 'U32', wShape: [N, K / 8], sDtype: 'F32', sShape: [N, K / G] };
		case 'q4a':
			return { wDtype: 'U32', wShape: [N, K / 8], sDtype: 'U32', sShape: [N, K / G] };
		case 'q3a':
			return { wDtype: 'U32', wShape: [N, (K / 32) * 3], sDtype: 'U32', sShape: [N, K / G] };
	}
}

async function quantizeBf16OnGpu(
	gpu: Gpu,
	ops: Ops,
	bf16Bytes: Uint8Array,
	N: number,
	K: number,
	fmt: QuantFmt,
	G: number
): Promise<{ w: Uint8Array; s: Uint8Array }> {
	const { wBytes, sBytes } = weightBytesFor(N, K, fmt, G);
	const bf = gpu.upload(bf16Bytes, 'quant-src');
	const w = gpu.buffer(wBytes, 'quant-w');
	const s = gpu.buffer(sBytes, 'quant-s');
	try {
		const prog = new Program();
		ops.quantize(prog, bf, w, s, N * K, fmt, G);
		await prog.run(gpu);
		return {
			w: new Uint8Array(await gpu.read(w, wBytes)),
			s: new Uint8Array(await gpu.read(s, sBytes))
		};
	} finally {
		gpu.release(bf);
		gpu.release(w);
		gpu.release(s);
	}
}

function makeQuantEntries(
	name: string,
	N: number,
	K: number,
	fmt: QuantFmt,
	G: number,
	produce: () => Promise<{ w: Uint8Array; s: Uint8Array }>
): [Entry, Entry] {
	const spec = quantTensorSpec(fmt, N, K, G);
	let cache: Promise<{ w: Uint8Array; s: Uint8Array }> | null = null;
	const quant = () => (cache ??= produce());
	return [
		{ name, dtype: spec.wDtype, shape: spec.wShape, bytes: async () => (await quant()).w },
		{
			name: `${name}_scale`,
			dtype: spec.sDtype,
			shape: spec.sShape,
			bytes: async () => {
				const { s } = await quant();
				cache = null;
				return s;
			}
		}
	];
}

async function writeSafetensors(
	dst: string,
	metadata: Record<string, string>,
	entries: Entry[]
): Promise<number> {
	const header: Record<string, unknown> = { __metadata__: metadata };
	let off = 0;
	for (const e of entries) {
		const sz = entryByteSize(e);
		header[e.name] = { dtype: e.dtype, shape: e.shape, data_offsets: [off, off + sz] };
		off += sz;
	}
	let json = JSON.stringify(header);
	json += ' '.repeat((8 - (json.length % 8)) % 8);

	mkdirSync(path.dirname(path.resolve(dst)), { recursive: true });
	const fd = openSync(dst, 'w');
	let written = 0;
	try {
		const len = Buffer.alloc(8);
		len.writeBigUInt64LE(BigInt(json.length));
		writeSync(fd, len);
		writeSync(fd, Buffer.from(json, 'utf8'));
		for (const e of entries) {
			const expected = entryByteSize(e);
			const b = await e.bytes();
			if (b.byteLength !== expected) {
				throw new Error(`${e.name}: byteLength ${b.byteLength} != expected ${expected}`);
			}
			writeSync(fd, b);
			written += b.byteLength;
		}
	} finally {
		closeSync(fd);
	}
	return written;
}

function isVocoderLinear(name: string): boolean {
	return name === 'in1.w' || /^b\d+\.up_w$/.test(name) || /^b\d+\.r\d+\.w3$/.test(name);
}

function permuteUpWeight(raw: Float32Array, cout: number, kk: number, cin: number): Float32Array {
	const perm = new Float32Array(raw.length);
	for (let co = 0; co < cout; co++) {
		for (let k = 0; k < kk; k++) {
			perm.set(raw.subarray((co * kk + k) * cin, (co * kk + k + 1) * cin), (k * cout + co) * cin);
		}
	}
	return perm;
}

async function exportModel(
	gpu: Gpu,
	ops: Ops,
	format: ExportFormat,
	inPath: string,
	outPath: string
): Promise<void> {
	const policy = policyForFormat(format);
	const st = await openSafetensors(await fileSource(inPath));
	const entries: Entry[] = [];
	const tensorsMeta: Record<string, TensorQuantMeta> = {};
	const counts = { q8: 0, q4: 0, q4a: 0, q3a: 0, bf16: 0 };

	for (const [name, t] of st.tensors) {
		if (isQuantizedLinear(name)) {
			if (t.dtype !== 'BF16') {
				throw new Error(`Expected BF16 input tensor for ${name}, got ${t.dtype}`);
			}
			const lq = policy.linear([name]);
			let fmt = lq.fmt;
			const [N, K] = t.shape;
			let G = 0;
			if (fmt !== 'bf16') {
				G = lq.G ?? GROUP[fmt];
				if (K % G !== 0) fmt = 'bf16';
			}
			if (fmt === 'bf16') {
				counts.bf16++;
				entries.push({ name, dtype: t.dtype, shape: t.shape, bytes: () => rawBytes(st, name) });
			} else {
				counts[fmt]++;
				tensorsMeta[name] = { fmt, G };
				const [wEntry, sEntry] = makeQuantEntries(name, N, K, fmt, G, async () =>
					quantizeBf16OnGpu(gpu, ops, await rawBytes(st, name), N, K, fmt, G)
				);
				entries.push(wEntry, sEntry);
			}
		} else {
			if (t.dtype === 'BF16') counts.bf16++;
			entries.push({ name, dtype: t.dtype, shape: t.shape, bytes: () => rawBytes(st, name) });
		}
	}

	const quantMeta: QuantCheckpointMeta = {
		version: 2,
		preset: format,
		tensors: tensorsMeta
	};
	const written = await writeSafetensors(
		outPath,
		{
			format: 'pt',
			source: MODEL_SOURCE,
			quantization: JSON.stringify(quantMeta)
		},
		entries
	);

	const parts = [
		`q8=${counts.q8}`,
		...(counts.q4 > 0 ? [`q4=${counts.q4}`] : []),
		`q4a=${counts.q4a}`,
		`q3a=${counts.q3a}`,
		`bf16=${counts.bf16}`
	];
	console.log(
		`wrote ${outPath} [${format}]: ${entries.length} tensors (${parts.join(', ')}), ${(written / MIB).toFixed(1)} MiB (${(written / 1e9).toFixed(3)} GB)`
	);
}

async function exportVocoder(
	gpu: Gpu,
	ops: Ops,
	format: ExportFormat,
	inPath: string,
	outPath: string
): Promise<void> {
	const policy = policyForFormat(format);
	const vfmt = policy.vocoder ?? 'f32';
	const st = await openSafetensors(await fileSource(inPath));
	const entries: Entry[] = [];
	const vocoderTensorsMeta: Record<string, TensorQuantMeta> = {};
	const counts = { quant: 0, bf16: 0, f32: 0 };

	for (const [name, t] of st.tensors) {
		if (isVocoderLinear(name) && vfmt !== 'f32') {
			const isUp = /^b\d+\.up_w$/.test(name);
			const N = isUp ? t.shape[1] * t.shape[0] : t.shape[0];
			const K = isUp ? t.shape[2] : t.shape.length === 3 ? t.shape[2] : t.shape[1];

			const loadBf16Bytes = async (): Promise<Uint8Array> => {
				const raw = await readF32(st, name);
				const data = isUp ? permuteUpWeight(raw, t.shape[0], t.shape[1], t.shape[2]) : raw;
				const bf16 = f32ToBf16(data);
				return new Uint8Array(bf16.buffer, bf16.byteOffset, bf16.byteLength);
			};

			if (vfmt === 'bf16' || K % GROUP[vfmt] !== 0) {
				counts.bf16++;
				entries.push({ name, dtype: 'BF16', shape: [N, K], bytes: loadBf16Bytes });
			} else {
				const G = GROUP[vfmt];
				counts.quant++;
				vocoderTensorsMeta[name] = { fmt: vfmt, G };
				const [wEntry, sEntry] = makeQuantEntries(name, N, K, vfmt, G, async () =>
					quantizeBf16OnGpu(gpu, ops, await loadBf16Bytes(), N, K, vfmt, G)
				);
				entries.push(wEntry, sEntry);
			}
		} else {
			counts.f32++;
			entries.push({ name, dtype: t.dtype, shape: t.shape, bytes: () => rawBytes(st, name) });
		}
	}

	const written = await writeSafetensors(
		outPath,
		{
			format: 'pt',
			source: MODEL_SOURCE,
			quantization: JSON.stringify({
				version: 2,
				preset: format,
				vocoder: vfmt,
				tensors: vocoderTensorsMeta
			})
		},
		entries
	);

	console.log(
		`wrote ${outPath} [vocoder=${vfmt}]: ${entries.length} tensors (${vfmt}=${counts.quant}, bf16=${counts.bf16}, f32=${counts.f32}), ${(written / MIB).toFixed(1)} MiB (${(written / 1e9).toFixed(3)} GB)`
	);
}

async function main() {
	const args = parseCliArgs(process.argv.slice(2));
	const gpu = await Gpu.create(await webgpu());
	const ops = new Ops(gpu);
	try {
		await exportModel(gpu, ops, args.format, args.inPath, args.outPath);
		if (args.vocoderIn && args.vocoderOut) {
			await exportVocoder(gpu, ops, args.format, args.vocoderIn, args.vocoderOut);
		}
	} finally {
		gpu.destroy();
	}
}

main().catch((err) => {
	console.error(err instanceof Error ? err.message : err);
	process.exit(1);
});
