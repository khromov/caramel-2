<!--
  Concept 2: Booth, a voice DAW. Two lanes (SHE, HE) of clips, a transport, an inspector with
  comp-able takes, a browser rail (phrases, scenes, takes) and a script view with a Parse panel.
  All audio comes from the shared Studio core (src/lib/app); ?mock runs it without a GPU.
-->
<script lang="ts">
	import { onDestroy, onMount, untrack } from 'svelte';
	import { createStudio, FORMATS, type Format } from '../../../lib/app/studio.svelte';
	import { Booth, type Clip } from './booth.svelte';
	import Browser from './Browser.svelte';
	import ClipList from './ClipList.svelte';
	import ExportMenu from './ExportMenu.svelte';
	import Icon, { type IconName } from './Icon.svelte';
	import Inspector from './Inspector.svelte';
	import Lanes from './Lanes.svelte';
	import ScriptView from './ScriptView.svelte';
	import Setup from './Setup.svelte';
	import Transport from './Transport.svelte';
	import { MOD, bytes, isTextField } from './ui';

	const studio = createStudio();
	const booth = new Booth(studio);
	// Test hook for driving states in ?mock screenshots (no effect on the real engine).
	if (studio.mock) (globalThis as unknown as { __booth: Booth }).__booth = booth;

	let checking = $state(true);
	let setupOpen = $state(false);
	let errorKind = $state<'download' | 'gpu' | null>(null);
	let rate = $state(0);
	let pos = $state(0);
	let meter = $state(0);
	let genError = $state('');
	let innerWidth = $state(1280);
	const mobile = $derived(innerWidth < 900);
	let rail = $state<'phrases' | 'scenes' | 'takes'>('phrases');
	let panelOpen = $state(true);
	let mtab = $state<'session' | 'script' | 'browse' | 'takes'>('session');
	let mbrowse = $state<'phrases' | 'scenes'>('phrases');
	let sheetOpen = $state(false);
	let readyNote = $state('');
	const session = $derived(booth.current);

	onMount(async () => {
		await studio.init();
		checking = false;
		if (!studio.hasWebGPU) {
			booth.say('WebGPU is unavailable in this browser. You can browse and write scripts, but not render.');
			return;
		}
		const cached = (['q8', 'bf16'] as Format[]).find((f) => studio.downloadBytes(f) === 0);
		if (cached) studio.load(cached);
		else setupOpen = true;
	});
	onDestroy(() => studio.destroy());

	// Streamed chunks → per-clip waveforms while rendering.
	$effect(() => {
		const l = studio.live;
		untrack(() => booth.recordLive(l));
	});

	// Engine state machine → banners, modal and announcements.
	let prev = 'idle';
	let loadStarted = 0;
	$effect(() => {
		const s = studio.status;
		const was = prev;
		prev = s;
		untrack(() => {
			if (s === 'loading') {
				errorKind = null;
				loadStarted = performance.now();
				booth.say(studio.progress?.phase === 'download' ? `Downloading ${FORMATS[studio.format].label}.` : 'Loading from this browser…');
			} else if (s === 'error') {
				errorKind = was === 'ready' || was === 'busy' ? 'gpu' : 'download';
				if (errorKind === 'gpu') {
					booth.interrupt();
					booth.say('The GPU reset. Your text and takes are safe. Reload the model to continue.');
				} else {
					setupOpen = true;
					booth.say(`Download stopped: ${studio.error}`);
				}
			} else if (s === 'ready' && was === 'loading') {
				errorKind = null;
				setupOpen = false;
				const secs = ((performance.now() - loadStarted) / 1000).toFixed(1);
				readyNote = `Loaded ${FORMATS[studio.loadedFormat ?? 'q8'].short} in ${secs} s`;
				setTimeout(() => (readyNote = ''), 4000);
				booth.say(`Engine ready: ${FORMATS[studio.loadedFormat ?? 'q8'].label}. Press SPEAK.`);
			} else if (s === 'idle' && was !== 'idle') {
				if (was === 'loading') booth.say('Download cancelled. Files that finished stay in this browser.');
				setupOpen = true;
			}
		});
	});

	// Download speed and time left from successive progress values.
	let samples: { t: number; b: number }[] = [];
	let lastTen = -1;
	$effect(() => {
		const p = studio.progress;
		if (!p || p.phase !== 'download') {
			samples = [];
			rate = 0;
			lastTen = -1;
			return;
		}
		const now = performance.now();
		samples.push({ t: now, b: p.loaded });
		while (samples.length > 2 && now - samples[0].t > 4000) samples.shift();
		const a = samples[0];
		const z = samples[samples.length - 1];
		if (z.t - a.t > 200) rate = (z.b - a.b) / ((z.t - a.t) / 1000);
		const ten = Math.floor((10 * p.loaded) / p.total);
		if (ten !== lastTen && ten > 0) untrack(() => booth.say(`Downloading: ${ten * 10} percent.`));
		lastTen = ten;
	});

	$effect(() => {
		const e = studio.error;
		if (e && studio.status !== 'error') genError = e;
	});

	// Playhead and level meter, polled per frame while something plays or renders.
	$effect(() => {
		const active = !!studio.playing || studio.busy;
		let raf = 0;
		const tick = () => {
			pos = studio.playbackPosition();
			meter = Math.max(studio.player.level(), meter * 0.8);
			if (active || meter > 0.01) raf = requestAnimationFrame(tick);
			else meter = 0;
		};
		raf = requestAnimationFrame(tick);
		return () => cancelAnimationFrame(raf);
	});

	const time = $derived(studio.playing ? pos : (studio.live?.seconds ?? 0));
	const total = $derived(
		session.clips.reduce((a, c) => a + c.duration, 0) + (Math.max(0, session.clips.length - 1) * studio.gapMs) / 1000
	);

	function onkeydown(e: KeyboardEvent) {
		if (setupOpen && !checking) return;
		const mod = e.metaKey || e.ctrlKey;
		const inText = isTextField(e.target);
		if (mod && e.key === 'Enter') {
			e.preventDefault();
			if (e.shiftKey) booth.renderAll();
			else booth.speak();
		} else if (e.altKey && e.key === 'Enter') {
			e.preventDefault();
			booth.speak(true);
		} else if (e.key === 'Escape') {
			if (studio.busy || studio.playing) {
				e.preventDefault();
				studio.stop();
			} else if (sheetOpen) sheetOpen = false;
		} else if (mod && e.key.toLowerCase() === 'l') {
			e.preventDefault();
			booth.toggleLock();
		} else if (!inText && !mod && !e.altKey) {
			if (e.key === 'l' || e.key === 'L') {
				e.preventDefault();
				booth.toggleLock();
			} else if (e.key === ' ' && (!(e.target instanceof HTMLButtonElement) || e.target.classList.contains('clip'))) {
				e.preventDefault();
				booth.playSession();
			}
		}
	}

	/* ---- one tooltip for every [data-tip] (top layer, so it shows over menus too) ---- */
	let tipEl: HTMLDivElement | undefined = $state();
	let tip = $state<{ text: string; x: number; y: number; below: boolean } | null>(null);
	let tipFor: Element | null = null;
	let tipMuted: Element | null = null;
	let tipTimer: ReturnType<typeof setTimeout> | undefined;
	function showTip(el: HTMLElement, delay = 380) {
		if (el === tipFor) return;
		tipFor = el;
		clearTimeout(tipTimer);
		tipTimer = setTimeout(() => {
			const r = el.getBoundingClientRect();
			const below = r.top < 56;
			tip = { text: el.dataset.tip ?? '', x: Math.max(150, Math.min(innerWidth - 150, r.left + r.width / 2)), y: below ? r.bottom + 8 : r.top - 8, below };
		}, delay);
	}
	function hideTip() {
		clearTimeout(tipTimer);
		tipFor = null;
		tip = null;
	}
	function overTip(e: Event) {
		const el = (e.target as Element | null)?.closest?.('[data-tip]') as HTMLElement | null;
		if (el !== tipMuted) tipMuted = null;
		if (el?.dataset.tip && el !== tipMuted) showTip(el, e.type === 'focusin' ? 500 : 380);
		else hideTip();
	}
	function downTip(e: Event) {
		tipMuted = (e.target as Element | null)?.closest?.('[data-tip]') ?? null;
		hideTip();
	}
	$effect(() => {
		if (!tipEl) return;
		if (tip && !tipEl.matches(':popover-open')) tipEl.showPopover();
		if (!tip && tipEl.matches(':popover-open')) tipEl.hidePopover();
	});

	/* ---- mobile ---- */
	function openSheet(c: Clip) {
		booth.select(c);
		sheetOpen = true;
	}
	let sheetDy = $state(0);
	let sheetY0: number | null = null;
	function sheetDown(e: PointerEvent) {
		sheetY0 = e.clientY;
		(e.currentTarget as Element).setPointerCapture(e.pointerId);
	}
	function sheetMove(e: PointerEvent) {
		if (sheetY0 !== null) sheetDy = Math.max(0, e.clientY - sheetY0);
	}
	function sheetUp() {
		if (sheetDy > 90) sheetOpen = false;
		sheetY0 = null;
		sheetDy = 0;
	}
	$effect(() => {
		if (!mobile) sheetOpen = false;
	});

	const rendering = (id: number) => (booth.job && booth.job.sessionId === id && booth.job.kind === 'batch' && studio.live ? `${studio.live.lineIndex + 1}/${studio.live.lineCount}` : booth.job?.sessionId === id && booth.job.kind === 'clip' ? 'rec' : '');
	const RAIL: { id: 'phrases' | 'scenes' | 'takes'; icon: IconName; label: string }[] = [
		{ id: 'phrases', icon: 'phrases', label: 'Phrases' },
		{ id: 'scenes', icon: 'scenes', label: 'Scenes' },
		{ id: 'takes', icon: 'takes', label: 'Takes' }
	];
	const MTABS: { id: 'session' | 'script' | 'browse' | 'takes'; icon: IconName; label: string }[] = [
		{ id: 'session', icon: 'session', label: 'Session' },
		{ id: 'script', icon: 'script', label: 'Script' },
		{ id: 'browse', icon: 'phrases', label: 'Browse' },
		{ id: 'takes', icon: 'takes', label: 'Takes' }
	];
	const takeCount = $derived(studio.takes.length);
</script>

<svelte:head>
	<title>Booth · Caramel-2</title>
	<link rel="preconnect" href="https://fonts.googleapis.com" />
	<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin="anonymous" />
	<link href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700;800&family=JetBrains+Mono:wght@400;500;600;700&display=swap" rel="stylesheet" />
</svelte:head>

<svelte:window bind:innerWidth {onkeydown} />

{#snippet credit()}
	<span class="credit"><a href="https://huggingface.co/naklecha/caramel-2" target="_blank" rel="noreferrer">Caramel-2</a> by Cloudy (<a href="https://cloudy.so" target="_blank" rel="noreferrer">cloudy.so</a>), <a href="https://www.apache.org/licenses/LICENSE-2.0" target="_blank" rel="noreferrer">Apache 2.0</a></span>
{/snippet}

{#snippet banners()}
	{#if !checking && !studio.hasWebGPU}
		<div class="banner err" role="alert">
			<Icon name="warn" size={14} /><span><b>WebGPU unavailable:</b> you can browse and write scripts, but can't render. Use desktop Chrome or Edge.</span>
		</div>
	{:else if studio.status === 'error' && errorKind === 'gpu'}
		<div class="banner err" role="alert">
			<Icon name="warn" size={14} /><span><b>The GPU reset.</b> Your text and takes are safe.</span>
			<button type="button" class="btn sm" onclick={() => studio.load(studio.format)}><Icon name="reload" size={12} />Reload model (from cache)</button>
		</div>
	{:else if studio.status === 'error' && errorKind === 'download' && !setupOpen}
		<div class="banner err" role="alert">
			<Icon name="warn" size={14} /><span><b>Download stopped:</b> {studio.error}{studio.cached[studio.format] ? ` · ${bytes(studio.cached[studio.format])} kept` : ''}</span>
			<button type="button" class="btn sm" onclick={() => studio.load(studio.format)}><Icon name="reload" size={12} />Retry</button>
		</div>
	{:else if booth.interruptedCount && studio.ready}
		<div class="banner warn">
			<Icon name="warn" size={14} /><span>{booth.interruptedCount} clip{booth.interruptedCount > 1 ? 's were' : ' was'} interrupted by the GPU reset.</span>
			<button type="button" class="btn sm" disabled={!booth.canRender} onclick={() => booth.resume()}><Icon name="record" size={10} />Resume render</button>
		</div>
	{:else if genError}
		<div class="banner warn">
			<Icon name="warn" size={14} /><span>{genError}</span>
			<button type="button" class="ib sm" aria-label="Dismiss" onclick={() => ((genError = ''), (studio.error = ''))}><Icon name="x" size={12} /></button>
		</div>
	{/if}
{/snippet}

<!-- svelte-ignore a11y_no_static_element_interactions -->
<div
	class="booth"
	class:mobile
	onpointerover={overTip}
	onfocusin={overTip}
	onpointerdown={downTip}
	onkeydown={hideTip}
	onpointerleave={hideTip}
>
	<Transport {booth} {time} {total} {meter} {checking} {errorKind} compact={mobile} onsetup={() => (setupOpen = true)} />
	{@render banners()}

	{#if !mobile}
		<div class="main">
			<nav class="rail" aria-label="Browser">
				{#each RAIL as r (r.id)}
					<button
						type="button"
						class="rb"
						class:on={panelOpen && rail === r.id}
						aria-pressed={panelOpen && rail === r.id}
						aria-label={r.label}
						data-tip={r.label}
						onclick={() => (panelOpen && rail === r.id ? (panelOpen = false) : ((rail = r.id), (panelOpen = true)))}
					>
						<Icon name={r.icon} size={18} />
						{#if r.id === 'takes' && takeCount}<span class="badge">{takeCount}</span>{/if}
					</button>
				{/each}
			</nav>
			{#if panelOpen}
				<aside class="panel" aria-label={rail}>
					<header class="ph">
						<h2>{rail}</h2>
						<button type="button" class="ib sm" aria-label="Collapse the browser" data-tip="Collapse" onclick={() => (panelOpen = false)}><Icon name="left" size={14} /></button>
					</header>
					<Browser {booth} tab={rail} {pos} />
				</aside>
			{/if}
			<div class="work">
				<div class="tabs">
					<div class="tablist" role="group" aria-label="Sessions">
						{#each booth.sessions as s (s.id)}
							{@const r = rendering(s.id)}
							<div class="tab" class:on={s.id === booth.currentId}>
								<button type="button" class="tt" aria-current={s.id === booth.currentId} onclick={() => (booth.currentId = s.id)}>
									{s.title}{#if r}<span class="prog">{r === 'rec' ? '●' : r}</span>{/if}
								</button>
								<button type="button" class="tx" aria-label="Close {s.title}" onclick={() => booth.closeSession(s.id)}><Icon name="x" size={12} /></button>
							</div>
						{/each}
						<button type="button" class="ib sm newtab" aria-label="New session" data-tip="New session" onclick={() => booth.newSession()}><Icon name="plus" size={14} /></button>
					</div>
					{#if readyNote}<span class="readynote" role="status"><Icon name="check" size={12} />{readyNote}</span>{/if}
					<div class="vseg viewtoggle" role="group" aria-label="View">
						<button type="button" aria-pressed={session.view === 'lanes'} onclick={() => (session.view = 'lanes')}><Icon name="lanes" size={14} />Lanes</button>
						<button type="button" aria-pressed={session.view === 'script'} onclick={() => (session.view = 'script')}><Icon name="script" size={14} />Script</button>
					</div>
				</div>
				{#key session.id}
					{#if session.view === 'lanes'}
						<Lanes {booth} {session} {pos} />
					{:else}
						<ScriptView {booth} {session} />
					{/if}
				{/key}
				<div class="inspector">
					<Inspector {booth} {session} {pos} />
				</div>
			</div>
		</div>
		<footer class="status">
			{@render credit()}
			<span class="sep">·</span>
			<span>WebGPU{studio.hasWebGPU ? '' : ' unavailable'}</span>
			{#if studio.loadedFormat}<span class="sep">·</span><span>{FORMATS[studio.loadedFormat].label}</span>{/if}
			{#if studio.gpuName}<span class="sep">·</span><span class="gpu">{studio.gpuName}</span>{/if}
			<span class="grow"></span>
			<span>{booth.sessions.length} session{booth.sessions.length === 1 ? '' : 's'} · {takeCount} take{takeCount === 1 ? '' : 's'}</span>
			<span class="sep">·</span>
			<span>Runs on your GPU · nothing is uploaded</span>
		</footer>
	{:else}
		<div class="sbar">
			<label class="sr" for="session-pick">Session</label>
			<select
				id="session-pick"
				value={booth.currentId}
				onchange={(e) => {
					const v = e.currentTarget.value;
					if (v === 'new') booth.newSession();
					else booth.currentId = Number(v);
				}}
			>
				{#each booth.sessions as s (s.id)}<option value={s.id}>{s.title}{rendering(s.id) ? ` · ${rendering(s.id)}` : ''}</option>{/each}
				<option value="new">+ New session</option>
			</select>
			<ExportMenu {booth} />
		</div>
		<main class="mbody">
			{#if mtab === 'session'}
				<div class="msum">
					<span>{session.clips.length} line{session.clips.length === 1 ? '' : 's'} · {session.renderedCount} rendered · ≈ {Math.round(total)} s</span>
					<button type="button" class="btn sm" disabled={!session.renderedCount} onclick={() => booth.playSession()}><Icon name={booth.mixPlaying ? 'stop' : 'play'} size={12} />{booth.mixPlaying ? 'Stop' : 'Play'}</button>
					<button type="button" class="btn sm primary" disabled={!booth.canRender || !session.pendingClips.length} onclick={() => booth.renderPending()}><Icon name="record" size={10} />Render {session.pendingClips.length}</button>
				</div>
				{#key session.id}<ClipList {booth} {session} {pos} onopen={openSheet} />{/key}
				<p class="mcredit">{@render credit()}</p>
			{:else if mtab === 'script'}
				{#key session.id}<ScriptView {booth} {session} compact />{/key}
				<p class="mcredit">{@render credit()}</p>
			{:else if mtab === 'browse'}
				<div class="vseg mseg" role="group" aria-label="Library">
					<button type="button" aria-pressed={mbrowse === 'phrases'} onclick={() => (mbrowse = 'phrases')}>Phrases</button>
					<button type="button" aria-pressed={mbrowse === 'scenes'} onclick={() => (mbrowse = 'scenes')}>Scenes</button>
				</div>
				<Browser {booth} tab={mbrowse} {pos} compact />
				<p class="mcredit">{@render credit()}</p>
			{:else}
				<Browser {booth} tab="takes" {pos} compact />
				<p class="mcredit">{@render credit()}</p>
			{/if}
		</main>
		<nav class="tabbar" aria-label="Sections">
			{#each MTABS as t (t.id)}
				<button type="button" aria-current={mtab === t.id} onclick={() => (mtab = t.id)}>
					<Icon name={t.icon} size={20} />
					<span>{t.label}</span>
					{#if t.id === 'takes' && takeCount}<i class="badge">{takeCount}</i>{/if}
				</button>
			{/each}
		</nav>
		{#if sheetOpen && session.selected}
			<button type="button" class="scrim" aria-label="Close inspector" onclick={() => (sheetOpen = false)}></button>
			<div class="sheet" role="dialog" aria-label="Inspector" style:transform={sheetDy ? `translateY(${sheetDy}px)` : undefined}>
				<div class="handle" onpointerdown={sheetDown} onpointermove={sheetMove} onpointerup={sheetUp} role="presentation"><i></i></div>
				<button type="button" class="ib sheetx" aria-label="Close inspector" onclick={() => (sheetOpen = false)}><Icon name="down" /></button>
				<div class="sheetbody">
					<Inspector {booth} {session} {pos} compact />
				</div>
			</div>
		{/if}
	{/if}

	<Setup {booth} open={setupOpen && !checking && studio.hasWebGPU} {rate} {errorKind} onclose={() => (setupOpen = false)} />

	<div class="sr" aria-live="polite" aria-atomic="true">{booth.announcement}</div>
	<div bind:this={tipEl} class="tip" class:below={tip?.below} popover="manual" role="tooltip" style:left="{tip?.x ?? 0}px" style:top="{tip?.y ?? 0}px">{tip?.text}</div>
</div>

<style>
	:global(html),
	:global(body) {
		margin: 0;
		background: #0e0f12;
	}
	.booth {
		--bg: #0e0f12;
		--panel: #16181d;
		--panel-2: #1d2026;
		--line: #2a2e36;
		--line-2: #3a3f49;
		--text: #e6e8ec;
		--text-2: #9aa1ad;
		--text-3: #7d8592;
		--amber: #f5b83d;
		--amber-ink: #1a1206;
		--she: #ff7a59;
		--he: #39c5bb;
		--danger: #ff4d4f;
		--ok: #4ade80;
		--warn: #fbbf24;
		--t-custom: #e879f9;
		--sans: 'Inter', system-ui, -apple-system, 'Segoe UI', sans-serif;
		--mono: 'JetBrains Mono', ui-monospace, 'SF Mono', Menlo, monospace;
		position: fixed;
		inset: 0;
		display: flex;
		flex-direction: column;
		background: var(--bg);
		color: var(--text);
		font: 400 13px/1.4 var(--sans);
		font-feature-settings: 'cv11', 'ss01';
		-webkit-font-smoothing: antialiased;
		color-scheme: dark;
		overflow: hidden;
	}
	.booth :global(*:focus-visible:not(textarea)) {
		outline: 2px solid var(--amber);
		outline-offset: 1px;
	}
	.booth :global(button) {
		font-family: inherit;
	}
	.booth :global(.sr) {
		position: absolute;
		width: 1px;
		height: 1px;
		overflow: hidden;
		clip-path: inset(50%);
		white-space: nowrap;
	}
	.booth :global(a) {
		color: var(--text);
		text-decoration-color: var(--line-2);
		text-underline-offset: 2px;
	}
	.booth :global(a:hover) {
		text-decoration-color: var(--amber);
	}

	/* shared controls */
	.booth :global(.btn) {
		display: inline-flex;
		align-items: center;
		gap: 6px;
		height: 28px;
		padding: 0 10px;
		border: 1px solid var(--line);
		border-radius: 4px;
		background: var(--panel-2);
		color: var(--text);
		font: 600 12px/1 var(--sans);
		white-space: nowrap;
		cursor: pointer;
	}
	.booth :global(.btn:hover:not(:disabled)) {
		border-color: var(--line-2);
		background: var(--line);
	}
	.booth :global(.btn:disabled),
	.booth :global(.ib:disabled),
	.booth :global(.mi:disabled) {
		color: var(--text-3);
		cursor: not-allowed;
		opacity: 0.7;
	}
	.booth :global(.btn.sm) {
		height: 24px;
		padding: 0 8px;
		font-size: 11.5px;
		gap: 5px;
	}
	.booth :global(.btn.primary) {
		background: var(--amber);
		border-color: var(--amber);
		color: var(--amber-ink);
	}
	.booth :global(.btn.primary:hover:not(:disabled)) {
		background: #ffc85a;
		border-color: #ffc85a;
	}
	.booth :global(.btn.primary:disabled) {
		background: var(--panel-2);
		border-color: var(--line);
		color: var(--text-3);
	}
	.booth :global(.btn.big) {
		height: 34px;
		padding: 0 14px;
		font-size: 13px;
	}
	.booth :global(.btn.danger) {
		border-color: var(--danger);
		color: #ff8a8b;
	}
	.booth :global(.ib) {
		display: inline-grid;
		place-items: center;
		width: 28px;
		height: 28px;
		flex: none;
		padding: 0;
		border: 0;
		border-radius: 4px;
		background: none;
		color: var(--text-2);
		cursor: pointer;
	}
	.booth :global(.ib:hover:not(:disabled)) {
		background: var(--panel-2);
		color: var(--text);
	}
	.booth :global(.ib.sm) {
		width: 24px;
		height: 24px;
	}
	.booth :global(.ib.amber) {
		color: var(--amber);
		background: rgb(245 184 61 / 0.12);
	}
	.booth :global(.tchip) {
		display: inline-flex;
		align-items: center;
		gap: 7px;
		height: 30px;
		padding: 0 10px;
		border: 1px solid var(--line);
		border-radius: 4px;
		background: var(--panel-2);
		color: var(--text);
		font: 700 11px/1 var(--mono);
		letter-spacing: 0.06em;
		white-space: nowrap;
		cursor: pointer;
	}
	.booth :global(.tchip:hover) {
		border-color: var(--line-2);
	}
	.booth :global(.tchip .sub) {
		color: var(--text-2);
	}
	.booth :global(.tchip.err) {
		border-color: var(--danger);
		color: #ff8a8b;
		background: rgb(255 77 79 / 0.1);
	}
	.booth :global(.tchip.setup) {
		border-color: var(--amber);
		color: var(--amber);
	}
	.booth :global(.led) {
		width: 7px;
		height: 7px;
		border-radius: 50%;
		background: var(--ok);
		box-shadow: 0 0 6px var(--ok);
	}
	.booth :global(.led.busy) {
		background: var(--amber);
		box-shadow: 0 0 6px var(--amber);
	}
	.booth :global(.tchip.err .led) {
		background: var(--danger);
		box-shadow: 0 0 6px var(--danger);
	}
	.booth :global(.badge) {
		font: 600 10px/1 var(--mono);
		padding: 3px 5px;
		border-radius: 2px;
		background: var(--line);
		color: var(--text-2);
		text-transform: uppercase;
		letter-spacing: 0.04em;
	}
	.booth :global(.badge.warn) {
		background: rgb(251 191 36 / 0.14);
		color: var(--warn);
	}
	.booth :global(.badge.err) {
		background: rgb(255 77 79 / 0.14);
		color: #ff8a8b;
	}
	.booth :global(.badge.amber) {
		background: rgb(245 184 61 / 0.14);
		color: var(--amber);
	}
	/* menus (popovers) */
	.booth :global(.mi) {
		display: flex;
		align-items: center;
		gap: 8px;
		width: 100%;
		min-height: 28px;
		padding: 0 8px;
		border: 0;
		border-radius: 3px;
		background: none;
		color: var(--text);
		font: 500 12.5px/1.3 var(--sans);
		text-align: left;
		cursor: pointer;
	}
	.booth :global(.mi:hover:not(:disabled)),
	.booth :global(.mi:focus-visible) {
		background: var(--line);
		outline: none;
	}
	.booth :global(.mi > svg) {
		color: var(--text-2);
	}
	.booth :global(.mi kbd) {
		margin-left: auto;
		font: 10.5px var(--mono);
		color: var(--text-3);
	}
	.booth :global(.mi.danger) {
		color: #ff8a8b;
	}
	.booth :global(.mi.danger > svg) {
		color: inherit;
	}
	.booth :global(.pop hr) {
		border: 0;
		border-top: 1px solid var(--line);
		margin: 4px 0;
	}
	.booth :global(.vseg) {
		display: inline-flex;
		border: 1px solid var(--line);
		border-radius: 4px;
		overflow: hidden;
	}
	.booth :global(.vseg > button) {
		display: inline-flex;
		align-items: center;
		gap: 6px;
		height: 26px;
		padding: 0 10px;
		border: 0;
		background: var(--bg);
		color: var(--text-2);
		font: 600 11.5px/1 var(--sans);
		cursor: pointer;
	}
	.booth :global(.vseg > button + button) {
		border-left: 1px solid var(--line);
	}
	.booth :global(.vseg > button[aria-pressed='true']) {
		background: var(--line);
		color: var(--text);
	}
	* {
		scrollbar-color: var(--line-2) transparent;
	}

	/* banners */
	.banner {
		display: flex;
		align-items: center;
		gap: 10px;
		min-height: 32px;
		padding: 4px 14px;
		font-size: 12.5px;
		flex: none;
	}
	.banner.err {
		background: rgb(255 77 79 / 0.14);
		border-bottom: 1px solid rgb(255 77 79 / 0.5);
		color: #ffd1d1;
	}
	.banner.err > :global(svg) {
		color: var(--danger);
	}
	.banner.warn {
		background: rgb(251 191 36 / 0.1);
		border-bottom: 1px solid rgb(251 191 36 / 0.4);
		color: #fde7ad;
	}
	.banner.warn > :global(svg) {
		color: var(--warn);
	}
	.banner :global(.btn),
	.banner :global(.ib) {
		margin-left: auto;
	}

	/* desktop */
	.main {
		flex: 1;
		min-height: 0;
		display: flex;
	}
	.rail {
		flex: none;
		width: 48px;
		display: flex;
		flex-direction: column;
		align-items: center;
		gap: 4px;
		padding-top: 8px;
		background: var(--panel);
		border-right: 1px solid var(--line);
	}
	.rb {
		position: relative;
		display: grid;
		place-items: center;
		width: 36px;
		height: 36px;
		border: 0;
		border-radius: 4px;
		background: none;
		color: var(--text-2);
		cursor: pointer;
	}
	.rb:hover {
		color: var(--text);
		background: var(--panel-2);
	}
	.rb.on {
		color: var(--amber);
		background: rgb(245 184 61 / 0.1);
		box-shadow: inset 2px 0 0 var(--amber);
	}
	.rb .badge {
		position: absolute;
		top: 1px;
		right: 0;
		padding: 2px 3px;
		font-size: 9px;
		background: var(--line-2);
		color: var(--text);
	}
	.panel {
		flex: none;
		width: 248px;
		display: flex;
		flex-direction: column;
		min-height: 0;
		background: var(--panel);
		border-right: 1px solid var(--line);
	}
	.ph {
		display: flex;
		align-items: center;
		justify-content: space-between;
		height: 36px;
		padding: 0 6px 0 12px;
		border-bottom: 1px solid var(--line);
		flex: none;
	}
	.ph h2 {
		margin: 0;
		font: 600 11px/1 var(--sans);
		letter-spacing: 0.08em;
		text-transform: uppercase;
	}
	.work {
		flex: 1;
		min-width: 0;
		display: flex;
		flex-direction: column;
	}
	.tabs {
		display: flex;
		align-items: center;
		gap: 10px;
		height: 36px;
		padding-right: 10px;
		background: var(--panel);
		border-bottom: 1px solid var(--line);
		flex: none;
	}
	.tablist {
		display: flex;
		align-items: stretch;
		height: 100%;
		min-width: 0;
		overflow-x: auto;
		scrollbar-width: none;
	}
	.tab {
		display: flex;
		align-items: center;
		max-width: 220px;
		border-right: 1px solid var(--line);
		color: var(--text-2);
	}
	.tab.on {
		background: var(--bg);
		color: var(--text);
		box-shadow: inset 0 2px 0 var(--amber);
	}
	.tt {
		display: flex;
		align-items: center;
		gap: 6px;
		height: 100%;
		padding: 0 4px 0 12px;
		border: 0;
		background: none;
		color: inherit;
		font: 500 12.5px var(--sans);
		white-space: nowrap;
		overflow: hidden;
		text-overflow: ellipsis;
		cursor: pointer;
	}
	.prog {
		font: 600 10px var(--mono);
		color: var(--amber);
	}
	.tx {
		display: grid;
		place-items: center;
		width: 22px;
		height: 22px;
		margin-right: 6px;
		border: 0;
		border-radius: 3px;
		background: none;
		color: var(--text-3);
		cursor: pointer;
	}
	.tx:hover {
		background: var(--line);
		color: var(--text);
	}
	.newtab {
		align-self: center;
		margin-left: 4px;
	}
	.readynote {
		display: inline-flex;
		align-items: center;
		gap: 5px;
		font: 500 11.5px var(--mono);
		color: var(--ok);
		white-space: nowrap;
		animation: fadeout 4s ease-in forwards;
	}
	.viewtoggle {
		margin-left: auto;
		flex: none;
	}
	.inspector {
		flex: none;
		height: 250px;
		overflow-y: auto;
		background: var(--panel);
		border-top: 1px solid var(--line);
		scrollbar-width: thin;
	}
	.status {
		display: flex;
		align-items: center;
		gap: 8px;
		height: 24px;
		padding: 0 12px;
		background: var(--panel);
		border-top: 1px solid var(--line);
		font: 500 11px var(--sans);
		color: var(--text-2);
		white-space: nowrap;
		overflow: hidden;
		flex: none;
	}
	.status .sep {
		color: var(--text-3);
	}
	.gpu {
		font-family: var(--mono);
	}
	.grow {
		flex: 1;
	}
	.credit a {
		color: var(--text);
	}

	/* tooltip */
	.tip {
		position: fixed;
		inset: auto;
		margin: 0;
		max-width: 280px;
		padding: 6px 8px;
		border: 1px solid var(--line-2);
		border-radius: 4px;
		background: #0b0c0f;
		color: var(--text);
		font: 500 11.5px/1.4 var(--sans);
		box-shadow: 0 6px 18px rgb(0 0 0 / 0.5);
		transform: translate(-50%, -100%);
		pointer-events: none;
		text-align: center;
	}
	.tip.below {
		transform: translate(-50%, 0);
	}

	/* mobile */
	.mobile .sbar {
		display: flex;
		align-items: center;
		gap: 8px;
		height: 44px;
		padding: 0 8px;
		background: var(--panel);
		border-bottom: 1px solid var(--line);
		flex: none;
	}
	.sbar select {
		flex: 1;
		min-width: 0;
		height: 34px;
		padding: 0 8px;
		border: 1px solid var(--line);
		border-radius: 4px;
		background: var(--bg);
		color: var(--text);
		font: 600 14px var(--sans);
	}
	.mbody {
		flex: 1;
		min-height: 0;
		overflow-y: auto;
		display: flex;
		flex-direction: column;
	}
	.msum {
		display: flex;
		align-items: center;
		gap: 6px;
		padding: 10px 8px 2px 12px;
		font-size: 12px;
		color: var(--text-2);
	}
	.msum span {
		flex: 1;
	}
	.mcredit {
		margin: auto 0 0;
		padding: 16px 12px 14px;
		text-align: center;
		font-size: 11.5px;
		color: var(--text-2);
	}
	.mseg {
		margin: 10px 14px 0;
		align-self: stretch;
	}
	.mseg > button {
		flex: 1;
		justify-content: center;
		height: 32px !important;
	}
	.tabbar {
		display: flex;
		height: 56px;
		padding-bottom: env(safe-area-inset-bottom);
		background: var(--panel);
		border-top: 1px solid var(--line);
		flex: none;
	}
	.tabbar button {
		position: relative;
		flex: 1;
		display: flex;
		flex-direction: column;
		align-items: center;
		justify-content: center;
		gap: 3px;
		border: 0;
		background: none;
		color: var(--text-2);
		font: 600 10.5px/1 var(--sans);
		letter-spacing: 0.04em;
		cursor: pointer;
	}
	.tabbar button[aria-current='true'] {
		color: var(--amber);
		box-shadow: inset 0 2px 0 var(--amber);
	}
	.tabbar .badge {
		position: absolute;
		top: 6px;
		left: calc(50% + 6px);
		font-style: normal;
		font-size: 9px;
		padding: 2px 4px;
		background: var(--line-2);
		color: var(--text);
	}
	.scrim {
		position: fixed;
		inset: 0;
		z-index: 20;
		border: 0;
		background: rgb(0 0 0 / 0.55);
	}
	.sheet {
		position: fixed;
		left: 0;
		right: 0;
		bottom: 0;
		z-index: 21;
		height: 72vh;
		display: flex;
		flex-direction: column;
		background: var(--panel);
		border-top: 1px solid var(--line-2);
		border-radius: 10px 10px 0 0;
		box-shadow: 0 -12px 40px rgb(0 0 0 / 0.5);
		animation: up 0.18s ease-out;
	}
	.handle {
		display: grid;
		place-items: center;
		height: 22px;
		touch-action: none;
		cursor: grab;
		flex: none;
	}
	.handle i {
		width: 40px;
		height: 4px;
		border-radius: 2px;
		background: var(--line-2);
	}
	.sheetx {
		position: absolute;
		top: 6px;
		right: 8px;
	}
	.sheetbody {
		flex: 1;
		min-height: 0;
		overflow-y: auto;
		padding-bottom: env(safe-area-inset-bottom);
	}
	@keyframes up {
		from {
			transform: translateY(40px);
			opacity: 0;
		}
	}
	@keyframes fadeout {
		80% {
			opacity: 1;
		}
		to {
			opacity: 0;
		}
	}
	@media (prefers-reduced-motion: reduce) {
		.booth :global(*),
		.booth :global(*::before),
		.booth :global(*::after) {
			animation-duration: 0.001ms !important;
			animation-iteration-count: 1 !important;
			transition-duration: 0.001ms !important;
		}
	}
</style>
