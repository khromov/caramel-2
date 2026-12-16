<!-- Inline 16 px icons: 1.5 px strokes with square caps; transport glyphs are filled. -->
<script lang="ts" module>
	export type IconName =
		| 'record'
		| 'stop'
		| 'play'
		| 'take'
		| 'lock'
		| 'unlock'
		| 'dice'
		| 'download'
		| 'chevron'
		| 'plus'
		| 'x'
		| 'search'
		| 'phrases'
		| 'scenes'
		| 'takes'
		| 'pause'
		| 'edit'
		| 'swap'
		| 'more'
		| 'grip'
		| 'warn'
		| 'check'
		| 'left'
		| 'right'
		| 'up'
		| 'down'
		| 'trash'
		| 'reload'
		| 'chip'
		| 'bolt'
		| 'star'
		| 'info'
		| 'lanes'
		| 'script'
		| 'session'
		| 'help'
		| 'recreate'
		| 'export'
		| 'continue';
</script>

<script lang="ts">
	let { name, size = 16, label }: { name: IconName; size?: number; label?: string } = $props();
</script>

<svg
	class="icon"
	width={size}
	height={size}
	viewBox="0 0 16 16"
	fill="none"
	stroke="currentColor"
	stroke-width="1.5"
	stroke-linecap="square"
	stroke-linejoin="miter"
	role={label ? 'img' : undefined}
	aria-label={label}
	aria-hidden={label ? undefined : 'true'}
	focusable="false"
>
	{#if name === 'record'}
		<circle cx="8" cy="8" r="5" fill="currentColor" stroke="none" />
	{:else if name === 'stop'}
		<rect x="3.5" y="3.5" width="9" height="9" rx="1" fill="currentColor" stroke="none" />
	{:else if name === 'play'}
		<path d="M4.5 2.8v10.4L13 8z" fill="currentColor" stroke="none" />
	{:else if name === 'take'}
		<path d="M13 8a5 5 0 1 1-1.6-3.7" /><path d="M12.6 1.8v3.1H9.5" />
	{:else if name === 'lock'}
		<rect x="3" y="7" width="10" height="7" rx="1" /><path d="M5.2 7V5a2.8 2.8 0 0 1 5.6 0v2" /><path d="M8 9.8v1.4" />
	{:else if name === 'unlock'}
		<rect x="3" y="7" width="10" height="7" rx="1" /><path d="M5.2 7V5a2.8 2.8 0 0 1 5.4-1" /><path d="M8 9.8v1.4" />
	{:else if name === 'dice'}
		<rect x="2.5" y="2.5" width="11" height="11" rx="2" /><circle cx="5.6" cy="5.6" r=".9" fill="currentColor" stroke="none" /><circle cx="10.4" cy="10.4" r=".9" fill="currentColor" stroke="none" /><circle cx="8" cy="8" r=".9" fill="currentColor" stroke="none" /><circle cx="10.4" cy="5.6" r=".9" fill="currentColor" stroke="none" /><circle cx="5.6" cy="10.4" r=".9" fill="currentColor" stroke="none" />
	{:else if name === 'download'}
		<path d="M8 2.5v7.5" /><path d="M4.8 7.2 8 10.4l3.2-3.2" /><path d="M3 13.5h10" />
	{:else if name === 'chevron'}
		<path d="m4.5 6.2 3.5 3.5 3.5-3.5" />
	{:else if name === 'plus'}
		<path d="M8 3v10M3 8h10" />
	{:else if name === 'x'}
		<path d="m4 4 8 8M12 4l-8 8" />
	{:else if name === 'search'}
		<circle cx="7" cy="7" r="4.2" /><path d="m10.2 10.2 3.3 3.3" />
	{:else if name === 'phrases'}
		<path d="M6 12.2V3.5l7-1.3v8.7" /><circle cx="4.2" cy="12.2" r="1.8" /><circle cx="11.2" cy="10.9" r="1.8" />
	{:else if name === 'scenes'}
		<path d="M2.5 4h11M2.5 8h11M2.5 12h7" />
	{:else if name === 'takes'}
		<circle cx="8" cy="8" r="5.5" /><path d="M8 4.8V8l2.2 1.6" />
	{:else if name === 'pause'}
		<path d="M5.5 3.5v9M10.5 3.5v9" />
	{:else if name === 'edit'}
		<path d="m10.5 2.8 2.7 2.7-7.5 7.5H3v-2.7z" />
	{:else if name === 'swap'}
		<path d="M2.5 5.5h10.5M10.5 3l2.5 2.5-2.5 2.5" /><path d="M13.5 10.5H3M5.5 8 3 10.5 5.5 13" />
	{:else if name === 'more'}
		<circle cx="8" cy="3.5" r="1.1" fill="currentColor" stroke="none" /><circle cx="8" cy="8" r="1.1" fill="currentColor" stroke="none" /><circle cx="8" cy="12.5" r="1.1" fill="currentColor" stroke="none" />
	{:else if name === 'grip'}
		<circle cx="6" cy="4" r="1" fill="currentColor" stroke="none" /><circle cx="10" cy="4" r="1" fill="currentColor" stroke="none" /><circle cx="6" cy="8" r="1" fill="currentColor" stroke="none" /><circle cx="10" cy="8" r="1" fill="currentColor" stroke="none" /><circle cx="6" cy="12" r="1" fill="currentColor" stroke="none" /><circle cx="10" cy="12" r="1" fill="currentColor" stroke="none" />
	{:else if name === 'warn'}
		<path d="M8 2.2 14.2 13H1.8z" /><path d="M8 6.5v3" /><path d="M8 11.2v.3" />
	{:else if name === 'check'}
		<path d="m3 8.5 3 3 7-7" />
	{:else if name === 'left'}
		<path d="M10 3.5 5.5 8l4.5 4.5" />
	{:else if name === 'right'}
		<path d="M6 3.5 10.5 8 6 12.5" />
	{:else if name === 'up'}
		<path d="M3.5 10 8 5.5l4.5 4.5" />
	{:else if name === 'down'}
		<path d="M3.5 6 8 10.5 12.5 6" />
	{:else if name === 'trash'}
		<path d="M2.8 4.2h10.4" /><path d="M6 4.2V2.6h4v1.6" /><path d="M4.2 4.2l.7 9.3h6.2l.7-9.3" />
	{:else if name === 'reload'}
		<path d="M2.8 8a5.2 5.2 0 0 1 9-3.5" /><path d="M12.2 1.8v2.9H9.3" /><path d="M13.2 8a5.2 5.2 0 0 1-9 3.5" /><path d="M3.8 14.2v-2.9h2.9" />
	{:else if name === 'chip'}
		<rect x="4" y="4" width="8" height="8" rx="1" /><path d="M6.5 1.8V4M9.5 1.8V4M6.5 12v2.2M9.5 12v2.2M1.8 6.5H4M1.8 9.5H4M12 6.5h2.2M12 9.5h2.2" />
	{:else if name === 'bolt'}
		<path d="M9 1.8 3.8 9h4l-1 5.2L12.2 7h-4z" />
	{:else if name === 'star'}
		<path d="m8 2 1.8 3.8 4.1.5-3 2.8.8 4.1L8 11.2l-3.7 2 .8-4.1-3-2.8 4.1-.5z" />
	{:else if name === 'info'}
		<circle cx="8" cy="8" r="5.8" /><path d="M8 7.2v4" /><path d="M8 4.8v.3" />
	{:else if name === 'lanes'}
		<rect x="2" y="3" width="12" height="4" rx="1" /><rect x="2" y="9" width="12" height="4" rx="1" />
	{:else if name === 'script'}
		<path d="M5.5 4.5 2.5 8l3 3.5M10.5 4.5l3 3.5-3 3.5" />
	{:else if name === 'session'}
		<path d="M2 4.5h3M2 8h6M2 11.5h4" /><rect x="9.5" y="3" width="4.5" height="3" rx=".6" /><rect x="7.5" y="10" width="6.5" height="3" rx=".6" />
	{:else if name === 'help'}
		<circle cx="8" cy="8" r="5.8" /><path d="M6.2 6.3a1.9 1.9 0 1 1 2.6 1.8c-.5.2-.8.6-.8 1.1v.4" /><path d="M8 11.4v.3" />
	{:else if name === 'recreate'}
		<path d="M3 3v3.5h3.5" /><path d="M3.4 6.2A5 5 0 1 1 3.2 9.5" />
	{:else if name === 'export'}
		<path d="M8 10V2.5" /><path d="M4.8 5.7 8 2.5l3.2 3.2" /><path d="M2.8 9v4.5h10.4V9" />
	{:else if name === 'continue'}
		<path d="M4 3v5.5h8" /><path d="m9.5 6 2.5 2.5L9.5 11" />
	{/if}
</svg>

<style>
	.icon {
		flex: none;
		display: block;
	}
</style>
