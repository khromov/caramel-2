/** Random-access byte source: a local file, an OPFS file, or HTTP range requests. */
export interface ByteSource {
	readonly size: number;
	read(offset: number, length: number): Promise<Uint8Array>;
}

export interface TensorInfo {
	dtype: 'BF16' | 'F32' | 'F16' | 'I32' | 'U16' | string;
	shape: number[];
	/** Absolute byte range in the file. */
	begin: number;
	end: number;
}

export interface SafeTensors {
	source: ByteSource;
	tensors: Map<string, TensorInfo>;
	metadata: Record<string, string>;
}

export async function openSafetensors(source: ByteSource): Promise<SafeTensors> {
	if (source.size < 8) throw new Error('Invalid safetensors file: truncated header length');
	const head = await source.read(0, 8);
	if (head.byteLength < 8) throw new Error('Invalid safetensors file: truncated header length');
	const nBig = new DataView(head.buffer, head.byteOffset, 8).getBigUint64(0, true);
	if (nBig > BigInt(source.size - 8)) throw new Error('Invalid safetensors file: header exceeds file size');
	const n = Number(nBig);
	const headerBytes = await source.read(8, n);
	if (headerBytes.byteLength < n) throw new Error('Invalid safetensors file: truncated header');
	const json = JSON.parse(new TextDecoder().decode(headerBytes));
	const base = 8 + n;
	const tensors = new Map<string, TensorInfo>();
	let metadata: Record<string, string> = {};
	for (const [name, v] of Object.entries(json)) {
		if (name === '__metadata__') {
			metadata = v && typeof v === 'object' ? (v as Record<string, string>) : {};
			continue;
		}
		const t = v as { dtype: string; shape: number[]; data_offsets: [number, number] };
		const [lo, hi] = t.data_offsets;
		if (lo < 0 || hi < lo || base + hi > source.size) {
			throw new Error(`Invalid safetensors tensor offsets for ${name}`);
		}
		tensors.set(name, {
			dtype: t.dtype,
			shape: t.shape,
			begin: base + lo,
			end: base + hi
		});
	}
	return { source, tensors, metadata };
}

export function info(st: SafeTensors, name: string): TensorInfo {
	const t = st.tensors.get(name);
	if (!t) throw new Error(`tensor ${name} not found`);
	return t;
}

/** Raw bytes of a tensor, copied into a fresh 4-byte-aligned buffer. */
export async function rawBytes(st: SafeTensors, name: string): Promise<Uint8Array> {
	const t = info(st, name);
	const bytes = await st.source.read(t.begin, t.end - t.begin);
	if (bytes.byteOffset % 4 === 0) return bytes;
	return new Uint8Array(bytes);
}

/** Tensor as float32 (BF16 and F32 supported). */
export async function readF32(st: SafeTensors, name: string): Promise<Float32Array> {
	const t = info(st, name);
	const b = await rawBytes(st, name);
	if (t.dtype === 'F32') return new Float32Array(b.buffer, b.byteOffset, b.byteLength / 4).slice();
	if (t.dtype === 'BF16') {
		const n = b.byteLength / 2;
		const u16 = new Uint16Array(b.buffer, b.byteOffset, n);
		const out = new Float32Array(n);
		const u32 = new Uint32Array(out.buffer);
		for (let i = 0; i < n; i++) u32[i] = u16[i] << 16;
		return out;
	}
	throw new Error(`readF32: unsupported dtype ${t.dtype} for ${name}`);
}

export async function readI32(st: SafeTensors, name: string): Promise<Int32Array> {
	const b = await rawBytes(st, name);
	return new Int32Array(b.buffer, b.byteOffset, b.byteLength / 4).slice();
}

/** Wrap an in-memory buffer as a ByteSource. */
export function memorySource(buf: Uint8Array): ByteSource {
	return {
		size: buf.byteLength,
		read: async (offset, length) => buf.subarray(offset, offset + length)
	};
}
