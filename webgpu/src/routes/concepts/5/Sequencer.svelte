<!--
  DUET sequencer: two rows (SHE / HE) by N steps, one line per step in its speaker's row, the cell
  coloured by tone. Click selects (the LCD edits it, pads set its tone). Drag a cell to reorder
  or onto the other row; the step keys below do the same from the keyboard. LEDs under each step:
  ○ queued, ◐ rendering, ● done, red failed. On phones it turns 90°: steps run top to bottom.
-->
<script lang="ts">
	import { onMount } from 'svelte';
	import type { Voice } from '../../../lib/app/script';
	import type { Box, Step, StepState } from './box.svelte';
	import Icon from './Icon.svelte';
	import { PAD, pad2, toneName, VOICE_NAME } from './ui';

	let { box }: { box: Box } = $props();
	const s = $derived(box.studio);

	const PAGE = 8;
	let narrow = $state(false);
	let page = $state(0);
	let dragUid = $state<number | null>(null);
	let dropAt = $state<{ i: number; v: Voice } | null>(null);

	onMount(() => {
		const mq = matchMedia('(max-width: 760px)');
		const set = () => (narrow = mq.matches);
		set();
		mq.addEventListener('change', set);
		return () => mq.removeEventListener('change', set);
	});

	const pages = $derived(Math.max(1, Math.ceil(box.steps.length / PAGE)));
	$effect(() => {
		const i = box.steps.findIndex((x) => x.uid === box.sel);
		if (i >= 0) page = Math.floor(i / PAGE);
	});
	$effect(() => {
		if (page > pages - 1) page = pages - 1;
	});
	const first = $derived(narrow ? 0 : page * PAGE);
	const visible = $derived(narrow ? box.steps : box.steps.slice(first, first + PAGE));
	const showAdd = $derived(narrow || page === pages - 1);
	const pad = $derived(narrow ? 0 : Math.max(0, PAGE - visible.length - (showAdd ? 1 : 0)));

	const states = $derived(new Map(box.steps.map((st) => [st.uid, box.stepState(st)])));
	const active = $derived(box.active);
	const doneCount = $derived(active.filter((x) => states.get(x.uid) === 'done').length);
	const playingUid = $derived(box.playingUid);
	const sel = $derived(box.selected);

	const ledLabel: Record<StepState, string> = {
		empty: 'empty',
		queued: 'not rendered',
		rendering: 'rendering',
		done: 'rendered',
		dirty: 'changed since render',
		failed: 'failed'
	};

	/** The cell shows the start of the line (as much as fits; at least the first six characters). */
	function snippet(st: Step) {
		return st.line.text.replace(/<p:\d+>/g, '·').replace(/\s+/g, ' ').trim() || '…';
	}

	function drop(e: DragEvent, i: number, v: Voice) {
		e.preventDefault();
		const uid = Number(e.dataTransfer?.getData('text/plain') || dragUid);
		dropAt = null;
		dragUid = null;
		if (uid) box.placeStep(uid, i, v);
	}
</script>

<section class="seq" class:narrow aria-label="Duet sequencer">
	<div class="grid" role="group" aria-label="Steps: {box.steps.length}, {doneCount} rendered">
		<div class="col heads" aria-hidden="true">
			<span class="h">{narrow ? '#' : 'STEP'}</span>
			<span class="who she">SHE{box.names.female ? ` · ${box.names.female.toUpperCase()}` : ''}</span>
			<span class="who he">HE{box.names.male ? ` · ${box.names.male.toUpperCase()}` : ''}</span>
			<span class="h">{narrow ? '' : 'LED'}</span>
		</div>
		{#each visible as st, k (st.uid)}
			{@const i = first + k}
			{@const state = states.get(st.uid) ?? 'queued'}
			{@const d = box.stepDuration(st)}
			<div class="col" class:sel={box.sel === st.uid} class:playing={playingUid === st.uid} role="group" aria-label="Step {i + 1}">
				<span class="h" aria-hidden="true">{pad2(i + 1)}</span>
				{#each ['female', 'male'] as const as v (v)}
					{@const mine = st.line.speaker === v}
					<div
						class="slot"
						class:drop={dropAt?.i === i && dropAt?.v === v}
						role="presentation"
						ondragover={(e) => {
							if (dragUid === null) return;
							e.preventDefault();
							dropAt = { i, v };
						}}
						ondragleave={() => dropAt?.i === i && dropAt?.v === v && (dropAt = null)}
						ondrop={(e) => drop(e, i, v)}
					>
						{#if mine}
							{@const p = PAD[st.line.tone.id]}
							<button
								type="button"
								class="cell"
								class:dirty={state === 'dirty'}
								class:custom={st.line.tone.id === 'custom'}
								style="--bg: {p.bg}; --fg: {p.fg}"
								draggable="true"
								aria-pressed={box.sel === st.uid}
								aria-label="Step {i + 1}, {VOICE_NAME[v]}, {toneName(st.line.tone)}: {st.line.text || 'empty'}. {ledLabel[state]}"
								title={st.line.text}
								onclick={() => box.select(st.uid)}
								ondragstart={(e) => {
									dragUid = st.uid;
									e.dataTransfer?.setData('text/plain', String(st.uid));
									if (e.dataTransfer) e.dataTransfer.effectAllowed = 'move';
								}}
								ondragend={() => {
									dragUid = null;
									dropAt = null;
								}}
							>
								<span class="txt">{snippet(st)}</span>
								<span class="tg"><Icon name={p.icon} size={14} stroke={3} /></span>
								{#if st.pin !== null}<span class="pin" title="Seed pinned"><Icon name="lock" size={11} stroke={3} /></span>{/if}
							</button>
						{/if}
					</div>
				{/each}
				<span class="ledbox">
					<span class="led {state}" title={ledLabel[state]} aria-hidden="true"></span>
					<span class="dur">{state === 'rendering' ? '…' : d !== null ? `${d.toFixed(1)}S` : ''}</span>
				</span>
			</div>
		{/each}
		{#if showAdd}
			<div class="col add" role="group" aria-label="Add a step">
				<span class="h" aria-hidden="true">+</span>
				<span class="slot"><button type="button" class="plus" aria-label="Add a step for SHE" onclick={() => box.addStep('female')}><Icon name="plus" size={18} stroke={3} /></button></span>
				<span class="slot"><button type="button" class="plus" aria-label="Add a step for HE" onclick={() => box.addStep('male')}><Icon name="plus" size={18} stroke={3} /></button></span>
				<span class="ledbox"></span>
			</div>
		{/if}
		{#each Array.from({ length: pad }, (_, i) => i) as i (i)}
			<div class="col filler" aria-hidden="true"><span class="h"></span><span class="slot"></span><span class="slot"></span><span class="ledbox"></span></div>
		{/each}
	</div>

	<div class="under">
		<div class="progress" aria-hidden="true">
			{#each active as st (st.uid)}<span class="seg {states.get(st.uid)}"></span>{/each}
		</div>
		<span class="count">{doneCount}/{active.length}</span>
		{#if !narrow && pages > 1}
			<button type="button" class="mini" aria-label="Previous steps" disabled={page === 0} onclick={() => page--}><Icon name="left" size={14} stroke={3} /></button>
			<span class="count">{page + 1}/{pages}</span>
			<button type="button" class="mini" aria-label="Next steps" disabled={page >= pages - 1} onclick={() => page++}><Icon name="right" size={14} stroke={3} /></button>
		{/if}
	</div>

	<div class="stepkeys" role="toolbar" aria-label="Selected step">
		<span class="tk">{sel ? `STEP ${pad2(box.stepNo(sel))}` : 'NO STEP'}</span>
		<button type="button" class="sk" disabled={!sel || !box.hasAudio(sel)} onclick={() => sel && box.playStep(sel)}>
			<Icon name={sel && playingUid === sel.uid && s.playing ? 'stop' : 'play'} size={14} stroke={2.5} /> PLAY
		</button>
		<button type="button" class="sk" disabled={!sel || !box.hasAudio(sel) || (!s.ready && !s.busy)} onclick={() => box.dice()} title="New take for this step (DICE)">
			<Icon name="dice" size={14} stroke={2.5} /> NEW TAKE
		</button>
		<button type="button" class="sk" disabled={!sel} onclick={() => sel && box.flipStep(sel)} title="Switch speaker (↑/↓)">
			<Icon name="swap" size={14} stroke={2.5} /> SPEAKER
		</button>
		<button type="button" class="sk" aria-label="Move step earlier" title="Move earlier (,)" disabled={!sel || box.stepNo(sel) === 1} onclick={() => sel && box.moveStep(sel, -1)}>
			<Icon name="left" size={14} stroke={3} />
		</button>
		<button type="button" class="sk" aria-label="Move step later" title="Move later (.)" disabled={!sel || box.stepNo(sel) === box.steps.length} onclick={() => sel && box.moveStep(sel, 1)}>
			<Icon name="right" size={14} stroke={3} />
		</button>
		<button type="button" class="sk danger" aria-label="Delete step" title="Delete (⌫)" disabled={!sel} onclick={() => sel && box.removeStep(sel)}>
			<Icon name="x" size={14} stroke={3} />
		</button>
	</div>
</section>

<style>
	.seq {
		display: grid;
		gap: 8px;
		min-width: 0;
	}
	.grid {
		display: flex;
		gap: 6px;
		min-width: 0;
	}
	.col {
		flex: 1 1 0;
		min-width: 0;
		display: grid;
		grid-template-rows: 16px 56px 56px 26px;
		gap: 6px;
		border-radius: 8px;
	}
	.col.heads {
		flex: 0 0 58px;
	}
	.h {
		font: 700 11px/16px var(--mono);
		text-align: center;
		color: var(--ink-2);
	}
	.heads .h {
		text-align: left;
		font: 800 10px/16px var(--ui);
		letter-spacing: 0.1em;
		color: var(--ink);
	}
	.who {
		display: grid;
		align-content: center;
		font: 800 12px/1.1 var(--ui);
		letter-spacing: 0.06em;
		padding-left: 8px;
		border-left: 4px solid;
		overflow: hidden;
		text-overflow: ellipsis;
	}
	.who.she {
		border-color: var(--she);
	}
	.who.he {
		border-color: var(--he);
	}
	.sel .h {
		color: var(--speak-ink);
		font-weight: 700;
	}
	.slot {
		position: relative;
		display: block;
		min-width: 0;
		border-radius: 8px;
		background: var(--inset);
		box-shadow: inset 0 2px 4px rgb(0 0 0 / 0.15);
	}
	.slot.drop {
		outline: 2px dashed var(--speak);
		outline-offset: -2px;
	}
	.cell {
		position: absolute;
		inset: 0;
		display: block;
		padding: 0;
		border: 2px solid var(--edge);
		border-radius: 8px;
		background: var(--bg);
		color: var(--fg);
		box-shadow: 0 3px 0 var(--edge);
		cursor: grab;
		text-align: left;
		overflow: hidden;
		transition: transform 60ms;
	}
	.cell.custom {
		background:
			linear-gradient(var(--tape), var(--tape)) 0 70% / 100% 12px no-repeat,
			#fff;
	}
	.cell:active {
		transform: translateY(2px);
		box-shadow: 0 1px 0 var(--edge);
		cursor: grabbing;
	}
	.sel .cell {
		outline: 3px solid var(--edge);
		outline-offset: 2px;
	}
	.playing .cell {
		box-shadow:
			0 3px 0 var(--edge),
			0 0 0 4px rgb(255 90 31 / 0.55),
			0 0 18px rgb(255 90 31 / 0.6);
	}
	.cell.dirty::after {
		content: '';
		position: absolute;
		right: 0;
		top: 0;
		border: 7px solid transparent;
		border-top-color: var(--amber);
		border-right-color: var(--amber);
	}
	.txt {
		position: absolute;
		left: 7px;
		top: 6px;
		right: 6px;
		font: 700 13px/1.15 var(--mono);
		text-transform: uppercase;
		white-space: nowrap;
		overflow: hidden;
		text-overflow: ellipsis;
	}
	.tg {
		position: absolute;
		left: 7px;
		bottom: 6px;
	}
	.pin {
		position: absolute;
		right: 6px;
		bottom: 6px;
		color: var(--fg);
	}
	.ledbox {
		display: flex;
		align-items: center;
		justify-content: center;
		gap: 6px;
	}
	.led {
		width: 10px;
		height: 10px;
		border-radius: 50%;
		box-sizing: border-box;
		border: 2px solid #5b574e;
		background: transparent;
	}
	.led.empty {
		opacity: 0.3;
	}
	.led.rendering {
		border-color: var(--amber);
		background: linear-gradient(90deg, var(--amber) 50%, transparent 50%);
		animation: blink 0.6s steps(1) infinite;
	}
	.led.done {
		border-color: #1b7a3d;
		background: var(--led-ok);
		box-shadow: 0 0 6px rgb(59 209 111 / 0.7);
	}
	.led.dirty {
		border-color: #8a6100;
		background: var(--amber);
	}
	.led.failed {
		border-color: #7a1712;
		background: var(--led);
		box-shadow: 0 0 6px rgb(255 59 48 / 0.7);
	}
	.dur {
		font: 700 10px/1 var(--mono);
		color: var(--ink-2);
		min-width: 3ch;
	}
	.plus {
		position: absolute;
		inset: 0;
		display: grid;
		place-items: center;
		padding: 0;
		border: 2px dashed #8f897d;
		border-radius: 8px;
		background: transparent;
		color: var(--ink);
		cursor: pointer;
	}
	.plus:hover {
		background: rgb(0 0 0 / 0.05);
		border-color: var(--edge);
	}
	.filler .slot {
		opacity: 0.55;
	}
	.under {
		display: flex;
		align-items: center;
		gap: 8px;
		padding-left: 64px;
	}
	.progress {
		flex: 1;
		display: flex;
		gap: 3px;
		height: 8px;
	}
	.seg {
		flex: 1;
		border-radius: 2px;
		background: #cfc9bd;
	}
	.seg.done {
		background: var(--led-ok);
	}
	.seg.rendering {
		background: var(--amber);
	}
	.seg.dirty {
		background: #e2c27a;
	}
	.seg.failed {
		background: var(--led);
	}
	.count {
		font: 700 11px/1 var(--mono);
		color: var(--ink-2);
	}
	.mini {
		width: 26px;
		height: 22px;
		display: grid;
		place-items: center;
		padding: 0;
		border: 2px solid var(--edge);
		border-radius: 6px;
		background: var(--key);
		color: var(--key-ink);
		cursor: pointer;
	}
	.mini:disabled {
		opacity: 0.35;
		cursor: not-allowed;
	}
	.stepkeys {
		display: flex;
		align-items: center;
		gap: 6px;
		flex-wrap: wrap;
		padding-left: 64px;
	}
	.tk {
		font: 800 10px/1 var(--ui);
		letter-spacing: 0.1em;
		margin-right: 4px;
		min-width: 56px;
	}
	.sk {
		display: inline-flex;
		align-items: center;
		gap: 5px;
		height: 28px;
		padding: 0 9px;
		border: 2px solid var(--edge);
		border-radius: 7px;
		background: var(--key);
		color: var(--key-ink);
		font: 800 10.5px/1 var(--ui);
		letter-spacing: 0.06em;
		box-shadow: 0 2px 0 #000;
		cursor: pointer;
	}
	.sk:active:not(:disabled) {
		transform: translateY(2px);
		box-shadow: none;
	}
	.sk:disabled {
		opacity: 0.35;
		cursor: not-allowed;
	}
	.sk.danger {
		color: #ffb4a8;
	}
	@keyframes blink {
		50% {
			opacity: 0.3;
		}
	}
	@media (prefers-reduced-motion: reduce) {
		.led.rendering {
			animation: none;
		}
		.cell {
			transition: none;
		}
	}

	/* phone: the sequencer turns 90° */
	.narrow .grid {
		display: grid;
		gap: 6px;
	}
	.narrow .col {
		grid-template-rows: 48px;
		grid-template-columns: 24px 1fr 1fr 50px;
		align-items: stretch;
		gap: 6px;
	}
	.narrow .col.heads {
		grid-template-rows: 22px;
	}
	.narrow .heads .h {
		text-align: center;
	}
	.narrow .h {
		align-self: center;
	}
	.narrow .who {
		padding-left: 6px;
		font-size: 11px;
		border-left: 0;
		border-bottom: 3px solid;
	}
	.narrow .who.she {
		border-color: var(--she);
	}
	.narrow .who.he {
		border-color: var(--he);
	}
	.narrow .txt {
		font-size: 12px;
		top: 5px;
		right: 22px;
	}
	.narrow .tg {
		left: auto;
		right: 5px;
		top: 5px;
		bottom: auto;
	}
	.narrow .ledbox {
		justify-content: flex-start;
	}
	.narrow .under,
	.narrow .stepkeys {
		padding-left: 0;
	}
	.narrow .tk {
		min-width: 0;
	}
	.narrow .txt {
		white-space: normal;
		display: -webkit-box;
		-webkit-line-clamp: 2;
		line-clamp: 2;
		-webkit-box-orient: vertical;
	}
</style>
