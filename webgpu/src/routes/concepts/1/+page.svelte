<!--
  Concept 1: Broadsheet. Caramel-2 as a typeset page: the line is a pull quote, tones are stage
  directions, takes are footnotes, conversations a play script, the phrase library the index.
  All behaviour comes from the shared Studio core (src/lib/app); ?mock runs without a GPU.
-->
<script lang="ts">
	import { onDestroy, onMount, untrack } from 'svelte';
	import { slide } from 'svelte/transition';
	import { createStudio, type Status } from '../../../lib/app/studio.svelte';
	import { Desk, setDesk } from './desk.svelte';
	import { isTextField } from './util';
	import './broadsheet.css';
	import Colophon from './Colophon.svelte';
	import Controls from './Controls.svelte';
	import Cover from './Cover.svelte';
	import IndexSection from './IndexSection.svelte';
	import LineSection from './LineSection.svelte';
	import Masthead from './Masthead.svelte';
	import Notice from './Notice.svelte';
	import Scene from './Scene.svelte';

	const studio = createStudio();
	const desk = new Desk(studio);
	setDesk(desk);

	let root: HTMLDivElement;

	onMount(() => {
		desk.initTheme();
		const mq = matchMedia('(max-width: 720px)');
		const rm = matchMedia('(prefers-reduced-motion: reduce)');
		const sync = () => {
			desk.mobile = mq.matches;
			desk.motion = !rm.matches;
		};
		sync();
		mq.addEventListener('change', sync);
		rm.addEventListener('change', sync);

		(async () => {
			await studio.init();
			desk.initDone = true;
			// A returning visitor with the weights cached: load them straight away (seconds).
			if (!studio.mock && studio.hasWebGPU) {
				const full = (['q8', 'bf16'] as const).find((f) => studio.downloadBytes(f) === 0);
				if (full) studio.load(full);
			}
		})();

		// Which section is under the masthead, for the nav.
		const ids = ['line', 'scene', 'index'];
		const io = new IntersectionObserver(
			(entries) => {
				for (const e of entries) if (e.isIntersecting) desk.section = e.target.id;
			},
			{ rootMargin: '-80px 0px -65% 0px' }
		);
		for (const id of ids) {
			const el = document.getElementById(id);
			if (el) io.observe(el);
		}

		// Debug handle for the mock only (lets screenshots reach error states).
		if (studio.mock) (window as unknown as { __broadsheet: unknown }).__broadsheet = { studio, desk };

		return () => {
			mq.removeEventListener('change', sync);
			rm.removeEventListener('change', sync);
			io.disconnect();
		};
	});
	onDestroy(() => {
		studio.destroy();
		desk.destroy();
	});

	let prev: Status = studio.status;
	$effect(() => {
		const s = studio.status;
		untrack(() => {
			desk.onStatus(prev, s);
			prev = s;
		});
	});
	$effect(() => {
		const p = studio.progress;
		untrack(() => desk.onProgress(p));
	});
	$effect(() => {
		const l = studio.live;
		untrack(() => desk.onLive(l));
	});
	$effect(() => {
		if (studio.live || studio.playing) untrack(() => desk.ensureTicker());
	});
	// Paint the page behind the broadsheet too (overscroll), and undo it on the way out.
	$effect(() => {
		void desk.theme;
		const bg = getComputedStyle(root).backgroundColor;
		const body = document.body;
		const before = { bg: body.style.background, margin: body.style.margin };
		body.style.background = bg;
		body.style.margin = '0';
		return () => {
			body.style.background = before.bg;
			body.style.margin = before.margin;
		};
	});

	const showNotice = $derived(desk.everReady && (studio.status === 'loading' || studio.status === 'error' || studio.status === 'idle'));

	function onKey(e: KeyboardEvent) {
		if (e.defaultPrevented) return;
		const mod = e.metaKey || e.ctrlKey;
		const inField = isTextField(e.target);
		const inScene = e.target instanceof Element && !!e.target.closest('#scene');
		if (mod && e.key === 'Enter') {
			e.preventDefault();
			if (inScene && desk.performScene) desk.performScene();
			else desk.speakLine();
		} else if (e.altKey && !mod && e.key === 'Enter') {
			e.preventDefault();
			desk.newTake();
		} else if (e.key === 'Escape') {
			if (studio.busy || studio.playing) {
				e.preventDefault();
				studio.stop();
				desk.say('Stopped.');
			}
		} else if (mod && !e.altKey && !e.shiftKey && e.key.toLowerCase() === 'l') {
			e.preventDefault();
			desk.toggleLock();
		} else if (!mod && !e.altKey && !inField && e.key.toLowerCase() === 'l') {
			desk.toggleLock();
		}
	}
</script>

<svelte:head>
	<title>Caramel‑2 · The Broadsheet</title>
	<meta name="description" content="Caramel-2, a voice model that hesitates, laughs and breathes, running on your own GPU." />
	<link rel="preconnect" href="https://fonts.googleapis.com" />
	<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin="anonymous" />
	<link
		rel="stylesheet"
		href="https://fonts.googleapis.com/css2?family=Fraunces:ital,opsz,wght,SOFT@0,9..144,300..700,0..100;1,9..144,300..700,0..100&family=IBM+Plex+Mono:ital,wght@0,400;0,500;1,400&family=Newsreader:ital,opsz,wght@0,6..72,300..700;1,6..72,300..700&display=swap"
	/>
</svelte:head>

<svelte:window onkeydown={onKey} />

<div class="bs" data-theme={desk.theme} id="top" bind:this={root}>
	<a class="skip" href="#the-line">Skip to The Line</a>
	<Masthead />
	{#if showNotice}<Notice />{/if}

	<main>
		{#if !desk.everReady}
			<div out:slide={{ duration: desk.dur(240) }}>
				<Cover />
			</div>
		{/if}
		<LineSection />
		<Scene />
		<IndexSection />
	</main>

	<Colophon />

	<div class="actionbar" role="region" aria-label="Speak">
		<Controls bar />
	</div>

	<div class="sr-only" aria-live="polite" aria-atomic="true">{desk.announcement}</div>
</div>

<style>
	.skip {
		position: absolute;
		left: 16px;
		top: -60px;
		z-index: 100;
		background: var(--ink);
		color: var(--paper);
		padding: 10px 16px;
		text-decoration: none;
	}
	.skip:focus {
		top: 12px;
	}
	.actionbar {
		display: none;
	}
	@media (max-width: 720px) {
		.actionbar {
			display: block;
			position: fixed;
			left: 0;
			right: 0;
			bottom: 0;
			z-index: 45;
			padding: 10px var(--pad) calc(10px + env(safe-area-inset-bottom));
			min-height: 64px;
			background: var(--paper);
			box-shadow: 0 -8px 16px -12px color-mix(in srgb, var(--ink) 25%, transparent);
			border-top: 1px solid var(--hair);
		}
	}
</style>
