<!--
  The arrangement: a ruler, the SHE and HE lanes and a MIX lane. Every line is a clip; its
  position on the timeline is its order. Drag a clip sideways to reorder it, or onto the other
  lane to switch speaker. Phrases can be dropped onto a lane.
-->
<script lang="ts">
	import type { Voice } from '../../../lib/app/script';
	import { PHRASES } from '../../../lib/app/library';
	import type { Booth, Clip, ClipState, Session } from './booth.svelte';
	import Icon from './Icon.svelte';
	import Menu from './Menu.svelte';
	import Wave from './Wave.svelte';
	import { MOD, VOICE_COLOR, VOICE_LABEL, isTextField, pausePositions, plain, toneColor, toneTag } from './ui';

	let { booth, session, pos }: { booth: Booth; session: Session; pos: number } = $props();
	const studio = $derived(booth.studio);

	const RULER = 24;
	const MIX = 44;
	let vw = $state(0);
	let vh = $state(0);
	let canvas: HTMLDivElement | undefined = $state();
	const L = $derived(Math.round(Math.max(72, Math.min(136, (vh - RULER - MIX - 40) / 2))));
	const laneTop = (v: Voice) => RULER + (v === 'female' ? 0 : L);

	type Item = { clip: Clip; i: number; st: ClipState; sm: { seconds: number; levels: number[] } | null; start: number; dur: number };
	const gap = $derived(studio.gapMs / 1000);
	const items = $derived.by<Item[]>(() => {
		let at = 0;
		return session.clips.map((clip, i) => {
			const st = booth.clipState(clip);
			const sm = booth.streamed(clip);
			const dur =
				st === 'rendering'
					? Math.max(clip.estimate, sm?.seconds ?? 0)
					: st === 'streamed'
						? (sm?.seconds ?? clip.estimate)
						: st === 'queued'
							? clip.estimate
							: (clip.active?.take.duration ?? clip.estimate);
			const it = { clip, i, st, sm, start: at, dur };
			at += dur + gap;
			return it;
		});
	});
	const total = $derived(items.length ? items[items.length - 1].start + items[items.length - 1].dur : 0);
	const pps = $derived(Math.max(26, Math.min(120, (vw - 90) / Math.max(total, 4))));
	const width = $derived(Math.max(vw, total * pps + 90));
	const step = $derived([0.5, 1, 2, 5, 10, 15, 30].find((s) => s * pps >= 46) ?? 60);
	const ticks = $derived(Array.from({ length: Math.floor(width / pps / step) + 1 }, (_, k) => k * step));
	const endX = $derived(total * pps);

	/** Playhead in timeline seconds (session playback, a clip's take, or the render head). */
	const head = $derived.by<number | null>(() => {
		const p = studio.playing;
		const m = booth.mix;
		if (p && m && p.takeId === m.take.id && m.sessionId === session.id) {
			for (const seg of m.map) {
				const it = items.find((x) => x.clip.id === seg.clipId);
				if (it && pos < seg.start + seg.duration + gap) return it.start + Math.min(Math.max(0, pos - seg.start), it.dur);
			}
			return null;
		}
		if (p) {
			const it = items.find((x) => x.clip.takes.some((t) => t.take.id === p.takeId));
			if (it) return it.start + Math.min(pos, it.dur);
		}
		const r = items.find((x) => x.st === 'rendering');
		return r ? r.start + (r.sm?.seconds ?? 0) : null;
	});
	const playingClip = $derived.by(() => {
		if (head === null) return null;
		return items.find((x) => head >= x.start && head <= x.start + x.dur)?.clip.id ?? null;
	});

	/* ---- live chunks → bars ---- */
	const noise = (n: number) => {
		const x = Math.sin(n * 12.9898) * 43758.5453;
		return x - Math.floor(x);
	};
	function chunkPeaks(levels: number[]): number[] {
		const out: number[] = [];
		levels.forEach((l, j) => {
			for (let k = 0; k < 6; k++) out.push(Math.min(1, l * 1.4 * (0.45 + 0.55 * noise(j * 6 + k))));
		});
		return out;
	}

	/* ---- drag to reorder / switch lane ---- */
	let drag = $state<{ clip: Clip; x0: number; y0: number; dx: number; dy: number; moved: boolean; lane: Voice; index: number } | null>(null);
	let swallowClick = false;

	function target(clientX: number, clientY: number, exclude?: Clip) {
		const r = canvas!.getBoundingClientRect();
		const t = (clientX - r.left) / pps;
		const y = clientY - r.top;
		const lane: Voice = y < RULER + L ? 'female' : 'male';
		const others = items.filter((x) => x.clip !== exclude);
		const index = others.filter((o) => o.start + o.dur / 2 < t).length;
		const x = index < others.length ? others[index].start * pps - 3 : others.length ? (others[others.length - 1].start + others[others.length - 1].dur) * pps + 3 : 4;
		return { lane, index, x };
	}

	function down(e: PointerEvent, clip: Clip) {
		if (e.button !== 0 || booth.job?.clipIds.includes(clip.id)) return;
		drag = { clip, x0: e.clientX, y0: e.clientY, dx: 0, dy: 0, moved: false, lane: clip.speaker, index: session.clips.indexOf(clip) };
	}
	function move(e: PointerEvent) {
		if (!drag) return;
		drag.dx = e.clientX - drag.x0;
		drag.dy = e.clientY - drag.y0;
		if (!drag.moved && Math.hypot(drag.dx, drag.dy) < 5) return;
		if (!drag.moved) (e.currentTarget as Element).setPointerCapture(e.pointerId);
		drag.moved = true;
		const t = target(e.clientX, e.clientY, drag.clip);
		drag.lane = t.lane;
		drag.index = t.index;
		marker = t.x;
	}
	function up() {
		if (!drag) return;
		const d = drag;
		drag = null;
		marker = null;
		if (!d.moved) return;
		swallowClick = true;
		setTimeout(() => (swallowClick = false), 0);
		booth.setSpeaker(session, d.clip, d.lane);
		booth.moveClip(session, d.clip, d.index);
		session.selectedId = d.clip.id;
	}
	let marker = $state<number | null>(null);

	/* ---- phrases dropped from the browser ---- */
	const PHRASE_MIME = 'application/x-caramel-phrase';
	let dropLane = $state<Voice | null>(null);
	function dragover(e: DragEvent) {
		if (!e.dataTransfer?.types.includes(PHRASE_MIME)) return;
		e.preventDefault();
		e.dataTransfer.dropEffect = 'copy';
		const t = target(e.clientX, e.clientY);
		dropLane = t.lane;
		marker = t.x;
	}
	function drop(e: DragEvent) {
		const id = e.dataTransfer?.getData(PHRASE_MIME);
		dropLane = null;
		marker = null;
		const p = id ? PHRASES.find((x) => x.id === id) : null;
		if (!p) return;
		e.preventDefault();
		const t = target(e.clientX, e.clientY);
		booth.addPhrase(p, t.index, t.lane);
	}

	/* ---- keyboard and context menu ---- */
	let ctx = $state<{ clip: Clip; at: { x: number; y: number } } | null>(null);
	let ctxOpen = $state(false);
	function openCtx(clip: Clip, x: number, y: number) {
		session.selectedId = clip.id;
		ctx = { clip, at: { x, y } };
		ctxOpen = true;
	}
	function clipKey(e: KeyboardEvent, clip: Clip, i: number) {
		const n = session.clips.length;
		if (e.key === 'Delete' || e.key === 'Backspace') {
			e.preventDefault();
			booth.removeClip(session, clip);
			focusClip(Math.min(i, n - 2));
		} else if (e.altKey && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) {
			e.preventDefault();
			booth.moveClip(session, clip, i + (e.key === 'ArrowLeft' ? -1 : 1));
			requestAnimationFrame(() => focusClip(session.clips.indexOf(clip)));
		} else if (e.altKey && (e.key === 'ArrowUp' || e.key === 'ArrowDown')) {
			e.preventDefault();
			booth.setSpeaker(session, clip, e.key === 'ArrowUp' ? 'female' : 'male');
		} else if (!e.altKey && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) {
			e.preventDefault();
			focusClip(Math.max(0, Math.min(n - 1, i + (e.key === 'ArrowLeft' ? -1 : 1))));
		} else if (e.key === 'ContextMenu' || (e.shiftKey && e.key === 'F10')) {
			e.preventDefault();
			const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
			openCtx(clip, r.left + 12, r.bottom - 8);
		}
	}
	function focusClip(i: number) {
		canvas?.querySelectorAll<HTMLElement>('.clip')[i]?.focus();
	}

	function onpaste(e: ClipboardEvent) {
		if (isTextField(e.target) || session.clips.some((c) => c.text.trim())) return;
		const text = e.clipboardData?.getData('text/plain');
		if (!text?.trim()) return;
		e.preventDefault();
		session.applyScript(text);
		session.view = 'script';
		booth.say(`Pasted a script: ${session.clips.length} lines. Showing the script view.`);
	}

	const stateLabel: Record<ClipState, string> = {
		empty: 'empty',
		idle: 'not rendered',
		queued: 'queued',
		rendering: 'rendering',
		streamed: 'rendered',
		done: 'rendered',
		stale: 'edited since render',
		interrupted: 'interrupted'
	};
	const clipLabel = (it: Item) =>
		`Line ${it.i + 1}, ${it.clip.speaker === 'female' ? 'she' : 'he'}, ${toneTag(it.clip.tone)}, ${stateLabel[it.st]}${it.clip.active ? `, take ${it.clip.active.n}, ${it.dur.toFixed(1)} seconds` : ''}: ${plain(it.clip.text) || 'empty'}`;
</script>

<svelte:window {onpaste} />

<div class="arr" bind:clientHeight={vh}>
	<div class="heads" aria-hidden="false">
		<div class="hr" style:height="{RULER}px"></div>
		{#each ['female', 'male'] as const as v (v)}
			{@const n = session.clips.filter((c) => c.speaker === v).length}
			<div class="lh" style:height="{L}px" style:--c={VOICE_COLOR[v]} class:hot={dropLane === v || drag?.lane === v}>
				<span class="ln">{VOICE_LABEL[v]}</span>
				<span class="lsub">{n} clip{n === 1 ? '' : 's'}</span>
				<button type="button" class="ib add" aria-label="Add a {VOICE_LABEL[v]} line at the end" data-tip="Add a {v} line at the end" onclick={() => booth.addClip(session, { speaker: v })}>
					<Icon name="plus" size={14} />
				</button>
			</div>
		{/each}
		<div class="lh mixh" style:height="{MIX}px">
			<span class="ln">MIX</span>
			<button type="button" class="ib add" aria-label={booth.mixPlaying ? 'Stop session' : 'Play session'} data-tip="Play the session (Space)" disabled={!session.renderedCount} onclick={() => booth.playSession(session)}>
				<Icon name={booth.mixPlaying ? 'stop' : 'play'} size={12} />
			</button>
		</div>
	</div>

	<div class="scroll" bind:clientWidth={vw}>
		<!-- svelte-ignore a11y_no_static_element_interactions -->
		<div
			class="canvas"
			bind:this={canvas}
			style:width="{width}px"
			style:height="{Math.max(RULER + 2 * L + MIX, vh)}px"
			style:--grid="{pps * step}px"
			ondragover={dragover}
			ondragleave={() => ((dropLane = null), (marker = null))}
			ondrop={drop}
		>
			<div class="ruler" style:height="{RULER}px" aria-hidden="true">
				{#each ticks as t (t)}
					<span class="tick" style:left="{t * pps}px">{t === 0 ? '0s' : Number.isInteger(t) ? t : t.toFixed(1)}</span>
				{/each}
			</div>
			{#each ['female', 'male'] as const as v (v)}
				<!-- svelte-ignore a11y_click_events_have_key_events -->
				<div
					class="lane"
					class:hot={dropLane === v || (drag?.moved && drag.lane === v)}
					class:live={!!playingClip && session.clips.find((c) => c.id === playingClip)?.speaker === v}
					style:top="{laneTop(v)}px"
					style:height="{L}px"
					style:--c={VOICE_COLOR[v]}
					onclick={() => booth.select(null, session)}
				></div>
				<button
					type="button"
					class="plus"
					style:left="{endX + 10}px"
					style:top="{laneTop(v) + L / 2 - 13}px"
					style:--c={VOICE_COLOR[v]}
					aria-label="Add a {VOICE_LABEL[v]} line"
					data-tip="Add a {v} line"
					onclick={() => booth.addClip(session, { speaker: v })}
				>
					<Icon name="plus" size={14} />
				</button>
			{/each}
			<div class="mixlane" style:top="{RULER + 2 * L}px" style:height="{MIX}px"></div>
			{#each items as it (it.clip.id)}
				{#if it.clip.active && it.st !== 'rendering'}
					<span class="mixclip" style:left="{it.start * pps}px" style:width="{Math.max(2, it.dur * pps - 1)}px" style:top="{RULER + 2 * L + 8}px" style:height="{MIX - 16}px">
						<Wave peaks={it.clip.active.take.peaks} color="#7D8592" bar={2} progress={head === null || !booth.mixPlaying ? -1 : (head - it.start) / it.dur} dim={0.45} />
					</span>
				{/if}
			{/each}

			{#if !session.clips.length}
				<p class="emptyhint" style:top="{RULER + L - 30}px">
					Empty session. Add a line with <b>+</b>, drop a phrase here, or paste a script ({MOD}V).
				</p>
			{/if}

			{#each items as it (it.clip.id)}
				{@const c = it.clip}
				{@const w = Math.max(18, it.dur * pps - 2)}
				{@const isDrag = drag?.moved && drag.clip === c}
				<button
					type="button"
					class="clip {it.st}"
					class:sel={session.selectedId === c.id}
					class:playing={playingClip === c.id}
					class:dragging={isDrag}
					class:narrow={w < 70}
					style:left="{it.start * pps}px"
					style:top="{laneTop(c.speaker) + 5}px"
					style:width="{w}px"
					style:height="{L - 10}px"
					style:--c={VOICE_COLOR[c.speaker]}
					style:--t={toneColor(c.tone)}
					style:transform={isDrag ? `translate(${drag!.dx}px, ${drag!.dy}px)` : undefined}
					aria-label={clipLabel(it)}
					aria-pressed={session.selectedId === c.id}
					onpointerdown={(e) => down(e, c)}
					onpointermove={move}
					onpointerup={up}
					onpointercancel={() => ((drag = null), (marker = null))}
					onclick={() => !swallowClick && booth.select(c, session)}
					ondblclick={() => c.active && booth.playTake(c.active.take)}
					oncontextmenu={(e) => {
						e.preventDefault();
						openCtx(c, e.clientX, e.clientY);
					}}
					onkeydown={(e) => clipKey(e, c, it.i)}
				>
					<span class="top">
						<span class="tag"><i></i>{toneTag(c.tone)}</span>
						{#if it.st === 'rendering'}<span class="state amber">REC</span>
						{:else if it.st === 'queued'}<span class="state">queued</span>
						{:else if it.st === 'stale'}<span class="state warn">edited</span>
						{:else if it.st === 'interrupted'}<span class="state err">interrupted</span>
						{:else if c.active}<span class="state">T{c.active.n}</span>{/if}
					</span>
					<span class="body">
						{#if it.st === 'rendering' || it.st === 'streamed'}
							<span class="recv" style:width="{Math.min(100, ((it.sm?.seconds ?? 0) / it.dur) * 100)}%">
								<Wave peaks={chunkPeaks(it.sm?.levels ?? [])} color="var(--c)" bar={2} />
							</span>
						{:else if c.active}
							<Wave peaks={c.active.take.peaks} color="var(--c)" bar={2} progress={playingClip === c.id && head !== null ? (head - it.start) / it.dur : -1} />
						{/if}
						{#each pausePositions(c.text) as p, k (k)}<i class="pm" style:left="{p * 100}%"></i>{/each}
					</span>
					<span class="txt">{plain(c.text) || 'Empty line: type in the inspector'}</span>
				</button>
			{/each}

			{#if marker !== null}<i class="marker" style:left="{marker}px" style:top="{RULER}px" style:height="{2 * L}px"></i>{/if}
			{#if head !== null}
				<i class="head" class:rec={studio.busy && !studio.playing} style:left="{head * pps}px" style:height="{RULER + 2 * L + MIX}px"></i>
			{/if}
		</div>
	</div>
	<p class="foot" aria-hidden="true">
		<span>Drag a clip to reorder</span><span>drop it on the other lane to switch speaker</span><span>double-click plays</span><span>right-click for more</span>
	</p>
</div>

<Menu label="Clip actions" bind:open={ctxOpen} at={ctx?.at ?? null}>
	{#if ctx}
		{@const c = ctx.clip}
		{@const i = session.clips.indexOf(c)}
		<button type="button" class="mi" role="menuitem" disabled={!booth.canRender || !c.text.trim()} onclick={() => booth.speakClip(session, c)}><Icon name="record" size={12} />Speak this clip<kbd>{MOD}↵</kbd></button>
		<button type="button" class="mi" role="menuitem" disabled={!booth.canRender || !c.text.trim()} onclick={() => booth.speakClip(session, c, true)}><Icon name="dice" />New take<kbd>Alt↵</kbd></button>
		<button type="button" class="mi" role="menuitem" disabled={!c.active} onclick={() => c.active && booth.playTake(c.active.take)}><Icon name="play" size={12} />Play take</button>
		<button type="button" class="mi" role="menuitem" disabled={!c.active} onclick={() => c.active && booth.lockTakeSeed(c.active)}><Icon name="lock" />Lock this take's seed</button>
		<hr />
		<button type="button" class="mi" role="menuitem" disabled={i <= 0} onclick={() => booth.moveClip(session, c, i - 1)}><Icon name="left" />Move earlier<kbd>Alt←</kbd></button>
		<button type="button" class="mi" role="menuitem" disabled={i >= session.clips.length - 1} onclick={() => booth.moveClip(session, c, i + 1)}><Icon name="right" />Move later<kbd>Alt→</kbd></button>
		<button type="button" class="mi" role="menuitem" onclick={() => booth.switchSpeaker(session, c)}><Icon name="swap" />Switch to {c.speaker === 'female' ? 'HE' : 'SHE'}</button>
		<hr />
		<button type="button" class="mi" role="menuitem" disabled={!c.active} onclick={() => booth.exportClip(c, 'wav')}><Icon name="download" />Download WAV</button>
		<button type="button" class="mi" role="menuitem" disabled={!c.active} onclick={() => booth.exportClip(c, 'mp3')}><Icon name="download" />Download MP3</button>
		<hr />
		<button type="button" class="mi danger" role="menuitem" onclick={() => booth.removeClip(session, c)}><Icon name="trash" />Delete<kbd>⌫</kbd></button>
	{/if}
</Menu>

<style>
	.arr {
		position: relative;
		display: flex;
		flex: 1;
		min-height: 0;
		background: var(--bg);
	}
	.heads {
		flex: none;
		width: 84px;
		border-right: 1px solid var(--line);
		background: var(--panel);
		z-index: 2;
	}
	.hr {
		border-bottom: 1px solid var(--line);
	}
	.lh {
		position: relative;
		display: grid;
		grid-template-columns: 1fr auto;
		grid-template-rows: auto auto;
		align-content: center;
		gap: 4px 0;
		padding: 0 2px 0 12px;
		border-bottom: 1px solid var(--line);
	}
	.lh::before {
		content: '';
		position: absolute;
		left: 0;
		top: 8px;
		bottom: 8px;
		width: 3px;
		border-radius: 0 2px 2px 0;
		background: var(--c);
	}
	.lh.hot {
		background: color-mix(in srgb, var(--c) 8%, transparent);
	}
	.ln {
		font: 700 12px/1 var(--mono);
		letter-spacing: 0.08em;
		color: var(--c, var(--text-2));
	}
	.lsub {
		grid-column: 1;
		white-space: nowrap;
		font: 500 10px/1 var(--sans);
		color: var(--text-3);
		text-transform: uppercase;
		letter-spacing: 0.06em;
	}
	.add {
		grid-row: 1 / span 2;
		grid-column: 2;
		align-self: center;
	}
	.mixh {
		--c: var(--text-3);
		border-bottom: 0;
	}
	.mixh::before {
		background: var(--line-2);
	}
	.scroll {
		flex: 1;
		min-width: 0;
		overflow-x: auto;
		overflow-y: hidden;
		scrollbar-width: thin;
		scrollbar-color: var(--line-2) transparent;
	}
	.canvas {
		position: relative;
		user-select: none;
		background: repeating-linear-gradient(90deg, rgb(255 255 255 / 0.03) 0 1px, transparent 1px var(--grid));
	}
	.ruler {
		position: absolute;
		inset: 0 0 auto 0;
		border-bottom: 1px solid var(--line);
		background: var(--panel);
	}
	.tick {
		position: absolute;
		bottom: 0;
		height: 100%;
		padding: 4px 0 0 4px;
		border-left: 1px solid var(--line-2);
		font: 500 10px/1 var(--mono);
		color: var(--text-3);
	}
	.lane {
		position: absolute;
		left: 0;
		right: 0;
		border-bottom: 1px solid var(--line);
		background: repeating-linear-gradient(90deg, rgb(255 255 255 / 0.035) 0 1px, transparent 1px var(--grid));
		background-color: var(--bg);
		transition: background-color 0.12s;
	}
	.lane.live {
		background-color: color-mix(in srgb, var(--c) 5%, transparent);
	}
	.lane.hot {
		background-color: color-mix(in srgb, var(--c) 9%, transparent);
	}
	.mixlane {
		position: absolute;
		left: 0;
		right: 0;
		background: rgb(22 24 29 / 0.7);
		border-bottom: 1px solid var(--line);
	}
	.mixclip {
		position: absolute;
		display: block;
		pointer-events: none;
	}
	.plus {
		position: absolute;
		display: grid;
		place-items: center;
		width: 26px;
		height: 26px;
		border-radius: 4px;
		border: 1px dashed color-mix(in srgb, var(--c) 55%, transparent);
		background: transparent;
		color: var(--c);
		cursor: pointer;
		transition: left 0.12s;
	}
	.plus:hover {
		background: color-mix(in srgb, var(--c) 14%, transparent);
		border-style: solid;
	}
	.emptyhint {
		position: absolute;
		left: 24px;
		margin: 0;
		color: var(--text-2);
		font-size: 13px;
	}

	.clip {
		position: absolute;
		display: flex;
		flex-direction: column;
		padding: 0;
		border-radius: 3px;
		border: 1px solid color-mix(in srgb, var(--c) 70%, transparent);
		background: color-mix(in srgb, var(--c) 16%, var(--bg));
		color: var(--text);
		font: inherit;
		text-align: left;
		overflow: hidden;
		cursor: grab;
		transition:
			top 0.12s ease-out,
			left 0.12s ease-out,
			width 0.12s ease-out,
			box-shadow 0.12s;
		touch-action: none;
	}
	.clip.dragging {
		transition: none;
		z-index: 5;
		cursor: grabbing;
		opacity: 0.9;
		box-shadow: 0 10px 24px rgb(0 0 0 / 0.55);
	}
	.clip.idle,
	.clip.empty,
	.clip.queued {
		background: color-mix(in srgb, var(--c) 4%, transparent);
		border-color: color-mix(in srgb, var(--c) 45%, transparent);
	}
	.clip.empty,
	.clip.queued {
		border-style: dashed;
	}
	.clip.rendering {
		border-color: var(--amber);
		background:
			repeating-linear-gradient(135deg, #2a2e36 0 4px, transparent 4px 9px),
			color-mix(in srgb, var(--c) 6%, var(--bg));
	}
	.clip.stale {
		border-style: dashed;
		border-color: var(--warn);
	}
	.clip.interrupted {
		border-color: var(--danger);
		background:
			repeating-linear-gradient(135deg, rgb(255 77 79 / 0.22) 0 4px, transparent 4px 9px),
			var(--bg);
	}
	.clip.sel {
		border-color: var(--text);
		box-shadow:
			0 0 0 1px var(--text),
			0 0 18px color-mix(in srgb, var(--c) 30%, transparent);
	}
	.clip.playing {
		box-shadow: 0 0 0 1px var(--c), 0 0 22px color-mix(in srgb, var(--c) 40%, transparent);
	}
	.top {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 4px;
		height: 18px;
		padding: 0 5px;
		flex: none;
	}
	.tag {
		display: inline-flex;
		align-items: center;
		gap: 4px;
		min-width: 0;
		padding: 2px 4px 2px 3px;
		border-radius: 2px;
		background: rgb(0 0 0 / 0.35);
		font: 600 9.5px/1 var(--mono);
		letter-spacing: 0.04em;
		text-transform: uppercase;
		color: var(--text);
		white-space: nowrap;
		overflow: hidden;
		text-overflow: ellipsis;
	}
	.tag i {
		width: 6px;
		height: 6px;
		border-radius: 50%;
		background: var(--t);
		flex: none;
	}
	.state {
		font: 600 9.5px/1 var(--mono);
		color: var(--text-2);
		white-space: nowrap;
	}
	.state.amber {
		color: var(--amber);
		animation: blink 1s steps(2, start) infinite;
	}
	.state.warn {
		color: var(--warn);
	}
	.state.err {
		color: var(--danger);
	}
	.body {
		position: relative;
		display: block;
		flex: 1;
		min-height: 0;
		margin: 0 4px;
	}
	.recv {
		position: absolute;
		left: 0;
		top: 0;
		bottom: 0;
		display: block;
		background: color-mix(in srgb, var(--c) 14%, var(--bg));
		box-shadow: 1px 0 0 var(--amber);
		animation: fade 0.08s ease-out;
	}
	.pm {
		position: absolute;
		top: 2px;
		bottom: 2px;
		width: 0;
		border-left: 1px dashed rgb(230 232 236 / 0.55);
		box-shadow: 2px 0 0 transparent;
	}
	.pm::after {
		content: '';
		position: absolute;
		left: 1px;
		top: 0;
		bottom: 0;
		border-left: 1px dashed rgb(230 232 236 / 0.55);
	}
	.txt {
		flex: none;
		display: block;
		height: 18px;
		padding: 0 6px;
		font: 500 11px/18px var(--sans);
		color: var(--text);
		white-space: nowrap;
		overflow: hidden;
		text-overflow: ellipsis;
	}
	.clip.idle .txt,
	.clip.empty .txt,
	.clip.queued .txt {
		color: var(--text-2);
	}
	.narrow .tag {
		font-size: 0;
		gap: 0;
		padding: 2px;
	}
	.narrow .state {
		display: none;
	}
	.marker {
		position: absolute;
		width: 2px;
		margin-left: -1px;
		background: var(--amber);
		box-shadow: 0 0 8px var(--amber);
		pointer-events: none;
		z-index: 4;
	}
	.head {
		position: absolute;
		top: 0;
		width: 1px;
		background: var(--amber);
		pointer-events: none;
		z-index: 3;
	}
	.head::before {
		content: '';
		position: absolute;
		top: 0;
		left: -5px;
		border: 5px solid transparent;
		border-top: 7px solid var(--amber);
	}
	.head.rec {
		background: var(--danger);
	}
	.head.rec::before {
		border-top-color: var(--danger);
	}
	.foot {
		position: absolute;
		left: 100px;
		bottom: 8px;
		margin: 0;
		display: flex;
		gap: 16px;
		font-size: 11px;
		color: var(--text-3);
		pointer-events: none;
	}
	.foot span + span::before {
		content: '·';
		margin-right: 16px;
		color: var(--line-2);
	}
	@keyframes blink {
		to {
			visibility: hidden;
		}
	}
	@keyframes fade {
		from {
			opacity: 0;
		}
	}
</style>
