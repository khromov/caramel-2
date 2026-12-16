<!-- Chunky inline-SVG icons for the Caramel Box (24 px grid, 2.5 px round strokes). -->
<script lang="ts">
	let { name, size = 24, stroke = 2.5 }: { name: string; size?: number; stroke?: number } = $props();
</script>

<svg
	class="ic"
	width={size}
	height={size}
	viewBox="0 0 24 24"
	fill="none"
	stroke="currentColor"
	stroke-width={stroke}
	stroke-linecap="round"
	stroke-linejoin="round"
	aria-hidden="true"
	focusable="false"
>
	{#if name === 'play'}
		<path d="M8 5.5v13l10.5-6.5z" fill="currentColor" />
	{:else if name === 'stop'}
		<rect x="6.5" y="6.5" width="11" height="11" rx="1.5" fill="currentColor" />
	{:else if name === 'lock'}
		<rect x="5" y="11" width="14" height="10" rx="2.5" /><path d="M8.5 11V8a3.5 3.5 0 0 1 7 0v3" />
	{:else if name === 'unlock'}
		<rect x="5" y="11" width="14" height="10" rx="2.5" /><path d="M8.5 11V8a3.5 3.5 0 0 1 6.6-1.6" />
	{:else if name === 'dice'}
		<rect x="3.5" y="3.5" width="17" height="17" rx="4" />
		<circle cx="8.5" cy="8.5" r="1.1" fill="currentColor" /><circle cx="15.5" cy="15.5" r="1.1" fill="currentColor" />
		<circle cx="12" cy="12" r="1.1" fill="currentColor" /><circle cx="15.5" cy="8.5" r="1.1" fill="currentColor" />
		<circle cx="8.5" cy="15.5" r="1.1" fill="currentColor" />
	{:else if name === 'swap'}
		<path d="M4 8h15l-3.5-3.5M20 16H5l3.5 3.5" />
	{:else if name === 'left'}
		<path d="M14.5 6l-6 6 6 6" />
	{:else if name === 'right'}
		<path d="M9.5 6l6 6-6 6" />
	{:else if name === 'up'}
		<path d="M6 14.5l6-6 6 6" />
	{:else if name === 'down'}
		<path d="M6 9.5l6 6 6-6" />
	{:else if name === 'plus'}
		<path d="M12 5v14M5 12h14" />
	{:else if name === 'x'}
		<path d="M6.5 6.5l11 11M17.5 6.5l-11 11" />
	{:else if name === 'download'}
		<path d="M12 4v11M7.5 10.5L12 15l4.5-4.5M5 20h14" />
	{:else if name === 'more'}
		<circle cx="12" cy="5.5" r="1.3" fill="currentColor" /><circle cx="12" cy="12" r="1.3" fill="currentColor" /><circle cx="12" cy="18.5" r="1.3" fill="currentColor" />
	{:else if name === 'help'}
		<circle cx="12" cy="12" r="9" /><path d="M9.5 9.3a2.6 2.6 0 0 1 5 1c0 1.8-2.5 2.2-2.5 4" /><circle cx="12" cy="17.3" r=".6" fill="currentColor" />
	{:else if name === 'cart'}
		<path d="M5 3.5h14v17H5z" /><path d="M8.5 3.5v6h7v-6" /><path d="M8 20.5v-3M11 20.5v-3M14 20.5v-3M17 20.5v-3" stroke-width="1.6" />
	{:else if name === 'paper'}
		<path d="M6 3.5h12v17l-2-1.5-2 1.5-2-1.5-2 1.5-2-1.5-2 1.5z" /><path d="M9 8h6M9 11.5h6M9 15h3.5" />
	{:else if name === 'eject'}
		<path d="M12 5l7 8H5z" /><path d="M5 18.5h14" />
	{:else if name === 'bolt'}
		<path d="M13 3L5.5 13.5h6L10.5 21 18.5 10h-6z" />
	{:else if name === 'star'}
		<path d="M12 3.5l2.6 5.4 5.9.8-4.3 4.1 1 5.8L12 16.8 6.8 19.6l1-5.8-4.3-4.1 5.9-.8z" />
	{:else if name === 'bounce'}
		<path d="M4 15c3 0 3-8 6-8s3 10 6 10 2.5-5 4-5" /><path d="M4 20h16" />
	{:else if name === 'rec'}
		<circle cx="12" cy="12" r="6" fill="currentColor" stroke="none" />
	{:else if name === 'info'}
		<circle cx="12" cy="12" r="9" /><path d="M12 11v6" /><circle cx="12" cy="7.5" r=".6" fill="currentColor" />
	{:else if name === 'retake'}
		<path d="M19.5 12a7.5 7.5 0 1 1-2.2-5.3" /><path d="M19.5 4v4.5H15" />
	{:else if name === 'back'}
		<path d="M10 7L5 12l5 5" /><path d="M5 12h9a5 5 0 0 1 0 10h-1" />
	{:else if name === 'tone-normal'}
		<circle cx="12" cy="12" r="7.5" />
	{:else if name === 'tone-thinking'}
		<circle cx="12" cy="12" r="7.5" /><path d="M12 4.5A7.5 7.5 0 0 1 19.5 12H12z" fill="currentColor" />
	{:else if name === 'tone-happy'}
		<path d="M4.5 9.5a7.5 7.5 0 0 0 15 0" />
	{:else if name === 'tone-excited'}
		<path d="M12 3.5v17M4.6 7.75l14.8 8.5M4.6 16.25l14.8-8.5" />
	{:else if name === 'tone-serious'}
		<path d="M4 12h16" stroke-width="5" stroke-linecap="butt" />
	{:else if name === 'tone-shout'}
		<path d="M6.5 8a5.5 5.5 0 0 1 0 8M11 5.5a9 9 0 0 1 0 13M15.5 3a12.5 12.5 0 0 1 0 18" />
	{:else if name === 'tone-custom'}
		<path d="M4.5 19.5l1-4.5L16 4.5l3.5 3.5L9 18.5z" /><path d="M13.5 7l3.5 3.5" />
	{/if}
</svg>

<style>
	.ic {
		display: block;
		flex: none;
	}
</style>
