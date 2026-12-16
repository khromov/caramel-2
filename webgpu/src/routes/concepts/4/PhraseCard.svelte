<!--
  A phrase from the library, as a card (grid, shelves) or an Artlist-style row (list, mobile).
  ▶ previews it with its own tone and voice (or replays its take); Remix copies it into the drawer.
  While it speaks or plays, the bottom half turns into live level bars.
-->
<script lang="ts">
	import type { Phrase } from '../../../lib/app/library';
	import { TONES } from '../../../lib/app/tones';
	import { EXPERIMENTAL_TIP, getCrate, NO_GPU } from './crate.svelte';
	import { categoryColor, fmtClock, fmtSec, VOICE_LABEL } from './util';
	import Icon from './Icon.svelte';
	import ToneGlyph from './ToneGlyph.svelte';
	import RichText from './RichText.svelte';
	import LiveBars from './LiveBars.svelte';

	let { phrase: p, variant = 'card', showCategory = false }: { phrase: Phrase; variant?: 'card' | 'row'; showCategory?: boolean } =
		$props();

	const crate = getCrate();
	const studio = crate.studio;
	const key = $derived(`phrase:${p.id}`);
	const take = $derived(crate.takeForPhrase(p.id));
	const generating = $derived(crate.isActive(key));
	const playing = $derived(!!take && crate.isPlaying(take));
	const live = $derived(generating || playing);
	const queued = $derived(crate.isQueued(key));
	const interrupted = $derived(crate.interrupted === key);
	const toneLabel = $derived(TONES.find((t) => t.id === p.tone)?.label.toLowerCase() ?? p.tone);
	const exp = $derived(p.lang !== 'en');
	const noGpu = $derived(crate.checked && !studio.hasWebGPU);

	const label = $derived(
		generating ? 'Stop' : playing ? 'Stop playback' : take ? `Play take (${fmtSec(take.duration)})` : `Play “${p.text}” live`
	);
</script>

{#snippet playBtn(small: boolean)}
	{#if noGpu}
		<span class="play muted" class:sm={small} title={NO_GPU} aria-label={NO_GPU} role="img">
			<svg width="14" height="14" viewBox="0 0 14 14" aria-hidden="true"><path d="M3 7h8" stroke="currentColor" stroke-width="2" stroke-linecap="round" /></svg>
		</span>
	{:else}
		<button class="play" class:sm={small} class:active={live} aria-label={label} title={label} onclick={() => crate.preview(p)}>
			<Icon name={live ? 'stop' : 'play'} size={small ? 16 : 20} />
		</button>
	{/if}
{/snippet}

{#snippet badges()}
	{#if exp}<span class="exp" title={EXPERIMENTAL_TIP}>{p.lang.toUpperCase()} · Exp</span>{/if}
	{#if queued}<span class="flag q" title="Plays automatically when the voice is ready"><Icon name="clock" size={13} /> Plays when ready</span>{/if}
	{#if interrupted}<span class="flag x"><Icon name="alert" size={13} /> Interrupted, tap ▶ to retry</span>{/if}
{/snippet}

{#if variant === 'card'}
	<article class="card" class:live style="--cat:{categoryColor(p.category)}" aria-label="{p.category} phrase">
		{#if live}
			<div class="livebg"><LiveBars values={crate.meter} color="var(--cat)" height="100%" gap={5} align="end" /></div>
		{/if}
		<div class="head">
			{#if showCategory}<span class="cat">{p.category}</span>{/if}
			{@render badges()}
			{#if take && !live}<span class="took mono" title="You have a take of this line">{fmtSec(take.duration)}</span>{/if}
		</div>
		<blockquote class="quote" lang={p.lang}><RichText text={p.text} /></blockquote>
		<div class="foot">
			<div class="meta">
				{#if live}
					<span class="tone now"><span class="rec" aria-hidden="true"></span>{generating ? 'Speaking' : 'Playing'}</span>
					<span class="mono time">{generating ? fmtSec(studio.live?.seconds ?? 0) : `${fmtClock(crate.pos)} / ${fmtClock(take?.duration ?? 0)}`}</span>
				{:else}
					<span class="tone"><ToneGlyph id={p.tone} size={14} />{toneLabel}</span>
					<span class="voice {p.voice}">{VOICE_LABEL[p.voice]}</span>
				{/if}
			</div>
			<div class="actions">
				{@render playBtn(false)}
				<button class="btn btn-quiet btn-sm remix" onclick={() => crate.openRemix(p)} aria-label="Remix “{p.text}”">Remix</button>
			</div>
		</div>
	</article>
{:else}
	<article class="row" class:live style="--cat:{categoryColor(p.category)}" aria-label="{p.category} phrase">
		{@render playBtn(true)}
		<div class="body">
			<p class="text" lang={p.lang}><RichText text={p.text} /></p>
			<div class="sub">
				{#if live}
					<div class="rbars"><LiveBars values={crate.meter} color="var(--cat)" height={18} gap={3} thin /></div>
				{:else}
					<span class="tone"><ToneGlyph id={p.tone} size={13} />{toneLabel}</span>
					<span class="sep">·</span>
					<span class="voice {p.voice}">{VOICE_LABEL[p.voice]}</span>
					{#if showCategory}<span class="sep">·</span><span class="cat2">{p.category}</span>{/if}
				{/if}
				{@render badges()}
			</div>
		</div>
		<button class="remix-r" onclick={() => crate.openRemix(p)} aria-label="Remix “{p.text}”">Remix <Icon name="chevronRight" size={16} /></button>
	</article>
{/if}

<style>
	.card {
		position: relative;
		display: flex;
		flex-direction: column;
		height: 228px;
		padding: 16px 16px 14px;
		border-radius: 14px;
		background: var(--surface);
		box-shadow: inset 0 0 0 1px var(--line);
		overflow: hidden;
		transition:
			transform 160ms var(--ease),
			box-shadow 160ms var(--ease);
	}
	.card::before {
		content: '';
		position: absolute;
		inset: 0 0 auto;
		height: 4px;
		background: var(--cat);
	}
	.card:hover,
	.card:focus-within {
		transform: translateY(-2px);
		box-shadow:
			inset 0 0 0 1px var(--line),
			var(--shadow-sm);
	}
	.card.live {
		box-shadow:
			inset 0 0 0 1.5px var(--cat),
			var(--shadow-sm);
	}
	.head {
		display: flex;
		align-items: center;
		flex-wrap: wrap;
		gap: 6px;
		min-height: 20px;
		margin-bottom: 8px;
	}
	.cat {
		font: 600 11px/1 var(--font-ui);
		letter-spacing: 0.08em;
		text-transform: uppercase;
		color: var(--text-2);
	}
	.took {
		margin-left: auto;
		font-size: 11.5px;
		color: var(--text-2);
	}
	.flag {
		display: inline-flex;
		align-items: center;
		gap: 4px;
		height: 20px;
		padding: 0 7px;
		border-radius: 999px;
		font-size: 11px;
		font-weight: 600;
	}
	.flag.q {
		background: var(--primary-tint);
		color: var(--primary-text);
	}
	.flag.x {
		background: var(--error-tint);
		color: var(--error);
	}
	.quote {
		margin: 0;
		flex: 0 1 auto;
		font: 500 19px/26px var(--font-display);
		letter-spacing: -0.005em;
		color: var(--text);
		display: -webkit-box;
		-webkit-line-clamp: 4;
		line-clamp: 4;
		-webkit-box-orient: vertical;
		overflow: hidden;
	}
	.quote::before {
		content: '“';
	}
	.quote::after {
		content: '”';
	}
	.foot {
		display: flex;
		align-items: flex-end;
		gap: 10px;
		margin-top: auto;
		padding-top: 10px;
		min-height: 44px;
	}
	.meta {
		display: grid;
		gap: 3px;
		flex: 1;
		min-width: 0;
		font-size: 13px;
	}
	.tone {
		display: inline-flex;
		align-items: center;
		gap: 6px;
		color: var(--text-2);
	}
	.voice {
		font-weight: 600;
		font-size: 13px;
	}
	.voice.female {
		color: var(--she);
	}
	.voice.male {
		color: var(--he);
	}
	.livebg {
		position: absolute;
		left: 12px;
		right: 12px;
		bottom: 0;
		height: 54%;
		opacity: 0.3;
		pointer-events: none;
		-webkit-mask-image: linear-gradient(to top, #000 55%, transparent);
		mask-image: linear-gradient(to top, #000 55%, transparent);
	}
	.head,
	.quote,
	.foot {
		position: relative;
	}
	.now {
		color: var(--text);
		font-weight: 600;
	}
	.rec {
		width: 8px;
		height: 8px;
		border-radius: 999px;
		background: var(--cat);
		animation: blink 1s ease-in-out infinite;
	}
	@keyframes blink {
		50% {
			opacity: 0.3;
		}
	}
	.time {
		font-size: 12px;
		color: var(--text-2);
	}
	.actions {
		display: flex;
		align-items: center;
		gap: 2px;
		margin-left: auto;
	}
	.remix {
		font-weight: 600;
	}

	/* list rows */
	.row {
		display: grid;
		grid-template-columns: auto minmax(0, 1fr) auto;
		align-items: center;
		gap: 14px;
		min-height: 72px;
		padding: 10px 12px 10px 10px;
		border-radius: 12px;
		position: relative;
	}
	.row::before {
		content: '';
		position: absolute;
		left: 0;
		top: 16px;
		bottom: 16px;
		width: 3px;
		border-radius: 3px;
		background: var(--cat);
		opacity: 0;
	}
	.row:hover {
		background: var(--surface);
	}
	.row.live {
		background: var(--surface);
	}
	.row.live::before {
		opacity: 1;
	}
	.text {
		font: 500 16px/22px var(--font-display);
		display: -webkit-box;
		-webkit-line-clamp: 2;
		line-clamp: 2;
		-webkit-box-orient: vertical;
		overflow: hidden;
	}
	.sub {
		display: flex;
		align-items: center;
		flex-wrap: wrap;
		gap: 4px 8px;
		margin-top: 4px;
		font-size: 12.5px;
		color: var(--text-2);
	}
	.sub .voice {
		font-size: 12.5px;
	}
	.sep {
		color: var(--text-3);
	}
	.cat2 {
		color: var(--text-2);
	}
	.rbars {
		width: 120px;
	}
	.remix-r {
		display: inline-flex;
		align-items: center;
		gap: 2px;
		height: 36px;
		padding: 0 6px 0 12px;
		border-radius: 999px;
		color: var(--text-2);
		font-weight: 600;
		font-size: 13px;
	}
	.remix-r:hover {
		color: var(--text);
		background: var(--surface-2);
	}
</style>
