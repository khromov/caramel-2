<!-- Inline SVG icons for Crate: solid for transport (play, stop, star), 2 px strokes otherwise. -->
<script lang="ts" module>
	const S = (d: string) => `<path d="${d}" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>`;
	const F = (d: string) => `<path d="${d}" fill="currentColor"/>`;

	export const ICONS = {
		play: F('M8 5.6v12.8c0 .8.9 1.3 1.6.9l10.1-6.4a1.05 1.05 0 0 0 0-1.8L9.6 4.7C8.9 4.3 8 4.8 8 5.6Z'),
		stop: F('M7 6h10a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1H7a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1Z'),
		star: F('m12 3.2 2.6 5.5 6 .7-4.4 4.1 1.2 5.9L12 16.5l-5.4 2.9 1.2-5.9-4.4-4.1 6-.7Z'),
		starOutline: S('m12 3.2 2.6 5.5 6 .7-4.4 4.1 1.2 5.9L12 16.5l-5.4 2.9 1.2-5.9-4.4-4.1 6-.7Z'),
		search: S('M10.5 17a6.5 6.5 0 1 0 0-13 6.5 6.5 0 0 0 0 13Zm4.6-1.9L20 20'),
		chevronDown: S('m6 9 6 6 6-6'),
		chevronRight: S('m9 6 6 6-6 6'),
		chevronLeft: S('m15 6-6 6 6 6'),
		x: S('M6 6l12 12M18 6 6 18'),
		plus: S('M12 5v14M5 12h14'),
		lock: S('M7 11V8a5 5 0 0 1 10 0v3M6 11h12v9H6z') + F('M12 14.2a1.4 1.4 0 0 1 .8 2.55V18h-1.6v-1.25A1.4 1.4 0 0 1 12 14.2Z'),
		unlock: S('M7 11V8a5 5 0 0 1 9.6-2M6 11h12v9H6z'),
		dice:
			S('M5 4h14a1 1 0 0 1 1 1v14a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1Z') +
			F('M8.5 10a1.5 1.5 0 1 0 0-3 1.5 1.5 0 0 0 0 3Zm7 0a1.5 1.5 0 1 0 0-3 1.5 1.5 0 0 0 0 3Zm-7 7a1.5 1.5 0 1 0 0-3 1.5 1.5 0 0 0 0 3Zm7 0a1.5 1.5 0 1 0 0-3 1.5 1.5 0 0 0 0 3ZM12 13.5a1.5 1.5 0 1 0 0-3 1.5 1.5 0 0 0 0 3Z'),
		retake: S('M20 11a8 8 0 1 0-2.3 5.7M20 5v6h-6'),
		download: S('M12 4v11m0 0-4.5-4.5M12 15l4.5-4.5M5 19.5h14'),
		more: F('M12 7.2a1.7 1.7 0 1 0 0-3.4 1.7 1.7 0 0 0 0 3.4Zm0 6.5a1.7 1.7 0 1 0 0-3.4 1.7 1.7 0 0 0 0 3.4Zm0 6.5a1.7 1.7 0 1 0 0-3.4 1.7 1.7 0 0 0 0 3.4Z'),
		grid: S('M4 4h6.5v6.5H4zM13.5 4H20v6.5h-6.5zM4 13.5h6.5V20H4zM13.5 13.5H20V20h-6.5z'),
		list: S('M8.5 6H20M8.5 12H20M8.5 18H20') + F('M4.5 7.4a1.4 1.4 0 1 0 0-2.8 1.4 1.4 0 0 0 0 2.8Zm0 6a1.4 1.4 0 1 0 0-2.8 1.4 1.4 0 0 0 0 2.8Zm0 6a1.4 1.4 0 1 0 0-2.8 1.4 1.4 0 0 0 0 2.8Z'),
		sun: S('M12 16a4 4 0 1 0 0-8 4 4 0 0 0 0 8ZM12 2.5v2M12 19.5v2M4.6 4.6 6 6M18 18l1.4 1.4M2.5 12h2M19.5 12h2M4.6 19.4 6 18M18 6l1.4-1.4'),
		moon: S('M20 14.5A8 8 0 0 1 9.5 4a8 8 0 1 0 10.5 10.5Z'),
		swap: S('M7 4 3.5 7.5 7 11M3.5 7.5H16M17 13l3.5 3.5L17 20M20.5 16.5H8'),
		drag: F('M9 6.5a1.5 1.5 0 1 0 0-3 1.5 1.5 0 0 0 0 3Zm6 0a1.5 1.5 0 1 0 0-3 1.5 1.5 0 0 0 0 3Zm-6 7a1.5 1.5 0 1 0 0-3 1.5 1.5 0 0 0 0 3Zm6 0a1.5 1.5 0 1 0 0-3 1.5 1.5 0 0 0 0 3Zm-6 7a1.5 1.5 0 1 0 0-3 1.5 1.5 0 0 0 0 3Zm6 0a1.5 1.5 0 1 0 0-3 1.5 1.5 0 0 0 0 3Z'),
		check: S('m5 12.5 4.5 4.5L19 7.5'),
		clock: S('M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18ZM12 7v5l3 2'),
		alert: S('M12 3.5 2.5 20h19L12 3.5ZM12 10v4.5M12 17.3v.2'),
		trash: S('M4.5 7h15M9.5 7V4.5h5V7M6.5 7l1 13h9l1-13'),
		up: S('M12 19V5m0 0-6 6m6-6 6 6'),
		down: S('M12 5v14m0 0-6-6m6 6 6-6'),
		copy: S('M9 9h11v11H9zM15 9V4H4v11h5'),
		info: S('M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18ZM12 11v6M12 7.5v.2'),
		help: S('M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18ZM9.6 9.3a2.5 2.5 0 0 1 4.8 1c0 1.7-2.4 2.1-2.4 3.6M12 17v.2'),
		home: S('M4 10.5 12 4l8 6.5V20h-5.5v-6h-5v6H4z'),
		chat: S('M4 5h16v11H9l-5 4z'),
		sliders: S('M5 21v-7M5 10V3M12 21v-9M12 8V3M19 21v-5M19 12V3M2.5 14h5M9.5 8h5M16.5 16h5'),
		layers: S('m12 3 9 5-9 5-9-5 9-5ZM3 13l9 5 9-5'),
		chip: S('M7 7h10v10H7zM10 3v4M14 3v4M10 17v4M14 17v4M3 10h4M3 14h4M17 10h4M17 14h4'),
		link: S('M14 4h6v6M20 4l-9 9M18 14v6H4V6h6'),
		pencil: S('M4 20h4L19 9l-4-4L4 16v4ZM13.5 6.5l4 4'),
		text: S('M5 6h14M5 12h14M5 18h9'),
		rows: S('M4 5h16v5H4zM4 14h16v5H4z'),
		wave: S('M3 12h2M7 8v8M11 5v14M15 9v6M19 7v10M21 12h0'),
		mic: S('M12 3a3 3 0 0 1 3 3v6a3 3 0 0 1-6 0V6a3 3 0 0 1 3-3ZM5.5 11.5a6.5 6.5 0 0 0 13 0M12 18v3'),
		cloud: S('M7 18a4.5 4.5 0 0 1-.6-9 6 6 0 0 1 11.5 1.6A3.8 3.8 0 0 1 17.5 18H7Z'),
		refresh: S('M20 11a8 8 0 0 0-14.3-4.9L4 8M4 4v4h4M4 13a8 8 0 0 0 14.3 4.9L20 16M20 20v-4h-4'),
		globe: S('M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18ZM3 12h18M12 3c2.5 2.6 3.7 5.6 3.7 9s-1.2 6.4-3.7 9c-2.5-2.6-3.7-5.6-3.7-9S9.5 5.6 12 3Z'),
		sparkle: F('M12 2.5c.5 4.6 2.4 7 7.5 7.5-5.1.5-7 2.9-7.5 7.5-.5-4.6-2.4-7-7.5-7.5 5.1-.5 7-2.9 7.5-7.5Z'),
		menu: S('M4 7h16M4 12h16M4 17h16')
	} as const;
	export type IconName = keyof typeof ICONS;
</script>

<script lang="ts">
	let { name, size = 20, class: cls = '' }: { name: IconName; size?: number; class?: string } = $props();
</script>

<svg class="icon {cls}" width={size} height={size} viewBox="0 0 24 24" aria-hidden="true" focusable="false">{@html ICONS[name]}</svg>

<style>
	.icon {
		display: block;
		flex: none;
	}
</style>
