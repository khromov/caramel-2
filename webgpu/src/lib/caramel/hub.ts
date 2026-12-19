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
/** Pre-quantised int8 weights (same format the runtime makes on load; see webgpu/README.md). */
export const INT8_REPO = 'skhromov/caramel-2-int8';
export const INT8_REVISION = '2624262071cd74e159ed652c9077440228de2179';
/** Pre-quantised mixed-precision weights + q8 vocoder (made by scripts/export-quant.ts; see docs/quantization-report.md). */
export const Q4_K_M_REPO = 'skhromov/caramel-2-q4_k_m';
export const Q4_K_M_REVISION = '0904ea14495e4c1a44b3814618e07c0578c1df3c';
export const Q4_K_S_REPO = 'skhromov/caramel-2-q4_k_s';
export const Q4_K_S_REVISION = 'f0be5f4e7672ab5f9c9225c5b9c66cfeaf95be70';

interface HubFile {
	repo: string;
	revision: string;
	name: string;
	/** Bytes at that revision; a cached file of any other size is downloaded again. */
	size: number;
}
const base = (name: string, size: number): HubFile => ({ repo: REPO, revision: REVISION, name, size });
const SHARED = {
	config: base('config.json', 4171),
	tokenizer: base('tokenizer.json', 3676772),
	voices: base('voices.safetensors', 1789343),
	vocoder: base('vocoder.safetensors', 182957428)
};
export type HubFormat = 'bf16' | 'q8' | 'q4_k_m' | 'q4_k_s';
/**
 * Files per weight format. Config, tokenizer and voices always come from the original repo, so
 * switching formats only downloads the weights (and, for the mixed presets, their q8 vocoder).
 *
 * - `bf16`: the original weights.
 * - `q8`: pre-quantised int8 model, original vocoder.
 * - `q4_k_m` / `q4_k_s`: pre-quantised mixed-precision model and q8 vocoder, loaded as stored.
 */
const hub = (repo: string, revision: string, name: string, size: number): HubFile => ({ repo, revision, name, size });
export const FILES: Record<HubFormat, Record<keyof typeof SHARED | 'model', HubFile>> = {
	bf16: { ...SHARED, model: base('model.safetensors', 2201743416) },
	q8: { ...SHARED, model: hub(INT8_REPO, INT8_REVISION, 'model.safetensors', 1320977360) },
	q4_k_m: {
		...SHARED,
		model: hub(Q4_K_M_REPO, Q4_K_M_REVISION, 'model.safetensors', 1068752664),
		vocoder: hub(Q4_K_M_REPO, Q4_K_M_REVISION, 'vocoder.safetensors', 48857204)
	},
	q4_k_s: {
		...SHARED,
		model: hub(Q4_K_S_REPO, Q4_K_S_REVISION, 'model.safetensors', 826072912),
		vocoder: hub(Q4_K_S_REPO, Q4_K_S_REVISION, 'vocoder.safetensors', 48857204)
	}
};
export const totalBytes = (format: HubFormat) => Object.values(FILES[format]).reduce((a, f) => a + f.size, 0);

const url = (f: HubFile) => `https://huggingface.co/${f.repo}/resolve/${f.revision}/${f.name}`;

async function cacheDir(f: HubFile): Promise<FileSystemDirectoryHandle> {
	const root = await navigator.storage.getDirectory();
	return root.getDirectoryHandle(`${f.repo.split('/')[1]}-${f.revision.slice(0, 12)}`, { create: true });
}

/** Return the cached file, downloading it first if it is missing or incomplete. */
async function cachedFile(f: HubFile, onBytes: (n: number) => void, signal?: AbortSignal): Promise<File> {
	const dir = await cacheDir(f);
	try {
		const file = await (await dir.getFileHandle(f.name)).getFile();
		if (file.size === f.size) {
			onBytes(file.size);
			return file;
		}
	} catch {
		/* not cached yet */
	}
	const res = await fetch(url(f), { signal });
	if (!res.ok || !res.body) throw new Error(`Download of ${f.name} failed: HTTP ${res.status}`);
	const handle = await dir.getFileHandle(f.name, { create: true });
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
		await reader.cancel().catch(() => {});
		await out.abort().catch(() => {});
		throw e;
	}
	const file = await handle.getFile();
	if (file.size !== f.size) throw new Error(`${f.name}: expected ${f.size} bytes, got ${file.size}`);
	return file;
}

export function fileSource(file: Blob): ByteSource {
	return {
		size: file.size,
		read: async (offset, length) => {
			if (offset < 0 || length < 0 || offset + length > file.size) {
				throw new RangeError(`fileSource read [${offset}, ${offset + length}) out of bounds (size ${file.size})`);
			}
			return new Uint8Array(await file.slice(offset, offset + length).arrayBuffer());
		}
	};
}

/** Bytes of `format` already in this browser's storage. */
export async function cachedBytes(format: HubFormat): Promise<number> {
	let n = 0;
	for (const f of Object.values(FILES[format])) {
		try {
			const file = await (await (await cacheDir(f)).getFileHandle(f.name)).getFile();
			if (file.size === f.size) n += f.size;
		} catch {
			/* missing */
		}
	}
	return n;
}

export async function isCached(format: HubFormat = 'bf16'): Promise<boolean> {
	return (await cachedBytes(format)) === totalBytes(format);
}

/** Unique bytes across all formats already in this browser's storage (shared files counted once). */
export async function uniqueCachedBytes(): Promise<number> {
	const seen = new Map<string, HubFile>();
	for (const fs of Object.values(FILES)) {
		for (const f of Object.values(fs)) {
			seen.set(`${f.repo}@${f.revision}/${f.name}`, f);
		}
	}
	let n = 0;
	for (const f of seen.values()) {
		try {
			const file = await (await (await cacheDir(f)).getFileHandle(f.name)).getFile();
			if (file.size === f.size) n += f.size;
		} catch {
			/* missing */
		}
	}
	return n;
}

/** Remove every cached Caramel-2 file from this browser. */
export async function clearCache(): Promise<void> {
	const root = await navigator.storage.getDirectory();
	const dirs = new Set(Object.values(FILES).flatMap((fs) => Object.values(fs).map((f) => `${f.repo.split('/')[1]}-${f.revision.slice(0, 12)}`)));
	for (const d of dirs) await root.removeEntry(d, { recursive: true }).catch(() => {});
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
	const format: HubFormat = (opts.format && opts.format in FILES ? opts.format : 'bf16') as HubFormat;
	const total = totalBytes(format);
	let got = 0;
	const tick = (n: number) => {
		got += n;
		opts.onProgress?.({ phase: 'download', loaded: got, total });
	};
	const manifest = FILES[format];
	const keys = Object.keys(manifest) as (keyof typeof manifest)[];
	const linked = new AbortController();
	const onExternalAbort = () => linked.abort();
	if (opts.signal?.aborted) linked.abort();
	else opts.signal?.addEventListener('abort', onExternalAbort, { once: true });
	const tasks = keys.map(async (k) => [k, await cachedFile(manifest[k], tick, linked.signal)] as const);
	let files: Record<keyof typeof manifest, File>;
	try {
		files = Object.fromEntries(await Promise.all(tasks)) as Record<keyof typeof manifest, File>;
	} catch (e) {
		linked.abort();
		// Wait for sibling writers to abort cleanly so an immediate retry never races OPFS locks.
		await Promise.allSettled(tasks);
		opts.signal?.removeEventListener('abort', onExternalAbort);
		throw e;
	}
	try {
		const [config, tokenizer, wasm] = await Promise.all([
			files.config.text().then((t) => JSON.parse(t) as CaramelConfig),
			files.tokenizer.arrayBuffer().then((b) => new Uint8Array(b)),
			fetch(wasmUrl, { signal: linked.signal }).then((r) => {
				if (!r.ok) throw new Error(`Failed to load WASM helpers: HTTP ${r.status}`);
				return r.arrayBuffer();
			})
		]);
		return await CaramelEngine.load(
			navigator.gpu,
			{
				config,
				tokenizer,
				wasm,
				model: fileSource(files.model),
				vocoder: fileSource(files.vocoder),
				voices: fileSource(files.voices)
			},
			{
				// Small-RAM devices (Chromium reports deviceMemory, rounded, in GiB) cache one generator, not two.
				lowMemory: ((navigator as Navigator & { deviceMemory?: number }).deviceMemory ?? 8) <= 2,
				...opts,
				format,
				signal: linked.signal,
				progress: (loaded, total) => opts.onProgress?.({ phase: 'gpu', loaded, total })
			}
		);
	} finally {
		opts.signal?.removeEventListener('abort', onExternalAbort);
	}
}
