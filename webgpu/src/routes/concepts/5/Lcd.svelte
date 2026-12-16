<!--
  The LCD: text entry (SOLO line or the selected DUET step), a 64-bar scope fed by the real audio
  output (one bar per 32 ms), a 10-LED level meter, the stats line, and a message line. It also
  draws every lifecycle state (off, download, loading, GPU lost, no WebGPU) and, with the script
  roll out, the live parse feedback.
-->
<script lang="ts">
	import { onMount } from 'svelte';
	import { FORMATS, STEPS } from '../../../lib/app/studio.svelte';
	import type { Box } from './box.svelte';
	import LcdEditor from './LcdEditor.svelte';
	import { clock, estimateSeconds, hasBadPause, looksLikeScript, mb, pad2, sizeLabel, speedX, tc, toneDescription, toneName, VOICE_NAME } from './ui';

	let { box, help = $bindable(false) }: { box: Box; help?: boolean } = $props();
	const s = $derived(box.studio);

	let editor = $state<LcdEditor>();
	let canvas = $state<HTMLCanvasElement>();
	let meter = $state<HTMLDivElement>();
	let flicker = $state(false);

	export function insertPause(tag: string) {
		editor?.insertPause(tag);
	}
	export function focus() {
		editor?.focus();
	}

	const off = $derived(box.booted && s.hasWebGPU && !box.powered);
	const step = $derived(box.mode === 'duet' ? box.selected : undefined);
	const downloading = $derived(s.status === 'loading' && s.progress?.phase === 'download');
	const loading = $derived(s.status === 'loading' && !downloading);
	const pct = $derived(s.progress ? s.progress.loaded / Math.max(1, s.progress.total) : 0);

	const lastTake = $derived.by(() => {
		const t = s.takes.find((x) => x.id === box.selectedTakeId) ?? s.takes[0];
		return t?.kind === 'line' ? t : null;
	});
	const playingTake = $derived(s.playing ? s.takes.find((t) => t.id === s.playing!.takeId) : undefined);

	const editValue = $derived(step ? step.line.text : box.text);
	const bad = $derived(hasBadPause(editValue));

	/* ---------- message line priority: flash > hover hint > state ---------- */
	const stateMsg = $derived.by(() => {
		if (box.offer) return { text: 'LOOKS LIKE A SCRIPT · DUET? [SPEAK = YES]', level: 'warn' };
		if (downloading) return { text: 'DICE = CANCEL · KEEP TYPING WHILE IT DOWNLOADS', level: 'info' };
		if (loading) return { text: box.freshDownload ? 'PUTTING THE VOICE ON YOUR GPU…' : 'LOADING FROM THIS BROWSER…', level: 'info' };
		if (s.status === 'error')
			return box.lostDevice
				? { text: 'THE GPU RESET. YOUR TEXT AND TAKES ARE SAFE. SPEAK = RELOAD', level: 'err' }
				: { text: `SPEAK = RETRY · ${s.error.toUpperCase()}`, level: 'err' };
		if (bad) return { text: 'PAUSES ARE 200, 500 OR 900 MS', level: 'warn' };
		if (s.busy) return { text: 'ESC = STOP', level: 'info' };
		if (box.mode === 'duet') {
			if (!box.steps.length) return { text: 'SCRIPT = PASTE · CARTS = PICK A DUET · + = ADD A STEP', level: 'info' };
			if (step) return { text: 'TYPE · PADS = TONE · DICE = NEW TAKE · ↑↓ = SPEAKER', level: 'info' };
			return {
				text: `SPEAK = ${box.duetAction === 'play' ? 'PLAY' : box.duetAction === 'update' ? 'RENDER WHAT CHANGED' : 'RENDER'} · CLICK A STEP TO EDIT IT`,
				level: 'info'
			};
		}
		if (lastTake && speedX(lastTake.stats.msPerPatch) < 1)
			return { text: `SLOWER THAN REAL TIME ON THIS GPU.${lastTake.steps === 16 ? ' 7 STEPS PLAYS LIVE.' : ''}`, level: 'warn' };
		return { text: 'READY ▸ TYPE, THEN HIT A PAD', level: 'ok' };
	});
	const msg = $derived(box.offer ? stateMsg : (box.flash ?? (box.hint ? { text: box.hint.toUpperCase(), level: 'info' } : stateMsg)));

	/* ---------- scope + meter: real output level every 32 ms ---------- */
	onMount(() => {
		const levels = new Float32Array(64);
		let head = 0;
		let last = 0;
		let raf = 0;
		const frame = (now: number) => {
			raf = requestAnimationFrame(frame);
			const active = s.busy || !!s.playing;
			if (s.playing) box.pos = s.playbackPosition();
			if (now - last < 32) return;
			last = now;
			const lv = active ? s.player.level() : 0;
			levels[head] = lv;
			head = (head + 1) % 64;
			draw(levels, head, active);
			if (meter) {
				const lit = Math.round(Math.min(1, lv * 1.4) * 10);
				for (let i = 0; i < meter.children.length; i++) meter.children[i].classList.toggle('on', 9 - i < lit);
			}
		};
		raf = requestAnimationFrame(frame);
		return () => cancelAnimationFrame(raf);
	});

	function draw(levels: Float32Array, head: number, active: boolean) {
		const c = canvas;
		if (!c) return;
		const dpr = window.devicePixelRatio || 1;
		const w = c.clientWidth;
		const h = c.clientHeight;
		if (c.width !== Math.round(w * dpr)) {
			c.width = Math.round(w * dpr);
			c.height = Math.round(h * dpr);
		}
		const g = c.getContext('2d')!;
		g.setTransform(dpr, 0, 0, dpr, 0, 0);
		g.clearRect(0, 0, w, h);
		const n = 64;
		const bw = w / n;
		for (let i = 0; i < n; i++) {
			const v = levels[(head + i) % n];
			const bh = Math.max(2, Math.min(1, v * 1.6) * (h - 2));
			g.fillStyle = active && v > 0.01 ? '#B6F36B' : '#2C4A22';
			g.fillRect(i * bw + 1, (h - bh) / 2, Math.max(1, bw - 2), bh);
		}
	}

	/* flicker once when the device powers on */
	let wasOn = false;
	$effect(() => {
		const on = box.powered;
		if (on && !wasOn) {
			flicker = true;
			setTimeout(() => (flicker = false), 160);
		}
		wasOn = on;
	});

	const segs = Array.from({ length: 20 }, (_, i) => i);

	function onPaste(e: ClipboardEvent, before: string) {
		if (box.mode !== 'solo') return;
		const txt = e.clipboardData?.getData('text') ?? '';
		if (looksLikeScript(txt)) box.offerScript(txt, before);
	}

	const p = $derived(box.parsed);
</script>

<div class="lcd" class:off class:flicker class:err={s.status === 'error' || !s.hasWebGPU} role="group" aria-label="Screen">
	{#if !box.booted}
		<div class="center dim">…</div>
	{:else if !s.hasWebGPU}
		<div class="top"><span>NO GPU</span><span class="dim">{box.mode === 'solo' ? 'SOLO' : 'DUET'} · WRITING STILL WORKS</span></div>
		{#if box.mode === 'solo' && !box.paperOpen}
			<LcdEditor bind:this={editor} bind:value={box.text} rows={2} label="Line to speak" placeholder="TYPE A LINE…" onpaste={onPaste} />
		{:else if step}
			<LcdEditor bind:this={editor} bind:value={step.line.text} rows={2} label="Text of step {box.stepNo(step)}" />
		{/if}
		<div class="big blink">NO GPU</div>
		<div class="msg err">WEBGPU NOT AVAILABLE · TRY DESKTOP CHROME OR EDGE</div>
	{:else if off}
		<div class="center">
			<p class="big2">INSERT A CARTRIDGE</p>
			<p>TO DOWNLOAD THE VOICE (ONCE).</p>
			<p class="dim">NOTHING LEAVES THIS DEVICE.</p>
		</div>
	{:else if box.paperOpen}
		<div class="top"><span>SCRIPT ▸ LIVE PARSE</span><span class="dim">{p.lines.length ? 'SPEAK = LOAD' : 'PASTE OR TYPE ON THE ROLL'}</span></div>
		<div class="parse">
			<div class="row">
				{#each p.speakers as sp (sp.name)}
					<button type="button" class="chip" title="Switch {sp.name}'s voice" onclick={() => box.flipSpeaker(sp.name)}>
						{sp.name.toUpperCase()}→{VOICE_NAME[sp.voice]}
					</button>
				{:else}
					<span class="dim">NO SPEAKERS YET · WRITE "ANNA: HELLO"</span>
				{/each}
				{#if p.speakers.length}
					<button type="button" class="chip inv" onclick={() => box.swapVoices()}>⇄ SWAP</button>
				{/if}
			</div>
			<div class="row">
				LINES {pad2(p.lines.length)} &nbsp; SPK {p.speakers.length} &nbsp; ≈{Math.round(p.lines.reduce((a, l) => a + estimateSeconds(l.text), 0))}S
			</div>
			{#if box.unknownTones.length}
				<div class="row warn">
					<span class="blink">?TONE{box.unknownTones.length > 1 ? ` 1/${box.unknownTones.length}` : ''}: {box.unknownTones[0].toUpperCase()}</span>
					<button type="button" class="chip" onclick={() => box.resolveTone(box.customTone)}>KEEP AS CUSTOM (EXP)</button>
					<span class="dim">OR HIT A PAD ↓</span>
				</div>
			{/if}
			{#if p.speakers.length > 2}
				<div class="row warn">
					SPK {p.speakers.length}! {p.speakers
						.slice(2)
						.map((x) => `${x.name.toUpperCase()}→${VOICE_NAME[x.voice]}`)
						.join(' ')} (CYCLED)
				</div>
			{/if}
		</div>
		<div class="status"><span>SPEAK=LOAD · DICE=SWAP · SCRIPT=CLOSE</span></div>
	{:else}
		<!-- top line -->
		<div class="top">
			{#if box.mode === 'solo'}
				<span>SOLO ▸ {VOICE_NAME[s.voice]} · {toneName(s.tone)} · {s.steps === 7 ? 'LIVE 7' : 'HI-FI 16'}</span>
			{:else if step}
				<span>STEP {pad2(box.stepNo(step))} ▸ {VOICE_NAME[step.line.speaker]}{step.line.name ? ` (${step.line.name.toUpperCase()})` : ''} · {toneName(step.line.tone)}</span>
			{:else}
				<span>DUET ▸ {(box.title || 'UNTITLED').toUpperCase()}</span>
			{/if}
			<span class="dim">
				{#if s.loadedFormat}{FORMATS[s.loadedFormat].short.toUpperCase()} ·{/if}
				{#if box.mode === 'solo'}≈{Math.max(0, Math.round(estimateSeconds(box.text)))}S{:else}{box.steps.length} STEPS{/if}
			</span>
		</div>

		<!-- text -->
		{#if box.mode === 'solo'}
			<LcdEditor bind:this={editor} bind:value={box.text} rows={3} label="Line to speak" placeholder="TYPE A LINE, THEN HIT A PAD…" onpaste={onPaste} />
		{:else if step}
			<LcdEditor bind:this={editor} bind:value={step.line.text} rows={3} label="Text of step {box.stepNo(step)}" placeholder="TYPE THIS STEP'S LINE…" />
		{:else}
			<div class="summary">
				{#if box.steps.length}
					{#each box.steps.slice(0, 3) as st (st.uid)}
						<p><span class="dim">{VOICE_NAME[st.line.speaker]}:</span> {st.line.text.replace(/<p:\d+>/g, '·').toUpperCase() || '…'}</p>
					{/each}
					{#if box.steps.length > 3}<p class="dim">+ {box.steps.length - 3} MORE · SELECT A STEP TO EDIT</p>{/if}
				{:else}
					<p>EMPTY SEQUENCE.</p>
					<p class="dim">PASTE A SCRIPT, PICK A DUET, OR ADD A STEP.</p>
				{/if}
			</div>
		{/if}

		<!-- scope row -->
		<div class="scope-row">
			{#if downloading}
				<div class="segs" aria-hidden="true">
					{#each segs as i (i)}<span class:on={i < Math.round(pct * 20)}></span>{/each}
				</div>
			{:else if loading}
				<div class="loader" aria-hidden="true"><span></span><span></span><span></span><span></span><span></span></div>
				<span class="ldtext">{box.freshDownload ? 'LOADING ONTO GPU…' : 'LOADING FROM CACHE…'}</span>
			{:else if s.status === 'error'}
				<div class="big blink">{box.lostDevice ? 'GPU LOST' : 'DOWNLOAD FAILED'}</div>
			{:else}
				<canvas bind:this={canvas} class="scope" aria-hidden="true"></canvas>
			{/if}
		</div>

		<!-- status line -->
		<div class="status">
			{#if downloading && s.progress}
				<span>DOWNLOADING {mb(s.progress.loaded)}/{mb(s.progress.total)} MB</span>
				<span>{box.rate ? `${Math.round(box.rate.bps / 1e6)} MB/S` : '-- MB/S'} &nbsp;{box.rate ? clock(box.rate.eta) : '--:--'}</span>
				<span class="r">{Math.floor(pct * 100)}%</span>
			{:else if loading && s.progress}
				<span>{s.progress.phase === 'gpu' ? 'GPU' : 'READ'} {Math.floor(pct * 100)}%</span>
				<span class="r">{FORMATS[s.format].label.toUpperCase()}</span>
			{:else if s.status === 'error'}
				{#if box.lostDevice}
					<span>RELOAD TAKES SECONDS (FROM CACHE)</span>
				{:else}
					<span>{sizeLabel(s.cached[s.format])} KEPT IN THIS BROWSER</span>
				{/if}
			{:else if s.busy && s.live}
				<span class="rx">
					RX
					<span class="ticks" aria-hidden="true">{#each s.live.levels.slice(-14) as l, i (i)}<i style="height: {Math.max(3, Math.min(1, l * 1.5) * 14)}px"></i>{/each}</span>
					{s.live.seconds.toFixed(2)}S
				</span>
				{#if s.live.kind === 'conversation'}<span>LINE {s.live.lineIndex + 1}/{s.live.lineCount}</span>{/if}
				{#if s.live.firstAudioMs !== null}<span class="opt">1ST {(s.live.firstAudioMs / 1000).toFixed(2)}S</span>{/if}
				<span class="r opt2">SEED {s.live.seed}</span>
			{:else if s.playing && playingTake}
				<span>PLAY {tc(box.pos)} / {tc(s.playing.duration)}</span>
				<span class="r">{playingTake.kind === 'line' ? `TAKE ${pad2(playingTake.id)} · SEED ${playingTake.seed}` : `DUET ${playingTake.lines.length} LINES`}</span>
			{:else if box.mode === 'duet'}
				{@const done = box.active.filter((x) => box.stepState(x) === 'done').length}
				<span>{done}/{box.active.length} RENDERED</span>
				{#if done}<span>{box.complete ? '' : '≈'}{box.duetSeconds.toFixed(1)}S</span>{/if}
				{#if step}
					{@const d = box.stepDuration(step)}
					<span class="r">SEED {box.seedShown}{step.pin !== null ? ' PINNED' : ''}{d !== null ? ` · ${d.toFixed(1)}S` : ''}</span>
				{:else}
					<span class="r">{s.seedLocked ? `SEED ${s.seed}+N LOCKED` : 'SEEDS RANDOM'}</span>
				{/if}
			{:else if lastTake}
				{@const x = speedX(lastTake.stats.msPerPatch)}
				<span>1ST {(lastTake.stats.firstAudioMs / 1000).toFixed(2)}S</span>
				<span class:amber={x < 1} title="Speed vs real time">RT×{x.toFixed(1)}</span>
				<span>SEED {lastTake.seed}</span>
				<span>TAKE {pad2(lastTake.id)}</span>
				<span class="r">{s.seedLocked ? `NEXT ${s.seed} LOCKED` : 'NEXT RANDOM'}</span>
			{:else}
				<span>{STEPS[s.steps].label.toUpperCase()} · {s.steps} STEPS</span>
				<span class="r">{s.seedLocked ? `SEED ${s.seed} LOCKED` : 'SEED RANDOM EACH TAKE'}</span>
			{/if}
		</div>
	{/if}

	{#if box.booted && s.hasWebGPU && !off}
		<div class="msg {msg.level}">{msg.text}</div>
	{/if}

	<div class="meter" bind:this={meter} aria-hidden="true">
		{#each Array.from({ length: 10 }, (_, i) => i) as i (i)}<span class:red={i < 2} class:amb={i >= 2 && i < 4}></span>{/each}
	</div>

	{#if help}
		<div class="help" role="dialog" aria-label="Writing tips">
			<p class="h">HOW TO WRITE FOR CARAMEL-2</p>
			<p>· PAUSES <span class="amber">· .2 &nbsp;·· .5 &nbsp;··· .9</span> = &lt;P:200&gt; &lt;P:500&gt; &lt;P:900&gt;</p>
			<p>&nbsp; TYPE "&lt;P" FOR A MENU. THEY ARE HINTS, NOT TIMERS.</p>
			<p>· HESITATE LIKE PEOPLE DO: "UM," "I... I THINK SO"</p>
			<p>· LAUGHS AND BREATHS COME ON THEIR OWN.</p>
			<p>· ONE TO THREE SENTENCES · NUMBERS AS WORDS.</p>
			<button type="button" class="chip" onclick={() => (help = false)}>GOT IT</button>
		</div>
	{/if}
	<span class="glass" aria-hidden="true"></span>
</div>

<style>
	.lcd {
		position: relative;
		display: grid;
		align-content: start;
		gap: 4px;
		height: 232px;
		box-sizing: border-box;
		padding: 10px 40px 10px 16px;
		background: var(--lcd-bg);
		border: 2px solid var(--edge);
		border-radius: 8px;
		box-shadow:
			inset 0 2px 6px rgb(0 0 0 / 0.6),
			0 0 0 6px #2a2a2a,
			0 0 0 8px var(--edge);
		color: var(--lcd);
		font: 18px/20px 'VT323', ui-monospace, monospace;
		letter-spacing: 0.02em;
		text-transform: uppercase;
		overflow: hidden;
		--lcd-dim2: #8dbf5a;
	}
	.lcd:has(:global(textarea:focus-visible)) {
		outline: 2px solid var(--focus);
		outline-offset: 10px;
	}
	.glass {
		position: absolute;
		inset: 0;
		pointer-events: none;
		background:
			linear-gradient(170deg, rgb(255 255 255 / 0.06), transparent 40%),
			repeating-linear-gradient(0deg, rgb(0 0 0 / 0.12) 0 1px, transparent 1px 3px);
		border-radius: 6px;
	}
	.lcd.off {
		background: #0a100c;
		color: var(--lcd-dim2);
		align-content: center;
	}
	.flicker {
		animation: flicker 150ms steps(3) 1;
	}
	@keyframes flicker {
		0% {
			filter: brightness(2.2);
		}
		33% {
			filter: brightness(0.3);
		}
		66% {
			filter: brightness(1.6);
		}
	}
	.top {
		display: flex;
		justify-content: space-between;
		gap: 12px;
		white-space: nowrap;
		overflow: hidden;
		min-height: 20px;
	}
	.top span:first-child {
		overflow: hidden;
		text-overflow: ellipsis;
	}
	.dim {
		color: var(--lcd-dim2);
	}
	.amber,
	.warn {
		color: var(--amber);
	}
	.center {
		grid-row: 1 / -1;
		align-self: center;
		text-align: center;
		font-size: 22px;
		line-height: 26px;
	}
	.center p {
		margin: 0;
	}
	.big2 {
		font-size: 34px;
		line-height: 40px;
		color: var(--lcd);
		text-shadow: 0 0 8px rgb(182 243 107 / 0.4);
	}
	.summary {
		font-size: 22px;
		line-height: 26px;
		height: 86px;
		overflow: hidden;
	}
	.summary p {
		margin: 0;
		white-space: nowrap;
		overflow: hidden;
		text-overflow: ellipsis;
	}
	.scope-row {
		position: relative;
		display: flex;
		align-items: center;
		gap: 12px;
		height: 40px;
	}
	.scope {
		width: 100%;
		height: 40px;
		display: block;
	}
	.segs {
		display: grid;
		grid-template-columns: repeat(20, 1fr);
		gap: 3px;
		width: 100%;
		height: 22px;
	}
	.segs span {
		background: #1d3018;
		border-radius: 2px;
	}
	.segs span.on {
		background: var(--lcd);
		box-shadow: 0 0 6px rgb(182 243 107 / 0.6);
	}
	.loader {
		display: flex;
		gap: 6px;
	}
	.loader span {
		width: 8px;
		height: 8px;
		background: var(--lcd);
		animation: dot 900ms infinite;
	}
	.loader span:nth-child(2) {
		animation-delay: 120ms;
	}
	.loader span:nth-child(3) {
		animation-delay: 240ms;
	}
	.loader span:nth-child(4) {
		animation-delay: 360ms;
	}
	.loader span:nth-child(5) {
		animation-delay: 480ms;
	}
	@keyframes dot {
		0%,
		100% {
			opacity: 0.15;
		}
		40% {
			opacity: 1;
		}
	}
	.ldtext {
		font-size: 22px;
	}
	.big {
		font-size: 44px;
		line-height: 44px;
		letter-spacing: 0.08em;
		color: var(--lcd);
		text-shadow: 0 0 10px rgb(182 243 107 / 0.5);
	}
	.status {
		display: flex;
		gap: 16px;
		align-items: center;
		white-space: nowrap;
		overflow: hidden;
		min-height: 20px;
		flex: none;
	}
	.status .r {
		margin-left: auto;
	}
	.rx {
		display: inline-flex;
		align-items: center;
		gap: 6px;
	}
	.ticks {
		display: inline-flex;
		align-items: center;
		gap: 2px;
		height: 14px;
	}
	.ticks i {
		display: block;
		width: 5px;
		background: var(--lcd);
	}
	.msg {
		white-space: nowrap;
		overflow: hidden;
		text-overflow: ellipsis;
		border-top: 1px dashed #2c4a22;
		padding-top: 4px;
		min-height: 25px;
		box-sizing: border-box;
	}
	.msg.ok {
		color: var(--lcd);
	}
	.msg.warn {
		color: var(--amber);
	}
	.msg.err {
		color: #ff8a7a;
	}
	.lcd > .msg.err {
		align-self: end;
	}
	.parse {
		display: grid;
		gap: 6px;
		font-size: 22px;
		line-height: 26px;
		align-content: start;
	}
	.row {
		display: flex;
		flex-wrap: wrap;
		gap: 8px;
		align-items: center;
	}
	.chip {
		font: inherit;
		font-size: 20px;
		line-height: 22px;
		color: var(--lcd);
		background: transparent;
		border: 1.5px solid var(--lcd);
		border-radius: 4px;
		padding: 0 6px;
		cursor: pointer;
		text-transform: uppercase;
	}
	.chip:hover {
		background: rgb(182 243 107 / 0.15);
	}
	.chip.inv {
		background: var(--lcd);
		color: var(--lcd-bg);
	}
	.warn .chip {
		color: var(--amber);
		border-color: var(--amber);
	}
	.blink {
		animation: blink 1s steps(1) infinite;
	}
	@keyframes blink {
		50% {
			opacity: 0.25;
		}
	}
	.meter {
		position: absolute;
		right: 12px;
		top: 12px;
		bottom: 12px;
		width: 14px;
		display: grid;
		grid-template-rows: repeat(10, 1fr);
		gap: 3px;
	}
	.meter span {
		background: #173016;
		border-radius: 2px;
	}
	.meter span.amb {
		background: #3a2f08;
	}
	.meter span.red {
		background: #3a1210;
	}
	.meter :global(span.on) {
		background: var(--led-ok);
		box-shadow: 0 0 6px rgb(59 209 111 / 0.7);
	}
	.meter :global(span.amb.on) {
		background: var(--amber);
		box-shadow: 0 0 6px rgb(255 176 0 / 0.7);
	}
	.meter :global(span.red.on) {
		background: var(--led);
		box-shadow: 0 0 6px rgb(255 59 48 / 0.7);
	}
	.help {
		position: absolute;
		inset: 0 30px 0 0;
		padding: 12px 16px;
		background: var(--lcd-bg);
		z-index: 4;
		font-size: 20px;
		line-height: 23px;
	}
	.help p {
		margin: 0;
	}
	.help .h {
		color: var(--lcd);
		margin-bottom: 4px;
		text-decoration: underline;
		text-underline-offset: 4px;
	}
	.help .chip {
		position: absolute;
		right: 12px;
		bottom: 12px;
	}
	@media (prefers-reduced-motion: reduce) {
		.flicker,
		.blink,
		.loader span {
			animation: none;
		}
	}
	@media (max-width: 760px) {
		.top,
		.status {
			min-height: 18px;
		}
		.msg {
			min-height: 23px;
		}
		.lcd {
			height: 192px;
			padding: 7px 30px 6px 12px;
			font-size: 16px;
			line-height: 18px;
			gap: 3px;
		}
		.meter {
			right: 9px;
			width: 10px;
			top: 10px;
			bottom: 10px;
		}
		.scope-row {
			height: 26px;
		}
		.scope {
			height: 26px;
		}
		.big {
			font-size: 34px;
			line-height: 34px;
		}
		.big2 {
			font-size: 28px;
			line-height: 32px;
		}
		.center {
			font-size: 18px;
			line-height: 21px;
		}
		.summary {
			font-size: 19px;
			line-height: 22px;
			height: 70px;
		}
		.parse {
			font-size: 18px;
			line-height: 21px;
			gap: 4px;
		}
		.chip {
			font-size: 17px;
			line-height: 19px;
		}
		.status {
			gap: 10px;
		}
		.status .opt2 {
			display: none;
		}
		.ticks i:nth-child(-n + 4) {
			display: none;
		}
		.help {
			font-size: 16px;
			line-height: 19px;
			padding: 8px 12px;
		}
	}
</style>
