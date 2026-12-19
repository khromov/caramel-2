<!--
  Concept 3: Thread. Dialogue as a messaging thread. She and He talk in bubbles; sending a line
  speaks it; every bubble is a voice note with a pager for its takes. The conversation library is
  the chat list, phrases are a Quick lines tray, and first run happens inside the chat.
-->
<script lang="ts">
	import { onDestroy, onMount } from 'svelte';
	import { flip as flipAnim } from 'svelte/animate';
	import { backOut } from 'svelte/easing';
	import { createStudio, FORMAT_ORDER, type Format } from '../app/studio.svelte';
	import { language } from '../app/library';
	import { ThreadApp } from './thread.svelte';
	import ChatList from './ChatList.svelte';
	import BubbleView from './Bubble.svelte';
	import Composer from './Composer.svelte';
	import Details from './Details.svelte';
	import SystemArea from './SystemArea.svelte';
	import ScriptView from './ScriptView.svelte';
	import Credit from './Credit.svelte';
	import Icon from './Icon.svelte';
	import { closeTopFloating, floating } from './float';
	import { approx, clock, inTextField, prefersReducedMotion, VOICE_LABEL } from './util';

	const studio = createStudio();
	const app = new ThreadApp(studio);

	let width = $state(1280);
	const mobile = $derived(width < 860);
	const wide = $derived(width >= 1200);
	let detailsOpen = $state(true);
	let sheetOpen = $state(false);
	let screen = $state<'list' | 'thread'>('thread');
	let scriptOpen = $state(false);
	let scriptFocus = $state(false);
	let quickOpen = $state(false);
	let exportOpen = $state(false);
	let moreOpen = $state(false);
	let renaming = $state(false);
	let renameText = $state('');
	let theme = $state<'auto' | 'light' | 'dark'>('auto');
	let sysDark = $state(false);
	const dark = $derived(theme === 'dark' || (theme === 'auto' && sysDark));

	const chat = $derived(app.active);
	const phase = $derived(app.phase());
	const pct = $derived(studio.progress ? Math.floor((100 * studio.progress.loaded) / Math.max(1, studio.progress.total)) : 0);
	const readonly = $derived(chat.kind === 'library');
	const solo = $derived(chat.kind === 'solo');
	const gen = $derived(app.gen && app.gen.chatId === chat.id ? app.gen : null);
	const rendering = $derived(gen?.mode === 'render');
	const live = $derived(studio.live);
	const renderProgress = $derived.by(() => {
		if (!rendering || !live) return 0;
		const b = chat.bubbles.find((x) => x.uid === gen!.uids[live.lineIndex]);
		const est = b ? Math.max(1, b.text.length / 15) : 2;
		return Math.min(1, (live.lineIndex + Math.min(0.95, live.seconds / est)) / Math.max(1, live.lineCount));
	});
	const playingAll = $derived(app.isPlayingChat(chat));
	const playUid = $derived(app.playAllUid(chat));
	const rendered = $derived(chat.renderedCount);
	const showDetails = $derived(wide ? detailsOpen : sheetOpen);
	const L = $derived(language(chat.lang));

	let composer: Composer | undefined = $state();
	let body: HTMLDivElement | undefined = $state();
	let exportBtn: HTMLButtonElement | undefined = $state();
	let moreBtn: HTMLButtonElement | undefined = $state();

	// ── engine and state tracking ───────────────────────────────────────────
	$effect(() => app.onStatus(studio.status));
	$effect(() => app.trackProgress(studio.progress));
	$effect(() => app.trackLive(studio.live));
	$effect(() => {
		const g = studio.gapMs;
		for (const c of app.chats) c.gapMs = g;
	});
	$effect(() => {
		void app.snapshot();
		const t = setTimeout(() => app.save(), 400);
		return () => clearTimeout(t);
	});
	$effect(() => {
		try {
			localStorage.setItem('caramel2.thread.theme', theme);
		} catch {
			/* ignore */
		}
	});
	$effect(() => {
		const f = studio.loadedFormat;
		if (!f) return;
		try {
			localStorage.setItem('caramel2.thread.format', f);
		} catch {
			/* ignore */
		}
	});

	let raf = 0;
	onMount(() => {
		try {
			const t = localStorage.getItem('caramel2.thread.theme');
			if (t === 'light' || t === 'dark' || t === 'auto') theme = t;
		} catch {
			/* ignore */
		}
		const mq = matchMedia('(prefers-color-scheme: dark)');
		sysDark = mq.matches;
		const onMq = (e: MediaQueryListEvent) => (sysDark = e.matches);
		mq.addEventListener('change', onMq);
		if (innerWidth < 860) screen = 'thread';

		const loop = () => {
			if (studio.live || studio.playing) {
				app.level = studio.player.level();
				app.pos = studio.playbackPosition();
			} else if (app.level !== 0) {
				app.level = 0;
				app.pos = 0;
			}
			raf = requestAnimationFrame(loop);
		};
		raf = requestAnimationFrame(loop);

		let savedFormat: Format | null = null;
		try {
			const raw = localStorage.getItem('caramel2.thread.format');
			if (raw && (FORMAT_ORDER as readonly string[]).includes(raw)) savedFormat = raw as Format;
		} catch {
			/* ignore */
		}

		void studio.init().then(() => {
			// The last-loaded format wins over the device default (studio.recommended).
			if (savedFormat) studio.format = savedFormat;
			// Later visits: load straight from this browser's cache, trying that format first. Each
			// format has its own weights file, so only a format that was really downloaded counts.
			const first = studio.format;
			const candidates = [first, ...FORMAT_ORDER.filter((f) => f !== first)];
			const full = candidates.find((f) => studio.cached[f] >= studio.totalBytes(f));
			if (full && studio.hasWebGPU && studio.status === 'idle') void studio.load(full);
		});
		// Test hook for the mock (design review of states like device loss); never in real use.
		if (studio.mock) (window as unknown as { __thread3: unknown }).__thread3 = { studio, app };
		return () => mq.removeEventListener('change', onMq);
	});
	onDestroy(() => {
		if (typeof cancelAnimationFrame !== 'undefined') cancelAnimationFrame(raf);
		studio.destroy();
	});

	// ── scrolling ───────────────────────────────────────────────────────────
	const smooth = () => (prefersReducedMotion() ? 'auto' : 'smooth') as ScrollBehavior;
	let lastCount = -1;
	let lastChat = '';
	$effect(() => {
		const id = chat.id;
		const n = chat.bubbles.length;
		if (!body) return;
		if (id !== lastChat) {
			lastChat = id;
			lastCount = n;
			requestAnimationFrame(() => body && (body.scrollTop = chat.kind === 'library' || !chat.bubbles.length ? 0 : body.scrollHeight));
			return;
		}
		if (n > lastCount) requestAnimationFrame(() => body?.scrollTo({ top: body.scrollHeight, behavior: smooth() }));
		lastCount = n;
	});
	$effect(() => {
		const uid = playUid ?? (rendering ? app.liveUid() : null);
		if (uid === null) return;
		document.getElementById(`b-${uid}`)?.scrollIntoView({ block: playUid !== null ? 'center' : 'nearest', behavior: smooth() });
	});

	// ── actions ─────────────────────────────────────────────────────────────
	function open(id: string) {
		app.open(id);
		scriptOpen = false;
		quickOpen = false;
		renaming = false;
		if (mobile) screen = 'thread';
	}
	function toggleDetails() {
		if (wide) detailsOpen = !detailsOpen;
		else sheetOpen = !sheetOpen;
	}
	function openScript(focus = false) {
		scriptFocus = focus;
		quickOpen = false;
		scriptOpen = true;
	}
	function useLibrary(render = false) {
		const c = app.useLibrary(chat);
		if (render && studio.ready) void app.renderAll(c);
	}
	function startRename() {
		renameText = chat.title;
		renaming = true;
	}
	function saveRename() {
		const t = renameText.trim();
		if (t) chat.title = t;
		renaming = false;
	}
	function pop(_node: Element) {
		if (prefersReducedMotion()) return { duration: 0 };
		return { duration: 200, easing: backOut, css: (t: number) => `opacity: ${Math.min(1, t * 1.4)}; transform: scale(${0.96 + 0.04 * t}); transform-origin: bottom` };
	}

	// ── keyboard ────────────────────────────────────────────────────────────
	function onkey(e: KeyboardEvent) {
		const mod = e.metaKey || e.ctrlKey;
		if (e.key === 'Escape') {
			if (closeTopFloating()) return e.preventDefault();
			if (quickOpen) return void (quickOpen = false);
			if (sheetOpen && !wide) return void (sheetOpen = false);
			if (studio.busy || studio.playing || app.queue.length || app.exampleLoading) {
				app.stop();
				app.say('Stopped.');
			}
			return;
		}
		if (e.key === 'Enter' && mod && !scriptOpen) {
			e.preventDefault();
			if (chat.kind !== 'library' && chat.draft.trim()) {
				app.send(chat, chat.draft, true);
				chat.draft = '';
			}
			return;
		}
		if (e.key === 'Enter' && e.altKey && !inTextField(e.target)) {
			const last = chat.bubbles.at(-1);
			if (last && !readonly) {
				e.preventDefault();
				app.newTake(chat, last);
			}
			return;
		}
		if (e.key.toLowerCase() === 'l' && !e.altKey && !e.shiftKey && (mod || !inTextField(e.target))) {
			e.preventDefault();
			app.toggleLock();
		}
	}
</script>

<svelte:head>
	<title>Caramel-2 · TTS in the browser</title>
	<meta name="description" content="Expressive text-to-speech running locally in your browser on WebGPU. Voices, custom tones, and two-voice conversations with nothing leaving your device." />
	<meta property="og:type" content="website" />
	<meta property="og:url" content="https://khromov.github.io/caramel-2/" />
	<meta property="og:title" content="Caramel-2 TTS in the browser" />
	<meta property="og:description" content="Expressive text-to-speech running locally on your own GPU with WebGPU. Nothing leaves your device." />
	<meta property="og:image" content="https://khromov.github.io/caramel-2/og.png" />
	<meta property="og:image:width" content="1200" />
	<meta property="og:image:height" content="630" />
	<meta property="og:image:alt" content="Caramel-2 TTS in the browser interface" />
	<meta name="twitter:card" content="summary_large_image" />
	<meta name="twitter:title" content="Caramel-2 TTS in the browser" />
	<meta name="twitter:description" content="Expressive text-to-speech running locally on your own GPU with WebGPU. Nothing leaves your device." />
	<meta name="twitter:image" content="https://khromov.github.io/caramel-2/og.png" />
	<link rel="preconnect" href="https://fonts.googleapis.com" />
	<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin="anonymous" />
	<link href="https://fonts.googleapis.com/css2?family=DM+Mono:wght@400;500&family=Plus+Jakarta+Sans:wght@400;500;600;700;800&display=swap" rel="stylesheet" />
</svelte:head>

<svelte:window bind:innerWidth={width} onkeydown={onkey} />

<div class="t3" class:dark class:mobile class:wide class:details-on={wide && detailsOpen}>
	{#if !mobile || screen === 'list'}
		<aside class="pane list-pane" aria-label="Chats">
			<ChatList {app} onopen={open} mobile={mobile} ondetails={() => (sheetOpen = true)} />
		</aside>
	{/if}

	{#if !mobile || screen === 'thread'}
		<main class="pane thread-pane" aria-label="Thread">
			<header class="th">
				{#if mobile}
					<button class="ib" aria-label="Back to chats" onclick={() => (screen = 'list')}><Icon name="chevL" size={22} /></button>
				{/if}
				<div class="who">
					{#if solo}
						<button
							class="solo-av {studio.voice === 'female' ? 'she' : 'he'}"
							onclick={() => {
								studio.voice = studio.voice === 'female' ? 'male' : 'female';
								app.say(`Voice: ${VOICE_LABEL[studio.voice]} (${studio.voice}).`);
							}}
							aria-label="Voice: {VOICE_LABEL[studio.voice]} ({studio.voice}). Switch voice"
							title="Switch voice"
						>
							<span class="av">{VOICE_LABEL[studio.voice].slice(0, 1)}</span>
							<span class="lbl">{VOICE_LABEL[studio.voice]}<Icon name="swap" size={13} /></span>
						</button>
						<div class="ttl">
							<strong>Solo</strong>
							<span class="sub">One voice · {chat.bubbles.length} {chat.bubbles.length === 1 ? 'line' : 'lines'}</span>
						</div>
					{:else}
						<div class="ttl">
							<div class="pair">
								{#key chat.names.female}<span class="nm she"><span class="av">{chat.names.female.slice(0, 1)}</span>{chat.names.female}<span class="vc">She</span></span>{/key}
								<button class="swap" disabled={readonly} onclick={() => app.swapVoices(chat)} aria-label="Swap voices: {chat.names.female} and {chat.names.male}" title="Swap which name uses which voice"><Icon name="swap" size={15} /></button>
								{#key chat.names.male}<span class="nm he"><span class="av">{chat.names.male.slice(0, 1)}</span>{chat.names.male}<span class="vc">He</span></span>{/key}
							</div>
							{#if renaming}
								<form
									class="rename"
									onsubmit={(e) => {
										e.preventDefault();
										saveRename();
									}}
								>
									<input bind:value={renameText} aria-label="Chat title" onblur={saveRename} onkeydown={(e) => e.key === 'Escape' && (e.stopPropagation(), (renaming = false))} />
								</form>
							{:else}
								<span class="sub">
									{#if rendering && live}
										<strong class="rend">Rendering {live.lineIndex + 1} of {live.lineCount}</strong>
									{:else if gen?.mode === 'line'}
										<strong class="rend">Speaking…</strong>
									{:else if playingAll}
										<strong class="rend">Playing · {clock(app.pos)} / {clock(app.playMap?.starts.at(-1) !== undefined ? app.playMap.starts.at(-1)! + app.playMap.durs.at(-1)! : 0)}</strong>
									{:else}
										<span class="t" lang={chat.lang}>{chat.title}</span>
									{/if}
									{#if chat.bubbles.length && !rendering && !playingAll && gen?.mode !== 'line'}<span class="m">· {chat.bubbles.length} {chat.bubbles.length === 1 ? 'line' : 'lines'} · {chat.duration !== null ? clock(chat.duration) : `≈ ${approx(chat.estimate)}`}</span>{/if}
									{#if L.experimental}<span class="exp" title="Caramel-2 is trained on English only; other languages may sound wrong.">Experimental</span>{/if}
								</span>
							{/if}
						</div>
					{/if}
				</div>

				<div class="actions">
					{#if readonly}
						<button class="hb" onclick={() => openScript()} aria-pressed={scriptOpen} aria-label="Script view"><Icon name="script" size={18} /><span class="l">Script</span></button>
						<button class="hb primary" onclick={() => useLibrary()}><Icon name="copy" size={17} /><span class="l">Use this</span></button>
					{:else}
						<button class="hb" class:on={playingAll} disabled={!rendered && !playingAll} onclick={() => app.playAll(chat)} aria-label={playingAll ? 'Stop playing' : `Play all (${rendered} rendered lines)`}>
							<Icon name={playingAll ? 'stop' : 'play'} size={16} /><span class="l">{playingAll ? 'Stop' : 'Play all'}</span>
						</button>
						{#if !solo && !mobile}
							{#if rendering}
								<button class="hb on" onclick={() => app.stop()}><Icon name="stop" size={16} /><span class="l">Stop</span></button>
							{:else}
								<button class="hb" disabled={!studio.ready || !chat.bubbles.length} onclick={() => app.renderAll(chat)} title="Render lines top to bottom">
									<Icon name="retake" size={17} /><span class="l">{chat.staleCount && chat.staleCount < chat.bubbles.length ? `Render ${chat.staleCount}` : 'Render all'}</span>
								</button>
							{/if}
							<button class="hb c2" class:on={scriptOpen} aria-pressed={scriptOpen} aria-label="Script view" title="Script view: edit the thread as text" onclick={() => (scriptOpen ? (scriptOpen = false) : openScript())}><Icon name="script" size={18} /><span class="l">Script</span></button>
							<button bind:this={exportBtn} class="hb c2" aria-label="Export conversation" title="Export WAV or MP3" aria-haspopup="menu" aria-expanded={exportOpen} disabled={!rendered} onclick={() => (exportOpen = !exportOpen)}>
								<Icon name="download" size={17} /><span class="l">Export</span><Icon name="chevD" size={14} />
							</button>
						{/if}
					{/if}
					{#if !solo || mobile}
						<button bind:this={moreBtn} class="ib" aria-label="More" aria-haspopup="menu" aria-expanded={moreOpen} onclick={() => (moreOpen = !moreOpen)}><Icon name="more" size={20} /></button>
					{/if}
					<a
						class="ib"
						href="https://github.com/khromov/caramel-2"
						target="_blank"
						rel="noopener noreferrer"
						aria-label="View source on GitHub"
						title="GitHub"
					>
						<Icon name="github" size={19} />
					</a>
					<button class="ib" class:on={showDetails} aria-label={showDetails ? 'Hide details' : 'Show details'} aria-expanded={showDetails} onclick={toggleDetails}>
						<Icon name={mobile ? 'info' : 'panel'} size={20} />
					</button>
				</div>
				{#if rendering}
					<span class="progress" style="width: {renderProgress * 100}%" aria-hidden="true"></span>
				{/if}
			</header>

			{#if scriptOpen}
				<div class="script-pane">
					{#key chat.id}
						<ScriptView {app} {chat} autofocus={scriptFocus} ondone={() => (scriptOpen = false)} />
					{/key}
				</div>
			{:else}
				<div class="body" bind:this={body} role="log" aria-live="off" aria-label="Lines in {chat.title}">
					<div class="inner">
						{#if !solo && phase !== 'ready' && phase !== 'lost' && phase !== 'load-error'}
							<div class="pillwrap"><SystemArea {app} {phase} variant="pill" /></div>
						{/if}
						{#if solo}
							<SystemArea {app} {phase} variant="thread" />
						{/if}

						{#if chat.kind === 'mine' && !chat.bubbles.length}
							<div class="empty">
								<div class="art" aria-hidden="true">
									<span class="b she">Wait, you got the apartment?</span>
									<span class="b he">I did. <i>··</i> I, um…</span>
								</div>
								<h3>Start a conversation</h3>
								<p>Write the first line below. The avatar picks who is talking; the tray picks the tone.</p>
								<button class="cta" onclick={() => openScript(true)}><Icon name="paste" size={17} /> Paste a script</button>
								<p class="small">or open a ready-made one from the Library</p>
							</div>
						{/if}

						{#key chat.id}
							<ol class="bubbles">
								{#each chat.bubbles as b, i (b.uid)}
									{@const prev = chat.bubbles[i - 1]}
									{@const next = chat.bubbles[i + 1]}
									{@const start = !prev || prev.speaker !== b.speaker || chat.nameOf(prev) !== chat.nameOf(b)}
									<li class:gs={start && i > 0} animate:flipAnim={{ duration: prefersReducedMotion() ? 0 : 220 }} in:pop>
										{#if i > 0 && !readonly}
											<div class="ins">
												<button aria-label="Insert a line after line {i}" title="Insert a line here" onclick={() => ((chat.insertAt = i), composer?.focus())}><Icon name="plus" size={13} stroke={2.2} /></button>
											</div>
										{/if}
										<BubbleView
											{app}
											{chat}
											{b}
											index={i}
											{readonly}
											groupStart={start}
											groupEnd={!next || next.speaker !== b.speaker || chat.nameOf(next) !== chat.nameOf(b)}
											dim={playUid !== null && playUid !== b.uid}
											ondrop={(uid, to) => app.moveTo(chat, uid, to)}
										/>
									</li>
								{/each}
							</ol>
						{/key}

						<SystemArea {app} {phase} variant="bottom" />
					</div>
				</div>

				{#if readonly}
					<div class="usebar">
						<p>
							<strong>Library conversation.</strong>
							<span class="muted">{chat.category} · {L.name} · {chat.bubbles.length} lines · ≈ {approx(chat.estimate)}</span>
							{#if L.experimental}<span class="exp" title="Caramel-2 is trained on English only; other languages may sound wrong.">Experimental</span>{/if}
						</p>
						<div class="ub">
							<button class="btn" onclick={() => useLibrary()}>Use this</button>
							<button class="btn primary" disabled={!studio.ready} onclick={() => useLibrary(true)} title={studio.ready ? 'Copy to Mine and render every line' : 'Load the voice first'}>
								<Icon name="wave" size={16} /> Use and render
							</button>
						</div>
					</div>
				{:else if phase === 'unsupported'}
					<div class="usebar bad">
						<p><Icon name="alert" size={16} /> <strong>Voice unavailable in this browser.</strong> <span class="muted">Library chats and Script view still work.</span></p>
					</div>
				{:else}
					<Composer bind:this={composer} {app} {chat} {phase} {pct} bind:quickOpen />
				{/if}
			{/if}
		</main>
	{/if}

	{#if showDetails}
		{#if !wide}
			<button class="scrim" aria-label="Close details" onclick={() => (sheetOpen = false)}></button>
		{/if}
		<aside class="pane details-pane" class:sheet={!wide} aria-label="Details">
			<Details {app} {chat} {phase} bind:theme credit={mobile} onclose={toggleDetails} onrecreate={() => ((sheetOpen = false), composer?.focus())} />
		</aside>
	{/if}

	{#if !mobile}
		<footer class="credit"><Credit /></footer>
	{/if}

	<div class="sr" aria-live="polite" role="status">{app.announce}</div>
</div>

{#if exportOpen}
	<div class="menu t3m" class:dark role="menu" aria-label="Export conversation" use:floating={{ anchor: exportBtn, onclose: () => (exportOpen = false), align: 'end' }}>
		<p class="mh">{rendered} of {chat.bubbles.length} lines rendered · uses the visible take of each line</p>
		<button role="menuitem" onclick={() => ((exportOpen = false), app.exportChat(chat, 'wav'))}><Icon name="download" size={16} />Download WAV <kbd>24-bit</kbd></button>
		<button role="menuitem" onclick={() => ((exportOpen = false), app.exportChat(chat, 'mp3'))}><Icon name="download" size={16} />Download MP3 <kbd>128 kbps</kbd></button>
	</div>
{/if}

{#if moreOpen}
	<div class="menu t3m" class:dark role="menu" aria-label="More" use:floating={{ anchor: moreBtn, onclose: () => (moreOpen = false), align: 'end' }}>
		{#if mobile && !solo}
			{#if !readonly}
				{#if rendering}
					<button role="menuitem" onclick={() => ((moreOpen = false), app.stop())}><Icon name="stop" size={16} />Stop rendering</button>
				{:else}
					<button role="menuitem" disabled={!studio.ready || !chat.bubbles.length} onclick={() => ((moreOpen = false), app.renderAll(chat))}><Icon name="retake" size={16} />Render all</button>
				{/if}
			{/if}
			<button role="menuitem" onclick={() => ((moreOpen = false), openScript())}><Icon name="script" size={16} />Script view</button>
			{#if !readonly}
				<button role="menuitem" disabled={!rendered} onclick={() => ((moreOpen = false), app.exportChat(chat, 'wav'))}><Icon name="download" size={16} />Export WAV</button>
				<button role="menuitem" disabled={!rendered} onclick={() => ((moreOpen = false), app.exportChat(chat, 'mp3'))}><Icon name="download" size={16} />Export MP3</button>
			{/if}
			<hr />
		{/if}
		{#if chat.kind === 'mine'}
			<button role="menuitem" onclick={() => ((moreOpen = false), app.swapVoices(chat))}><Icon name="swap" size={16} />Swap voices</button>
			<button role="menuitem" disabled={!studio.ready || !chat.bubbles.length} onclick={() => ((moreOpen = false), app.renderAll(chat, true))}><Icon name="retake" size={16} />Re-render every line</button>
			<button role="menuitem" onclick={() => ((moreOpen = false), startRename())}><Icon name="edit" size={16} />Rename</button>
			<button role="menuitem" class="danger" onclick={() => ((moreOpen = false), app.deleteChat(chat))}><Icon name="trash" size={16} />Delete chat</button>
		{:else if readonly}
			<button role="menuitem" onclick={() => ((moreOpen = false), useLibrary())}><Icon name="copy" size={16} />Use this conversation</button>
		{:else if solo}
			<button role="menuitem" disabled={!chat.bubbles.length} onclick={() => ((moreOpen = false), app.stop(), (chat.bubbles = []), app.say('Solo cleared.'))}><Icon name="trash" size={16} />Clear Solo</button>
		{/if}
	</div>
{/if}

<style>
	/* ── theme ─────────────────────────────────────────────────────────── */
	.t3,
	.t3m {
		--wall: #f4f1ec;
		--dots: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='24' height='24'%3E%3Ccircle cx='12' cy='12' r='1' fill='%23E7E1D8'/%3E%3C/svg%3E");
		--surface: #ffffff;
		--sidebar: #fbfaf7;
		--text: #1e1b18;
		--text-2: #6b645c;
		--text-3: #8e867c;
		--line: #e7e1d8;
		--hover: #f1ece5;
		--active: #ffffff;
		--she-bg: #ffe2cc;
		--she-fg: #3b1f0e;
		--she: #f07b3f;
		--she-ink: #a8481a;
		--she-av: #dc6429;
		--he-bg: #d6e9ff;
		--he-fg: #0e2a47;
		--he: #2f7be5;
		--he-ink: #1f5fb8;
		--he-av: #2f74d6;
		--primary: #1e1b18;
		--on-primary: #ffffff;
		--accent: #f07b3f;
		--accent-ink: #a8481a;
		--focus: #cf5b1c;
		--caramel-ink: #a8481a;
		--error: #e5484d;
		--error-ink: #c42a30;
		--warn: #d98a00;
		--warn-ink: #8a5700;
		--ok: #2e9e5b;
		--ok-ink: #1d7442;
		--teal-ink: #0b7372;
		--t-normal: #8a8178;
		--t-thinking: #8b6cef;
		--t-happy: #f2b705;
		--t-excited: #f0603f;
		--t-serious: #3d5a80;
		--t-shout: #e11d48;
		--t-custom: #0ea5a4;
		--f-fast: #f07b3f;
		--f-balanced: #2a9d8f;
		--f-compact: #d9467a;
		--f-reference: #5b6b7f;
		--shadow-1: 0 1px 2px rgb(30 27 24 / 0.07), 0 1px 1px rgb(30 27 24 / 0.04);
		--shadow-2: 0 14px 36px rgb(30 27 24 / 0.16), 0 2px 6px rgb(30 27 24 / 0.08);
		color-scheme: light;
	}
	.t3.dark,
	.t3m.dark {
		--wall: #121212;
		--dots: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='24' height='24'%3E%3Ccircle cx='12' cy='12' r='1' fill='%231F1E1C'/%3E%3C/svg%3E");
		--surface: #1c1b1a;
		--sidebar: #171615;
		--text: #f3efe9;
		--text-2: #a39a90;
		--text-3: #6e675f;
		--line: #2c2a27;
		--hover: #262422;
		--active: #24221f;
		--she-bg: #4a2a17;
		--she-fg: #fbe3d2;
		--she: #ff9a5c;
		--she-ink: #ffb283;
		--she-av: #c9602a;
		--he-bg: #16304f;
		--he-fg: #dcebff;
		--he: #5ea1ff;
		--he-ink: #8bbcff;
		--he-av: #2f6fd0;
		--primary: #f3efe9;
		--on-primary: #1e1b18;
		--accent: #ff9a5c;
		--accent-ink: #ffb283;
		--focus: #ff9a5c;
		--caramel-ink: #ffb283;
		--error-ink: #ff8a8d;
		--warn-ink: #f2b54a;
		--ok-ink: #5fd08f;
		--teal-ink: #4fd1cf;
		--t-normal: #a39a90;
		--t-serious: #7c9cc6;
		--f-fast: #ff9a5c;
		--f-balanced: #4fc3b4;
		--f-compact: #f17aa6;
		--f-reference: #9aa8b8;
		--shadow-1: 0 1px 2px rgb(0 0 0 / 0.4);
		--shadow-2: 0 14px 36px rgb(0 0 0 / 0.55), 0 2px 6px rgb(0 0 0 / 0.4);
		color-scheme: dark;
	}

	/* ── layout ────────────────────────────────────────────────────────── */
	.t3 {
		position: fixed;
		inset: 0;
		display: grid;
		grid-template-columns: 320px minmax(0, 1fr);
		grid-template-rows: minmax(0, 1fr) 28px;
		background: var(--wall);
		color: var(--text);
		font-family: 'Plus Jakarta Sans', ui-sans-serif, system-ui, sans-serif;
		font-size: 14px;
		-webkit-font-smoothing: antialiased;
		overflow: hidden;
	}
	.t3.details-on {
		grid-template-columns: 320px minmax(0, 1fr) 280px;
	}
	.t3.mobile {
		grid-template-columns: minmax(0, 1fr);
		grid-template-rows: minmax(0, 1fr);
	}
	.t3 :global(button),
	.t3 :global(input),
	.t3 :global(select),
	.t3 :global(textarea),
	.t3m :global(button) {
		font-family: inherit;
	}
	.t3 :global(:focus-visible),
	.t3m :global(:focus-visible) {
		outline: 2px solid var(--focus);
		outline-offset: 2px;
	}
	.t3 :global(textarea:focus-visible) {
		outline: none;
	}
	.pane {
		min-height: 0;
		min-width: 0;
	}
	.list-pane {
		border-right: 1px solid var(--line);
	}
	.thread-pane {
		container: thread / inline-size;
		display: flex;
		flex-direction: column;
		background-color: var(--wall);
		background-image: var(--dots);
		position: relative;
	}
	.details-pane {
		overflow-y: auto;
		border-left: 1px solid var(--line);
		background: var(--sidebar);
	}
	.details-pane.sheet {
		position: fixed;
		z-index: 40;
		top: 0;
		right: 0;
		bottom: 0;
		width: 320px;
		box-shadow: var(--shadow-2);
		animation: drawer 0.22s cubic-bezier(0.2, 0.9, 0.3, 1);
	}
	@keyframes drawer {
		from {
			translate: 40px 0;
			opacity: 0;
		}
	}
	.scrim {
		position: fixed;
		inset: 0;
		z-index: 39;
		border: 0;
		background: rgb(20 16 12 / 0.32);
		cursor: default;
	}
	.credit {
		grid-column: 1 / -1;
		display: flex;
		align-items: center;
		justify-content: center;
		border-top: 1px solid var(--line);
		background: var(--sidebar);
	}
	.credit :global(.credit) {
		font-size: 12px;
	}

	/* ── thread header ─────────────────────────────────────────────────── */
	.th {
		position: relative;
		display: flex;
		align-items: center;
		gap: 10px;
		height: 64px;
		padding: 0 12px 0 20px;
		flex: none;
		background: var(--surface);
		border-bottom: 1px solid var(--line);
		box-sizing: border-box;
	}
	.who {
		flex: 1;
		min-width: 0;
		display: flex;
		align-items: center;
		gap: 12px;
		overflow: hidden;
	}
	.ttl {
		min-width: 0;
		display: flex;
		flex-direction: column;
		gap: 2px;
	}
	.ttl > strong {
		font-size: 15px;
	}
	.pair {
		display: flex;
		align-items: center;
		gap: 6px;
		min-width: 0;
	}
	.pair .nm {
		display: inline-flex;
		align-items: center;
		gap: 6px;
		font-size: 14.5px;
		font-weight: 600;
		white-space: nowrap;
		min-width: 0;
		animation: fadein 0.2s ease;
	}
	@keyframes fadein {
		from {
			opacity: 0;
		}
	}
	.pair .av,
	.solo-av .av {
		display: grid;
		place-items: center;
		width: 24px;
		height: 24px;
		border-radius: 50%;
		color: #fff;
		font-size: 12px;
		font-weight: 700;
	}
	.pair .she .av {
		background: var(--she-av);
	}
	.pair .he .av {
		background: var(--he-av);
	}
	.pair .vc {
		font-size: 11px;
		font-weight: 600;
		padding: 1px 6px;
		border-radius: 999px;
	}
	.pair .she .vc {
		background: color-mix(in srgb, var(--she) 16%, var(--surface));
		color: var(--she-ink);
	}
	.pair .he .vc {
		background: color-mix(in srgb, var(--he) 16%, var(--surface));
		color: var(--he-ink);
	}
	.swap {
		display: grid;
		place-items: center;
		width: 28px;
		height: 28px;
		border-radius: 50%;
		border: 1px solid var(--line);
		background: var(--surface);
		color: var(--text-2);
		cursor: pointer;
	}
	.swap:hover:not(:disabled) {
		color: var(--text);
		border-color: var(--text-3);
	}
	.swap:disabled {
		opacity: 0.5;
		cursor: default;
	}
	.sub {
		display: flex;
		align-items: center;
		gap: 6px;
		min-width: 0;
		font-size: 12.5px;
		color: var(--text-2);
		white-space: nowrap;
	}
	.sub .t {
		overflow: hidden;
		text-overflow: ellipsis;
		color: var(--text);
		font-weight: 500;
	}
	.sub .rend {
		color: var(--accent-ink);
		font-weight: 600;
		font-family: 'DM Mono', monospace;
		font-size: 12px;
	}
	.exp {
		flex: none;
		padding: 1px 7px;
		border-radius: 999px;
		background: color-mix(in srgb, var(--t-custom) 14%, transparent);
		color: var(--teal-ink);
		font-size: 11px;
		font-weight: 600;
	}
	.rename input {
		height: 24px;
		padding: 0 8px;
		border: 1px solid var(--accent);
		border-radius: 6px;
		background: var(--surface);
		color: var(--text);
		font-size: 13px;
	}
	.solo-av {
		display: inline-flex;
		align-items: center;
		gap: 8px;
		height: 40px;
		padding: 0 12px 0 4px;
		border-radius: 999px;
		border: 1px solid var(--line);
		background: var(--surface);
		color: var(--text);
		cursor: pointer;
	}
	.solo-av .av {
		width: 32px;
		height: 32px;
		font-size: 14px;
	}
	.solo-av.she .av {
		background: var(--she-av);
	}
	.solo-av.he .av {
		background: var(--he-av);
	}
	.solo-av .lbl {
		display: inline-flex;
		align-items: center;
		gap: 6px;
		font-weight: 700;
		font-size: 13px;
	}
	.solo-av .lbl :global(svg) {
		color: var(--text-2);
	}
	.actions {
		display: flex;
		align-items: center;
		gap: 4px;
		flex: none;
	}
	.hb {
		display: inline-flex;
		align-items: center;
		gap: 6px;
		height: 36px;
		padding: 0 12px;
		border-radius: 999px;
		border: 1px solid var(--line);
		background: var(--surface);
		color: var(--text);
		font-size: 13px;
		font-weight: 600;
		cursor: pointer;
		white-space: nowrap;
	}
	.hb:hover:not(:disabled) {
		border-color: var(--text-3);
	}
	.hb:disabled {
		opacity: 0.4;
		cursor: default;
	}
	.hb.on {
		background: var(--primary);
		border-color: var(--primary);
		color: var(--on-primary);
	}
	.hb.primary {
		background: var(--primary);
		border-color: var(--primary);
		color: var(--on-primary);
	}
	.ib {
		display: grid;
		place-items: center;
		width: 36px;
		height: 36px;
		border-radius: 50%;
		border: 0;
		background: none;
		color: var(--text-2);
		text-decoration: none;
		cursor: pointer;
	}
	.ib:hover,
	.ib.on {
		background: var(--hover);
		color: var(--text);
	}
	.progress {
		position: absolute;
		left: 0;
		bottom: -1px;
		height: 2px;
		background: var(--accent);
		transition: width 0.3s linear;
	}

	/* ── thread body ───────────────────────────────────────────────────── */
	.body {
		flex: 1;
		min-height: 0;
		overflow-y: auto;
		overscroll-behavior: contain;
	}
	.inner {
		max-width: 760px;
		margin: 0 auto;
		padding: 16px 20px 24px;
		box-sizing: border-box;
	}
	.pillwrap {
		position: sticky;
		top: 8px;
		z-index: 5;
		margin-bottom: 12px;
	}
	.bubbles {
		margin: 0;
		padding: 8px 0 0;
		list-style: none;
	}
	.bubbles li {
		position: relative;
		padding-top: 6px;
	}
	.bubbles li.gs {
		padding-top: 18px;
	}
	.ins {
		position: absolute;
		top: 0;
		left: 0;
		right: 0;
		height: 100%;
		max-height: 18px;
		display: flex;
		align-items: center;
		justify-content: center;
		pointer-events: none;
	}
	li:not(.gs) > .ins {
		max-height: 6px;
	}
	.ins button {
		pointer-events: auto;
		display: grid;
		place-items: center;
		width: 22px;
		height: 22px;
		border-radius: 50%;
		border: 1px solid var(--line);
		background: var(--surface);
		color: var(--text-2);
		cursor: pointer;
		opacity: 0;
		transform: scale(0.8);
		transition: opacity 0.12s, transform 0.12s;
		box-shadow: var(--shadow-1);
	}
	.ins:hover button,
	.ins button:focus-visible {
		opacity: 1;
		transform: none;
	}
	.ins::before {
		content: '';
		position: absolute;
		inset: -4px 30% ;
		pointer-events: auto;
	}
	.empty {
		display: flex;
		flex-direction: column;
		align-items: center;
		text-align: center;
		padding: 40px 20px 20px;
	}
	.empty .art {
		display: flex;
		flex-direction: column;
		gap: 6px;
		width: 260px;
		margin-bottom: 18px;
	}
	.empty .b {
		padding: 8px 12px;
		border-radius: 16px;
		font-size: 13px;
		max-width: 80%;
		box-shadow: var(--shadow-1);
	}
	.empty .b.she {
		align-self: flex-start;
		background: var(--she-bg);
		color: var(--she-fg);
		border-bottom-left-radius: 5px;
	}
	.empty .b.he {
		align-self: flex-end;
		background: var(--he-bg);
		color: var(--he-fg);
		border-bottom-right-radius: 5px;
	}
	.empty .b i {
		font-style: normal;
		font-weight: 800;
		letter-spacing: -1px;
	}
	.empty h3 {
		margin: 0 0 6px;
		font-size: 18px;
	}
	.empty p {
		margin: 0 0 14px;
		max-width: 360px;
		color: var(--text-2);
		font-size: 13.5px;
		line-height: 1.5;
	}
	.empty .small {
		margin-top: 10px;
		font-size: 12px;
	}
	.cta {
		display: inline-flex;
		align-items: center;
		gap: 8px;
		height: 40px;
		padding: 0 18px;
		border-radius: 999px;
		border: 0;
		background: var(--primary);
		color: var(--on-primary);
		font-size: 14px;
		font-weight: 600;
		cursor: pointer;
	}
	.script-pane {
		flex: 1;
		min-height: 0;
		display: flex;
		flex-direction: column;
	}
	.script-pane > :global(*) {
		flex: 1;
		min-height: 0;
	}

	/* ── library / unavailable bar ─────────────────────────────────────── */
	.usebar {
		display: flex;
		align-items: center;
		gap: 12px;
		padding: 12px 16px calc(12px + env(safe-area-inset-bottom));
		background: var(--surface);
		border-top: 1px solid var(--line);
	}
	.usebar p {
		flex: 1;
		min-width: 0;
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 4px 8px;
		margin: 0;
		font-size: 13.5px;
	}
	.usebar .muted {
		color: var(--text-2);
	}
	.usebar.bad p {
		color: var(--error-ink);
	}
	.ub {
		display: flex;
		gap: 8px;
		flex: none;
	}
	.btn {
		display: inline-flex;
		align-items: center;
		gap: 6px;
		height: 38px;
		padding: 0 16px;
		border-radius: 999px;
		border: 1px solid var(--line);
		background: var(--surface);
		color: var(--text);
		font-size: 14px;
		font-weight: 600;
		cursor: pointer;
	}
	.btn.primary {
		background: var(--primary);
		border-color: var(--primary);
		color: var(--on-primary);
	}
	.btn:disabled {
		opacity: 0.4;
		cursor: default;
	}

	/* ── menus (rendered outside .t3, so they carry the theme class too) ── */
	.menu {
		min-width: 240px;
		max-width: 300px;
		padding: 6px;
		background: var(--surface);
		border: 1px solid var(--line);
		border-radius: 14px;
		box-shadow: var(--shadow-2);
		color: var(--text);
		font-family: 'Plus Jakarta Sans', ui-sans-serif, system-ui, sans-serif;
	}
	.menu .mh {
		margin: 4px 10px 6px;
		font-size: 11.5px;
		color: var(--text-2);
		line-height: 1.4;
	}
	.menu button {
		display: flex;
		align-items: center;
		gap: 10px;
		width: 100%;
		padding: 8px 10px;
		border: 0;
		border-radius: 9px;
		background: none;
		color: inherit;
		font-size: 13.5px;
		text-align: left;
		cursor: pointer;
	}
	.menu button:hover:not(:disabled),
	.menu button:focus-visible {
		background: var(--hover);
	}
	.menu button:disabled {
		opacity: 0.4;
	}
	.menu button :global(svg) {
		color: var(--text-2);
	}
	.menu kbd {
		margin-left: auto;
		font: 11px 'DM Mono', monospace;
		color: var(--text-2);
	}
	.menu .danger {
		color: var(--error-ink);
	}
	.menu hr {
		margin: 5px 4px;
		border: 0;
		border-top: 1px solid var(--line);
	}

	.sr {
		position: absolute;
		width: 1px;
		height: 1px;
		overflow: hidden;
		clip-path: inset(50%);
		white-space: nowrap;
	}

	/* ── narrow thread column: secondary actions become icons ─────────── */
	@container thread (max-width: 860px) {
		.hb.c2 .l,
		.hb.c2 :global(svg + svg) {
			display: none;
		}
		.hb.c2 {
			width: 36px;
			padding: 0;
			justify-content: center;
		}
	}
	@container thread (max-width: 700px) {
		.pair .vc {
			display: none;
		}
	}

	/* ── medium: details as a drawer ───────────────────────────────────── */
	@media (max-width: 1199px) {
		.hb .l {
			display: none;
		}
		.hb {
			width: 36px;
			padding: 0;
			justify-content: center;
		}
		.hb :global(svg + svg) {
			display: none;
		}
		.hb.primary {
			width: auto;
			padding: 0 12px;
		}
		.hb.primary .l {
			display: inline;
		}
	}

	/* ── mobile ────────────────────────────────────────────────────────── */
	.t3.mobile .th {
		height: 56px;
		padding: 0 6px 0 4px;
		gap: 4px;
	}
	.t3.mobile .pair .vc,
	.t3.mobile .sub .m {
		display: none;
	}
	.t3.mobile .pair .nm {
		font-size: 14px;
		gap: 4px;
	}
	.t3.mobile .pair .av {
		width: 22px;
		height: 22px;
		font-size: 11px;
	}
	.t3.mobile .swap {
		width: 24px;
		height: 24px;
	}
	.t3.mobile .solo-av {
		height: 36px;
	}
	.t3.mobile .solo-av .av {
		width: 28px;
		height: 28px;
	}
	.t3.mobile .inner {
		padding: 10px 8px 16px;
	}
	.t3.mobile .details-pane.sheet {
		top: auto;
		left: 0;
		width: auto;
		max-height: 86vh;
		border-radius: 20px 20px 0 0;
		border-left: 0;
		animation-name: sheet;
	}
	@keyframes sheet {
		from {
			translate: 0 60px;
			opacity: 0;
		}
	}
	.t3.mobile .usebar {
		flex-direction: column;
		align-items: stretch;
		gap: 10px;
	}
	.t3.mobile .ub .btn {
		flex: 1;
		justify-content: center;
	}
	.t3.mobile .ins {
		display: none;
	}
	@media (prefers-reduced-motion: reduce) {
		.details-pane.sheet,
		.pair .nm {
			animation: none;
		}
		.ins button {
			transition: none;
		}
	}
</style>
