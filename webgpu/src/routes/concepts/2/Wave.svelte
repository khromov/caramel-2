<!-- Mirrored bar waveform from a 0..1 envelope; the part before `progress` is drawn solid. -->
<script lang="ts">
	import { resample } from './ui';

	let {
		peaks,
		color = 'currentColor',
		progress = -1,
		bar = 3,
		gap = 1,
		dim = 0.55
	}: { peaks: number[]; color?: string; progress?: number; bar?: number; gap?: number; dim?: number } = $props();

	let w = $state(0);
	let h = $state(0);
	const n = $derived(Math.max(1, Math.floor(w / bar)));
	const vals = $derived(resample(peaks, n));

	function path(from: number, to: number): string {
		let d = '';
		const mid = h / 2;
		for (let i = from; i < to; i++) {
			const a = Math.max(0.6, Math.pow(vals[i] ?? 0, 0.7) * mid);
			d += `M${i * bar} ${(mid - a).toFixed(1)}h${bar - gap}v${(2 * a).toFixed(1)}h${-(bar - gap)}z`;
		}
		return d;
	}
	const split = $derived(progress < 0 ? n : Math.round(Math.min(1, progress) * n));
	const played = $derived(w && h ? path(0, split) : '');
	const rest = $derived(w && h ? path(split, n) : '');
</script>

<span class="wave" bind:clientWidth={w} bind:clientHeight={h}>
	{#if w && h}
		<svg width={w} height={h} aria-hidden="true">
			<path d={played} fill={color} />
			<path d={rest} fill={color} opacity={progress < 0 ? 1 : dim} />
		</svg>
	{/if}
</span>

<style>
	.wave {
		display: block;
		width: 100%;
		height: 100%;
		min-height: 4px;
		overflow: hidden;
	}
	svg {
		display: block;
	}
</style>
