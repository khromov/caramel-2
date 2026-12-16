<!--
  Top bar: logo, search across phrases and conversations, language filter (non-English options
  carry Experimental badges), the engine badge (● Ready · Fast, with switch format / storage /
  remove), and the theme switch.
-->
<script lang="ts">
	import { CONVERSATIONS, LANGUAGES, PHRASES, language } from '../../../lib/app/library';
	import { FORMATS, type Format } from '../../../lib/app/studio.svelte';
	import { EXPERIMENTAL_TIP, getCrate, NO_GPU } from './crate.svelte';
	import { fmtBytes } from './util';
	import Icon from './Icon.svelte';
	import Menu from './Menu.svelte';

	let { mobile = false }: { mobile?: boolean } = $props();

	const crate = getCrate();
	const studio = crate.studio;
	let searchOpen = $state(false);
	let confirmRemove = $state(false);
	let searchEl: HTMLInputElement | undefined = $state();

	const counts = $derived(
		PHRASES.reduce<Record<string, number>>((a, p) => {
			a[p.lang] = (a[p.lang] ?? 0) + 1;
			return a;
		}, {})
	);
	const langLabel = $derived(crate.lang === 'all' ? 'All languages' : language(crate.lang).native);
	const langShort = $derived(crate.lang === 'all' ? 'ALL' : crate.lang.toUpperCase());
	const other = $derived<Format>((studio.loadedFormat ?? studio.format) === 'q8' ? 'bf16' : 'q8');
	const cachedTotal = $derived(studio.cached.q8 + studio.cached.bf16);
	const p = $derived(studio.progress);

	const badge = $derived.by(() => {
		if (!crate.checked) return { cls: 'idle', text: 'Checking…' };
		if (!studio.hasWebGPU) return { cls: 'bad', text: 'No WebGPU' };
		if (studio.status === 'error') return { cls: 'bad', text: crate.loadFailed ? 'Download stopped' : 'GPU reset' };
		if (studio.status === 'loading')
			return p?.phase === 'download'
				? { cls: 'load', text: `Downloading ${Math.floor((100 * p.loaded) / p.total)} %` }
				: { cls: 'load', text: 'Loading…' };
		if (studio.status === 'busy') return { cls: 'busy', text: `Speaking · ${FORMATS[studio.loadedFormat ?? 'q8'].short}` };
		if (studio.ready) return { cls: 'ok', text: `Ready · ${FORMATS[studio.loadedFormat ?? 'q8'].short}` };
		return { cls: 'idle', text: 'Voice not downloaded' };
	});

	function search(v: string) {
		crate.query = v;
		if (v.trim() && crate.view.name !== 'discover') crate.view = { name: 'discover', category: null };
	}

	async function openSearch() {
		searchOpen = !searchOpen;
		if (searchOpen) requestAnimationFrame(() => searchEl?.focus());
		else crate.query = '';
	}
</script>

<header class="top" class:mobile>
	<button class="brand" onclick={() => ((crate.view = { name: 'discover', category: null }), (crate.query = ''))} aria-label="Caramel-2 Crate, home">
		<svg width="28" height="28" viewBox="0 0 28 28" aria-hidden="true">
			<circle cx="14" cy="14" r="13" fill="var(--primary)" />
			<path d="M14 1a13 13 0 0 0 0 26Z" fill="var(--text)" />
			<circle cx="14" cy="14" r="4.2" fill="var(--bg)" />
			<circle cx="14" cy="14" r="1.4" fill="var(--primary)" />
		</svg>
		<span class="wordmark">Caramel‑2</span>
		{#if !mobile}<span class="crate-tag">Crate</span>{/if}
	</button>

	{#if !mobile || searchOpen}
		<div class="search" class:floating={mobile}>
			<Icon name="search" size={18} />
			<input
				bind:this={searchEl}
				type="search"
				value={crate.query}
				oninput={(e) => search(e.currentTarget.value)}
				placeholder="Search {PHRASES.length} lines and {CONVERSATIONS.length} conversations…"
				aria-label="Search lines and conversations"
			/>
			{#if crate.query}<button class="icon-btn sm" aria-label="Clear search" onclick={() => search('')}><Icon name="x" size={16} /></button>{/if}
		</div>
	{/if}

	<div class="right">
		{#if mobile}
			<button class="icon-btn" aria-label={searchOpen ? 'Close search' : 'Search'} aria-expanded={searchOpen} onclick={openSearch}><Icon name={searchOpen ? 'x' : 'search'} /></button>
		{/if}

		<Menu label="Language: {langLabel}" cls="lang" minWidth="260px">
			{#snippet trigger()}
				<Icon name="globe" size={16} />
				<span>{mobile ? langShort : langLabel}</span>
				{#if crate.lang !== 'en' && crate.lang !== 'all'}<span class="exp xs">Exp</span>{/if}
				<Icon name="chevronDown" size={14} />
			{/snippet}
			{#snippet children(close)}
				<div class="lang-list scroll">
					<button class="menu-item" role="menuitemradio" aria-checked={crate.lang === 'all'} onclick={() => ((crate.lang = 'all'), close())}>
						All languages <span class="meta">{PHRASES.length}</span>
					</button>
					<div class="menu-sep"></div>
					{#each LANGUAGES as l (l.code)}
						<button
							class="menu-item"
							role="menuitemradio"
							aria-checked={crate.lang === l.code}
							title={l.experimental ? EXPERIMENTAL_TIP : undefined}
							onclick={() => ((crate.lang = l.code), close())}
						>
							<span class="ln">{l.native}{#if l.native !== l.name}<small>{l.name}</small>{/if}</span>
							{#if l.experimental}<span class="exp" title={EXPERIMENTAL_TIP}>Experimental</span>{/if}
							<span class="meta">{counts[l.code] ?? 0}</span>
						</button>
						{#if !l.experimental}
							<p class="menu-label lnote">Trained on English. Every other language is experimental.</p>
						{/if}
					{/each}
				</div>
			{/snippet}
		</Menu>

		{#if crate.checked && studio.hasWebGPU && (studio.ready || studio.busy)}
			<Menu label="Voice engine: {badge.text}" cls="badge {badge.cls}" minWidth="300px">
				{#snippet trigger()}<span class="bdot" aria-hidden="true"></span>{#if !mobile}<span>{badge.text}</span>{/if}<Icon name="chevronDown" size={14} />{/snippet}
				{#snippet children(close)}
					<div class="eng">
						<p class="menu-label eyebrow">Voice engine</p>
						{#each ['q8', 'bf16'] as const as f (f)}
							{@const loaded = studio.loadedFormat === f}
							{@const left = studio.downloadBytes(f)}
							<button
								class="menu-item fmt"
								role="menuitemradio"
								aria-checked={loaded}
								disabled={loaded || studio.busy}
								onclick={() => (studio.load(f), close())}
							>
								<span class="fl">
									<strong>{FORMATS[f].label}</strong>
									<small>{loaded ? 'Loaded' : left === 0 ? 'Cached · switches in seconds' : `Switch · ${fmtBytes(left)} download`}</small>
								</span>
								{#if loaded}<span class="meta"><Icon name="check" size={16} /></span>{/if}
							</button>
						{/each}
						<div class="menu-sep"></div>
						<p class="menu-label eyebrow">Stored in this browser</p>
						<p class="menu-label store mono">
							Fast {fmtBytes(studio.cached.q8)} · Reference {fmtBytes(studio.cached.bf16)}
						</p>
						{#if confirmRemove}
							<div class="confirm">
								<span>Remove {fmtBytes(cachedTotal)}? You'll download again next time.</span>
								<button class="btn btn-danger btn-sm" onclick={() => (studio.forgetDownloads(), (confirmRemove = false), close())}>Remove</button>
								<button class="btn btn-quiet btn-sm" onclick={() => (confirmRemove = false)}>Keep</button>
							</div>
						{:else}
							<button class="menu-item danger" role="menuitem" onclick={() => (confirmRemove = true)}><Icon name="trash" size={16} /> Remove from this browser <span class="meta">{fmtBytes(cachedTotal)}</span></button>
						{/if}
						{#if studio.gpuName}<p class="menu-label gpu mono"><Icon name="chip" size={14} /> {studio.gpuName}</p>{/if}
					</div>
				{/snippet}
			</Menu>
		{:else}
			<button
				class="badge {badge.cls}"
				title={!studio.hasWebGPU ? NO_GPU : undefined}
				aria-label="Voice engine: {badge.text}"
				onclick={() => {
					if (!studio.hasWebGPU) crate.toast(NO_GPU, 'error', 6000);
					else if (studio.status === 'idle') crate.dialog = true;
					else if (studio.status === 'error') studio.load(studio.format);
				}}
			>
				<span class="bdot" aria-hidden="true"></span>{#if !mobile}<span>{badge.text}</span>{/if}
			</button>
		{/if}

		<button
			class="icon-btn"
			aria-label={crate.theme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme'}
			title={crate.theme === 'dark' ? 'Light theme' : 'Dark theme'}
			onclick={() => (crate.theme = crate.theme === 'dark' ? 'light' : 'dark')}><Icon name={crate.theme === 'dark' ? 'sun' : 'moon'} /></button
		>
	</div>
</header>

<style>
	.top {
		display: grid;
		grid-template-columns: 220px minmax(0, 560px) 1fr;
		align-items: center;
		gap: 20px;
		height: 64px;
		padding: 0 16px 0 20px;
		border-bottom: 1px solid var(--line);
		background: var(--bg);
		position: relative;
		z-index: 3;
	}
	.brand {
		display: inline-flex;
		align-items: center;
		gap: 10px;
		justify-self: start;
		border-radius: 10px;
		padding: 4px;
		margin-left: -4px;
	}
	.wordmark {
		font: 800 20px/1 var(--font-display);
		letter-spacing: -0.03em;
	}
	.crate-tag {
		font: 600 10.5px/1 var(--font-mono);
		text-transform: uppercase;
		letter-spacing: 0.1em;
		color: var(--text-2);
		padding: 4px 6px;
		border-radius: 6px;
		box-shadow: inset 0 0 0 1px var(--line);
	}
	.search {
		display: flex;
		align-items: center;
		gap: 10px;
		height: 42px;
		padding: 0 6px 0 14px;
		border-radius: 999px;
		background: var(--surface);
		box-shadow: inset 0 0 0 1px var(--line);
		color: var(--text-2);
	}
	.search:focus-within {
		box-shadow:
			inset 0 0 0 1.5px var(--primary),
			0 0 0 4px var(--primary-tint);
	}
	.search input:focus-visible {
		outline: none;
	}
	.search input {
		flex: 1;
		min-width: 0;
		height: 100%;
		border: 0;
		background: transparent;
		color: var(--text);
		outline: none;
		font-size: 14px;
	}
	.search input::-webkit-search-cancel-button {
		display: none;
	}
	.right {
		display: flex;
		align-items: center;
		justify-content: flex-end;
		gap: 6px;
	}
	.right :global(.lang) {
		display: inline-flex;
		align-items: center;
		gap: 6px;
		height: 36px;
		padding: 0 12px;
		border-radius: 999px;
		background: var(--surface);
		box-shadow: inset 0 0 0 1px var(--line);
		font-weight: 600;
		font-size: 13px;
		color: var(--text);
	}
	.right :global(.badge) {
		display: inline-flex;
		align-items: center;
		gap: 8px;
		height: 36px;
		padding: 0 12px;
		border-radius: 999px;
		font-weight: 600;
		font-size: 13px;
		background: var(--surface);
		box-shadow: inset 0 0 0 1px var(--line);
		color: var(--text);
		white-space: nowrap;
	}
	.right :global(.bdot) {
		width: 9px;
		height: 9px;
		border-radius: 999px;
		background: var(--text-3);
		flex: none;
	}
	.right :global(.badge.ok .bdot) {
		background: var(--ok);
		box-shadow: 0 0 0 3px color-mix(in srgb, var(--ok) 25%, transparent);
	}
	.right :global(.badge.busy .bdot) {
		background: var(--primary);
		animation: blink 1s ease-in-out infinite;
	}
	.right :global(.badge.load .bdot) {
		background: var(--primary);
		animation: blink 1.2s ease-in-out infinite;
	}
	.right :global(.badge.bad) {
		color: var(--error);
		box-shadow: inset 0 0 0 1px var(--error);
	}
	.right :global(.badge.bad .bdot) {
		background: var(--error);
	}
	.right :global(.badge.idle .bdot) {
		background: transparent;
		box-shadow: inset 0 0 0 2px var(--text-3);
	}
	@keyframes blink {
		50% {
			opacity: 0.35;
		}
	}
	.xs {
		height: 16px;
		font-size: 9px;
		padding: 0 5px;
	}
	.lang-list {
		max-height: min(420px, 70vh);
		overflow-y: auto;
	}
	.ln {
		display: grid;
		line-height: 1.2;
	}
	.ln small {
		color: var(--text-2);
		font-size: 11.5px;
	}
	.lnote {
		font-size: 11.5px;
		color: var(--text-2);
	}
	.eng {
		display: grid;
		gap: 2px;
	}
	.fmt {
		align-items: center;
	}
	.fl {
		display: grid;
		line-height: 1.25;
	}
	.fl small {
		color: var(--text-2);
		font-size: 12px;
	}
	.store {
		font-size: 12px;
		color: var(--text-2);
	}
	.gpu {
		display: flex;
		align-items: center;
		gap: 6px;
		font-size: 11.5px;
		color: var(--text-3);
	}
	.confirm {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 8px;
		padding: 8px 10px;
		font-size: 13px;
	}

	.mobile {
		grid-template-columns: auto 1fr;
		height: 56px;
		gap: 8px;
		padding: 0 6px 0 14px;
	}
	.mobile .wordmark {
		font-size: 18px;
	}
	.mobile .right {
		gap: 2px;
	}
	.mobile .right :global(.lang) {
		height: 34px;
		padding: 0 10px;
	}
	.mobile .right :global(.badge) {
		width: 34px;
		height: 34px;
		padding: 0;
		justify-content: center;
		gap: 0;
	}
	.mobile .right :global(.badge svg) {
		display: none;
	}
	.floating {
		position: absolute;
		left: 10px;
		right: 10px;
		top: 62px;
		z-index: 6;
		background: var(--surface);
		box-shadow:
			inset 0 0 0 1.5px var(--primary),
			var(--shadow);
	}
</style>
