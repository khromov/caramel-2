<!-- Re-tone a line: the tray as a popover (presets, recent custom tones, a custom field). -->
<script lang="ts">
	import { CUSTOM_TONE_IDEAS, TONES, type Tone } from '../app/tones';
	import ToneGlyph from './ToneGlyph.svelte';
	import { sameTone, toneDescription } from './util';

	let { value, recent, onpick, note }: { value: Tone; recent: string[]; onpick: (t: Tone) => void; note?: string } = $props();
	let text = $state('');
	$effect.pre(() => {
		text = value.id === 'custom' ? value.text : '';
	});
	const submit = () => text.trim() && onpick({ id: 'custom', text: text.trim() });
</script>

<div class="picker" role="menu" aria-label="Change tone">
	<div class="grid">
		{#each TONES as t (t.id)}
			<button role="menuitemradio" aria-checked={sameTone(value, { id: t.id })} style="--tc: var(--t-{t.id})" onclick={() => onpick({ id: t.id })}>
				<span class="g"><ToneGlyph id={t.id} /></span>
				<span class="l">{t.label}</span>
				<span class="d">{toneDescription(t.id)}</span>
			</button>
		{/each}
	</div>
	<div class="custom" style="--tc: var(--t-custom)">
		<div class="head">
			<ToneGlyph id="custom" /> <span>Custom</span>
			<span class="exp" title="Custom tones are experimental: the model reads the tone as a text description.">Experimental</span>
		</div>
		<form
			onsubmit={(e) => {
				e.preventDefault();
				submit();
			}}
		>
			<input bind:value={text} placeholder="whispering, sleepy and slow" aria-label="Custom tone description" maxlength="80" />
			<button type="submit" disabled={!text.trim()}>Use</button>
		</form>
		<div class="ideas">
			{#each [...recent, ...CUSTOM_TONE_IDEAS.filter((i) => !recent.includes(i))].slice(0, 6) as idea (idea)}
				<button role="menuitem" class="idea" onclick={() => onpick({ id: 'custom', text: idea })}>{idea}</button>
			{/each}
		</div>
	</div>
	{#if note}<p class="note">{note}</p>{/if}
</div>

<style>
	.picker {
		width: min(340px, calc(100vw - 16px));
		padding: 8px;
		background: var(--surface);
		border: 1px solid var(--line);
		border-radius: 16px;
		box-shadow: var(--shadow-2);
		color: var(--text);
	}
	.grid {
		display: grid;
		grid-template-columns: 1fr 1fr;
		gap: 4px;
	}
	.grid button {
		display: grid;
		grid-template-columns: auto 1fr;
		grid-template-rows: auto auto;
		column-gap: 8px;
		align-items: center;
		align-content: start;
		padding: 8px 10px;
		border: 1px solid transparent;
		border-radius: 12px;
		background: none;
		color: inherit;
		font: inherit;
		text-align: left;
		cursor: pointer;
	}
	.grid button:hover {
		background: var(--hover);
	}
	.grid button[aria-checked='true'] {
		background: color-mix(in srgb, var(--tc) 16%, var(--surface));
		border: 1.5px solid var(--tc);
	}
	.g {
		color: var(--tc);
	}
	.l {
		font-weight: 600;
		font-size: 13px;
	}
	.d {
		grid-column: 1 / -1;
		margin-top: 2px;
		font-size: 11.5px;
		line-height: 1.35;
		color: var(--text-2);
	}
	.custom {
		margin-top: 6px;
		padding: 10px;
		border-radius: 12px;
		background: color-mix(in srgb, var(--tc) 7%, var(--surface));
	}
	.head {
		display: flex;
		align-items: center;
		gap: 6px;
		font-size: 13px;
		font-weight: 600;
		color: var(--tc);
	}
	.head span:first-of-type {
		color: var(--text);
	}
	.exp {
		margin-left: auto;
		padding: 2px 7px;
		border-radius: 999px;
		background: color-mix(in srgb, var(--t-custom) 14%, transparent);
		color: var(--teal-ink);
		font-size: 11px;
	}
	form {
		display: flex;
		gap: 6px;
		margin-top: 8px;
	}
	input {
		flex: 1;
		min-width: 0;
		height: 34px;
		padding: 0 12px;
		border: 1px solid var(--line);
		border-radius: 999px;
		background: var(--surface);
		color: var(--text);
		font: inherit;
		font-size: 13px;
	}
	form button {
		height: 34px;
		padding: 0 14px;
		border: 0;
		border-radius: 999px;
		background: var(--primary);
		color: var(--on-primary);
		font-family: inherit;
		font-size: 13px;
		font-weight: 600;
		cursor: pointer;
	}
	form button:disabled {
		opacity: 0.4;
	}
	.ideas {
		display: flex;
		flex-wrap: wrap;
		gap: 4px;
		margin-top: 8px;
	}
	.idea {
		padding: 4px 9px;
		border: 1px dashed color-mix(in srgb, var(--tc) 45%, var(--line));
		border-radius: 999px;
		background: var(--surface);
		color: var(--text);
		font-family: inherit;
		font-size: 11.5px;
		cursor: pointer;
	}
	.idea:hover {
		border-style: solid;
	}
	.note {
		margin: 8px 4px 2px;
		font-size: 12px;
		color: var(--text-2);
	}
</style>
