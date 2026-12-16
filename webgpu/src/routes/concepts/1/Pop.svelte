<!--
  A small popover: a menu (arrow keys move between items) or a non-modal dialog. Closes on Esc,
  on a click outside and, for menus, after an item is chosen; focus returns to the trigger.
-->
<script lang="ts">
	import type { Snippet } from 'svelte';

	let {
		label,
		kind = 'menu',
		align = 'end',
		trigger,
		children,
		triggerClass = 'icon-btn',
		title,
		disabled = false,
		showLabel = false
	}: {
		label: string;
		kind?: 'menu' | 'dialog';
		align?: 'start' | 'end';
		trigger: Snippet;
		children: Snippet<[close: () => void]>;
		triggerClass?: string;
		title?: string;
		disabled?: boolean;
		/** The trigger shows its own text, so it needs no aria-label. */
		showLabel?: boolean;
	} = $props();

	let open = $state(false);
	let up = $state(false);
	let root: HTMLDivElement;
	let btn: HTMLButtonElement;
	let panel: HTMLDivElement | undefined = $state();
	const id = `pop-${Math.random().toString(36).slice(2, 9)}`;

	const focusables = () =>
		[...(panel?.querySelectorAll<HTMLElement>(kind === 'menu' ? '[role^="menuitem"]:not(:disabled)' : 'button:not(:disabled), input, [tabindex="0"]') ?? [])];

	function close(refocus = true) {
		open = false;
		if (refocus) btn?.focus();
	}

	function toggle() {
		open = !open;
		if (open)
			requestAnimationFrame(() => {
				if (!panel) return;
				const r = panel.getBoundingClientRect();
				up = r.bottom > innerHeight - 8 && r.top - r.height - 40 > 0;
				const items = focusables();
				(items.find((i) => i.getAttribute('aria-checked') === 'true') ?? items[0])?.focus();
			});
	}

	function onkey(e: KeyboardEvent) {
		if (e.key === 'Escape') {
			e.preventDefault();
			e.stopPropagation();
			close();
			return;
		}
		if (kind !== 'menu') return;
		const items = focusables();
		const i = items.indexOf(document.activeElement as HTMLElement);
		if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
			e.preventDefault();
			const n = items.length;
			items[(i + (e.key === 'ArrowDown' ? 1 : -1) + n) % n]?.focus();
		} else if (e.key === 'Home') {
			e.preventDefault();
			items[0]?.focus();
		} else if (e.key === 'End') {
			e.preventDefault();
			items[items.length - 1]?.focus();
		} else if (e.key === 'Tab') close(false);
	}

	$effect(() => {
		if (!open) return;
		const outside = (e: PointerEvent) => {
			if (!root.contains(e.target as Node)) close(false);
		};
		document.addEventListener('pointerdown', outside, true);
		return () => document.removeEventListener('pointerdown', outside, true);
	});
</script>

<div class="pop" bind:this={root}>
	<button
		bind:this={btn}
		type="button"
		class={triggerClass}
		aria-haspopup={kind === 'menu' ? 'menu' : 'dialog'}
		aria-expanded={open}
		aria-controls={open ? id : undefined}
		aria-label={showLabel ? undefined : label}
		{title}
		{disabled}
		onclick={toggle}
	>
		{@render trigger()}
	</button>
	{#if open}
		<!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
		<div bind:this={panel} {id} class="panel {align}" class:up role={kind} aria-label={label} tabindex="-1" onkeydown={onkey}>
			{@render children(() => close())}
		</div>
	{/if}
</div>

<style>
	.pop {
		position: relative;
		display: inline-flex;
	}
	.panel {
		position: absolute;
		top: calc(100% + 6px);
		z-index: 40;
		min-width: 220px;
		background: var(--paper);
		color: var(--ink);
		border: 1px solid var(--ink);
		box-shadow: 4px 4px 0 color-mix(in srgb, var(--ink) 10%, transparent);
		padding: 6px 0;
		font: 400 16px/24px var(--text);
		text-align: left;
	}
	.panel.end {
		right: 0;
	}
	.panel.start {
		left: 0;
	}
	.panel.up {
		top: auto;
		bottom: calc(100% + 6px);
	}
	.panel :global([role^='menuitem']) {
		display: flex;
		align-items: center;
		gap: 10px;
		width: 100%;
		padding: 6px 14px;
		min-height: 36px;
		text-align: left;
		white-space: nowrap;
	}
	.panel :global([role^='menuitem']:hover:not(:disabled)),
	.panel :global([role^='menuitem']:focus-visible) {
		background: var(--tint);
		outline: none;
	}
	.panel :global([role^='menuitem']:disabled) {
		color: var(--ink-2);
		opacity: 0.6;
	}
	.panel :global(hr) {
		border: 0;
		border-top: 1px solid var(--hair);
		margin: 6px 0;
	}
	.panel :global(.mi-note) {
		padding: 4px 14px 6px;
		color: var(--ink-2);
		font-size: 14px;
		line-height: 20px;
		white-space: normal;
	}
</style>
