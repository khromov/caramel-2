<!-- Conversations: the library as episode covers, and yours (edited, rendered or created). -->
<script lang="ts">
	import { CONVERSATIONS, language } from '../../../lib/app/library';
	import { getCrate } from './crate.svelte';
	import ConvoCover from './ConvoCover.svelte';
	import Icon from './Icon.svelte';

	const crate = getCrate();
	const scope = $derived(crate.view.name === 'conversations' ? crate.view.scope : 'library');
	const list = $derived(CONVERSATIONS.filter((c) => crate.lang === 'all' || c.lang === crate.lang));
	const lang = $derived(language(crate.lang));
	const yours = $derived(crate.yours);
	const set = (s: 'library' | 'yours') => (crate.view = { name: 'conversations', scope: s });
</script>

<div class="cl">
	<header class="head">
		<div>
			<p class="eyebrow">Conversations</p>
			<h2>Two voices, one scene</h2>
			<p class="sub">{CONVERSATIONS.length} ready-made dialogues to play, open and rework, or paste your own script.</p>
		</div>
		<button class="btn btn-primary" onclick={() => crate.openSheet('paste')}><Icon name="plus" size={18} /> New conversation</button>
	</header>

	<div class="seg" role="radiogroup" aria-label="Show">
		<button role="radio" aria-checked={scope === 'library'} onclick={() => set('library')}>Library <span class="n mono">{list.length}</span></button>
		<button role="radio" aria-checked={scope === 'yours'} onclick={() => set('yours')}>Yours <span class="n mono">{yours.length}</span></button>
	</div>

	{#if scope === 'library'}
		{#if lang.experimental}
			<p class="note"><span class="exp">Experimental</span> Caramel-2 is trained on English only; {lang.name} dialogue may sound wrong.</p>
		{/if}
		{#if list.length}
			<div class="covers">
				{#each list as c (c.id)}<ConvoCover convo={c} />{/each}
			</div>
		{:else}
			<p class="empty">No conversations in {lang.name} yet. <button class="link" onclick={() => (crate.lang = 'all')}>Show all languages</button></p>
		{/if}
	{:else if yours.length}
		<div class="covers">
			<button class="new" onclick={() => crate.openSheet('paste')}>
				<Icon name="plus" size={28} />
				<span>New conversation</span>
				<small>Paste a script, start blank or copy one</small>
			</button>
			{#each yours as d (d.id)}<ConvoCover draft={d} />{/each}
		</div>
	{:else}
		<div class="start">
			<h3>Nothing of yours yet</h3>
			<p>Open any library conversation and change a line, or start one here.</p>
			<div class="opts">
				<button class="btn btn-primary" onclick={() => crate.openSheet('paste')}><Icon name="text" size={18} /> Paste a script</button>
				<button class="btn btn-ghost" onclick={() => crate.createBlank()}><Icon name="rows" size={18} /> Start blank</button>
				<button class="btn btn-ghost" onclick={() => crate.openSheet('library')}><Icon name="copy" size={18} /> Copy from library</button>
			</div>
		</div>
	{/if}
</div>

<style>
	.cl {
		display: grid;
		gap: 22px;
	}
	.head {
		display: flex;
		align-items: flex-end;
		justify-content: space-between;
		gap: 16px;
		flex-wrap: wrap;
	}
	h2 {
		font: 700 28px/32px var(--font-display);
		letter-spacing: -0.02em;
		margin-top: 4px;
	}
	.sub {
		margin-top: 4px;
		color: var(--text-2);
	}
	.seg {
		justify-self: start;
	}
	.n {
		font-size: 11.5px;
		opacity: 0.75;
	}
	.covers {
		display: grid;
		grid-template-columns: repeat(auto-fill, minmax(176px, 1fr));
		gap: 22px 18px;
	}
	.note {
		display: flex;
		gap: 10px;
		align-items: center;
		padding: 12px 14px;
		border-radius: 12px;
		background: var(--exp-bg);
		color: var(--exp-text);
		font-size: 13.5px;
	}
	.note .exp {
		background: var(--exp-text);
		color: var(--exp-bg);
	}
	.new {
		display: grid;
		place-content: center;
		justify-items: center;
		gap: 6px;
		aspect-ratio: 1;
		border-radius: 14px;
		border: 1.5px dashed var(--line);
		color: var(--text-2);
		text-align: center;
		padding: 12px;
	}
	.new:hover {
		border-color: var(--primary);
		color: var(--text);
	}
	.new span {
		font-weight: 600;
		color: var(--text);
	}
	.new small {
		font-size: 12px;
	}
	.start {
		display: grid;
		gap: 10px;
		padding: 32px;
		border-radius: 18px;
		background: var(--surface);
		box-shadow: inset 0 0 0 1px var(--line);
	}
	.start h3 {
		font: 700 22px/26px var(--font-display);
	}
	.start p {
		color: var(--text-2);
	}
	.opts {
		display: flex;
		flex-wrap: wrap;
		gap: 10px;
		margin-top: 8px;
	}
	.empty {
		color: var(--text-2);
	}
	.link {
		color: var(--primary-text);
		text-decoration: underline;
	}
	@media (max-width: 720px) {
		h2 {
			font-size: 24px;
			line-height: 28px;
		}
		.covers {
			grid-template-columns: repeat(2, minmax(0, 1fr));
			gap: 18px 14px;
		}
		.head .btn {
			width: 100%;
		}
		.start {
			padding: 20px;
		}
	}
</style>
