<!--
  Concept 5: Caramel Box. Caramel-2 as a piece of hardware you play: type on the LCD, hit a
  tone pad to speak, roll the seed odometer, keep takes on a tape, and sequence duets. Everything
  is driven by the shared Studio core (src/lib/app); this folder only adds the instrument.
-->
<script lang="ts">
	import { onDestroy, onMount } from 'svelte';
	import { crossfade } from 'svelte/transition';
	import { cubicOut } from 'svelte/easing';
	import { createStudio, FORMATS, STEPS, type Format } from '../../../lib/app/studio.svelte';
	import { TONES } from '../../../lib/app/tones';
	import { Box } from './box.svelte';
	import Carts from './Carts.svelte';
	import Icon from './Icon.svelte';
	import Lcd from './Lcd.svelte';
	import Odometer from './Odometer.svelte';
	import Pads from './Pads.svelte';
	import Paper from './Paper.svelte';
	import Sequencer from './Sequencer.svelte';
	import Switch from './Switch.svelte';
	import Tape from './Tape.svelte';
	import { isTextField, other, PAUSES, sizeLabel } from './ui';

	const studio = createStudio();
	const box = new Box(studio);
	let lcd = $state<Lcd>();
	let help = $state(false);
	let cartsKey = $state<HTMLButtonElement>();
	let bounceOpen = $state(false);
	const reduce = typeof matchMedia !== 'undefined' && matchMedia('(prefers-reduced-motion: reduce)').matches;

	const [send, receive] = crossfade({ duration: reduce ? 0 : 420, easing: cubicOut });

	box.focusLcd = () => lcd?.focus();

	onMount(async () => {
		await studio.init();
		if (studio.mock) {
			// Test hooks for the mock page only (screenshots of error states).
			(window as unknown as { __cbx: unknown }).__cbx = { studio, box };
			const sim = new URLSearchParams(location.search).get('sim');
			if (sim === 'nogpu') studio.hasWebGPU = false;
		}
		box.booted = true;
		// A cached visit loads straight from this browser.
		const cached = (['q8', 'bf16'] as const).find((f) => studio.downloadBytes(f) === 0);
		if (studio.hasWebGPU && cached) box.load(cached);
		else if (!studio.hasWebGPU) box.say("Caramel-2 runs on your GPU through WebGPU. This browser doesn't offer it. Try a recent desktop Chrome or Edge.", 'err', false);
	});
	onDestroy(() => studio.destroy());

	/* ---------- state watchers ---------- */
	$effect(() => {
		void studio.progress;
		box.track();
	});
	let prevStatus: string = studio.status;
	$effect(() => {
		const st = studio.status;
		box.noteStatus(prevStatus, st);
		prevStatus = st;
	});
	let lastPct = -1;
	$effect(() => {
		const p = studio.progress;
		if (p?.phase !== 'download') {
			lastPct = -1;
			return;
		}
		const pct = Math.floor((p.loaded / p.total) * 10) * 10;
		if (pct !== lastPct && pct % 20 === 0) {
			lastPct = pct;
			box.announce = `Downloading ${pct}%${box.rate ? `, about ${Math.round(box.rate.eta)} seconds left` : ''}.`;
		}
	});
	let lastLine = -1;
	$effect(() => {
		const l = studio.live;
		box.noteLive();
		if (l?.kind === 'conversation' && l.lineIndex !== lastLine) {
			lastLine = l.lineIndex;
			box.announce = `Rendering line ${l.lineIndex + 1} of ${l.lineCount}.`;
		}
		if (!l) lastLine = -1;
	});

	/* ---------- keyboard ---------- */
	function onKey(e: KeyboardEvent) {
		const mod = e.metaKey || e.ctrlKey;
		const el = document.activeElement;
		const typing = isTextField(el);
		const interactive = !!el && el !== document.body && !!(el as HTMLElement).closest('button, input, select, textarea, a, [role="radio"], [role="tab"]');
		if (box.offer && !['Shift', 'Meta', 'Control', 'Alt'].includes(e.key) && !(mod && e.key === 'Enter')) box.offer = null;

		if (mod && e.key === 'Enter') {
			e.preventDefault();
			box.speakKey();
			return;
		}
		if (e.altKey && e.key === 'Enter') {
			e.preventDefault();
			box.dice();
			return;
		}
		if (mod && e.key.toLowerCase() === 'l') {
			e.preventDefault();
			box.toggleLock();
			return;
		}
		if (e.key === 'Escape') {
			if (studio.busy || studio.playing) box.stopAll();
			else if (help) help = false;
			else if (box.cartsOpen) closeCarts();
			else if (box.paperOpen) box.loadPaper();
			else if (box.sel !== null) box.sel = null;
			return;
		}
		if (typing || mod || e.altKey) return;

		const digit = /^Digit([1-7])$/.exec(e.code);
		if (digit) {
			e.preventDefault();
			const n = Number(digit[1]);
			box.hitPad(n === 7 ? box.customTone : { id: TONES[n - 1].id }, e.shiftKey);
			return;
		}
		const k = e.key.toLowerCase();
		if (k === 'l') return box.toggleLock();
		if (k === 'v') {
			if (box.mode === 'duet' && box.selected) box.flipStep(box.selected);
			else studio.voice = other(studio.voice);
			return;
		}
		if (e.key === ' ' && !interactive) {
			e.preventDefault();
			box.speakKey();
			return;
		}
		if (box.mode !== 'duet' || box.paperOpen || interactive) return;
		const st = box.selected;
		const i = st ? box.steps.indexOf(st) : -1;
		if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
			e.preventDefault();
			const j = i < 0 ? 0 : Math.max(0, Math.min(box.steps.length - 1, i + (e.key === 'ArrowRight' ? 1 : -1)));
			if (box.steps[j]) box.sel = box.steps[j].uid;
		} else if (st && (e.key === 'ArrowUp' || e.key === 'ArrowDown')) {
			e.preventDefault();
			const want = e.key === 'ArrowUp' ? 'female' : 'male';
			if (st.line.speaker !== want) box.flipStep(st);
		} else if (st && (e.key === ',' || e.key === '.')) {
			box.moveStep(st, e.key === ',' ? -1 : 1);
		} else if (st && (e.key === 'Backspace' || e.key === 'Delete')) {
			e.preventDefault();
			box.removeStep(st);
		}
	}

	function openCarts(tab?: 'phrases' | 'duets' | 'voice') {
		if (tab) box.cartsTab = tab;
		box.cartsOpen = true;
	}
	function closeCarts() {
		box.cartsOpen = false;
		cartsKey?.focus();
	}

	/* ---------- derived bits ---------- */
	const pwr = $derived(
		!box.booted ? 'off' : !studio.hasWebGPU || studio.status === 'error' ? 'red' : studio.status === 'loading' ? 'amber' : box.powered ? 'green' : 'off'
	);
	const speakDisabled = $derived(!studio.hasWebGPU && !box.paperOpen);
	const label = $derived(box.speakLabel);
	const busyish = $derived(studio.busy || !!studio.playing);
	const diceLabel = $derived(studio.status === 'loading' ? 'CANCEL' : box.paperOpen ? 'SWAP' : 'DICE');
	const formats: Format[] = ['q8', 'bf16'];
</script>

<svelte:head>
	<title>Caramel Box · Caramel-2</title>
	<link rel="preconnect" href="https://fonts.googleapis.com" />
	<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin="anonymous" />
	<link
		href="https://fonts.googleapis.com/css2?family=Archivo+Black&family=Archivo:wght@500;700;800;900&family=Space+Mono:wght@400;700&family=VT323&display=swap"
		rel="stylesheet"
	/>
</svelte:head>

<svelte:window onkeydown={onKey} />

<div class="cbx">
	<div class="sr" aria-live="polite" role="status">{box.announce}</div>

	<main class="stage" class:first={box.firstRun}>
		<!-- first run: two cartridges beside the device -->
		<aside class="cartridges" aria-label="Voice cartridges" aria-hidden={!box.firstRun} inert={!box.firstRun}>
			<h1 class="ttl">INSERT A VOICE</h1>
			<p class="lead">Caramel-2 runs on your own GPU. Pick a cartridge: it downloads once and stays in this browser. Nothing you type is uploaded.</p>
			{#each formats as f (f)}
				<div class="fslot">
					{#if box.inserted !== f}
						<button
							type="button"
							class="fcart"
							class:rec={f === 'q8'}
							disabled={studio.status === 'loading'}
							in:receive={{ key: f }}
							out:send={{ key: f }}
							aria-label="Insert the {FORMATS[f].label} cartridge: download {sizeLabel(studio.downloadBytes(f))} once"
							onclick={() => box.load(f)}
						>
							<span class="ridges" aria-hidden="true"></span>
							<span class="flabel" style="--c: {f === 'q8' ? '#FFD23F' : '#B7AEFF'}">
								<span class="fname">{f === 'q8' ? 'FAST · INT8' : 'REFERENCE · BF16'}</span>
								<span class="fsize">{sizeLabel(studio.downloadBytes(f))} · ONCE</span>
								<span class="fsub">{f === 'q8' ? 'NEAR-IDENTICAL · QUICKER' : 'EXACT MATCH · ORIGINAL WEIGHTS'}</span>
								{#if f === 'q8'}<span class="recb">REC.</span>{/if}
							</span>
						</button>
					{:else}
						<div class="fempty" aria-hidden="true">IN THE SLOT ↗</div>
					{/if}
					<p class="fnote">{FORMATS[f].desc}</p>
				</div>
			{/each}
		</aside>

		<div class="device" class:duet={box.mode === 'duet'} class:paper={box.paperOpen}>
			<!-- cartridge slot on the top edge -->
			<div class="topslot">
				<span class="slit" aria-hidden="true"></span>
				{#if box.inserted}
					{@const f = box.inserted}
					<button
						type="button"
						class="incart"
						in:receive={{ key: f }}
						out:send={{ key: f }}
						aria-label="Voice cartridge: {FORMATS[f].label}. Open voice settings: switch format or remove from this browser"
						onclick={() => openCarts('voice')}
					>
						<span class="flabel" style="--c: {f === 'q8' ? '#FFD23F' : '#B7AEFF'}"><span class="fname">{f === 'q8' ? 'FAST · INT8' : 'REFERENCE · BF16'}</span></span>
					</button>
				{:else}
					<span class="slotlbl" aria-hidden="true">VOICE CARTRIDGE</span>
				{/if}
			</div>

			<header class="bar">
				<div class="brand">
					<span class="logo">CARAMEL·2</span>
					<span class="sub">POCKET VOICE</span>
				</div>
				<div class="mode">
					<Switch
						legend="MODE"
						small
						options={[
							{ value: 'solo', label: 'SOLO', title: 'One line: type, then hit a pad' },
							{ value: 'duet', label: 'DUET', title: 'Two voices: a step sequencer for conversations' }
						]}
						value={box.mode}
						onchange={(v) => {
							if (v === 'solo' && box.paperOpen) box.loadPaper();
							box.mode = v;
						}}
						onhint={(t) => (box.hint = t)}
					/>
				</div>
				<div class="pwr" title={studio.gpuName || ''}>
					<span class="led {pwr}" aria-hidden="true"></span>
					<span>PWR</span>
					<span class="fmt">
						{#if !studio.hasWebGPU}NO GPU{:else if studio.loadedFormat}{FORMATS[studio.loadedFormat].short.toUpperCase()}·{studio.loadedFormat === 'q8' ? 'INT8' : 'BF16'}{:else if studio.status === 'loading'}LOADING{:else}NO VOICE{/if}
					</span>
				</div>
			</header>

			<div class="a-lcd"><Lcd bind:this={lcd} {box} bind:help /></div>

			<div class="a-ctrl">
				<div class="switches">
					<Switch
						legend="VOICE"
						options={[
							{ value: 'female', label: 'SHE', sub: 'FEMALE', title: 'Female voice · V' },
							{ value: 'male', label: 'HE', sub: 'MALE', title: 'Male voice · V' }
						]}
						value={box.mode === 'duet' && box.selected ? box.selected.line.speaker : studio.voice}
						disabled={box.mode === 'duet' && !box.selected}
						onchange={(v) => {
							if (box.mode === 'duet' && box.selected) {
								if (box.selected.line.speaker !== v) box.flipStep(box.selected);
							} else studio.voice = v;
						}}
						onhint={(t) => (box.hint = t)}
					/>
					<Switch
						legend="STEPS"
						options={[
							{ value: 7, label: '7', icon: 'bolt', sub: 'LIVE', title: `${STEPS[7].label}: ${STEPS[7].note}` },
							{ value: 16, label: '16', icon: 'star', sub: 'HI-FI', title: `${STEPS[16].label}: ${STEPS[16].note}` }
						]}
						value={studio.steps}
						onchange={(v) => (studio.steps = v)}
						onhint={(t) => (box.hint = t)}
					/>
				</div>
				<div class="grille" aria-hidden="true"></div>
				<div class="seedrow">
					<div class="seedgrp">
						<span class="glbl">SEED{#if box.mode === 'duet' && box.selected}<span class="stp">&nbsp;· STEP {box.stepNo(box.selected)}</span>{/if}</span>
						<Odometer
							value={box.seedShown}
							dim={!box.lockOn}
							onset={(v) => {
								box.setSeed(v);
								box.say(box.mode === 'duet' && box.selected ? `Step seed pinned: ${v}.` : `Seed ${v} locked.`, 'ok', false);
							}}
						/>
					</div>
					<div class="seedkeys">
						<button
							type="button"
							class="key latch"
							aria-pressed={box.lockOn}
							aria-label={box.mode === 'duet' && box.selected ? 'Pin this step’s seed' : 'Lock the seed'}
							title={box.mode === 'duet' && box.selected ? 'Pin this step’s seed' : 'Lock the seed: Speak repeats it (⌘L or L)'}
							onclick={() => box.toggleLock()}
						>
							<span class="kled" class:on={box.lockOn} aria-hidden="true"></span>
							<Icon name={box.lockOn ? 'lock' : 'unlock'} size={18} stroke={2.5} />
							<span class="kt">LOCK</span>
						</button>
						<button
							type="button"
							class="key dice"
							class:cancel={diceLabel === 'CANCEL'}
							aria-label={diceLabel === 'CANCEL' ? 'Cancel the download' : diceLabel === 'SWAP' ? 'Swap voices' : 'New take (dice)'}
							title={diceLabel === 'CANCEL' ? 'Cancel the download' : diceLabel === 'SWAP' ? 'Swap the two voices' : 'New take: a fresh seed, right away (Alt+Enter)'}
							disabled={!studio.hasWebGPU && !box.paperOpen}
							onclick={() => box.dice()}
						>
							<Icon name={diceLabel === 'CANCEL' ? 'x' : diceLabel === 'SWAP' ? 'swap' : 'dice'} size={18} stroke={2.5} />
							<span class="kt">{diceLabel}</span>
						</button>
					</div>
				</div>
			</div>

			<div class="a-pads"><Pads {box} compact={box.mode === 'duet'} /></div>

			<div class="deck">
				<div class="a-speak">
					<button
						type="button"
						class="speak"
						class:stop={label === 'STOP'}
						class:alt={label !== 'SPEAK' && label !== 'STOP'}
						class:off={box.booted && !box.powered}
						disabled={speakDisabled}
						aria-keyshortcuts="Meta+Enter Control+Enter"
						title={speakDisabled ? 'Speaking needs WebGPU (desktop Chrome or Edge)' : `${label} (⌘↵ / Ctrl+Enter)`}
						onclick={() => box.speakKey()}
					>
						<span class="sym" aria-hidden="true">
							{#if label === 'STOP'}<Icon name="stop" size={22} />{:else if label === 'RELOAD' || label === 'RETRY'}<Icon name="retake" size={22} stroke={3} />{:else if label === 'LOAD'}<Icon name="down" size={22} stroke={3.5} />{:else}<Icon name="play" size={22} />{/if}
						</span>
						<span class="sl">{label}</span>
					</button>
					<span class="kbd" aria-hidden="true">⌘↵</span>
				</div>
				<div class="a-keys">
					<span class="glbl">PAUSE</span>
					<div class="pkeys">
						{#each PAUSES as p (p.tag)}
							<button type="button" class="key pk" title="Insert {p.tag} (a {p.secs} pause) at the caret" aria-label="Insert a {p.secs} pause" onclick={() => lcd?.insertPause(p.tag)}>
								<span class="dots">{p.dots}</span>
								<span class="pl">{p.label}</span>
							</button>
						{/each}
						<button type="button" class="key pk help" aria-label="Writing tips" aria-pressed={help} onclick={() => (help = !help)}>
							<Icon name="help" size={18} stroke={2.5} />
						</button>
					</div>
				</div>
				<div class="a-carts">
					<button bind:this={cartsKey} type="button" class="key wide" aria-expanded={box.cartsOpen} onclick={() => (box.cartsOpen ? closeCarts() : openCarts())}>
						<Icon name="cart" size={18} stroke={2.25} />
						<span>CARTS</span>
					</button>
				</div>
			</div>

			<p class="a-legend" aria-hidden="true">
				{#if box.mode === 'solo'}
					HIT A PAD TO SPEAK · SHIFT+CLICK SELECTS ONLY · KEYS 1–7 · SPACE SPEAK · ESC STOP · L LOCK · V VOICE · ⌥↵ NEW TAKE
				{:else}
					CLICK A STEP, TYPE ON THE SCREEN · PADS SET ITS TONE · ←→ SELECT · ↑↓ SPEAKER · , . MOVE · ⌫ DELETE · DRAG TO REORDER
				{/if}
			</p>

			<div class="a-tape">
				{#if box.mode === 'solo'}
					<Tape {box} />
				{:else}
					<span class="paperslot" aria-hidden="true"><i></i>SCRIPT</span>
					<Sequencer {box} />
					{#if box.paperOpen}<Paper {box} />{/if}
				{/if}
			</div>

			<div class="a-util" class:solo={box.mode === 'solo'}>
				{#if box.mode === 'duet'}
					<button type="button" class="key wide" class:lit={box.paperOpen} aria-pressed={box.paperOpen} onclick={() => (box.paperOpen ? box.loadPaper() : box.openPaper())}>
						<Icon name="paper" size={18} stroke={2.25} />
						<span>SCRIPT</span>
					</button>
				{/if}
				<div class="bounce" class:open={bounceOpen}>
					<button type="button" class="key wide" aria-expanded={bounceOpen} title="Export {box.mode === 'duet' ? 'the duet' : 'the selected take'} as WAV or MP3" onclick={() => (bounceOpen = !bounceOpen)}>
						<Icon name="bounce" size={18} stroke={2.25} />
						<span>BOUNCE</span>
					</button>
					<div class="bk">
						<button type="button" class="key tiny" onclick={() => box.bounce('wav')}>WAV</button>
						<button type="button" class="key tiny" onclick={() => box.bounce('mp3')}>MP3</button>
					</div>
				</div>
			</div>
		</div>
	</main>

	<footer class="credit">
		<p>
			Caramel‑2 by Cloudy (<a href="https://cloudy.so" target="_blank" rel="noopener">cloudy.so</a>), <a href="https://www.apache.org/licenses/LICENSE-2.0" target="_blank" rel="noopener">Apache 2.0</a>
			<span class="dim"> · runs on your GPU, nothing leaves this page</span>
		</p>
		{#if !studio.hasWebGPU && box.booted}
			<p class="nogpu">Caramel-2 runs on your GPU through WebGPU. This browser doesn't offer it. Try a recent desktop Chrome or Edge. You can still browse CARTS and write scripts.</p>
		{/if}
	</footer>

	{#if box.cartsOpen}
		<button type="button" class="scrim" aria-hidden="true" tabindex="-1" onclick={closeCarts}></button>
		<Carts {box} onclose={closeCarts} />
	{/if}
</div>

<style>
	:global(body:has(.cbx)) {
		margin: 0;
		background: #e9e4da;
	}
	.cbx {
		--backdrop: #e9e4da;
		--body: #f4f1ea;
		--edge: #1a1a1a;
		--inset: #e2ddd2;
		--key: #1e1e1e;
		--key-ink: #f4f1ea;
		--speak: #ff5a1f;
		--speak-press: #e04a12;
		--speak-ink: #b8420f;
		--focus: #e04a12;
		--lcd-bg: #0f1a14;
		--lcd: #b6f36b;
		--lcd-dim: #4f7a3a;
		--led: #ff3b30;
		--led-ok: #3bd16f;
		--amber: #ffb000;
		--ink: #1a1a1a;
		--ink-2: #5e594f;
		--tape: #f2e3b3;
		--receipt: #222;
		--she: #b8420f;
		--he: #1f4fb8;
		--ui: 'Archivo', system-ui, sans-serif;
		--mono: 'Space Mono', ui-monospace, monospace;

		min-height: 100vh;
		box-sizing: border-box;
		padding: 60px 24px 28px;
		background: radial-gradient(ellipse at 50% 40%, var(--backdrop) 30%, #dcd5c8 100%);
		color: var(--ink);
		font-family: var(--ui);
		-webkit-font-smoothing: antialiased;
	}
	.cbx :global(*:focus-visible) {
		outline: 2px solid var(--focus);
		outline-offset: 3px;
	}
	.sr {
		position: absolute;
		width: 1px;
		height: 1px;
		overflow: hidden;
		clip: rect(0 0 0 0);
		white-space: nowrap;
	}

	/* ---------- stage: cartridges + device ---------- */
	.stage {
		display: grid;
		grid-template-columns: 0px minmax(0, 1080px);
		justify-content: center;
		gap: 0;
		transition:
			grid-template-columns 360ms ease,
			gap 360ms ease;
	}
	.stage.first {
		grid-template-columns: 232px minmax(0, 1080px);
		gap: 32px;
	}
	.cartridges {
		overflow: hidden;
		min-width: 0;
		display: grid;
		align-content: start;
		gap: 14px;
		padding-top: 28px;
		opacity: 0;
		transition: opacity 200ms;
	}
	.first .cartridges {
		opacity: 1;
	}
	.ttl {
		margin: 0;
		font: 400 22px/1 'Archivo Black', var(--ui);
		letter-spacing: 0.02em;
	}
	.lead {
		margin: 0 0 4px;
		font: 500 13px/1.45 var(--ui);
		color: var(--ink-2);
		max-width: 230px;
	}
	.fslot {
		display: grid;
		gap: 8px;
	}
	.fcart,
	.incart {
		position: relative;
		display: block;
		padding: 18px 12px 12px;
		border: 2px solid var(--edge);
		border-radius: 10px 10px 4px 4px;
		background: linear-gradient(#333, #222);
		box-shadow: 0 4px 0 var(--edge);
		cursor: pointer;
		text-align: left;
	}
	.fcart {
		width: 220px;
		height: 120px;
		box-sizing: border-box;
		transition: transform 120ms;
	}
	.fcart:hover:not(:disabled) {
		transform: translateY(-3px) rotate(-1deg);
	}
	.fcart:active:not(:disabled) {
		transform: translateY(2px);
		box-shadow: 0 1px 0 var(--edge);
	}
	.fcart:disabled {
		opacity: 0.5;
		cursor: not-allowed;
	}
	.ridges {
		position: absolute;
		left: 14px;
		right: 14px;
		top: 6px;
		height: 7px;
		background: repeating-linear-gradient(90deg, #555 0 3px, transparent 3px 7px);
	}
	.flabel {
		display: grid;
		gap: 4px;
		height: 100%;
		box-sizing: border-box;
		padding: 8px 10px;
		background: var(--c);
		border-radius: 3px;
		color: #1a1a1a;
		position: relative;
	}
	.fname {
		font: 400 14px/1 'Archivo Black', var(--ui);
		letter-spacing: 0.02em;
	}
	.fsize {
		font: 700 13px/1 var(--mono);
	}
	.fsub {
		font: 800 9.5px/1.2 var(--ui);
		letter-spacing: 0.06em;
	}
	.recb {
		position: absolute;
		right: 8px;
		top: 8px;
		padding: 2px 5px;
		background: #1a1a1a;
		color: var(--tape);
		font: 800 9px/1 var(--ui);
		letter-spacing: 0.08em;
		border-radius: 2px;
		transform: rotate(4deg);
	}
	.fempty {
		width: 220px;
		height: 120px;
		box-sizing: border-box;
		display: grid;
		place-items: center;
		border: 2px dashed #a8a295;
		border-radius: 10px;
		font: 700 11px/1 var(--mono);
		color: var(--ink-2);
	}
	.fnote {
		margin: 0;
		font: 400 11px/1.45 var(--mono);
		color: var(--ink-2);
		max-width: 220px;
	}

	/* ---------- the device ---------- */
	.device {
		position: relative;
		display: grid;
		grid-template-columns: minmax(0, 1fr) 236px 124px;
		grid-template-areas:
			'bar bar bar'
			'lcd ctrl ctrl'
			'pads pads speak'
			'legend keys keys'
			'tape tape carts'
			'tape tape util';
		grid-template-rows: auto auto auto auto auto 1fr;
		column-gap: 24px;
		row-gap: 18px;
		padding: 22px 28px 28px;
		background:
			linear-gradient(180deg, rgb(255 255 255 / 0.5), transparent 40px),
			var(--body);
		border: 2px solid var(--edge);
		border-radius: 28px;
		box-shadow:
			0 6px 0 var(--edge),
			0 30px 60px -20px rgb(0 0 0 / 0.35);
		transition: margin-bottom 240ms;
	}
	.device.paper {
		margin-bottom: 290px;
	}
	.topslot {
		position: absolute;
		right: 64px;
		top: -2px;
		width: 210px;
		height: 0;
	}
	.slit {
		position: absolute;
		left: 0;
		right: 0;
		top: -2px;
		height: 8px;
		background: #111;
		border-radius: 0 0 6px 6px;
		z-index: 1;
	}
	.incart {
		position: absolute;
		left: 12px;
		right: 12px;
		bottom: -4px;
		height: 46px;
		padding: 9px 8px 4px;
		border-radius: 8px 8px 0 0;
		border-bottom: 0;
		box-shadow: none;
		z-index: 0;
	}
	.incart::before {
		content: '';
		position: absolute;
		left: 12px;
		right: 12px;
		top: 3px;
		height: 4px;
		background: repeating-linear-gradient(90deg, #555 0 3px, transparent 3px 7px);
	}
	.incart .flabel {
		padding: 6px 8px;
		place-items: center;
	}
	.incart:hover {
		transform: translateY(-2px);
	}
	.slotlbl {
		position: absolute;
		left: 0;
		right: 0;
		top: 10px;
		text-align: center;
		font: 800 9px/1 var(--ui);
		letter-spacing: 0.14em;
		color: var(--ink-2);
	}

	.bar {
		grid-area: bar;
		display: flex;
		align-items: center;
		gap: 24px;
	}
	.brand {
		display: flex;
		align-items: baseline;
		gap: 12px;
	}
	.logo {
		font: 400 20px/1 'Archivo Black', var(--ui);
		letter-spacing: 0.02em;
	}
	.sub {
		font: 800 11px/1 var(--ui);
		letter-spacing: 0.18em;
		color: var(--ink-2);
	}
	.mode {
		margin-left: auto;
		display: flex;
		align-items: center;
	}
	.mode :global(fieldset) {
		display: flex;
		align-items: center;
		gap: 10px;
	}
	.mode :global(legend) {
		float: left;
		margin: 0;
	}
	.pwr {
		display: flex;
		align-items: center;
		gap: 8px;
		font: 800 11px/1 var(--ui);
		letter-spacing: 0.08em;
		margin-right: 230px;
	}
	.fmt {
		font: 700 11px/1 var(--mono);
		padding: 5px 7px;
		background: var(--inset);
		border-radius: 4px;
		border: 1.5px solid var(--edge);
	}
	.led {
		width: 10px;
		height: 10px;
		border-radius: 50%;
		background: #3d3a35;
		border: 1.5px solid rgb(0 0 0 / 0.6);
	}
	.led.green {
		background: var(--led-ok);
		box-shadow: 0 0 8px 2px rgb(59 209 111 / 0.6);
	}
	.led.amber {
		background: var(--amber);
		box-shadow: 0 0 8px 2px rgb(255 176 0 / 0.6);
		animation: pulse 0.9s ease-in-out infinite;
	}
	.led.red {
		background: var(--led);
		box-shadow: 0 0 8px 2px rgb(255 59 48 / 0.6);
	}
	@keyframes pulse {
		50% {
			opacity: 0.4;
		}
	}

	.a-lcd {
		grid-area: lcd;
		min-width: 0;
		padding: 8px;
	}
	.a-ctrl {
		grid-area: ctrl;
		display: grid;
		align-content: space-between;
		gap: 16px;
		padding-top: 4px;
	}
	.switches {
		display: grid;
		grid-template-columns: 1fr 1fr;
		gap: 16px;
	}
	.glbl {
		display: block;
		font: 800 11px/1 var(--ui);
		letter-spacing: 0.08em;
		margin-bottom: 6px;
	}
	.grille {
		flex: 1;
		height: 30px;
		border-radius: 8px;
		background: radial-gradient(circle at 50% 50%, #2b2924 0 2.3px, transparent 2.8px) 0 0 / 10px 10px;
		mask-image: linear-gradient(90deg, transparent, #000 12%, #000 88%, transparent);
		opacity: 0.85;
	}
	.seedrow {
		display: flex;
		align-items: flex-end;
		gap: 14px;
	}
	.seedkeys {
		display: grid;
		gap: 8px;
		flex: 1;
	}

	/* hardware keys */
	.key {
		position: relative;
		display: inline-flex;
		align-items: center;
		justify-content: center;
		gap: 7px;
		height: 40px;
		padding: 0 12px;
		border: 2px solid var(--edge);
		border-radius: 10px;
		background: var(--key);
		color: var(--key-ink);
		font: 800 12px/1 var(--ui);
		letter-spacing: 0.06em;
		box-shadow:
			0 4px 0 var(--edge),
			inset 0 1px 0 rgb(255 255 255 / 0.14);
		cursor: pointer;
		transition:
			transform 60ms,
			box-shadow 60ms;
		touch-action: manipulation;
	}
	.key:active:not(:disabled),
	.key[aria-pressed='true'] {
		transform: translateY(3px);
		box-shadow: 0 1px 0 var(--edge);
	}
	.key:disabled {
		opacity: 0.45;
		cursor: not-allowed;
	}
	.latch .kled {
		position: absolute;
		left: 9px;
		top: 50%;
		margin-top: -4px;
		width: 8px;
		height: 8px;
		border-radius: 50%;
		background: #4a1f1c;
	}
	.latch .kled.on {
		background: var(--led);
		box-shadow: 0 0 8px 2px rgb(255 59 48 / 0.7);
	}
	.latch {
		padding-left: 24px;
	}
	.dice.cancel {
		background: var(--lcd-bg);
		color: var(--lcd);
	}
	.key.wide {
		width: 100%;
	}
	.key.lit {
		background: var(--speak);
		color: #1a1a1a;
	}

	.a-pads {
		grid-area: pads;
		min-width: 0;
		align-self: center;
	}
	.deck {
		display: contents;
	}
	.a-speak {
		grid-area: speak;
		display: grid;
		justify-items: center;
		align-content: center;
		gap: 6px;
	}
	.speak {
		position: relative;
		width: 104px;
		height: 104px;
		display: grid;
		place-items: center;
		align-content: center;
		gap: 2px;
		padding: 0;
		border: 2px solid var(--edge);
		border-radius: 50%;
		background: radial-gradient(circle at 40% 32%, #ff8450, var(--speak) 55%, #e8501a);
		color: #1a1a1a;
		box-shadow:
			0 5px 0 var(--edge),
			inset 0 -6px 10px rgb(0 0 0 / 0.15),
			inset 0 5px 8px rgb(255 255 255 / 0.3);
		cursor: pointer;
		transition:
			transform 60ms,
			box-shadow 60ms;
		touch-action: manipulation;
	}
	.speak:active:not(:disabled) {
		transform: translateY(4px);
		box-shadow:
			0 1px 0 var(--edge),
			inset 0 -3px 8px rgb(0 0 0 / 0.2);
		background: var(--speak-press);
	}
	.speak.stop {
		background: radial-gradient(circle at 40% 32%, #ff8450, var(--speak-press) 60%);
	}
	.speak.alt .sl {
		font-size: 13px;
	}
	.speak.off {
		filter: saturate(0.3) brightness(0.97);
	}
	.speak:disabled {
		filter: grayscale(1);
		opacity: 0.6;
		cursor: not-allowed;
	}
	.sl {
		font: 900 14px/1 var(--ui);
		letter-spacing: 0.08em;
	}
	.kbd {
		margin-top: 4px;
		font: 700 10px/1 var(--mono);
		color: var(--ink-2);
	}
	.a-keys {
		grid-area: keys;
		display: flex;
		align-items: center;
		justify-content: flex-end;
		gap: 10px;
	}
	.a-keys .glbl {
		margin: 0;
	}
	.pkeys {
		display: flex;
		gap: 8px;
	}
	.pk {
		width: 52px;
		height: 38px;
		padding: 0;
		display: grid;
		place-items: center;
		align-content: center;
		gap: 1px;
	}
	.pk .dots {
		font: 700 18px/0.7 var(--mono);
		color: var(--amber);
		letter-spacing: -0.05em;
	}
	.pk .pl {
		font: 700 9px/1 var(--mono);
	}
	.pk.help {
		width: 40px;
		background: var(--inset);
		color: var(--ink);
	}
	.a-carts {
		grid-area: carts;
		display: grid;
		align-content: start;
	}
	.a-legend {
		grid-area: legend;
		margin: 0;
		align-self: center;
		font: 800 9.5px/1.5 var(--ui);
		letter-spacing: 0.1em;
		color: var(--ink-2);
	}
	.a-tape {
		grid-area: tape;
		position: relative;
		min-width: 0;
	}
	.paperslot {
		display: flex;
		align-items: center;
		justify-content: center;
		gap: 10px;
		margin: -4px auto 10px;
		width: min(600px, 100%);
		font: 800 9px/1 var(--ui);
		letter-spacing: 0.14em;
		color: var(--ink-2);
	}
	.paperslot i {
		flex: 1;
		height: 5px;
		background: #2a2a2a;
		border-radius: 4px;
		box-shadow:
			inset 0 2px 2px rgb(0 0 0 / 0.7),
			0 1px 0 rgb(255 255 255 / 0.8);
		order: 2;
	}
	.a-util {
		grid-area: util;
		display: grid;
		align-content: start;
		gap: 12px;
	}
	.bounce {
		display: grid;
		gap: 8px;
	}
	.bk {
		display: none;
		grid-template-columns: 1fr 1fr;
		gap: 6px;
	}
	.bounce:hover .bk,
	.bounce:focus-within .bk,
	.bounce.open .bk {
		display: grid;
	}
	.key.tiny {
		height: 30px;
		padding: 0 6px;
		font-size: 11px;
		background: var(--inset);
		color: var(--ink);
		box-shadow: 0 3px 0 var(--edge);
	}

	/* duet mode */
	.device.duet {
		grid-template-areas:
			'bar bar bar'
			'lcd ctrl ctrl'
			'pads pads speak'
			'legend keys keys'
			'tape tape carts'
			'tape tape util';
	}

	/* ---------- credit + scrim ---------- */
	.credit {
		margin: 22px auto 0;
		text-align: center;
		font: 400 12px/1.6 var(--mono);
		color: #5e594f;
		text-shadow: 0 1px 0 rgb(255 255 255 / 0.6);
	}
	.credit p {
		margin: 0;
	}
	.credit a {
		color: inherit;
		text-decoration: underline;
		text-underline-offset: 2px;
	}
	.credit .nogpu {
		max-width: 640px;
		margin: 8px auto 0;
		color: #8f1f17;
	}
	.scrim {
		position: fixed;
		inset: 0;
		z-index: 40;
		border: 0;
		background: rgb(30 26 20 / 0.28);
		cursor: default;
	}

	@media (prefers-reduced-motion: reduce) {
		.stage,
		.device,
		.key,
		.speak,
		.fcart {
			transition: none;
		}
		.led.amber {
			animation: none;
		}
	}

	/* ---------- vertical handheld (phones) ---------- */
	@media (max-width: 760px) {
		.cbx {
			padding: 34px 10px 16px;
		}
		.stage,
		.stage.first {
			grid-template-columns: minmax(0, 1fr);
			gap: 0;
		}
		.cartridges {
			display: none;
		}
		.first .cartridges {
			display: grid;
			grid-template-columns: 1fr 1fr;
			gap: 8px 10px;
			padding: 0 0 26px;
			margin-top: -18px;
		}
		.first .ttl,
		.first .lead {
			grid-column: 1 / -1;
			max-width: none;
		}
		.ttl {
			font-size: 18px;
		}
		.lead {
			font-size: 12.5px;
		}
		.fcart,
		.fempty {
			width: 100%;
			height: 92px;
			padding: 14px 8px 8px;
		}
		.fcart .flabel {
			padding: 6px 7px;
			gap: 3px;
		}
		.fname {
			font-size: 11.5px;
		}
		.fsize {
			font-size: 11px;
		}
		.fsub {
			font-size: 8px;
		}
		.recb {
			top: 6px;
			right: 6px;
		}
		.fnote {
			font-size: 9.5px;
			line-height: 1.4;
		}
		.device,
		.device.duet {
			grid-template-columns: minmax(0, 1fr);
			grid-template-areas:
				'bar'
				'lcd'
				'ctrl'
				'tape'
				'util'
				'pads'
				'deck';
			grid-template-rows: none;
			row-gap: 8px;
			padding: 10px 12px 0;
			border-radius: 26px;
		}
		.device.duet {
			grid-template-areas:
				'bar'
				'lcd'
				'ctrl'
				'pads'
				'tape'
				'util'
				'deck';
		}
		.device.paper {
			margin-bottom: 0;
		}
		.device.paper .a-tape :global(.seq),
		.device.paper .paperslot {
			display: none;
		}
		.stp {
			display: none;
		}
		.paperslot {
			margin-top: 6px;
		}
		.topslot {
			right: 26px;
			width: 150px;
		}
		.incart {
			height: 34px;
			padding: 7px 6px 3px;
		}
		.incart .fname {
			font-size: 10.5px;
		}
		.slotlbl,
		.fmt,
		.pwr > span:nth-child(2) {
			display: none;
		}
		.bar {
			gap: 10px;
		}
		.sub {
			display: none;
		}
		.logo {
			font-size: 16px;
		}
		.mode :global(legend) {
			display: none;
		}
		.mode :global(.track) {
			min-width: 0;
		}
		.pwr {
			margin-right: 0;
		}
		.a-lcd {
			padding: 6px;
		}
		.a-ctrl {
			gap: 8px;
			padding: 0;
		}
		.switches {
			gap: 10px;
		}
		.a-ctrl :global(legend),
		.a-ctrl :global(.sub) {
			display: none;
		}
		.a-ctrl :global(.track) {
			min-width: 0;
		}
		.a-ctrl :global(label) {
			min-height: 34px;
		}
		.seedrow {
			align-items: center;
			gap: 8px;
		}
		.seedgrp {
			display: flex;
			align-items: center;
			gap: 8px;
			flex: 1;
		}
		.seedgrp .glbl {
			margin: 0;
			font-size: 10px;
		}
		.seedkeys {
			display: flex;
			flex: none;
			gap: 8px;
		}
		.seedkeys .key {
			width: 48px;
			height: 40px;
			padding: 0;
		}
		.seedkeys .kt {
			display: none;
		}
		.latch .kled {
			left: 5px;
			top: 6px;
			margin: 0;
		}
		.a-legend,
		.grille {
			display: none;
		}
		.a-util {
			display: flex;
			justify-content: flex-end;
			gap: 8px;
		}
		.a-util.solo {
			display: none;
		}
		.a-util .key.wide {
			width: auto;
			height: 36px;
		}
		.bounce {
			display: flex;
			align-items: center;
			gap: 6px;
		}
		.bounce .bk {
			display: flex;
		}
		.bounce > .key {
			pointer-events: none;
			background: transparent;
			color: var(--ink);
			border: 0;
			box-shadow: none;
			padding: 0 2px;
		}
		.key.tiny {
			height: 36px;
			padding: 0 10px;
		}
		.deck {
			grid-area: deck;
			display: flex;
			align-items: center;
			justify-content: space-between;
			gap: 8px;
			position: sticky;
			bottom: 0;
			margin: 2px -12px 0;
			padding: 6px 12px calc(8px + env(safe-area-inset-bottom));
			background: var(--body);
			border-top: 2px solid var(--edge);
			border-radius: 0 0 24px 24px;
			z-index: 30;
		}
		.deck > * {
			grid-area: auto;
		}
		.a-keys {
			order: 1;
			flex: 1;
			justify-content: flex-start;
		}
		.a-keys .glbl {
			display: none;
		}
		.pkeys {
			gap: 5px;
		}
		.pk,
		.pk.help {
			width: 33px;
			height: 40px;
		}
		.a-speak {
			order: 2;
			gap: 0;
		}
		.speak {
			width: 68px;
			height: 68px;
		}
		.sl {
			font-size: 11.5px;
		}
		.speak.alt .sl {
			font-size: 11px;
		}
		.kbd {
			display: none;
		}
		.a-carts {
			order: 3;
			flex: 1;
			display: flex;
			justify-content: flex-end;
		}
		.a-carts .key.wide {
			width: auto;
			height: 42px;
			padding: 0 10px;
		}
		.credit {
			margin-top: 16px;
			font-size: 11px;
		}
	}
</style>
