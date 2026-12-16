<!--
  A native <textarea> over a mirror <div> (highlight overlay). Pause tags keep their literal text
  in the value; the mirror draws them as chips (· 0.2s, ·· 0.5s, ··· 0.9s) at the same width, so
  typing, undo and paste stay native. Unknown tags get a warning underline. Typing `<p` opens a
  small autocomplete. In script mode, speaker names and (tones) are coloured too.
-->
<script lang="ts">
	import type { Voice } from '../app/script';
	import { isPreset } from '../app/tones';
	import { PAUSES } from './util';

	interface Props {
		value: string;
		label: string;
		id?: string;
		placeholder?: string;
		script?: boolean;
		/** Lower-cased speaker name → voice, for colouring names in script mode. */
		voices?: Record<string, Voice>;
		maxRows?: number;
		fill?: boolean;
		readonly?: boolean;
		describedby?: string;
		onkeydown?: (e: KeyboardEvent) => void;
		onpaste?: (e: ClipboardEvent) => void;
		onfocus?: () => void;
	}
	let {
		value = $bindable(''),
		label,
		id,
		placeholder = '',
		script = false,
		voices = {},
		maxRows = 6,
		fill = false,
		readonly = false,
		describedby,
		onkeydown,
		onpaste,
		onfocus
	}: Props = $props();

	let ta: HTMLTextAreaElement | undefined = $state();
	let mirror: HTMLDivElement | undefined = $state();
	let ac = $state<{ start: number; options: number[]; i: number } | null>(null);
	const listId = `ac-${Math.random().toString(36).slice(2, 8)}`;

	type Seg = { k: 'text' | 'pz' | 'bad' | 'name' | 'tone' | 'cont'; s: string; label?: string; cls?: string };
	const LINE_RE = /^(\s*(?:[-*•]\s+|\d+[.)]\s+)?)(\**[^:()[\]\n]{1,32}?\**)(\s*)([([][^)\]\n]{1,80}?[)\]])?(\s*:)/;

	function tagSegs(text: string, base: Seg['k'] = 'text'): Seg[] {
		const out: Seg[] = [];
		let last = 0;
		for (const m of text.matchAll(/<p:(\d+)>/g)) {
			if (m.index! > last) out.push({ k: base, s: text.slice(last, m.index) });
			const p = PAUSES.find((x) => x.ms === Number(m[1]));
			out.push(p ? { k: 'pz', s: m[0], label: `${p.dots} ${p.label}` } : { k: 'bad', s: m[0] });
			last = m.index! + m[0].length;
		}
		if (last < text.length) out.push({ k: base, s: text.slice(last) });
		return out;
	}

	function scriptSegs(text: string): Seg[] {
		const out: Seg[] = [];
		const rows = text.split('\n');
		let seen = false;
		rows.forEach((row, i) => {
			const m = LINE_RE.exec(row);
			if (m && m[2].replace(/\*/g, '').trim().split(/\s+/).length <= 3) {
				seen = true;
				const name = m[2].replace(/\*/g, '').trim().toLowerCase();
				out.push({ k: 'text', s: m[1] });
				out.push({ k: 'name', s: m[2], cls: voices[name] ?? 'female' });
				out.push({ k: 'text', s: m[3] });
				if (m[4]) {
					const t = m[4].slice(1, -1).trim().toLowerCase();
					out.push({ k: 'tone', s: m[4], cls: isPreset(t) ? t : 'custom' });
				}
				out.push({ k: 'text', s: m[5] });
				out.push(...tagSegs(row.slice(m[0].length)));
			} else {
				out.push(...tagSegs(row, seen && row.trim() ? 'cont' : 'text'));
			}
			if (i < rows.length - 1) out.push({ k: 'text', s: '\n' });
		});
		return out;
	}

	const segs = $derived(script ? scriptSegs(value) : tagSegs(value));

	function autosize() {
		if (!ta || fill) return;
		ta.style.height = 'auto';
		const cs = getComputedStyle(ta);
		const lh = parseFloat(cs.lineHeight) || 24;
		const pad = parseFloat(cs.paddingTop) + parseFloat(cs.paddingBottom);
		ta.style.height = `${Math.min(ta.scrollHeight, maxRows * lh + pad)}px`;
	}

	$effect(() => {
		void value;
		void placeholder;
		autosize();
		syncScroll();
	});

	function syncScroll() {
		if (mirror && ta) {
			mirror.scrollTop = ta.scrollTop;
			mirror.scrollLeft = ta.scrollLeft;
		}
	}

	function checkAc() {
		if (!ta || readonly) return;
		const pos = ta.selectionStart;
		if (pos !== ta.selectionEnd) return void (ac = null);
		const m = /<p(?::(\d{0,3}))?$/.exec(value.slice(0, pos));
		if (!m) return void (ac = null);
		const digits = m[1] ?? '';
		const options = PAUSES.map((p) => p.ms).filter((ms) => String(ms).startsWith(digits));
		ac = options.length ? { start: pos - m[0].length, options, i: Math.min(ac?.i ?? 0, options.length - 1) } : null;
	}

	function pick(ms: number) {
		if (!ta || !ac) return;
		const end = ta.selectionStart;
		ta.setSelectionRange(ac.start, end);
		const next = value.slice(end);
		replaceSelection(`<p:${ms}>${next && /^\s/.test(next) ? '' : ' '}`);
		ac = null;
	}

	function replaceSelection(text: string) {
		if (!ta) return;
		ta.focus();
		// execCommand keeps the native undo stack; setRangeText is the fallback.
		if (!document.execCommand?.('insertText', false, text)) {
			ta.setRangeText(text, ta.selectionStart, ta.selectionEnd, 'end');
			value = ta.value;
		}
	}

	/** Insert a tag (or any text) at the caret, with spaces around it when needed. */
	export function insert(tag: string) {
		if (!ta) return;
		ta.focus();
		const a = ta.selectionStart;
		const b = ta.selectionEnd;
		const pre = value.slice(0, a);
		const post = value.slice(b);
		const lead = pre && !/\s$/.test(pre) ? ' ' : '';
		const trail = !post || !/^\s/.test(post) ? ' ' : '';
		replaceSelection(lead + tag + trail);
	}
	/** Insert text as typed (no padding), e.g. "Paste as plain text". */
	export function insertRaw(text: string) {
		replaceSelection(text);
	}
	export function focus(end = false) {
		ta?.focus();
		if (end && ta) ta.setSelectionRange(ta.value.length, ta.value.length);
	}

	function keydown(e: KeyboardEvent) {
		if (ac) {
			if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
				e.preventDefault();
				const n = ac.options.length;
				ac.i = (ac.i + (e.key === 'ArrowDown' ? 1 : n - 1)) % n;
				return;
			}
			if (e.key === 'Enter' || e.key === 'Tab') {
				e.preventDefault();
				pick(ac.options[ac.i]);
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

<div class="ta" class:fill class:script>
	<div class="mirror" bind:this={mirror} aria-hidden="true">{#each segs as g, i (i)}{#if g.k === 'pz'}<span class="pz" data-l={g.label}>{g.s}</span>{:else if g.k === 'bad'}<span class="bad">{g.s}</span>{:else if g.k === 'name'}<span class="nm {g.cls}">{g.s}</span>{:else if g.k === 'tone'}<span class="tn" style="--tc: var(--t-{g.cls})">{g.s}</span>{:else if g.k === 'cont'}<span class="ct">{g.s}</span>{:else}{g.s}{/if}{/each}{'​'}</div>
	<textarea
		bind:this={ta}
		bind:value
		{id}
		{placeholder}
		{readonly}
		aria-label={label}
		aria-describedby={describedby}
		aria-autocomplete="list"
		aria-controls={ac ? listId : undefined}
		aria-activedescendant={ac ? `${listId}-${ac.i}` : undefined}
		rows="1"
		spellcheck={!script}
		oninput={checkAc}
		onclick={checkAc}
		onkeyup={(e) => (e.key.startsWith('Arrow') && !ac) || e.key === 'Home' || e.key === 'End' ? checkAc() : undefined}
		onkeydown={keydown}
		onscroll={syncScroll}
		onblur={() => setTimeout(() => (ac = null), 120)}
		{onpaste}
		{onfocus}
	></textarea>
	{#if ac}
		<ul class="ac" id={listId} role="listbox" aria-label="Insert a pause">
			{#each ac.options as ms, i (ms)}
				{@const p = PAUSES.find((x) => x.ms === ms)!}
				<li id="{listId}-{i}" role="option" aria-selected={i === ac.i}>
					<button type="button" tabindex="-1" class:on={i === ac.i} onmousedown={(e) => e.preventDefault()} onclick={() => pick(ms)}>
						<span class="chip">{p.dots} {p.label}</span>
						<code>{p.tag}</code>
						<span class="hint">{ms === 200 ? 'a breath' : ms === 500 ? 'a beat' : 'a long pause'}</span>
					</button>
				</li>
			{/each}
		</ul>
	{/if}
</div>

<style>
	.ta {
		position: relative;
		flex: 1;
		min-width: 0;
		--pad-y: 10px;
		--pad-x: 4px;
	}
	.mirror,
	textarea {
		box-sizing: border-box;
		margin: 0;
		border: 0;
		padding: var(--pad-y) var(--pad-x);
		font: inherit;
		font-size: var(--ta-size, 16px);
		line-height: var(--ta-lh, 24px);
		letter-spacing: normal;
		white-space: pre-wrap;
		overflow-wrap: break-word;
		word-break: normal;
		tab-size: 4;
		scrollbar-gutter: stable;
	}
	.mirror {
		position: absolute;
		inset: 0;
		overflow: hidden;
		color: var(--text);
		pointer-events: none;
	}
	textarea {
		position: relative;
		display: block;
		width: 100%;
		resize: none;
		background: transparent;
		color: transparent;
		caret-color: var(--text);
		outline: none;
		overflow-y: auto;
	}
	textarea::placeholder {
		color: var(--text-3);
	}
	textarea::selection {
		background: color-mix(in srgb, var(--she) 30%, transparent);
	}
	.fill,
	.fill textarea {
		height: 100%;
	}
	.pz {
		position: relative;
		color: transparent;
	}
	.pz::before {
		content: attr(data-l);
		position: absolute;
		inset: 2px -1px;
		display: flex;
		align-items: center;
		justify-content: center;
		border-radius: 999px;
		background: color-mix(in srgb, var(--she) 16%, var(--surface));
		color: var(--she-ink);
		font: 500 11px/1 'DM Mono', ui-monospace, monospace;
		letter-spacing: -0.2px;
		white-space: nowrap;
	}
	.bad {
		text-decoration: underline wavy var(--warn);
		text-decoration-thickness: 1.5px;
		text-underline-offset: 4px;
	}
	.nm {
		font-weight: inherit;
	}
	.nm.female {
		color: var(--she-ink);
	}
	.nm.male {
		color: var(--he-ink);
	}
	.tn {
		color: color-mix(in srgb, var(--tc) 80%, var(--text));
	}
	.ct {
		color: var(--text-2);
	}
	.ac {
		position: absolute;
		left: 0;
		bottom: calc(100% + 8px);
		z-index: 30;
		margin: 0;
		padding: 6px;
		list-style: none;
		min-width: 260px;
		background: var(--surface);
		border: 1px solid var(--line);
		border-radius: 14px;
		box-shadow: var(--shadow-2);
	}
	.ac button {
		display: flex;
		align-items: center;
		gap: 10px;
		width: 100%;
		padding: 7px 10px;
		border: 0;
		border-radius: 9px;
		background: none;
		color: var(--text);
		font: inherit;
		font-size: 13px;
		text-align: left;
		cursor: pointer;
	}
	.ac button.on,
	.ac button:hover {
		background: var(--hover);
	}
	.ac .chip {
		min-width: 62px;
		padding: 3px 8px;
		border-radius: 999px;
		background: color-mix(in srgb, var(--she) 16%, var(--surface));
		color: var(--she-ink);
		font: 500 11px/1.2 'DM Mono', monospace;
		text-align: center;
	}
	.ac code {
		font: 12px 'DM Mono', monospace;
		color: var(--text-2);
	}
	.ac .hint {
		margin-left: auto;
		color: var(--text-2);
		font-size: 12px;
	}
</style>
