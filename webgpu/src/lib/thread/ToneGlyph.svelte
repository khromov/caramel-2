<!-- 14 px tone glyphs: ◯ normal · ◔ thinking · ◡ happy · ✶ excited · ▬ serious · ))) shout · ✎ custom -->
<script lang="ts">
	import type { ToneKey } from './util';
	let { id, size = 14 }: { id: ToneKey; size?: number } = $props();
</script>

<svg
	class="tg"
	width={size}
	height={size}
	viewBox="0 0 16 16"
	fill="none"
	stroke="currentColor"
	stroke-width="1.75"
	stroke-linecap="round"
	stroke-linejoin="round"
	aria-hidden="true"
	focusable="false"
>
	{#if id === 'normal'}
		<circle cx="8" cy="8" r="5.4" />
	{:else if id === 'thinking'}
		<circle cx="8" cy="8" r="5.4" /><path d="M8 8V2.6A5.4 5.4 0 0 1 13.4 8z" fill="currentColor" stroke="none" />
	{:else if id === 'happy'}
		<path d="M2.8 6.2a5.2 5.2 0 0 0 10.4 0" />
	{:else if id === 'excited'}
		<path d="M8 2.2v11.6M3 5.1l10 5.8M3 10.9l10-5.8" />
	{:else if id === 'serious'}
		<rect x="2.2" y="6.1" width="11.6" height="3.8" rx="1.1" fill="currentColor" stroke="none" />
	{:else if id === 'shout'}
		<path d="M3.2 5.4a4 4 0 0 1 0 5.2" /><path d="M6.6 3.6a6.6 6.6 0 0 1 0 8.8" /><path d="M10 1.9a9.2 9.2 0 0 1 0 12.2" />
	{:else}
		<path d="M2.8 13.2l.7-2.9 7.3-7.3a1.4 1.4 0 0 1 2 0l.2.2a1.4 1.4 0 0 1 0 2l-7.3 7.3z" />
	{/if}
</svg>

<style>
	.tg {
		display: block;
		flex: none;
	}
</style>
