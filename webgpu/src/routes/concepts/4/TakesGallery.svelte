<!-- Yours → Takes: every take as a card, filterable by starred, kind, voice and tone. -->
<script lang="ts">
	import type { Take } from '../../../lib/app/studio.svelte';
	import { TONES } from '../../../lib/app/tones';
	import { getCrate } from './crate.svelte';
	import { fmtClock, fmtSpeed, quote, speedX, TONE_COLORS, toneName, VOICE_LABEL } from './util';
	import Icon from './Icon.svelte';
	import Menu from './Menu.svelte';
	import ToneGlyph from './ToneGlyph.svelte';
	import Wave from './Wave.svelte';

	const crate = getCrate();
	const studio = crate.studio;
	let starredOnly = $state(false);
	let kind = $state<'all' | 'line' | 'conversation'>('all');
	let voice = $state<'any' | 'female' | 'male'>('any');
	let tone = $state<string>('any');

	const list = $derived(
		studio.takes.filter((t) => {
			if (starredOnly && !crate.starred.has(t.id)) return false;
			if (kind !== 'all' && t.kind !== kind) return false;
			if (voice !== 'any' && (t.kind !== 'line' || t.voice !== voice)) return false;
			if (tone !== 'any' && (t.kind !== 'line' || t.tone.id !== tone)) return false;
			return true;
		})
	);

	function draftOf(t: Take) {
		return crate.drafts.find((d) => d.render?.takeId === t.id);
	}
</script>

<div class="tg">
	<header class="head">
		<div>
			<p class="eyebrow">Yours</p>
			<h2>Takes</h2>
			<p class="sub">{studio.takes.length} {studio.takes.length === 1 ? 'take' : 'takes'} this session · {crate.starred.size} starred · kept in memory until you close the tab, so download the ones you love.</p>
		</div>
		{#if studio.takes.length}
			<button class="btn btn-quiet btn-sm" onclick={() => (studio.clearTakes(), crate.starred.clear(), crate.phraseTakes.clear())}><Icon name="trash" size={16} /> Clear all</button>
		{/if}
	</header>

	<div class="filters" role="group" aria-label="Filters">
		<button class="chip" aria-pressed={starredOnly} onclick={() => (starredOnly = !starredOnly)}><Icon name={starredOnly ? 'star' : 'starOutline'} size={14} /> Starred</button>
		<span class="div" aria-hidden="true"></span>
		{#each [['all', 'All'], ['line', 'Lines'], ['conversation', 'Conversations']] as const as [k, l] (k)}
			<button class="chip" aria-pressed={kind === k} onclick={() => (kind = k)}>{l}</button>
		{/each}
		<span class="div" aria-hidden="true"></span>
		{#each [['any', 'Any voice'], ['female', 'She'], ['male', 'He']] as const as [k, l] (k)}
			<button class="chip" aria-pressed={voice === k} onclick={() => (voice = k)}>{l}</button>
		{/each}
		<span class="div" aria-hidden="true"></span>
		<button class="chip" aria-pressed={tone === 'any'} onclick={() => (tone = 'any')}>Any tone</button>
		{#each TONES as t (t.id)}
			<button class="chip" aria-pressed={tone === t.id} onclick={() => (tone = t.id)}><span style="color:{TONE_COLORS[t.id]}"><ToneGlyph id={t.id} size={13} /></span>{t.label}</button>
		{/each}
		<button class="chip" aria-pressed={tone === 'custom'} onclick={() => (tone = 'custom')}><ToneGlyph id="custom" size={13} />Custom</button>
	</div>

	{#if list.length}
		<div class="grid">
			{#each list as t (t.id)}
				{@const playing = crate.isPlaying(t)}
				{@const st = crate.starred.has(t.id)}
				<article class="card" class:playing>
					<div class="wv {t.kind === 'line' ? t.voice : 'conv'}">
						<Wave peaks={t.peaks} bars={56} height={56} progress={playing ? crate.pos / t.duration : 0} color={t.kind === 'line' ? `var(--${t.voice === 'female' ? 'she' : 'he'})` : 'var(--primary)'} rest="var(--text-3)" />
						<span class="dur mono">{fmtClock(t.duration)}</span>
					</div>
					<p class="n mono">#{t.id} · {t.kind === 'line' ? 'line' : 'conversation'}</p>
					{#if t.kind === 'line'}
						<p class="q">“{quote(t.text, 110)}”</p>
						<p class="meta mono">{VOICE_LABEL[t.voice]} · {toneName(t.tone)} · seed {t.seed} · {t.steps} steps</p>
					{:else}
						<p class="q">{t.title}</p>
						<p class="meta mono">{t.lines.length} lines · seeds {t.lines.map((l) => l.seed).slice(0, 3).join(', ')}{t.lines.length > 3 ? '…' : ''}</p>
					{/if}
					<div class="acts">
						<button class="play sm" class:active={playing} aria-label="{playing ? 'Stop' : 'Play'} take {t.id}" onclick={() => crate.togglePlay(t)}><Icon name={playing ? 'stop' : 'play'} size={16} /></button>
						<button class="icon-btn sm" aria-pressed={st} aria-label={st ? 'Unstar' : 'Star'} onclick={() => (st ? crate.starred.delete(t.id) : crate.starred.add(t.id))}><Icon name={st ? 'star' : 'starOutline'} size={18} /></button>
						<button class="btn btn-ghost btn-sm" onclick={() => studio.download(t, 'wav')} aria-label="Download take {t.id} as WAV"><Icon name="download" size={14} /> WAV</button>
						<button class="btn btn-ghost btn-sm" onclick={() => studio.download(t, 'mp3')} aria-label="Download take {t.id} as MP3"><Icon name="download" size={14} /> MP3</button>
						<Menu label="More for take {t.id}" cls="icon-btn sm" minWidth="230px">
							{#snippet trigger()}<Icon name="more" size={18} />{/snippet}
							{#snippet children(close)}
								{#if t.kind === 'line'}
									<button class="menu-item" role="menuitem" onclick={() => (crate.recreate(t), close())}><Icon name="refresh" size={16} /> Recreate in Remix</button>
									<button class="menu-item" role="menuitem" onclick={() => (crate.lockTakeSeed(t.seed), close())}><Icon name="lock" size={16} /> Lock this take's seed</button>
									<button class="menu-item" role="menuitem" disabled={!studio.hasWebGPU} onclick={() => (crate.retake(t), close())}><Icon name="retake" size={16} /> Retake (new seed)</button>
									<p class="menu-label mono small">first sound {(t.stats.firstAudioMs / 1000).toFixed(2)} s · {fmtSpeed(speedX(t.stats))}</p>
								{:else}
									{@const d = draftOf(t)}
									<button class="menu-item" role="menuitem" disabled={!d} onclick={() => (d && crate.openDraft(d), close())}><Icon name="rows" size={16} /> Open conversation</button>
								{/if}
								<div class="menu-sep"></div>
								<button class="menu-item danger" role="menuitem" onclick={() => (crate.removeTake(t), close())}><Icon name="trash" size={16} /> Remove</button>
							{/snippet}
						</Menu>
					</div>
				</article>
			{/each}
		</div>
	{:else}
		<div class="empty">
			<p>{studio.takes.length ? 'No takes match these filters.' : 'No takes yet. Press ▶ on any card, or Speak in Remix.'}</p>
			{#if !studio.takes.length}<button class="btn btn-primary btn-sm" onclick={() => (crate.view = { name: 'discover', category: null })}>Browse the library</button>{/if}
		</div>
	{/if}
</div>

<style>
	.tg {
		display: grid;
		gap: 20px;
	}
	.head {
		display: flex;
		align-items: flex-end;
		justify-content: space-between;
		gap: 16px;
	}
	h2 {
		margin-top: 4px;
		font: 700 28px/32px var(--font-display);
		letter-spacing: -0.02em;
	}
	.sub {
		margin-top: 4px;
		color: var(--text-2);
	}
	.filters {
		display: flex;
		flex-wrap: wrap;
		gap: 8px;
		align-items: center;
	}
	.filters .chip {
		height: 30px;
		padding: 0 12px;
	}
	.div {
		width: 1px;
		height: 20px;
		background: var(--line);
		margin: 0 2px;
	}
	.grid {
		display: grid;
		grid-template-columns: repeat(auto-fill, minmax(250px, 1fr));
		gap: 16px;
	}
	.card {
		display: grid;
		gap: 8px;
		padding: 14px;
		border-radius: 14px;
		background: var(--surface);
		box-shadow: inset 0 0 0 1px var(--line);
	}
	.card.playing {
		box-shadow: inset 0 0 0 1.5px var(--primary);
	}
	.wv {
		position: relative;
		padding: 10px 12px;
		border-radius: 10px;
		background: var(--surface-2);
	}
	.dur {
		position: absolute;
		right: 8px;
		bottom: 6px;
		font-size: 11px;
		color: var(--text-2);
		background: var(--surface-2);
		padding: 0 4px;
		border-radius: 4px;
	}
	.n {
		font-size: 11.5px;
		color: var(--primary-text);
	}
	.q {
		font: 500 16px/22px var(--font-display);
	}
	.meta {
		font-size: 11.5px;
		color: var(--text-2);
	}
	.acts {
		display: flex;
		align-items: center;
		gap: 4px;
		margin-top: 2px;
	}
	.acts .btn {
		height: 30px;
		padding: 0 10px;
	}
	.small {
		font-size: 11.5px;
		color: var(--text-2);
	}
	.empty {
		display: grid;
		justify-items: start;
		gap: 12px;
		padding: 28px;
		border-radius: 16px;
		background: var(--surface);
		color: var(--text-2);
	}
	@media (max-width: 720px) {
		.head {
			flex-wrap: wrap;
		}
		.filters {
			flex-wrap: nowrap;
			overflow-x: auto;
			margin: 0 -16px;
			padding: 0 16px;
			scrollbar-width: none;
		}
		h2 {
			font-size: 24px;
		}
	}
</style>
