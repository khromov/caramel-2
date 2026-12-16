<!--
  Bars from a 0..1 envelope. `progress` (0..1) colours the played part; with `chunks`, each value is
  one streamed chunk and bars after `played` are drawn at 40 % (received but not heard yet).
-->
<script lang="ts">
	let {
		peaks = [],
		bars = 48,
		progress = 0,
		played = -1,
		height = 32,
		color = 'var(--text)',
		rest = 'var(--text-3)',
		chunks = false,
		label = ''
	}: {
		peaks?: number[];
		bars?: number;
		progress?: number;
		played?: number;
		height?: number;
		color?: string;
		rest?: string;
		chunks?: boolean;
		label?: string;
	} = $props();

	const values = $derived.by(() => {
		if (chunks) return peaks;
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
	const n = $derived(chunks ? Math.max(bars, values.length) : values.length);
	const scale = $derived(Math.max(0.25, ...values));
</script>

<svg
	class="wave"
	viewBox="0 0 {n * 4} {height}"
	preserveAspectRatio="none"
	style="height:{height}px"
	role={label ? 'img' : undefined}
	aria-label={label || undefined}
	aria-hidden={label ? undefined : 'true'}
>
	{#each values as v, i (i)}
		{@const h = Math.max(2, (Math.min(1, v / scale) * 0.92 + 0.04) * height)}
		{@const on = chunks ? i <= played : (i + 0.5) / n <= progress}
		<rect
			x={i * 4 + 0.6}
			y={(height - h) / 2}
			width="2.6"
			height={h}
			rx="1.3"
			fill={on ? color : rest}
			opacity={chunks && !on ? 0.4 : 1}
		/>
	{/each}
</svg>

<style>
	.wave {
		display: block;
		width: 100%;
	}
	rect {
		transition: fill 120ms;
	}
</style>
