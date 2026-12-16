<!--
  A native <textarea> over a mirror <div> that draws pause tags as chips (and, for scripts,
  speaker names in their voice colour). Typing, undo and paste stay native. Typing `<p` opens a
  three-item pause menu; insert(tag) puts a tag at the caret.
-->
<script lang="ts">
	import { tick } from 'svelte';
	import type { Voice } from '../../../lib/app/script';
	import { PAUSES, hasBadPause, pausesHtml, scriptHtml, type Pause } from './util';

	type Variant = 'quote' | 'manuscript' | 'proof';
	let {
		value = $bindable(''),
		variant = 'quote',
		id,
		label,
		labelledby,
		describedby,
		placeholder = '',
		voices = {},
		disabled = false,
		onedit,
		onkeydown,
		onfocus,
		onblur
	}: {
		value?: string;
		variant?: Variant;
		id?: string;
		label?: string;
		labelledby?: string;
		describedby?: string;
		placeholder?: string;
		voices?: Record<string, Voice>;
		disabled?: boolean;
		onedit?: (v: string) => void;
		onkeydown?: (e: KeyboardEvent) => void;
		onfocus?: (e: FocusEvent) => void;
		onblur?: (e: FocusEvent) => void;
	} = $props();

	let wrap: HTMLDivElement;
	let ta: HTMLTextAreaElement;
	let mirror: HTMLDivElement;
	let marker: HTMLSpanElement;
	let sel = { start: -1, end: -1 };
	let ac = $state<{ start: number; end: number; filter: string; index: number; x: number; y: number } | null>(null);
	let measure = $state('');
	let tip = $state<{ text: string; x: number; y: number } | null>(null);
	const uid = Math.random().toString(36).slice(2, 9);
	const listId = `ac-${uid}`;
	const hintId = `hint-${uid}`;

	const html = $derived(
		variant === 'manuscript'
			? scriptHtml(value, voices)
			: pausesHtml(value) + (variant === 'quote' && value ? '<span class="cq">”</span>' : '​')
	);
	const options = $derived(ac ? PAUSES.filter((p) => String(p.ms).startsWith(ac!.filter)) : []);
	const bad = $derived(hasBadPause(value));

	function syncSel() {
		if (ta) sel = { start: ta.selectionStart, end: ta.selectionEnd };
	}

	async function checkAc() {
		if (!ta || ta.selectionStart !== ta.selectionEnd) return (ac = null);
		const pos = ta.selectionStart;
		const before = value.slice(0, pos);
		const m = /<p(?::(\d{0,3}))?$/.exec(before);
		const filter = m?.[1] ?? '';
		if (!m || !PAUSES.some((p) => String(p.ms).startsWith(filter))) return (ac = null);
		measure = before;
		await tick();
		const r = marker.getBoundingClientRect();
		const w = wrap.getBoundingClientRect();
		const x = Math.min(r.left - w.left, Math.max(0, w.width - 200));
		ac = { start: pos - m[0].length, end: pos, filter, index: ac?.index ?? 0, x, y: r.bottom - w.top + 6 };
	}

	function insertText(s: string) {
		// execCommand keeps the native undo stack; fall back to setRangeText where it is gone.
		if (!document.execCommand('insertText', false, s)) {
			ta.setRangeText(s, ta.selectionStart, ta.selectionEnd, 'end');
			ta.dispatchEvent(new Event('input', { bubbles: true }));
		}
	}

	function choose(p: Pause) {
		if (!ac) return;
		ta.focus();
		ta.setSelectionRange(ac.start, ac.end);
		const next = value.slice(ac.end, ac.end + 1);
		ac = null;
		insertText(`<p:${p.ms}>${next && /\s/.test(next) ? '' : ' '}`);
	}

	/** Insert a tag at the caret (or the last caret position), with spaces around it. */
	export function insert(tag: string) {
		ta.focus();
		const start = sel.start < 0 ? value.length : sel.start;
		const end = sel.end < 0 ? value.length : sel.end;
		ta.setSelectionRange(start, end);
		const prev = value.slice(0, start).slice(-1);
		const next = value.slice(end, end + 1);
		insertText(`${prev && !/\s/.test(prev) ? ' ' : ''}${tag}${next && /\s/.test(next) ? '' : ' '}`);
		syncSel();
	}

	export function focus(at?: 'start' | 'end') {
		ta?.focus();
		if (at === 'end') ta.setSelectionRange(value.length, value.length);
		if (at === 'start') ta.setSelectionRange(0, 0);
	}

	function oninput() {
		tip = null;
		value = ta.value;
		syncSel();
		onedit?.(value);
		checkAc();
	}

	function keydown(e: KeyboardEvent) {
		tip = null;
		if (ac && options.length) {
			const n = options.length;
			if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
				e.preventDefault();
				ac.index = (ac.index + (e.key === 'ArrowDown' ? 1 : n - 1)) % n;
				return;
			}
			if ((e.key === 'Enter' && !e.metaKey && !e.ctrlKey && !e.altKey) || e.key === 'Tab') {
				e.preventDefault();
				choose(options[Math.min(ac.index, n - 1)]);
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

	function hover(e: MouseEvent) {
		const w = wrap.getBoundingClientRect();
		for (const c of mirror.querySelectorAll<HTMLElement>('.chip, .bad'))
			for (const r of c.getClientRects())
				if (e.clientX >= r.left && e.clientX <= r.right && e.clientY >= r.top && e.clientY <= r.bottom) {
					tip = { text: c.dataset.tip ?? '', x: r.left - w.left + r.width / 2, y: r.top - w.top };
					return;
				}
		tip = null;
	}
</script>

<div class="mf {variant}" class:empty={!value} class:disabled bind:this={wrap}>
	<div class="mirror" bind:this={mirror} aria-hidden="true">{@html html}</div>
	<div class="mirror measure" aria-hidden="true">{measure}<span bind:this={marker}>{'​'}</span></div>
	<textarea
		bind:this={ta}
		{id}
		{value}
		rows="1"
		{placeholder}
		{disabled}
		aria-label={label}
		aria-labelledby={labelledby}
		aria-describedby={[describedby, bad ? hintId : ''].filter(Boolean).join(' ') || undefined}
		aria-autocomplete="list"
		aria-controls={ac && options.length ? listId : undefined}
		aria-activedescendant={ac && options.length ? `${listId}-${ac.index}` : undefined}
		spellcheck={variant !== 'manuscript'}
		autocomplete="off"
		{oninput}
		onkeydown={keydown}
		onkeyup={syncSel}
		onclick={() => {
			syncSel();
			checkAc();
		}}
		onselect={syncSel}
		{onfocus}
		onblur={(e) => {
			syncSel();
			ac = null;
			onblur?.(e);
		}}
		onmousemove={hover}
		onmouseleave={() => (tip = null)}
	></textarea>
	{#if ac && options.length}
		<ul class="ac" id={listId} role="listbox" aria-label="Insert a pause" style:left="{ac.x}px" style:top="{ac.y}px">
			{#each options as p, i (p.ms)}
				<li
					id="{listId}-{i}"
					role="option"
					aria-selected={i === ac.index}
					class:on={i === ac.index}
					onmousedown={(e) => {
						e.preventDefault();
						choose(p);
					}}
				>
					<span class="dots">{p.dots}</span>
					<span>pause {p.sec} s</span>
					<code>&lt;p:{p.ms}&gt;</code>
				</li>
			{/each}
		</ul>
	{/if}
	{#if tip}
		<span class="tip" role="presentation" style:left="{tip.x}px" style:top="{tip.y}px">{tip.text}</span>
	{/if}
</div>
{#if bad}
	<p class="badhint warn-text" id={hintId}>Pauses are 200, 500 or 900 ms.</p>
{/if}

<style>
	.mf {
		position: relative;
		display: grid;
		--pad-x: 0px;
		--pad-y: 0px;
	}
	.mirror,
	textarea {
		grid-area: 1 / 1;
		margin: 0;
		border: 0;
		padding: var(--pad-y) var(--pad-x) var(--pad-y) var(--pad-l, var(--pad-x));
		font: inherit;
		letter-spacing: inherit;
		font-variation-settings: inherit;
		white-space: pre-wrap;
		overflow-wrap: break-word;
		word-break: normal;
		tab-size: 4;
		min-width: 0;
	}
	.mirror {
		color: var(--ink);
		pointer-events: none;
	}
	.measure {
		visibility: hidden;
	}
	textarea {
		background: transparent;
		color: transparent;
		caret-color: var(--accent);
		resize: none;
		overflow: hidden;
		outline: none;
		width: 100%;
		height: 100%;
		position: relative;
		z-index: 1;
	}
	textarea::placeholder {
		color: var(--ink-2);
		opacity: 0.75;
	}
	textarea::selection {
		color: transparent;
		background: color-mix(in srgb, var(--accent) 26%, transparent);
	}
	.disabled .mirror {
		opacity: 0.6;
	}

	/* Pause chips: the literal tag keeps its width but is invisible; dots sit on top. */
	.mirror :global(.chip) {
		position: relative;
		background: linear-gradient(transparent 18%, var(--tint) 18%, var(--tint) 86%, transparent 86%);
	}
	.mirror :global(.chip .tag) {
		color: transparent;
	}
	.mirror :global(.chip .lab) {
		position: absolute;
		inset: 0;
		display: flex;
		align-items: center;
		justify-content: center;
		gap: 0.3em;
		color: var(--accent);
		font: 500 var(--chip-size, 11px) / 1 var(--mono);
		letter-spacing: 0;
		white-space: nowrap;
		overflow: hidden;
	}
	.mirror :global(.chip .lab b) {
		font: 700 calc(var(--chip-size, 11px) * 1.9) / 0.6 var(--display);
		letter-spacing: 0.04em;
		transform: translateY(-0.14em);
	}
	.mirror :global(.bad) {
		text-decoration: underline wavy var(--warn);
		text-decoration-skip-ink: none;
		text-underline-offset: 0.2em;
		color: var(--warn-ink);
	}
	.mirror :global(.cq) {
		color: var(--ink-2);
	}

	/* Variant: the pull quote. */
	.quote {
		font: 400 48px/56px var(--display);
		font-variation-settings: 'opsz' 120;
		letter-spacing: -0.012em;
		--chip-size: 14px;
	}
	.quote::before {
		content: '\201c';
		position: absolute;
		left: -0.48em;
		top: 0;
		color: var(--ink-2);
		pointer-events: none;
	}
	.quote::after {
		content: '';
		position: absolute;
		left: calc(-1 * var(--pad) + 8px);
		top: 6px;
		bottom: 6px;
		width: 2px;
		background: var(--accent);
		opacity: 0;
		transition: opacity 120ms ease;
	}
	.quote:focus-within::after {
		opacity: 1;
	}
	@media (max-width: 720px) {
		.quote {
			font-size: 30px;
			line-height: 38px;
			--chip-size: 11px;
		}
		.quote::after {
			left: -14px;
		}
	}

	/* Variant: the manuscript (a pasted script in mono). */
	.manuscript {
		font: 400 15px/24px var(--mono);
		--pad-x: 16px;
		--pad-y: 16px;
		--pad-l: 40px;
		--chip-size: 10px;
		background: var(--paper);
		border: 1px solid var(--hair);
		min-height: 320px;
	}
	.manuscript:focus-within {
		outline: 2px solid var(--accent);
		outline-offset: -1px;
	}
	.manuscript :global(.ln) {
		position: relative;
		min-height: 24px;
	}
	.manuscript :global(.ln.cont::before) {
		content: '\21b3';
		position: absolute;
		left: -24px;
		color: var(--ink-2);
	}
	.manuscript :global(.ln.orphan::before) {
		content: '?';
		position: absolute;
		left: -22px;
		color: var(--warn);
	}
	.manuscript :global(.nm) {
		color: var(--ink);
		font-weight: 500;
	}
	.manuscript :global(.nm.female) {
		color: var(--she);
	}
	.manuscript :global(.nm.male) {
		color: var(--he);
	}
	.manuscript :global(.tn) {
		color: var(--ink-2);
	}
	.manuscript :global(.co) {
		color: var(--ink-2);
	}

	/* Variant: one line of the proof. */
	.proof {
		font: 400 18px/28px var(--text);
		--chip-size: 10px;
		--pad-x: 6px;
		--pad-y: 2px;
		margin: 0 -6px;
	}
	.proof:focus-within {
		outline: 2px solid var(--accent);
		outline-offset: 0;
	}

	.ac {
		position: absolute;
		z-index: 30;
		min-width: 200px;
		background: var(--paper);
		border: 1px solid var(--ink);
		box-shadow: 4px 4px 0 color-mix(in srgb, var(--ink) 10%, transparent);
		padding: 4px 0;
		font: 400 15px/22px var(--text);
		letter-spacing: 0;
	}
	.ac li {
		display: grid;
		grid-template-columns: 28px 1fr auto;
		align-items: center;
		gap: 8px;
		padding: 5px 12px;
		cursor: pointer;
		color: var(--ink);
	}
	.ac li.on {
		background: var(--tint);
	}
	.ac .dots {
		color: var(--accent);
		font: 700 22px/1 var(--display);
		letter-spacing: 0.04em;
	}
	.ac code {
		font: 12px var(--mono);
		color: var(--ink-2);
	}
	.tip {
		position: absolute;
		z-index: 20;
		transform: translate(-50%, calc(-100% - 6px));
		background: var(--ink);
		color: var(--paper);
		font: 500 12px/1 var(--mono);
		padding: 6px 8px;
		white-space: nowrap;
		pointer-events: none;
		letter-spacing: 0;
	}
	.badhint {
		font: italic 400 15px/22px var(--text);
		margin-top: 6px;
	}
</style>
