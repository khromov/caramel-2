<!--
  III. The Index: the phrase library as the index at the back of the paper. Categories with dotted
  leaders and counts in three columns (an accordion on phones), a language row with daggers for
  experimental languages, search, ▶ preview and ↑ send to The Line.
-->
<script lang="ts">
	import { tick } from 'svelte';
	import { slide } from 'svelte/transition';
	import { CATEGORIES, LANGUAGES, PHRASES, language, type Phrase } from '../../../lib/app/library';
	import { useDesk } from './desk.svelte';
	import Icon from './Icon.svelte';
	import { VOICE_LABEL, excerpt } from './util';

	const desk = useDesk();
	const studio = desk.studio;
	const EXP_TIP = 'Caramel-2 is trained on English only; other languages may sound wrong.';
	const PER = 4;

	let lang = $state('en');
	let query = $state('');
	let searching = $state(false);
	let open = $state<Record<string, boolean>>({});
	let searchEl: HTMLInputElement | undefined = $state();

	const current = $derived(language(lang));
	const q = $derived(query.trim().toLowerCase());
	const pool = $derived(PHRASES.filter((p) => p.lang === lang && (!q || p.text.toLowerCase().includes(q) || p.category.toLowerCase().includes(q))));
	const groups = $derived(CATEGORIES.map((cat) => ({ cat, items: pool.filter((p) => p.category === cat) })).filter((g) => g.items.length));
	const counts = $derived(Object.fromEntries(LANGUAGES.map((l) => [l.code, PHRASES.filter((p) => p.lang === l.code).length])));

	function shown(g: { cat: string; items: Phrase[] }): Phrase[] {
		if (q || open[g.cat]) return g.items;
		return desk.mobile ? [] : g.items.slice(0, PER);
	}
	async function toggleSearch() {
		searching = !searching;
		if (!searching) query = '';
		else {
			await tick();
			searchEl?.focus();
		}
	}
	function langKeys(e: KeyboardEvent) {
		const i = LANGUAGES.findIndex((l) => l.code === lang);
		if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;
		e.preventDefault();
		const n = LANGUAGES[(i + (e.key === 'ArrowRight' ? 1 : LANGUAGES.length - 1)) % LANGUAGES.length];
		lang = n.code;
		(e.currentTarget as HTMLElement).querySelector<HTMLElement>(`[data-lang="${n.code}"]`)?.focus();
	}
</script>

<section id="index" class="sec" aria-labelledby="index-h">
	<div class="wrap">
		<header class="sh">
			<h2 id="index-h"><span class="num">III.</span> <span class="sc">The Index</span></h2>
			<p class="total mono">{PHRASES.length} phrases · {LANGUAGES.length} languages</p>
		</header>

		<div class="filters">
			<div class="langs" role="radiogroup" aria-label="Language" tabindex="-1" onkeydown={langKeys}>
				{#each LANGUAGES as l, i (l.code)}
					<span class="li">
					<button
						role="radio"
						data-lang={l.code}
						aria-checked={lang === l.code}
						tabindex={lang === l.code ? 0 : -1}
						class="lang"
						lang={l.code}
						title={l.experimental ? `${l.name} (${counts[l.code]}). Experimental: ${EXP_TIP}` : `${l.name} (${counts[l.code]})`}
						aria-label="{l.name}{l.experimental ? ', experimental' : ''}, {counts[l.code]} phrases"
						onclick={() => (lang = l.code)}
					>
						{l.native}{#if l.experimental}<span class="dagger" aria-hidden="true">†</span>{/if}
					</button>{#if i < LANGUAGES.length - 1}<span class="sep" aria-hidden="true">·</span>{/if}
					</span>
				{/each}
			</div>
			<button class="icon-btn search-t" aria-expanded={searching} aria-controls="index-search" aria-label={searching ? 'Close search' : 'Search the index'} onclick={toggleSearch}>
				<Icon name={searching ? 'close' : 'search'} />
			</button>
		</div>

		{#if searching}
			<div class="search" transition:slide={{ duration: desk.dur(160) }}>
				<label class="sr-only" for="index-search">Search phrases</label>
				<input
					bind:this={searchEl}
					id="index-search"
					type="search"
					placeholder="Search the index: words or a category…"
					bind:value={query}
					onkeydown={(e) => {
						if (e.key === 'Escape') {
							e.preventDefault();
							e.stopPropagation();
							toggleSearch();
						}
					}}
				/>
				<span class="mono found" aria-live="polite">{pool.length} found</span>
			</div>
		{/if}

		{#if current.experimental}
			<p class="exp-banner">
				<span class="exp" title={EXP_TIP}>Experimental</span>
				{current.name}: {EXP_TIP}
			</p>
		{/if}

		{#if !groups.length}
			<p class="none">Nothing in the index matches “{query}”.</p>
		{/if}

		<div class="cols">
			{#each groups as g (g.cat)}
				{@const items = shown(g)}
				{@const expanded = !!(q || open[g.cat])}
				<div class="cat">
					<h3>
						<button
							class="cat-h"
							aria-expanded={desk.mobile ? expanded : undefined}
							onclick={() => (open = { ...open, [g.cat]: !open[g.cat] })}
							disabled={!desk.mobile && g.items.length <= PER && !q}
						>
							<span class="sc name">{g.cat}</span>
							<span class="leader" aria-hidden="true"></span>
							<span class="mono n">{g.items.length}</span>
							<span class="chev" aria-hidden="true"><Icon name="chevron" size={14} /></span>
						</button>
					</h3>
					<ul>
						{#each items as p (p.id)}
							{@const previewing = desk.previewId === p.id}
							<li class="entry" class:previewing>
								<button
									class="icon-btn pv"
									disabled={!studio.ready && !previewing}
									aria-label="{previewing ? 'Stop preview' : 'Preview'}: {excerpt(p.text)}"
									title={studio.ready || previewing ? `Preview: ${p.tone}, ${VOICE_LABEL[p.voice].toLowerCase()}` : 'Preview after the model is ready'}
									onclick={() => desk.previewPhrase(p)}
								>
									<Icon name={previewing ? 'stop' : 'play'} size={13} />
								</button>
								<div class="e-body">
									<p class="e-t" lang={p.lang} dir="auto">{excerpt(p.text)}</p>
									<p class="e-m">
										<i>{p.tone}</i> · <span class="sc">{VOICE_LABEL[p.voice].toLowerCase()}</span>
										{#if p.lang !== 'en'}<span class="exp" title={EXP_TIP}>Experimental</span>{/if}
									</p>
								</div>
								<button class="icon-btn send" aria-label="Send to The Line: {excerpt(p.text)}" title="Send to The Line (text, tone and voice)" onclick={() => desk.sendPhrase(p)}>
									<Icon name="send" />
								</button>
							</li>
						{/each}
					</ul>
					{#if !desk.mobile && !q && g.items.length > PER}
						<button class="tl more" aria-expanded={!!open[g.cat]} onclick={() => (open = { ...open, [g.cat]: !open[g.cat] })}>
							{open[g.cat] ? 'Fewer' : `All ${g.items.length}`} <Icon name="chevron" size={13} />
						</button>
					{/if}
				</div>
			{/each}
		</div>

		<p class="footnote"><span class="dagger">†</span> Experimental: {EXP_TIP}</p>
	</div>
</section>

<style>
	.sec {
		padding: 0 0 112px;
		scroll-margin-top: var(--mast);
	}
	.sh {
		display: flex;
		align-items: baseline;
		justify-content: space-between;
		gap: 24px;
		border-top: 2px solid var(--ink);
		padding-top: 12px;
		margin-bottom: 24px;
	}
	.sh h2 {
		display: flex;
		align-items: baseline;
		gap: 12px;
		font: 500 22px/28px var(--text);
		letter-spacing: 0.08em;
	}
	.sh .num {
		font: italic 400 32px/28px var(--display);
		letter-spacing: 0;
		color: var(--accent);
	}
	.total {
		font-size: 13px;
		color: var(--ink-2);
	}
	.filters {
		display: flex;
		align-items: flex-start;
		gap: 16px;
		padding-bottom: 16px;
		border-bottom: 1px solid var(--hair);
	}
	.langs {
		display: flex;
		flex-wrap: wrap;
		align-items: baseline;
		gap: 2px 8px;
		flex: 1;
		font-size: 17px;
	}
	.langs:focus {
		outline: none;
	}
	.lang {
		color: var(--ink-2);
		border-bottom: 2px solid transparent;
		padding: 2px 0;
		line-height: 26px;
		transition: color 120ms ease, border-color 120ms ease;
	}
	.lang:hover {
		color: var(--ink);
	}
	.lang[aria-checked='true'] {
		color: var(--ink);
		border-bottom-color: var(--accent);
	}
	.li {
		display: inline-flex;
		align-items: baseline;
		gap: 8px;
		white-space: nowrap;
	}
	.sep {
		color: var(--ink-2);
		opacity: 0.6;
	}
	.dagger {
		color: var(--accent);
		margin-left: 1px;
	}
	.search {
		display: flex;
		align-items: center;
		gap: 16px;
		padding: 16px 0;
		border-bottom: 1px solid var(--hair);
	}
	.search input {
		flex: 1;
		background: transparent;
		border: 0;
		border-bottom: 1px solid var(--ink);
		font: italic 400 22px/32px var(--display);
		padding: 4px 0;
	}
	.search input:focus {
		outline: none;
		border-bottom-color: var(--accent);
	}
	.found {
		font-size: 13px;
		color: var(--ink-2);
	}
	.exp-banner {
		display: flex;
		align-items: center;
		gap: 10px;
		margin-top: 16px;
		font-style: italic;
		color: var(--ink-2);
	}
	.none {
		margin-top: 24px;
		font-style: italic;
		color: var(--ink-2);
	}
	.cols {
		columns: 3;
		column-gap: var(--gutter);
		column-rule: 1px solid var(--hair);
		margin-top: 28px;
	}
	.cat {
		break-inside: avoid;
		margin-bottom: 32px;
	}
	.cat h3 {
		font: inherit;
	}
	.cat-h {
		display: flex;
		align-items: baseline;
		gap: 8px;
		width: 100%;
		padding: 2px 0 6px;
		color: var(--ink);
	}
	.cat-h:disabled {
		cursor: default;
	}
	.name {
		font-size: 17px;
		font-weight: 600;
		letter-spacing: 0.08em;
	}
	.leader {
		flex: 1;
		border-bottom: 1.5px dotted color-mix(in srgb, var(--ink-2) 70%, transparent);
		transform: translateY(-4px);
	}
	.n {
		font-size: 13px;
		color: var(--ink-2);
	}
	.chev {
		display: none;
	}
	.entry {
		display: grid;
		grid-template-columns: 28px 1fr 28px;
		gap: 6px;
		padding: 6px 0;
		align-items: start;
	}
	.entry + .entry {
		border-top: 1px dotted var(--hair);
	}
	.entry .icon-btn {
		width: 28px;
		height: 28px;
	}
	.pv {
		border: 1px solid var(--ink);
		border-radius: 50%;
		width: 26px !important;
		height: 26px !important;
		margin-top: 2px;
	}
	.pv:disabled {
		border-color: var(--hair);
	}
	.previewing .pv {
		background: var(--ink);
		color: var(--paper);
	}
	.send {
		color: var(--ink-2);
		opacity: 0.8;
	}
	.entry:hover .send,
	.send:focus-visible {
		color: var(--accent);
		opacity: 1;
	}
	.e-t {
		font: 400 16px/23px var(--text);
	}
	.e-m {
		font-size: 14px;
		line-height: 20px;
		color: var(--ink-2);
		display: flex;
		align-items: baseline;
		gap: 4px;
		margin-top: 2px;
	}
	.e-m i {
		font-family: var(--display);
	}
	.e-m .exp {
		margin-left: 6px;
		font-size: 11px;
		line-height: 14px;
	}
	.more {
		margin-top: 6px;
		font-size: 15px;
		color: var(--ink-2);
		padding-left: 34px;
	}
	.more[aria-expanded='true'] :global(svg) {
		transform: rotate(180deg);
	}
	.footnote {
		margin-top: 16px;
		padding-top: 10px;
		border-top: 1px solid var(--hair);
		font-size: 15px;
		font-style: italic;
		color: var(--ink-2);
	}

	@media (max-width: 960px) {
		.cols {
			columns: 2;
		}
	}
	@media (max-width: 720px) {
		.sec {
			padding-bottom: 72px;
		}
		.total {
			display: none;
		}
		.langs {
			flex-wrap: nowrap;
			overflow-x: auto;
			scrollbar-width: none;
			padding-bottom: 4px;
			mask-image: linear-gradient(to right, #000 82%, transparent);
		}
		.lang {
			white-space: nowrap;
		}
		.cols {
			columns: 1;
			margin-top: 12px;
		}
		.cat {
			margin-bottom: 0;
			border-bottom: 1px solid var(--hair);
		}
		.cat-h {
			min-height: 48px;
			align-items: center;
			padding: 8px 0;
		}
		.leader {
			transform: none;
		}
		.chev {
			display: inline-flex;
			color: var(--ink-2);
		}
		.cat-h[aria-expanded='true'] .chev {
			transform: rotate(180deg);
		}
		.cat ul {
			padding-bottom: 8px;
		}
		.search input {
			font-size: 18px;
		}
	}
</style>
