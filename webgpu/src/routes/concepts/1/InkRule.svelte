<!--
  The ink rule under the quote. Each 0.32 s chunk adds a tick and a segment whose thickness follows
  its level (1–6 px). The played part is solid ink, the received-but-unplayed part ink-2. A
  vermilion playhead grows with the live output level.
-->
<script lang="ts">
	import type { Chunk } from './util';

	let {
		chunks,
		played = 0,
		active = false,
		level = 0,
		compact = false,
		label = '',
		description = ''
	}: {
		chunks: Chunk[];
		played?: number;
		active?: boolean;
		level?: number;
		compact?: boolean;
		label?: string;
		description?: string;
	} = $props();

	let w = $state(0);
	const clip = `ink-${Math.random().toString(36).slice(2, 9)}`;
	const H = $derived(compact ? 18 : 30);
	const Y = $derived(compact ? 5 : 9);
	const total = $derived(chunks.reduce((a, c) => a + c.dur, 0));
	const span = $derived(Math.max(compact ? 5 : 9, total * 1.06));
	const pps = $derived(w > 0 ? w / span : 0);
	const max = $derived(Math.max(0.05, ...chunks.map((c) => c.level)));
	const segs = $derived.by(() => {
		let t = 0;
		return chunks.map((c) => {
			const x = t * pps;
			t += c.dur;
			return { x, w: Math.max(1, c.dur * pps - 1.5), h: 1 + Math.round(5 * Math.min(1, c.level / max)) };
		});
	});
	const px = $derived(Math.min(total, Math.max(0, played)) * pps);
</script>

<div class="ink" class:compact class:active class:labelled={!!label}>
	<div class="track" bind:clientWidth={w}>
		<svg width={w} height={H} role="img" aria-label={description || `${total.toFixed(1)} seconds`}>
			<defs>
				<clipPath id={clip}><rect x="0" y="0" width={px} height={H} /></clipPath>
			</defs>
			<line class="base" x1="0" x2={w} y1={Y + 0.5} y2={Y + 0.5} />
			<g class="recv">
				{#each segs as s, i (i)}
					<rect x={s.x} y={Y} width={s.w} height={s.h} />
					<line class="tick" x1={s.x + 0.5} x2={s.x + 0.5} y1={Y} y2={Y + (compact ? 6 : 9)} />
				{/each}
			</g>
			<g class="played" clip-path="url(#{clip})">
				{#each segs as s, i (i)}
					<rect x={s.x} y={Y} width={s.w} height={s.h} />
				{/each}
			</g>
			{#if active && chunks.length}
				{@const h = (compact ? 4 : 6) + level * (compact ? 8 : 16)}
				<line class="head" x1={px + 0.5} x2={px + 0.5} y1={Math.max(0, Y + 3 - h / 2)} y2={Math.min(H, Y + 3 + h / 2)} />
			{/if}
		</svg>
	</div>
	{#if label}<span class="lab mono">{label}</span>{/if}
</div>

<style>
	.ink {
		display: grid;
		grid-template-columns: 1fr;
		align-items: start;
	}
	.ink.labelled {
		grid-template-columns: 1fr auto;
		gap: 16px;
	}
	.track {
		min-width: 0;
	}
	svg {
		display: block;
		overflow: visible;
	}
	.base {
		stroke: var(--ink);
		stroke-width: 1;
		opacity: 0.85;
	}
	.recv rect {
		fill: var(--ink-2);
		opacity: 0.55;
	}
	.tick {
		stroke: var(--ink-2);
		stroke-width: 1;
		opacity: 0.8;
	}
	.played rect {
		fill: var(--ink);
	}
	.head {
		stroke: var(--accent);
		stroke-width: 2;
		stroke-linecap: square;
	}
	.lab {
		font-size: 13px;
		line-height: 18px;
		color: var(--ink-2);
		white-space: nowrap;
		min-width: 64px;
		text-align: right;
	}
	.compact .lab {
		font-size: 12px;
		line-height: 14px;
		min-width: 0;
	}
</style>
