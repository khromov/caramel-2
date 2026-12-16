<!-- The browser panel: phrase library, scene (conversation) library and the take history. -->
<script lang="ts">
	import { CATEGORIES, CONVERSATIONS, LANGUAGES, PHRASES, CONVERSATION_CATEGORIES, language, type Phrase } from '../../../lib/app/library';
	import { TONES } from '../../../lib/app/tones';
	import type { Take } from '../../../lib/app/studio.svelte';
	import type { Booth } from './booth.svelte';
	import Icon from './Icon.svelte';
	import Wave from './Wave.svelte';
	import { EXPERIMENTAL_TIP, TONE_COLOR, VOICE_COLOR, VOICE_LABEL, estimateSeconds, plain, speedX, toneColor, toneTag } from './ui';

	let { booth, tab, pos, compact = false }: { booth: Booth; tab: 'phrases' | 'scenes' | 'takes'; pos: number; compact?: boolean } = $props();
	const studio = $derived(booth.studio);
	const uid = $props.id();

	let query = $state('');
	let lang = $state('en');
	let noteClosed = $state(false);
	let open = $state<Record<string, boolean>>({ Everyday: true });
	const exp = $derived(lang !== 'en' && lang !== 'all');
	const q = $derived(query.trim().toLowerCase());
	const langOk = (l: string) => lang === 'all' || l === lang;
	const phraseGroups = $derived(
		CATEGORIES.map((cat) => ({
			cat,
			items: PHRASES.filter((p) => p.category === cat && langOk(p.lang) && (!q || p.text.toLowerCase().includes(q) || cat.toLowerCase().includes(q)))
		})).filter((g) => g.items.length)
	);
	const phraseCount = $derived(phraseGroups.reduce((a, g) => a + g.items.length, 0));
	const sceneGroups = $derived(
		CONVERSATION_CATEGORIES.map((cat) => ({
			cat,
			items: CONVERSATIONS.filter(
				(c) => c.category === cat && langOk(c.lang) && (!q || c.title.toLowerCase().includes(q) || c.lines.some((l) => l.text.toLowerCase().includes(q)))
			)
		})).filter((g) => g.items.length)
	);
	const sceneCount = $derived(sceneGroups.reduce((a, g) => a + g.items.length, 0));
	const sceneSeconds = (c: (typeof CONVERSATIONS)[number]) => c.lines.reduce((a, l) => a + estimateSeconds(l.text), 0) + (c.lines.length - 1) * 0.3;

	/* takes */
	let fVoice = $state<'all' | 'female' | 'male'>('all');
	let fTone = $state('all');
	let expanded = $state<number | null>(null);
	const takes = $derived(
		studio.takes.filter((t) => {
			if (t.kind === 'conversation') return fVoice === 'all' && fTone === 'all';
			if (fVoice !== 'all' && t.voice !== fVoice) return false;
			if (fTone !== 'all' && t.tone.id !== fTone) return false;
			return true;
		})
	);
	const isPlaying = (t: Take, line?: number) => studio.playing?.takeId === t.id && studio.playing?.lineIndex === line;
	const ownerLabel = (t: Take) => {
		const o = booth.owner(t.id);
		return o ? `line ${o.session.clips.indexOf(o.clip) + 1} · ${o.session.title}` : 'preview';
	};
	const previewing = (p: Phrase) => booth.job?.kind === 'preview' && booth.job.phraseId === p.id;
	const notReady = $derived(!studio.hasWebGPU ? 'WebGPU unavailable in this browser' : !studio.ready ? 'Available when the engine is ready' : '');
	const allOpen = $derived(!!q);

	function dragStart(e: DragEvent, p: Phrase) {
		e.dataTransfer?.setData('application/x-caramel-phrase', p.id);
		e.dataTransfer?.setData('text/plain', p.text);
		if (e.dataTransfer) e.dataTransfer.effectAllowed = 'copy';
	}
</script>

{#snippet expTag(code: string)}
	<span class="exp" data-tip="Experimental: {EXPERIMENTAL_TIP}" aria-label="{language(code).name}, experimental: {EXPERIMENTAL_TIP}">EXP</span>
{/snippet}

{#snippet filters(count: number, noun: string)}
	<div class="filters">
		<label class="search">
			<Icon name="search" size={14} />
			<input type="search" bind:value={query} placeholder="Search {noun}" aria-label="Search {noun}" />
		</label>
		<div class="langrow">
			<label class="sr" for="{uid}-lang">Language</label>
			<select id="{uid}-lang" bind:value={lang} class:xsel={exp}>
				<option value="all">All languages</option>
				{#each LANGUAGES as l (l.code)}
					<option value={l.code}>{l.native}{l.experimental ? ' · Experimental' : ''}</option>
				{/each}
			</select>
			{#if exp}<span class="exp" data-tip="Experimental: {EXPERIMENTAL_TIP}" aria-label="Experimental: {EXPERIMENTAL_TIP}">EXP</span>{/if}
			<span class="count">{count}</span>
		</div>
		{#if (exp || lang === 'all') && !noteClosed}
			<p class="note" role="note">
				<Icon name="warn" size={12} />
				<span><b>Experimental:</b> {EXPERIMENTAL_TIP}</span>
				<button type="button" class="ib sm" aria-label="Dismiss note" onclick={() => (noteClosed = true)}><Icon name="x" size={12} /></button>
			</p>
		{/if}
	</div>
{/snippet}

<div class="br" class:compact>
	{#if tab === 'phrases'}
		{@render filters(phraseCount, `${PHRASES.length} phrases`)}
		<div class="list" role="region" aria-label="Phrase library">
			{#each phraseGroups as g (g.cat)}
				{@const isOpen = allOpen || !!open[g.cat]}
				<div class="cat">
					<button type="button" class="cath" aria-expanded={isOpen} onclick={() => (open[g.cat] = !isOpen)}>
						<span class="caret" class:open={isOpen}><Icon name="right" size={12} /></span>
						<span class="cn">{g.cat}</span>
						<span class="cc">{g.items.length}</span>
					</button>
					{#if isOpen}
						<div role="group" aria-label={g.cat}>
							{#each g.items as p (p.id)}
								<div class="ph">
									<button
										type="button"
										class="ib sm pv"
										aria-label={previewing(p) ? 'Stop preview' : `Preview: ${plain(p.text)}`}
										data-tip={notReady || (previewing(p) ? 'Stop the preview' : `Preview with ${p.voice === 'female' ? 'SHE' : 'HE'} · ${p.tone}`)}
										disabled={!previewing(p) && !booth.canRender}
										onclick={() => (previewing(p) ? studio.stop() : booth.previewPhrase(p))}
									>
										<Icon name={previewing(p) ? 'stop' : 'play'} size={12} />
									</button>
									<button
										type="button"
										class="use"
										draggable="true"
										ondragstart={(e) => dragStart(e, p)}
										data-tip="Click: load into the selected clip · double-click: add as a new clip · or drag onto a lane"
										onclick={() => booth.usePhrase(p)}
										ondblclick={() => booth.addPhrase(p)}
									>
										<span class="pt">{plain(p.text)}</span>
										<span class="pm">
											<span class="v" style:color={VOICE_COLOR[p.voice]}>{VOICE_LABEL[p.voice]}</span>
											<span class="tone"><i style:background={TONE_COLOR[p.tone]}></i>{p.tone}</span>
											{#if p.lang !== 'en'}{@render expTag(p.lang)}<span class="lc">{p.lang.toUpperCase()}</span>{/if}
										</span>
									</button>
									<button type="button" class="ib sm" aria-label="Add as a new clip" data-tip="Add as a new clip at the end" onclick={() => booth.addPhrase(p)}><Icon name="plus" size={12} /></button>
								</div>
							{/each}
						</div>
					{/if}
				</div>
			{:else}
				<p class="empty">No phrases match.</p>
			{/each}
		</div>
	{:else if tab === 'scenes'}
		{@render filters(sceneCount, `${CONVERSATIONS.length} scenes`)}
		<div class="list" role="region" aria-label="Scene library">
			{#each sceneGroups as g (g.cat)}
				<h4 class="sh">{g.cat}<span class="cc">{g.items.length}</span></h4>
				{#each g.items as c (c.id)}
					<button type="button" class="scene" data-tip="Open as a new session (a copy)" onclick={() => booth.openScene(c)}>
						<span class="sc-art" aria-hidden="true">
							{#each c.lines.slice(0, 6) as l, i (i)}<i style:background={VOICE_COLOR[l.speaker]} style:top="{l.speaker === 'female' ? 4 : 14}px" style:left="{4 + i * 5}px"></i>{/each}
						</span>
						<span class="sc-t">
							<span class="st">{c.title}</span>
							<span class="sm">{c.lines.length} lines · ≈ {Math.round(sceneSeconds(c))} s</span>
						</span>
						{#if c.lang !== 'en'}{@render expTag(c.lang)}{/if}
						<Icon name="right" size={12} />
					</button>
				{/each}
			{:else}
				<p class="empty">No scenes match.</p>
			{/each}
		</div>
	{:else}
		<div class="filters">
			<div class="langrow">
				<label class="sr" for="{uid}-fv">Voice</label>
				<select id="{uid}-fv" bind:value={fVoice}>
					<option value="all">All voices</option>
					<option value="female">SHE (female)</option>
					<option value="male">HE (male)</option>
				</select>
				<label class="sr" for="{uid}-ft">Tone</label>
				<select id="{uid}-ft" bind:value={fTone}>
					<option value="all">All tones</option>
					{#each TONES as t (t.id)}<option value={t.id}>{t.id}</option>{/each}
					<option value="custom">custom</option>
				</select>
				<span class="count">{takes.length}</span>
			</div>
		</div>
		<ul class="list takes" aria-label="All takes, newest first">
			{#each takes as t (t.id)}
				{@const on = studio.playing?.takeId === t.id}
				<li class="tk" class:on>
					<div class="tkr">
						<button type="button" class="ib sm" aria-label="{isPlaying(t) ? 'Stop' : 'Play'} {t.kind === 'line' ? plain(t.text) : t.title}" onclick={() => booth.playTake(t)}>
							<Icon name={isPlaying(t) ? 'stop' : 'play'} size={12} />
						</button>
						<div class="tki">
							{#if t.kind === 'line'}
								<span class="tt">{plain(t.text)}</span>
								<span class="tm">
									<span style:color={VOICE_COLOR[t.voice]}>{VOICE_LABEL[t.voice]}</span>
									<span class="tone"><i style:background={toneColor(t.tone)}></i>{toneTag(t.tone)}</span>
									<code>#{t.seed}</code>
									<code>{t.duration.toFixed(1)}s</code>
								</span>
								<span class="tm sub">
									{ownerLabel(t)} · 1st {Math.round(t.stats.firstAudioMs)} ms · <span class:slow={speedX(t.stats.msPerPatch) < 1}>{speedX(t.stats.msPerPatch).toFixed(1)}×</span>
								</span>
							{:else}
								<span class="tt"><Icon name="scenes" size={12} />{t.title}</span>
								<span class="tm"><span>{t.lines.length} lines</span><code>{t.duration.toFixed(1)}s</code><span>{t.steps} steps</span></span>
							{/if}
						</div>
					</div>
					<span class="wv"><Wave peaks={t.peaks} color={t.kind === 'line' ? VOICE_COLOR[t.voice] : '#9AA1AD'} bar={2} progress={on && studio.playing?.lineIndex === undefined ? pos / t.duration : -1} /></span>
					<div class="tka">
						{#if t.kind === 'line'}
							<button type="button" class="btn sm" aria-label="Retake: same line and settings, new seed" disabled={!booth.canRender} data-tip={notReady || 'Retake: same line and settings, new random seed'} onclick={() => booth.retake(t)}><Icon name="take" size={12} /><span class="rt">Retake</span></button>
						{:else}
							<button type="button" class="btn sm" aria-expanded={expanded === t.id} onclick={() => (expanded = expanded === t.id ? null : t.id)}><Icon name={expanded === t.id ? 'up' : 'down'} size={12} />Lines</button>
						{/if}
						<button type="button" class="btn sm" aria-label="Download WAV" onclick={() => studio.download(t, 'wav')}><Icon name="download" size={12} />WAV</button>
						<button type="button" class="btn sm" aria-label="Download MP3" onclick={() => studio.download(t, 'mp3')}><Icon name="download" size={12} />MP3</button>
						<button type="button" class="ib sm" aria-label="Remove take" data-tip="Remove from history" onclick={() => booth.removeTake(t)}><Icon name="x" size={12} /></button>
					</div>
					{#if t.kind === 'conversation' && expanded === t.id}
						<ol class="lines">
							{#each t.lines as l, i (i)}
								<li>
									<button type="button" class="ib sm" aria-label="{isPlaying(t, i) ? 'Stop' : 'Play'} line {i + 1}" onclick={() => booth.playTake(t, i)}><Icon name={isPlaying(t, i) ? 'stop' : 'play'} size={10} /></button>
									<span class="v" style:color={VOICE_COLOR[l.line.speaker]}>{VOICE_LABEL[l.line.speaker]}</span>
									<span class="lt">{plain(l.line.text)}</span>
									<code>{l.duration.toFixed(1)}s</code>
								</li>
							{/each}
						</ol>
					{/if}
				</li>
			{:else}
				<li class="empty">
					{studio.takes.length ? 'No takes match these filters.' : 'No takes yet. Every SPEAK adds one here, with its seed and stats.'}
				</li>
			{/each}
		</ul>
	{/if}
</div>

<style>
	.br {
		display: flex;
		flex-direction: column;
		min-height: 0;
		height: 100%;
	}
	.filters {
		display: flex;
		flex-direction: column;
		gap: 6px;
		padding: 8px 10px;
		border-bottom: 1px solid var(--line);
	}
	.search {
		display: flex;
		align-items: center;
		gap: 6px;
		height: 30px;
		padding: 0 8px;
		border: 1px solid var(--line);
		border-radius: 4px;
		background: var(--bg);
		color: var(--text-3);
	}
	.search:focus-within {
		border-color: var(--line-2);
	}
	.search input {
		flex: 1;
		min-width: 0;
		border: 0;
		background: none;
		color: var(--text);
		font: 13px var(--sans);
		outline: none;
	}
	.langrow {
		display: flex;
		align-items: center;
		gap: 6px;
	}
	select {
		height: 26px;
		min-width: 0;
		flex: 1;
		border: 1px solid var(--line);
		border-radius: 4px;
		background: var(--panel-2);
		color: var(--text);
		font: 500 12px var(--sans);
		padding: 0 4px;
	}
	select.xsel {
		border-color: rgb(245 184 61 / 0.6);
	}
	.count {
		font: 500 11px var(--mono);
		color: var(--text-2);
	}
	.exp {
		flex: none;
		font: 700 9px/1 var(--mono);
		letter-spacing: 0.06em;
		color: #1a1206;
		background: var(--amber);
		padding: 2px 4px;
		border-radius: 2px;
	}
	.note {
		display: flex;
		gap: 6px;
		align-items: flex-start;
		margin: 0;
		padding: 6px 4px 6px 8px;
		border-radius: 4px;
		background: rgb(245 184 61 / 0.08);
		border: 1px solid rgb(245 184 61 / 0.28);
		font-size: 11.5px;
		line-height: 1.45;
		color: var(--text);
	}
	.note > :global(svg) {
		color: var(--amber);
		margin-top: 2px;
	}
	.list {
		flex: 1;
		min-height: 0;
		overflow-y: auto;
		margin: 0;
		padding: 4px 0 12px;
		scrollbar-width: thin;
		scrollbar-color: var(--line-2) transparent;
	}
	.cath {
		display: flex;
		align-items: center;
		gap: 6px;
		width: 100%;
		height: 28px;
		padding: 0 10px 0 8px;
		border: 0;
		background: none;
		color: var(--text);
		font: 600 12px var(--sans);
		text-align: left;
		cursor: pointer;
	}
	.cath:hover {
		background: var(--panel-2);
	}
	.caret {
		display: inline-flex;
		color: var(--text-3);
		transition: transform 0.12s;
	}
	.caret.open {
		transform: rotate(90deg);
	}
	.cn {
		flex: 1;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.cc {
		font: 500 11px var(--mono);
		color: var(--text-3);
		margin-left: auto;
	}
	.ph {
		display: flex;
		align-items: flex-start;
		gap: 4px;
		padding: 4px 6px 4px 14px;
		border-left: 2px solid transparent;
	}
	.ph:hover {
		background: var(--panel-2);
		border-left-color: var(--line-2);
	}
	.pv {
		margin-top: 2px;
	}
	.use {
		flex: 1;
		min-width: 0;
		padding: 2px 0;
		border: 0;
		background: none;
		color: var(--text);
		font: inherit;
		text-align: left;
		cursor: pointer;
	}
	.pt {
		display: -webkit-box;
		-webkit-line-clamp: 2;
		line-clamp: 2;
		-webkit-box-orient: vertical;
		overflow: hidden;
		font-size: 12px;
		line-height: 16px;
	}
	.pm {
		display: flex;
		align-items: center;
		gap: 8px;
		margin-top: 3px;
		font: 600 10px/1 var(--mono);
		color: var(--text-2);
	}
	.tone {
		display: inline-flex;
		align-items: center;
		gap: 4px;
		text-transform: lowercase;
	}
	.tone i {
		width: 6px;
		height: 6px;
		border-radius: 50%;
	}
	.lc {
		color: var(--text-3);
	}
	.empty {
		padding: 16px 12px;
		margin: 0;
		color: var(--text-2);
		font-size: 12px;
		list-style: none;
	}
	.sh {
		display: flex;
		margin: 10px 10px 4px;
		font: 600 10px/1 var(--sans);
		letter-spacing: 0.08em;
		text-transform: uppercase;
		color: var(--text-2);
	}
	.scene {
		display: flex;
		align-items: center;
		gap: 8px;
		width: 100%;
		padding: 6px 10px;
		border: 0;
		background: none;
		color: var(--text-3);
		font: inherit;
		text-align: left;
		cursor: pointer;
	}
	.scene:hover {
		background: var(--panel-2);
		color: var(--text-2);
	}
	.sc-art {
		position: relative;
		flex: none;
		width: 38px;
		height: 24px;
		border-radius: 3px;
		background: var(--bg);
		border: 1px solid var(--line);
	}
	.sc-art i {
		position: absolute;
		width: 4px;
		height: 5px;
		border-radius: 1px;
	}
	.sc-t {
		flex: 1;
		min-width: 0;
		display: flex;
		flex-direction: column;
		gap: 2px;
	}
	.st {
		font: 500 12.5px var(--sans);
		color: var(--text);
		white-space: nowrap;
		overflow: hidden;
		text-overflow: ellipsis;
	}
	.sm {
		font: 500 10.5px var(--mono);
		color: var(--text-2);
	}
	.takes {
		list-style: none;
		padding: 0 0 12px;
	}
	.tk {
		display: flex;
		flex-direction: column;
		gap: 4px;
		padding: 8px 10px;
		border-bottom: 1px solid var(--line);
	}
	.tk.on {
		background: rgb(245 184 61 / 0.05);
	}
	.tkr {
		display: flex;
		gap: 6px;
		align-items: flex-start;
	}
	.tki {
		flex: 1;
		min-width: 0;
		display: flex;
		flex-direction: column;
		gap: 3px;
	}
	.tt {
		display: flex;
		align-items: center;
		gap: 5px;
		font-size: 12px;
		color: var(--text);
		white-space: nowrap;
		overflow: hidden;
		text-overflow: ellipsis;
	}
	.tm {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 4px 8px;
		font: 600 10px/1.2 var(--mono);
		color: var(--text-2);
	}
	.tm.sub {
		font-weight: 400;
		font-family: var(--sans);
		font-size: 11px;
	}
	.tm code {
		font: 500 10.5px var(--mono);
		color: var(--text);
	}
	.slow {
		color: var(--warn);
	}
	.wv {
		display: block;
		height: 18px;
		margin-left: 30px;
	}
	.tka {
		display: flex;
		gap: 3px;
		margin-left: 30px;
	}
	.tka :global(.btn.sm) {
		padding: 0 6px;
		gap: 4px;
	}
	.tka :global(.ib) {
		margin-left: auto;
	}
	.br:not(.compact) .rt {
		display: none;
	}
	.lines {
		margin: 2px 0 0 30px;
		padding: 0;
		list-style: none;
		display: flex;
		flex-direction: column;
		gap: 2px;
	}
	.lines li {
		display: flex;
		align-items: center;
		gap: 6px;
		font-size: 11.5px;
	}
	.lines .v {
		font: 700 9.5px var(--mono);
	}
	.lt {
		flex: 1;
		min-width: 0;
		white-space: nowrap;
		overflow: hidden;
		text-overflow: ellipsis;
		color: var(--text);
	}
	.lines code {
		font: 10px var(--mono);
		color: var(--text-2);
	}
	.v {
		font: 700 10px var(--mono);
	}
	.br.compact {
		height: auto;
	}
	.compact .list {
		overflow: visible;
		flex: none;
	}
	.compact .ph {
		padding: 6px 10px 6px 14px;
	}
	.compact .pt {
		font-size: 13px;
		line-height: 18px;
	}
	.compact .scene {
		padding: 10px 14px;
	}
	.compact .filters {
		padding: 10px 14px;
	}
	.compact .tk {
		padding: 10px 14px;
	}
</style>
