<!--
  Voice-note bars. For a finished take, `peaks` (0..1 envelope) is folded into `bars` bars and the
  played part is tinted. For a live take, `peaks` are chunk levels and every chunk is one bar.
-->
<script lang="ts">
	let {
		peaks,
		bars = 34,
		progress = 0,
		height = 26,
		live = false
	}: { peaks: number[]; bars?: number; progress?: number; height?: number; live?: boolean } = $props();

	const vals = $derived.by(() => {
		if (live) return peaks;
		if (!peaks.length) return new Array(bars).fill(0);
		const out: number[] = [];
		const per = peaks.length / bars;
		for (let i = 0; i < bars; i++) {
			let m = 0;
			for (let j = Math.floor(i * per); j < Math.max(Math.floor(i * per) + 1, Math.floor((i + 1) * per)); j++) m = Math.max(m, peaks[j] ?? 0);
			out.push(m);
		}
		return out;
	});
	const max = $derived(Math.max(live ? 0.6 : 0.05, ...vals));
	const w = $derived(Math.max(1, (live ? Math.max(vals.length, 1) : bars) * 4 - 1.5));
</script>

<svg class="wave" class:live width={live ? undefined : w} height={height} viewBox="0 0 {w} {height}" preserveAspectRatio="xMinYMid meet" aria-hidden="true">
	{#each vals as v, i (i)}
		{@const h = Math.max(3, Math.min(height, 3 + (v / max) * (height - 3)))}
		<rect x={i * 4} y={(height - h) / 2} width="2.5" height={h} rx="1.25" class:played={!live && (i + 0.5) / vals.length <= progress} />
	{/each}
</svg>

<style>
	.wave {
		display: block;
		flex: none;
		overflow: visible;
	}
	rect {
		fill: var(--wave-base, currentColor);
		transition: fill 0.12s;
	}
	rect.played {
		fill: var(--wave-played, currentColor);
	}
	.live rect {
		fill: var(--wave-played, currentColor);
		transform-box: fill-box;
		transform-origin: center;
		animation: grow 0.28s cubic-bezier(0.2, 0.9, 0.3, 1.2) both;
	}
	@keyframes grow {
		from {
			transform: scaleY(0.1);
			opacity: 0;
		}
	}
	@media (prefers-reduced-motion: reduce) {
		.live rect {
			animation: none;
		}
	}
</style>
