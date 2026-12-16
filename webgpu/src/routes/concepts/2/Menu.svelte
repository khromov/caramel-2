<!--
  A popover (top layer, light dismiss) anchored to its trigger button, or to a point for
  context menus (`at`). Items are buttons with class "mi"; they close the menu on click
  unless they carry data-keep.
-->
<script lang="ts">
	import type { Snippet } from 'svelte';
	import { tick } from 'svelte';

	let {
		label,
		trigger,
		triggerClass = 'btn',
		triggerLabel,
		triggerTip,
		disabled = false,
		align = 'start',
		width,
		role = 'menu',
		open = $bindable(false),
		at = null,
		children
	}: {
		label: string;
		trigger?: Snippet;
		triggerClass?: string;
		triggerLabel?: string;
		triggerTip?: string;
		disabled?: boolean;
		align?: 'start' | 'end';
		width?: string;
		role?: 'menu' | 'dialog';
		open?: boolean;
		at?: { x: number; y: number } | null;
		children: Snippet;
	} = $props();

	const uid = $props.id();
	let pop: HTMLDivElement | undefined = $state();
	let btn: HTMLButtonElement | undefined = $state();

	function anchorRect() {
		if (btn) return btn.getBoundingClientRect();
		const p = at ?? { x: innerWidth / 2, y: innerHeight / 2 };
		return { left: p.x, right: p.x, top: p.y, bottom: p.y };
	}

	function place() {
		if (!pop) return;
		const r = anchorRect();
		const w = pop.offsetWidth;
		const h = pop.offsetHeight;
		let left = align === 'end' ? r.right - w : r.left;
		let top = r.bottom + 4;
		if (top + h > innerHeight - 8 && r.top - h - 4 > 8) top = r.top - h - 4;
		top = Math.max(8, Math.min(top, innerHeight - h - 8));
		left = Math.max(8, Math.min(left, innerWidth - w - 8));
		pop.style.left = `${left}px`;
		pop.style.top = `${top}px`;
	}

	$effect(() => {
		if (!pop) return;
		const shown = pop.matches(':popover-open');
		if (open && !shown) pop.showPopover();
		else if (!open && shown) pop.hidePopover();
	});

	function items(): HTMLElement[] {
		return pop ? [...pop.querySelectorAll<HTMLElement>('.mi:not(:disabled), [data-focus]')] : [];
	}

	async function ontoggle(e: Event) {
		const isOpen = (e as ToggleEvent).newState === 'open';
		open = isOpen;
		if (!isOpen) return;
		place();
		await tick();
		place();
		items()[0]?.focus();
	}

	function onclick(e: MouseEvent) {
		const el = (e.target as HTMLElement).closest('.mi');
		if (el && !el.hasAttribute('data-keep')) {
			open = false;
			btn?.focus();
		}
	}

	function onkeydown(e: KeyboardEvent) {
		if (e.key === 'Tab' && role === 'menu') open = false;
		if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
		const list = items();
		if (!list.length) return;
		e.preventDefault();
		const i = list.indexOf(document.activeElement as HTMLElement);
		const next = e.key === 'ArrowDown' ? (i + 1) % list.length : (i - 1 + list.length) % list.length;
		list[next].focus();
	}
</script>

{#if trigger}
	<button
		bind:this={btn}
		type="button"
		class={triggerClass}
		popovertarget="{uid}-pop"
		aria-haspopup={role === 'menu' ? 'menu' : 'dialog'}
		aria-expanded={open}
		aria-label={triggerLabel}
		data-tip={triggerTip}
		{disabled}
	>
		{@render trigger()}
	</button>
{/if}
<!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
<div
	bind:this={pop}
	id="{uid}-pop"
	popover="auto"
	class="pop"
	{role}
	aria-label={label}
	tabindex="-1"
	style:width
	{ontoggle}
	{onclick}
	{onkeydown}
>
	{@render children()}
</div>

<style>
	.pop {
		inset: auto;
		margin: 0;
		position: fixed;
		min-width: 180px;
		max-width: min(360px, calc(100vw - 16px));
		max-height: calc(100vh - 16px);
		overflow: auto;
		padding: 4px;
		background: var(--panel-2);
		color: var(--text);
		border: 1px solid var(--line-2);
		border-radius: 4px;
		box-shadow: 0 12px 32px rgb(0 0 0 / 0.5), 0 0 0 1px rgb(0 0 0 / 0.4);
		font: inherit;
	}
</style>
