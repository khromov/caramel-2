<script lang="ts">
	import { onDestroy, onMount } from 'svelte';
	import { loadEngine, isCached, clearCache, TOTAL_BYTES, type HubProgress } from '../lib/caramel/hub';
	import type { CaramelEngine, SpeakStats } from '../lib/caramel/engine';
	import { STYLES, VOICES, type Style } from '../lib/caramel/text';
	import { masterAudio } from '../lib/caramel/master';
	import { encodeWav } from '../lib/caramel/wav';
	import { StreamPlayer } from '../lib/player';

	type Format = 'bf16' | 'q8';
	interface Take {
		id: number;
		text: string;
		voice: string;
		style: Style;
		seed: number;
		steps: number;
		format: Format;
		url: string;
		stats: SpeakStats;
		underruns: number;
	}

	const FORMATS: Record<Format, { label: string; note: string }> = {
		bf16: { label: 'Reference (bf16)', note: 'Same audio as caramel.py with float32 math. About 2 GB of GPU memory.' },
		q8: { label: 'Fast (int8)', note: 'Weights quantised to 8 bits on load: a bit faster, about 1 GB of GPU memory, very close takes.' }
	};

	let hasWebGPU = $state(true);
	let cached = $state(false);
	let format = $state<Format>('bf16');
	let status = $state<'idle' | 'loading' | 'ready' | 'speaking' | 'error'>('idle');
	let progress = $state<HubProgress | null>(null);
	let error = $state('');
	let engine: CaramelEngine | null = null;
	let loadedFormat = $state<Format | null>(null);
	let gpuName = $state('');

	let text = $state("Hey, um... I'm Caramel. This is actually my voice.");
	let voice = $state<string>(VOICES[0]);
	let style = $state<Style>('normal');
	let steps = $state(7);
	let seed = $state(697);
	let streamPlayback = $state(true);
	let live = $state<{ seconds: number; firstAudioMs: number } | null>(null);
	let takes = $state<Take[]>([]);
	let abort: AbortController | null = null;
	let player: StreamPlayer | null = null;
	let nextId = 1;

	onMount(async () => {
		hasWebGPU = 'gpu' in navigator;
		cached = await isCached();
	});

	onDestroy(() => {
		abort?.abort();
		player?.stop();
		engine?.destroy();
		for (const t of takes) URL.revokeObjectURL(t.url);
	});

	const gb = (b: number) => (b / 1e9).toFixed(2);

	async function load() {
		error = '';
		status = 'loading';
		progress = { phase: 'download', loaded: 0, total: TOTAL_BYTES };
		try {
			engine?.destroy();
			engine = null;
			engine = await loadEngine({ format, onProgress: (p) => (progress = p) });
			engine.gpu.device.lost.then((info) => {
				if (info.reason === 'destroyed') return;
				error = `The GPU device was lost (${info.message}). Load the model again.`;
				status = 'error';
				engine = null;
				loadedFormat = null;
			});
			loadedFormat = format;
			gpuName = [engine.gpu.info.vendor, engine.gpu.info.architecture].filter(Boolean).join(' ');
			cached = true;
			status = 'ready';
		} catch (e) {
			error = e instanceof Error ? e.message : String(e);
			status = 'error';
		} finally {
			progress = null;
		}
	}

	async function speak() {
		if (!engine || status === 'speaking') return;
		error = '';
		status = 'speaking';
		abort = new AbortController();
		player ??= new StreamPlayer();
		await player.resume();
		player.reset();
		const req = { text, voice, style, seed, steps, signal: abort.signal };
		const chunks: Float32Array[] = [];
		let stats: SpeakStats | null = null;
		live = { seconds: 0, firstAudioMs: 0 };
		try {
			for await (const ev of engine.stream(req)) {
				if (ev.type === 'audio') {
					chunks.push(ev.samples);
					if (streamPlayback) player.push(ev.samples);
					live = { seconds: live!.seconds + ev.samples.length / 48000, firstAudioMs: live!.firstAudioMs };
				} else stats = ev.stats;
			}
			const raw = new Float32Array(chunks.reduce((a, c) => a + c.length, 0));
			let o = 0;
			for (const c of chunks) {
				raw.set(c, o);
				o += c.length;
			}
			// Files get caramel.py's mastering (high-pass, presence, -16 LUFS, limiter).
			const wav = encodeWav(masterAudio(raw), 48000);
			const url = URL.createObjectURL(new Blob([wav as Uint8Array<ArrayBuffer>], { type: 'audio/wav' }));
			if (!streamPlayback && !abort.signal.aborted) player.push(masterAudio(raw));
			takes = [
				{ id: nextId++, text, voice, style, seed, steps, format: loadedFormat!, url, stats: stats!, underruns: player.underruns },
				...takes
			];
		} catch (e) {
			error = e instanceof Error ? e.message : String(e);
		} finally {
			live = null;
			abort = null;
			if (status === 'speaking') status = 'ready';
		}
	}

	function stop() {
		abort?.abort();
		player?.stop();
	}

	async function forget() {
		engine?.destroy();
		engine = null;
		loadedFormat = null;
		status = 'idle';
		await clearCache();
		cached = await isCached();
	}

	const rtf = (s: SpeakStats) => s.msPerPatch / 160;
	const fileName = (t: Take) => `${t.voice}_${t.style}_${t.seed}.wav`;
	const keydown = (e: KeyboardEvent) => {
		if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') speak();
	};
</script>

<svelte:head>
	<title>Caramel-2 · WebGPU</title>
</svelte:head>

<main>
	<header>
		<h1>Caramel-2</h1>
		<p class="sub">Text to speech that runs on your GPU, in this tab, with WebGPU.</p>
	</header>

	{#if !hasWebGPU}
		<p class="err">This browser has no WebGPU. Try a recent Chrome or Edge on a desktop.</p>
	{:else}
		<section>
			<h2>Model</h2>
			<div class="row">
				<label>
					Weights
					<select bind:value={format} disabled={status === 'loading' || status === 'speaking'}>
						{#each Object.entries(FORMATS) as [k, f] (k)}
							<option value={k}>{f.label}</option>
						{/each}
					</select>
				</label>
				<button onclick={load} disabled={status === 'loading' || status === 'speaking' || loadedFormat === format}>
					{loadedFormat ? (loadedFormat === format ? 'Loaded' : 'Switch') : cached ? 'Load' : `Download ${gb(TOTAL_BYTES)} GB and load`}
				</button>
			</div>
			<p class="note">{FORMATS[format].note}</p>
			{#if progress}
				<div class="progress" role="progressbar" aria-valuenow={Math.round((100 * progress.loaded) / progress.total)}>
					<div style="width: {(100 * progress.loaded) / progress.total}%"></div>
				</div>
				<p class="note">
					{progress.phase === 'download'
						? `Fetching from Hugging Face (cached after the first time): ${gb(progress.loaded)} / ${gb(progress.total)} GB`
						: `Uploading to the GPU: ${gb(progress.loaded)} / ${gb(progress.total)} GB`}
				</p>
			{:else if loadedFormat}
				<p class="note ok">Ready: {FORMATS[loadedFormat].label}{gpuName ? ` on ${gpuName}` : ''}.</p>
			{:else if cached}
				<p class="note">The model files are already in this browser's storage. <button class="link" onclick={forget}>Remove them</button></p>
			{/if}
		</section>

		<section>
			<h2>Speak</h2>
			<textarea bind:value={text} rows="4" onkeydown={keydown} placeholder="Type something to say"></textarea>
			<p class="note">
				Write hesitations the way people say them ("um,", "I... I think"). Pauses: <code>&lt;p:200&gt;</code>
				<code>&lt;p:500&gt;</code> <code>&lt;p:900&gt;</code>. Short lines work best.
			</p>
			<div class="row">
				<label>
					Voice
					<select bind:value={voice}>
						{#each VOICES as v (v)}<option value={v}>{v.replace('caramel-2-', '')}</option>{/each}
					</select>
				</label>
				<label>
					Tone
					<select bind:value={style}>
						{#each Object.keys(STYLES) as s (s)}<option value={s}>{s}</option>{/each}
					</select>
				</label>
				<label>
					Steps
					<select bind:value={steps}>
						<option value={7}>7: fast (caramel.py streaming)</option>
						<option value={16}>16: best (caramel.py files)</option>
					</select>
				</label>
				<label>
					Seed
					<input type="number" min="0" step="1" bind:value={seed} />
				</label>
			</div>
			<div class="row">
				<label class="check"><input type="checkbox" bind:checked={streamPlayback} /> Play while it is being made</label>
			</div>
			<div class="row">
				{#if status === 'speaking'}
					<button class="primary" onclick={stop}>Stop</button>
				{:else}
					<button class="primary" onclick={speak} disabled={status !== 'ready' || !text.trim()}>Speak</button>
				{/if}
				<button onclick={() => (seed = Math.floor(Math.random() * 100000))} disabled={status === 'speaking'}>New take</button>
				{#if live}
					<span class="note">Making audio… {live.seconds.toFixed(2)} s so far</span>
				{:else if status !== 'ready' && status !== 'speaking'}
					<span class="note">Load the model first.</span>
				{/if}
			</div>
		</section>

		{#if error}<p class="err">{error}</p>{/if}

		{#if takes.length}
			<section>
				<h2>Takes</h2>
				<ol class="takes">
					{#each takes as t (t.id)}
						<li>
							<p class="line">{t.text}</p>
							<p class="meta">
								{t.voice.replace('caramel-2-', '')} · {t.style} · seed {t.seed} · {t.steps} steps · {t.format}
							</p>
							<audio controls src={t.url}></audio>
							<p class="meta">
								{t.stats.seconds.toFixed(2)} s of audio in {(t.stats.totalMs / 1000).toFixed(2)} s · first sound after
								{(t.stats.firstAudioMs / 1000).toFixed(2)} s · {t.stats.msPerPatch.toFixed(0)} ms per 160 ms patch
								({rtf(t.stats) <= 1 ? `${(1 / rtf(t.stats)).toFixed(1)}× faster than real time` : `${rtf(t.stats).toFixed(1)}× slower than real time`})
								{#if !t.stats.stopped}· hit the length cap{/if}
								· <a href={t.url} download={fileName(t)}>Download WAV</a>
							</p>
						</li>
					{/each}
				</ol>
			</section>
		{/if}
	{/if}

	<footer>
		<a href="https://github.com/naklecha/caramel-2">Caramel-2</a> by <a href="https://cloudy.so">Cloudy</a>,
		Apache 2.0, distilled from VoxCPM2 by OpenBMB. Weights load from
		<a href="https://huggingface.co/naklecha/caramel-2">Hugging Face</a> and everything runs locally.
	</footer>
</main>

<style>
	:global(html) {
		color-scheme: light dark;
	}
	:global(body) {
		margin: 0;
		font: 15px/1.55 -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, 'Helvetica Neue', Arial, sans-serif;
		background: light-dark(#fff, #111418);
		color: light-dark(#1d1f21, #e6e8eb);
	}
	main {
		max-width: 760px;
		margin: 0 auto;
		padding: 32px 20px 64px;
	}
	h1 {
		font: 400 2.2rem/1.2 Georgia, 'Times New Roman', serif;
		margin: 0;
	}
	h2 {
		font: 400 1.25rem/1.3 Georgia, 'Times New Roman', serif;
		margin: 0 0 10px;
		padding-bottom: 4px;
		border-bottom: 1px solid light-dark(#c8ccd1, #3a3d42);
	}
	.sub {
		margin: 4px 0 24px;
		color: light-dark(#54595d, #a2a9b1);
	}
	section {
		margin: 0 0 28px;
	}
	.row {
		display: flex;
		flex-wrap: wrap;
		gap: 10px 14px;
		align-items: end;
		margin: 8px 0;
	}
	label {
		display: flex;
		flex-direction: column;
		font-size: 0.85rem;
		color: light-dark(#54595d, #a2a9b1);
		gap: 3px;
	}
	label.check {
		flex-direction: row;
		align-items: center;
		gap: 6px;
	}
	select,
	input[type='number'],
	textarea,
	button {
		font: inherit;
		color: inherit;
		background: light-dark(#fff, #1b1f24);
		border: 1px solid light-dark(#a2a9b1, #4a4f55);
		border-radius: 4px;
		padding: 5px 9px;
	}
	input[type='number'] {
		width: 7em;
	}
	select,
	input[type='number'] {
		height: 32px;
		box-sizing: border-box;
	}
	textarea {
		width: 100%;
		box-sizing: border-box;
		resize: vertical;
	}
	button {
		cursor: pointer;
		background: light-dark(#f8f9fa, #23272d);
	}
	button:disabled {
		opacity: 0.5;
		cursor: default;
	}
	button.primary {
		background: #3366cc;
		border-color: #3366cc;
		color: #fff;
		min-width: 6em;
	}
	button.link {
		border: 0;
		padding: 0;
		background: none;
		color: light-dark(#3366cc, #88a3e8);
		text-decoration: underline;
	}
	.note {
		font-size: 0.85rem;
		color: light-dark(#54595d, #a2a9b1);
		margin: 6px 0;
	}
	.ok {
		color: light-dark(#14866d, #4fc3a1);
	}
	.err {
		color: light-dark(#b32424, #fd7865);
	}
	.progress {
		height: 6px;
		background: light-dark(#eaecf0, #2a2e33);
		border-radius: 3px;
		overflow: hidden;
	}
	.progress div {
		height: 100%;
		background: #3366cc;
		transition: width 0.2s;
	}
	.takes {
		list-style: none;
		padding: 0;
		margin: 0;
	}
	.takes li {
		padding: 10px 0;
		border-bottom: 1px solid light-dark(#eaecf0, #2a2e33);
	}
	.line {
		margin: 0 0 2px;
	}
	.meta {
		margin: 2px 0;
		font-size: 0.8rem;
		color: light-dark(#54595d, #a2a9b1);
	}
	audio {
		width: 100%;
		margin: 4px 0;
	}
	code {
		font-size: 0.85em;
	}
	footer {
		margin-top: 40px;
		font-size: 0.8rem;
		color: light-dark(#54595d, #a2a9b1);
	}
	a {
		color: light-dark(#3366cc, #88a3e8);
	}
</style>
