/**
 * Minimal WebGPU plumbing: device setup, buffers, a pipeline cache, a uniform arena and a
 * dispatch recorder. Every op in the runtime is a pre-built {pipeline, bind group, grid}
 * triple, so a generation step is just a replay of recorded dispatches.
 */

export type Grid = [number, number, number];

/** A whole buffer, or a sub-range of one (weights packed into a shared slab; see SlabPool). */
export type BufRef = GPUBuffer | GPUBufferBinding;

export const refBuffer = (r: BufRef): GPUBuffer => ('buffer' in r ? r.buffer : r);
export const refOffset = (r: BufRef): number => ('buffer' in r ? (r.offset ?? 0) : 0);
export const refSize = (r: BufRef): number => ('buffer' in r ? (r.size ?? r.buffer.size - (r.offset ?? 0)) : r.size);

export interface Dispatch {
	pipeline: GPUComputePipeline;
	bindGroup: GPUBindGroup;
	grid: Grid;
	label: string;
}

export type VocMode = 'baseline' | 'f32_repack' | 'f16_repack';
export type Q8Mode = 'baseline' | 'f16_sg' | 'sdot';
/**
 * Kernels for q4a / q3a weights (the Balanced / Compact presets). `direct` is barrier-free and
 * bit-identical to `tiled` (see lowBitDirectWGSL); only the speed differs between GPUs.
 */
export type LowBitMode = 'tiled' | 'direct';

export interface PerfOpts {
	vocMode?: VocMode;
	q8Mode?: Q8Mode;
	lowBit?: LowBitMode;
	/**
	 * Run q8 linears that would take q1TiledF16WGSL (q8Mode f16_sg, M > 4) on `q8F16EmuWGSL`, which
	 * reproduces how Imagination PowerVR GPUs execute that kernel's f16 arithmetic, and keep the flow
	 * decoder's q8 weights in its tile layout. Only for GPUs with shader-f16 and without subgroups;
	 * the engine also runs a load-time bitwise self-test (`q8F16EmuSelfTest`) and turns it off when
	 * the device does not match. Default: on for PowerVR (vendor `img-tec`).
	 */
	q8F16Emu?: boolean;
	/**
	 * Run bf16 linears that would take tiledWGSL (M >= 2) on `directF32WGSL`: the same arithmetic in
	 * the same order (bit-identical), without workgroup memory. Default: on for PowerVR only (measured
	 * 2-9x faster there; on Apple M3 it was 0.83-1.02x at M = 22 / 88).
	 */
	bf16Direct?: boolean;
	/**
	 * Run q8 linears that would take tiledWGSL (M = 2..32: the AR stacks at best-of-4 on GPUs without
	 * subgroups, or q8Mode baseline) on `directF32WGSL`, bit-identical. Default: on for PowerVR only.
	 */
	q8Direct?: boolean;
	/**
	 * Attention over at most 32 keys without a KV cache (the flow decoder's and the feature encoder's
	 * self-attention) on `attnPvSmallWGSL`, which adds the same terms in the same order as
	 * attnPvWGSL without its barriers. A compiler may still reassociate the sum (Metal does), so the
	 * engine checks the bits at load (`attnSmallSelfTest`) and keeps attnPvWGSL where they differ.
	 * Default: on for PowerVR only.
	 */
	attnSmall?: boolean;
	l11Prune?: boolean;
	pipelineSync?: boolean;
}

export interface GpuOptions extends PerfOpts {
	/** Use subgroup reductions when the adapter offers 16- or 32-wide subgroups. Default: true. */
	subgroups?: boolean;
	/** Request timestamp queries (profiling). Default: false. */
	timestamps?: boolean;
}

export function defaultPerfOpts(gpu: Gpu): Required<PerfOpts> {
	const vendor = (gpu.info.vendor ?? '').toLowerCase();
	// Imagination PowerVR (Pixel 10 Pro, D-Series: vendor 'img-tec'). The kernels gated on it were
	// measured only there; every other GPU keeps the kernels it ran before.
	const powervr = vendor.includes('img-tec') || vendor.includes('imagination');
	return {
		vocMode: gpu.f16 ? 'f16_repack' : 'f32_repack',
		q8Mode:
			gpu.sdot && gpu.subgroups && (vendor.includes('arm') || gpu.subgroupSize === 16)
				? 'sdot'
				: gpu.f16 || gpu.subgroups
					? 'f16_sg'
					: 'baseline',
		lowBit: defaultLowBit(vendor),
		q8F16Emu: powervr && gpu.f16 && !gpu.subgroups,
		bf16Direct: powervr,
		q8Direct: powervr,
		attnSmall: powervr,
		l11Prune: true,
		pipelineSync: true
	};
}

/**
 * The direct q4a/q3a kernels need no optional feature and give the same bits as the tiled ones,
 * so this only picks the faster of two equivalent kernels. Measured: ARM Mali-G78 (2-5x faster).
 * Unmeasured vendors get the direct kernels too: they avoid the workgroup-memory staging and
 * barriers that mobile GPUs handle worst.
 */
function defaultLowBit(vendor: string): LowBitMode {
	void vendor;
	return 'direct';
}

/**
 * Fill unset options with `defaultPerfOpts` and downgrade choices the device cannot run to the
 * kernels that actually execute, so the result describes the engine as built: `f16_repack`
 * without `shader-f16` runs `f32_repack`, and `sdot` without packed dot + subgroups runs the
 * `f16_sg` kernels.
 */
export function resolvePerfOpts(gpu: Gpu, opts: PerfOpts = {}): Required<PerfOpts> {
	const d = defaultPerfOpts(gpu);
	const vocMode = opts.vocMode ?? d.vocMode;
	const q8Mode0 = opts.q8Mode ?? d.q8Mode;
	const q8Mode = q8Mode0 === 'sdot' && !(gpu.sdot && gpu.subgroups) ? 'f16_sg' : q8Mode0;
	return {
		vocMode: vocMode === 'f16_repack' && !gpu.f16 ? 'f32_repack' : vocMode,
		q8Mode,
		lowBit: opts.lowBit ?? d.lowBit,
		// q8F16EmuWGSL stands in for q1TiledF16WGSL with f16 math, which only f16_sg runs on a GPU
		// without subgroups.
		q8F16Emu: (opts.q8F16Emu ?? d.q8F16Emu) && gpu.f16 && !gpu.subgroups && q8Mode === 'f16_sg',
		bf16Direct: opts.bf16Direct ?? d.bf16Direct,
		q8Direct: opts.q8Direct ?? d.q8Direct,
		attnSmall: opts.attnSmall ?? d.attnSmall,
		l11Prune: opts.l11Prune ?? d.l11Prune,
		pipelineSync: opts.pipelineSync ?? d.pipelineSync
	};
}

export class Gpu {
	readonly device: GPUDevice;
	readonly subgroups: boolean;
	readonly subgroupSize: number;
	readonly f16: boolean;
	readonly sdot: boolean;
	readonly timestamps: boolean;
	readonly info: GPUAdapterInfo;
	private pipelines = new Map<string, GPUComputePipeline>();
	private owned = new Set<GPUBuffer>();
	private _liveBytes = 0;
	private _peakBytes = 0;
	/**
	 * Keep the GPU instance and adapter reachable for the device's lifetime: with Dawn's Node
	 * bindings, collecting their wrappers tears down the native instance under a live device.
	 */
	private keepAlive: unknown[];

	private constructor(
		device: GPUDevice,
		info: GPUAdapterInfo,
		subgroups: boolean,
		subgroupSize: number,
		f16: boolean,
		sdot: boolean,
		timestamps: boolean,
		keepAlive: unknown[]
	) {
		this.keepAlive = keepAlive;
		this.device = device;
		this.info = info;
		this.subgroups = subgroups;
		this.subgroupSize = subgroupSize;
		this.f16 = f16;
		this.sdot = sdot;
		this.timestamps = timestamps;
	}

	static async create(gpu: GPU, opts: GpuOptions = {}): Promise<Gpu> {
		const adapter = await gpu.requestAdapter({ powerPreference: 'high-performance' });
		if (!adapter) throw new Error('WebGPU is available but no GPU adapter was found.');
		const info = adapter.info as GPUAdapterInfo & { subgroupMinSize?: number; subgroupMaxSize?: number };
		const want = opts.subgroups ?? true;
		const minSg = info.subgroupMinSize ?? 0;
		const maxSg = info.subgroupMaxSize ?? 0;
		const sgSize = minSg === maxSg && (minSg === 16 || minSg === 32) ? minSg : 0;
		const sgOk = want && adapter.features.has('subgroups') && sgSize > 0;
		const f16Ok = adapter.features.has('shader-f16');
		const sdotOk = !!gpu.wgslLanguageFeatures?.has('packed_4x8_integer_dot_product');
		const tsOk = !!opts.timestamps && adapter.features.has('timestamp-query');
		const features: GPUFeatureName[] = [];
		if (f16Ok) features.push('shader-f16');
		if (sgOk) features.push('subgroups' as GPUFeatureName);
		if (tsOk) features.push('timestamp-query');
		const L = adapter.limits;
		const device = await adapter.requestDevice({
			requiredFeatures: features,
			requiredLimits: {
				maxBufferSize: L.maxBufferSize,
				maxStorageBufferBindingSize: L.maxStorageBufferBindingSize,
				maxComputeWorkgroupStorageSize: L.maxComputeWorkgroupStorageSize,
				maxStorageBuffersPerShaderStage: L.maxStorageBuffersPerShaderStage,
				maxComputeInvocationsPerWorkgroup: Math.min(1024, L.maxComputeInvocationsPerWorkgroup),
				maxComputeWorkgroupSizeX: Math.min(1024, L.maxComputeWorkgroupSizeX)
			}
		});
		device.lost.then((e) => {
			if (e.reason !== 'destroyed') console.error('WebGPU device lost:', e.message);
		});
		return new Gpu(device, info, sgOk, sgOk ? sgSize : 0, f16Ok, sdotOk, tsOk, [gpu, adapter]);
	}

	pipeline(code: string, label = 'kernel'): GPUComputePipeline {
		let p = this.pipelines.get(code);
		if (!p) {
			const module = this.device.createShaderModule({ code, label });
			p = this.device.createComputePipeline({ layout: 'auto', compute: { module, entryPoint: 'main' }, label });
			this.pipelines.set(code, p);
		}
		return p;
	}

	buffer(bytes: number, label = 'buf', extra = 0): GPUBuffer {
		const size = Math.max(16, Math.ceil(bytes / 16) * 16);
		const b = this.device.createBuffer({
			size,
			usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC | GPUBufferUsage.COPY_DST | extra,
			label
		});
		this.owned.add(b);
		this._liveBytes += b.size;
		if (this._liveBytes > this._peakBytes) this._peakBytes = this._liveBytes;
		return b;
	}

	/** Destroy an owned buffer immediately and drop it from the tracking set. */
	release(b: GPUBuffer): void {
		if (this.owned.delete(b)) {
			this._liveBytes = Math.max(0, this._liveBytes - b.size);
		}
		b.destroy();
	}

	get liveBytes(): number {
		return this._liveBytes;
	}

	get peakBytes(): number {
		return this._peakBytes;
	}

	resetPeak(): void {
		this._peakBytes = this._liveBytes;
	}

	memStats(): { liveBytes: number; peakBytes: number } {
		return { liveBytes: this._liveBytes, peakBytes: this._peakBytes };
	}

	trackExternal(bytes: number): void {
		this._liveBytes = Math.max(0, this._liveBytes + bytes);
		if (this._liveBytes > this._peakBytes) this._peakBytes = this._liveBytes;
	}

	untrackExternal(bytes: number): void {
		this._liveBytes = Math.max(0, this._liveBytes - bytes);
	}

	/** f32 storage buffer with room for `n` floats. */
	f32(n: number, label = 'f32'): GPUBuffer {
		return this.buffer(n * 4, label);
	}

	upload(data: ArrayBufferView, label = 'upload'): GPUBuffer {
		const b = this.buffer(data.byteLength, label);
		this.write(b, 0, data);
		return b;
	}

	write(buf: BufRef, offsetBytes: number, data: ArrayBufferView): void {
		// writeBuffer needs a 4-byte multiple; pad the tail if necessary.
		let bytes = new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
		if (bytes.byteLength % 4 !== 0) {
			const padded = new Uint8Array(Math.ceil(bytes.byteLength / 4) * 4);
			padded.set(bytes);
			bytes = padded;
		}
		this.device.queue.writeBuffer(refBuffer(buf), refOffset(buf) + offsetBytes, bytes);
	}

	async read(buf: GPUBuffer, bytes = buf.size, offset = 0): Promise<ArrayBuffer> {
		const staging = this.device.createBuffer({
			size: Math.ceil(bytes / 4) * 4,
			usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST
		});
		let mapped = false;
		try {
			const enc = this.device.createCommandEncoder();
			enc.copyBufferToBuffer(buf, offset, staging, 0, staging.size);
			this.device.queue.submit([enc.finish()]);
			await staging.mapAsync(GPUMapMode.READ);
			mapped = true;
			return staging.getMappedRange().slice(0, bytes);
		} finally {
			if (mapped) staging.unmap();
			staging.destroy();
		}
	}

	async readF32(buf: GPUBuffer, n: number, offset = 0): Promise<Float32Array> {
		return new Float32Array(await this.read(buf, n * 4, offset * 4));
	}

	bind(pipeline: GPUComputePipeline, entries: (GPUBuffer | GPUBufferBinding)[], label = ''): GPUBindGroup {
		return this.device.createBindGroup({
			layout: pipeline.getBindGroupLayout(0),
			entries: entries.map((e, i) => ({
				binding: i,
				resource: 'buffer' in e ? e : { buffer: e }
			})),
			label
		});
	}

	destroy(): void {
		for (const b of this.owned) b.destroy();
		this.owned.clear();
		this._liveBytes = 0;
		this.device.destroy();
	}
}

/**
 * Packs long-lived buffers (weights) into shared 8 MiB "slab" buffers.
 *
 * Dawn's Vulkan backend sub-allocates every buffer smaller than 4 MiB from a buddy allocator.
 * That rounds each one up to a power of two (a 2.1 MiB weight occupies 4 MiB; measured on a
 * Mali-G57), and the blocks of freed buffers stay with the device for reuse. Slabs are 8 MiB, so
 * Dawn gives each its own exact allocation, and items sit back to back in them at 256-byte
 * aligned offsets (the binding-offset alignment). Items of 4 MiB or more get their own buffer as
 * before. An item's bytes and its binding size are the same as with a buffer of its own; only
 * where the bytes live changes, so kernels compute exactly the same thing.
 *
 * Items are never freed one at a time: slabs belong to the Gpu and go with Gpu.destroy().
 */
export class SlabPool {
	static readonly SLAB = 8 * 1024 * 1024;
	/** Dawn's Vulkan backend gives buffers of at least this size their own allocation. */
	static readonly DEDICATED = 4 * 1024 * 1024;
	private gpu: Gpu;
	private label: string;
	private slabs: { buf: GPUBuffer; used: number }[] = [];

	constructor(gpu: Gpu, label = 'slab') {
		this.gpu = gpu;
		this.label = label;
	}

	alloc(bytes: number, label = 'buf'): BufRef {
		const size = Math.max(16, Math.ceil(bytes / 16) * 16);
		if (size >= SlabPool.DEDICATED) return this.gpu.buffer(size, label);
		// 256-byte items measured no slower than 64 KiB-aligned ones on a Mali-G57.
		const align = Math.max(16, this.gpu.device.limits.minStorageBufferOffsetAlignment ?? 256);
		const at = (s: { used: number }) => Math.ceil(s.used / align) * align;
		let slab = this.slabs.find((s) => at(s) + size <= s.buf.size);
		if (!slab) {
			slab = { buf: this.gpu.buffer(SlabPool.SLAB, `${this.label}${this.slabs.length}`), used: 0 };
			this.slabs.push(slab);
		}
		const offset = at(slab);
		slab.used = offset + size;
		return { buffer: slab.buf, offset, size };
	}
}

/**
 * Load-time staging (weights uploaded only to be repacked or quantised on the GPU) below Dawn's
 * sub-allocation threshold, placed back to back in one 8 MiB buffer.
 *
 * As separate buffers these would be sub-allocated, and Dawn keeps freed sub-allocation blocks
 * for the rest of the device's life, so the staging high-water mark stayed resident after loading.
 * The ring is one exact allocation that goes back to the system when released. A group of items
 * read by one program must fit without wrapping: call `fits` first and drain (wait for the queue,
 * then `reset`) when it does not. Items of 4 MiB or more do not belong here.
 *
 * Only data the GPU reads goes here (filled with writeBuffer). A dispatch that read one item and
 * wrote another would bind this buffer read-only and writable at once, which WebGPU rejects.
 */
export class StagingRing {
	static readonly SIZE = 8 * 1024 * 1024;
	private gpu: Gpu;
	private buf: GPUBuffer | null = null;
	private used = 0;

	constructor(gpu: Gpu) {
		this.gpu = gpu;
	}

	private align(): number {
		return Math.max(16, this.gpu.device.limits.minStorageBufferOffsetAlignment ?? 256);
	}

	/** True when an upload of `bytes` should get its own buffer instead (Dawn allocates those exactly). */
	static dedicated(bytes: number): boolean {
		return Math.max(16, Math.ceil(bytes / 16) * 16) >= SlabPool.DEDICATED;
	}

	/** True when items of these sizes (dedicated ones skipped) fit after the current contents. */
	fits(sizes: number[]): boolean {
		const a = this.align();
		let at = this.used;
		for (const s of sizes) {
			if (StagingRing.dedicated(s)) continue;
			at = Math.ceil(at / a) * a + Math.max(16, Math.ceil(s / 16) * 16);
		}
		return at <= StagingRing.SIZE;
	}

	alloc(bytes: number): GPUBufferBinding {
		const size = Math.max(16, Math.ceil(bytes / 16) * 16);
		const offset = Math.ceil(this.used / this.align()) * this.align();
		if (offset + size > StagingRing.SIZE) throw new Error('staging ring overflow: call fits() and drain first');
		if (!this.buf) this.buf = this.gpu.buffer(StagingRing.SIZE, 'staging-ring');
		this.used = offset + size;
		return { buffer: this.buf, offset, size };
	}

	/** Reuse the space. Only once no queued or recorded work still reads the contents. */
	reset(): void {
		this.used = 0;
	}

	release(): void {
		if (this.buf) this.gpu.release(this.buf);
		this.buf = null;
		this.used = 0;
	}
}

/**
 * Bump allocator for small uniform blocks. Every op instance gets its own 256-byte slot, so
 * parameters are written once when a program is built and never touched again.
 */
export class UniformArena {
	private device: GPUDevice;
	private gpu: Gpu | null;
	private chunks: { buf: GPUBuffer; used: number }[] = [];
	private static CHUNK = 256 * 1024;

	constructor(deviceOrGpu: Gpu | GPUDevice, gpu?: Gpu) {
		if (deviceOrGpu instanceof Gpu) {
			this.gpu = deviceOrGpu;
			this.device = deviceOrGpu.device;
		} else {
			this.device = deviceOrGpu;
			this.gpu = gpu ?? null;
		}
	}

	alloc(words: (number | { f: number })[]): GPUBufferBinding {
		const data = new ArrayBuffer(Math.max(16, Math.ceil((words.length * 4) / 16) * 16));
		const u = new Uint32Array(data);
		const f = new Float32Array(data);
		words.forEach((w, i) => {
			if (typeof w === 'number') u[i] = w >>> 0;
			else f[i] = w.f;
		});
		let chunk = this.chunks[this.chunks.length - 1];
		if (!chunk || chunk.used + 256 > UniformArena.CHUNK) {
			const buf = this.device.createBuffer({
				size: UniformArena.CHUNK,
				usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
				label: 'uniform-arena'
			});
			this.gpu?.trackExternal(buf.size ?? UniformArena.CHUNK);
			chunk = { buf, used: 0 };
			this.chunks.push(chunk);
		}
		const offset = chunk.used;
		chunk.used += 256;
		this.device.queue.writeBuffer(chunk.buf, offset, data);
		return { buffer: chunk.buf, offset, size: data.byteLength };
	}

	destroy(): void {
		for (const c of this.chunks) {
			c.buf.destroy();
			this.gpu?.untrackExternal(c.buf.size ?? UniformArena.CHUNK);
		}
		this.chunks = [];
	}
}

/** A recorded list of dispatches that can be encoded into a compute pass any number of times. */
export class Program {
	readonly ops: Dispatch[] = [];

	push(d: Dispatch): void {
		this.ops.push(d);
	}

	append(other: Program): void {
		for (const d of other.ops) this.ops.push(d);
	}

	encode(pass: GPUComputePassEncoder): void {
		let last: GPUComputePipeline | null = null;
		for (const d of this.ops) {
			if (d.pipeline !== last) {
				pass.setPipeline(d.pipeline);
				last = d.pipeline;
			}
			pass.setBindGroup(0, d.bindGroup);
			pass.dispatchWorkgroups(d.grid[0], d.grid[1], d.grid[2]);
		}
	}

	/** Run on its own and wait for the GPU to finish. */
	async run(gpu: Gpu): Promise<void> {
		const enc = gpu.device.createCommandEncoder();
		const pass = enc.beginComputePass();
		this.encode(pass);
		pass.end();
		gpu.device.queue.submit([enc.finish()]);
		await gpu.device.queue.onSubmittedWorkDone();
	}
}

/** Where a 2-D f32 matrix lives: buffer, element offset of row 0, and row stride (elements). */
export interface View {
	buf: GPUBuffer;
	off: number;
	stride: number;
}

export const view = (buf: GPUBuffer, stride: number, off = 0): View => ({ buf, off, stride });
export const rows = (v: View, r: number): View => ({ buf: v.buf, off: v.off + r * v.stride, stride: v.stride });
export const cols = (v: View, c: number): View => ({ buf: v.buf, off: v.off + c, stride: v.stride });
