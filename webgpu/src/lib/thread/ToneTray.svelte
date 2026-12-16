<!--
  The tone tray above the composer: six presets plus ✎ custom as pill chips. Custom expands the
  tray into a single input (experimental), with recent custom tones and ideas as chips.
-->
<script lang="ts">
	import { CUSTOM_TONE_IDEAS, TONES, type Tone } from '../app/tones';
	import type { ThreadApp } from './thread.svelte';
	import ToneGlyph from './ToneGlyph.svelte';
	import Icon from './Icon.svelte';
	import { sameTone, toneDescription, toneName, type ToneKey } from './util';

	let { app }: { app: ThreadApp } = $props();
	const s = $derived(app.s);

	let custom = $state(false);
	let draft = $state('');
	let hover = $state<Tone | null>(null);
	let input: HTMLInputElement | undefined = $state();

	const shown = $derived(hover ?? s.tone);

	function set(t: Tone) {
		s.tone = t;
		app.say(`Tone: ${toneName(t)}.`);
	}
	function openCustom() {
		custom = true;
		draft = s.tone.id === 'custom' ? s.tone.text : '';
		requestAnimationFrame(() => input?.focus());
	}
	function applyCustom(text = draft) {
		const t = text.trim();
		if (!t) return;
		app.rememberCustom(t);
		set({ id: 'custom', text: t });
		custom = false;
	}
	const isOn = (t: Tone) => sameTone(t, s.tone);
	const style = (k: ToneKey) => `--tc: var(--t-${k})`;
</script>

<div class="tray-wrap">
	{#if !custom}
		<div class="tray" role="radiogroup" aria-label="Tone for the next line" aria-describedby="tone-desc">
			{#each TONES as t (t.id)}
				<button
					class="chip"
					role="radio"
					aria-checked={isOn({ id: t.id })}
					style={style(t.id)}
					title={toneDescription(t.id)}
					onclick={() => set({ id: t.id })}
					onmouseenter={() => (hover = { id: t.id })}
					onmouseleave={() => (hover = null)}
					onfocus={() => (hover = { id: t.id })}
					onblur={() => (hover = null)}
				>
					<ToneGlyph id={t.id} />{t.label}
				</button>
			{/each}
			{#each app.customTones as c (c)}
				<button
					class="chip recent"
					role="radio"
					aria-checked={isOn({ id: 'custom', text: c })}
					style={style('custom')}
					title="Custom tone (experimental): {c}"
					onclick={() => set({ id: 'custom', text: c })}
					onmouseenter={() => (hover = { id: 'custom', text: c })}
					onmouseleave={() => (hover = null)}
				>
					<ToneGlyph id="custom" /><span class="clip">{c}</span>
				</button>
			{/each}
			<button
				class="chip"
				role="radio"
				aria-checked={s.tone.id === 'custom' && !app.customTones.includes(s.tone.text)}
				style={style('custom')}
				title="Describe any tone (experimental)"
				onclick={openCustom}
			>
				<ToneGlyph id="custom" />Custom
			</button>
		</div>
		<p class="desc" id="tone-desc">
			<span class="dot" style={style(shown.id)}></span>
			<strong>{toneName(shown)}</strong>
			{#if shown.id === 'custom'}<span class="exp" title="Custom tones are experimental: the model reads the tone as a text description.">Experimental</span>{/if}
			<span class="txt">{shown.id === 'custom' ? 'your own description' : toneDescription(shown)}</span>
		</p>
	{:else}
		<div class="custom" style={style('custom')}>
			<label class="field">
				<ToneGlyph id="custom" />
				<span class="sr">Custom tone</span>
				<input
					bind:this={input}
					bind:value={draft}
					placeholder="Describe a tone… e.g. whispering, sleepy and slow"
					maxlength="80"
					onkeydown={(e) => {
						if (e.key === 'Enter') {
							e.preventDefault();
							applyCustom();
						} else if (e.key === 'Escape') {
							e.preventDefault();
							e.stopPropagation();
							custom = false;
						}
					}}
				/>
				<span class="exp" title="Custom tones are experimental: the model reads the tone as a text description, so anything can be tried.">Experimental</span>
			</label>
			<button class="use" onclick={() => applyCustom()} disabled={!draft.trim()}>Use tone</button>
			<button class="x" aria-label="Back to preset tones" onclick={() => (custom = false)}><Icon name="close" size={18} /></button>
		</div>
		<div class="ideas" aria-label="Ideas">
			<span class="lbl">Try</span>
			{#each [...app.customTones, ...CUSTOM_TONE_IDEAS.filter((i) => !app.customTones.includes(i))] as idea (idea)}
				<button class="idea" class:recent={app.customTones.includes(idea)} onclick={() => applyCustom(idea)}>{idea}</button>
			{/each}
		</div>
	{/if}
</div>

<style>
	.tray-wrap {
		min-width: 0;
	}
	.tray,
	.ideas {
		display: flex;
		gap: 5px;
		overflow-x: auto;
		scrollbar-width: none;
		padding: 2px 2px 4px;
		scroll-padding: 0 16px;
	}
	.tray::-webkit-scrollbar,
	.ideas::-webkit-scrollbar {
		display: none;
	}
	.chip {
		flex: none;
		display: inline-flex;
		align-items: center;
		gap: 6px;
		height: 32px;
		padding: 0 11px 0 9px;
		border-radius: 999px;
		border: 1px solid var(--line);
		background: var(--surface);
		color: var(--text);
		font-family: inherit;
		font-size: 13px;
		font-weight: 500;
		line-height: 1;
		cursor: pointer;
		transition: transform 0.12s, background 0.15s, border-color 0.15s;
	}
	.chip :global(.tg) {
		color: var(--tc);
	}
	.chip:hover {
		border-color: color-mix(in srgb, var(--tc) 55%, var(--line));
	}
	.chip:active {
		transform: scale(0.96);
	}
	.chip[aria-checked='true'] {
		background: color-mix(in srgb, var(--tc) 18%, var(--surface));
		border: 1.5px solid var(--tc);
		padding: 0 10.5px 0 8.5px;
	}
	.recent .clip {
		max-width: 150px;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.desc {
		display: flex;
		align-items: center;
		gap: 6px;
		margin: 2px 4px 0;
		height: 18px;
		font-size: 12px;
		color: var(--text-2);
		white-space: nowrap;
		overflow: hidden;
	}
	.desc strong {
		color: var(--text);
		font-weight: 600;
	}
	.desc .txt {
		overflow: hidden;
		text-overflow: ellipsis;
	}
	.dot {
		width: 7px;
		height: 7px;
		border-radius: 50%;
		background: var(--tc);
		flex: none;
	}
	.exp {
		flex: none;
		padding: 2px 7px;
		border-radius: 999px;
		background: color-mix(in srgb, var(--t-custom) 14%, transparent);
		color: var(--teal-ink);
		font-size: 11px;
		font-weight: 600;
		line-height: 1.2;
	}
	.custom {
		display: flex;
		align-items: center;
		gap: 8px;
	}
	.field {
		flex: 1;
		min-width: 0;
		display: flex;
		align-items: center;
		gap: 8px;
		height: 36px;
		padding: 0 6px 0 12px;
		border-radius: 999px;
		border: 1.5px solid var(--tc);
		background: color-mix(in srgb, var(--tc) 8%, var(--surface));
		color: var(--tc);
	}
	.field input {
		flex: 1;
		min-width: 0;
		border: 0;
		background: none;
		color: var(--text);
		font: inherit;
		font-size: 14px;
		outline: none;
	}
	.field input::placeholder {
		color: var(--text-3);
	}
	.field:focus-within {
		box-shadow: 0 0 0 3px color-mix(in srgb, var(--tc) 22%, transparent);
	}
	.use {
		flex: none;
		height: 36px;
		padding: 0 14px;
		border-radius: 999px;
		border: 0;
		background: var(--primary);
		color: var(--on-primary);
		font-family: inherit;
		font-size: 13px;
		font-weight: 600;
		cursor: pointer;
	}
	.use:disabled {
		opacity: 0.4;
		cursor: default;
	}
	.x {
		flex: none;
		display: grid;
		place-items: center;
		width: 36px;
		height: 36px;
		border-radius: 50%;
		border: 0;
		background: none;
		color: var(--text-2);
		cursor: pointer;
	}
	.x:hover {
		background: var(--hover);
	}
	.ideas {
		margin-top: 6px;
		align-items: center;
	}
	.ideas .lbl {
		flex: none;
		font-size: 12px;
		color: var(--text-2);
		margin: 0 2px 0 4px;
	}
	.idea {
		flex: none;
		height: 26px;
		padding: 0 10px;
		border-radius: 999px;
		border: 1px dashed color-mix(in srgb, var(--t-custom) 50%, var(--line));
		background: var(--surface);
		color: var(--text);
		font-family: inherit;
		font-size: 12px;
		cursor: pointer;
	}
	.idea.recent {
		border-style: solid;
	}
	.idea:hover {
		background: color-mix(in srgb, var(--t-custom) 10%, var(--surface));
	}
	.sr {
		position: absolute;
		width: 1px;
		height: 1px;
		overflow: hidden;
		clip-path: inset(50%);
	}
	@media (prefers-reduced-motion: reduce) {
		.chip {
			transition: none;
		}
	}
	.field input:focus-visible {
		outline: none;
	}
</style>
