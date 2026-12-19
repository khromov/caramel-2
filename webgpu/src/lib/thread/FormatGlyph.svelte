<!-- Format glyphs, 16 px grid like ToneGlyph: rabbit (Fast, int8) · cat (Balanced, Q4_K_M) · mouse (Compact, Q4_K_S) · elephant (Reference, bf16). Coloured by --f-* in ThreadApp's theme. -->
<script lang="ts">
	import type { Format } from '../app/studio.svelte';
	let { id, size = 14 }: { id: Format; size?: number } = $props();
</script>

<svg
	class="fg {id}"
	width={size}
	height={size}
	viewBox="0 0 16 16"
	fill="none"
	stroke="currentColor"
	stroke-width="1.6"
	stroke-linecap="round"
	stroke-linejoin="round"
	aria-hidden="true"
	focusable="false"
>
	{#if id === 'q8'}
		<path d="M6.1 6.9C4.9 5.3 4.6 2.4 5.6 1.8c1-.6 2.1 1.9 2 4.6"/><path d="M9.9 6.9c1.2-1.6 1.5-4.5.5-5.1-1-.6-2.1 1.9-2 4.6"/><circle cx="8" cy="10.2" r="4.1"/><circle cx="6.5" cy="9.7" r=".55" fill="currentColor" stroke="none"/><circle cx="9.5" cy="9.7" r=".55" fill="currentColor" stroke="none"/><path d="M7.4 11.6l.6.5.6-.5"/>
	{:else if id === 'q4_k_m'}
		<path d="M3.3 7.2 3.6 2.4l3 2.6h2.8l3-2.6.3 4.8c.8 1.1 1 2.3.8 3.4-.5 2.4-2.8 3.8-5.5 3.8s-5-1.4-5.5-3.8c-.2-1.1 0-2.3.8-3.4z"/><circle cx="6.2" cy="8.9" r=".55" fill="currentColor" stroke="none"/><circle cx="9.8" cy="8.9" r=".55" fill="currentColor" stroke="none"/><path d="M7.4 10.6l.6.5.6-.5"/>
	{:else if id === 'q4_k_s'}
		<circle cx="4.4" cy="5.6" r="2.3"/><circle cx="11.6" cy="5.6" r="2.3"/><path d="M5.3 7.6a3.6 3.6 0 1 0 5.4 0"/><path d="M6.4 6.5a3.6 3.6 0 0 1 3.2 0"/><circle cx="6.7" cy="9.3" r=".5" fill="currentColor" stroke="none"/><circle cx="9.3" cy="9.3" r=".5" fill="currentColor" stroke="none"/><circle cx="8" cy="11.2" r=".6" fill="currentColor" stroke="none"/>
	{:else}
		<path d="M5.2 4.6C3 3.6 1.2 4.8 1.4 7.2c.2 2.3 1.9 3.6 3.9 3"/><path d="M10.8 4.6c2.2-1 4-.2 3.8 2.6-.2 2.3-1.9 3.6-3.9 3"/><path d="M5 9.6C4.4 5.6 5.9 3.4 8 3.4s3.6 2.2 3 6.2c-.3 1.4-1.2 2.2-2.2 2.4v1.3c0 .9.7 1.3 1.4.9"/><path d="M7.2 12C6.2 11.8 5.3 11 5 9.6"/><circle cx="6.6" cy="7.4" r=".55" fill="currentColor" stroke="none"/><circle cx="9.4" cy="7.4" r=".55" fill="currentColor" stroke="none"/>
	{/if}
</svg>

<style>
	.fg {
		display: inline-block;
		flex: none;
		vertical-align: -0.15em;
	}
	.q8 {
		color: var(--f-fast, currentColor);
	}
	.q4_k_m {
		color: var(--f-balanced, currentColor);
	}
	.q4_k_s {
		color: var(--f-compact, currentColor);
	}
	.bf16 {
		color: var(--f-reference, currentColor);
	}
</style>
