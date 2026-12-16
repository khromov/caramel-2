<!--
  Takes as numbered footnotes, newest on top: play/stop with progress, retake, recreate (restores
  the settings and locks the seed), WAV and MP3, lock seed, remove. Past ten, the rest collapse.
-->
<script lang="ts">
	import { fly } from 'svelte/transition';
	import type { LineTake } from '../../../lib/app/studio.svelte';
	import { useDesk, type Interrupted } from './desk.svelte';
	import Icon from './Icon.svelte';
	import Pop from './Pop.svelte';
	import { STEP_NAME, VOICE_LABEL, excerpt, fmtSec, speedOf, toneName } from './util';

	const desk = useDesk();
	const studio = desk.studio;

	const lineTakes = $derived(studio.takes.filter((t): t is LineTake => t.kind === 'line'));
	const numbers = $derived.by(() => {
		void studio.takes;
		return desk.numbers();
	});
	type Item = { kind: 'take'; take: LineTake; no: number } | { kind: 'lost'; lost: Interrupted; no: number };
	const items = $derived.by((): Item[] => {
		const all: Item[] = [
			...desk.interrupted.map((lost) => ({ kind: 'lost' as const, lost, no: lost.no })),
			...lineTakes.map((take) => ({ kind: 'take' as const, take, no: numbers.get(take.id) ?? 0 }))
		];
		return all.sort((a, b) => b.no - a.no);
	});
	let showEarlier = $state(false);
	const first = $derived(items.slice(0, 10));
	const earlier = $derived(items.slice(10));
	let saving = $state<string | null>(null);

	const sup = (n: number) =>
		String(n)
			.split('')
			.map((d) => '⁰¹²³⁴⁵⁶⁷⁸⁹'[Number(d)])
			.join('');

	async function save(t: LineTake, f: 'wav' | 'mp3', no: number) {
		saving = `${t.id}-${f}`;
		try {
			await studio.download(t, f);
			desk.say(`Footnote ${no} saved as ${f.toUpperCase()}.`);
		} finally {
			saving = null;
		}
	}
	function togglePlay(t: LineTake) {
		if (studio.playing?.takeId === t.id) studio.stopPlayback();
		else studio.play(t);
	}
	function clearAll() {
		studio.stopPlayback();
		for (const t of lineTakes) studio.removeTake(t);
		desk.interrupted = [];
		desk.say('Footnotes cleared.');
	}
</script>

{#snippet footnote(item: Item)}
	{#if item.kind === 'lost'}
		{@const l = item.lost}
		<li class="fn lost" in:fly={{ y: -8, duration: desk.dur(160) }}>
			<span class="no" aria-hidden="true">{sup(item.no)}</span>
			<div class="body">
				<p class="meta">
					<span class="sr-only">Footnote {item.no}, interrupted:</span>
					<s><i class="tn">{toneName(l.tone)}</i> · <span class="sc">{VOICE_LABEL[l.voice]}</span> · <span class="mono">No. {l.seed}</span></s>
					<span class="flag sc">interrupted</span>
				</p>
				<p class="ex"><s>“{excerpt(l.text)}”</s></p>
			</div>
			<div class="acts">
				<button class="tl sc" onclick={() => desk.recreate(l)}>Recreate</button>
				<button class="icon-btn" aria-label="Dismiss footnote {item.no}" onclick={() => desk.dismissInterrupted(l.id)}><Icon name="close" /></button>
			</div>
		</li>
	{:else}
		{@const t = item.take}
		{@const playing = studio.playing?.takeId === t.id}
		{@const x = speedOf(t.stats.msPerPatch)}
		<li class="fn" class:playing in:fly={{ y: -8, duration: desk.dur(160) }}>
			<span class="no" aria-hidden="true">{sup(item.no)}</span>
			<div class="body">
				<p class="meta">
					<span class="sr-only">Footnote {item.no}:</span>
					<i class="tn" class:custom={t.tone.id === 'custom'}>{toneName(t.tone)}</i>
					{#if t.tone.id === 'custom'}<span class="exp" title="Custom tone: experimental">Exp.</span>{/if}
					· <span class="sc">{VOICE_LABEL[t.voice].toLowerCase()}</span>
					· <span class="mono">No.&nbsp;{t.seed}</span>
					· <span class="sc">{STEP_NAME[t.steps].toLowerCase()}</span>
					· <span class="mono dur">{playing ? `${desk.frame.pos.toFixed(1)} / ` : ''}{fmtSec(t.duration)}</span>
				</p>
				<p class="ex">
					<span class="q">“{excerpt(t.text)}”</span>
					<span class="stats mono" class:slow={x < 1}>first sound {(t.stats.firstAudioMs / 1000).toFixed(2)} s · {x.toFixed(1)}× real time</span>
				</p>
				<span class="prog" aria-hidden="true"><span style:width="{playing ? Math.min(100, (100 * desk.frame.pos) / t.duration) : 0}%"></span></span>
			</div>
			<div class="acts">
				<button
					class="icon-btn play"
					aria-label="{playing ? 'Stop' : 'Play'} footnote {item.no}"
					title={playing ? 'Stop' : 'Play'}
					onclick={() => togglePlay(t)}
				>
					<Icon name={playing ? 'stop' : 'play'} />
				</button>
				<button
					class="tl sc"
					disabled={!studio.ready}
					title="Same line and settings, a new seed"
					aria-label="Retake footnote {item.no} with a new seed"
					onclick={() => studio.retake(t)}>Retake</button
				>
				<button
					class="tl sc"
					title="Restore its text, voice, tone and steps, and lock its seed"
					aria-label="Recreate footnote {item.no}: restore its settings and lock seed {t.seed}"
					onclick={() => desk.recreate(t)}>Recreate</button
				>
				<button class="tl sc" aria-label="Download footnote {item.no} as WAV" disabled={saving !== null} onclick={() => save(t, 'wav', item.no)}
					>{saving === `${t.id}-wav` ? 'Saving…' : 'WAV'}</button
				>
				<button class="tl sc" aria-label="Download footnote {item.no} as MP3" disabled={saving !== null} onclick={() => save(t, 'mp3', item.no)}
					>{saving === `${t.id}-mp3` ? 'Saving…' : 'MP3'}</button
				>
				<Pop label="More for footnote {item.no}">
					{#snippet trigger()}<Icon name="more" />{/snippet}
					{#snippet children(close)}
						<button
							role="menuitem"
							onclick={() => {
								desk.lockTakeSeed(t.seed);
								close();
							}}><Icon name="lock" /> Lock seed No. {t.seed}</button
						>
						<button
							role="menuitem"
							disabled={!studio.ready}
							onclick={() => {
								studio.retake(t);
								close();
							}}><Icon name="retake" /> Retake with a new seed</button
						>
						<hr />
						<button
							role="menuitem"
							onclick={() => {
								studio.removeTake(t);
								desk.say(`Footnote ${item.no} removed.`);
								close();
							}}><Icon name="close" /> Remove footnote</button
						>
					{/snippet}
				</Pop>
			</div>
		</li>
	{/if}
{/snippet}

<section class="fns" aria-labelledby="fn-h">
	<div class="fn-head">
		<h3 id="fn-h" class="label">Footnotes</h3>
		{#if items.length}
			<span class="count mono">{lineTakes.length} {lineTakes.length === 1 ? 'take' : 'takes'}</span>
			<button class="tl sc clear" onclick={clearAll}>Clear all</button>
		{/if}
	</div>
	{#if !items.length}
		<p class="empty">
			Each take is set here as a numbered footnote, newest on top. Every Speak draws a new seed unless you lock it; Recreate
			brings a take’s settings and seed back.
		</p>
	{:else}
		<ol>
			{#each first as item (item.kind === 'take' ? item.take.id : item.lost.id)}
				{@render footnote(item)}
			{/each}
		</ol>
		{#if earlier.length}
			<button class="tl sc earlier" aria-expanded={showEarlier} onclick={() => (showEarlier = !showEarlier)}>
				<Icon name="chevron" />
				{showEarlier ? 'Hide earlier footnotes' : `Earlier footnotes (${earlier.length})`}
			</button>
			{#if showEarlier}
				<ol>
					{#each earlier as item (item.kind === 'take' ? item.take.id : item.lost.id)}
						{@render footnote(item)}
					{/each}
				</ol>
			{/if}
		{/if}
	{/if}
</section>

<style>
	.fns {
		border-top: 1px solid var(--ink);
		padding-top: 10px;
	}
	.fn-head {
		display: flex;
		align-items: baseline;
		gap: 16px;
		margin-bottom: 8px;
	}
	.count {
		font-size: 12px;
		color: var(--ink-2);
	}
	.clear {
		margin-left: auto;
		color: var(--ink-2);
		font-size: 16px;
	}
	.empty {
		font: italic 400 16px/26px var(--text);
		color: var(--ink-2);
		max-width: 34em;
	}
	.fn {
		position: relative;
		display: grid;
		grid-template-columns: 28px 1fr auto;
		gap: 0 8px;
		padding: 12px 0 13px;
		border-bottom: 1px solid var(--hair);
	}
	.no {
		font: 500 26px/24px var(--display);
		color: var(--accent);
		text-align: right;
		padding-right: 2px;
	}
	.body {
		min-width: 0;
	}
	.meta {
		font-size: 16px;
		line-height: 24px;
		display: flex;
		flex-wrap: wrap;
		align-items: baseline;
		column-gap: 6px;
	}
	.meta .mono {
		font-size: 13px;
	}
	.tn {
		font-family: var(--display);
		font-size: 17px;
	}
	.tn.custom {
		max-width: 18em;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.ex {
		display: flex;
		align-items: baseline;
		gap: 12px;
		font: italic 400 16px/24px var(--text);
		color: var(--ink-2);
		min-width: 0;
	}
	.q {
		flex: 1;
		min-width: 0;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.stats {
		display: none;
		flex: none;
		font-style: normal;
		color: var(--ink-2);
		font-size: 12px;
	}
	.stats.slow {
		color: var(--warn-ink);
	}
	.fn:hover .stats,
	.fn:focus-within .stats {
		display: inline;
	}
	.prog {
		position: absolute;
		left: 36px;
		right: 0;
		bottom: -1px;
		height: 1px;
	}
	.prog span {
		display: block;
		height: 2px;
		background: var(--accent);
	}
	.acts {
		display: flex;
		align-items: center;
		gap: 12px;
		font-size: 17px;
		align-self: start;
	}
	.acts .icon-btn {
		width: 30px;
		height: 30px;
	}
	.play {
		border: 1px solid var(--ink);
		border-radius: 50%;
	}
	.playing .play {
		background: var(--ink);
		color: var(--paper);
	}
	.playing .play:hover {
		background: var(--ink) !important;
	}
	.lost .meta,
	.lost .ex {
		color: var(--ink-2);
	}
	.flag {
		color: var(--err);
		font-weight: 600;
	}
	.earlier {
		margin-top: 12px;
		color: var(--ink-2);
		font-size: 17px;
	}
	.earlier[aria-expanded='true'] :global(svg) {
		transform: rotate(180deg);
	}
	@media (max-width: 720px) {
		.fn {
			grid-template-columns: 22px 1fr;
		}
		.acts {
			grid-column: 2;
			margin-top: 6px;
			gap: 14px;
			flex-wrap: wrap;
		}
		.ex {
			flex-wrap: wrap;
			gap: 0 12px;
		}
		.q {
			flex-basis: 100%;
		}
		.stats {
			display: inline;
		}
		.prog {
			left: 30px;
		}
	}
</style>
