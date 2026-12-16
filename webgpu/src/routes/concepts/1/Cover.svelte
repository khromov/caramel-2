<!--
  The front page before the model is ready: the edition choice (Fast / Reference), the download
  with speed and time left, loading from this browser, download errors, and "no WebGPU".
-->
<script lang="ts">
	import { FORMATS, type Format } from '../../../lib/app/studio.svelte';
	import { CONVERSATIONS, LANGUAGES, PHRASES } from '../../../lib/app/library';
	import { useDesk } from './desk.svelte';
	import { fmtBytes, fmtEta, fmtRate } from './util';

	const desk = useDesk();
	const studio = desk.studio;

	const EDITIONS: { f: Format; name: string; spec: string; recommended: boolean }[] = [
		{ f: 'q8', name: 'Fast edition', spec: 'int8', recommended: true },
		{ f: 'bf16', name: 'Reference edition', spec: 'bf16', recommended: false }
	];

	let choice = $state<Format>(studio.format);
	const loading = $derived(studio.status === 'loading');
	const p = $derived(studio.progress);
	const frac = $derived(p ? Math.min(1, p.loaded / Math.max(1, p.total)) : 0);
	const left = $derived(studio.downloadBytes(choice));
	const cta = $derived(
		left === 0
			? `Load the ${FORMATS[choice].short} edition from this browser`
			: left < studio.totalBytes(choice)
				? `Download the rest of the ${FORMATS[choice].short} edition (${fmtBytes(left)})`
				: `Download the ${FORMATS[choice].short} edition (${fmtBytes(left)})`
	);
</script>

{#if !desk.initDone}
	<div class="cover checking wrap" aria-busy="true"><p class="quiet">Checking this browser…</p></div>
{:else if !studio.hasWebGPU}
	<section class="cover wrap" aria-labelledby="cover-h">
		<div class="erratum">
			<span class="head sc">Erratum</span>
			<h1 id="cover-h" class="no-gpu">This browser can’t reach your GPU.</h1>
			<p>
				Caramel‑2 runs on your GPU through WebGPU. This browser doesn’t offer it. Try a recent desktop Chrome or Edge.
			</p>
			<p class="quiet">
				You can still write in The Line, draft scripts in The Scene and browse The Index; speaking needs WebGPU.
			</p>
		</div>
	</section>
{:else if loading && desk.loadKind === 'cache'}
	<section class="cover slim wrap" aria-labelledby="cover-h" aria-busy="true">
		<h1 id="cover-h" class="slim-h">Loading the {FORMATS[studio.format].short} edition from this browser…</h1>
		<div class="rule indeterminate" aria-hidden="true"><span></span></div>
		<p class="quiet">A few seconds: the weights are already here, they only need to move onto your GPU.</p>
	</section>
{:else}
	<section class="cover wrap" aria-labelledby="cover-h">
		<p class="kicker label">Caramel‑2 · in this browser</p>
		<h1 id="cover-h">A voice that hesitates, laughs and breathes, running on your own GPU.</h1>
		<p class="dek">
			Choose an edition. It downloads once and stays in this browser; after that the model loads in seconds and works
			offline. Meanwhile, write your line below or browse {PHRASES.length} phrases and {CONVERSATIONS.length} scenes in
			{LANGUAGES.length} languages.
		</p>

		<fieldset class="editions" disabled={loading}>
			<legend class="sr-only">Edition</legend>
			{#each EDITIONS as e (e.f)}
				{@const cached = studio.cached[e.f]}
				{@const total = studio.totalBytes(e.f)}
				<label class="edition" class:on={choice === e.f}>
					<input type="radio" name="edition" value={e.f} bind:group={choice} />
					<span class="e-head">
						<span class="e-name">{e.name}</span>
						{#if e.recommended}<span class="rec">Recommended</span>{/if}
					</span>
					<span class="e-spec mono">
						{e.spec} · {fmtBytes(total)}{cached >= total ? ', in this browser' : ' once'}
						{#if cached > 0 && cached < total}· {fmtBytes(cached)} kept{/if}
					</span>
					<span class="e-note">{FORMATS[e.f].note}</span>
				</label>
			{/each}
		</fieldset>

		{#if loading && p}
			<div class="progress" aria-live="off">
				<div class="rule" role="progressbar" aria-label={p.phase === 'download' ? 'Download' : 'Loading onto the GPU'} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(frac * 100)}>
					<span style:width="{frac * 100}%"></span>
				</div>
				<p class="sentence">
					{#if p.phase === 'download'}
						<span class="mono">{fmtBytes(p.loaded)}</span> of <span class="mono">{fmtBytes(p.total)}</span>
						{#if desk.rate > 0}· <span class="mono">{fmtRate(desk.rate)}</span>{/if}
						{#if desk.eta !== null}· {fmtEta(desk.eta)}{/if}
					{:else}
						Setting the type: loading onto your GPU… <span class="mono">{Math.round(frac * 100)} %</span>
					{/if}
					<button class="tl cancel sc" onclick={() => studio.cancelLoad()}>Cancel</button>
				</p>
			</div>
		{:else}
			<div class="cta-row">
				<button class="cta" onclick={() => studio.load(choice)}>{cta}</button>
				<p class="promise">Stored in this browser. Nothing you type leaves this page.</p>
			</div>
		{/if}

		{#if studio.status === 'error'}
			<div class="erratum err-box" role="alert">
				<span class="head sc">Erratum</span>
				<p>The download stopped: {studio.error}</p>
				<p class="quiet">
					{fmtBytes(studio.cached[studio.format])} of {fmtBytes(studio.totalBytes(studio.format))} is kept in this browser; a retry
					picks up from there.
				</p>
				<p><button class="tl sc retry" onclick={() => studio.load(studio.format)}>Retry the download</button></p>
			</div>
		{/if}
	</section>
{/if}

<style>
	.cover {
		padding-top: 72px;
		padding-bottom: 40px;
	}
	.checking {
		min-height: 120px;
	}
	.quiet {
		color: var(--ink-2);
		font-style: italic;
	}
	.kicker {
		margin-bottom: 16px;
	}
	h1 {
		font: 400 64px/68px var(--display);
		font-variation-settings: 'opsz' 144;
		letter-spacing: -0.02em;
		max-width: 15.5em;
		text-wrap: balance;
	}
	.dek {
		font: italic 400 21px/32px var(--text);
		color: var(--ink-2);
		max-width: 38em;
		margin-top: 24px;
	}
	.editions {
		border: 0;
		padding: 0;
		margin: 48px 0 0;
		display: grid;
		grid-template-columns: 1fr 1fr;
		gap: 32px;
		max-width: 860px;
	}
	.edition {
		position: relative;
		display: grid;
		gap: 6px;
		padding: 20px 24px 22px;
		border: 1px solid var(--ink);
		cursor: pointer;
		transition: background-color 120ms ease, box-shadow 120ms ease;
	}
	.edition:hover {
		background: color-mix(in srgb, var(--ink) 3%, transparent);
	}
	.edition.on {
		box-shadow: inset 0 0 0 1px var(--ink), inset 0 4px 0 var(--accent);
	}
	.edition input {
		position: absolute;
		top: 22px;
		right: 22px;
		width: 18px;
		height: 18px;
		margin: 0;
		accent-color: var(--accent);
	}
	.edition:has(input:focus-visible) {
		outline: 2px solid var(--accent);
		outline-offset: 3px;
	}
	.editions:disabled .edition {
		cursor: default;
		opacity: 0.75;
	}
	.e-head {
		display: flex;
		align-items: baseline;
		gap: 12px;
		padding-right: 28px;
	}
	.e-name {
		font: 500 26px/32px var(--display);
		font-variation-settings: 'opsz' 72;
	}
	.rec {
		font: italic 400 16px/1 var(--text);
		color: var(--accent);
	}
	.e-spec {
		font-size: 14px;
		color: var(--ink);
	}
	.e-note {
		font-size: 16px;
		line-height: 24px;
		color: var(--ink-2);
	}
	.cta-row {
		display: flex;
		align-items: center;
		gap: 24px;
		flex-wrap: wrap;
		margin-top: 32px;
	}
	.cta {
		background: var(--ink);
		color: var(--paper);
		height: 48px;
		padding: 0 28px;
		border-radius: 999px;
		font: 500 17px/1 var(--text);
		transition: transform 120ms ease, background-color 120ms ease;
	}
	.cta:hover {
		background: color-mix(in srgb, var(--ink) 85%, var(--accent));
	}
	.cta:active {
		transform: translateY(1px);
	}
	.promise {
		font-style: italic;
		color: var(--ink-2);
	}
	.progress {
		margin-top: 32px;
		max-width: 860px;
	}
	.rule {
		height: 4px;
		background: var(--hair);
		position: relative;
		overflow: hidden;
	}
	.rule span {
		position: absolute;
		inset: 0 auto 0 0;
		background: var(--accent);
		transition: width 280ms linear;
	}
	.rule.indeterminate span {
		width: 30%;
		animation: slide 1.4s ease-in-out infinite;
	}
	@keyframes slide {
		from {
			transform: translateX(-100%);
		}
		to {
			transform: translateX(340%);
		}
	}
	.sentence {
		margin-top: 14px;
		font: 400 20px/30px var(--text);
		display: flex;
		flex-wrap: wrap;
		align-items: baseline;
		gap: 0 8px;
	}
	.sentence .mono {
		font-size: 16px;
	}
	.cancel {
		margin-left: 16px;
		font-size: 18px;
		color: var(--accent);
	}
	.err-box {
		margin-top: 32px;
		max-width: 860px;
	}
	.retry {
		color: var(--err);
		font-size: 18px;
	}
	.slim {
		padding-top: 48px;
		padding-bottom: 48px;
	}
	.slim-h {
		font: italic 400 32px/40px var(--display);
		margin-bottom: 20px;
	}
	.slim .rule {
		max-width: 860px;
	}
	.slim .quiet {
		margin-top: 12px;
	}
	.no-gpu {
		font-size: 40px;
		line-height: 46px;
		margin: 4px 0 8px;
	}
	@media (max-width: 720px) {
		.cover {
			padding-top: 40px;
			padding-bottom: 48px;
		}
		h1 {
			font-size: 38px;
			line-height: 42px;
		}
		.dek {
			font-size: 18px;
			line-height: 28px;
		}
		.editions {
			grid-template-columns: 1fr;
			gap: 16px;
			margin-top: 32px;
		}
		.e-name {
			font-size: 22px;
		}
		.cta {
			width: 100%;
			padding: 0 16px;
			font-size: 16px;
		}
		.no-gpu {
			font-size: 30px;
			line-height: 36px;
		}
		.slim-h {
			font-size: 24px;
			line-height: 30px;
		}
		.sentence {
			font-size: 17px;
		}
	}
</style>
