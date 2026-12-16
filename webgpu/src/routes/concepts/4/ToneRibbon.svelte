<!--
  Mood ribbon: six colour tiles plus a "+" custom tile that flips (rotateY) and opens a text field.
  The selected tile gets a 2 px ring; its name and description sit beneath (hover previews others).
  `grid` lays the tiles out as a labelled 3×2 grid with a full-width custom tile (mobile).
-->
<script lang="ts">
	import { tick } from 'svelte';
	import { CUSTOM_TONE_IDEAS, TONES, type Tone } from '../../../lib/app/tones';
	import { DARK_TONES, TONE_COLORS, toneDescription } from './util';
	import ToneGlyph from './ToneGlyph.svelte';
	import Icon from './Icon.svelte';

	let {
		tone = $bindable(),
		label = 'Tone',
		grid = false,
		onchange
	}: { tone: Tone; label?: string; grid?: boolean; onchange?: (t: Tone) => void } = $props();

	const uid = `tr-${Math.random().toString(36).slice(2, 8)}`;
	let hover = $state<string | null>(null);
	let customText = $state('');
	let input: HTMLInputElement | undefined = $state();
	let group: HTMLDivElement | undefined = $state();

	$effect(() => {
		if (tone.id === 'custom') customText = tone.text;
	});

	const ids = [...TONES.map((t) => t.id as string), 'custom'];
	const shown = $derived(hover ?? tone.id);
	const shownPreset = $derived(TONES.find((t) => t.id === shown));

	function set(t: Tone) {
		tone = t;
		onchange?.(t);
	}

	async function openCustom() {
		const text = customText.trim() || CUSTOM_TONE_IDEAS[0];
		customText = text;
		set({ id: 'custom', text });
		await tick();
		input?.focus();
		input?.select();
	}

	function keydown(e: KeyboardEvent) {
		const k = e.key;
		if (!['ArrowRight', 'ArrowLeft', 'ArrowDown', 'ArrowUp', 'Home', 'End'].includes(k)) return;
		e.preventDefault();
		const i = ids.indexOf(tone.id);
		const n =
			k === 'Home' ? 0 : k === 'End' ? ids.length - 1 : (i + (k === 'ArrowRight' || k === 'ArrowDown' ? 1 : ids.length - 1)) % ids.length;
		const id = ids[n];
		if (id === 'custom') {
			customText = customText.trim() || CUSTOM_TONE_IDEAS[0];
			set({ id: 'custom', text: customText });
		} else set({ id } as Tone);
		tick().then(() => group?.querySelector<HTMLButtonElement>(`[data-id="${id}"]`)?.focus());
	}
</script>

<div class="tr" class:grid>
	<div class="tiles" role="radiogroup" aria-label={label} tabindex="-1" bind:this={group} onkeydown={keydown}>
		{#each TONES as t (t.id)}
			<button
				type="button"
				role="radio"
				data-id={t.id}
				aria-checked={tone.id === t.id}
				aria-label="{t.label}: {toneDescription(t.id)}"
				tabindex={tone.id === t.id ? 0 : -1}
				class="tile"
				class:dark={DARK_TONES.has(t.id)}
				style="--c:{TONE_COLORS[t.id]}"
				onclick={() => set({ id: t.id })}
				onpointerenter={(e) => e.pointerType === 'mouse' && (hover = t.id)}
				onpointerleave={() => (hover = null)}
				onfocus={(e) => e.currentTarget.matches(':focus-visible') && (hover = t.id)}
				onblur={() => (hover = null)}
			>
				<span class="face"><ToneGlyph id={t.id} size={grid ? 20 : 18} /></span>
				{#if grid}<span class="name">{t.label}</span>{/if}
			</button>
		{/each}
		<button
			type="button"
			role="radio"
			data-id="custom"
			aria-checked={tone.id === 'custom'}
			aria-label="Custom tone, experimental: describe it in your own words"
			tabindex={tone.id === 'custom' ? 0 : -1}
			class="tile custom"
			class:flipped={tone.id === 'custom'}
			onclick={openCustom}
			onpointerenter={(e) => e.pointerType === 'mouse' && (hover = 'custom')}
			onpointerleave={() => (hover = null)}
			onfocus={(e) => e.currentTarget.matches(':focus-visible') && (hover = 'custom')}
			onblur={() => (hover = null)}
		>
			<span class="card">
				<span class="side front"><Icon name="plus" size={20} /></span>
				<span class="side back"><ToneGlyph id="custom" size={18} /></span>
			</span>
			{#if grid}<span class="name">Custom <span class="exp mini">Exp</span></span>{/if}
		</button>
	</div>

	<p class="desc" id="{uid}-desc">
		{#if shown === 'custom'}
			<strong>Custom</strong>
			<span class="exp" title="Custom tones are experimental: the model reads the tone as a free description, so results vary.">Experimental</span>
			<span class="txt">your words are sent as the tone description</span>
		{:else if shownPreset}
			<strong>{shownPreset.label}</strong>
			<span class="txt">{toneDescription(shownPreset.id)}</span>
		{/if}
	</p>

	{#if tone.id === 'custom'}
		<div class="custom-box">
			<label class="eyebrow" for="{uid}-in">Describe the tone</label>
			<input
				id="{uid}-in"
				class="field"
				bind:this={input}
				bind:value={customText}
				oninput={() => set({ id: 'custom', text: customText })}
				placeholder="whispering, sleepy and slow"
				maxlength="120"
				autocomplete="off"
			/>
			<div class="ideas" role="group" aria-label="Ideas">
				{#each CUSTOM_TONE_IDEAS as idea (idea)}
					<button
						type="button"
						class="idea"
						aria-pressed={customText.trim() === idea}
						onclick={() => {
							customText = idea;
							set({ id: 'custom', text: idea });
						}}>{idea}</button
					>
				{/each}
			</div>
		</div>
	{/if}
</div>

<style>
	.tr {
		display: grid;
		gap: 10px;
	}
	.tiles {
		display: grid;
		grid-template-columns: repeat(7, minmax(0, 48px));
		gap: 7px;
		outline: none;
	}
	.tile {
		position: relative;
		display: grid;
		place-items: center;
		aspect-ratio: 1;
		border-radius: 14px;
		background: var(--c);
		color: #15161a;
		transition:
			transform 160ms var(--ease),
			box-shadow 160ms;
	}
	.tile.dark {
		color: #f4f5f7;
	}
	.tile:hover {
		transform: translateY(-2px);
	}
	.tile[aria-checked='true'] {
		box-shadow:
			0 0 0 2px var(--bg),
			0 0 0 4px var(--text);
	}
	.tile:focus-visible {
		outline: 2px solid var(--primary);
		outline-offset: 5px;
	}
	.custom {
		background: none;
		perspective: 240px;
		color: var(--text);
	}
	.card {
		position: absolute;
		inset: 0;
		transform-style: preserve-3d;
		transition: transform 200ms var(--ease);
	}
	.flipped .card {
		transform: rotateY(180deg);
	}
	.side {
		position: absolute;
		inset: 0;
		display: grid;
		place-items: center;
		border-radius: 14px;
		backface-visibility: hidden;
	}
	.front {
		background: var(--surface-2);
		box-shadow: inset 0 0 0 1.5px var(--line);
		color: var(--text-2);
	}
	.back {
		transform: rotateY(180deg);
		background: repeating-linear-gradient(45deg, #f4b860 0 7px, #191b20 7px 14px);
		color: #15161a;
	}
	.back :global(svg) {
		background: #f4b860;
		border-radius: 6px;
		padding: 2px;
		box-sizing: content-box;
	}
	.desc {
		display: flex;
		align-items: baseline;
		flex-wrap: wrap;
		gap: 4px 8px;
		min-height: 38px;
		color: var(--text-2);
		font-size: 13.5px;
		line-height: 1.45;
	}
	.desc strong {
		color: var(--text);
		font-weight: 600;
	}
	.desc .exp {
		align-self: center;
	}
	.custom-box {
		display: grid;
		gap: 8px;
		padding: 12px;
		border-radius: 14px;
		background: var(--surface-2);
		box-shadow: inset 0 0 0 1px var(--line);
		animation: open 200ms var(--ease);
	}
	.custom-box .field {
		width: 100%;
		background: var(--surface);
	}
	.custom-box .field:focus-visible {
		outline: none;
	}
	.ideas {
		display: flex;
		flex-wrap: wrap;
		gap: 6px;
	}
	.idea {
		padding: 4px 10px;
		border-radius: 999px;
		font-size: 12px;
		color: var(--text-2);
		box-shadow: inset 0 0 0 1px var(--line);
		background: var(--surface);
	}
	.idea:hover,
	.idea[aria-pressed='true'] {
		color: var(--text);
		box-shadow: inset 0 0 0 1px var(--primary);
	}
	@keyframes open {
		from {
			opacity: 0;
			transform: translateY(-4px);
		}
	}

	/* labelled 3×2 grid + full-width custom tile */
	.grid .tiles {
		grid-template-columns: repeat(3, 1fr);
		gap: 8px;
	}
	.grid .tile {
		aspect-ratio: auto;
		height: 72px;
		grid-template-rows: 1fr auto;
		padding: 12px 8px 10px;
		gap: 4px;
	}
	.grid .name {
		font-weight: 600;
		font-size: 13px;
		display: inline-flex;
		align-items: center;
		gap: 6px;
	}
	.grid .custom {
		grid-column: 1 / -1;
		height: 56px;
		grid-template-rows: none;
		grid-template-columns: 40px auto;
		justify-content: start;
		padding: 8px;
		gap: 12px;
	}
	.grid .custom .card {
		position: relative;
		inset: auto;
		width: 40px;
		height: 40px;
	}
	.grid .custom .side {
		border-radius: 10px;
	}
	.grid .custom::before {
		content: '';
		position: absolute;
		inset: 0;
		border-radius: 14px;
		box-shadow: inset 0 0 0 1px var(--line);
		background: var(--surface-2);
		z-index: -1;
	}
	.grid .custom {
		isolation: isolate;
	}
	.mini {
		height: 18px;
		font-size: 9.5px;
	}
</style>
