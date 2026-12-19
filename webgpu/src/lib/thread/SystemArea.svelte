<!--
  Caramel's own messages about the voice: first run (format choice as option cards inside the
  thread), download progress with speed/ETA and Cancel, loading, ready, no WebGPU, and errors.
  variant: 'thread' (the Solo thread), 'pill' (top of other threads), 'bottom' (errors, any thread).
-->
<script lang="ts">
	import { asset } from '$app/paths';
	import { EXAMPLES } from '../app/examples';
	import { FORMAT_ORDER, FORMATS, LOW_MEMORY_NOTE } from '../app/studio.svelte';
	import type { EnginePhase, ThreadApp } from './thread.svelte';
	import FormatGlyph from './FormatGlyph.svelte';
	import Icon from './Icon.svelte';
	import ToneGlyph from './ToneGlyph.svelte';
	import { eta, formatBytes, toneName, VOICE_LABEL } from './util';

	let { app, phase, variant }: { app: ThreadApp; phase: EnginePhase; variant: 'thread' | 'pill' | 'bottom' } = $props();
	const s = $derived(app.s);
	const p = $derived(s.progress);
	const pct = $derived(p ? Math.floor((100 * p.loaded) / Math.max(1, p.total)) : 0);
	const fmtLabel = $derived(`${FORMATS[s.loadedFormat ?? s.format].short} · ${FORMATS[s.loadedFormat ?? s.format].tag}`);
	const kept = $derived(s.cached[s.format]);
</script>

{#snippet cards(compact: boolean)}
	<!-- The device default (studio.recommended: int8 unless memory is low) is preselected; every format is selectable below. -->
	{@const f = s.format}
	{@const left = s.downloadBytes(f)}
	{@const total = s.totalBytes(f)}
	<div class="cards" class:compact role="group" aria-label="Download the voice">
		<button class="card rec" onclick={() => s.load(f)} disabled={phase === 'unsupported'}>
			<span class="top">
				<span class="name">Caramel-2 voice</span>
				<span class="kind mono"><FormatGlyph id={f} size={13} /> {FORMATS[f].short} · {FORMATS[f].tag}{f === s.recommended ? ' · Recommended' : ''}</span>
			</span>
			<span class="size mono">{formatBytes(left || total)}{#if left > 0 && left < total}<small> left of {formatBytes(total)}</small>{:else if left === 0}<small> · in this browser</small>{/if}</span>
			{#if !compact}<span class="note">{FORMATS[f].desc}</span>{/if}
			<span class="go">{left === 0 ? 'Load' : 'Download'} · {FORMATS[f].gpu} GPU <Icon name="chevR" size={14} /></span>
		</button>
	</div>
	{#if phase !== 'unsupported'}
		<div class="fmt-pick" role="radiogroup" aria-label="Weight precision">
			{#each FORMAT_ORDER as opt (opt)}
				{@const info = FORMATS[opt]}
				{@const cachedHere = s.downloadBytes(opt) === 0}
				<button
					type="button"
					class="fmt-pill"
					class:on={s.format === opt}
					role="radio"
					aria-checked={s.format === opt}
					onclick={() => (s.format = opt)}
				>
					<span class="fp-name"><FormatGlyph id={opt} size={15} /> {info.short} <span class="fp-tag mono">{info.tag}</span></span>
					<span class="fp-desc">{info.desc}</span>
					<span class="fp-meta mono" title="{formatBytes(s.totalBytes(opt))} download · about {info.gpu.replace('~', '')} of GPU memory once loaded"
						><span>{cachedHere ? 'cached' : formatBytes(s.totalBytes(opt))}</span> · <span>GPU {info.gpu}</span></span
					>
				</button>
			{/each}
		</div>
	{/if}
{/snippet}

{#snippet bar()}
	<div class="bar" role="progressbar" aria-label="Voice download" aria-valuemin="0" aria-valuemax="100" aria-valuenow={pct}>
		<span style="width: {pct}%"></span>
	</div>
	<p class="stats mono">
		<strong>{pct} %</strong> · {formatBytes(p?.loaded ?? 0)} of {formatBytes(p?.total ?? 0)}{#if app.rate > 0}
			· {(app.rate / 1e6).toFixed(0)} MB/s · {eta(app.etaSec)}{/if}
	</p>
{/snippet}

{#snippet examples()}
	{@const activeId = app.playingExampleId()}
	{@const activeEx = activeId ? EXAMPLES.find((e) => e.id === activeId) : null}
	<div class="examples">
		<span class="ex-head">Examples</span>
		<div class="ex-pills" role="group" aria-label="Pre-rendered example phrases">
			{#each EXAMPLES as ex (ex.id)}
				{@const playing = activeId === ex.id}
				{@const loading = app.exampleLoading === ex.id}
				{@const prog = app.exampleProgress(ex.id) ?? 0}
				{@const cleanText = ex.text.replace(/<p:\d+>/g, '…')}
				<button
					type="button"
					class="ex-pill {ex.voice === 'female' ? 'she' : 'he'}"
					class:playing
					class:loading
					style="--prog: {playing ? prog * 100 : 0}%"
					aria-pressed={playing}
					aria-label="{playing ? 'Stop' : 'Play'} example ({VOICE_LABEL[ex.voice]}, {toneName({ id: ex.tone })}): {cleanText}"
					title="{cleanText} ({VOICE_LABEL[ex.voice]} · {toneName({ id: ex.tone })})"
					onclick={() => app.playExample(ex, asset(ex.file))}
				>
					<span class="ex-fill" aria-hidden="true"></span>
					<span class="ex-ico" aria-hidden="true">
						{#if loading}
							<span class="ex-spin"></span>
						{:else}
							<Icon name={playing ? 'stop' : 'play'} size={10} />
						{/if}
					</span>
					<span class="ex-lbl">{ex.label}</span>
					{#if ex.tone !== 'normal'}
						<span class="ex-tone" style="--tc: var(--t-{ex.tone})" aria-hidden="true">
							<ToneGlyph id={ex.tone} size={11} />
						</span>
					{/if}
				</button>
			{/each}
		</div>
		{#if activeEx}
			<p class="ex-quote">“{activeEx.text.replace(/<p:\d+>/g, '…')}”</p>
		{/if}
	</div>
{/snippet}

{#if variant === 'thread'}
	<div class="sys">
		<div class="line">
			<span class="cav" aria-hidden="true"><Icon name="wave" size={16} stroke={2.2} /></span>
			<div class="stack">
				<span class="who">Caramel</span>
				{#if phase === 'unsupported'}
					<div class="msg error">
						I can't reach a GPU in this browser. Caramel-2 needs <strong>WebGPU</strong> (desktop Chrome or Edge).
						<span class="sub">The Library chats and Script view still work, so you can write and read along.</span>
					</div>
					<div class="msg">{@render examples()}</div>
				{:else if phase !== 'ready' || app.downloaded}
					<div class="msg">
						<span>This page lets you generate text to speech with the Caramel-2 model, right here in the browser with WebGPU. First I need to download the voice weights. It happens once.</span>
						{@render examples()}
					</div>
				{/if}

				{#if phase === 'first-run'}
					<div class="msg wide">
						<span class="ask">Download the voice to get started.</span>
						{@render cards(false)}
						<span class="fine"><Icon name="lock" size={13} /> Downloads once and stays in this browser. Nothing you type or hear is uploaded.</span>
						{#if s.lowMemory}<span class="fine"><Icon name="info" size={13} /> {LOW_MEMORY_NOTE}</span>{/if}
					</div>
				{:else if phase === 'download'}
					<div class="msg wide">
						<span class="ask">Downloading my voice ({FORMATS[s.format].short})…</span>
						{@render bar()}
						<div class="row">
							<span class="fine">You can browse and write meanwhile.</span>
							<button class="btn" onclick={() => s.cancelLoad()}>Cancel</button>
						</div>
					</div>
				{:else if phase === 'gpu' || phase === 'cache'}
					<div class="msg wide">
						<span class="ask">{phase === 'cache' ? 'Loading my voice from this browser…' : 'Downloaded. Waking up on your GPU…'}</span>
						<div class="bar indet" aria-hidden="true"><span></span></div>
						<div class="row">
							<span class="fine">A few seconds.</span>
							<button class="btn" onclick={() => s.cancelLoad()}>Cancel</button>
						</div>
					</div>
				{:else if phase === 'ready'}
					<div class="msg ready">
						Ready. Say something <Icon name="down" size={15} />
						<span class="sub mono">{fmtLabel}{s.gpuName ? ` · ${s.gpuName}` : ''}</span>
						{#if s.lowMemory && s.bestOf === 1}<span class="sub lowmem">{LOW_MEMORY_NOTE}</span>{/if}
					</div>
				{/if}
			</div>
		</div>
	</div>
{:else if variant === 'pill'}
	{#if phase === 'first-run'}
		<div class="pill first" role="status">
			<span class="txt"><Icon name="wave" size={15} /> The voice isn't downloaded yet.</span>
			<span class="pbtns">
				<button class="btn sm primary" onclick={() => s.load(s.format)}>
					Download · {formatBytes(s.downloadBytes(s.format) || s.totalBytes(s.format))}
				</button>
			</span>
		</div>
	{:else if phase === 'download'}
		<div class="pill dl" role="status">
			<span class="txt">Voice is downloading… <span class="mono">{pct} %{#if app.rate > 0} · {(app.rate / 1e6).toFixed(0)} MB/s · {eta(app.etaSec)}{/if}</span></span>
			<button class="btn sm" onclick={() => s.cancelLoad()}>Cancel</button>
			<span class="thin" style="width: {pct}%"></span>
		</div>
	{:else if phase === 'gpu' || phase === 'cache'}
		<div class="pill" role="status"><span class="spin" aria-hidden="true"></span> Loading voice from this browser…</div>
	{:else if phase === 'unsupported'}
		<div class="pill bad" role="status"><Icon name="alert" size={15} /> Voice unavailable in this browser: Caramel-2 needs WebGPU (desktop Chrome or Edge).</div>
	{/if}
{:else if phase === 'lost' || phase === 'load-error'}
	<div class="sys bottom">
		<div class="line">
			<span class="cav" aria-hidden="true"><Icon name="wave" size={16} stroke={2.2} /></span>
			<div class="stack">
				<span class="who">Caramel</span>
				<div class="msg error">
					{#if phase === 'lost'}
						<strong>Lost the GPU.</strong> Your text and takes are safe. Reconnecting reloads the voice from this browser (a few seconds) and finishes any line that was cut off.
						<span class="sub mono">{s.error}</span>
						<button class="btn primary" onclick={() => app.reconnect()}><Icon name="retake" size={15} /> Reconnect</button>
					{:else}
						<strong>The download stopped.</strong> {s.error}
						<span class="sub">{formatBytes(kept)} of {formatBytes(s.totalBytes(s.format))} is saved in this browser, so a retry picks up from there.</span>
						{@const alt = s.format === 'q8' ? 'q4_k_m' : 'q8'}
						<span class="acts">
							<button class="btn primary" onclick={() => s.load()}><Icon name="retake" size={15} /> Retry</button>
							<button class="btn" onclick={() => s.load(alt)}>Try {FORMATS[alt].short} instead</button>
						</span>
					{/if}
				</div>
			</div>
		</div>
	</div>
{/if}

<style>
	.sys {
		padding: 8px 4px 4px;
	}
	.sys.bottom {
		padding-top: 16px;
	}
	.line {
		display: flex;
		align-items: flex-end;
		gap: 8px;
	}
	.cav {
		display: grid;
		place-items: center;
		flex: none;
		width: 32px;
		height: 32px;
		border-radius: 50%;
		background: linear-gradient(140deg, #f3a35f, #c8672c);
		color: #fff;
	}
	.stack {
		display: flex;
		flex-direction: column;
		align-items: flex-start;
		gap: 6px;
		min-width: 0;
		max-width: min(560px, 100%);
	}
	.who {
		margin: 0 12px -2px;
		font-size: 12px;
		font-weight: 600;
		color: var(--caramel-ink);
	}
	.msg {
		display: flex;
		flex-direction: column;
		align-items: flex-start;
		gap: 10px;
		padding: 12px 16px;
		border-radius: 20px;
		background: var(--surface);
		border: 1px solid var(--line);
		box-shadow: var(--shadow-1);
		font-size: 15px;
		line-height: 22px;
	}
	.msg:last-child {
		border-bottom-left-radius: 6px;
	}
	.msg.wide {
		align-self: stretch;
	}
	.msg.error {
		display: block;
		border: 1.5px solid var(--error);
	}
	.msg.error .btn {
		margin-top: 10px;
	}
	.msg.ready {
		flex-direction: row;
		flex-wrap: wrap;
		align-items: center;
		gap: 6px;
		font-weight: 600;
	}
	.sub {
		display: block;
		flex-basis: 100%;
		margin-top: 4px;
		font-size: 12.5px;
		font-weight: 400;
		color: var(--text-2);
	}
	.ask {
		font-weight: 600;
	}
	.lowmem {
		margin-top: 2px;
		color: var(--text-2);
	}
	.fine {
		display: inline-flex;
		align-items: center;
		gap: 6px;
		font-size: 12.5px;
		color: var(--text-2);
	}
	.cards {
		display: grid;
		grid-template-columns: 1fr;
		gap: 10px;
		width: 100%;
	}
	.card {
		display: flex;
		flex-direction: column;
		align-items: flex-start;
		gap: 6px;
		padding: 14px;
		border-radius: 16px;
		border: 1px solid var(--line);
		background: var(--sidebar);
		color: var(--text);
		text-align: left;
		cursor: pointer;
		transition: transform 0.15s, box-shadow 0.15s, border-color 0.15s;
	}
	.card:hover:not(:disabled) {
		transform: translateY(-1px);
		box-shadow: var(--shadow-2);
		border-color: var(--text-3);
	}
	.card:active:not(:disabled) {
		transform: scale(0.98);
	}
	.card.rec {
		border: 1.5px solid var(--accent);
		background: color-mix(in srgb, var(--accent) 6%, var(--surface));
	}
	.top {
		display: flex;
		align-items: center;
		gap: 6px;
		width: 100%;
	}
	.name {
		font-size: 16px;
		font-weight: 700;
	}
	.kind {
		margin-left: auto;
		font-size: 11px;
		color: var(--text-2);
	}
	.size {
		font-size: 22px;
		font-weight: 500;
		letter-spacing: -0.5px;
	}
	.size small {
		font-size: 12px;
		color: var(--text-2);
		letter-spacing: 0;
	}
	.note {
		font-size: 12.5px;
		line-height: 1.45;
		color: var(--text-2);
	}
	.go {
		display: inline-flex;
		align-items: center;
		gap: 2px;
		margin-top: 2px;
		font-size: 13px;
		font-weight: 600;
		color: var(--accent-ink);
	}
	.bar {
		position: relative;
		width: 100%;
		height: 8px;
		border-radius: 999px;
		background: var(--hover);
		overflow: hidden;
	}
	.bar > span {
		position: absolute;
		inset: 0 auto 0 0;
		border-radius: 999px;
		background: linear-gradient(90deg, #f3a35f, var(--accent));
		transition: width 0.3s;
	}
	.bar.indet > span {
		width: 35%;
		animation: indet 1.2s ease-in-out infinite;
	}
	@keyframes indet {
		from {
			left: -35%;
		}
		to {
			left: 100%;
		}
	}
	.stats {
		margin: -2px 0 0;
		font-size: 12.5px;
		color: var(--text-2);
	}
	.stats strong {
		color: var(--text);
		font-weight: 500;
	}
	.row {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 10px;
		width: 100%;
	}
	.btn {
		display: inline-flex;
		align-items: center;
		gap: 6px;
		height: 34px;
		padding: 0 14px;
		border-radius: 999px;
		border: 1px solid var(--line);
		background: var(--surface);
		color: var(--text);
		font-size: 13px;
		font-weight: 600;
		cursor: pointer;
		white-space: nowrap;
	}
	.btn:hover {
		border-color: var(--text-3);
	}
	.btn.primary {
		background: var(--primary);
		border-color: var(--primary);
		color: var(--on-primary);
	}
	.btn.sm {
		height: 28px;
		padding: 0 11px;
		font-size: 12px;
	}
	.acts {
		display: flex;
		flex-wrap: wrap;
		gap: 8px;
	}
	.acts .btn {
		margin-top: 10px;
	}
	.mono {
		font-family: 'DM Mono', ui-monospace, monospace;
	}

	.pill {
		position: relative;
		display: flex;
		align-items: center;
		flex-wrap: wrap;
		justify-content: center;
		gap: 8px 10px;
		margin: 0 auto;
		width: fit-content;
		max-width: 100%;
		padding: 7px 8px 7px 14px;
		border-radius: 999px;
		background: var(--surface);
		border: 1px solid var(--line);
		box-shadow: var(--shadow-1);
		font-size: 13px;
		font-weight: 500;
		overflow: hidden;
	}
	.pill .txt {
		display: inline-flex;
		align-items: center;
		gap: 6px;
	}
	.pill .txt .mono {
		color: var(--text-2);
		font-size: 12px;
	}
	.pill.bad {
		color: var(--error-ink);
		border: 1.5px solid var(--error);
		padding-right: 14px;
	}
	.pill:not(.first):not(.dl) {
		padding-right: 14px;
	}
	.pbtns {
		display: flex;
		gap: 6px;
	}
	.thin {
		position: absolute;
		left: 0;
		bottom: 0;
		height: 3px;
		background: var(--accent);
		transition: width 0.3s;
	}
	.spin {
		width: 14px;
		height: 14px;
		border-radius: 50%;
		border: 2px solid var(--hover);
		border-top-color: var(--accent);
		animation: spin 0.8s linear infinite;
	}
	@keyframes spin {
		to {
			transform: rotate(360deg);
		}
	}
	@media (max-width: 859px) {
		.cards {
			grid-template-columns: 1fr;
		}
		.pill {
			border-radius: 18px;
		}
	}
	@media (prefers-reduced-motion: reduce) {
		.bar.indet > span,
		.spin,
		.ex-spin {
			animation: none;
		}
		.card,
		.ex-pill {
			transition: none;
		}
	}
	.examples {
		display: flex;
		flex-direction: column;
		align-items: flex-start;
		gap: 6px;
		width: 100%;
		padding-top: 2px;
	}
	.ex-head {
		font-size: 11px;
		font-weight: 600;
		letter-spacing: 0.04em;
		text-transform: uppercase;
		color: var(--text-3);
		line-height: 1;
	}
	.ex-pills {
		display: flex;
		flex-wrap: wrap;
		gap: 6px;
		width: 100%;
	}
	.ex-pill {
		position: relative;
		display: inline-flex;
		align-items: center;
		gap: 6px;
		height: 28px;
		padding: 0 10px 0 5px;
		border-radius: 999px;
		border: 1px solid var(--line);
		background: var(--sidebar);
		color: var(--text);
		font-size: 12.5px;
		font-weight: 500;
		line-height: 1;
		cursor: pointer;
		overflow: hidden;
		transition: border-color 0.15s, background 0.15s, transform 0.12s;
	}
	.ex-pill.she {
		--ex-acc: var(--she-av);
		--ex-tint: var(--she);
	}
	.ex-pill.he {
		--ex-acc: var(--he-av);
		--ex-tint: var(--he);
	}
	.ex-pill:hover {
		border-color: var(--text-3);
		background: var(--hover);
	}
	.ex-pill:active {
		transform: scale(0.98);
	}
	.ex-pill.playing {
		border-color: var(--ex-tint);
		background: color-mix(in srgb, var(--ex-tint) 8%, var(--surface));
	}
	.ex-fill {
		position: absolute;
		inset: 0 auto 0 0;
		width: var(--prog);
		background: color-mix(in srgb, var(--ex-tint) 16%, transparent);
		pointer-events: none;
	}
	.ex-ico {
		position: relative;
		display: grid;
		place-items: center;
		width: 18px;
		height: 18px;
		border-radius: 50%;
		background: var(--ex-acc);
		color: #fff;
		flex: none;
	}
	.ex-lbl {
		position: relative;
		white-space: nowrap;
	}
	.ex-tone {
		position: relative;
		display: inline-flex;
		align-items: center;
		color: var(--tc);
		margin-left: -1px;
		opacity: 0.85;
	}
	.ex-spin {
		width: 10px;
		height: 10px;
		border-radius: 50%;
		border: 1.5px solid rgb(255 255 255 / 0.35);
		border-top-color: #fff;
		animation: spin 0.7s linear infinite;
	}
	.ex-quote {
		margin: 2px 0 0;
		font-size: 12px;
		line-height: 17px;
		color: var(--text-2);
	}
	.fmt-pick {
		display: grid;
		grid-template-columns: repeat(2, minmax(0, 1fr));
		gap: 6px;
		width: 100%;
	}
	.fmt-pill {
		display: flex;
		flex-direction: column;
		align-items: flex-start;
		gap: 2px;
		padding: 7px 10px;
		border-radius: 12px;
		border: 1px solid var(--line);
		background: var(--sidebar);
		color: var(--text);
		text-align: left;
		cursor: pointer;
		transition: border-color 0.15s, background 0.15s;
	}
	.fmt-pill:hover {
		border-color: var(--text-3);
		background: var(--hover);
	}
	.fmt-pill.on {
		border-color: var(--accent);
		background: color-mix(in srgb, var(--accent) 8%, var(--surface));
	}
	.fp-name {
		font-size: 12.5px;
		font-weight: 600;
		line-height: 1.2;
	}
	.fp-tag {
		font-size: 10.5px;
		font-weight: 500;
		color: var(--text-2);
	}
	.fp-desc {
		font-size: 11.5px;
		color: var(--text-2);
		line-height: 1.25;
	}
	.fp-meta {
		font-size: 11px;
		color: var(--text-2);
		line-height: 1.2;
	}
	.fp-meta span {
		white-space: nowrap;
	}
</style>
