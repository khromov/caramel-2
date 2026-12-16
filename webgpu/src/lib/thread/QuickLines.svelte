<!--
  Quick lines: the phrase library as a sticker/GIF-style tray over the composer. Category tabs,
  search, a language picker (non-English is experimental), mini bubbles with ▶ preview.
  Tapping a phrase drops it into the composer with its tone and voice preselected.
-->
<script lang="ts">
	import { CATEGORIES, LANGUAGES, PHRASES, language, type Phrase } from '../app/library';
	import type { ThreadApp } from './thread.svelte';
	import Icon from './Icon.svelte';
	import ToneGlyph from './ToneGlyph.svelte';
	import PauseText from './PauseText.svelte';
	import Waveform from './Waveform.svelte';
	import { floating } from './float';
	import { toneName, VOICE_LABEL } from './util';

	let { app, onpick, onclose }: { app: ThreadApp; onpick: (p: Phrase) => void; onclose: () => void } = $props();
	const s = $derived(app.s);
	const EXP = 'Caramel-2 is trained on English only; other languages may sound wrong.';

	let lang = $state('en');
	let cat = $state('All');
	let q = $state('');
	let langOpen = $state(false);
	let langBtn: HTMLButtonElement | undefined = $state();

	const inLang = $derived(PHRASES.filter((p) => p.lang === lang));
	const cats = $derived(['All', ...CATEGORIES.filter((c) => inLang.some((p) => p.category === c))]);
	const activeCat = $derived(cats.includes(cat) ? cat : 'All');
	const items = $derived(
		inLang.filter((p) => (activeCat === 'All' || p.category === activeCat) && (!q.trim() || p.text.toLowerCase().includes(q.trim().toLowerCase())))
	);
	const L = $derived(language(lang));
	const count = (code: string) => PHRASES.filter((p) => p.lang === code).length;

	const previewing = (p: Phrase) => app.gen?.mode === 'preview' && app.gen.phraseId === p.id;
	const previewPlaying = (p: Phrase) => !!app.previews[p.id] && s.playing?.takeId === app.previews[p.id].id;
</script>

<section class="ql" aria-label="Quick lines">
	<header>
		<h2><Icon name="grid" size={18} />Quick lines <span class="n mono">{PHRASES.length}</span></h2>
		<label class="search">
			<Icon name="search" size={16} />
			<span class="sr">Search quick lines</span>
			<input bind:value={q} placeholder="Search {inLang.length} lines" />
		</label>
		{#if LANGUAGES.length > 1}
		<button
			bind:this={langBtn}
			class="lang"
			aria-haspopup="listbox"
			aria-expanded={langOpen}
			aria-label="Language: {L.name}"
			onclick={() => (langOpen = !langOpen)}
		>
			<span>{L.name}</span>
			{#if L.experimental}<span class="exp" title={EXP}>Experimental</span>{/if}
			<Icon name="chevD" size={14} />
		</button>
		{/if}
		<button class="x" aria-label="Close quick lines" onclick={onclose}><Icon name="close" size={18} /></button>
	</header>

	<div class="cats" role="tablist" aria-label="Categories">
		{#each cats as c (c)}
			<button role="tab" aria-selected={activeCat === c} onclick={() => (cat = c)}>{c}</button>
		{/each}
	</div>

	{#if L.experimental}
		<p class="banner" role="note"><span class="exp">Experimental</span>{EXP}</p>
	{/if}

	<ul class="grid">
		{#each items as p (p.id)}
			<li class="mini {p.voice === 'female' ? 'she' : 'he'}">
				<button class="pick" onclick={() => onpick(p)} aria-label="Use this line: {p.text.replace(/<p:\d+>/g, '…')}" lang={p.lang} dir={p.lang === 'ar' ? 'rtl' : undefined}>
					<PauseText text={p.text} />
				</button>
				<div class="foot">
					<button
						class="pv"
						class:busy={previewing(p)}
						aria-label={previewing(p) ? 'Generating preview' : previewPlaying(p) ? 'Stop preview' : `Preview: ${VOICE_LABEL[p.voice]}, ${toneName({ id: p.tone })}`}
						title={s.ready || app.previews[p.id] ? 'Preview' : 'Preview needs the voice loaded'}
						disabled={(!s.ready && !app.previews[p.id]) || previewing(p)}
						onclick={() => app.preview(p)}
					>
						{#if previewing(p)}
							<span class="mbars"><Waveform live peaks={s.live?.levels.slice(-6) ?? []} height={14} /></span>
						{:else}
							<Icon name={previewPlaying(p) ? 'stop' : 'play'} size={13} />
						{/if}
					</button>
					<span class="tone" style="--tc: var(--t-{p.tone})"><ToneGlyph id={p.tone} size={12} />{toneName({ id: p.tone })}</span>
					<span class="voice">{VOICE_LABEL[p.voice]}</span>
					<span class="cat">{p.category}</span>
				</div>
			</li>
		{:else}
			<li class="empty">No lines match “{q}”.</li>
		{/each}
	</ul>
</section>

{#if langOpen}
	<div class="langs" role="listbox" aria-label="Language" use:floating={{ anchor: langBtn, onclose: () => (langOpen = false), align: 'end' }}>
		{#each LANGUAGES as l (l.code)}
			<button
				role="option"
				aria-selected={l.code === lang}
				title={l.experimental ? EXP : 'Caramel-2 is trained on English.'}
				onclick={() => {
					lang = l.code;
					langOpen = false;
				}}
			>
				<span class="ln">{l.name}</span>
				<span class="nat">{l.native}</span>
				<span class="cnt mono">{count(l.code)}</span>
				{#if l.experimental}<span class="exp">Experimental</span>{:else}<span class="ok">Trained</span>{/if}
			</button>
		{/each}
	</div>
{/if}

<style>
	.ql {
		display: flex;
		flex-direction: column;
		height: 360px;
		max-height: 60vh;
		background: var(--surface);
		border: 1px solid var(--line);
		border-radius: 20px;
		box-shadow: var(--shadow-2);
		overflow: hidden;
	}
	header {
		display: flex;
		align-items: center;
		gap: 8px;
		padding: 10px 10px 6px 14px;
	}
	h2 {
		display: flex;
		align-items: center;
		gap: 7px;
		margin: 0;
		font-size: 15px;
		font-weight: 600;
		white-space: nowrap;
	}
	h2 .n {
		font-size: 12px;
		font-weight: 400;
		color: var(--text-2);
	}
	.search {
		flex: 1;
		min-width: 0;
		display: flex;
		align-items: center;
		gap: 6px;
		height: 34px;
		padding: 0 10px;
		border-radius: 999px;
		background: var(--wall);
		color: var(--text-2);
	}
	.search input {
		flex: 1;
		min-width: 0;
		border: 0;
		background: none;
		color: var(--text);
		font-size: 13px;
		outline: none;
	}
	.search:focus-within {
		box-shadow: 0 0 0 2px var(--accent);
	}
	.lang {
		display: inline-flex;
		align-items: center;
		gap: 6px;
		height: 34px;
		padding: 0 10px 0 12px;
		border-radius: 999px;
		border: 1px solid var(--line);
		background: var(--surface);
		color: var(--text);
		font-size: 13px;
		font-weight: 600;
		cursor: pointer;
		white-space: nowrap;
	}
	.x {
		display: grid;
		place-items: center;
		width: 34px;
		height: 34px;
		border-radius: 50%;
		border: 0;
		background: none;
		color: var(--text-2);
		cursor: pointer;
	}
	.x:hover {
		background: var(--hover);
	}
	.cats {
		display: flex;
		gap: 4px;
		padding: 2px 12px 8px;
		overflow-x: auto;
		scrollbar-width: none;
		border-bottom: 1px solid var(--line);
	}
	.cats::-webkit-scrollbar {
		display: none;
	}
	.cats button {
		flex: none;
		height: 30px;
		padding: 0 12px;
		border-radius: 999px;
		border: 0;
		background: none;
		color: var(--text-2);
		font-size: 13px;
		font-weight: 500;
		cursor: pointer;
	}
	.cats button:hover {
		color: var(--text);
		background: var(--hover);
	}
	.cats button[aria-selected='true'] {
		background: var(--primary);
		color: var(--on-primary);
	}
	.banner {
		display: flex;
		align-items: center;
		gap: 8px;
		margin: 8px 12px 0;
		padding: 8px 10px;
		border-radius: 12px;
		background: color-mix(in srgb, var(--t-custom) 9%, var(--surface));
		font-size: 12.5px;
		color: var(--text);
	}
	.exp {
		flex: none;
		padding: 2px 7px;
		border-radius: 999px;
		background: color-mix(in srgb, var(--t-custom) 15%, transparent);
		color: var(--teal-ink);
		font-size: 11px;
		font-weight: 600;
	}
	.grid {
		flex: 1;
		overflow-y: auto;
		margin: 0;
		padding: 10px 12px 14px;
		list-style: none;
		display: grid;
		grid-template-columns: repeat(auto-fill, minmax(240px, 1fr));
		gap: 8px;
		align-content: start;
		background-color: var(--wall);
		background-image: var(--dots);
	}
	.mini {
		display: flex;
		flex-direction: column;
		border-radius: 16px;
		box-shadow: var(--shadow-1);
	}
	.mini.she {
		background: var(--she-bg);
		color: var(--she-fg);
		border-bottom-left-radius: 5px;
		--acc: var(--she-av);
	}
	.mini.he {
		background: var(--he-bg);
		color: var(--he-fg);
		border-bottom-right-radius: 5px;
		--acc: var(--he-av);
	}
	.pick {
		padding: 10px 12px 4px;
		border: 0;
		background: none;
		color: inherit;
		font-size: 14px;
		line-height: 20px;
		text-align: left;
		cursor: pointer;
		border-radius: 16px 16px 0 0;
	}
	.pick:hover {
		background: color-mix(in srgb, var(--surface) 30%, transparent);
	}
	.foot {
		display: flex;
		align-items: center;
		gap: 6px;
		padding: 4px 10px 8px;
		font-size: 11.5px;
	}
	.pv {
		display: grid;
		place-items: center;
		width: 26px;
		height: 26px;
		border-radius: 50%;
		border: 0;
		background: var(--acc);
		color: #fff;
		cursor: pointer;
	}
	.pv:disabled:not(.busy) {
		opacity: 0.35;
		cursor: default;
	}
	.mbars {
		--wave-played: #fff;
		display: flex;
	}
	.tone {
		display: inline-flex;
		align-items: center;
		gap: 4px;
		padding: 2px 7px 2px 5px;
		border-radius: 999px;
		background: color-mix(in srgb, var(--tc) 16%, var(--surface));
		font-weight: 600;
	}
	.tone :global(.tg) {
		color: var(--tc);
	}
	.voice {
		font-weight: 600;
		opacity: 0.8;
	}
	.cat {
		margin-left: auto;
		opacity: 0.65;
		white-space: nowrap;
		overflow: hidden;
		text-overflow: ellipsis;
	}
	.empty {
		grid-column: 1 / -1;
		padding: 24px;
		text-align: center;
		color: var(--text-2);
		font-size: 13px;
	}
	.langs {
		width: 290px;
		max-height: 340px;
		overflow-y: auto;
		padding: 6px;
		background: var(--surface);
		border: 1px solid var(--line);
		border-radius: 14px;
		box-shadow: var(--shadow-2);
		color: var(--text);
	}
	.langs button {
		display: grid;
		grid-template-columns: 1fr auto auto;
		grid-template-rows: auto auto;
		column-gap: 8px;
		align-items: center;
		width: 100%;
		padding: 7px 10px;
		border: 0;
		border-radius: 9px;
		background: none;
		color: inherit;
		text-align: left;
		cursor: pointer;
	}
	.langs button:hover,
	.langs button:focus-visible {
		background: var(--hover);
	}
	.langs button[aria-selected='true'] {
		background: color-mix(in srgb, var(--accent) 12%, var(--surface));
	}
	.langs .ln {
		font-size: 13.5px;
		font-weight: 600;
	}
	.langs .nat {
		grid-row: 2;
		font-size: 12px;
		color: var(--text-2);
	}
	.langs .cnt {
		grid-row: 1 / 3;
		font-size: 11px;
		color: var(--text-2);
	}
	.langs .exp,
	.langs .ok {
		grid-row: 1 / 3;
	}
	.ok {
		padding: 2px 7px;
		border-radius: 999px;
		background: var(--hover);
		color: var(--text-2);
		font-size: 11px;
		font-weight: 600;
	}
	.mono {
		font-family: 'DM Mono', ui-monospace, monospace;
	}
	.sr {
		position: absolute;
		width: 1px;
		height: 1px;
		overflow: hidden;
		clip-path: inset(50%);
	}
	@media (max-width: 859px) {
		.ql {
			height: min(420px, 62vh);
			border-radius: 20px 20px 0 0;
		}
		header {
			flex-wrap: wrap;
		}
		.search {
			order: 3;
			flex-basis: 100%;
		}
		h2 {
			flex: 1;
		}
		.grid {
			grid-template-columns: 1fr;
		}
	}
	.search input:focus-visible {
		outline: none;
	}
</style>
