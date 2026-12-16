<!-- Mobile session view: one row per clip with its lane colour; tapping opens the inspector sheet. -->
<script lang="ts">
	import type { Booth, Clip, Session } from './booth.svelte';
	import Icon from './Icon.svelte';
	import Menu from './Menu.svelte';
	import Wave from './Wave.svelte';
	import { VOICE_COLOR, VOICE_LABEL, plain, toneColor, toneTag } from './ui';

	let { booth, session, pos, onopen }: { booth: Booth; session: Session; pos: number; onopen: (c: Clip) => void } = $props();
	const studio = $derived(booth.studio);
	const playingId = (c: Clip) => (c.takes.some((t) => t.take.id === studio.playing?.takeId) ? studio.playing!.takeId : null);
	let menuFor = $state<Clip | null>(null);
	let menuOpen = $state(false);
	let at = $state<{ x: number; y: number } | null>(null);
	function more(e: MouseEvent, c: Clip) {
		const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
		menuFor = c;
		at = { x: r.right, y: r.bottom };
		menuOpen = true;
	}
</script>

<ol class="cl" aria-label="Lines in {session.title}">
	{#each session.clips as c, i (c.id)}
		{@const st = booth.clipState(c)}
		{@const sm = booth.streamed(c)}
		<li class="row {st}" class:sel={session.selectedId === c.id} style:--c={VOICE_COLOR[c.speaker]}>
			<button type="button" class="main" onclick={() => onopen(c)} aria-label="Line {i + 1}, {c.speaker === 'female' ? 'she' : 'he'}, {toneTag(c.tone)}: {plain(c.text) || 'empty'}. Open inspector">
				<span class="who">{VOICE_LABEL[c.speaker]}<span class="n">{i + 1}</span></span>
				<span class="mid">
					<span class="tx">{plain(c.text) || 'Empty line'}</span>
					<span class="meta"><i style:background={toneColor(c.tone)}></i>{toneTag(c.tone)}{#if c.active}<span>· T{c.active.n}</span>{/if}{#if st === 'stale'}<span class="warn">· edited</span>{/if}</span>
				</span>
				<span class="wv">
					{#if st === 'rendering' || st === 'streamed'}
						<Wave peaks={sm?.levels.flatMap((l) => [l, l * 0.6, l * 0.85]) ?? []} color="var(--c)" bar={2} />
					{:else if c.active}
						<Wave peaks={c.active.take.peaks} color="var(--c)" bar={2} progress={playingId(c) === c.active.take.id ? pos / c.active.take.duration : -1} />
					{/if}
				</span>
				<span class="dur">
					{#if st === 'rendering'}<span class="amber">REC</span>
					{:else if st === 'streamed'}{(sm?.seconds ?? 0).toFixed(1)} s
					{:else if st === 'queued'}queued
					{:else if st === 'interrupted'}<span class="err">interrupted</span>
					{:else if c.active}{c.active.take.duration.toFixed(1)} s
					{:else}≈ {c.estimate.toFixed(0)} s{/if}
				</span>
			</button>
			<button type="button" class="ib" aria-label="Actions for line {i + 1}" onclick={(e) => more(e, c)}><Icon name="more" /></button>
		</li>
	{/each}
</ol>
<div class="adds">
	<button type="button" class="btn" style:--c={VOICE_COLOR.female} onclick={() => onopen(booth.addClip(session, { speaker: 'female' }))}><Icon name="plus" size={14} />Add SHE line</button>
	<button type="button" class="btn" style:--c={VOICE_COLOR.male} onclick={() => onopen(booth.addClip(session, { speaker: 'male' }))}><Icon name="plus" size={14} />Add HE line</button>
</div>

<Menu label="Line actions" bind:open={menuOpen} {at} align="end">
	{#if menuFor}
		{@const c = menuFor}
		{@const i = session.clips.indexOf(c)}
		<button type="button" class="mi" role="menuitem" disabled={!booth.canRender || !c.text.trim()} onclick={() => booth.speakClip(session, c)}><Icon name="record" size={12} />Speak</button>
		<button type="button" class="mi" role="menuitem" disabled={!booth.canRender || !c.text.trim()} onclick={() => booth.speakClip(session, c, true)}><Icon name="dice" />New take</button>
		<button type="button" class="mi" role="menuitem" disabled={!c.active} onclick={() => c.active && booth.playTake(c.active.take)}><Icon name="play" size={12} />Play</button>
		<button type="button" class="mi" role="menuitem" disabled={i <= 0} onclick={() => booth.moveClip(session, c, i - 1)}><Icon name="up" />Move up</button>
		<button type="button" class="mi" role="menuitem" disabled={i >= session.clips.length - 1} onclick={() => booth.moveClip(session, c, i + 1)}><Icon name="down" />Move down</button>
		<button type="button" class="mi" role="menuitem" onclick={() => booth.switchSpeaker(session, c)}><Icon name="swap" />Switch to {c.speaker === 'female' ? 'HE' : 'SHE'}</button>
		<button type="button" class="mi" role="menuitem" disabled={!c.active} onclick={() => booth.exportClip(c, 'wav')}><Icon name="download" />Download WAV</button>
		<button type="button" class="mi" role="menuitem" disabled={!c.active} onclick={() => booth.exportClip(c, 'mp3')}><Icon name="download" />Download MP3</button>
		<button type="button" class="mi danger" role="menuitem" onclick={() => booth.removeClip(session, c)}><Icon name="trash" />Delete</button>
	{/if}
</Menu>

<style>
	.cl {
		list-style: none;
		margin: 0;
		padding: 8px 8px 0;
		display: flex;
		flex-direction: column;
		gap: 4px;
	}
	.row {
		position: relative;
		display: flex;
		align-items: center;
		min-height: 64px;
		border-radius: 4px;
		background: var(--panel);
		border: 1px solid var(--line);
		overflow: hidden;
		padding-right: 4px;
	}
	.row::before {
		content: '';
		position: absolute;
		left: 0;
		top: 0;
		bottom: 0;
		width: 4px;
		background: var(--c);
	}
	.row.sel {
		border-color: var(--text-2);
	}
	.row.idle::before,
	.row.queued::before,
	.row.empty::before {
		opacity: 0.4;
	}
	.row.rendering {
		border-color: var(--amber);
		background:
			repeating-linear-gradient(135deg, rgb(42 46 54 / 0.7) 0 4px, transparent 4px 9px),
			var(--panel);
	}
	.row.stale {
		border-color: rgb(251 191 36 / 0.5);
		border-style: dashed;
	}
	.row.interrupted {
		border-color: var(--danger);
	}
	.main {
		flex: 1;
		min-width: 0;
		display: flex;
		align-items: center;
		gap: 10px;
		padding: 8px 4px 8px 14px;
		border: 0;
		background: none;
		color: var(--text);
		font: inherit;
		text-align: left;
		cursor: pointer;
	}
	.who {
		display: flex;
		flex-direction: column;
		align-items: center;
		gap: 3px;
		width: 28px;
		flex: none;
		font: 700 11px/1 var(--mono);
		color: var(--c);
	}
	.n {
		font-weight: 500;
		color: var(--text-3);
	}
	.mid {
		flex: 1;
		min-width: 0;
		display: flex;
		flex-direction: column;
		gap: 5px;
	}
	.tx {
		font-size: 13.5px;
		line-height: 18px;
		white-space: nowrap;
		overflow: hidden;
		text-overflow: ellipsis;
	}
	.meta {
		display: flex;
		align-items: center;
		gap: 5px;
		font: 600 10px/1 var(--mono);
		text-transform: uppercase;
		color: var(--text-2);
	}
	.meta i {
		width: 6px;
		height: 6px;
		border-radius: 50%;
	}
	.warn {
		color: var(--warn);
	}
	.wv {
		display: block;
		width: 46px;
		height: 26px;
		flex: none;
	}
	.dur {
		width: 46px;
		flex: none;
		text-align: right;
		font: 500 11px var(--mono);
		color: var(--text-2);
	}
	.amber {
		color: var(--amber);
	}
	.err {
		color: var(--danger);
	}
	.adds {
		display: flex;
		gap: 8px;
		padding: 10px 8px;
	}
	.adds :global(.btn) {
		flex: 1;
		justify-content: center;
		height: 40px;
		border-style: dashed;
		color: var(--c);
	}
</style>
