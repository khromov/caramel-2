<!--
  The home surface: category tiles (scroll-snap carousel), then either shelves per category, one
  category's card grid / list, or search results across phrases and conversations.
-->
<script lang="ts">
	import { CATEGORIES, CONVERSATIONS, language, PHRASES, type Phrase } from '../../../lib/app/library';
	import { getCrate } from './crate.svelte';
	import { categoryColor, plain } from './util';
	import CoverArt from './CoverArt.svelte';
	import PhraseCard from './PhraseCard.svelte';
	import ConvoCover from './ConvoCover.svelte';
	import Icon from './Icon.svelte';
	import Menu from './Menu.svelte';

	let { mobile = false }: { mobile?: boolean } = $props();

	const crate = getCrate();
	const category = $derived(crate.view.name === 'discover' ? crate.view.category : null);
	const pool = $derived(PHRASES.filter((p) => crate.lang === 'all' || p.lang === crate.lang));
	const counts = $derived(
		pool.reduce<Record<string, number>>((a, p) => {
			a[p.category] = (a[p.category] ?? 0) + 1;
			return a;
		}, {})
	);
	const cats = $derived(CATEGORIES.filter((c) => counts[c]));
	const q = $derived(crate.query.trim().toLowerCase());

	const SORTS = { library: 'Library order', short: 'Shortest first', long: 'Longest first' } as const;
	function sorted(list: Phrase[]): Phrase[] {
		if (crate.sort === 'library') return list;
		const s = list.slice().sort((a, b) => plain(a.text).length - plain(b.text).length);
		return crate.sort === 'short' ? s : s.reverse();
	}

	const results = $derived(q ? sorted(pool.filter((p) => p.text.toLowerCase().includes(q) || p.category.toLowerCase().includes(q))) : []);
	const convResults = $derived(
		q
			? CONVERSATIONS.filter(
					(c) =>
						(crate.lang === 'all' || c.lang === crate.lang) &&
						(c.title.toLowerCase().includes(q) || c.category.toLowerCase().includes(q) || c.lines.some((l) => l.text.toLowerCase().includes(q)))
				)
			: []
	);
	const list = $derived(sorted(category ? pool.filter((p) => p.category === category) : pool));
	const flat = $derived(!!category || pool.length <= 30);
	const layout = $derived(mobile ? 'list' : crate.layout);
	const lang = $derived(language(crate.lang));

	let rail: HTMLDivElement | undefined = $state();
	let canL = $state(false);
	let canR = $state(true);
	function railEdges() {
		if (!rail) return;
		canL = rail.scrollLeft > 4;
		canR = rail.scrollLeft + rail.clientWidth < rail.scrollWidth - 4;
	}
	$effect(() => {
		void cats.length;
		requestAnimationFrame(railEdges);
	});
	const scrollRail = (dir: number) => rail?.scrollBy({ left: dir * rail.clientWidth * 0.8, behavior: 'smooth' });
	const pick = (c: string | null) => (crate.view = { name: 'discover', category: c });
</script>

{#snippet controls()}
	<div class="ctl">
		<Menu label="Sort: {SORTS[crate.sort]}" cls="btn btn-quiet btn-sm" align="end">
			{#snippet trigger()}{SORTS[crate.sort]} <Icon name="chevronDown" size={16} />{/snippet}
			{#snippet children(close)}
				{#each Object.entries(SORTS) as [k, v] (k)}
					<button
						class="menu-item"
						role="menuitemradio"
						aria-checked={crate.sort === k}
						onclick={() => {
							crate.sort = k as keyof typeof SORTS;
							close();
						}}
						>{v}{#if crate.sort === k}<span class="meta"><Icon name="check" size={16} /></span>{/if}</button
					>
				{/each}
			{/snippet}
		</Menu>
		{#if !mobile}
			<div class="seg" role="radiogroup" aria-label="Layout">
				<button role="radio" aria-checked={crate.layout === 'grid'} aria-label="Card grid" title="Card grid" onclick={() => (crate.layout = 'grid')}
					><Icon name="grid" size={16} /></button
				>
				<button role="radio" aria-checked={crate.layout === 'list'} aria-label="List rows" title="List rows" onclick={() => (crate.layout = 'list')}
					><Icon name="list" size={16} /></button
				>
			</div>
		{/if}
	</div>
{/snippet}

{#snippet phrases(items: Phrase[], showCategory: boolean)}
	{#if layout === 'grid'}
		<div class="grid">
			{#each items as p (p.id)}<PhraseCard phrase={p} {showCategory} />{/each}
		</div>
	{:else}
		<div class="rows">
			{#each items as p (p.id)}<PhraseCard phrase={p} variant="row" {showCategory} />{/each}
		</div>
	{/if}
{/snippet}

<div class="discover">
	{#if lang.experimental || crate.lang === 'all'}
		<p class="note" role="note">
			<span class="exp">Experimental</span>
			Caramel-2 is trained on English only. {crate.lang === 'all' ? 'Lines in other languages' : `${lang.name} lines`} may come out with accents and mistakes.
		</p>
	{/if}

	{#if q}
		<header class="sec-head">
			<div>
				<p class="eyebrow">Search</p>
				<h2>“{crate.query.trim()}”</h2>
				<p class="count">{results.length} {results.length === 1 ? 'line' : 'lines'} · {convResults.length} {convResults.length === 1 ? 'conversation' : 'conversations'}</p>
			</div>
			<button class="btn btn-ghost btn-sm" onclick={() => (crate.query = '')}><Icon name="x" size={16} /> Clear search</button>
		</header>
		{#if convResults.length}
			<div class="covers">
				{#each convResults.slice(0, 8) as c (c.id)}<ConvoCover convo={c} />{/each}
			</div>
		{/if}
		{#if results.length}
			{@render phrases(results, true)}
		{:else}
			<div class="empty">
				<p>No lines match “{crate.query.trim()}”{crate.lang !== 'all' ? ` in ${lang.name}` : ''}.</p>
				<button class="btn btn-primary btn-sm" onclick={() => crate.blankRemix()}><Icon name="pencil" size={16} /> Write it yourself</button>
			</div>
		{/if}
	{:else}
		{#if mobile}
			<div class="chips scroll" role="group" aria-label="Categories">
				<button class="chip" aria-pressed={!category} onclick={() => pick(null)}>All</button>
				{#each cats as c (c)}
					<button class="chip" aria-pressed={category === c} onclick={() => pick(c)}
						><span class="dot" style="color:{categoryColor(c)}"></span>{c}</button
					>
				{/each}
			</div>
		{:else}
			<section class="rail-wrap" aria-label="Categories">
				<div class="rail scroll" bind:this={rail} onscroll={railEdges}>
					{#each cats as c (c)}
						<button class="tile" class:on={category === c} aria-pressed={category === c} onclick={() => pick(category === c ? null : c)}>
							<CoverArt seed={c} color={categoryColor(c)} />
							<span class="tname">{c}</span>
							<span class="tcount">{counts[c]} lines</span>
						</button>
					{/each}
				</div>
				{#if canL}<button class="rail-btn l icon-btn" aria-label="Scroll categories left" onclick={() => scrollRail(-1)}><Icon name="chevronLeft" /></button>{/if}
				{#if canR}<button class="rail-btn r icon-btn" aria-label="Scroll categories right" onclick={() => scrollRail(1)}><Icon name="chevronRight" /></button>{/if}
			</section>
		{/if}

		{#if flat}
			<header class="sec-head">
				<div>
					<h2>{category ?? (crate.lang === 'all' ? 'Every line' : `${lang.name} lines`)}</h2>
					<p class="count">{list.length} lines{category && crate.lang !== 'all' ? ` in ${lang.name}` : ''}</p>
				</div>
				{@render controls()}
			</header>
			{@render phrases(list, !category)}
		{:else}
			<header class="sec-head top">
				<div>
					<h2>Press play on anything</h2>
					<p class="count">{pool.length} lines, each one spoken live on your GPU. Like one? Remix it.</p>
				</div>
				{#if !mobile}{@render controls()}{/if}
			</header>
			{#each cats as c (c)}
				{@const items = sorted(pool.filter((p) => p.category === c))}
				<section class="shelf" aria-labelledby="shelf-{c.replace(/\W+/g, '-')}">
					<header class="shelf-head">
						<h3 id="shelf-{c.replace(/\W+/g, '-')}"><span class="dot" style="color:{categoryColor(c)}"></span>{c}</h3>
						<button class="btn btn-quiet btn-sm" onclick={() => pick(c)}>See all {items.length} <Icon name="chevronRight" size={16} /></button>
					</header>
					{#if layout === 'grid'}
						<div class="shelf-row scroll">
							{#each items.slice(0, 8) as p (p.id)}<div class="shelf-item"><PhraseCard phrase={p} /></div>{/each}
						</div>
					{:else}
						<div class="rows">
							{#each items.slice(0, mobile ? 3 : 4) as p (p.id)}<PhraseCard phrase={p} variant="row" />{/each}
						</div>
					{/if}
				</section>
			{/each}
		{/if}
	{/if}
</div>

<style>
	.discover {
		display: grid;
		grid-template-columns: minmax(0, 1fr);
		gap: 24px;
		min-width: 0;
	}
	.note {
		display: flex;
		align-items: center;
		flex-wrap: wrap;
		gap: 8px 10px;
		padding: 12px 14px;
		border-radius: 12px;
		background: var(--exp-bg);
		color: var(--exp-text);
		font-size: 13.5px;
	}
	.note .exp {
		background: var(--exp-text);
		color: var(--exp-bg);
	}
	.rail-wrap {
		position: relative;
		margin: 0 -32px;
	}
	.rail {
		display: flex;
		gap: 14px;
		padding: 4px 32px 8px;
		overflow-x: auto;
		scroll-snap-type: x mandatory;
		scroll-padding: 0 32px;
		scrollbar-width: none;
	}
	.rail::-webkit-scrollbar {
		display: none;
	}
	.tile {
		position: relative;
		flex: none;
		width: 196px;
		height: 160px;
		border-radius: 18px;
		overflow: hidden;
		scroll-snap-align: start;
		text-align: left;
		color: #121318;
		isolation: isolate;
		transition:
			transform 160ms var(--ease),
			box-shadow 160ms;
	}
	.tile:hover {
		transform: translateY(-2px);
		box-shadow: var(--shadow-sm);
	}
	.tile.on {
		box-shadow:
			0 0 0 2px var(--bg),
			0 0 0 4px var(--text);
	}
	.tname {
		position: absolute;
		left: 16px;
		right: 14px;
		top: 14px;
		font: 700 24px/27px var(--font-display);
		letter-spacing: -0.02em;
		text-wrap: balance;
	}
	.tcount {
		position: absolute;
		left: 16px;
		bottom: 13px;
		font: 600 12px/1 var(--font-mono);
		background: rgba(255, 255, 255, 0.55);
		padding: 5px 8px;
		border-radius: 999px;
	}
	.rail-btn {
		position: absolute;
		top: 62px;
		background: var(--surface);
		box-shadow: var(--shadow-sm);
		color: var(--text);
	}
	.rail-btn.l {
		left: 12px;
	}
	.rail-btn.r {
		right: 12px;
	}
	.sec-head {
		display: flex;
		align-items: flex-end;
		justify-content: space-between;
		gap: 16px;
		flex-wrap: wrap;
	}
	.sec-head h2 {
		font: 700 28px/32px var(--font-display);
		letter-spacing: -0.02em;
	}
	.sec-head .count {
		margin-top: 4px;
		color: var(--text-2);
	}
	.ctl {
		display: flex;
		align-items: center;
		gap: 8px;
	}
	.grid {
		display: grid;
		grid-template-columns: repeat(auto-fill, minmax(208px, 1fr));
		gap: 16px;
	}
	.rows {
		display: grid;
		gap: 2px;
		margin: 0 -10px;
	}
	.covers {
		display: grid;
		grid-template-columns: repeat(auto-fill, minmax(180px, 1fr));
		gap: 16px;
	}
	.shelf {
		display: grid;
		grid-template-columns: minmax(0, 1fr);
		gap: 12px;
	}
	.shelf-head {
		display: flex;
		align-items: center;
		justify-content: space-between;
	}
	.shelf-head h3 {
		display: flex;
		align-items: center;
		gap: 10px;
		font: 700 20px/24px var(--font-display);
		letter-spacing: -0.01em;
	}
	.shelf-head .dot {
		width: 10px;
		height: 10px;
	}
	.shelf-row {
		display: grid;
		grid-auto-flow: column;
		grid-auto-columns: 232px;
		gap: 16px;
		overflow-x: auto;
		margin: -6px -32px 0;
		padding: 6px 32px 10px;
		scroll-snap-type: x proximity;
		scroll-padding: 0 32px;
	}
	.shelf-item {
		scroll-snap-align: start;
	}
	.chips {
		display: flex;
		gap: 8px;
		overflow-x: auto;
		margin: 0 -16px;
		padding: 0 16px 2px;
		scrollbar-width: none;
	}
	.chips::-webkit-scrollbar {
		display: none;
	}
	.empty {
		display: grid;
		justify-items: start;
		gap: 12px;
		padding: 32px 0;
		color: var(--text-2);
	}

	@media (max-width: 720px) {
		.sec-head h2 {
			font-size: 24px;
			line-height: 28px;
		}
		.sec-head.top .count {
			font-size: 13px;
		}
		.shelf-row {
			margin: 0 -16px;
			padding: 6px 16px 10px;
		}
		.rows {
			margin: 0 -8px;
		}
		.discover {
			gap: 20px;
		}
	}
</style>
