<!-- Generated tile art: stripes, halftone dots, waves or grooves on the category colour, chosen by a hash. -->
<script lang="ts">
	import { hash } from './util';

	let { seed, color }: { seed: string; color: string } = $props();

	const uid = `ca-${Math.random().toString(36).slice(2, 9)}`;
	const h = $derived(hash(seed));
	const kind = $derived(h % 4);
	const tilt = $derived(25 + (h % 40));

	const dots = $derived.by(() => {
		const out: { x: number; y: number; r: number }[] = [];
		const fromRight = (h >> 3) % 2 === 0;
		for (let y = 8; y < 168; y += 15)
			for (let x = 8; x < 248; x += 15) {
				const t = fromRight ? x / 240 : 1 - x / 240;
				const r = 0.6 + 5.4 * t * (0.55 + 0.45 * Math.sin((y + h) / 40));
				if (r > 0.9) out.push({ x: x + ((y / 15) % 2) * 7, y, r });
			}
		return out;
	});

	const waves = $derived.by(() => {
		const out: string[] = [];
		const amp = 6 + (h % 9);
		const len = 34 + (h % 30);
		for (let k = 0; k < 9; k++) {
			const y0 = 6 + k * 19;
			let d = `M-10 ${y0}`;
			for (let x = -10; x <= 250; x += 8) d += ` L${x} ${(y0 + amp * Math.sin((x + k * 11 + h) / len)).toFixed(1)}`;
			out.push(d);
		}
		return out;
	});
</script>

<svg class="art" viewBox="0 0 240 160" preserveAspectRatio="xMidYMid slice" aria-hidden="true" focusable="false">
	<defs>
		<pattern id="{uid}-s" width="20" height="20" patternUnits="userSpaceOnUse" patternTransform="rotate({tilt})">
			<rect width="8" height="20" fill="rgba(10,10,14,0.16)" />
		</pattern>
		<radialGradient id="{uid}-g" cx="0.15" cy="0.05" r="0.9">
			<stop offset="0" stop-color="#fff" stop-opacity="0.32" />
			<stop offset="0.6" stop-color="#fff" stop-opacity="0" />
		</radialGradient>
	</defs>
	<rect width="240" height="160" fill={color} />
	{#if kind === 0}
		<rect width="240" height="160" fill="url(#{uid}-s)" />
	{:else if kind === 1}
		<g fill="rgba(10,10,14,0.2)">
			{#each dots as d, i (i)}<circle cx={d.x} cy={d.y} r={d.r} />{/each}
		</g>
	{:else if kind === 2}
		<g fill="none" stroke="rgba(10,10,14,0.2)" stroke-width="5" stroke-linecap="round">
			{#each waves as d, i (i)}<path {d} />{/each}
		</g>
	{:else}
		<g fill="none" stroke="rgba(10,10,14,0.17)" stroke-width="4">
			{#each Array(11) as _, i (i)}<circle cx="205" cy="150" r={18 + i * 14} />{/each}
		</g>
	{/if}
	<rect width="240" height="160" fill="url(#{uid}-g)" />
</svg>

<style>
	.art {
		position: absolute;
		inset: 0;
		width: 100%;
		height: 100%;
		display: block;
	}
</style>
