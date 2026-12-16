<!--
  Text field with pause chips: a transparent <textarea> over a mirror <div> that draws `<p:500>` as
  a chip, so typing, undo and paste stay native. Typing `<p` opens a three-item menu; unknown
  tags such as `<p:300>` get a wavy warning underline and a hint.
-->
<script lang="ts">
	import { tick } from 'svelte';
	import { PAUSES, PAUSE_HINT, segments } from './util';

	let {
		value = $bindable(''),
		placeholder = '',
		label,
		id,
		variant = 'display',
		rows = 3,
		maxHeight = 320,
		describedby,
		onkeydown,
		onblur
	}: {
		value?: string;
		placeholder?: string;
		label?: string;
		id?: string;
		variant?: 'display' | 'ui' | 'inline';
		rows?: number;
		maxHeight?: number;
		describedby?: string;
		onkeydown?: (e: KeyboardEvent) => void;
		onblur?: (e: FocusEvent) => void;
	} = $props();

	let ta: HTMLTextAreaElement | undefined = $state();
	let mirror: HTMLDivElement | undefined = $state();
	let measure: HTMLDivElement | undefined = $state();
	let ac = $state<{ start: number; x: number; y: number; i: number } | null>(null);
	const uid = `pt-${Math.random().toString(36).slice(2, 8)}`;

	const segs = $derived(segments(value));
	const bad = $derived(segs.some((s) => s.kind === 'bad'));

	function grow() {
		if (!ta) return;
		ta.style.height = 'auto';
		ta.style.height = `${Math.min(maxHeight, ta.scrollHeight + 2)}px`;
		sync();
	}
	function sync() {
		if (mirror && ta) mirror.scrollTop = ta.scrollTop;
	}
	$effect(() => {
		void value;
		tick().then(grow);
	});
	$effect(() => {
		// Fonts arriving late change line wrapping.
		document.fonts?.ready.then(grow);
	});

	function caretAt(pos: number): { x: number; y: number } {
		if (!measure || !ta) return { x: 0, y: 0 };
		measure.textContent = value.slice(0, pos);
		const m = document.createElement('span');
		m.textContent = '​';
		measure.appendChild(m);
		return { x: m.offsetLeft, y: m.offsetTop + m.offsetHeight - ta.scrollTop };
	}

	function check() {
		if (!ta) return;
		const pos = ta.selectionStart;
		if (pos !== ta.selectionEnd) {
			ac = null;
			return;
		}
		const m = /<p(?::\d{0,3})?$/.exec(value.slice(0, pos));
		if (!m) {
			ac = null;
			return;
		}
		const c = caretAt(pos);
		ac = { start: pos - m[0].length, x: c.x, y: c.y, i: ac?.i ?? 1 };
	}

	function put(text: string, from?: number) {
		if (!ta) return;
		ta.focus();
		if (from !== undefined) ta.setSelectionRange(from, ta.selectionEnd);
		// execCommand keeps the native undo stack; fall back to setRangeText.
		const ok = typeof document.execCommand === 'function' && document.execCommand('insertText', false, text);
		if (!ok) {
			ta.setRangeText(text, ta.selectionStart, ta.selectionEnd, 'end');
			value = ta.value;
		}
		ac = null;
	}

	/** Insert a pause tag at the caret, with spaces around it when needed. */
	export function insert(tag: string) {
		if (!ta) return;
		ta.focus();
		const s = ta.selectionStart;
		const e = ta.selectionEnd;
		const pre = s > 0 && !/\s/.test(value[s - 1]) ? ' ' : '';
		const post = e < value.length && !/\s/.test(value[e]) ? ' ' : '';
		put(pre + tag + post);
	}

	export function focus() {
		if (!ta) return;
		ta.focus();
		ta.setSelectionRange(value.length, value.length);
	}

	function choose(i: number) {
		if (ac) put(PAUSES[i].tag, ac.start);
	}

	function keydown(e: KeyboardEvent) {
		if (ac) {
			if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
				e.preventDefault();
				ac.i = (ac.i + (e.key === 'ArrowDown' ? 1 : 2)) % 3;
				return;
			}
			if ((e.key === 'Enter' && !e.metaKey && !e.ctrlKey && !e.altKey) || e.key === 'Tab') {
				e.preventDefault();
				choose(ac.i);
				return;
			}
			if (e.key === 'Escape') {
				e.preventDefault();
				e.stopPropagation();
				ac = null;
				return;
			}
		}
		onkeydown?.(e);
	}
</script>

<div class="pt {variant}">
	<div class="box">
		<div class="mirror" bind:this={mirror} aria-hidden="true">{#each segs as s, i (i)}{#if s.kind === 'text'}{s.text}{:else if s.kind === 'pause'}<span class="tag" data-l="{s.dots} {s.label}">{s.text}</span>{:else}<span class="badtag">{s.text}</span>{/if}{/each}{' '}</div>
		<div class="mirror measure" bind:this={measure} aria-hidden="true"></div>
		<textarea
			bind:this={ta}
			bind:value
			{id}
			{placeholder}
			{rows}
			aria-label={label}
			aria-describedby={[describedby, bad ? `${uid}-bad` : ''].filter(Boolean).join(' ') || undefined}
			aria-autocomplete="list"
			aria-controls={ac ? `${uid}-ac` : undefined}
			aria-activedescendant={ac ? `${uid}-o${ac.i}` : undefined}
			spellcheck="true"
			oninput={() => {
				grow();
				check();
			}}
			onkeydown={keydown}
			onkeyup={(e) => {
				if (!ac || !['ArrowDown', 'ArrowUp', 'Enter', 'Tab', 'Escape'].includes(e.key)) check();
			}}
			onclick={check}
			onscroll={sync}
			onblur={(e) => {
				setTimeout(() => (ac = null), 150);
				onblur?.(e);
			}}
		></textarea>
		{#if ac}
			<div class="ac" id="{uid}-ac" role="listbox" aria-label="Insert a pause" style="left:{Math.max(4, ac.x - 8)}px; top:{ac.y + 8}px">
				{#each PAUSES as p, i (p.tag)}
					<div
						id="{uid}-o{i}"
						role="option"
						tabindex="-1"
						aria-selected={i === ac.i}
						class:on={i === ac.i}
						onpointerdown={(e) => {
							e.preventDefault();
							choose(i);
						}}
					>
						<span class="pchip">{p.dots}&nbsp;{p.label}</span>
						<code>{p.tag}</code>
					</div>
				{/each}
			</div>
		{/if}
	</div>
	{#if bad}
		<p class="hint" id="{uid}-bad" role="status">{PAUSE_HINT}. Unknown tags are read as text.</p>
	{/if}
</div>

<style>
	.pt {
		position: relative;
		width: 100%;
	}
	.box {
		position: relative;
		border-radius: 14px;
		background: var(--surface-2);
		box-shadow: inset 0 0 0 1px var(--line);
		transition: box-shadow 140ms;
	}
	.box:focus-within {
		box-shadow:
			inset 0 0 0 1.5px var(--primary),
			0 0 0 4px var(--primary-tint);
	}
	.mirror,
	textarea {
		margin: 0;
		border: 0;
		width: 100%;
		padding: 14px 16px;
		white-space: pre-wrap;
		overflow-wrap: break-word;
		word-break: normal;
		tab-size: 4;
		letter-spacing: normal;
		overflow-y: auto;
		scrollbar-gutter: stable;
		scrollbar-width: thin;
	}
	.display .mirror,
	.display textarea {
		font: 500 19px/26px var(--font-display);
	}
	.ui .mirror,
	.ui textarea {
		font: 400 16px/26px var(--font-ui);
	}
	.inline .box {
		border-radius: 10px;
	}
	.inline .mirror,
	.inline textarea {
		font: 400 14px/22px var(--font-ui);
		padding: 7px 10px;
	}
	.mirror {
		position: absolute;
		inset: 0;
		color: var(--text);
		pointer-events: none;
		overflow: hidden;
	}
	.measure {
		visibility: hidden;
		height: auto;
		bottom: auto;
	}
	textarea {
		position: relative;
		display: block;
		resize: none;
		background: transparent;
		color: transparent;
		caret-color: var(--text);
		outline: none;
	}
	.box textarea:focus-visible {
		outline: none;
	}
	textarea::selection {
		background: rgba(244, 184, 96, 0.34);
		color: transparent;
	}
	textarea::placeholder {
		color: var(--text-3);
	}
	.tag {
		position: relative;
		color: transparent;
		border-radius: 999px;
		background: var(--primary-tint);
		box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--primary) 45%, transparent);
	}
	.tag::after {
		content: attr(data-l);
		position: absolute;
		inset: 0;
		display: flex;
		align-items: center;
		justify-content: center;
		color: var(--primary-text);
		font: 600 10.5px/1 var(--font-mono);
		letter-spacing: 0;
		white-space: nowrap;
	}
	.badtag {
		text-decoration: underline wavy var(--warning);
		text-decoration-thickness: 1.5px;
		text-underline-offset: 4px;
	}
	.hint {
		margin-top: 6px;
		color: var(--warning);
		font-size: 12.5px;
	}
	.ac {
		position: absolute;
		z-index: 5;
		min-width: 190px;
		padding: 5px;
		border-radius: 12px;
		background: var(--surface);
		border: 1px solid var(--line);
		box-shadow: var(--shadow);
	}
	.ac [role='option'] {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 12px;
		padding: 7px 9px;
		border-radius: 8px;
		cursor: pointer;
		font-size: 13px;
	}
	.ac [role='option'].on {
		background: var(--surface-2);
	}
	.ac code {
		font: 12px var(--font-mono);
		color: var(--text-2);
	}
</style>
