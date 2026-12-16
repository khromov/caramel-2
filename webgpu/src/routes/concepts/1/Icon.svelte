<!-- The few icons the Broadsheet uses: 16 px, 1.25 px strokes, in the current ink colour. -->
<script lang="ts" module>
	export type IconName =
		| 'play'
		| 'stop'
		| 'retake'
		| 'lock'
		| 'unlock'
		| 'dice'
		| 'more'
		| 'grip'
		| 'search'
		| 'moon'
		| 'sun'
		| 'menu'
		| 'up'
		| 'down'
		| 'close'
		| 'plus'
		| 'warning'
		| 'send'
		| 'chevron'
		| 'queued'
		| 'rendering'
		| 'done'
		| 'failed'
		| 'swap';
</script>

<script lang="ts">
	let { name, size = 16 }: { name: IconName; size?: number } = $props();
</script>

<svg
	class="icon"
	width={size}
	height={size}
	viewBox="0 0 16 16"
	fill="none"
	stroke="currentColor"
	stroke-width="1.25"
	stroke-linecap="square"
	stroke-linejoin="miter"
	aria-hidden="true"
	focusable="false"
>
	{#if name === 'play'}
		<path d="M4.5 2.75v10.5L13 8z" fill="currentColor" stroke="none" />
	{:else if name === 'stop'}
		<rect x="3.5" y="3.5" width="9" height="9" fill="currentColor" stroke="none" />
	{:else if name === 'retake'}
		<path d="M13 8.2A5 5 0 1 1 11.4 4.4" stroke-linecap="round" />
		<path d="M12.6 1.9v3h-3" />
	{:else if name === 'lock'}
		<rect x="3.25" y="7.25" width="9.5" height="6.5" />
		<path d="M5.25 7.25V5a2.75 2.75 0 0 1 5.5 0v2.25" />
	{:else if name === 'unlock'}
		<rect x="3.25" y="7.25" width="9.5" height="6.5" />
		<path d="M5.25 7.25V5a2.75 2.75 0 0 1 5.3-1" />
	{:else if name === 'dice'}
		<rect x="2.5" y="2.5" width="11" height="11" />
		<circle cx="5.5" cy="5.5" r="0.9" fill="currentColor" stroke="none" />
		<circle cx="8" cy="8" r="0.9" fill="currentColor" stroke="none" />
		<circle cx="10.5" cy="10.5" r="0.9" fill="currentColor" stroke="none" />
	{:else if name === 'more'}
		<circle cx="8" cy="3.5" r="1.1" fill="currentColor" stroke="none" />
		<circle cx="8" cy="8" r="1.1" fill="currentColor" stroke="none" />
		<circle cx="8" cy="12.5" r="1.1" fill="currentColor" stroke="none" />
	{:else if name === 'grip'}
		{#each [3.5, 8, 12.5] as y (y)}
			<circle cx="6" cy={y} r="1" fill="currentColor" stroke="none" />
			<circle cx="10" cy={y} r="1" fill="currentColor" stroke="none" />
		{/each}
	{:else if name === 'search'}
		<circle cx="7" cy="7" r="4.25" />
		<path d="M10.2 10.2l3.3 3.3" />
	{:else if name === 'moon'}
		<path d="M13.2 10.1A5.6 5.6 0 0 1 5.9 2.8a5.6 5.6 0 1 0 7.3 7.3z" stroke-linejoin="round" />
	{:else if name === 'sun'}
		<circle cx="8" cy="8" r="2.75" />
		<path d="M8 1.25v1.6M8 13.15v1.6M1.25 8h1.6M13.15 8h1.6M3.2 3.2l1.15 1.15M11.65 11.65l1.15 1.15M3.2 12.8l1.15-1.15M11.65 4.35l1.15-1.15" />
	{:else if name === 'menu'}
		<path d="M2.5 4.5h11M2.5 8h11M2.5 11.5h11" />
	{:else if name === 'up'}
		<path d="M8 13V3.5M4 7.25 8 3.25l4 4" />
	{:else if name === 'down'}
		<path d="M8 3v9.5M4 8.75l4 4 4-4" />
	{:else if name === 'close'}
		<path d="M3.75 3.75l8.5 8.5M12.25 3.75l-8.5 8.5" />
	{:else if name === 'plus'}
		<path d="M8 3v10M3 8h10" />
	{:else if name === 'warning'}
		<path d="M8 2.2 14.3 13.3H1.7z" stroke-linejoin="round" />
		<path d="M8 6.5v3.2" />
		<circle cx="8" cy="11.4" r="0.75" fill="currentColor" stroke="none" />
	{:else if name === 'send'}
		<path d="M3 2.75h10" />
		<path d="M8 14V5.5M4.5 9 8 5.5 11.5 9" />
	{:else if name === 'chevron'}
		<path d="M4 6.25 8 10.25l4-4" />
	{:else if name === 'queued'}
		<circle cx="8" cy="8" r="4.25" />
	{:else if name === 'rendering'}
		<circle cx="8" cy="8" r="4.25" />
		<path d="M8 3.75a4.25 4.25 0 0 1 0 8.5z" fill="currentColor" stroke="none" />
	{:else if name === 'done'}
		<circle cx="8" cy="8" r="4.25" fill="currentColor" />
	{:else if name === 'failed'}
		<path d="M4.5 4.5l7 7M11.5 4.5l-7 7" />
	{:else if name === 'swap'}
		<path d="M3 5.5h9.5M10 3l2.5 2.5L10 8M13 10.5H3.5M6 8l-2.5 2.5L6 13" />
	{/if}
</svg>

<style>
	.icon {
		flex: none;
		display: block;
	}
</style>
