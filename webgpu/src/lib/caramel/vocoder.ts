import { Gpu, Program, SlabPool, StagingRing, UniformArena, refBuffer, refOffset, refSize, view, type BufRef, type VocMode, type WorkBudget } from './gpu';
import { Ops, type Linear } from './ops';
import {
	f32ToBf16,
	GROUP,
	parseQuantMeta,
	prequantMetaFor,
	resolvePrequantShape,
	weightBytesFor,
	type LinearFmt,
	type VocoderFmt
} from './quant';
import { info, rawBytes, readF32, type SafeTensors } from './safetensors';

interface ResUnit {
	a0: GPUBuffer;
	w1: GPUBuffer;
	b1: GPUBuffer;
	dil: number;
	a2: GPUBuffer;
	w3: Linear;
}

interface Block {
	stride: number;
	cin: number;
	cout: number;
	srScale: GPUBuffer;
	srBias: GPUBuffer;
	upA: GPUBuffer;
	/** conv_transpose weights permuted to [(k, co), ci] so the transposed conv is one GEMM. */
	up: Linear;
	upB: GPUBuffer;
	res: ResUnit[];
}

export interface VocoderLoadProgress {
	(loadedBytes: number, totalBytes: number): void;
}

/**
 * Caramel-2's causal convolutional vocoder (CaramelVocoder). Latent frames of 64
 * channels in, 1920 samples per frame out. Always runs in streaming form: convolution
 * history and transposed-conv tails are carried between chunks, which gives the same
 * samples as one-shot decoding (to float rounding).
 */
export class Vocoder {
	readonly gpu: Gpu;
	readonly ops: Ops;
	readonly hop: number;
	in0w!: GPUBuffer;
	in0b!: GPUBuffer;
	in1!: Linear;
	blocks: Block[] = [];
	outA!: GPUBuffer;
	outW!: GPUBuffer;
	outB!: GPUBuffer;
	latDim = 64;
	private _weightBytes = 0;
	get weightBytes(): number {
		return this._weightBytes;
	}

	private constructor(gpu: Gpu, ops: Ops, rates: number[]) {
		this.gpu = gpu;
		this.ops = ops;
		this.hop = rates.reduce((a, b) => a * b, 1);
	}

	static async load(
		gpu: Gpu,
		ops: Ops,
		st: SafeTensors,
		rates: number[],
		progress?: VocoderLoadProgress,
		signal?: AbortSignal,
		fmt: VocoderFmt = 'f32',
		vocMode: VocMode = ops.vocMode
	): Promise<Vocoder> {
		const mode: VocMode = vocMode === 'f16_repack' && !gpu.f16 ? 'f32_repack' : vocMode;
		const v = new Vocoder(gpu, ops, rates);
		const quantMeta = parseQuantMeta(st.metadata?.quantization);
		let loaded = 0;
		let total = 0;
		let weightBytes = 0;
		const staging: GPUBuffer[] = [];
		let stagingBytes = 0;
		/** Staging uploads below 4 MiB (see StagingRing); reset at each drain, released at the end. */
		const ring = new StagingRing(gpu);
		const drain = async () => {
			if (stagingBytes === 0) return;
			await gpu.device.queue.onSubmittedWorkDone();
			for (const b of staging) gpu.release(b);
			staging.length = 0;
			stagingBytes = 0;
			ring.reset();
		};
		const releaseStaging = () => {
			for (const b of staging) gpu.release(b);
			staging.length = 0;
			stagingBytes = 0;
			ring.release();
		};
		/** One staging upload (callers check ring.fits for the whole program first). */
		const stage = (data: ArrayBufferView, label: string): BufRef => {
			const b: BufRef = StagingRing.dedicated(data.byteLength) ? gpu.buffer(data.byteLength, label) : ring.alloc(data.byteLength);
			if ('buffer' in b) stagingBytes += refSize(b);
			else {
				staging.push(b);
				stagingBytes += b.size;
			}
			gpu.write(b, 0, data);
			return b;
		};
		for (const t of st.tensors.values()) total += t.end - t.begin;
		const f = async (name: string) => {
			if (signal?.aborted) throw new DOMException('Loading cancelled', 'AbortError');
			const d = await readF32(st, name);
			loaded += d.byteLength;
			progress?.(loaded, total);
			return d;
		};
		/**
		 * An F32 weight as a view of the bytes read for it, without readF32's copy. The loader reads
		 * nothing else while a weight is in use, and nothing writes to it.
		 */
		const fView = async (name: string): Promise<Float32Array> => {
			if (info(st, name).dtype !== 'F32') return f(name);
			if (signal?.aborted) throw new DOMException('Loading cancelled', 'AbortError');
			const b = await rawBytes(st, name);
			loaded += b.byteLength;
			progress?.(loaded, total);
			return new Float32Array(b.buffer, b.byteOffset, b.byteLength / 4);
		};
		const upload = (data: ArrayBufferView, label: string) => {
			const b = gpu.upload(data, label);
			weightBytes += b.size;
			return b;
		};
		/** Linear weights and scales go to slabs (see SlabPool); the small per-channel f32 params stay separate. */
		const pool = new SlabPool(gpu, 'voc-weights');
		const uploadW = (data: ArrayBufferView, label: string) => {
			const b = pool.alloc(data.byteLength, label);
			gpu.write(b, 0, data);
			weightBytes += refSize(b);
			return b;
		};
		const up = async (name: string) => upload(await f(name), name);
		/** A weight the checkpoint already stores pre-quantized (or as bf16): its bytes go to the GPU as they are. */
		const loadDirect = async (name: string, bias?: GPUBuffer): Promise<Linear | null> => {
			const t = info(st, name);
			const pq = prequantMetaFor(quantMeta, name, t.dtype);
			if (pq) {
				if (signal?.aborted) throw new DOMException('Loading cancelled', 'AbortError');
				const sInfo = info(st, `${name}_scale`);
				const { N, K, wBytes, sBytes } = resolvePrequantShape(name, t, sInfo, pq);
				const wb = await rawBytes(st, name);
				const sb = await rawBytes(st, `${name}_scale`);
				if (wb.byteLength !== wBytes) throw new Error(`${name}: expected ${wBytes} weight bytes, got ${wb.byteLength}`);
				if (sb.byteLength !== sBytes) throw new Error(`${name}_scale: expected ${sBytes} scale bytes, got ${sb.byteLength}`);
				loaded += wb.byteLength + sb.byteLength;
				progress?.(loaded, total);
				const w = uploadW(wb, `${name}.q`);
				const scales = uploadW(sb, `${name}.s`);
				return bias ? { fmt: pq.fmt, N, K, G: pq.G, w, scales, bias } : { fmt: pq.fmt, N, K, G: pq.G, w, scales };
			}
			if (t.dtype === 'BF16') {
				if (signal?.aborted) throw new DOMException('Loading cancelled', 'AbortError');
				const K = t.shape.length === 2 ? t.shape[1] : t.shape.length === 3 && t.shape[1] === 1 ? t.shape[2] : -1;
				if (K < 0) return null;
				const N = t.shape[0];
				const wb = await rawBytes(st, name);
				if (wb.byteLength !== N * K * 2) throw new Error(`${name}: expected ${N * K * 2} bf16 bytes, got ${wb.byteLength}`);
				loaded += wb.byteLength;
				progress?.(loaded, total);
				const w = uploadW(wb, name);
				return bias ? { fmt: 'bf16', N, K, w, bias } : { fmt: 'bf16', N, K, w };
			}
			return null;
		};
		/**
		 * f32 weights in the layout `mode` asks for: plain f32, or the f16 / f32 tile repack the fast
		 * vocoder kernels read. `repackTile` is false for in1 (f16_direct) and block 0's up_w.
		 *
		 * The rows go to the GPU in blocks (`rows(r0, n)` returns rows [r0, r0 + n) as n * K floats),
		 * each staged in the staging ring and repacked into its own part of the destination, so a
		 * large weight (b0.up_w: 134 MB) needs neither a full-size staging buffer nor a full-size
		 * copy in JS. Every element is converted exactly as in one pass over the whole matrix, and
		 * the destination bytes are the same: a block covers whole tiles (its first row is a
		 * multiple of the tile height), and the last one pads its last tile with zeros as before.
		 */
		const repackF32 = async (
			N: number,
			K: number,
			rows: (r0: number, n: number) => Float32Array,
			label: string,
			repackTile: boolean,
			bias?: GPUBuffer
		): Promise<Linear> => {
			const tn = 4;
			const wgX = 8;
			const tileN = tn * wgX;
			// Rows per block: whole tiles, below the size the ring hands to a buffer of its own.
			const fitRows = Math.floor((SlabPool.DEDICATED - 16) / (K * 4) / tileN) * tileN;
			const blockRows = fitRows > 0 ? fitRows : N;
			if (mode === 'baseline' || (!repackTile && mode === 'f32_repack')) {
				const w = pool.alloc(N * K * 4, label);
				weightBytes += refSize(w);
				for (let r0 = 0; r0 < N; r0 += blockRows) gpu.write(w, r0 * K * 4, rows(r0, Math.min(blockRows, N - r0)));
				return { fmt: 'f32', N, K, w, bias };
			}
			const nTiles = Math.ceil(N / tileN);
			const isF16 = mode === 'f16_repack';
			const kind = !repackTile ? 'f16_direct' : isF16 ? 'f16_repack' : 'f32_repack';
			const eltBytes = isF16 ? 2 : 4;
			const dstBytes = isF16
				? !repackTile
					? N * K * 2
					: nTiles * (K / 4) * tileN * 8
				: nTiles * (K / 4) * tileN * 16;
			const dst = pool.alloc(dstBytes, label);
			weightBytes += refSize(dst);
			const arena = new UniformArena(gpu);
			let prog = new Program();
			try {
				for (let r0 = 0; r0 < N; r0 += blockRows) {
					const n = Math.min(blockRows, N - r0);
					const block = rows(r0, n);
					if (!ring.fits([block.byteLength])) {
						// The ring is full: run what reads it, then reuse it.
						await prog.run(gpu);
						prog = new Program();
						await drain();
					}
					const src = stage(block, 'voc_tmp');
					const bytes = kind === 'f16_direct' ? n * K * 2 : Math.ceil(n / tileN) * (K / 4) * tileN * 4 * eltBytes;
					const part = { buffer: refBuffer(dst), offset: refOffset(dst) + r0 * K * eltBytes, size: bytes };
					ops.withArena(arena, () => ops.repackVocoder(prog, src, part, n, K, kind, tn, wgX));
				}
				await prog.run(gpu);
			} finally {
				arena.destroy();
			}
			// prog.run waited for the queue, so the uploads can go now.
			await drain();
			return {
				fmt: isF16 ? 'f16' : 'f32',
				N,
				K,
				w: dst,
				bias,
				repack: repackTile ? { tn, wgX } : undefined
			};
		};
		/** Rows [r0, r0 + n) of a row-major [N, K] matrix (a view, no copy). */
		const rowsOf = (data: Float32Array, K: number) => (r0: number, n: number) => data.subarray(r0 * K, (r0 + n) * K);
		/**
		 * One vocoder linear in `fmt`. f32 goes through `repackF32`; q8 is quantised on the GPU and
		 * falls back to bf16 when K is not a multiple of the group (b5.r*.w3, K = 32).
		 */
		const linear = async (
			name: string,
			N: number,
			K: number,
			rows: (r0: number, n: number) => Float32Array,
			bias: GPUBuffer | undefined,
			repackTile: boolean
		): Promise<Linear> => {
			if (fmt === 'f32') return repackF32(N, K, rows, name, repackTile, bias);
			const data = rows(0, N);
			let target: LinearFmt = fmt;
			let G = 0;
			if (target !== 'bf16') {
				G = GROUP[target];
				if (K % G !== 0) target = 'bf16';
			}
			const bf16 = f32ToBf16(data);
			if (target === 'bf16') {
				const w = uploadW(bf16, name);
				return bias ? { fmt: 'bf16', N, K, w, bias } : { fmt: 'bf16', N, K, w };
			}
			if (!ring.fits([bf16.byteLength])) await drain();
			const src = stage(bf16, 'q-staging');
			const { wBytes, sBytes } = weightBytesFor(N, K, target, G);
			const w = pool.alloc(wBytes, `${name}.q`);
			const scales = pool.alloc(sBytes, `${name}.s`);
			weightBytes += refSize(w) + refSize(scales);
			const prog = new Program();
			ops.quantize(prog, src, w, scales, N * K, target, G);
			const enc = gpu.device.createCommandEncoder();
			const pass = enc.beginComputePass();
			prog.encode(pass);
			pass.end();
			gpu.device.queue.submit([enc.finish()]);
			if (stagingBytes >= 32 * 1024 * 1024) await drain();
			return bias ? { fmt: target, N, K, G, w, scales, bias } : { fmt: target, N, K, G, w, scales };
		};

		try {
			v.in0w = await up('in0.w');
			v.in0b = await up('in0.b');
			v.latDim = info(st, 'in0.w').shape[0];
			const in1b = await up('in1.b');
			const in1Direct = await loadDirect('in1.w', in1b);
			if (in1Direct) {
				v.in1 = in1Direct;
			} else {
				const in1 = info(st, 'in1.w');
				v.in1 = await linear('in1.w', in1.shape[0], in1.shape[2], rowsOf(await fView('in1.w'), in1.shape[2]), in1b, false);
			}
			for (let bi = 0; bi < rates.length; bi++) {
				const p = `b${bi}`;
				const s = rates[bi];
				const upInfo = info(st, `${p}.up_w`); // [cout, 2s, cin] or pre-permuted 2D [2s * cout, cin]
				let cin: number;
				let cout: number;
				let upLin: Linear;
				const upDirect = upInfo.shape.length === 2 ? await loadDirect(`${p}.up_w`) : null;
				if (upDirect) {
					upLin = upDirect;
					cin = upDirect.K;
					cout = upDirect.N / (2 * s);
					if (!Number.isInteger(cout) || cout <= 0) {
						throw new Error(`${p}.up_w: invalid pre-permuted shape [${upDirect.N}, ${upDirect.K}] for stride ${s}`);
					}
				} else {
					let kk: number;
					[cout, kk, cin] = upInfo.shape;
					const raw = await fView(`${p}.up_w`);
					// Row (k, co) of the permuted [(k, co), ci] matrix is row (co, k) of the checkpoint's [co, k, ci].
					const permRows = (r0: number, n: number) => {
						const out = new Float32Array(n * cin);
						for (let r = 0; r < n; r++) {
							const k = Math.floor((r0 + r) / cout);
							const co = r0 + r - k * cout;
							out.set(raw.subarray((co * kk + k) * cin, (co * kk + k + 1) * cin), r * cin);
						}
						return out;
					};
					upLin = await linear(`${p}.up_w`, kk * cout, cin, permRows, undefined, bi > 0);
				}
				const res: ResUnit[] = [];
				for (let ri = 0; ri < 3; ri++) {
					const r = `${p}.r${ri}`;
					const a0 = await up(`${r}.a0`);
					const w1 = await up(`${r}.w1`);
					const b1 = await up(`${r}.b1`);
					const a2 = await up(`${r}.a2`);
					const b3 = await up(`${r}.b3`);
					const w3Direct = await loadDirect(`${r}.w3`, b3);
					let w3: Linear;
					if (w3Direct) {
						w3 = w3Direct;
					} else {
						const c = info(st, `${r}.w3`).shape[0];
						w3 = await linear(`${r}.w3`, c, c, rowsOf(await fView(`${r}.w3`), c), b3, true);
					}
					res.push({ a0, w1, b1, dil: [1, 3, 9][ri], a2, w3 });
				}
				v.blocks.push({
					stride: s,
					cin,
					cout,
					srScale: await up(`${p}.sr_scale`),
					srBias: await up(`${p}.sr_bias`),
					upA: await up(`${p}.up_a`),
					up: upLin,
					upB: await up(`${p}.up_b`),
					res
				});
			}
			v.outA = await up('out.a');
			v.outW = await up('out.w');
			v.outB = await up('out.b');
			await drain();
			ring.release();
			v._weightBytes = weightBytes;
			return v;
		} catch (e) {
			releaseStaging();
			throw e;
		}
	}

	stream(maxFrames = 8): VocoderStream {
		return new VocoderStream(this, maxFrames);
	}
}

/** Streaming decoder state plus programs for chunk sizes up to maxFrames latent frames. */
export class VocoderStream {
	readonly voc: Vocoder;
	readonly maxFrames: number;
	/** Input latents [maxFrames, 64]; fill with `input` or point a program at another buffer. */
	readonly lat: GPUBuffer;
	readonly audio: GPUBuffer;
	private state: GPUBuffer[] = [];
	private progs = new Map<number, Map<GPUBuffer | null, Program>>();
	/**
	 * Uniforms of the programs that read a generator's patch buffer, one arena per buffer, so
	 * forget() frees them with the programs. Programs without a source use the Ops arena.
	 */
	private srcArenas = new Map<GPUBuffer, UniformArena>();
	private bufs: Record<string, GPUBuffer>;
	private hist = new Map<string, GPUBuffer>();
	private tails: GPUBuffer[] = [];
	readonly staging: GPUBuffer;
	/** [unused, frameOffset / 4] read by the copy that pulls latents out of a patch buffer. */
	readonly vpos: GPUBuffer;
	/**
	 * When set, `begin` sizes its command buffers to half this budget (by measured chunk time) and
	 * reports them to it; see WorkBudget. Chunks, programs and data stay the same.
	 */
	budget?: WorkBudget;

	constructor(voc: Vocoder, maxFrames: number) {
		const g = voc.gpu;
		this.voc = voc;
		this.maxFrames = maxFrames;
		const T = maxFrames;
		// Each scratch buffer sized to the most `record` writes to it (it reads no further):
		// x = in1 / overlap-add / residual outputs, t = dwconv and snake outputs, y = residual
		// dwconv outputs, z = up-conv outputs [T, 2 * stride * cout].
		let nx = T * voc.in1.N;
		let nt = T * voc.latDim;
		let ny = 0;
		let nz = 0;
		let t = T;
		for (const b of voc.blocks) {
			const out = t * b.stride * b.cout;
			nx = Math.max(nx, out);
			nt = Math.max(nt, t * b.cin, out);
			ny = Math.max(ny, out);
			nz = Math.max(nz, t * b.up.N);
			t *= b.stride;
		}
		this.bufs = { x: g.f32(nx, 'voc_x'), t: g.f32(nt, 'voc_t'), y: g.f32(ny, 'voc_y'), z: g.f32(nz, 'voc_z') };
		this.lat = g.f32(T * voc.latDim, 'voc_lat');
		this.audio = g.f32(T * voc.hop, 'voc_audio');
		this.staging = g.device.createBuffer({
			size: T * voc.hop * 4,
			usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST,
			label: 'voc_staging'
		});
		this.vpos = g.buffer(16, 'voc_pos');
		const H = (key: string, rows: number, C: number) => {
			const b = g.f32(rows * C, `hist_${key}`);
			this.hist.set(key, b);
			this.state.push(b);
			return b;
		};
		H('in', 6, voc.latDim);
		voc.blocks.forEach((b, bi) => {
			b.res.forEach((r, ri) => H(`${bi}.${ri}`, 6 * r.dil, b.cout));
			const tail = g.f32(b.stride * b.cout, `tail_${bi}`);
			this.tails.push(tail);
			this.state.push(tail);
		});
		H('out', 6, voc.blocks[voc.blocks.length - 1].cout);
		let maxHist = 0;
		for (const [, b] of this.hist) maxHist = Math.max(maxHist, b.size / 4);
		this.bufs.histTmp = g.f32(maxHist, 'hist_tmp');
	}

	destroy(): void {
		this.staging.destroy();
		for (const a of this.srcArenas.values()) a.destroy();
		this.srcArenas.clear();
	}

	/** Chunks (of maxFrames latent frames) per command buffer and map in `begin`. */
	static GROUP_CHUNKS = 16;

	/**
	 * Start decoding latents [frames, 64] from a fresh state. Same programs, chunking and data as
	 * `reset()` + `decode()`, so the samples are bit-identical, but up to GROUP_CHUNKS chunks go into
	 * one command buffer with one map (instead of one submit and one map per chunk). The first
	 * command buffer is submitted before this returns, so the GPU can work while the caller does
	 * other things; the returned function waits for the samples (call it exactly once, before the
	 * next `begin`). The latents copy and the group's readback buffer exist only until then.
	 */
	begin(latents: Float32Array, signal?: AbortSignal): () => Promise<Float32Array> {
		const dev = this.voc.gpu.device;
		const C = this.voc.latDim;
		const hop = this.voc.hop;
		const frames = latents.length / C;
		const out = new Float32Array(frames * hop);
		if (frames === 0) return async () => out;
		const chunkFrames = this.maxFrames;
		const nChunks = Math.ceil(frames / chunkFrames);
		const groupChunks = this.budget ? this.budget.fit('voc', VocoderStream.GROUP_CHUNKS) : VocoderStream.GROUP_CHUNKS;
		const groupFrames = Math.min(frames, groupChunks * chunkFrames);
		const latAll = dev.createBuffer({ size: Math.ceil(latents.byteLength / 4) * 4, usage: GPUBufferUsage.COPY_SRC | GPUBufferUsage.COPY_DST, label: 'voc_lat_all' });
		const staging = dev.createBuffer({ size: groupFrames * hop * 4, usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST, label: 'voc_group_staging' });
		const submitGroup = (c0: number): number => {
			const enc = dev.createCommandEncoder();
			if (c0 === 0) for (const b of this.state) enc.clearBuffer(b);
			let bytes = 0;
			const c1 = Math.min(nChunks, c0 + groupChunks);
			for (let c = c0; c < c1; c++) {
				const f0 = c * chunkFrames;
				const n = Math.min(chunkFrames, frames - f0);
				enc.copyBufferToBuffer(latAll, f0 * C * 4, this.lat, 0, n * C * 4);
				const pass = enc.beginComputePass();
				this.program(n).encode(pass);
				pass.end();
				enc.copyBufferToBuffer(this.audio, 0, staging, (f0 - c0 * chunkFrames) * hop * 4, n * hop * 4);
				bytes = (f0 + n - c0 * chunkFrames) * hop * 4;
			}
			if (this.budget) this.budget.submitNow([enc.finish()], 'voc', c1 - c0);
			else dev.queue.submit([enc.finish()]);
			return bytes;
		};
		let pendingBytes: number;
		try {
			dev.queue.writeBuffer(latAll, 0, latents.buffer, latents.byteOffset, latents.byteLength);
			pendingBytes = submitGroup(0);
		} catch (e) {
			staging.destroy();
			latAll.destroy();
			throw e;
		}
		return async () => {
			try {
				for (let c0 = 0; c0 < nChunks; c0 += groupChunks) {
					let mapped = false;
					try {
						await staging.mapAsync(GPUMapMode.READ, 0, pendingBytes);
						mapped = true;
						out.set(new Float32Array(staging.getMappedRange(0, pendingBytes)), c0 * chunkFrames * hop);
					} finally {
						if (mapped) staging.unmap();
					}
					if (signal?.aborted) return new Float32Array(0);
					if (c0 + groupChunks < nChunks) pendingBytes = submitGroup(c0 + groupChunks);
				}
				return out;
			} finally {
				staging.destroy();
				latAll.destroy();
			}
		};
	}

	/** Drop the programs that read latents from `src` (a generator's patch buffer that is going away), and their uniforms. */
	forget(src: GPUBuffer): void {
		for (const bySrc of this.progs.values()) bySrc.delete(src);
		this.srcArenas.get(src)?.destroy();
		this.srcArenas.delete(src);
	}

	/** Zero the convolution history (start of a new utterance). */
	reset(): void {
		const enc = this.voc.gpu.device.createCommandEncoder();
		for (const b of this.state) enc.clearBuffer(b);
		this.voc.gpu.device.queue.submit([enc.finish()]);
	}

	/**
	 * Program decoding `frames` latent frames. If `src` is given, the latents are copied from
	 * src rows starting at vpos[1] * 4 (a patch index), else from `lat`.
	 */
	program(frames: number, src?: GPUBuffer): Program {
		let bySrc = this.progs.get(frames);
		if (!bySrc) this.progs.set(frames, (bySrc = new Map()));
		let p = bySrc.get(src ?? null);
		if (!p) {
			if (src) {
				let arena = this.srcArenas.get(src);
				if (!arena) this.srcArenas.set(src, (arena = new UniformArena(this.voc.gpu)));
				p = this.voc.ops.withArena(arena, () => this.record(frames, src));
			} else {
				p = this.record(frames, src);
			}
			bySrc.set(src ?? null, p);
		}
		return p;
	}

	private record(T0: number, src?: GPUBuffer): Program {
		if (T0 > this.maxFrames) throw new Error(`chunk of ${T0} frames > maxFrames ${this.maxFrames}`);
		const v = this.voc;
		const ops = v.ops;
		const prog = new Program();
		const { x, t, y, z, histTmp } = this.bufs;
		const C0 = v.latDim;
		if (src) ops.copy(prog, view(src, 0), view(this.lat, C0), 1, T0 * C0, { sm: 4 * C0, pos: this.vpos });
		ops.dwconv(prog, this.lat, this.hist.get('in')!, v.in0w, v.in0b, t, T0, C0, 1);
		ops.histUpdate(prog, this.lat, this.hist.get('in')!, histTmp, T0, C0, 6);
		ops.linear(prog, view(t, C0), v.in1, view(x, v.in1.N), T0, { label: 'voc_in1' });
		let T = T0;
		v.blocks.forEach((b, bi) => {
			ops.snake(prog, x, t, T * b.cin, b.cin, b.upA, [b.srScale, b.srBias]);
			ops.linear(prog, view(t, b.cin), b.up, view(z, b.up.N), T, { label: `voc_up${bi}` });
			ops.overlapAdd(prog, z, this.tails[bi], b.upB, x, T, b.stride, b.cout);
			ops.copy(prog, { buf: z, stride: 0, off: (T - 1) * b.up.N + b.stride * b.cout }, view(this.tails[bi], 0), 1, b.stride * b.cout);
			T *= b.stride;
			b.res.forEach((r, ri) => {
				const hist = this.hist.get(`${bi}.${ri}`)!;
				ops.snake(prog, x, t, T * b.cout, b.cout, r.a0);
				ops.dwconv(prog, t, hist, r.w1, r.b1, y, T, b.cout, r.dil);
				ops.histUpdate(prog, t, hist, histTmp, T, b.cout, 6 * r.dil);
				ops.snake(prog, y, t, T * b.cout, b.cout, r.a2);
				ops.linear(prog, view(t, b.cout), r.w3, view(x, b.cout), T, { acc: true, label: `voc_res${bi}${ri}` });
			});
		});
		const C = v.blocks[v.blocks.length - 1].cout;
		ops.snake(prog, x, t, T * C, C, v.outA);
		ops.outconv(prog, t, this.hist.get('out')!, v.outW, v.outB, this.audio, T, C);
		ops.histUpdate(prog, t, this.hist.get('out')!, histTmp, T, C, 6);
		return prog;
	}

	/** Set the patch index the next `program(frames, src)` run reads from. */
	setSourcePatch(patch: number): void {
		this.voc.gpu.write(this.vpos, 0, new Uint32Array([0, patch, 0, 0]));
	}

	/** Decode latents [frames, 64] already on the CPU (tests, one-shot decode). */
	async decode(latents: Float32Array, signal?: AbortSignal): Promise<Float32Array> {
		const g = this.voc.gpu;
		const C = this.voc.latDim;
		const frames = latents.length / C;
		const out = new Float32Array(frames * this.voc.hop);
		for (let f0 = 0; f0 < frames; f0 += this.maxFrames) {
			if (signal?.aborted) return new Float32Array(0);
			const n = Math.min(this.maxFrames, frames - f0);
			const bytes = n * this.voc.hop * 4;
			g.write(this.lat, 0, latents.subarray(f0 * C, (f0 + n) * C));
			const enc = g.device.createCommandEncoder();
			const pass = enc.beginComputePass();
			this.program(n).encode(pass);
			pass.end();
			enc.copyBufferToBuffer(this.audio, 0, this.staging, 0, bytes);
			g.device.queue.submit([enc.finish()]);
			let mapped = false;
			try {
				await this.staging.mapAsync(GPUMapMode.READ, 0, bytes);
				mapped = true;
				if (signal?.aborted) return new Float32Array(0);
				out.set(new Float32Array(this.staging.getMappedRange(0, bytes)), f0 * this.voc.hop);
			} finally {
				if (mapped) this.staging.unmap();
			}
		}
		return out;
	}
}
