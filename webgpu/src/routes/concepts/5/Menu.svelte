<!--
  A small popup menu printed like a label-maker strip. Fixed-positioned at (x, y) so it is never
  clipped by the tape's scroller. Arrow keys move, Esc closes, focus returns to the opener.
-->
<script lang="ts" module>
	export interface Item {
		label: string;
		icon?: string;
		action: () => void;
		disabled?: boolean;
		danger?: boolean;
	}
</script>

<script lang="ts">
	import { tick } from 'svelte';
	import Icon from './Icon.svelte';

	let { x, y, items, label, onclose }: { x: number; y: number; items: Item[]; label: string; onclose: () => void } = $props();

	let el = $state<HTMLDivElement>();
	let pos = $state({ x: 0, y: 0 });
	const opener = document.activeElement as HTMLElement | null;

	$effect(() => {
		tick().then(() => {
			if (!el) return;
			const r = el.getBoundingClientRect();
			pos = {
				x: Math.max(8, Math.min(x, window.innerWidth - r.width - 8)),
				y: y + r.height > window.innerHeight - 8 ? Math.max(8, y - r.height - 8) : y
			};
			(el.querySelector('button:not(:disabled)') as HTMLButtonElement | null)?.focus();
		});
	});

	function close(restore = true) {
		onclose();
		if (restore) opener?.focus?.();
	}

	function key(e: KeyboardEvent) {
		const btns = [...(el?.querySelectorAll<HTMLButtonElement>('button:not(:disabled)') ?? [])];
		const i = btns.indexOf(document.activeElement as HTMLButtonElement);
		if (e.key === 'Escape') {
			e.preventDefault();
			e.stopPropagation();
			close();
		} else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
			e.preventDefault();
			btns[(i + (e.key === 'ArrowDown' ? 1 : btns.length - 1)) % btns.length]?.focus();
		} else if (e.key === 'Tab') close(false);
	}
</script>

<svelte:window
	onpointerdown={(e) => {
		if (el && !el.contains(e.target as Node)) close(false);
	}}
	onresize={() => close(false)}
/>

<div class="menu" bind:this={el} role="menu" aria-label={label} tabindex="-1" style="left: {pos.x || x}px; top: {pos.y || y}px" onkeydown={key}>
	{#each items as it (it.label)}
		<button
			type="button"
			role="menuitem"
			class:danger={it.danger}
			disabled={it.disabled}
			onclick={() => {
				close();
				it.action();
			}}
		>
			{#if it.icon}<Icon name={it.icon} size={16} stroke={2.5} />{/if}
			<span>{it.label}</span>
		</button>
	{/each}
</div>

<style>
	.menu {
		position: fixed;
		z-index: 60;
		display: grid;
		gap: 3px;
		min-width: 188px;
		padding: 6px;
		background: #f4f1ea;
		border: 2px solid #1a1a1a;
		border-radius: 10px;
		box-shadow: 0 4px 0 #1a1a1a;
	}
	button {
		display: flex;
		align-items: center;
		gap: 10px;
		padding: 7px 10px 6px;
		border: 0;
		border-radius: 3px;
		background: #1e1e1e;
		color: #f4f1ea;
		font: 700 12px/1 'Space Mono', ui-monospace, monospace;
		letter-spacing: 0.06em;
		text-align: left;
		cursor: pointer;
		box-shadow: inset 0 1px 0 rgb(255 255 255 / 0.12);
	}
	button:hover:not(:disabled),
	button:focus-visible {
		background: #ff5a1f;
		color: #1a1a1a;
		outline: none;
	}
	button:disabled {
		opacity: 0.45;
		cursor: not-allowed;
	}
	button.danger {
		color: #ffb4a8;
	}
</style>
