<!--
  Under the masthead, once the model has been ready: a format switch or reload in progress, the
  "GPU was reset" erratum with Reload model, and errors from a switch.
-->
<script lang="ts">
	import { slide } from 'svelte/transition';
	import { FORMATS, type Format } from '../../../lib/app/studio.svelte';
	import { useDesk } from './desk.svelte';
	import { fmtBytes, fmtEta, fmtRate } from './util';

	const desk = useDesk();
	const studio = desk.studio;
	const p = $derived(studio.progress);
	const frac = $derived(p ? Math.min(1, p.loaded / Math.max(1, p.total)) : 0);
	// Editions kept in this browser first: they load in seconds.
	const formats = $derived((Object.keys(FORMATS) as Format[]).sort((a, b) => studio.downloadBytes(a) - studio.downloadBytes(b)));
</script>

<div class="notice" class:sticky={studio.status === 'loading'} transition:slide={{ duration: desk.dur(200) }}>
	<div class="wrap">
		{#if studio.status === 'loading'}
			<div class="loading">
				<p>
					<span class="label">{desk.deviceLost ? 'Reloading' : `Switching to ${FORMATS[studio.format].short}`}</span>
					{#if p?.phase === 'download'}
						<span class="mono">{fmtBytes(p.loaded)}</span> of <span class="mono">{fmtBytes(p.total)}</span>
						{#if desk.rate > 0}· <span class="mono">{fmtRate(desk.rate)}</span>{/if}
						{#if desk.eta !== null}· {fmtEta(desk.eta)}{/if}
					{:else}
						<i>Loading from this browser…</i>
					{/if}
					<button class="tl sc" onclick={() => studio.cancelLoad()}>Cancel</button>
				</p>
				<div class="rule" aria-hidden="true"><span style:width="{frac * 100}%"></span></div>
			</div>
		{:else if studio.status === 'error'}
			<div class="erratum" role="alert">
				<span class="head sc">Erratum</span>
				{#if desk.deviceLost}
					<p class="lead">The GPU was reset. Your text and footnotes are safe.</p>
					<p class="detail">{studio.error}</p>
				{:else}
					<p class="lead">The model didn’t load: {studio.error}</p>
				{/if}
				<p>
					<button class="reload" onclick={() => studio.load(studio.format)}>
						{desk.deviceLost ? 'Reload model' : 'Retry'}
					</button>
					<span class="detail">{studio.downloadBytes(studio.format) > 0 ? `${fmtBytes(studio.downloadBytes(studio.format))} left to download` : 'Seconds, from this browser'}</span>
				</p>
			</div>
		{:else if studio.status === 'idle'}
			<p class="idle">
				<i>The model isn’t loaded.</i>
				{#each formats as f (f)}
					<button class="tl sc" onclick={() => studio.load(f)}>
						Load {FORMATS[f].short}
						{studio.downloadBytes(f) > 0 ? `(${fmtBytes(studio.downloadBytes(f))} download)` : '(kept here)'}
					</button>
				{/each}
			</p>
		{/if}
	</div>
</div>

<style>
	.notice {
		border-bottom: 1px solid var(--hair);
		background: var(--paper-2);
	}
	.notice.sticky {
		position: sticky;
		top: var(--mast);
		z-index: 48;
	}
	.wrap {
		padding-top: 14px;
		padding-bottom: 14px;
	}
	.loading p,
	.idle {
		display: flex;
		align-items: baseline;
		flex-wrap: wrap;
		gap: 4px 10px;
	}
	.idle {
		gap: 4px 20px;
	}
	.loading .mono {
		font-size: 14px;
	}
	.rule {
		height: 4px;
		background: var(--hair);
		margin-top: 10px;
		position: relative;
	}
	.rule span {
		position: absolute;
		inset: 0 auto 0 0;
		background: var(--accent);
		transition: width 280ms linear;
	}
	.erratum {
		background: var(--paper);
	}
	.lead {
		font: 400 20px/28px var(--display);
	}
	.detail {
		color: var(--ink-2);
		font-size: 15px;
		font-style: italic;
	}
	.reload {
		height: 40px;
		padding: 0 20px;
		border-radius: 999px;
		background: var(--ink);
		color: var(--paper);
		font: 500 16px/1 var(--text);
		margin-right: 12px;
	}
</style>
