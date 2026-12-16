<!-- The chat list: pinned Solo, your chats (Mine), and the conversation library as an inbox. -->
<script lang="ts">
	import { CONVERSATIONS, language } from '../app/library';
	import type { Chat, ThreadApp } from './thread.svelte';
	import Icon from './Icon.svelte';
	import Credit from './Credit.svelte';
	import { approx, clock, VOICE_LABEL } from './util';

	interface Props {
		app: ThreadApp;
		onopen: (id: string) => void;
		ondetails?: () => void;
		mobile?: boolean;
	}
	let { app, onopen, ondetails, mobile = false }: Props = $props();
	const s = $derived(app.s);
	const EXP = 'Caramel-2 is trained on English only; other languages may sound wrong.';

	let q = $state('');
	let tab = $state<'all' | 'mine' | 'library'>('all');

	const match = (c: Chat) => {
		const k = q.trim().toLowerCase();
		return !k || c.title.toLowerCase().includes(k) || c.category.toLowerCase().includes(k) || c.bubbles.some((b) => b.text.toLowerCase().includes(k));
	};
	const mine = $derived(app.mine.filter(match));
	const lib = $derived(app.library.filter(match));
	const groups = $derived.by(() => {
		const m = new Map<string, Chat[]>();
		for (const c of lib) {
			const key = c.category;
			if (!m.has(key)) m.set(key, []);
			m.get(key)!.push(c);
		}
		return [...m.entries()];
	});
	const showSolo = $derived(tab !== 'library' && (!q.trim() || 'solo one voice'.includes(q.trim().toLowerCase()) || match(app.solo)));
</script>

{#snippet avatars(c: Chat)}
	<span class="avs" aria-hidden="true">
		<span class="av she">{c.names.female.slice(0, 1)}</span>
		<span class="av he">{c.names.male.slice(0, 1)}</span>
	</span>
{/snippet}

{#snippet row(c: Chat)}
	{@const L = language(c.lang)}
	<li>
		<button class="item" class:active={app.activeId === c.id} aria-current={app.activeId === c.id ? 'true' : undefined} onclick={() => onopen(c.id)}>
			{@render avatars(c)}
			<span class="body">
				<span class="t1">
					<span class="title" lang={c.lang}>{c.title}</span>
				</span>
				<span class="t2">
					{#if L.experimental}<span class="exp" title={EXP}>{L.name} · Experimental</span>{/if}
					{#if c.kind === 'mine' && c.bubbles.length}<span class="nm">{c.nameOf(c.bubbles[c.bubbles.length - 1])}:</span>{/if}
					<span lang={c.lang}>{c.preview || 'No lines yet'}</span>
				</span>
			</span>
			<span class="side mono">
				{#if c.duration !== null}{clock(c.duration)}{:else if c.bubbles.length}≈ {approx(c.estimate)}{/if}
				{#if c.kind === 'mine' && c.bubbles.length}<span class="rc">{c.renderedCount}/{c.bubbles.length}</span>{/if}
			</span>
		</button>
	</li>
{/snippet}

<div class="list">
	<header>
		<div class="brand">
			<span class="logo" aria-hidden="true"><Icon name="wave" size={16} stroke={2.4} /></span>
			<h1>Caramel‑2</h1>
		</div>
		<div class="hb">
			<button class="new" onclick={() => app.newChat() && onopen(app.activeId)} aria-label="New chat"><Icon name="compose" size={18} /><span>New</span></button>
			{#if mobile && ondetails}
				<button class="ib" onclick={ondetails} aria-label="Details and settings"><Icon name="info" size={20} /></button>
			{/if}
		</div>
	</header>

	<div class="controls">
		<label class="search">
			<Icon name="search" size={16} />
			<span class="sr">Search chats</span>
			<input bind:value={q} placeholder="Search chats" />
			{#if q}<button class="clr" aria-label="Clear search" onclick={() => (q = '')}><Icon name="close" size={14} /></button>{/if}
		</label>
		<div class="tabs" role="group" aria-label="Show">
			{#each [['all', 'All'], ['mine', 'Mine'], ['library', 'Library']] as const as [k, l] (k)}
				<button aria-pressed={tab === k} onclick={() => (tab = k)}>{l}</button>
			{/each}
		</div>
	</div>

	<nav class="scroll" aria-label="Chats">
		{#if showSolo}
			<ul>
				<li>
					<button class="item solo" class:active={app.activeId === 'solo'} aria-current={app.activeId === 'solo' ? 'true' : undefined} onclick={() => onopen('solo')}>
						<span class="avs one" aria-hidden="true"><span class="av {s.voice === 'female' ? 'she' : 'he'}">{VOICE_LABEL[s.voice].slice(0, 1)}</span></span>
						<span class="body">
							<span class="t1"><span class="title">Solo</span><span class="pin"><Icon name="pin" size={12} />one voice</span></span>
							<span class="t2">{app.solo.preview || 'Say a single line, hear it right away'}</span>
						</span>
						<span class="side mono">{app.solo.bubbles.length ? `${app.solo.bubbles.length}` : ''}</span>
					</button>
				</li>
			</ul>
		{/if}

		{#if tab !== 'library'}
			<h2>Mine <span class="n">{app.mine.length}</span></h2>
			{#if mine.length}
				<ul>{#each mine as c (c.id)}{@render row(c)}{/each}</ul>
			{:else}
				<p class="empty">
					{q ? 'No matches.' : 'Your chats show up here. Start one with'}
					{#if !q}<button class="link" onclick={() => app.newChat() && onopen(app.activeId)}>New</button> or open one from the Library.{/if}
				</p>
			{/if}
		{/if}

		{#if tab !== 'mine'}
			<h2>Library <span class="n">{CONVERSATIONS.length}</span></h2>
			{#each groups as [cat, cs] (cat)}
				<h3>{cat}</h3>
				<ul>{#each cs as c (c.id)}{@render row(c)}{/each}</ul>
			{:else}
				<p class="empty">No library chats match “{q}”.</p>
			{/each}
		{/if}

		{#if mobile}
			<div class="foot"><Credit /></div>
		{/if}
	</nav>
</div>

<style>
	.list {
		display: flex;
		flex-direction: column;
		height: 100%;
		min-height: 0;
		background: var(--sidebar);
	}
	header {
		display: flex;
		align-items: center;
		justify-content: space-between;
		height: 64px;
		padding: 0 12px 0 18px;
		flex: none;
	}
	.brand {
		display: flex;
		align-items: center;
		gap: 10px;
	}
	.logo {
		display: grid;
		place-items: center;
		width: 30px;
		height: 30px;
		border-radius: 10px;
		background: linear-gradient(140deg, #f3a35f, #c8672c);
		color: #fff;
	}
	h1 {
		margin: 0;
		font-size: 18px;
		font-weight: 700;
		letter-spacing: -0.2px;
	}
	.hb {
		display: flex;
		gap: 4px;
	}
	.new {
		display: inline-flex;
		align-items: center;
		gap: 6px;
		height: 34px;
		padding: 0 12px 0 10px;
		border-radius: 999px;
		border: 1px solid var(--line);
		background: var(--surface);
		color: var(--text);
		font-size: 13px;
		font-weight: 600;
		cursor: pointer;
	}
	.new:hover {
		border-color: var(--text-3);
	}
	.ib {
		display: grid;
		place-items: center;
		width: 36px;
		height: 36px;
		border-radius: 50%;
		border: 0;
		background: none;
		color: var(--text);
		cursor: pointer;
	}
	.controls {
		display: flex;
		flex-direction: column;
		gap: 10px;
		padding: 0 12px 10px;
		flex: none;
	}
	.search {
		display: flex;
		align-items: center;
		gap: 8px;
		height: 38px;
		padding: 0 12px;
		border-radius: 12px;
		background: var(--surface);
		border: 1px solid var(--line);
		color: var(--text-2);
	}
	.search:focus-within {
		border-color: var(--accent);
		box-shadow: 0 0 0 3px color-mix(in srgb, var(--accent) 16%, transparent);
	}
	.search input {
		flex: 1;
		min-width: 0;
		border: 0;
		background: none;
		color: var(--text);
		font-size: 14px;
		outline: none;
	}
	.search input::placeholder {
		color: var(--text-3);
	}
	.clr {
		display: grid;
		place-items: center;
		width: 22px;
		height: 22px;
		border-radius: 50%;
		border: 0;
		background: var(--hover);
		color: var(--text-2);
		cursor: pointer;
	}
	.tabs {
		display: flex;
		gap: 6px;
	}
	.tabs button {
		height: 30px;
		padding: 0 14px;
		border-radius: 999px;
		border: 1px solid var(--line);
		background: var(--surface);
		color: var(--text-2);
		font-size: 13px;
		font-weight: 600;
		cursor: pointer;
	}
	.tabs button[aria-pressed='true'] {
		background: var(--primary);
		border-color: var(--primary);
		color: var(--on-primary);
	}
	.scroll {
		flex: 1;
		min-height: 0;
		overflow-y: auto;
		padding: 0 8px 16px;
	}
	ul {
		margin: 0;
		padding: 0;
		list-style: none;
	}
	h2 {
		display: flex;
		align-items: center;
		gap: 6px;
		margin: 16px 10px 6px;
		font-size: 11px;
		font-weight: 700;
		letter-spacing: 0.08em;
		text-transform: uppercase;
		color: var(--text-2);
	}
	h2 .n {
		padding: 0 6px;
		border-radius: 999px;
		background: var(--hover);
		font-size: 10.5px;
		letter-spacing: 0;
	}
	h3 {
		margin: 10px 10px 2px;
		font-size: 11.5px;
		font-weight: 600;
		color: var(--text-2);
	}
	.item {
		display: flex;
		align-items: center;
		gap: 12px;
		width: 100%;
		padding: 9px 10px;
		border: 0;
		border-radius: 14px;
		background: none;
		color: var(--text);
		text-align: left;
		cursor: pointer;
	}
	.item:hover {
		background: var(--hover);
	}
	.item.active {
		background: var(--active);
		box-shadow: inset 0 0 0 1px var(--line);
	}
	.avs {
		position: relative;
		flex: none;
		width: 46px;
		height: 40px;
	}
	.avs .av {
		position: absolute;
		display: grid;
		place-items: center;
		width: 26px;
		height: 26px;
		border-radius: 50%;
		color: #fff;
		font-size: 12px;
		font-weight: 700;
		box-shadow: 0 0 0 2px var(--sidebar);
	}
	.avs .av.she {
		left: 0;
		top: 0;
		background: var(--she-av);
	}
	.avs .av.he {
		right: 0;
		bottom: 0;
		background: var(--he-av);
	}
	.avs.one .av {
		position: static;
		width: 36px;
		height: 36px;
		margin-left: 4px;
		font-size: 15px;
	}
	.body {
		flex: 1;
		min-width: 0;
		display: flex;
		flex-direction: column;
		gap: 2px;
	}
	.t1 {
		display: flex;
		align-items: center;
		gap: 6px;
		min-width: 0;
	}
	.title {
		font-size: 14px;
		font-weight: 600;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.pin {
		display: inline-flex;
		align-items: center;
		gap: 3px;
		font-size: 11.5px;
		color: var(--text-2);
	}
	.exp {
		flex: none;
		margin-right: 4px;
		padding: 1px 6px;
		border-radius: 999px;
		background: color-mix(in srgb, var(--t-custom) 14%, transparent);
		color: var(--teal-ink);
		font-size: 10.5px;
		font-weight: 600;
	}
	.t2 {
		font-size: 13px;
		color: var(--text-2);
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.t2 .nm {
		color: var(--text);
		font-weight: 500;
	}
	.side {
		flex: none;
		display: flex;
		flex-direction: column;
		align-items: flex-end;
		gap: 3px;
		font-size: 11.5px;
		color: var(--text-2);
	}
	.rc {
		padding: 0 5px;
		border-radius: 999px;
		background: var(--hover);
		font-size: 10.5px;
	}
	.mono {
		font-family: 'DM Mono', ui-monospace, monospace;
	}
	.empty {
		margin: 4px 10px 8px;
		font-size: 12.5px;
		line-height: 1.5;
		color: var(--text-2);
	}
	.link {
		border: 0;
		padding: 0;
		background: none;
		color: var(--accent-ink);
		font: inherit;
		font-weight: 600;
		text-decoration: underline;
		cursor: pointer;
	}
	.foot {
		padding: 20px 10px 8px;
		text-align: center;
	}
	.sr {
		position: absolute;
		width: 1px;
		height: 1px;
		overflow: hidden;
		clip-path: inset(50%);
	}
	.search input:focus-visible {
		outline: none;
	}
</style>
