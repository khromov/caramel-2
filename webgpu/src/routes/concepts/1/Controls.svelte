<!--
  Speak / Stop, New take, and the seed ("No. 48213", lock, editable). Used under the quote and,
  on phones, in the sticky action bar.
-->
<script lang="ts">
	import { tick } from 'svelte';
	import { useDesk } from './desk.svelte';
	import Icon from './Icon.svelte';
	import { ALT, MOD } from './util';

	let { bar = false }: { bar?: boolean } = $props();
	const desk = useDesk();
	const studio = desk.studio;

	let editing = $state(false);
	let draft = $state('');
	let input: HTMLInputElement | undefined = $state();

	const speakLabel = $derived.by(() => {
		if (!studio.hasWebGPU) return 'Speak (needs WebGPU)';
		if (studio.ready) return 'Speak';
		if (studio.status === 'loading') return desk.loadKind === 'cache' ? 'Speak (after loading)' : 'Speak (after download)';
		if (studio.status === 'error') return 'Speak (reload the model)';
		return 'Speak (after download)';
	});

	async function edit() {
		draft = String(studio.seed);
		editing = true;
		await tick();
		input?.select();
	}
	function commit() {
		const n = Number(draft.replace(/\D/g, ''));
		if (draft.trim() && Number.isFinite(n)) {
			studio.lockSeed(Math.min(999_999, Math.floor(n)));
			desk.say(`Seed ${studio.seed} locked.`);
		}
		editing = false;
	}
</script>

<div class="ctl" class:bar>
	<button
		class="speak"
		class:stop={studio.busy}
		disabled={!studio.busy && !studio.ready}
		onclick={() => desk.speakLine()}
		aria-keyshortcuts={studio.busy ? 'Escape' : 'Meta+Enter Control+Enter'}
	>
		{#if studio.busy}
			Stop <Icon name="stop" size={12} />
		{:else}
			{speakLabel}
			{#if studio.ready && !bar}<kbd class="kbd">{MOD}↵</kbd>{/if}
		{/if}
	</button>

	<button
		class="newtake"
		class:icon-only={bar}
		disabled={!studio.ready || studio.busy}
		onclick={() => desk.newTake()}
		aria-label={bar ? 'New take: a new seed, spoken now' : undefined}
		title="A new seed, spoken right away ({ALT}↵)"
		aria-keyshortcuts="Alt+Enter"
	>
		{#if !bar}<span class="tl-text">New take</span>{/if}
		<Icon name="retake" />
	</button>

	<div class="seed">
		{#if editing}
			<label class="sr-only" for="seed-input-{bar ? 'bar' : 'line'}">Seed number (0 to 999999); typing one locks it</label>
			<span class="mono no">No.</span>
			<input
				bind:this={input}
				id="seed-input-{bar ? 'bar' : 'line'}"
				class="mono seed-input"
				inputmode="numeric"
				maxlength="6"
				bind:value={draft}
				onkeydown={(e) => {
					if (e.key === 'Enter') {
						e.preventDefault();
						commit();
					} else if (e.key === 'Escape') {
						e.preventDefault();
						e.stopPropagation();
						editing = false;
					}
				}}
				onblur={commit}
			/>
		{:else}
			<button
				class="mono no num"
				onclick={edit}
				aria-label="Seed {studio.seed}{studio.seedLocked ? ', locked' : ''}. Edit the seed number"
				title="Type a seed; typing one locks it">No.&nbsp;{studio.seed}</button
			>
		{/if}
		<button
			class="lock"
			class:on={studio.seedLocked}
			aria-pressed={studio.seedLocked}
			aria-label={studio.seedLocked ? 'Seed locked. Unlock it' : 'Seed unlocked. Lock it'}
			aria-keyshortcuts="Meta+L Control+L L"
			title={studio.seedLocked ? `Locked: every Speak reuses No. ${studio.seed} (${MOD}L)` : `Unlocked: every Speak draws a new seed (${MOD}L)`}
			onclick={() => desk.toggleLock()}
		>
			<Icon name={studio.seedLocked ? 'lock' : 'unlock'} />
			{#if !bar}<span class="sc word">{studio.seedLocked ? 'locked' : 'unlocked'}</span>{/if}
		</button>
		{#if studio.seedLocked && !bar}
			<button class="icon-btn roll" aria-label="Draw a new locked seed" title="Draw a new locked seed" onclick={() => studio.newSeed()}>
				<Icon name="dice" />
			</button>
		{/if}
	</div>
</div>

<style>
	.ctl {
		display: flex;
		align-items: center;
		gap: 24px;
		flex-wrap: wrap;
	}
	.speak {
		display: inline-flex;
		align-items: center;
		gap: 12px;
		height: 48px;
		padding: 0 26px;
		border-radius: 999px;
		background: var(--ink);
		color: var(--paper);
		border: 1.5px solid var(--ink);
		font: 500 18px/1 var(--text);
		white-space: nowrap;
		transition: background-color 120ms ease, color 120ms ease, transform 80ms ease;
	}
	.speak:hover:not(:disabled) {
		background: color-mix(in srgb, var(--ink) 86%, var(--accent));
	}
	.speak:active:not(:disabled) {
		transform: translateY(1px);
	}
	.speak:disabled {
		background: transparent;
		color: var(--ink-2);
		border-color: var(--hair);
	}
	.speak.stop {
		background: transparent;
		color: var(--ink);
		border-color: var(--ink);
	}
	.speak.stop:hover {
		background: color-mix(in srgb, var(--ink) 7%, transparent);
	}
	.kbd {
		font: 400 13px/1 var(--mono);
		opacity: 0.7;
	}
	.newtake {
		display: inline-flex;
		align-items: center;
		gap: 8px;
		font-size: 18px;
		min-height: 36px;
	}
	.newtake:hover:not(:disabled) .tl-text {
		text-decoration: underline 1px var(--accent);
		text-underline-offset: 0.22em;
	}
	.newtake:disabled {
		color: var(--ink-2);
		opacity: 0.55;
	}
	.seed {
		display: inline-flex;
		align-items: center;
		gap: 10px;
	}
	.no {
		font-size: 15px;
		color: var(--ink);
	}
	.num {
		min-height: 32px;
		border-bottom: 1px dotted var(--ink-2);
		line-height: 1.2;
		padding-top: 2px;
	}
	.num:hover {
		border-bottom-color: var(--accent);
	}
	.seed-input {
		width: 8ch;
		font-size: 15px;
		background: transparent;
		border: 0;
		border-bottom: 1px solid var(--accent);
		padding: 2px 0;
		margin-left: -6px;
	}
	.seed-input:focus {
		outline: none;
	}
	.lock {
		display: inline-flex;
		align-items: center;
		gap: 6px;
		min-height: 32px;
		color: var(--ink-2);
		font-size: 17px;
	}
	.lock.on {
		color: var(--accent);
	}
	.lock:hover .word {
		text-decoration: underline 1px var(--accent);
		text-underline-offset: 0.22em;
	}
	.roll {
		width: 28px;
		height: 28px;
		color: var(--ink-2);
	}

	/* The phone's sticky bar: pill, new take, seed. */
	.bar {
		flex-wrap: nowrap;
		gap: 14px;
	}
	.bar .speak {
		flex: 1;
		justify-content: center;
		height: 44px;
		padding: 0 16px;
		font-size: 17px;
		min-width: 0;
	}
	.bar .newtake {
		width: 40px;
		height: 40px;
		justify-content: center;
		border: 1px solid var(--hair);
	}
	.bar .seed {
		gap: 4px;
	}
	.bar .no {
		font-size: 14px;
	}
	.bar .lock {
		width: 36px;
		height: 40px;
		justify-content: center;
	}
</style>
