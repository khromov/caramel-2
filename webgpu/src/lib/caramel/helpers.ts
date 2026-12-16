/**
 * CPU-side helpers compiled to WebAssembly from webgpu/wasm (Rust):
 *  - the Hugging Face `tokenizers` crate at the version the Python reference pins, so token
 *    ids match exactly;
 *  - MLX's threefry RNG + Metal erfinv, so `seed` gives the same noise as caramel.py.
 * The module has no imports; it is instantiated with the plain WebAssembly API.
 */

interface Exports {
	memory: WebAssembly.Memory;
	alloc(len: number): number;
	dealloc(ptr: number, len: number): void;
	tok_load(ptr: number, len: number): number;
	tok_encode(ptr: number, len: number): number;
	tok_ids_ptr(): number;
	mlx_normal_bf16(seedHi: number, seedLo: number, n: number, out: number): void;
}

export class Helpers {
	private w: Exports;
	private tokenizerLoaded = false;

	private constructor(w: Exports) {
		this.w = w;
	}

	static async load(wasm: BufferSource): Promise<Helpers> {
		const { instance } = await WebAssembly.instantiate(wasm, {});
		return new Helpers(instance.exports as unknown as Exports);
	}

	private put(bytes: Uint8Array): number {
		const p = this.w.alloc(bytes.length);
		new Uint8Array(this.w.memory.buffer, p, bytes.length).set(bytes);
		return p;
	}

	loadTokenizer(json: Uint8Array): void {
		const p = this.put(json);
		const rc = this.w.tok_load(p, json.length);
		this.w.dealloc(p, json.length);
		if (rc !== 0) throw new Error('tokenizer.json could not be parsed');
		this.tokenizerLoaded = true;
	}

	/** `Tokenizer.encode(text, add_special_tokens=False).ids` */
	encodeRaw(text: string): number[] {
		if (!this.tokenizerLoaded) throw new Error('tokenizer not loaded');
		const bytes = new TextEncoder().encode(text);
		const p = this.put(bytes);
		const n = this.w.tok_encode(p, bytes.length);
		this.w.dealloc(p, bytes.length);
		if (n < 0) throw new Error('tokenizer failed');
		return Array.from(new Uint32Array(this.w.memory.buffer, this.w.tok_ids_ptr(), n));
	}

	/** `mx.random.seed(seed); mx.random.normal((n,), dtype=mx.bfloat16)` as raw bf16 bits. */
	normalBf16(seed: number | bigint, n: number): Uint16Array {
		const s = BigInt(seed);
		if (s < 0n || s >= 1n << 64n) throw new Error('seed must be a non-negative 64-bit integer');
		const p = this.w.alloc(n * 2);
		this.w.mlx_normal_bf16(Number(s >> 32n), Number(s & 0xffffffffn), n, p);
		let out: Uint16Array;
		if (p % 2 === 0) {
			out = new Uint16Array(this.w.memory.buffer, p, n).slice();
		} else {
			const bytes = new Uint8Array(this.w.memory.buffer, p, n * 2).slice();
			out = new Uint16Array(bytes.buffer);
		}
		this.w.dealloc(p, n * 2);
		return out;
	}
}
