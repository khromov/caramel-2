<!-- Tone glyphs: ◯ normal · ◔ thinking · ◡ happy · ✶ excited · ▬ serious · ))) shout · ✎ custom. -->
<script lang="ts">
	let { id, size = 16 }: { id: string; size?: number } = $props();
</script>

<svg width={size} height={size} viewBox="0 0 20 20" aria-hidden="true" focusable="false" class="g">
	{#if id === 'normal'}
		<circle cx="10" cy="10" r="6.5" fill="none" stroke="currentColor" stroke-width="2" />
	{:else if id === 'thinking'}
		<circle cx="10" cy="10" r="6.5" fill="none" stroke="currentColor" stroke-width="2" />
		<path d="M10 3.5A6.5 6.5 0 0 1 16.5 10H10Z" fill="currentColor" />
	{:else if id === 'happy'}
		<path d="M3.5 8.5a6.5 6.5 0 0 0 13 0" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" />
	{:else if id === 'excited'}
		<path
			d="M10 2.2 11.6 7.3 16.8 6 13.2 10l3.6 4-5.2-1.3L10 17.8 8.4 12.7 3.2 14 6.8 10 3.2 6l5.2 1.3Z"
			fill="currentColor"
		/>
	{:else if id === 'serious'}
		<rect x="3" y="8" width="14" height="4.2" rx="1.2" fill="currentColor" />
	{:else if id === 'shout'}
		<g fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round">
			<path d="M5 6.5a5 5 0 0 1 0 7" />
			<path d="M9 4.5a8 8 0 0 1 0 11" />
			<path d="M13 2.8a10.5 10.5 0 0 1 0 14.4" />
		</g>
	{:else}
		<path d="M4 16h3.2L16 7.2 12.8 4 4 12.8Z" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linejoin="round" />
	{/if}
</svg>

<style>
	.g {
		display: block;
		flex: none;
	}
</style>
