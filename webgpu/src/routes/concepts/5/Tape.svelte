<!--
  TAPE: takes as cassette slots, newest pushed in from the left. Click a slot to play or stop it;
  its menu (⋮, right-click or long-press) has Recall, Lock seed, Retake, Save WAV/MP3, Info and
  Remove. Duet renders sit on the tape too and can go back to the sequencer. A take that was
  being made when the GPU reset shows a red ×.
-->
<script lang="ts">
	import { flip } from 'svelte/animate';
	import { fly } from 'svelte/transition';
	import type { Take } from '../../../lib/app/studio.svelte';
	import type { Box, Ghost } from './box.svelte';
	import Icon from './Icon.svelte';
	import Menu, { type Item } from './Menu.svelte';
	import { bars, PAD, pad2, toneName, VOICE_COLOR, VOICE_NAME } from './ui';

	let { box }: { box: Box } = $props();
	const s = $derived(box.studio);

	type Slot = { kind: 'take'; key: string; take: Take; at: number } | { kind: 'ghost'; key: string; ghost: Ghost; at: number };
	const slots = $derived<Slot[]>(
		[
			...s.takes.map((t) => ({ kind: 'take' as const, key: `t${t.id}`, take: t, at: t.createdAt })),
			...box.ghosts.map((g) => ({ kind: 'ghost' as const, key: g.id, ghost: g, at: g.createdAt }))
		].sort((a, b) => b.at - a.at)
	);
	const recording = $derived(s.busy && box.op?.kind === 'speak' && s.live?.kind === 'line');

	const reduce = typeof matchMedia !== 'undefined' && matchMedia('(prefers-reduced-motion: reduce)').matches;
	let scroller = $state<HTMLDivElement>();
	let menu = $state<{ x: number; y: number; items: Item[]; label: string } | null>(null);
	let timer: ReturnType<typeof setTimeout> | undefined;

	// The newest slot is on the left: bring it into view whenever one pushes in.
	const head = $derived(recording ? 'rec' : (slots[0]?.key ?? ''));
	$effect(() => {
		void head;
		scroller?.scrollTo({ left: 0 });
	});

	function page(dir: -1 | 1) {
		scroller?.scrollBy({ left: dir * scroller.clientWidth * 0.75, behavior: reduce ? 'auto' : 'smooth' });
	}

	function items(sl: Slot): Item[] {
		if (sl.kind === 'ghost') {
			const g = sl.ghost;
			return [
				{ label: 'RECALL', icon: 'back', action: () => box.recallGhost(g) },
				{ label: 'REMOVE', icon: 'x', danger: true, action: () => (box.ghosts = box.ghosts.filter((x) => x.id !== g.id)) }
			];
		}
		const t = sl.take;
		const common: Item[] = [
			{ label: 'SAVE WAV', icon: 'download', action: () => box.save(t, 'wav') },
			{ label: 'SAVE MP3', icon: 'download', action: () => box.save(t, 'mp3') }
		];
		if (t.kind === 'conversation')
			return [
				{ label: s.playing?.takeId === t.id ? 'STOP' : 'PLAY', icon: s.playing?.takeId === t.id ? 'stop' : 'play', action: () => box.togglePlay(t) },
				{ label: 'OPEN IN SEQUENCER', icon: 'back', action: () => box.openTake(t) },
				...common,
				{ label: 'REMOVE', icon: 'x', danger: true, action: () => box.remove(t) }
			];
		return [
			{ label: 'RECALL (RECREATE)', icon: 'back', action: () => box.recall(t) },
			{ label: "LOCK THIS TAKE'S SEED", icon: 'lock', action: () => box.lockTake(t) },
			{ label: 'RETAKE (NEW SEED)', icon: 'retake', disabled: !s.ready && !s.busy, action: () => box.retake(t) },
			...common,
			{ label: 'INFO', icon: 'info', action: () => box.info(t) },
			{ label: 'REMOVE', icon: 'x', danger: true, action: () => box.remove(t) }
		];
	}

	function openMenu(sl: Slot, x: number, y: number) {
		const label = sl.kind === 'ghost' ? 'Interrupted take' : sl.take.kind === 'line' ? `Take ${sl.take.id}` : `Duet ${sl.take.title}`;
		menu = { x, y, items: items(sl), label };
	}

	function fromButton(sl: Slot, el: HTMLElement) {
		const r = el.getBoundingClientRect();
		openMenu(sl, r.left, r.bottom + 6);
	}

	function slotLabel(sl: Slot): string {
		if (sl.kind === 'ghost') return `Interrupted take: ${sl.ghost.text}. Open the menu to recall it.`;
		const t = sl.take;
		const playing = s.playing?.takeId === t.id;
		if (t.kind === 'conversation') return `${playing ? 'Stop' : 'Play'} duet “${t.title}”, ${t.lines.length} lines, ${t.duration.toFixed(1)} seconds`;
		return `${playing ? 'Stop' : 'Play'} take ${t.id}: ${VOICE_NAME[t.voice]}, ${toneName(t.tone)}, seed ${t.seed}, ${t.duration.toFixed(1)} seconds`;
	}
</script>

<div class="tape" role="group" aria-label="Tape of takes">
	<span class="lbl" aria-hidden="true">TAPE</span>
	<button type="button" class="nav" aria-label="Scroll tape back (newer)" onclick={() => page(-1)}><Icon name="left" size={18} stroke={3} /></button>
	<div class="slots" bind:this={scroller}>
		{#if recording && s.live}
			<div class="slot rec" in:fly={{ x: -40, duration: reduce ? 0 : 200 }}>
				<span class="label">
					<span class="no"><Icon name="rec" size={10} /> REC</span>
					<span class="wave" aria-hidden="true">{#each s.live.levels.slice(-18) as l, i (i)}<i style="height: {Math.max(8, Math.min(1, l * 1.5) * 100)}%"></i>{/each}</span>
				</span>
				<span class="sec">{s.live.seconds.toFixed(1)}S</span>
			</div>
		{/if}
		{#each slots as sl (sl.key)}
			{@const t = sl.kind === 'take' ? sl.take : null}
			{@const g = sl.kind === 'ghost' ? sl.ghost : null}
			{@const playing = !!t && s.playing?.takeId === t.id && s.playing.lineIndex === undefined}
			{@const color = t?.kind === 'line' ? PAD[t.tone.id].bg : g ? PAD[g.tone.id].bg : null}
			<div class="slot" class:sel={t && box.selectedTakeId === t.id} class:playing class:ghost={!!g} animate:flip={{ duration: reduce ? 0 : 200 }} in:fly={{ x: -40, duration: reduce ? 0 : 220 }}>
				<button
					type="button"
					class="body"
					aria-label={slotLabel(sl)}
					aria-pressed={t ? playing : undefined}
					onclick={(e) => (t ? box.togglePlay(t) : fromButton(sl, e.currentTarget))}
					oncontextmenu={(e) => {
						e.preventDefault();
						openMenu(sl, e.clientX, e.clientY);
					}}
					onpointerdown={(e) => {
						if (e.pointerType !== 'touch') return;
						const el = e.currentTarget;
						timer = setTimeout(() => fromButton(sl, el), 500);
					}}
					onpointerup={() => clearTimeout(timer)}
					onpointerleave={() => clearTimeout(timer)}
				>
					<span class="stripe" style={color ? `background: ${color}` : `background: linear-gradient(90deg, ${VOICE_COLOR.female} 50%, ${VOICE_COLOR.male} 50%)`}></span>
					<span class="label">
						<span class="no">
							{t ? pad2(t.id) : '××'}
							{#if t?.kind === 'line'}<Icon name={PAD[t.tone.id].icon} size={12} stroke={3} />{:else if t}<span class="duet">DUET</span>{/if}
						</span>
						{#if t}
							<span class="wave" aria-hidden="true">
								{#each bars(t.peaks, 18) as b, i (i)}<i style="height: {Math.max(8, b * 100)}%"></i>{/each}
							</span>
							{#if playing}<span class="prog" style="width: {Math.min(100, (box.pos / Math.max(0.01, s.playing?.duration ?? 1)) * 100)}%"></span>{/if}
						{:else}
							<span class="x" aria-hidden="true"><Icon name="x" size={18} stroke={3.5} /></span>
						{/if}
					</span>
					<span class="sec">{t ? `${t.duration.toFixed(1)}S` : 'INTERRUPTED'}</span>
				</button>
				<button type="button" class="more" aria-label="Menu for {t ? (t.kind === 'line' ? `take ${t.id}` : `duet ${t.title}`) : 'interrupted take'}" onclick={(e) => fromButton(sl, e.currentTarget)}>
					<Icon name="more" size={14} stroke={2.5} />
				</button>
			</div>
		{:else}
			{#if !recording}
				<p class="empty">EMPTY · EVERY TAKE LANDS HERE</p>
			{/if}
		{/each}
	</div>
	<button type="button" class="nav" aria-label="Scroll tape forward (older)" onclick={() => page(1)}><Icon name="right" size={18} stroke={3} /></button>
</div>

{#if menu}
	<Menu x={menu.x} y={menu.y} items={menu.items} label={menu.label} onclose={() => (menu = null)} />
{/if}

<style>
	.tape {
		display: flex;
		align-items: center;
		gap: 8px;
		min-width: 0;
		padding: 8px 10px;
		background: var(--inset);
		border: 2px solid var(--edge);
		border-radius: 12px;
		box-shadow: inset 0 2px 5px rgb(0 0 0 / 0.16);
	}
	.lbl {
		writing-mode: vertical-rl;
		transform: rotate(180deg);
		font: 800 10px/1 var(--ui);
		letter-spacing: 0.14em;
	}
	.nav {
		flex: none;
		width: 30px;
		height: 56px;
		display: grid;
		place-items: center;
		padding: 0;
		border: 2px solid var(--edge);
		border-radius: 8px;
		background: var(--key);
		color: var(--key-ink);
		box-shadow: 0 3px 0 #000;
		cursor: pointer;
	}
	.nav:active {
		transform: translateY(2px);
		box-shadow: 0 1px 0 #000;
	}
	.slots {
		flex: 1;
		min-width: 0;
		display: flex;
		gap: 8px;
		overflow-x: auto;
		overflow-anchor: none;
		scrollbar-width: none;
		padding: 2px 2px 6px;
	}
	.slots::-webkit-scrollbar {
		display: none;
	}
	.slot {
		position: relative;
		flex: none;
		width: 92px;
	}
	.body,
	.rec {
		display: grid;
		grid-template-rows: auto 1fr auto;
		width: 92px;
		height: 60px;
		padding: 4px 5px 3px 9px;
		box-sizing: border-box;
		border: 2px solid var(--edge);
		border-radius: 6px;
		background: #262626;
		box-shadow: 0 3px 0 var(--edge);
		cursor: pointer;
		position: relative;
		overflow: hidden;
		text-align: left;
		color: #f4f1ea;
	}
	.body:active {
		transform: translateY(2px);
		box-shadow: 0 1px 0 var(--edge);
	}
	.stripe {
		position: absolute;
		left: 0;
		top: 0;
		bottom: 0;
		width: 5px;
	}
	.label {
		position: relative;
		grid-row: 1 / 3;
		display: grid;
		grid-template-rows: auto 1fr;
		background: var(--tape);
		border-radius: 3px;
		padding: 2px 4px;
		color: #1a1a1a;
		overflow: hidden;
	}
	.no {
		display: flex;
		align-items: center;
		gap: 4px;
		font: 700 11px/1.1 var(--mono);
	}
	.duet {
		font-size: 8px;
		padding: 1px 3px;
		background: #1a1a1a;
		color: var(--tape);
		border-radius: 2px;
	}
	.wave {
		position: relative;
		z-index: 1;
		display: flex;
		align-items: center;
		gap: 1px;
		height: 18px;
	}
	.wave i {
		flex: 1;
		background: #1a1a1a;
		border-radius: 1px;
	}
	.prog {
		position: absolute;
		left: 0;
		top: 0;
		bottom: 0;
		background: rgb(255 90 31 / 0.45);
	}
	.sec {
		font: 700 9px/1 var(--mono);
		letter-spacing: 0.04em;
		padding-top: 3px;
		color: #d9d4c8;
	}
	.sel .body {
		outline: 2px solid var(--speak);
		outline-offset: 1px;
	}
	.playing .body {
		background: #3a1c10;
	}
	.ghost .label {
		background: #e9d6d2;
	}
	.x {
		color: var(--led);
		display: grid;
		place-items: center;
	}
	.ghost .sec {
		color: #ff8a7a;
	}
	.rec {
		cursor: default;
		flex: none;
	}
	.rec .label {
		background: #ffd9cc;
	}
	.rec .no {
		color: var(--led);
		animation: blink 1s steps(1) infinite;
	}
	.more {
		position: absolute;
		right: 3px;
		bottom: 2px;
		width: 22px;
		height: 18px;
		display: grid;
		place-items: center;
		padding: 0;
		border: 0;
		border-radius: 4px;
		background: transparent;
		color: #f4f1ea;
		cursor: pointer;
		opacity: 0;
	}
	.slot:hover .more,
	.more:focus-visible,
	.slot:focus-within .more {
		opacity: 1;
	}
	.more:hover {
		background: rgb(255 255 255 / 0.15);
	}
	.empty {
		margin: 0;
		align-self: center;
		font: 700 11px/1 var(--mono);
		letter-spacing: 0.08em;
		color: var(--ink-2);
		padding: 22px 8px;
		white-space: nowrap;
	}
	@keyframes blink {
		50% {
			opacity: 0.2;
		}
	}
	@media (hover: none) {
		.more {
			opacity: 1;
		}
	}
	@media (prefers-reduced-motion: reduce) {
		.rec .no {
			animation: none;
		}
	}
	@media (max-width: 760px) {
		.tape {
			padding: 6px 8px;
		}
		.nav,
		.lbl {
			display: none;
		}
		.slot,
		.body,
		.rec {
			width: 80px;
		}
		.body,
		.rec {
			height: 50px;
		}
		.wave {
			height: 14px;
		}
	}
</style>
