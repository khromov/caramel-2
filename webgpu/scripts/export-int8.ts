/**
 * Build the int8 Caramel-2 checkpoint: the large linear layers quantised exactly as the WebGPU
 * runtime does on load (symmetric, groups of 64 along K, f32 scales), everything else copied.
 *
 *   tsx scripts/export-int8.ts <bf16 model.safetensors> <out model.safetensors>
 *
 * Quantised layer `X.weight` becomes `X.weight` (I8 [N, K]) + `X.weight_scale` (F32 [N, K / 64]).
 */
import { closeSync, openSync, writeSync } from 'node:fs';
import { webgpu, fileSource } from '../src/lib/caramel/tests/harness';
import { Gpu, Program } from '../src/lib/caramel/gpu';
import { Ops } from '../src/lib/caramel/ops';
import { openSafetensors, rawBytes } from '../src/lib/caramel/safetensors';
import { GROUP } from '../src/lib/caramel/quant';
import { isQuantizedLinear } from '../src/lib/caramel/model';

const [src, dst] = process.argv.slice(2);
if (!src || !dst) throw new Error('usage: export-int8.ts <in> <out>');
const st = await openSafetensors(await fileSource(src));
const gpu = await Gpu.create(await webgpu());
const ops = new Ops(gpu);
const G = GROUP.q8;

type Entry = { name: string; dtype: string; shape: number[]; bytes: () => Promise<Uint8Array> };
const entries: Entry[] = [];
for (const [name, t] of st.tensors) {
	if (isQuantizedLinear(name)) {
		const [N, K] = t.shape;
		let cache: Promise<{ w: Uint8Array; s: Uint8Array }> | null = null;
		const quant = () =>
			(cache ??= (async () => {
				const bf = gpu.upload(await rawBytes(st, name));
				const w = gpu.buffer(N * K);
				const s = gpu.buffer((N * K * 4) / G);
				const prog = new Program();
				ops.quantize(prog, bf, w, s, N * K, 'q8', G);
				await prog.run(gpu);
				const out = { w: new Uint8Array(await gpu.read(w, N * K)), s: new Uint8Array(await gpu.read(s, (N * K * 4) / G)) };
				bf.destroy(); w.destroy(); s.destroy();
				return out;
			})());
		entries.push({ name, dtype: 'I8', shape: [N, K], bytes: async () => (await quant()).w });
		entries.push({ name: `${name}_scale`, dtype: 'F32', shape: [N, K / G], bytes: async () => (await quant()).s });
	} else {
		entries.push({ name, dtype: t.dtype, shape: t.shape, bytes: () => rawBytes(st, name) });
	}
}
const size = (e: Entry) => e.shape.reduce((a, b) => a * b, 1) * ({ I8: 1, F32: 4, BF16: 2 } as Record<string, number>)[e.dtype];
const header: Record<string, unknown> = {
	__metadata__: {
		format: 'pt',
		quantization: JSON.stringify({ method: 'symmetric-int8', group_size: G, axis: 'in_features', qmax: 127, scale: 'max(|w|) / 127', rounding: 'floor(w / scale + 0.5)' }),
		source: 'naklecha/caramel-2@c9d3330b16626cbbf49339387c67386326aed792'
	}
};
let off = 0;
for (const e of entries) {
	header[e.name] = { dtype: e.dtype, shape: e.shape, data_offsets: [off, off + size(e)] };
	off += size(e);
}
let json = JSON.stringify(header);
json += ' '.repeat((8 - (json.length % 8)) % 8);
const fd = openSync(dst, 'w');
const len = Buffer.alloc(8);
len.writeBigUInt64LE(BigInt(json.length));
writeSync(fd, len);
writeSync(fd, Buffer.from(json, 'utf8'));
let written = 0;
for (const e of entries) {
	const b = await e.bytes();
	if (b.byteLength !== size(e)) throw new Error(`${e.name}: ${b.byteLength} != ${size(e)}`);
	writeSync(fd, b);
	written += b.byteLength;
}
closeSync(fd);
const q = entries.filter((e) => e.dtype === 'I8').length;
console.log(`wrote ${dst}: ${entries.length} tensors (${q} int8 layers), ${(written / 1e9).toFixed(3)} GB of data`);
gpu.destroy();
