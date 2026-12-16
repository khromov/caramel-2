/**
 * `use:floating` places a popover (menu, tone picker) next to its anchor with fixed positioning,
 * flips it above when there is no room below, closes it on outside pointer-down, and registers
 * it so Escape closes the top-most one first.
 */
const stack: (() => void)[] = [];

/** Close the top-most open popover; true if one was open. */
export function closeTopFloating(): boolean {
	const close = stack.pop();
	close?.();
	return !!close;
}

export interface FloatOpts {
	anchor: HTMLElement | null | undefined;
	onclose: () => void;
	align?: 'start' | 'end';
	/** Prefer opening above the anchor. */
	above?: boolean;
	focus?: boolean;
}

export function floating(node: HTMLElement, opts: FloatOpts) {
	let o = opts;
	const close = () => o.onclose();
	stack.push(close);
	node.style.position = 'fixed';
	node.style.zIndex = '60';

	function place() {
		const a = o.anchor?.getBoundingClientRect();
		if (!a) return;
		const r = node.getBoundingClientRect();
		const gap = 6;
		const below = a.bottom + gap;
		const above = a.top - gap - r.height;
		let top = o.above ? (above > 8 ? above : below) : below + r.height > innerHeight - 8 && above > 8 ? above : below;
		top = Math.max(8, Math.min(top, innerHeight - r.height - 8));
		let left = o.align === 'end' ? a.right - r.width : a.left;
		left = Math.max(8, Math.min(left, innerWidth - r.width - 8));
		node.style.top = `${top}px`;
		node.style.left = `${left}px`;
	}
	place();
	requestAnimationFrame(place);

	const down = (e: PointerEvent) => {
		const t = e.target as Node;
		if (!node.contains(t) && !o.anchor?.contains(t)) o.onclose();
	};
	const keys = (e: KeyboardEvent) => {
		if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
		const items = [...node.querySelectorAll<HTMLElement>('[role^="menuitem"]:not([disabled])')];
		if (!items.length) return;
		e.preventDefault();
		const i = items.indexOf(document.activeElement as HTMLElement);
		const n = e.key === 'ArrowDown' ? (i + 1) % items.length : (i - 1 + items.length) % items.length;
		items[n].focus();
	};
	const t = setTimeout(() => document.addEventListener('pointerdown', down, true));
	node.addEventListener('keydown', keys);
	addEventListener('resize', place);
	addEventListener('scroll', place, true);
	if (o.focus !== false)
		requestAnimationFrame(() => node.querySelector<HTMLElement>('[role^="menuitem"], [data-autofocus], button, input')?.focus());

	return {
		update(next: FloatOpts) {
			o = next;
			place();
		},
		destroy() {
			clearTimeout(t);
			const i = stack.indexOf(close);
			if (i >= 0) stack.splice(i, 1);
			document.removeEventListener('pointerdown', down, true);
			node.removeEventListener('keydown', keys);
			removeEventListener('resize', place);
			removeEventListener('scroll', place, true);
		}
	};
}
