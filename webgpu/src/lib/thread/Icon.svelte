<!-- 20 px line icons, 1.75 px stroke, rounded joins (inline SVG only). -->
<script lang="ts" module>
	export type IconName =
		| 'play' | 'stop' | 'retake' | 'lock' | 'unlock' | 'dice' | 'download' | 'more' | 'grip' | 'plus' | 'close'
		| 'chevL' | 'chevR' | 'chevD' | 'swap' | 'search' | 'compose' | 'info' | 'script' | 'grid' | 'enter' | 'check'
		| 'alert' | 'help' | 'sun' | 'moon' | 'auto' | 'trash' | 'up' | 'down' | 'panel' | 'pin' | 'edit' | 'clock' | 'copy'
		| 'chip' | 'paste' | 'wave' | 'restore' | 'mic' | 'github';
</script>

<script lang="ts">
	let { name, size = 20, stroke = 1.75 }: { name: IconName; size?: number; stroke?: number } = $props();
</script>

<svg
	class="icon"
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
		<path d="M8 5.8v12.4a.8.8 0 0 0 1.2.7l10-6.2a.8.8 0 0 0 0-1.4l-10-6.2A.8.8 0 0 0 8 5.8z" fill="currentColor" stroke="none" />
	{:else if name === 'stop'}
		<rect x="6.5" y="6.5" width="11" height="11" rx="2.2" fill="currentColor" stroke="none" />
	{:else if name === 'retake'}
		<path d="M4 12a8 8 0 1 0 2.4-5.7" /><path d="M4 4.5v4.2h4.2" />
	{:else if name === 'lock'}
		<rect x="5" y="10.5" width="14" height="10" rx="2.6" /><path d="M8.2 10.5V8a3.8 3.8 0 0 1 7.6 0v2.5" />
	{:else if name === 'unlock'}
		<rect x="5" y="10.5" width="14" height="10" rx="2.6" /><path d="M8.2 10.5V8a3.8 3.8 0 0 1 7.3-1.5" />
	{:else if name === 'dice'}
		<rect x="4" y="4" width="16" height="16" rx="4" />
		<circle cx="9" cy="9" r="1.25" fill="currentColor" stroke="none" /><circle cx="15" cy="15" r="1.25" fill="currentColor" stroke="none" />
		<circle cx="15" cy="9" r="1.25" fill="currentColor" stroke="none" /><circle cx="9" cy="15" r="1.25" fill="currentColor" stroke="none" />
	{:else if name === 'download'}
		<path d="M12 4v11" /><path d="M7 10.5l5 5 5-5" /><path d="M5 19.5h14" />
	{:else if name === 'more'}
		<circle cx="6" cy="12" r="1.6" fill="currentColor" stroke="none" /><circle cx="12" cy="12" r="1.6" fill="currentColor" stroke="none" />
		<circle cx="18" cy="12" r="1.6" fill="currentColor" stroke="none" />
	{:else if name === 'grip'}
		{#each [6, 12, 18] as y (y)}
			<circle cx="9" cy={y} r="1.45" fill="currentColor" stroke="none" /><circle cx="15" cy={y} r="1.45" fill="currentColor" stroke="none" />
		{/each}
	{:else if name === 'plus'}
		<path d="M12 5v14M5 12h14" />
	{:else if name === 'close'}
		<path d="M6.5 6.5l11 11M17.5 6.5l-11 11" />
	{:else if name === 'chevL'}
		<path d="M14.5 6l-6 6 6 6" />
	{:else if name === 'chevR'}
		<path d="M9.5 6l6 6-6 6" />
	{:else if name === 'chevD'}
		<path d="M6.5 9.5l5.5 5.5 5.5-5.5" />
	{:else if name === 'swap'}
		<path d="M5 8.5h13.5M15 5l3.5 3.5L15 12" /><path d="M19 15.5H5.5M9 12l-3.5 3.5L9 19" />
	{:else if name === 'search'}
		<circle cx="11" cy="11" r="6.5" /><path d="M16 16l4 4" />
	{:else if name === 'compose'}
		<path d="M11.5 4.5H7a2.5 2.5 0 0 0-2.5 2.5v10A2.5 2.5 0 0 0 7 19.5h10a2.5 2.5 0 0 0 2.5-2.5v-4.5" />
		<path d="M17.6 3.9a1.9 1.9 0 0 1 2.6 2.6L12.5 14l-3.4.9.9-3.4z" />
	{:else if name === 'info'}
		<circle cx="12" cy="12" r="8.5" /><path d="M12 11v5.5" /><circle cx="12" cy="7.9" r="1.1" fill="currentColor" stroke="none" />
	{:else if name === 'script'}
		<path d="M5 6.5h14M5 11h14M5 15.5h14M5 20h8" />
	{:else if name === 'grid'}
		<rect x="4" y="4" width="7" height="7" rx="2" /><rect x="13" y="4" width="7" height="7" rx="2" />
		<rect x="4" y="13" width="7" height="7" rx="2" /><rect x="13" y="13" width="7" height="7" rx="2" />
	{:else if name === 'enter'}
		<path d="M19 5v5.5a3.5 3.5 0 0 1-3.5 3.5H6" /><path d="M9.5 10.5L6 14l3.5 3.5" />
	{:else if name === 'check'}
		<path d="M5 12.5l4.5 4.5L19 7.5" />
	{:else if name === 'alert'}
		<circle cx="12" cy="12" r="8.5" /><path d="M12 7.5v5.5" /><circle cx="12" cy="16.3" r="1.1" fill="currentColor" stroke="none" />
	{:else if name === 'help'}
		<circle cx="12" cy="12" r="8.5" /><path d="M9.6 9.6a2.5 2.5 0 1 1 3.4 2.3c-.6.3-1 .8-1 1.5v.3" />
		<circle cx="12" cy="16.6" r="1.05" fill="currentColor" stroke="none" />
	{:else if name === 'sun'}
		<circle cx="12" cy="12" r="4" /><path d="M12 3v1.5M12 19.5V21M3 12h1.5M19.5 12H21M5.6 5.6l1 1M17.4 17.4l1 1M5.6 18.4l1-1M17.4 6.6l1-1" />
	{:else if name === 'moon'}
		<path d="M19.5 14.5A7.5 7.5 0 0 1 9.5 4.5a7.5 7.5 0 1 0 10 10z" />
	{:else if name === 'auto'}
		<circle cx="12" cy="12" r="8" /><path d="M12 4a8 8 0 0 1 0 16z" fill="currentColor" stroke="none" />
	{:else if name === 'trash'}
		<path d="M5 7h14" /><path d="M9.5 7V5h5v2" /><path d="M7 7l.9 12.5h8.2L17 7" />
	{:else if name === 'up'}
		<path d="M12 19V5.5M6.5 11L12 5.5 17.5 11" />
	{:else if name === 'down'}
		<path d="M12 5v13.5M6.5 13l5.5 5.5 5.5-5.5" />
	{:else if name === 'panel'}
		<rect x="3.5" y="5" width="17" height="14" rx="3" /><path d="M14.5 5v14" />
	{:else if name === 'pin'}
		<path d="M9 4h6l-1 5 3.2 3.2H6.8L10 9z" /><path d="M12 12.2V20" />
	{:else if name === 'edit'}
		<path d="M4.5 19.5l.9-3.9L15.8 5.2a1.9 1.9 0 0 1 2.7 0l.3.3a1.9 1.9 0 0 1 0 2.7L8.4 18.6z" />
	{:else if name === 'clock'}
		<circle cx="12" cy="12" r="8.5" /><path d="M12 7.5V12l3 2" />
	{:else if name === 'copy'}
		<rect x="8.5" y="8.5" width="11" height="11" rx="2.5" /><path d="M15.5 8.5V6.5a2 2 0 0 0-2-2h-7a2 2 0 0 0-2 2v7a2 2 0 0 0 2 2h2" />
	{:else if name === 'chip'}
		<rect x="7" y="7" width="10" height="10" rx="2" /><path d="M10 3.5V7M14 3.5V7M10 17v3.5M14 17v3.5M3.5 10H7M3.5 14H7M17 10h3.5M17 14h3.5" />
	{:else if name === 'paste'}
		<rect x="5.5" y="5" width="13" height="15.5" rx="2.5" /><path d="M9.5 5V3.8h5V5" /><path d="M9 11h6M9 15h4" />
	{:else if name === 'wave'}
		<path d="M4 10v4M8 7v10M12 4.5v15M16 8v8M20 10.5v3" />
	{:else if name === 'restore'}
		<path d="M4.5 12a7.5 7.5 0 1 0 2.2-5.3L4.5 9" /><path d="M4.5 4.5V9H9" /><path d="M12 8.5V12l2.5 1.5" />
	{:else if name === 'mic'}
		<rect x="9" y="3.5" width="6" height="11" rx="3" /><path d="M6 11.5a6 6 0 0 0 12 0M12 17.5v3" />
	{:else if name === 'github'}
		<path
			fill="currentColor"
			stroke="none"
			d="M12 2.5a9.5 9.5 0 0 0-3 18.52c.48.09.65-.21.65-.46v-1.7c-2.66.58-3.22-1.13-3.22-1.13-.44-1.1-1.06-1.4-1.06-1.4-.87-.6.07-.59.07-.59.96.07 1.46.98 1.46.98.85 1.46 2.24 1.04 2.79.8.09-.62.33-1.04.6-1.28-2.12-.24-4.35-1.06-4.35-4.73 0-1.05.37-1.9.98-2.57-.1-.24-.43-1.21.09-2.53 0 0 .8-.26 2.62.98a9.1 9.1 0 0 1 4.78 0c1.82-1.24 2.62-.98 2.62-.98.52 1.32.19 2.29.09 2.53.61.67.98 1.52.98 2.57 0 3.68-2.24 4.49-4.37 4.72.34.3.65.88.65 1.78v2.64c0 .25.17.56.66.46A9.5 9.5 0 0 0 12 2.5z"
		/>
	{/if}
</svg>

<style>
	.icon {
		display: block;
		flex: none;
	}
</style>
