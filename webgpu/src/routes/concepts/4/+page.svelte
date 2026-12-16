<!--
  Concept 4: Crate. Library first, play first: a record-shop wall of phrases and conversations,
  each playable live on your GPU; Remix a line in the side drawer, open a conversation as a
  tracklist. Uses the shared Studio core for everything the model does.
-->
<script lang="ts">
	import './crate.css';
	import { onDestroy, onMount, untrack } from 'svelte';
	import { MediaQuery } from 'svelte/reactivity';
	import { createStudio } from '../../../lib/app/studio.svelte';
	import { CATEGORIES, CONVERSATIONS, PHRASES } from '../../../lib/app/library';
	import { Crate, NO_GPU, setCrate } from './crate.svelte';
	import { categoryColor } from './util';
	import Icon from './Icon.svelte';
	import TopBar from './TopBar.svelte';
	import Discover from './Discover.svelte';
	import ConvoLibrary from './ConvoLibrary.svelte';
	import DraftPage from './DraftPage.svelte';
	import TakesGallery from './TakesGallery.svelte';
	import RemixDrawer from './RemixDrawer.svelte';
	import PlayerBar from './PlayerBar.svelte';
	import FormatDialog from './FormatDialog.svelte';
	import NewSheet from './NewSheet.svelte';

	const studio = createStudio();
	const crate = new Crate(studio);
	setCrate(crate);

	const mobileQ = new MediaQuery('max-width: 720px');
	const wideQ = new MediaQuery('min-width: 1200px');
	const mobile = $derived(mobileQ.current);
	const wide = $derived(wideQ.current);

	onMount(async () => {
		const t = localStorage.getItem('crate-theme');
		if (t === 'light' || t === 'dark') crate.theme = t;
		crate.banner = localStorage.getItem('crate-banner') !== 'dismissed';
		await studio.init();
		crate.checked = true;
		// Handy in ?mock for clicking through states from devtools or a screenshot script.
		if (studio.mock) (window as unknown as { __crate: Crate }).__crate = crate;
		// Weights already in this browser: load straight away ("Loading from this browser…").
		if (studio.hasWebGPU && !studio.mock) {
			const f = studio.downloadBytes('q8') === 0 ? 'q8' : studio.downloadBytes('bf16') === 0 ? 'bf16' : null;
			if (f) void studio.load(f);
		}
	});
	onDestroy(() => studio.destroy());

	// Each handler reads and writes UI state, so only the input is tracked.
	$effect(() => {
		const s = studio.status;
		untrack(() => crate.onStatus(s));
	});
	$effect(() => {
		const p = studio.progress;
		untrack(() => crate.onProgress(p));
	});
	$effect(() => {
		const l = studio.live;
		untrack(() => crate.trackLive(l));
	});
	$effect(() => {
		if (crate.checked) localStorage.setItem('crate-theme', crate.theme);
	});
	$effect(() => {
		if (studio.error && studio.status !== 'error') untrack(() => crate.announce(studio.error));
	});

	// Meters and playback position, only while something is audible.
	const animating = $derived(!!studio.live || !!crate.playingNow);
	$effect(() => {
		if (!animating) {
			crate.meter = new Array(12).fill(0);
			crate.pos = 0;
			return;
		}
		let raf = 0;
		let last = 0;
		let hist: number[] = new Array(12).fill(0);
		const loop = (t: number) => {
			crate.now = performance.now();
			crate.pos = crate.position();
			if (t - last > 70) {
				last = t;
				hist = [...hist.slice(1), studio.player.level()];
				crate.meter = hist;
			}
			raf = requestAnimationFrame(loop);
		};
		raf = requestAnimationFrame(loop);
		return () => cancelAnimationFrame(raf);
	});

	function dismissBanner() {
		crate.banner = false;
		localStorage.setItem('crate-banner', 'dismissed');
	}

	/** ⌘/Ctrl+Enter: Speak in Remix, or render/play the open conversation. */
	function primary() {
		const v = crate.view;
		if (!crate.drawer && v.name === 'draft') {
			const d = crate.draft(v.id);
			if (d) {
				const t = crate.draftTake(d);
				if (t && crate.fresh(d)) void crate.togglePlay(t);
				else void crate.renderDraft(d);
			}
			return;
		}
		crate.drawer = true;
		void crate.speakRemix();
	}

	function onkeydown(e: KeyboardEvent) {
		const mod = e.metaKey || e.ctrlKey;
		const el = e.target as HTMLElement | null;
		const inField = !!el?.closest?.('input, textarea, select, [contenteditable="true"]');
		if (mod && e.key === 'Enter') {
			e.preventDefault();
			primary();
		} else if (e.altKey && e.key === 'Enter') {
			e.preventDefault();
			crate.drawer = true;
			void crate.newTake();
		} else if ((e.key === 'l' || e.key === 'L') && !e.altKey && !e.shiftKey && (mod || !inField)) {
			e.preventDefault();
			crate.toggleLock();
		} else if (e.key === 'Escape' && !e.defaultPrevented) {
			if (document.querySelector('dialog[open], :popover-open')) return;
			if (studio.busy || crate.playingNow) crate.stop();
			else if (mobile && crate.drawer) crate.drawer = false;
		}
	}

	const tab = $derived(crate.drawer && mobile ? 'remix' : crate.view.name === 'draft' ? 'conversations' : crate.view.name);
	const lineTakes = $derived(studio.takes.length);
	const discoverCat = $derived(crate.view.name === 'discover' ? crate.view.category : undefined);

	function go(v: typeof crate.view) {
		crate.view = v;
		if (mobile) crate.drawer = false;
		document.querySelector('.crate main')?.scrollTo({ top: 0 });
	}

	const counts = $derived(
		PHRASES.filter((p) => crate.lang === 'all' || p.lang === crate.lang).reduce<Record<string, number>>((a, p) => {
			a[p.category] = (a[p.category] ?? 0) + 1;
			return a;
		}, {})
	);
	const poolSize = $derived(Object.values(counts).reduce((a, b) => a + b, 0));
	const draft = $derived(crate.view.name === 'draft' ? crate.draft(crate.view.id) : undefined);
	const showBanner = $derived(crate.checked && (!studio.hasWebGPU || (crate.banner && studio.status === 'idle')));
</script>

<svelte:head>
	<title>Caramel-2 · Crate</title>
	<link rel="preconnect" href="https://fonts.googleapis.com" />
	<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin="anonymous" />
	<link
		rel="stylesheet"
		href="https://fonts.googleapis.com/css2?family=Bricolage+Grotesque:opsz,wght@12..96,400..800&family=IBM+Plex+Mono:wght@400;500;600&family=Inter:wght@400;500;600;700&display=swap"
	/>
	<meta name="theme-color" content={crate.theme === 'dark' ? '#101114' : '#F7F6F3'} />
</svelte:head>

<svelte:window {onkeydown} />

<div class="crate app" data-theme={crate.theme} class:mobile class:wide class:drawer-open={crate.drawer}>
	<div class="top-area">
		<TopBar {mobile} />
		{#if showBanner}
			<div class="banner" class:bad={!studio.hasWebGPU} role={studio.hasWebGPU ? 'note' : 'alert'}>
				{#if !studio.hasWebGPU}
					<Icon name="alert" size={18} />
					<p>{NO_GPU}</p>
				{:else}
					<Icon name="sparkle" size={18} />
					<p>{mobile ? 'Plays live on your GPU. Download the voice once.' : 'Everything here is generated live on your GPU. Download the voice once to start.'}</p>
					<button class="btn btn-primary btn-sm" onclick={() => (crate.dialog = true)}>{mobile ? 'Download' : 'Choose download'}</button>
					<button class="icon-btn sm" aria-label="Dismiss" onclick={dismissBanner}><Icon name="x" size={16} /></button>
				{/if}
			</div>
		{/if}
	</div>

	{#if !mobile}
		<nav class="side scroll" aria-label="Library">
			<p class="eyebrow sh">Discover</p>
			<button class="si" aria-current={crate.view.name === 'discover' && !discoverCat && !crate.query} onclick={() => ((crate.query = ''), go({ name: 'discover', category: null }))}>
				<Icon name="home" size={18} /> <span class="sl">All lines</span> <span class="sc mono">{poolSize}</span>
			</button>
			{#each CATEGORIES as c (c)}
				{#if counts[c]}
					<button class="si" aria-current={discoverCat === c} onclick={() => ((crate.query = ''), go({ name: 'discover', category: c }))}>
						<span class="dot" style="color:{categoryColor(c)}"></span> <span class="sl" title={c}>{c}</span> <span class="sc mono">{counts[c]}</span>
					</button>
				{/if}
			{/each}
			<p class="eyebrow sh">Conversations</p>
			<button class="si" aria-current={crate.view.name === 'conversations' && crate.view.scope === 'library'} onclick={() => go({ name: 'conversations', scope: 'library' })}>
				<Icon name="chat" size={18} /> <span class="sl">Library</span> <span class="sc mono">{CONVERSATIONS.length}</span>
			</button>
			<p class="eyebrow sh">Yours</p>
			<button class="si" aria-current={crate.view.name === 'takes'} onclick={() => go({ name: 'takes' })}>
				<Icon name="layers" size={18} /> <span class="sl">Takes</span> <span class="sc mono">{lineTakes}</span>
			</button>
			<button class="si" aria-current={(crate.view.name === 'conversations' && crate.view.scope === 'yours') || crate.view.name === 'draft'} onclick={() => go({ name: 'conversations', scope: 'yours' })}>
				<Icon name="rows" size={18} /> <span class="sl">Convos</span> <span class="sc mono">{crate.yours.length}</span>
			</button>
			<button class="si blank" onclick={() => crate.blankRemix()}><Icon name="plus" size={18} /> <span class="sl">Blank remix</span></button>
			<button class="si blank" onclick={() => crate.openSheet('paste')}><Icon name="text" size={18} /> <span class="sl">Paste a script</span></button>
		</nav>
	{/if}

	<main class="main scroll" aria-label="Library and editor">
		<div class="wrap">
			{#if crate.view.name === 'draft' && draft}
				<button class="back btn btn-quiet btn-sm" onclick={() => go({ name: 'conversations', scope: draft.saved ? 'yours' : 'library' })}>
					<Icon name="chevronLeft" size={16} /> Conversations
				</button>
				{#key draft.id}<DraftPage {draft} {mobile} />{/key}
			{:else if crate.view.name === 'conversations' || crate.view.name === 'draft'}
				<ConvoLibrary />
			{:else if crate.view.name === 'takes'}
				<TakesGallery />
			{:else}
				<Discover {mobile} />
			{/if}
			{#if mobile}
				<p class="credit m">Caramel‑2 by Cloudy (<a href="https://cloudy.so" target="_blank" rel="noopener">cloudy.so</a>), <a href="https://www.apache.org/licenses/LICENSE-2.0" target="_blank" rel="noopener">Apache 2.0</a></p>
			{/if}
		</div>
	</main>

	{#if crate.drawer}
		<div class="drawer-slot" class:overlay={!wide && !mobile}>
			<RemixDrawer {mobile} />
		</div>
	{/if}

	<footer class="foot">
		<PlayerBar {mobile} />
		{#if mobile}
			<nav class="tabs" aria-label="Sections">
				<button aria-current={tab === 'discover'} onclick={() => go({ name: 'discover', category: discoverCat ?? null })}><Icon name="home" /><span>Discover</span></button>
				<button aria-current={tab === 'conversations'} onclick={() => go({ name: 'conversations', scope: crate.view.name === 'conversations' ? crate.view.scope : 'library' })}><Icon name="chat" /><span>Convos</span></button>
				<button aria-current={tab === 'remix'} onclick={() => ((crate.drawer = true), crate.focusRemix++)}><Icon name="sliders" /><span>Remix</span></button>
				<button aria-current={tab === 'takes'} onclick={() => go({ name: 'takes' })}><Icon name="layers" /><span>Takes{#if lineTakes}<i class="mono">{lineTakes}</i>{/if}</span></button>
			</nav>
		{:else}
			<p class="credit">Caramel‑2 by Cloudy (<a href="https://cloudy.so" target="_blank" rel="noopener">cloudy.so</a>), <a href="https://www.apache.org/licenses/LICENSE-2.0" target="_blank" rel="noopener">Apache 2.0</a> · runs on your GPU; nothing you type leaves this page</p>
		{/if}
	</footer>

	<div class="toasts" aria-hidden="true">
		{#each crate.toasts as t (t.id)}
			<div class="toast {t.tone}">
				<Icon name={t.tone === 'error' ? 'alert' : t.tone === 'ok' ? 'check' : 'info'} size={16} />
				<span>{t.text}</span>
			</div>
		{/each}
	</div>
	<div class="sr-only" role="status" aria-live="polite" aria-atomic="true">{crate.said}</div>

	<FormatDialog />
	<NewSheet />
</div>

<style>
	.app {
		display: grid;
		grid-template-columns: 240px minmax(0, 1fr) auto;
		grid-template-rows: auto minmax(0, 1fr) auto;
		grid-template-areas:
			'top top top'
			'side main drawer'
			'foot foot foot';
		overflow: hidden;
	}
	.top-area {
		grid-area: top;
		min-width: 0;
	}
	.banner {
		display: flex;
		align-items: center;
		gap: 12px;
		padding: 8px 12px 8px 20px;
		min-height: 48px;
		background: linear-gradient(90deg, var(--primary-tint), transparent 70%), var(--surface);
		border-bottom: 1px solid var(--line);
		font-size: 14px;
	}
	.banner > :global(svg) {
		color: var(--primary-text);
	}
	.banner p {
		flex: 1;
	}
	.banner.bad {
		background: var(--error-tint);
		color: var(--text);
		border-bottom-color: var(--error);
	}
	.banner.bad > :global(svg) {
		color: var(--error);
	}
	.side {
		grid-area: side;
		display: flex;
		flex-direction: column;
		gap: 1px;
		padding: 14px 12px 24px;
		overflow-y: auto;
		border-right: 1px solid var(--line);
	}
	.sh {
		padding: 16px 10px 8px;
	}
	.sh:first-child {
		padding-top: 6px;
	}
	.sh,
	.si {
		flex: none;
	}
	.si {
		display: flex;
		align-items: center;
		gap: 10px;
		height: 32px;
		font-size: 13.5px;
		padding: 0 10px;
		border-radius: 10px;
		color: var(--text-2);
		font-weight: 500;
		text-align: left;
	}
	.si:hover {
		background: var(--surface);
		color: var(--text);
	}
	.si[aria-current='true'] {
		background: var(--surface-2);
		color: var(--text);
		font-weight: 600;
	}
	.si .dot {
		margin: 0 5px;
	}
	.sl {
		flex: 1;
		min-width: 0;
		white-space: nowrap;
		overflow: hidden;
		text-overflow: ellipsis;
	}
	.sc {
		font-size: 11.5px;
		color: var(--text-3);
	}
	.si.blank {
		color: var(--primary-text);
	}
	.si.blank:first-of-type {
		margin-top: 8px;
	}
	.main {
		grid-area: main;
		overflow-y: auto;
		overflow-x: hidden;
		min-width: 0;
	}
	.wrap {
		padding: 28px 32px 48px;
		max-width: 1400px;
		display: grid;
		grid-template-columns: minmax(0, 1fr);
		gap: 12px;
		align-content: start;
	}
	.back {
		justify-self: start;
		margin-left: -12px;
		margin-top: -8px;
	}
	.drawer-slot {
		grid-area: drawer;
		min-height: 0;
		animation: drawer-in 240ms var(--ease);
	}
	.drawer-slot.overlay {
		position: fixed;
		right: 0;
		top: 64px;
		bottom: 96px;
		z-index: 20;
		box-shadow: var(--shadow);
	}
	@keyframes drawer-in {
		from {
			transform: translateX(32px);
			opacity: 0;
		}
	}
	.foot {
		grid-area: foot;
		position: relative;
		z-index: 4;
	}
	.credit {
		height: 24px;
		line-height: 23px;
		text-align: center;
		white-space: nowrap;
		overflow: hidden;
		text-overflow: ellipsis;
		padding: 0 12px;
		font-size: 11px;
		color: var(--text-2);
		background: var(--surface);
	}
	.credit a {
		color: var(--text);
	}
	.credit.m {
		height: auto;
		line-height: 1.5;
		white-space: normal;
		padding: 28px 0 8px;
		background: none;
		text-align: center;
		font-size: 12px;
	}
	.toasts {
		position: fixed;
		left: 50%;
		bottom: 112px;
		transform: translateX(-50%);
		z-index: 40;
		display: grid;
		gap: 8px;
		justify-items: center;
		pointer-events: none;
		width: max-content;
		max-width: calc(100vw - 24px);
	}
	.toast {
		display: flex;
		align-items: center;
		gap: 8px;
		padding: 10px 16px;
		border-radius: 999px;
		background: var(--text);
		color: var(--bg);
		font-weight: 500;
		font-size: 13.5px;
		box-shadow: var(--shadow);
		animation: toast-in 220ms var(--ease);
	}
	.toast.error {
		background: var(--error);
		color: #fff;
	}
	@keyframes toast-in {
		from {
			opacity: 0;
			transform: translateY(8px);
		}
	}

	/* phones */
	.app.mobile {
		grid-template-columns: minmax(0, 1fr);
		grid-template-areas: 'top' 'main' 'foot';
	}
	.mobile .wrap {
		padding: 16px 16px 24px;
	}
	.mobile .banner {
		padding: 6px 4px 6px 14px;
		font-size: 13px;
		gap: 8px;
		line-height: 1.3;
	}
	.mobile .banner > :global(svg) {
		display: none;
	}
	.mobile .drawer-slot {
		position: fixed;
		inset: 0 0 116px;
		z-index: 30;
		animation: sheet-in 240ms var(--ease);
	}
	@keyframes sheet-in {
		from {
			transform: translateY(24px);
			opacity: 0;
		}
	}
	.tabs {
		display: grid;
		grid-template-columns: repeat(4, 1fr);
		height: 56px;
		padding-bottom: env(safe-area-inset-bottom);
		background: var(--surface);
		border-top: 1px solid var(--line);
	}
	.tabs button {
		display: grid;
		justify-items: center;
		align-content: center;
		gap: 3px;
		color: var(--text-3);
		font-size: 11px;
		font-weight: 600;
	}
	.tabs button[aria-current='true'] {
		color: var(--primary-text);
	}
	.tabs i {
		font-style: normal;
		margin-left: 4px;
		padding: 0 5px;
		border-radius: 999px;
		background: var(--primary-tint);
	}
	.mobile .toasts {
		bottom: 128px;
	}
</style>
