/**
 * Minimal WebGPU plumbing: device setup, buffers, a pipeline cache, a uniform arena and a
 * dispatch recorder. Every op in the runtime is a pre-built {pipeline, bind group, grid}
 * triple, so a generation step is just a replay of recorded dispatches.
 */

export type Grid = [number, number, number];

export interface Dispatch {
	pipeline: GPUComputePipeline;
	bindGroup: GPUBindGroup;
	grid: Grid;
	label: string;
}

export interface GpuOptions {
	/** Use subgroup reductions when the adapter offers 32-wide subgroups. Default: true. */
	subgroups?: boolean;
	/** Request timestamp queries (profiling). Default: false. */
	timestamps?: boolean;
}

export class Gpu {
	readonly device: GPUDevice;
	readonly subgroups: boolean;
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
		timestamps: boolean,
		keepAlive: unknown[]
	) {
		this.keepAlive = keepAlive;
		this.device = device;
		this.info = info;
		this.subgroups = subgroups;
		this.timestamps = timestamps;
	}

	static async create(gpu: GPU, opts: GpuOptions = {}): Promise<Gpu> {
		const adapter = await gpu.requestAdapter({ powerPreference: 'high-performance' });
		if (!adapter) throw new Error('WebGPU is available but no GPU adapter was found.');
		const info = adapter.info;
		const want = opts.subgroups ?? true;
		const sgOk =
			want &&
			adapter.features.has('subgroups') &&
			// Reductions assume one 32-lane subgroup per row group.
			(info as GPUAdapterInfo & { subgroupMinSize?: number }).subgroupMinSize === 32 &&
			(info as GPUAdapterInfo & { subgroupMaxSize?: number }).subgroupMaxSize === 32;
		const tsOk = !!opts.timestamps && adapter.features.has('timestamp-query');
		const features: GPUFeatureName[] = [];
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
		return new Gpu(device, info, sgOk, tsOk, [gpu, adapter]);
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

	write(buf: GPUBuffer, offsetBytes: number, data: ArrayBufferView): void {
		// writeBuffer needs a 4-byte multiple; pad the tail if necessary.
		let bytes = new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
		if (bytes.byteLength % 4 !== 0) {
			const padded = new Uint8Array(Math.ceil(bytes.byteLength / 4) * 4);
			padded.set(bytes);
			bytes = padded;
		}
		this.device.queue.writeBuffer(buf, offsetBytes, bytes);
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
