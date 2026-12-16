<!--
  A popover menu in the top layer (never clipped by scroll areas). Light dismiss and Esc come from
  the Popover API; arrow keys move between items. `children` gets a `close` function.
-->
<script lang="ts">
	import type { Snippet } from 'svelte';
	import { tick } from 'svelte';

	let {
		label,
		trigger,
		children,
		align = 'end',
		cls = 'icon-btn',
		role = 'menu',
		disabled = false,
		title,
		minWidth
	}: {
		label: string;
		trigger: Snippet;
		children: Snippet<[() => void]>;
		align?: 'start' | 'end';
		cls?: string;
		role?: 'menu' | 'dialog';
		disabled?: boolean;
		title?: string;
		minWidth?: string;
	} = $props();

	const id = `mn-${Math.random().toString(36).slice(2, 9)}`;
	let btn: HTMLButtonElement | undefined = $state();
	let pop: HTMLDivElement | undefined = $state();
	let open = $state(false);

	function place() {
		if (!btn || !pop) return;
		const r = btn.getBoundingClientRect();
		const pw = pop.offsetWidth;
		const ph = pop.offsetHeight;
		let left = align === 'end' ? r.right - pw : r.left;
		left = Math.max(8, Math.min(left, innerWidth - pw - 8));
		let top = r.bottom + 6;
		if (top + ph > innerHeight - 8 && r.top - ph - 6 > 8) top = r.top - ph - 6;
		top = Math.max(8, Math.min(top, innerHeight - ph - 8));
		pop.style.left = `${left}px`;
		pop.style.top = `${top}px`;
	}

	const items = () => [...(pop?.querySelectorAll<HTMLElement>('[role^="menuitem"]:not(:disabled), .menu-focus') ?? [])];

	async function ontoggle(e: ToggleEvent) {
		open = e.newState === 'open';
		if (!open) return;
		place();
		await tick();
		if (role === 'menu') items()[0]?.focus();
		else pop?.querySelector<HTMLElement>('[aria-checked="true"], button, input')?.focus();
	}

	function close() {
		pop?.hidePopover();
	}

	function keydown(e: KeyboardEvent) {
		if (role !== 'menu' || !['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(e.key)) return;
		const list = items();
		if (!list.length) return;
		e.preventDefault();
		const i = list.indexOf(document.activeElement as HTMLElement);
		const n = e.key === 'Home' ? 0 : e.key === 'End' ? list.length - 1 : (i + (e.key === 'ArrowDown' ? 1 : list.length - 1)) % list.length;
		list[n].focus();
	}

	$effect(() => {
		if (!open) return;
		const onScroll = (e: Event) => {
			if (pop && e.target instanceof Node && pop.contains(e.target)) return;
			close();
		};
		const onResize = () => close();
		window.addEventListener('scroll', onScroll, true);
		window.addEventListener('resize', onResize);
		return () => {
			window.removeEventListener('scroll', onScroll, true);
			window.removeEventListener('resize', onResize);
		};
	});
</script>

<button
	bind:this={btn}
	type="button"
	class={cls}
	popovertarget={id}
	aria-haspopup={role === 'menu' ? 'menu' : 'dialog'}
	aria-expanded={open}
	aria-label={label}
	{title}
	{disabled}>{@render trigger()}</button
>
<div bind:this={pop} {id} popover="auto" class="menu" {role} aria-label={label} {ontoggle} onkeydown={keydown} style:min-width={minWidth}>
	{@render children(close)}
</div>
