import { Gpu, Program, UniformArena, view, type VocMode } from './gpu';
import { Ops, type Linear } from './ops';
import { info, readF32, type SafeTensors } from './safetensors';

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
		vocMode: VocMode = ops.vocMode,
		vocQ8B01 = false
	): Promise<Vocoder> {
		const mode: VocMode = vocMode === 'f16_repack' && !gpu.f16 ? 'f32_repack' : vocMode;
		const v = new Vocoder(gpu, ops, rates);
		let loaded = 0;
		let total = 0;
		for (const t of st.tensors.values()) total += t.end - t.begin;
		const f = async (name: string) => {
			if (signal?.aborted) throw new DOMException('Loading cancelled', 'AbortError');
			const d = await readF32(st, name);
			loaded += d.byteLength;
			progress?.(loaded, total);
			return d;
		};
		const up = async (name: string) => gpu.upload(await f(name), name);

		const makeLinear = async (
			N: number,
			K: number,
			raw: Float32Array,
			label: string,
			repackTile: boolean,
			bias?: GPUBuffer,
			forceQ8 = false
		): Promise<Linear> => {
			if (forceQ8 && K % 64 === 0) {
				const G = 64;
				const doRepack = repackTile && gpu.sdot && gpu.subgroups;
				const src = gpu.upload(raw, 'voc_tmp');
				const wRaw = doRepack
					? gpu.device.createBuffer({ size: Math.max(16, N * K), usage: GPUBufferUsage.STORAGE, label: 'voc-q8-w' })
					: gpu.buffer(N * K, label + '.q');
				const sRaw = doRepack
					? gpu.device.createBuffer({ size: Math.max(16, (N * K * 4) / G), usage: GPUBufferUsage.STORAGE, label: 'voc-q8-s' })
					: gpu.buffer((N * K * 4) / G, label + '.s');
				const tn = 4;
				const wgX = 8;
				const tileN = tn * wgX;
				const nTiles = Math.ceil(N / tileN);
				const wDst = doRepack ? gpu.buffer(nTiles * (K / 16) * tileN * 16, label + '.qr') : wRaw;
				const sDst = doRepack ? gpu.buffer(nTiles * (K / 64) * tileN * 4, label + '.sr') : sRaw;
				const arena = new UniformArena(gpu);
				const prog = new Program();
				try {
					ops.withArena(arena, () => {
						ops.quantizeF32toQ8(prog, src, wRaw, sRaw, N * K);
						if (doRepack) ops.repackQ8(prog, wRaw, sRaw, wDst, sDst, N, K, tn, wgX);
					});
					await prog.run(gpu);
				} finally {
					gpu.release(src);
					if (doRepack) {
						wRaw.destroy();
						sRaw.destroy();
					}
					arena.destroy();
				}
				return { fmt: 'q8', N, K, G, w: wDst, scales: sDst, bias, repack: doRepack ? { tn, wgX } : undefined };
			}
			if (mode === 'baseline' || (!repackTile && mode === 'f32_repack')) {
				return { fmt: 'f32', N, K, w: gpu.upload(raw, label), bias };
			}
			const tn = 4;
			const wgX = 8;
			const tileN = tn * wgX;
			const nTiles = Math.ceil(N / tileN);
			const isF16 = mode === 'f16_repack';
			const kind = !repackTile ? 'f16_direct' : isF16 ? 'f16_repack' : 'f32_repack';
			const dstBytes = isF16
				? (!repackTile ? N * K * 2 : nTiles * (K / 4) * tileN * 8)
				: nTiles * (K / 4) * tileN * 16;
			const src = gpu.upload(raw, 'voc_tmp');
			const dst = gpu.buffer(dstBytes, label);
			const arena = new UniformArena(gpu);
			const prog = new Program();
			try {
				ops.withArena(arena, () => ops.repackVocoder(prog, src, dst, N, K, kind, tn, wgX));
				await prog.run(gpu);
			} finally {
				gpu.release(src);
				arena.destroy();
			}
			return {
				fmt: isF16 ? 'f16' : 'f32',
				N,
				K,
				w: dst,
				bias,
				repack: repackTile ? { tn, wgX } : undefined
			};
		};

		v.in0w = await up('in0.w');
		v.in0b = await up('in0.b');
		v.latDim = info(st, 'in0.w').shape[0];
		const in1 = info(st, 'in1.w');
		v.in1 = await makeLinear(in1.shape[0], in1.shape[2], await f('in1.w'), 'in1.w', false, await up('in1.b'));
		for (let bi = 0; bi < rates.length; bi++) {
			const p = `b${bi}`;
			const s = rates[bi];
			const w = info(st, `${p}.up_w`); // [cout, 2s, cin]
			const [cout, kk, cin] = w.shape;
			const raw = await f(`${p}.up_w`);
			const perm = new Float32Array(raw.length);
			for (let co = 0; co < cout; co++)
				for (let k = 0; k < kk; k++)
					perm.set(raw.subarray((co * kk + k) * cin, (co * kk + k + 1) * cin), (k * cout + co) * cin);
			const upLin = await makeLinear(kk * cout, cin, perm, `${p}.up_w`, vocQ8B01 && bi === 0 ? true : bi > 0, undefined, vocQ8B01 && bi <= 1);
			const res: ResUnit[] = [];
			for (let ri = 0; ri < 3; ri++) {
				const r = `${p}.r${ri}`;
				const c = info(st, `${r}.w3`).shape[0];
				const w3Raw = await f(`${r}.w3`);
				const b3Buf = await up(`${r}.b3`);
				res.push({
					a0: await up(`${r}.a0`),
					w1: await up(`${r}.w1`),
					b1: await up(`${r}.b1`),
					dil: [1, 3, 9][ri],
					a2: await up(`${r}.a2`),
					w3: await makeLinear(c, c, w3Raw, `${r}.w3`, true, b3Buf, vocQ8B01 && bi === 0)
				});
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
		return v;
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
	private bufs: Record<string, GPUBuffer>;
	private hist = new Map<string, GPUBuffer>();
	private tails: GPUBuffer[] = [];
	readonly staging: GPUBuffer;
	/** [unused, frameOffset / 4] read by the copy that pulls latents out of a patch buffer. */
	readonly vpos: GPUBuffer;

	constructor(voc: Vocoder, maxFrames: number) {
		const g = voc.gpu;
		this.voc = voc;
		this.maxFrames = maxFrames;
		const T = maxFrames;
		let maxElems = T * voc.in1.N;
		let t = T;
		for (const b of voc.blocks) {
			maxElems = Math.max(maxElems, t * b.cin, t * 2 * b.stride * b.cout, t * b.stride * b.cout);
			t *= b.stride;
		}
		const mk = (label: string) => g.f32(maxElems, label);
		this.bufs = { x: mk('voc_x'), t: mk('voc_t'), y: mk('voc_y'), z: mk('voc_z') };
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
		const g = this.voc.gpu;
		this.staging.destroy();
		g.release(this.lat);
		g.release(this.audio);
		g.release(this.vpos);
		for (const b of Object.values(this.bufs)) g.release(b);
		for (const b of this.state) g.release(b);
		this.state = [];
		this.progs.clear();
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
			p = this.record(frames, src);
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

	/**
	 * Decode all `[frames, 64]` latents in one CommandEncoder using up to `maxFrames` chunks
	 * and a single staging `mapAsync` readback.
	 */
	async decodeBatch(latents: Float32Array, signal?: AbortSignal): Promise<Float32Array> {
		const g = this.voc.gpu;
		const C = this.voc.latDim;
		const frames = latents.length / C;
		if (frames === 0 || signal?.aborted) return new Float32Array(0);
		const totalBytes = frames * this.voc.hop * 4;
		const latBuf = g.upload(latents, 'voc_batch_lat');
		const staging = g.device.createBuffer({
			size: Math.max(4, totalBytes),
			usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST,
			label: 'voc_batch_staging'
		});
		let mapped = false;
		let submitted = false;
		try {
			const enc = g.device.createCommandEncoder();
			for (let f0 = 0; f0 < frames; f0 += this.maxFrames) {
				const n = Math.min(this.maxFrames, frames - f0);
				enc.copyBufferToBuffer(latBuf, f0 * C * 4, this.lat, 0, n * C * 4);
				const pass = enc.beginComputePass();
				this.program(n).encode(pass);
				pass.end();
				enc.copyBufferToBuffer(this.audio, 0, staging, f0 * this.voc.hop * 4, n * this.voc.hop * 4);
			}
			g.device.queue.submit([enc.finish()]);
			submitted = true;
			await staging.mapAsync(GPUMapMode.READ, 0, totalBytes);
			mapped = true;
			if (signal?.aborted) return new Float32Array(0);
			return new Float32Array(staging.getMappedRange(0, totalBytes).slice(0));
		} finally {
			if (mapped) staging.unmap();
			if (submitted && !mapped) await g.device.queue.onSubmittedWorkDone().catch(() => {});
			staging.destroy();
			g.release(latBuf);
		}
	}
}
