<!--
  The LCD's text field: a real <textarea> (native typing, undo, paste) with transparent text over
  a mirror <div> that draws the same text in LCD green, pause tags as amber chips, unknown tags
  blinking, and a blinking block caret. Typing "<p" opens a three-item pause menu at the caret.
-->
<script lang="ts">
	import { tick } from 'svelte';
	import { PAUSES, tokenize } from './ui';

	let {
		value = $bindable(''),
		label,
		placeholder = '',
		rows = 3,
		disabled = false,
		onpaste,
		onmenu
	}: {
		value: string;
		label: string;
		placeholder?: string;
		rows?: number;
		disabled?: boolean;
		onpaste?: (e: ClipboardEvent, before: string) => void;
		/** Tell the page a pause menu opened (for the live region). */
		onmenu?: (open: boolean) => void;
	} = $props();

	const uid = $props.id();
	let ta = $state<HTMLTextAreaElement>();
	let mirror = $state<HTMLDivElement>();
	let caretEl = $state<HTMLSpanElement>();
	let caret = $state(0);
	let collapsed = $state(true);
	let focused = $state(false);

	let partial = $state<{ start: number; digits: string } | null>(null);
	let menuIndex = $state(0);
	let menuPos = $state({ x: 0, y: 0 });
	const options = $derived(partial ? PAUSES.filter((p) => p.tag.slice(3).startsWith(partial!.digits)) : []);
	const menuOpen = $derived(focused && options.length > 0);

	const before = $derived(tokenize(value.slice(0, caret)));
	const after = $derived(tokenize(value.slice(caret)));

	$effect(() => onmenu?.(menuOpen));

	function sync() {
		if (!ta) return;
		caret = ta.selectionStart;
		collapsed = ta.selectionStart === ta.selectionEnd;
		if (mirror) mirror.scrollTop = ta.scrollTop;
		const m = collapsed ? /<p(?::(\d{0,3}))?$/.exec(ta.value.slice(0, caret)) : null;
		const next = m ? { start: m.index, digits: m[1] ?? '' } : null;
		if (next?.start !== partial?.start || next?.digits !== partial?.digits) {
			partial = next;
			menuIndex = 0;
		}
		if (next) tick().then(place);
	}

	function place() {
		if (!caretEl || !mirror) return;
		const lh = parseFloat(getComputedStyle(mirror).lineHeight) || 28;
		menuPos = { x: Math.min(caretEl.offsetLeft, mirror.clientWidth - 150), y: caretEl.offsetTop - mirror.scrollTop + lh };
	}

	$effect(() => {
		const onSel = () => {
			if (document.activeElement === ta) sync();
		};
		document.addEventListener('selectionchange', onSel);
		return () => document.removeEventListener('selectionchange', onSel);
	});

	function insertText(s: string) {
		if (!ta) return;
		// execCommand keeps the native undo stack; fall back to setRangeText.
		if (!document.execCommand('insertText', false, s)) {
			ta.setRangeText(s, ta.selectionStart, ta.selectionEnd, 'end');
			value = ta.value;
		}
		sync();
	}

	function choose(tag: string) {
		if (!ta || !partial) return;
		ta.focus();
		ta.setSelectionRange(partial.start, caret);
		const next = ta.value[caret];
		insertText(tag + (next && /\s/.test(next) ? '' : ' '));
		partial = null;
	}

	/** Insert a pause tag at the caret (or over the selection), spaced like speech. */
	export function insertPause(tag: string) {
		if (!ta || disabled) return;
		ta.focus();
		const a = ta.selectionStart;
		const b = ta.selectionEnd;
		const prev = ta.value[a - 1];
		const next = ta.value[b];
		const s = (prev && !/\s/.test(prev) ? ' ' : '') + tag + (next === undefined || !/\s/.test(next) ? ' ' : '');
		insertText(s);
	}

	export function focus() {
		ta?.focus();
	}

	function keydown(e: KeyboardEvent) {
		if (!menuOpen) return;
		if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
			e.preventDefault();
			menuIndex = (menuIndex + (e.key === 'ArrowDown' ? 1 : options.length - 1)) % options.length;
		} else if ((e.key === 'Enter' && !e.metaKey && !e.ctrlKey && !e.altKey) || e.key === 'Tab') {
			e.preventDefault();
			choose(options[menuIndex].tag);
		} else if (e.key === 'Escape') {
			e.preventDefault();
			e.stopPropagation();
			partial = null;
		}
	}
</script>

<div class="ed" style="--rows: {rows}">
	<span class="prompt" aria-hidden="true">&gt;</span>
	<div class="mirror" bind:this={mirror} aria-hidden="true">
		{#if !value}<span class="ph">{placeholder}</span>{/if}{#each before as t, i (i)}{#if t.kind === 'text'}{t.s}{:else}<span
					class="pz"
					class:bad={!t.ok}
					data-chip={t.chip}>{t.s}</span
				>{/if}{/each}<span class="caret" class:on={focused && collapsed} bind:this={caretEl}></span>{#each after as t, i (i)}{#if t.kind === 'text'}{t.s}{:else}<span
					class="pz"
					class:bad={!t.ok}
					data-chip={t.chip}>{t.s}</span
				>{/if}{/each}&#8203;
	</div>
	<textarea
		bind:this={ta}
		bind:value
		id="{uid}-ta"
		aria-label={label}
		aria-controls={menuOpen ? `${uid}-menu` : undefined}
		aria-activedescendant={menuOpen ? `${uid}-opt-${menuIndex}` : undefined}
		{disabled}
		spellcheck="false"
		autocomplete="off"
		autocapitalize="off"
		oninput={sync}
		onkeydown={keydown}
		onkeyup={sync}
		onclick={sync}
		onscroll={() => mirror && ta && (mirror.scrollTop = ta.scrollTop)}
		onfocus={() => {
			focused = true;
			sync();
		}}
		onblur={() => {
			focused = false;
			partial = null;
		}}
		onpaste={(e) => onpaste?.(e, value)}
	></textarea>
	{#if menuOpen}
		<ul class="menu" id="{uid}-menu" role="listbox" aria-label="Insert a pause" style="left: {menuPos.x}px; top: {menuPos.y}px">
			{#each options as o, i (o.tag)}
				<li
					id="{uid}-opt-{i}"
					role="option"
					aria-selected={i === menuIndex}
					class:on={i === menuIndex}
					onpointerdown={(e) => {
						e.preventDefault();
						choose(o.tag);
					}}
				>
					<span class="dots">{o.dots}</span> PAUSE {o.secs.toUpperCase()} <span class="tag">{o.tag}</span>
				</li>
			{/each}
		</ul>
	{/if}
</div>

<style>
	.ed {
		position: relative;
		height: calc(var(--rows) * var(--lh) + 2px);
		--lh: 28px;
		font: 26px/var(--lh) 'VT323', ui-monospace, monospace;
	}
	.prompt {
		position: absolute;
		left: 0;
		top: 0;
		color: var(--lcd);
		line-height: var(--lh);
	}
	.mirror,
	textarea {
		position: absolute;
		inset: 0;
		margin: 0;
		padding: 0 0 0 1.1ch;
		border: 0;
		font: inherit;
		letter-spacing: 0.02em;
		text-transform: uppercase;
		white-space: pre-wrap;
		overflow-wrap: break-word;
		word-break: normal;
		tab-size: 4;
		box-sizing: border-box;
	}
	.mirror {
		color: var(--lcd);
		overflow: hidden;
		text-shadow: 0 0 6px rgb(182 243 107 / 0.35);
		pointer-events: none;
	}
	textarea {
		color: transparent;
		background: transparent;
		caret-color: transparent;
		resize: none;
		outline: none;
		overflow-y: auto;
		scrollbar-width: none;
	}
	textarea::-webkit-scrollbar {
		display: none;
	}
	textarea::selection {
		background: rgb(182 243 107 / 0.32);
		color: transparent;
	}
	textarea:disabled {
		cursor: not-allowed;
	}
	.ph {
		position: absolute;
		color: var(--lcd-dim);
		text-shadow: none;
	}
	.pz {
		position: relative;
		color: transparent;
		text-shadow: none;
	}
	.pz::after {
		content: attr(data-chip);
		position: absolute;
		inset: 3px 1px 2px;
		display: grid;
		place-items: center;
		background: rgb(255 176 0 / 0.16);
		border: 1px solid rgb(255 176 0 / 0.6);
		border-radius: 4px;
		color: var(--amber);
		font-size: 21px;
		line-height: 1;
		letter-spacing: 0.04em;
		white-space: nowrap;
		text-shadow: 0 0 6px rgb(255 176 0 / 0.5);
	}
	.pz.bad {
		color: var(--amber);
		text-decoration: wavy underline var(--amber);
		text-underline-offset: 3px;
		animation: blink 1s steps(1) infinite;
	}
	.pz.bad::after {
		content: none;
	}
	.caret {
		position: relative;
	}
	.caret.on::after {
		content: '';
		position: absolute;
		left: 0;
		top: 4px;
		width: 0.52em;
		height: 22px;
		background: var(--lcd);
		mix-blend-mode: difference;
		animation: blink 1s steps(1) infinite;
	}
	.menu {
		position: absolute;
		z-index: 5;
		margin: 0;
		padding: 4px;
		list-style: none;
		background: #07100b;
		border: 2px solid var(--lcd);
		border-radius: 6px;
		font-size: 20px;
		line-height: 24px;
		color: var(--lcd);
		box-shadow: 0 4px 0 rgb(0 0 0 / 0.5);
		min-width: 150px;
	}
	.menu li {
		padding: 1px 8px;
		border-radius: 3px;
		cursor: pointer;
		white-space: nowrap;
	}
	.menu li.on {
		background: var(--lcd);
		color: #07100b;
	}
	.menu .dots {
		display: inline-block;
		width: 2.2ch;
		color: var(--amber);
	}
	.menu li.on .dots {
		color: #07100b;
	}
	.menu .tag {
		opacity: 0.7;
	}
	@keyframes blink {
		50% {
			opacity: 0;
		}
	}
	@media (prefers-reduced-motion: reduce) {
		.pz.bad,
		.caret.on::after {
			animation: none;
		}
	}
	@media (max-width: 760px) {
		.ed {
			--lh: 24px;
			font-size: 22px;
		}
		.caret.on::after {
			top: 3px;
			height: 19px;
		}
		.pz::after {
			font-size: 18px;
		}
	}
</style>
