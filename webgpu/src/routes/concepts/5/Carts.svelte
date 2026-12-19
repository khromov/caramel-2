<!--
  CARTS drawer (slides up from beneath the device). PHRASES: one cartridge per category, a LANG
  selector with an EXP LED, and phrases as label-maker strips (click loads, ▶ previews). DUETS:
  the ready-made conversations as two-colour cartridges. VOICE: the two weight formats (switch,
  sizes) and removing the download from this browser.
-->
<script lang="ts">
	import { fly } from 'svelte/transition';
	import { FORMATS, type Format } from '../../../lib/app/studio.svelte';
	import { CATEGORIES, CONVERSATIONS, LANGUAGES, PHRASES, language } from '../../../lib/app/library';
	import type { Box } from './box.svelte';
	import Icon from './Icon.svelte';
	import { CART_COLORS, EXP_TIP, estimateSeconds, PAD, sizeLabel, tokenize, VOICE_COLOR, VOICE_NAME } from './ui';

	let { box, onclose }: { box: Box; onclose: () => void } = $props();
	const s = $derived(box.studio);
	const reduce = typeof matchMedia !== 'undefined' && matchMedia('(prefers-reduced-motion: reduce)').matches;

	const inLang = $derived(PHRASES.filter((p) => p.lang === box.lang));
	const cats = $derived(CATEGORIES.map((c, i) => ({ name: c, color: CART_COLORS[i % CART_COLORS.length], n: inLang.filter((p) => p.category === c).length })).filter((c) => c.n));
	// ALL lists every phrase in the language (the default outside English, where each category is small).
	const all = $derived({ name: 'ALL', color: '#F4F1EA', n: inLang.length });
	const cat = $derived(box.category === 'ALL' ? all : (cats.find((c) => c.name === box.category) ?? (box.lang === 'en' ? cats[0] : all)));
	const list = $derived(cat.name === 'ALL' ? inLang : inLang.filter((p) => p.category === cat.name));
	const exp = $derived(language(box.lang).experimental);
	const cachedTotal = $derived(s.cached.q8 + s.cached.bf16);
	let confirmRemove = $state(false);
	let first = $state<HTMLButtonElement>();

	$effect(() => {
		first?.focus();
	});

	const tabs = [
		{ id: 'phrases', label: 'PHRASES', n: PHRASES.length },
		{ id: 'duets', label: 'DUETS', n: CONVERSATIONS.length },
		{ id: 'voice', label: 'VOICE', n: null }
	] as const;

	function fmtState(f: Format): string {
		if (s.loadedFormat === f) return 'IN USE';
		if (s.status === 'loading' && s.format === f) return 'LOADING…';
		return s.downloadBytes(f) === 0 ? 'IN THIS BROWSER · INSTANT' : `DOWNLOAD ${sizeLabel(s.downloadBytes(f))}`;
	}
</script>

<div class="drawer" role="dialog" aria-label="Cartridges: phrase and duet library" transition:fly={{ y: 480, duration: reduce ? 0 : 260, opacity: 1 }}>
	<div class="head">
		<div class="tabs" role="tablist" aria-label="Library">
			{#each tabs as t, i (t.id)}
				{#if i === 0}
					<button bind:this={first} type="button" role="tab" aria-selected={box.cartsTab === t.id} class:on={box.cartsTab === t.id} onclick={() => (box.cartsTab = t.id)}>
						{t.label}{#if t.n !== null}<span class="n">{t.n}</span>{/if}
					</button>
				{:else}
					<button type="button" role="tab" aria-selected={box.cartsTab === t.id} class:on={box.cartsTab === t.id} onclick={() => (box.cartsTab = t.id)}>
						{t.label}{#if t.n !== null}<span class="n">{t.n}</span>{/if}
					</button>
				{/if}
			{/each}
		</div>
		<button type="button" class="close" aria-label="Close cartridges" onclick={onclose}><Icon name="x" size={18} stroke={3} /></button>
	</div>

	<div class="body" role="tabpanel">
		{#if box.cartsTab === 'phrases'}
			<div class="langrow">
				<span class="lbl">LANG</span>
				<div class="langs" role="radiogroup" aria-label="Language">
					{#each LANGUAGES as l (l.code)}
						<button
							type="button"
							role="radio"
							aria-checked={box.lang === l.code}
							class:on={box.lang === l.code}
							title={l.experimental ? `${l.name} (${l.native}) · Experimental: ${EXP_TIP}` : `${l.name}`}
							aria-label="{l.name}{l.experimental ? ', experimental' : ''}"
							onclick={() => {
								box.lang = l.code;
								box.category = '';
							}}>{l.code.toUpperCase()}</button
						>
					{/each}
				</div>
				<span class="exp" class:lit={exp} title={EXP_TIP}>
					<span class="led" aria-hidden="true"></span>EXP
				</span>
			</div>
			<p class="note" class:lit={exp} title={EXP_TIP}>
				{#if exp}
					EXPERIMENTAL: TRAINED ON ENGLISH ONLY. {language(box.lang).name.toUpperCase()} MAY SOUND WRONG.
				{:else}
					ENGLISH: WHAT CARAMEL-2 WAS TRAINED ON. OTHER LANGUAGES ARE EXPERIMENTAL.
				{/if}
			</p>
			<div class="carts" role="radiogroup" aria-label="Category">
				{#each [all, ...cats] as c (c.name)}
					<button type="button" role="radio" aria-checked={cat.name === c.name} class="cart" class:on={cat.name === c.name} onclick={() => (box.category = c.name)}>
						<span class="grip" aria-hidden="true"></span>
						<span class="sticker" style="--c: {c.color}">
							<span class="cname">{c.name === 'ALL' ? `ALL ${box.lang.toUpperCase()}` : c.name.toUpperCase()}</span>
							<span class="cn">{c.n} {c.n === 1 ? 'LINE' : 'LINES'}</span>
						</span>
					</button>
				{/each}
			</div>
			<ul class="strips" aria-label="{cat.name} phrases">
				{#each list as ph (ph.id)}
					{@const previewing = box.op?.kind === 'speak' && box.op.preview === ph.id}
					<li class="strip">
						<button
							type="button"
							class="pv"
							aria-label="{previewing ? 'Stop preview' : 'Preview'}: {ph.text}"
							disabled={!s.ready && !s.busy}
							title={s.ready || s.busy ? 'Preview with its suggested tone and voice' : 'Load a voice first'}
							onclick={() => box.preview(ph)}
						>
							<Icon name={previewing ? 'stop' : 'play'} size={14} />
						</button>
						<button type="button" class="tx" onclick={() => box.usePhrase(ph)} aria-label="Load to screen: {ph.text}">
							<span class="emb">{#each tokenize(ph.text) as t, k (k)}{#if t.kind === 'text'}{t.s}{:else}<span class="pzs" title="Pause {t.s}">{t.chip}</span>{/if}{/each}</span>
						</button>
						<span class="meta">
							<span class="tone" style="--bg: {PAD[ph.tone].bg}; --fg: {PAD[ph.tone].fg}"><Icon name={PAD[ph.tone].icon} size={12} stroke={3} />{PAD[ph.tone].short}</span>
							<span class="vo">{VOICE_NAME[ph.voice]}</span>
							{#if ph.lang !== 'en'}<span class="expb" title={EXP_TIP}>{ph.lang.toUpperCase()} · EXP</span>{/if}
						</span>
					</li>
				{/each}
			</ul>
		{:else if box.cartsTab === 'duets'}
			<p class="note">{CONVERSATIONS.length} READY-MADE DUETS. LOADING ONE COPIES IT INTO THE SEQUENCER.</p>
			<div class="duets">
				<button type="button" class="duet blank" onclick={() => { box.newDuet(); box.mode = 'duet'; box.cartsOpen = false; box.openPaper(''); }}>
					<span class="dt">PASTE A SCRIPT</span>
					<span class="dm">OPENS THE PAPER ROLL</span>
				</button>
				{#each CONVERSATIONS as c (c.id)}
					{@const l = language(c.lang)}
					<button type="button" class="duet" onclick={() => box.loadConversation(c)}>
						<span class="bands" aria-hidden="true"><i style="background: {VOICE_COLOR.female}"></i><i style="background: {VOICE_COLOR.male}"></i></span>
						<span class="dt">{c.title}</span>
						<span class="dm">{c.category.toUpperCase()} · {c.lines.length} LINES · ≈{Math.round(c.lines.reduce((a, x) => a + estimateSeconds(x.text), 0))} S</span>
						{#if l.experimental}<span class="expb" title={EXP_TIP}>{c.lang.toUpperCase()} · EXP</span>{/if}
					</button>
				{/each}
			</div>
		{:else}
			<div class="voice">
				{#each ['q8', 'bf16'] as const as f (f)}
					<div class="vc" class:in={s.loadedFormat === f}>
						<span class="sticker big" style="--c: {f === 'q8' ? '#FFD23F' : '#B7AEFF'}">
							<span class="cname">{f === 'q8' ? 'FAST · INT8' : 'REFERENCE · BF16'}</span>
							<span class="cn">{sizeLabel(s.totalBytes(f))} · {fmtState(f)}</span>
						</span>
						<p class="fnote">{FORMATS[f].desc}</p>
						<button
							type="button"
							class="act"
							disabled={!s.hasWebGPU || s.loadedFormat === f || s.status === 'loading' || s.busy}
							onclick={() => {
								box.cartsOpen = false;
								box.load(f);
							}}
						>
							{s.loadedFormat === f ? 'IN USE' : s.downloadBytes(f) === 0 ? `SWITCH TO ${FORMATS[f].short.toUpperCase()}` : `DOWNLOAD ${sizeLabel(s.downloadBytes(f))}`}
						</button>
					</div>
				{/each}
				<div class="vc storage">
					<p class="lbl">STORAGE</p>
					<p class="fnote">
						{sizeLabel(cachedTotal)} of voice files are kept in this browser, so later visits load in seconds. Nothing you type is uploaded.
						{#if s.gpuName}<br />GPU: {s.gpuName}{/if}
					</p>
					{#if confirmRemove}
						<button
							type="button"
							class="act danger"
							onclick={async () => {
								confirmRemove = false;
								await s.forgetDownloads();
								box.say('Voice files removed from this browser.', 'info');
							}}>CONFIRM: REMOVE {sizeLabel(cachedTotal)}</button
						>
						<button type="button" class="act ghost" onclick={() => (confirmRemove = false)}>KEEP</button>
					{:else}
						<button type="button" class="act" disabled={cachedTotal === 0 || s.busy || s.status === 'loading'} onclick={() => (confirmRemove = true)}>REMOVE FROM THIS BROWSER</button>
					{/if}
				</div>
			</div>
		{/if}
	</div>
</div>

<style>
	.drawer {
		position: fixed;
		left: 50%;
		bottom: 0;
		z-index: 50;
		width: min(1080px, calc(100vw - 24px));
		height: min(460px, 82vh);
		margin-left: calc(min(1080px, calc(100vw - 24px)) / -2);
		display: grid;
		grid-template-rows: auto 1fr;
		background: var(--body);
		border: 2px solid var(--edge);
		border-bottom: 0;
		border-radius: 22px 22px 0 0;
		box-shadow:
			0 -6px 0 rgb(0 0 0 / 0.1),
			0 -20px 50px rgb(0 0 0 / 0.25);
		color: var(--ink);
	}
	.head {
		display: flex;
		align-items: center;
		justify-content: space-between;
		padding: 14px 18px 10px;
		border-bottom: 2px solid var(--edge);
		background: repeating-linear-gradient(90deg, transparent 0 6px, rgb(0 0 0 / 0.035) 6px 7px), var(--body);
		border-radius: 20px 20px 0 0;
	}
	.tabs {
		display: flex;
		gap: 8px;
	}
	.tabs button,
	.close {
		display: inline-flex;
		align-items: center;
		gap: 8px;
		height: 36px;
		padding: 0 14px;
		border: 2px solid var(--edge);
		border-radius: 10px;
		background: var(--inset);
		color: var(--ink);
		font: 800 12px/1 var(--ui);
		letter-spacing: 0.06em;
		box-shadow: 0 3px 0 var(--edge);
		cursor: pointer;
	}
	.tabs button.on {
		background: var(--key);
		color: var(--key-ink);
		transform: translateY(2px);
		box-shadow: 0 1px 0 var(--edge);
	}
	.n {
		font: 700 10px/1 var(--mono);
		opacity: 0.8;
	}
	.close {
		width: 36px;
		padding: 0;
		justify-content: center;
	}
	.body {
		overflow: auto;
		padding: 14px 18px 24px;
		min-height: 0;
	}
	.langrow {
		display: flex;
		align-items: center;
		gap: 10px;
	}
	.lbl {
		font: 800 11px/1 var(--ui);
		letter-spacing: 0.1em;
	}
	.langs {
		display: flex;
		gap: 3px;
		padding: 3px;
		background: var(--key);
		border-radius: 999px;
		overflow-x: auto;
		scrollbar-width: none;
		flex: 0 1 auto;
		min-width: 0;
	}
	.langs button {
		flex: none;
		height: 28px;
		min-width: 34px;
		padding: 0 7px;
		border: 0;
		border-radius: 999px;
		background: transparent;
		color: #cfcabf;
		font: 700 11px/1 var(--mono);
		cursor: pointer;
	}
	.langs button.on {
		background: var(--body);
		color: var(--ink);
	}
	.exp {
		display: inline-flex;
		align-items: center;
		gap: 6px;
		font: 800 11px/1 var(--ui);
		letter-spacing: 0.08em;
		color: var(--ink-2);
	}
	.exp .led {
		width: 10px;
		height: 10px;
		border-radius: 50%;
		background: #6b5520;
		border: 1.5px solid rgb(0 0 0 / 0.5);
	}
	.exp.lit {
		color: var(--ink);
	}
	.exp.lit .led {
		background: var(--amber);
		box-shadow: 0 0 8px 2px rgb(255 176 0 / 0.7);
	}
	.note {
		margin: 10px 0 12px;
		font: 700 11px/1.4 var(--mono);
		letter-spacing: 0.04em;
		color: var(--ink-2);
	}
	.note.lit {
		color: #7a4b00;
	}
	.carts {
		display: flex;
		gap: 10px;
		overflow-x: auto;
		padding: 10px 4px 12px;
		margin: -8px -4px 0;
		scrollbar-width: thin;
	}
	.cart {
		flex: none;
		position: relative;
		width: 128px;
		height: 86px;
		padding: 16px 8px 8px;
		border: 2px solid var(--edge);
		border-radius: 8px 8px 4px 4px;
		background: #2b2b2b;
		box-shadow: 0 4px 0 var(--edge);
		cursor: pointer;
		text-align: left;
	}
	.cart.on {
		transform: translateY(-4px);
		box-shadow:
			0 8px 0 var(--edge),
			0 0 0 3px var(--speak);
	}
	.grip {
		position: absolute;
		left: 10px;
		right: 10px;
		top: 5px;
		height: 6px;
		background: repeating-linear-gradient(90deg, #555 0 3px, transparent 3px 6px);
		border-radius: 2px;
	}
	.sticker {
		display: grid;
		align-content: space-between;
		height: 100%;
		box-sizing: border-box;
		padding: 6px 7px;
		background: var(--c);
		border-radius: 3px;
		color: #1a1a1a;
	}
	.cname {
		font: 800 10.5px/1.1 var(--ui);
		letter-spacing: 0.03em;
		overflow-wrap: anywhere;
	}
	.pzs {
		display: inline-block;
		margin: 0 2px;
		padding: 0 6px;
		border-radius: 999px;
		background: var(--amber);
		color: #1a1a1a;
		text-shadow: none;
		font: 700 10px/16px var(--mono);
		vertical-align: 1px;
	}
	.cn {
		font: 700 9.5px/1 var(--mono);
	}
	.strips {
		list-style: none;
		margin: 8px 0 0;
		padding: 0;
		display: grid;
		grid-template-columns: repeat(auto-fill, minmax(440px, 1fr));
		gap: 10px;
	}
	.strip {
		display: flex;
		align-items: stretch;
		gap: 0;
		background: #151515;
		border-radius: 4px;
		box-shadow:
			0 2px 0 rgb(0 0 0 / 0.35),
			inset 0 1px 0 rgb(255 255 255 / 0.08);
		min-height: 44px;
	}
	.pv {
		flex: none;
		width: 40px;
		display: grid;
		place-items: center;
		padding: 0;
		border: 0;
		border-right: 1.5px dashed #444;
		background: transparent;
		color: var(--speak);
		cursor: pointer;
	}
	.pv:disabled {
		color: #555;
		cursor: not-allowed;
	}
	.tx {
		flex: 1;
		min-width: 0;
		padding: 8px 10px;
		border: 0;
		background: transparent;
		text-align: left;
		cursor: pointer;
	}
	.emb {
		font: 800 12px/1.45 var(--ui);
		letter-spacing: 0.06em;
		text-transform: uppercase;
		color: #f4f1ea;
		text-shadow:
			0 1px 0 #000,
			0 -1px 0 rgb(255 255 255 / 0.25);
	}
	.tx:hover .emb {
		color: #fff;
		text-decoration: underline;
		text-decoration-color: var(--speak);
		text-underline-offset: 3px;
	}
	.meta {
		flex: none;
		display: grid;
		align-content: center;
		justify-items: end;
		gap: 4px;
		padding: 6px 8px;
	}
	.tone {
		display: inline-flex;
		align-items: center;
		gap: 4px;
		padding: 2px 6px 2px 4px;
		border-radius: 4px;
		background: var(--bg);
		color: var(--fg);
		font: 800 9px/1 var(--ui);
		letter-spacing: 0.05em;
	}
	.vo {
		font: 700 10px/1 var(--mono);
		color: #cfcabf;
	}
	.expb {
		display: inline-block;
		padding: 2px 5px;
		border-radius: 3px;
		background: var(--amber);
		color: #1a1a1a;
		font: 800 9px/1 var(--ui);
		letter-spacing: 0.06em;
	}
	.duets {
		display: grid;
		grid-template-columns: repeat(auto-fill, minmax(200px, 1fr));
		gap: 12px;
	}
	.duet {
		position: relative;
		display: grid;
		align-content: start;
		gap: 6px;
		min-height: 92px;
		padding: 22px 12px 10px;
		border: 2px solid var(--edge);
		border-radius: 8px 8px 4px 4px;
		background: #fffdf7;
		box-shadow: 0 4px 0 var(--edge);
		text-align: left;
		cursor: pointer;
		color: #1a1a1a;
	}
	.duet:active {
		transform: translateY(3px);
		box-shadow: 0 1px 0 var(--edge);
	}
	.duet.blank {
		background: var(--key);
		color: var(--key-ink);
		border-style: dashed;
	}
	.bands {
		position: absolute;
		left: 0;
		right: 0;
		top: 0;
		height: 12px;
		display: flex;
		border-radius: 6px 6px 0 0;
		overflow: hidden;
	}
	.bands i {
		flex: 1;
	}
	.dt {
		font: 800 14px/1.2 var(--ui);
	}
	.dm {
		font: 700 9.5px/1.3 var(--mono);
		color: var(--ink-2);
	}
	.blank .dm {
		color: #cfcabf;
	}
	.duet .expb {
		justify-self: start;
	}
	.voice {
		display: grid;
		grid-template-columns: repeat(3, 1fr);
		gap: 16px;
	}
	.vc {
		display: grid;
		align-content: start;
		gap: 10px;
		padding: 12px;
		border: 2px solid var(--edge);
		border-radius: 12px;
		background: var(--inset);
	}
	.vc.in {
		box-shadow: 0 0 0 3px var(--led-ok);
	}
	.sticker.big {
		height: auto;
		gap: 8px;
		padding: 12px;
		border: 2px solid var(--edge);
	}
	.sticker.big .cname {
		font-size: 15px;
	}
	.fnote {
		margin: 0;
		font: 400 12px/1.45 var(--mono);
		color: var(--ink);
	}
	.act {
		justify-self: start;
		height: 36px;
		padding: 0 14px;
		border: 2px solid var(--edge);
		border-radius: 8px;
		background: var(--key);
		color: var(--key-ink);
		font: 800 11px/1 var(--ui);
		letter-spacing: 0.06em;
		box-shadow: 0 3px 0 #000;
		cursor: pointer;
	}
	.act:disabled {
		opacity: 0.45;
		cursor: not-allowed;
	}
	.act.danger {
		background: var(--led);
		color: #fff;
	}
	.act.ghost {
		background: transparent;
		color: var(--ink);
		box-shadow: none;
	}
	@media (max-width: 760px) {
		.drawer {
			width: 100vw;
			margin-left: -50vw;
			height: 84vh;
			border-radius: 18px 18px 0 0;
		}
		.head {
			padding: 10px 12px 8px;
		}
		.tabs button {
			padding: 0 10px;
		}
		.body {
			padding: 12px 12px 24px;
		}
		.strips {
			grid-template-columns: 1fr;
		}
		.voice {
			grid-template-columns: 1fr;
		}
		.duets {
			grid-template-columns: 1fr 1fr;
		}
		.cart {
			width: 112px;
		}
	}
</style>
