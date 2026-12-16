<!--
  Text field with pause chips. A mirror <div> behind a transparent <textarea> draws <p:500>
  as a chip ("·· 0.5 s") in exactly the space the tag takes, so typing, undo and paste stay
  native. Typing "<p" opens a three-item menu; unknown tags get a warning underline.
-->
<script lang="ts">
	import { tick } from 'svelte';
	import { PAUSES, tokenize } from './ui';

	type Pause = (typeof PAUSES)[number];
	let {
		value = $bindable(''),
		id,
		label,
		placeholder = '',
		describedby,
		onkeydown: onKey
	}: {
		value: string;
		id?: string;
		label?: string;
		placeholder?: string;
		describedby?: string;
		onkeydown?: (e: KeyboardEvent) => void;
	} = $props();

	let ta: HTMLTextAreaElement | undefined = $state();
	let box: HTMLDivElement | undefined = $state();
	let scroller: HTMLDivElement | undefined = $state();
	let marker: HTMLSpanElement | undefined = $state();
	let shift = $state(0);
	let menu = $state<{ start: number; end: number; items: Pause[]; i: number; x: number; y: number } | null>(null);
	const tokens = $derived(tokenize(value));

	function put(text: string, start: number, end: number) {
		if (!ta) return;
		ta.focus();
		ta.setSelectionRange(start, end);
		if (!document.execCommand('insertText', false, text)) {
			ta.setRangeText(text, start, end, 'end');
			value = ta.value;
		}
	}

	/** Insert a pause tag at the caret, with spaces around it where needed. */
	export function insert(tag: string) {
		if (!ta) return;
		const s = ta.selectionStart;
		const e = ta.selectionEnd;
		const before = ta.value.slice(0, s);
		const after = ta.value.slice(e);
		const l = before && !/\s$/.test(before) ? ' ' : '';
		const r = after && !/^\s/.test(after) ? ' ' : '';
		put(`${l}${tag}${r}`, s, e);
		menu = null;
	}

	export function focus() {
		ta?.focus();
	}

	async function check() {
		if (!ta || ta.selectionStart !== ta.selectionEnd) return (menu = null);
		const pos = ta.selectionStart;
		const m = /<p(?::(\d{0,3}))?$/.exec(ta.value.slice(0, pos));
		const items = m ? PAUSES.filter((p) => !m[1] || String(p.ms).startsWith(m[1])) : [];
		if (!m || !items.length) return (menu = null);
		menu = { start: m.index, end: pos, items, i: Math.min(menu?.i ?? 0, items.length - 1), x: 0, y: 0 };
		await tick();
		if (menu && marker && box) {
			menu.x = Math.max(0, Math.min(marker.offsetLeft, box.clientWidth - 214));
			menu.y = marker.offsetTop + marker.offsetHeight - shift - (scroller?.scrollTop ?? 0);
		}
	}

	function choose(p: Pause) {
		if (!menu) return;
		const { start, end } = menu;
		menu = null;
		put(p.tag, start, end);
	}

	function keydown(e: KeyboardEvent) {
		if (menu) {
			if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
				e.preventDefault();
				const n = menu.items.length;
				menu.i = (menu.i + (e.key === 'ArrowDown' ? 1 : n - 1)) % n;
				return;
			}
			if ((e.key === 'Enter' && !e.metaKey && !e.ctrlKey && !e.altKey) || e.key === 'Tab') {
				e.preventDefault();
				choose(menu.items[menu.i]);
				return;
			}
			if (e.key === 'Escape') {
				e.preventDefault();
				e.stopPropagation();
				menu = null;
				return;
			}
		}
		if (e.altKey && !e.metaKey && !e.ctrlKey && /^Digit[123]$/.test(e.code)) {
			e.preventDefault();
			insert(PAUSES[Number(e.code.slice(5)) - 1].tag);
			return;
		}
		onKey?.(e);
	}
</script>

<div class="wrap" bind:this={box}>
<div class="pf" bind:this={scroller}>
	<div class="inner">
		<div class="mirror" aria-hidden="true" style:transform="translateY({-shift}px)">{#each tokens as t, i (i)}{#if t.kind === 'text'}{t.text}{:else if t.kind === 'pause'}<span class="pz"><span class="raw">{t.text}</span><span class="chip">{t.dots} {t.label.replace(' s', 's')}</span></span>{:else}<span class="bad">{t.text}</span>{/if}{/each}{'​'}</div>
		{#if menu}<div class="mirror measure" aria-hidden="true">{value.slice(0, menu.end)}<span bind:this={marker}>&#8203;</span></div>{/if}
		<textarea
			bind:this={ta}
			bind:value
			{id}
			{placeholder}
			aria-label={label}
			aria-describedby={describedby}
			aria-autocomplete="list"
			aria-controls={menu ? `${id}-ac` : undefined}
			spellcheck="true"
			rows="1"
			oninput={check}
			onclick={check}
			onkeyup={(e) => (e.key === 'ArrowLeft' || e.key === 'ArrowRight') && check()}
			onkeydown={keydown}
			onblur={() => setTimeout(() => (menu = null), 150)}
			onscroll={() => (shift = ta?.scrollTop ?? 0)}
		></textarea>
	</div>
</div>
	{#if menu}
		<div class="ac" id="{id}-ac" role="listbox" aria-label="Insert a pause" style:left="{menu.x}px" style:top="{menu.y + 4}px">
			{#each menu.items as p, i (p.tag)}
				<button
					type="button"
					role="option"
					aria-selected={i === menu.i}
					class:on={i === menu.i}
					tabindex="-1"
					onmousedown={(e) => e.preventDefault()}
					onclick={() => choose(p)}
				>
					<span class="pchip">{p.dots} {p.label}</span><code>{p.tag}</code><kbd>Alt {p.key}</kbd>
				</button>
			{/each}
		</div>
	{/if}
</div>

<style>
	.wrap {
		position: relative;
		flex: 1;
		min-width: 0;
	}
	.pf {
		position: relative;
		background: var(--bg);
		border: 1px solid var(--line);
		border-radius: 4px;
		max-height: 112px;
		overflow-y: auto;
		scrollbar-width: thin;
	}
	.pf:focus-within {
		border-color: rgb(245 184 61 / 0.7);
		box-shadow: 0 0 0 1px rgb(245 184 61 / 0.35);
	}
	.inner {
		position: relative;
	}
	.mirror,
	textarea {
		font: 400 14px/22px var(--sans);
		letter-spacing: 0;
		padding: 4px 10px;
		margin: 0;
		border: 0;
		white-space: pre-wrap;
		overflow-wrap: break-word;
		word-break: normal;
		tab-size: 4;
		box-sizing: border-box;
		width: 100%;
	}
	.mirror {
		color: var(--text);
		min-height: 32px;
		pointer-events: none;
	}
	.measure {
		position: absolute;
		inset: 0;
		visibility: hidden;
	}
	textarea {
		position: absolute;
		inset: 0;
		height: 100%;
		resize: none;
		overflow: hidden;
		background: transparent;
		color: transparent;
		caret-color: var(--amber);
		outline: none;
	}
	textarea::placeholder {
		color: var(--text-3);
	}
	textarea::selection {
		background: rgb(245 184 61 / 0.32);
		color: transparent;
	}
	.pz {
		position: relative;
	}
	.raw {
		color: transparent;
	}
	.chip {
		position: absolute;
		top: 1px;
		height: 15px;
		left: -1px;
		right: -1px;
		display: flex;
		align-items: center;
		justify-content: center;
		border-radius: 3px;
		background: rgb(245 184 61 / 0.16);
		box-shadow: inset 0 0 0 1px rgb(245 184 61 / 0.45);
		color: var(--amber);
		font: 600 10px/1 var(--mono);
		letter-spacing: -0.02em;
		white-space: nowrap;
	}
	.bad {
		text-decoration: underline wavy var(--warn);
		text-underline-offset: 3px;
		color: var(--warn);
	}
	.ac {
		position: absolute;
		z-index: 5;
		min-width: 210px;
		padding: 4px;
		background: var(--panel-2);
		border: 1px solid var(--line-2);
		border-radius: 4px;
		box-shadow: 0 10px 24px rgb(0 0 0 / 0.5);
	}
	.ac button {
		display: flex;
		align-items: center;
		gap: 10px;
		width: 100%;
		height: 28px;
		padding: 0 8px;
		border: 0;
		border-radius: 3px;
		background: none;
		color: var(--text);
		font: inherit;
		text-align: left;
		cursor: pointer;
	}
	.ac button.on,
	.ac button:hover {
		background: var(--line);
	}
	.pchip {
		font: 600 10px/1 var(--mono);
		color: var(--amber);
		background: rgb(245 184 61 / 0.16);
		padding: 3px 5px;
		border-radius: 3px;
		min-width: 58px;
		text-align: center;
	}
	.ac code {
		font: 12px var(--mono);
		color: var(--text-2);
	}
	.ac kbd {
		margin-left: auto;
		font: 10px var(--mono);
		color: var(--text-3);
	}
</style>
