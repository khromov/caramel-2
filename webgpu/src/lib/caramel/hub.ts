/**
 * Browser loading: the original Caramel-2 files from Hugging Face (pinned revision), cached in
 * the Origin Private File System so the 2.4 GB download happens once per browser.
 */
import type { ByteSource } from './safetensors';
import { CaramelEngine, type LoadOptions } from './engine';
import type { CaramelConfig } from './model';
import wasmUrl from './caramel_helpers.wasm?url';

export const REPO = 'naklecha/caramel-2';
export const REVISION = 'c9d3330b16626cbbf49339387c67386326aed792';
/** Byte sizes at REVISION; a cached file of any other size is downloaded again. */
export const FILES = {
	'config.json': 4171,
	'tokenizer.json': 3676772,
	'voices.safetensors': 1789343,
	'vocoder.safetensors': 182957428,
	'model.safetensors': 2201743416
} as const;
type FileName = keyof typeof FILES;
export const TOTAL_BYTES = Object.values(FILES).reduce((a, b) => a + b, 0);

const url = (name: string) => `https://huggingface.co/${REPO}/resolve/${REVISION}/${name}`;

async function cacheDir(): Promise<FileSystemDirectoryHandle> {
	const root = await navigator.storage.getDirectory();
	return root.getDirectoryHandle(`caramel-2-${REVISION.slice(0, 12)}`, { create: true });
}

/** Return the cached file, downloading it first if it is missing or incomplete. */
async function cachedFile(name: FileName, onBytes: (n: number) => void, signal?: AbortSignal): Promise<File> {
	const dir = await cacheDir();
	try {
		const f = await (await dir.getFileHandle(name)).getFile();
		if (f.size === FILES[name]) {
			onBytes(f.size);
			return f;
		}
	} catch {
		/* not cached yet */
	}
	const res = await fetch(url(name), { signal });
	if (!res.ok || !res.body) throw new Error(`Download of ${name} failed: HTTP ${res.status}`);
	const handle = await dir.getFileHandle(name, { create: true });
	// createWritable writes to a swap file and commits on close, so an interrupted download
	// never leaves a truncated file under the real name.
	const out = await handle.createWritable();
	const reader = res.body.getReader();
	try {
		for (;;) {
			const { done, value } = await reader.read();
			if (done) break;
			await out.write(value);
			onBytes(value.byteLength);
		}
		await out.close();
	} catch (e) {
		await out.abort().catch(() => {});
		throw e;
	}
	const f = await handle.getFile();
	if (f.size !== FILES[name]) throw new Error(`${name}: expected ${FILES[name]} bytes, got ${f.size}`);
	return f;
}

export function fileSource(file: Blob): ByteSource {
	return {
		size: file.size,
		read: async (offset, length) => new Uint8Array(await file.slice(offset, offset + length).arrayBuffer())
	};
}

export async function isCached(): Promise<boolean> {
	try {
		const dir = await cacheDir();
		for (const [name, size] of Object.entries(FILES)) {
			const f = await (await dir.getFileHandle(name)).getFile();
			if (f.size !== size) return false;
		}
		return true;
	} catch {
		return false;
	}
}

export async function clearCache(): Promise<void> {
	const root = await navigator.storage.getDirectory();
	await root.removeEntry(`caramel-2-${REVISION.slice(0, 12)}`, { recursive: true }).catch(() => {});
}

export interface HubProgress {
	phase: 'download' | 'gpu';
	loaded: number;
	total: number;
}

export async function loadEngine(
	opts: Omit<LoadOptions, 'progress'> & { onProgress?: (p: HubProgress) => void; signal?: AbortSignal } = {}
): Promise<CaramelEngine> {
	if (!('gpu' in navigator)) throw new Error('This browser has no WebGPU. Try a recent Chrome or Edge on desktop.');
	await navigator.storage.persist?.().catch(() => false);
	let got = 0;
	const tick = (n: number) => {
		got += n;
		opts.onProgress?.({ phase: 'download', loaded: got, total: TOTAL_BYTES });
	};
	const names = Object.keys(FILES) as FileName[];
	const files = Object.fromEntries(
		await Promise.all(names.map(async (n) => [n, await cachedFile(n, tick, opts.signal)] as const))
	) as Record<FileName, File>;
	const [config, tokenizer, wasm] = await Promise.all([
		files['config.json'].text().then((t) => JSON.parse(t) as CaramelConfig),
		files['tokenizer.json'].arrayBuffer().then((b) => new Uint8Array(b)),
		fetch(wasmUrl).then((r) => r.arrayBuffer())
	]);
	return CaramelEngine.load(
		navigator.gpu,
		{
			config,
			tokenizer,
			wasm,
			model: fileSource(files['model.safetensors']),
			vocoder: fileSource(files['vocoder.safetensors']),
			voices: fileSource(files['voices.safetensors'])
		},
		{
			...opts,
			progress: (loaded, total) => opts.onProgress?.({ phase: 'gpu', loaded, total })
		}
	);
}
