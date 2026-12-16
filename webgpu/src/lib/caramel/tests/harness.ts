/** Node-only test helpers: local files as byte sources, fixtures, metrics, a WebGPU engine. */
import { readFile } from 'node:fs/promises';
import { existsSync, fstatSync, openSync, readSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { openSafetensors, readF32, readI32, type ByteSource, type SafeTensors } from '../safetensors';
import type { CaramelConfig } from '../model';

const here = path.dirname(fileURLToPath(import.meta.url));
export const ROOT = path.resolve(here, '../../../../..'); // repo root
export const WEIGHTS = path.join(ROOT, 'weights');
export const FIXTURES = path.join(ROOT, 'webgpu', 'fixtures');
export const WASM = path.join(here, '..', 'caramel_helpers.wasm');
export const haveWeights = existsSync(path.join(WEIGHTS, 'model.safetensors'));

export async function fileSource(p: string): Promise<ByteSource> {
	const fd = openSync(p, 'r'); // kept open for the life of the test process
	const size = fstatSync(fd).size;
	return {
		size,
		async read(offset, length) {
			const buf = new Uint8Array(length);
			let got = 0;
			while (got < length) {
				const n = readSync(fd, buf, got, length - got, offset + got);
				if (!n) throw new Error(`short read at ${offset + got} in ${p}`);
				got += n;
			}
			return buf;
		}
	};
}

export async function engineSources() {
	return {
		config: JSON.parse(await readFile(path.join(WEIGHTS, 'config.json'), 'utf8')) as CaramelConfig,
		tokenizer: new Uint8Array(await readFile(path.join(WEIGHTS, 'tokenizer.json'))),
		wasm: new Uint8Array(await readFile(WASM)),
		model: await fileSource(process.env.CARAMEL_MODEL ?? path.join(WEIGHTS, 'model.safetensors')),
		vocoder: await fileSource(path.join(WEIGHTS, 'vocoder.safetensors')),
		voices: await fileSource(path.join(WEIGHTS, 'voices.safetensors'))
	};
}

export interface FixtureMeta {
	name: string;
	text: string;
	voice: string;
	style: 'normal' | 'happy';
	seed: number;
	steps: number;
	ref_len: number;
	prefix_len: number;
	cap: number;
	cache_len: number;
	zero: number;
	n_patches: number;
	stopped: boolean;
	seconds_audio: number;
}

export class Fixture {
	constructor(
		public st: SafeTensors,
		public meta: FixtureMeta
	) {}
	static async open(dtype: 'f32' | 'bf16', name: string): Promise<Fixture> {
		const st = await openSafetensors(await fileSource(path.join(FIXTURES, dtype, `${name}.safetensors`)));
		return new Fixture(st, JSON.parse(st.metadata.meta));
	}
	f32(name: string) {
		return readF32(this.st, name);
	}
	i32(name: string) {
		return readI32(this.st, name);
	}
	shape(name: string) {
		return this.st.tensors.get(name)!.shape;
	}
}

export const CASES = ['female_normal', 'male_happy_pause', 'female_stream'] as const;

export function compare(a: ArrayLike<number>, b: ArrayLike<number>) {
	const n = Math.min(a.length, b.length);
	let d2 = 0, b2 = 0, a2 = 0, ab = 0, maxAbs = 0;
	for (let i = 0; i < n; i++) {
		const d = a[i] - b[i];
		d2 += d * d;
		a2 += a[i] * a[i];
		b2 += b[i] * b[i];
		ab += a[i] * b[i];
		maxAbs = Math.max(maxAbs, Math.abs(d));
	}
	return { relL2: Math.sqrt(d2 / (b2 || 1)), cos: ab / Math.sqrt(a2 * b2 || 1), maxAbs, n, lenA: a.length, lenB: b.length };
}

export const fmt = (c: ReturnType<typeof compare>) =>
	`relL2=${c.relL2.toExponential(2)} cos=${c.cos.toFixed(6)} maxAbs=${c.maxAbs.toExponential(2)}`;

export async function webgpu(): Promise<GPU> {
	const { create, globals } = await import('webgpu');
	Object.assign(globalThis, globals);
	return create([]) as unknown as GPU;
}
