<!-- Transport: SPEAK / stop / new take, timecode, level meter, stats, engine chip, export. -->
<script lang="ts">
	import { FORMATS, STEPS, type Format, type Steps } from '../../../lib/app/studio.svelte';
	import type { Booth } from './booth.svelte';
	import Icon from './Icon.svelte';
	import Menu from './Menu.svelte';
	import ExportMenu from './ExportMenu.svelte';
	import { MOD, bytes, timecode, VOICE_LABEL } from './ui';

	let {
		booth,
		time,
		total,
		meter,
		checking,
		errorKind,
		onsetup,
		compact = false
	}: {
		booth: Booth;
		time: number;
		total: number;
		meter: number;
		checking: boolean;
		errorKind: 'download' | 'gpu' | null;
		onsetup: () => void;
		compact?: boolean;
	} = $props();

	const studio = $derived(booth.studio);
	const session = $derived(booth.current);
	const sel = $derived(session.selected);
	const FORMAT_IDS: Format[] = ['q8', 'bf16'];
	const STEP_OPTIONS: Steps[] = [7, 16];
	const SEGS = $derived(compact ? 6 : 8);
	const lit = $derived(Math.round(Math.min(1, Math.sqrt(meter) * 1.05) * SEGS));
	const pct = $derived(studio.progress ? Math.round((100 * studio.progress.loaded) / Math.max(1, studio.progress.total)) : 0);
	const dl = $derived(studio.status === 'loading' && studio.progress?.phase === 'download');
	const fmtShort = (f: Format | null) => (f ? FORMATS[f].short.toUpperCase() : '');
	let confirmRemove = $state(false);
	let engineOpen = $state(false);

	const speakTip = $derived.by(() => {
		if (!studio.hasWebGPU) return 'WebGPU unavailable: you can write and browse, but not render';
		if (!studio.ready) return studio.busy ? 'Rendering…' : 'Available when the engine is ready';
		if (sel) return `Speak line ${session.clips.indexOf(sel) + 1} (${MOD}↵)${studio.seedLocked ? ` · seed ${studio.seed} locked` : ' · new random seed'}`;
		if (!session.pendingClips.length) return 'Every clip has a take. Select a clip for a new take, or use Render all';
		return `Render ${session.pendingClips.length} clip${session.pendingClips.length === 1 ? '' : 's'} that need a take (${MOD}↵)`;
	});
	const firstMs = $derived(studio.live?.firstAudioMs ?? (studio.busy ? null : (booth.last?.firstAudioMs ?? null)));
	const speed = $derived(booth.last?.speed ?? null);
	const canStop = $derived(studio.busy || !!studio.playing);
	const progressLabel = $derived(
		booth.job && booth.job.kind === 'batch' && studio.live ? `${studio.live.lineIndex + 1}/${studio.live.lineCount}` : ''
	);
</script>

<header class="tp" class:compact>
	{#if !compact}
		<div class="logo" aria-label="Booth, a Caramel-2 studio">
			<svg width="14" height="14" viewBox="0 0 14 14" aria-hidden="true"><path d="M7 0 14 7 7 14 0 7z" fill="var(--amber)" /></svg>
			<span>BOOTH</span>
		</div>
	{/if}
	<div class="grp keys">
		<button
			type="button"
			class="speak"
			class:rec={studio.busy}
			disabled={!booth.canRender || (!sel && !session.pendingClips.length) || (!!sel && !sel.text.trim())}
			aria-label={studio.busy ? `Rendering ${progressLabel}` : 'Speak'}
			data-tip={speakTip}
			onclick={() => booth.speak()}
		>
			<Icon name="record" size={12} />
			{#if !compact}<span>{studio.busy ? (progressLabel ? `REC ${progressLabel}` : 'REC') : sel || !session.clips.length ? 'SPEAK' : 'SPEAK ALL'}</span>{/if}
		</button>
		<button type="button" class="key" class:hot={canStop} disabled={!canStop} aria-label="Stop (Esc)" data-tip="Stop rendering and playback (Esc)" onclick={() => studio.stop()}>
			<Icon name="stop" size={compact ? 14 : 12} />
		</button>
		<button
			type="button"
			class="key take"
			disabled={!booth.canRender || !sel || !sel.text.trim()}
			aria-label="New take"
			data-tip={sel ? `New take of line ${session.clips.indexOf(sel) + 1}: fresh seed (Alt+↵)` : 'Select a clip for a new take'}
			onclick={() => booth.speak(true)}
		>
			<Icon name="take" size={compact ? 16 : 14} />
			{#if !compact}<span>TAKE</span>{/if}
		</button>
		{#if !compact}
			<button
				type="button"
				class="key"
				disabled={!session.renderedCount}
				aria-label={booth.mixPlaying ? 'Stop session' : 'Play session'}
				data-tip="Play the session (Space)"
				onclick={() => booth.playSession()}
			>
				<Icon name={booth.mixPlaying ? 'stop' : 'play'} size={12} />
			</button>
		{/if}
	</div>
	<div class="tc" aria-label="Time {timecode(time)}">
		<span class="now" class:rec={studio.busy && !studio.playing}>{compact ? timecode(time).slice(0, -1) : timecode(time)}</span>
		{#if !compact}<span class="tot">/ {timecode(total).slice(0, -1)}</span>{/if}
	</div>
	<div class="meter" role="meter" aria-label="Output level" aria-valuemin="0" aria-valuemax="100" aria-valuenow={Math.round(meter * 100)}>
		{#if !compact}<span class="ml">L</span>{/if}
		{#each { length: SEGS } as _, i (i)}
			<i class:on={i < lit} class:amber={i >= SEGS - 3 && i < SEGS - 1} class:red={i === SEGS - 1}></i>
		{/each}
	</div>
	{#if !compact}
		<div class="stats" data-tip={speed !== null && speed < 1 ? 'Slower than real time on this GPU. 7 steps plays live.' : 'First sound · speed vs real time'}>
			<span>1st <b>{firstMs === null ? '—' : `${Math.round(firstMs)} ms`}</b></span>
			<span class="dotsep">·</span>
			<b class:slow={speed !== null && speed < 1}>{speed === null ? '—' : `${speed.toFixed(1)}×`}</b>
		</div>
	{/if}

	<div class="right">
		{#if checking}
			<span class="tchip">CHECKING…</span>
		{:else if !studio.hasWebGPU}
			<span class="tchip err" data-tip="This browser doesn't offer WebGPU"><i class="led"></i>NO WEBGPU</span>
		{:else if studio.status === 'loading'}
			<button type="button" class="tchip" onclick={onsetup} aria-label={dl ? `Downloading ${pct} percent. Show details` : 'Loading from this browser'}>
				{#if dl}
					<svg class="ring" width="16" height="16" viewBox="0 0 16 16" aria-hidden="true">
						<circle cx="8" cy="8" r="6" fill="none" stroke="var(--line-2)" stroke-width="2" />
						<circle cx="8" cy="8" r="6" fill="none" stroke="var(--amber)" stroke-width="2" stroke-dasharray="{(pct / 100) * 37.7} 37.7" transform="rotate(-90 8 8)" />
					</svg>
					<b>{pct} %</b>
				{:else}
					<span class="stripe"></span>LOADING…
				{/if}
			</button>
		{:else if studio.status === 'error' && errorKind === 'gpu'}
			<button type="button" class="tchip err" onclick={() => studio.load(studio.format)}><i class="led"></i>GPU LOST<span class="sub">RELOAD</span></button>
		{:else if studio.status === 'error'}
			<button type="button" class="tchip err" onclick={onsetup}><i class="led"></i>DOWNLOAD FAILED</button>
		{:else if !studio.loadedFormat}
			<button type="button" class="tchip setup" onclick={onsetup}><Icon name="chip" size={14} />{compact ? 'SET UP' : 'SET UP ENGINE'}</button>
		{:else}
			<Menu label="Engine" role="dialog" bind:open={engineOpen} triggerClass="tchip ok" triggerLabel="Engine: {FORMATS[studio.loadedFormat].label}, {studio.busy ? 'busy' : 'ready'}. Open engine menu" align="end" width="300px">
				{#snippet trigger()}
					<i class="led" class:busy={studio.busy}></i>{fmtShort(studio.loadedFormat)}{#if !compact}<span class="sub">· {studio.busy ? 'BUSY' : 'READY'}</span>{/if}<Icon name="chevron" size={12} />
				{/snippet}
				<div class="eng">
					<p class="eh">Engine</p>
					<p class="ei">Caramel-2 · {FORMATS[studio.loadedFormat].label}<br /><span>{studio.gpuName || 'GPU'}</span></p>
					<p class="eh">Format</p>
					{#each FORMAT_IDS as f (f)}
						{@const left = studio.downloadBytes(f)}
						<button type="button" class="mi fmt" data-keep role="menuitemradio" aria-checked={studio.loadedFormat === f} disabled={studio.busy || studio.loadedFormat === f} onclick={() => ((engineOpen = false), studio.load(f))}>
							<i class="radio" class:on={studio.loadedFormat === f}></i>
							<span class="fl">{FORMATS[f].label}</span>
							<span class="fs">{bytes(studio.totalBytes(f))}{left === 0 ? ' · cached' : ''}</span>
						</button>
					{/each}
					<p class="hint">{studio.downloadBytes(studio.loadedFormat === 'q8' ? 'bf16' : 'q8') === 0 ? 'Switching is quick: both formats are in this browser.' : 'Switching to the other format downloads it once.'}</p>
					<p class="eh">Default steps</p>
					<div class="seg2" role="group" aria-label="Default steps">
						{#each STEP_OPTIONS as n (n)}
							<button type="button" aria-pressed={studio.steps === n} data-tip={STEPS[n].note} onclick={() => (booth.studio.steps = n)}>{n} · {STEPS[n].label}</button>
						{/each}
					</div>
					<label class="cb"><input type="checkbox" bind:checked={booth.studio.playWhileGenerating} />Play while rendering</label>
					<p class="eh">Storage in this browser</p>
					<p class="ei small">
						{#each FORMAT_IDS as f (f)}<span>{FORMATS[f].short}: {studio.downloadBytes(f) === 0 ? bytes(studio.totalBytes(f)) : studio.cached[f] ? `${bytes(studio.cached[f])} partial` : '—'}</span>{/each}
					</p>
					<div class="erow">
						<button type="button" class="btn sm" disabled={studio.busy} onclick={() => ((engineOpen = false), studio.load(studio.loadedFormat ?? studio.format))}><Icon name="reload" size={12} />Reload model</button>
						{#if confirmRemove}
							<button type="button" class="btn sm danger" onclick={() => ((confirmRemove = false), (engineOpen = false), studio.forgetDownloads())}>Remove {bytes(FORMAT_IDS.reduce((a, f) => a + studio.cached[f], 0))}?</button>
							<button type="button" class="btn sm" onclick={() => (confirmRemove = false)}>Keep</button>
						{:else}
							<button type="button" class="btn sm" disabled={studio.busy} onclick={() => (confirmRemove = true)}><Icon name="trash" size={12} />Remove cached weights</button>
						{/if}
					</div>
				</div>
			</Menu>
		{/if}

		{#if !compact}<ExportMenu {booth} />{/if}
	</div>
</header>

<style>
	.tp {
		display: flex;
		align-items: center;
		gap: 14px;
		height: 48px;
		padding: 0 12px 0 14px;
		background: var(--panel);
		border-bottom: 1px solid var(--line);
		flex: none;
	}
	.logo {
		display: flex;
		align-items: center;
		gap: 8px;
		padding-right: 14px;
		border-right: 1px solid var(--line);
		height: 28px;
		font: 800 13px/1 var(--sans);
		letter-spacing: 0.14em;
	}
	.grp {
		display: flex;
		align-items: center;
		gap: 4px;
	}
	.speak {
		display: inline-flex;
		align-items: center;
		gap: 7px;
		height: 30px;
		padding: 0 14px 0 11px;
		border: 0;
		border-radius: 4px;
		background: var(--amber);
		color: var(--amber-ink);
		font: 800 12px/1 var(--sans);
		letter-spacing: 0.08em;
		cursor: pointer;
		white-space: nowrap;
	}
	.speak:hover:not(:disabled) {
		background: #ffc85a;
	}
	.speak:disabled {
		background: var(--panel-2);
		color: var(--text-3);
		box-shadow: inset 0 0 0 1px var(--line);
		cursor: not-allowed;
	}
	.speak.rec:disabled {
		background: color-mix(in srgb, var(--amber) 16%, var(--panel));
		color: var(--amber);
		box-shadow: inset 0 0 0 1px var(--amber);
	}
	.speak.rec :global(svg) {
		color: var(--danger);
		animation: pulse 1s ease-in-out infinite;
	}
	.key {
		display: inline-flex;
		align-items: center;
		gap: 6px;
		height: 30px;
		min-width: 30px;
		justify-content: center;
		padding: 0 8px;
		border: 1px solid var(--line);
		border-radius: 4px;
		background: var(--panel-2);
		color: var(--text);
		font: 700 11px/1 var(--sans);
		letter-spacing: 0.08em;
		cursor: pointer;
	}
	.key:hover:not(:disabled) {
		border-color: var(--line-2);
		background: var(--line);
	}
	.key:disabled {
		color: var(--text-3);
		cursor: not-allowed;
	}
	.key.hot {
		color: var(--text);
		border-color: var(--text-2);
	}
	.tc {
		display: flex;
		align-items: baseline;
		gap: 6px;
		padding: 0 14px;
		border-left: 1px solid var(--line);
		border-right: 1px solid var(--line);
		height: 28px;
		align-self: center;
		line-height: 28px;
	}
	.now {
		font: 500 20px/28px var(--mono);
		font-variant-numeric: tabular-nums;
		letter-spacing: -0.01em;
		color: var(--text);
	}
	.now.rec {
		color: var(--amber);
	}
	.tot {
		font: 500 11px var(--mono);
		color: var(--text-3);
	}
	.meter {
		display: flex;
		align-items: center;
		gap: 2px;
	}
	.ml {
		font: 700 10px var(--mono);
		color: var(--text-3);
		margin-right: 4px;
	}
	.meter i {
		width: 5px;
		height: 14px;
		border-radius: 1px;
		background: #23262d;
	}
	.meter i.on {
		background: var(--ok);
		box-shadow: 0 0 6px rgb(74 222 128 / 0.5);
	}
	.meter i.amber.on {
		background: var(--amber);
		box-shadow: 0 0 6px rgb(245 184 61 / 0.5);
	}
	.meter i.red.on {
		background: var(--danger);
		box-shadow: 0 0 6px rgb(255 77 79 / 0.5);
	}
	.stats {
		display: flex;
		gap: 6px;
		align-items: center;
		font: 500 11.5px var(--mono);
		color: var(--text-2);
		white-space: nowrap;
	}
	.stats b {
		font-weight: 600;
		color: var(--text);
	}
	.stats b.slow {
		color: var(--warn);
	}
	.dotsep {
		color: var(--text-3);
	}
	.right {
		margin-left: auto;
		display: flex;
		align-items: center;
		gap: 6px;
	}
	.stripe {
		width: 26px;
		height: 6px;
		border-radius: 3px;
		background: repeating-linear-gradient(135deg, var(--amber) 0 4px, transparent 4px 8px);
		background-size: 11.3px 6px;
		animation: slide 0.6s linear infinite;
		box-shadow: inset 0 0 0 1px rgb(245 184 61 / 0.4);
	}
	.ring {
		flex: none;
	}
	.eng {
		padding: 4px 6px 8px;
	}
	.eh {
		margin: 10px 6px 6px;
		font: 600 10px/1 var(--sans);
		letter-spacing: 0.08em;
		text-transform: uppercase;
		color: var(--text-2);
	}
	.eng .eh:first-child {
		margin-top: 4px;
	}
	.ei {
		margin: 0 6px;
		font-size: 12.5px;
		line-height: 1.5;
	}
	.ei span {
		color: var(--text-2);
		font: 11px var(--mono);
	}
	.ei.small {
		display: flex;
		gap: 14px;
	}
	.fmt .radio {
		width: 10px;
		height: 10px;
		border-radius: 50%;
		border: 1.5px solid var(--text-3);
		flex: none;
	}
	.fmt .radio.on {
		border-color: var(--amber);
		background: radial-gradient(circle, var(--amber) 0 2.5px, transparent 3px);
	}
	.fl {
		flex: 1;
	}
	.fs {
		font: 11px var(--mono);
		color: var(--text-2);
	}
	.hint {
		margin: 4px 6px 0;
		font-size: 11.5px;
		color: var(--text-2);
	}
	.seg2 {
		display: flex;
		margin: 0 6px;
		border: 1px solid var(--line);
		border-radius: 4px;
		overflow: hidden;
	}
	.seg2 button {
		flex: 1;
		height: 26px;
		border: 0;
		background: var(--bg);
		color: var(--text-2);
		font: 600 11px var(--mono);
		cursor: pointer;
	}
	.seg2 button + button {
		border-left: 1px solid var(--line);
	}
	.seg2 button[aria-pressed='true'] {
		background: var(--line);
		color: var(--text);
	}
	.cb {
		display: flex;
		align-items: center;
		gap: 8px;
		margin: 10px 6px 0;
		font-size: 12.5px;
	}
	.cb input {
		accent-color: var(--amber);
	}
	.erow {
		display: flex;
		flex-wrap: wrap;
		gap: 4px;
		margin: 8px 6px 0;
	}
	@keyframes pulse {
		50% {
			opacity: 0.35;
		}
	}
	@keyframes slide {
		to {
			background-position: 11.3px 0;
		}
	}

	.compact {
		height: 52px;
		gap: 8px;
		padding: 0 8px;
	}
	.compact .speak {
		width: 40px;
		height: 36px;
		padding: 0;
		justify-content: center;
		border-radius: 18px;
	}
	.compact .key {
		height: 36px;
		min-width: 36px;
		padding: 0;
	}
	.compact .tc {
		padding: 0 8px;
		border: 0;
	}
	.compact .now {
		font-size: 16px;
	}
	.compact .meter i {
		width: 4px;
		height: 12px;
	}
	.compact .right {
		gap: 4px;
	}
	.compact .right :global(.tchip) {
		height: 34px;
		padding: 0 8px;
		gap: 5px;
	}
</style>
