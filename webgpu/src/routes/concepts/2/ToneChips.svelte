<!-- Seven toggle chips: the six presets plus a custom (experimental) tone that opens inline. -->
<script lang="ts">
	import { tick } from 'svelte';
	import { CUSTOM_TONE_IDEAS, TONES, type Tone } from '../../../lib/app/tones';
	import Icon from './Icon.svelte';
	import Menu from './Menu.svelte';
	import { TONE_COLOR, toneDescription } from './ui';

	let {
		tone,
		customText = '',
		onchange,
		compact = false
	}: { tone: Tone; customText?: string; onchange: (t: Tone) => void; compact?: boolean } = $props();

	const uid = $props.id();
	let input: HTMLInputElement | undefined = $state();
	const desc = $derived(
		tone.id === 'custom'
			? 'Experimental: any description can be a tone. Results vary, so try a few seeds.'
			: toneDescription(tone.id)
	);

	async function pickCustom() {
		onchange({ id: 'custom', text: customText });
		await tick();
		input?.focus();
	}
</script>

<div class="tones" class:compact role="group" aria-label="Tone" aria-describedby="{uid}-desc">
	{#each TONES as t (t.id)}
		<button
			type="button"
			class="chip"
			aria-pressed={tone.id === t.id}
			style:--c={TONE_COLOR[t.id]}
			data-tip="{t.label}: {toneDescription(t.id)}"
			onclick={() => onchange({ id: t.id })}
		>
			<i class="dot"></i>{t.id}
		</button>
	{/each}
	{#if tone.id === 'custom'}
		<span class="custom" style:--c={TONE_COLOR.custom}>
			<i class="dot"></i>
			<input
				bind:this={input}
				type="text"
				aria-label="Custom tone description (experimental)"
				placeholder="whispering, sleepy and slow"
				value={tone.text}
				oninput={(e) => onchange({ id: 'custom', text: e.currentTarget.value })}
			/>
			<span class="exp" data-tip="Experimental: custom tones are free text the model was not trained on">EXP</span>
			<Menu label="Custom tone ideas" triggerClass="idea" triggerLabel="Custom tone ideas" triggerTip="Ideas" align="end">
				{#snippet trigger()}<Icon name="chevron" size={14} />{/snippet}
				{#each CUSTOM_TONE_IDEAS as idea (idea)}
					<button type="button" class="mi" role="menuitem" onclick={() => onchange({ id: 'custom', text: idea })}>{idea}</button>
				{/each}
			</Menu>
		</span>
	{:else}
		<button type="button" class="chip" aria-pressed="false" style:--c={TONE_COLOR.custom} data-tip="Describe any tone in your own words (experimental)" onclick={pickCustom}>
			<Icon name="edit" size={12} />custom
		</button>
	{/if}
</div>
<p class="desc" id="{uid}-desc"><span class="tn" style:color={TONE_COLOR[tone.id]}>{tone.id === 'custom' ? 'custom' : tone.id}</span> {desc}</p>

<style>
	.tones {
		display: flex;
		flex-wrap: wrap;
		gap: 4px;
		align-items: center;
	}
	.chip {
		display: inline-flex;
		align-items: center;
		gap: 6px;
		height: 26px;
		padding: 0 9px 0 8px;
		border-radius: 4px;
		border: 1px solid var(--line);
		background: var(--panel-2);
		color: var(--text-2);
		font: 500 12px/1 var(--sans);
		cursor: pointer;
		white-space: nowrap;
	}
	.chip:hover {
		color: var(--text);
		border-color: var(--line-2);
	}
	.chip[aria-pressed='true'] {
		color: var(--text);
		background: color-mix(in srgb, var(--c) 20%, transparent);
		border-color: var(--c);
	}
	.dot {
		width: 6px;
		height: 6px;
		border-radius: 50%;
		background: var(--c);
		flex: none;
	}
	.custom {
		display: inline-flex;
		align-items: center;
		gap: 6px;
		height: 26px;
		width: 250px;
		max-width: 100%;
		padding: 0 2px 0 8px;
		border-radius: 4px;
		border: 1px solid var(--c);
		background: color-mix(in srgb, var(--c) 14%, transparent);
	}
	.custom input {
		flex: 1;
		min-width: 0;
		height: 22px;
		border: 0;
		background: transparent;
		color: var(--text);
		font: 500 12px/1 var(--sans);
		outline: none;
	}
	.custom input::placeholder {
		color: var(--text-3);
	}
	.exp {
		font: 700 9px/1 var(--mono);
		letter-spacing: 0.06em;
		color: var(--bg);
		background: var(--c);
		padding: 3px 4px;
		border-radius: 2px;
	}
	.custom :global(.idea) {
		display: grid;
		place-items: center;
		width: 22px;
		height: 22px;
		border: 0;
		border-radius: 3px;
		background: none;
		color: var(--text-2);
		cursor: pointer;
	}
	.custom :global(.idea:hover) {
		background: rgb(255 255 255 / 0.08);
		color: var(--text);
	}
	.desc {
		margin: 6px 0 0;
		font-size: 12px;
		color: var(--text-2);
		min-height: 16px;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.tn {
		font: 600 10px/1 var(--mono);
		text-transform: uppercase;
		letter-spacing: 0.08em;
		margin-right: 4px;
	}
	.compact .chip {
		height: 30px;
	}
	.compact .custom {
		width: 100%;
		height: 30px;
	}
</style>
