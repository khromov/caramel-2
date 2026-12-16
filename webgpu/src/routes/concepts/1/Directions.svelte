<!--
  The margin: who reads the line and how. Voice as "Read by SHE · HE", the six tones as stage
  directions with their descriptions, and a custom tone "in your words" (experimental).
-->
<script lang="ts">
	import { CUSTOM_TONE_IDEAS, TONES, type ToneId } from '../../../lib/app/tones';
	import type { Voice } from '../../../lib/app/script';
	import { useDesk } from './desk.svelte';
	import { VOICES, VOICE_LABEL, VOICE_LONG, toneDesc } from './util';

	const desk = useDesk();
	const studio = desk.studio;

	const EXP_TIP = 'Experimental: the model reads a tone as a free description, so results vary.';
	let ideaStart = $state(0);
	const ideas = $derived([0, 1, 2].map((i) => CUSTOM_TONE_IDEAS[(ideaStart + i) % CUSTOM_TONE_IDEAS.length]));
	let customEl: HTMLInputElement;

	const selected = $derived(studio.tone.id);
	const ids: (ToneId | 'custom')[] = [...TONES.map((t) => t.id), 'custom'];

	function pickVoice(v: Voice) {
		studio.voice = v;
	}
	function voiceKeys(e: KeyboardEvent) {
		if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(e.key)) return;
		e.preventDefault();
		const v: Voice = studio.voice === 'female' ? 'male' : 'female';
		pickVoice(v);
		(e.currentTarget as HTMLElement).querySelector<HTMLElement>(`[data-voice="${v}"]`)?.focus();
	}

	function pick(id: ToneId | 'custom') {
		if (id === 'custom') {
			desk.setTone({ id: 'custom', text: desk.customText });
			customEl?.focus();
		} else desk.setTone({ id });
	}
	function toneKeys(e: KeyboardEvent) {
		const k = e.key;
		if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(k)) return;
		if (e.target === customEl) return;
		e.preventDefault();
		const i = ids.indexOf(selected);
		const next = ids[(i + (k === 'ArrowDown' || k === 'ArrowRight' ? 1 : ids.length - 1)) % ids.length];
		if (next === 'custom') {
			desk.setTone({ id: 'custom', text: desk.customText });
			customEl?.focus();
		} else {
			desk.setTone({ id: next });
			(e.currentTarget as HTMLElement).querySelector<HTMLElement>(`[data-tone="${next}"]`)?.focus();
		}
	}
	function typeCustom(v: string) {
		desk.customText = v;
		desk.setTone({ id: 'custom', text: v });
	}
</script>

<aside class="dir" aria-labelledby="dir-h">
	<h3 id="dir-h" class="label head">Directions</h3>

	<div class="readby">
		<span class="label" id="readby-l">Read by</span>
		<div class="voices" role="radiogroup" aria-labelledby="readby-l" tabindex="-1" onkeydown={voiceKeys}>
			{#each VOICES as v, i (v)}
				{#if i}<span class="dotsep" aria-hidden="true">·</span>{/if}
				<button
					role="radio"
					data-voice={v}
					class="voice {v}"
					aria-checked={studio.voice === v}
					aria-label={VOICE_LONG[v]}
					tabindex={studio.voice === v ? 0 : -1}
					title={v === 'female' ? 'Female voice' : 'Male voice'}
					onclick={() => pickVoice(v)}>{VOICE_LABEL[v]}</button
				>
			{/each}
		</div>
	</div>

	<div class="tone-block">
		<span class="label" id="tone-l">Tone</span>
		<div class="tg" role="radiogroup" aria-labelledby="tone-l" tabindex="-1" onkeydown={toneKeys}>
		<ul class="tones">
			{#each TONES as t (t.id)}
				{@const on = selected === t.id}
				<li class:on>
					<button
						role="radio"
						class="tone"
						data-tone={t.id}
						aria-checked={on}
						aria-describedby="tone-desc-{t.id}"
						tabindex={on || (selected === 'custom' && t.id === 'normal') ? 0 : -1}
						onclick={() => pick(t.id)}
					>
						<span class="mark" aria-hidden="true">›</span>{t.id}
					</button>
					<span class="desc" id="tone-desc-{t.id}" class:peek={!on}>{toneDesc(t.id)}</span>
				</li>
			{/each}
		</ul>
		<p class="m-desc" aria-hidden="true">
			{selected === 'custom' ? desk.customText ? `“${desk.customText}”, experimental` : 'Describe the reading in your words (experimental).' : toneDesc(selected)}
		</p>
			<div class="custom" class:on={selected === 'custom'}>
				<button
					role="radio"
					class="tone own"
					data-tone="custom"
					aria-checked={selected === 'custom'}
					tabindex="-1"
					onclick={() => pick('custom')}
				>
					<span class="mark" aria-hidden="true">›</span>or, in your words:
				</button>
				<span class="paren">
					<span class="p" aria-hidden="true">(</span>
					<input
						bind:this={customEl}
						class="own-input"
						type="text"
						aria-label="Custom tone, experimental: describe how the line is read"
						placeholder="whispering, sleepy and slow"
						value={desk.customText}
						oninput={(e) => typeCustom(e.currentTarget.value)}
						onfocus={() => desk.customText && desk.setTone({ id: 'custom', text: desk.customText })}
						maxlength="120"
					/>
					<span class="p" aria-hidden="true">)</span>
					<span class="exp" title={EXP_TIP}>Exp.</span>
				</span>
				<span class="ideas">
					<span class="ideas-l">e.g.</span>
					{#each ideas as idea, i (idea)}
						{#if i}<span aria-hidden="true">·</span>{/if}
						<button class="idea" onclick={() => typeCustom(idea)} aria-label="Use custom tone: {idea}">{idea}</button>
					{/each}
					<button class="idea more" onclick={() => (ideaStart = (ideaStart + 3) % CUSTOM_TONE_IDEAS.length)} aria-label="More custom tone ideas">more…</button>
				</span>
			</div>
		</div>

	</div>
</aside>

<style>
	.dir {
		display: grid;
		gap: 24px;
		align-content: start;
	}
	.head {
		padding-bottom: 8px;
		border-bottom: 1px solid var(--hair);
	}
	.readby {
		display: flex;
		align-items: baseline;
		gap: 16px;
	}
	.voices {
		display: flex;
		align-items: baseline;
		gap: 10px;
	}
	.voices:focus {
		outline: none;
	}
	.voice {
		font: 500 22px/30px var(--text);
		font-variant-caps: all-small-caps;
		letter-spacing: 0.08em;
		color: var(--ink-2);
		border-bottom: 2px solid transparent;
		padding: 0 1px;
		transition: color 120ms ease, border-color 120ms ease;
	}
	.voice:hover {
		color: var(--ink);
	}
	.voice[aria-checked='true'] {
		color: var(--ink);
	}
	.voice.female[aria-checked='true'] {
		border-bottom-color: var(--she);
	}
	.voice.male[aria-checked='true'] {
		border-bottom-color: var(--he);
	}
	.dotsep {
		color: var(--ink-2);
	}
	.tone-block {
		display: grid;
		gap: 8px;
	}
	.tg {
		display: grid;
		gap: 2px;
	}
	.tg:focus {
		outline: none;
	}
	.tones {
		display: grid;
		gap: 2px;
	}
	.tones li {
		position: relative;
	}
	.tone {
		position: relative;
		font: italic 400 20px/30px var(--display);
		font-variation-settings: 'opsz' 36;
		color: var(--ink-2);
		padding-left: 22px;
		transition: color 120ms ease;
	}
	.tone:hover {
		color: var(--ink);
	}
	.mark {
		position: absolute;
		left: 2px;
		color: var(--accent);
		font-style: normal;
		opacity: 0;
	}
	.on > .tone {
		color: var(--ink);
	}
	.on > .tone .mark {
		opacity: 1;
	}
	.desc {
		display: block;
		padding-left: 22px;
		font: 400 15px/22px var(--text);
		color: var(--ink-2);
		margin: 0 0 6px;
		max-width: 26em;
	}
	/* Unselected descriptions preview on hover, floating so nothing reflows. */
	.desc.peek {
		position: absolute;
		left: 22px;
		top: calc(100% - 2px);
		z-index: 10;
		width: max-content;
		max-width: 280px;
		padding: 8px 12px;
		background: var(--paper);
		border: 1px solid var(--ink);
		box-shadow: 4px 4px 0 color-mix(in srgb, var(--ink) 8%, transparent);
		opacity: 0;
		visibility: hidden;
		pointer-events: none;
		transition: opacity 120ms ease 0s, visibility 0s linear 120ms;
	}
	li:hover > .desc.peek,
	.tone:focus-visible + .desc.peek {
		opacity: 1;
		visibility: visible;
		transition: opacity 160ms ease 250ms, visibility 0s linear 250ms;
	}
	.custom {
		margin-top: 10px;
		display: grid;
		gap: 4px;
	}
	.own {
		font-size: 18px;
	}
	.paren {
		display: flex;
		align-items: baseline;
		gap: 2px;
		padding-left: 22px;
		font: italic 400 20px/30px var(--display);
		color: var(--ink-2);
	}
	.own-input {
		flex: 1;
		min-width: 0;
		background: transparent;
		border: 0;
		border-bottom: 1px dotted var(--ink-2);
		font: italic 400 18px/28px var(--display);
		font-variation-settings: 'opsz' 36;
		color: var(--ink);
		padding: 0 2px;
	}
	.own-input::placeholder {
		color: var(--ink-2);
		opacity: 0.7;
	}
	.own-input:focus {
		outline: none;
		border-bottom: 1px solid var(--accent);
	}
	.paren .exp {
		margin-left: 8px;
		align-self: center;
	}
	.ideas {
		padding-left: 22px;
		font: 400 14px/22px var(--text);
		color: var(--ink-2);
		display: flex;
		flex-wrap: wrap;
		gap: 0 6px;
	}
	.ideas-l {
		font-style: italic;
	}
	.idea {
		font-style: italic;
		color: var(--ink-2);
		text-decoration: underline dotted;
		text-underline-offset: 0.2em;
		text-decoration-color: color-mix(in srgb, var(--ink-2) 60%, transparent);
	}
	.idea:hover {
		color: var(--ink);
	}
	.m-desc {
		display: none;
	}

	@media (max-width: 720px) {
		.dir {
			gap: 16px;
		}
		.head {
			display: none;
		}
		.tones {
			display: flex;
			gap: 18px;
			overflow-x: auto;
			scrollbar-width: none;
			margin: 0 calc(-1 * var(--pad));
			padding: 0 var(--pad) 4px;
			scroll-snap-type: x proximity;
			scroll-padding-inline: var(--pad);
		}
		.tones li {
			position: static;
			flex: none;
			scroll-snap-align: start;
		}
		.tone {
			padding-left: 0;
			font-size: 20px;
		}
		.mark {
			display: none;
		}
		.on > .tone {
			text-decoration: underline 2px var(--accent);
			text-underline-offset: 6px;
		}
		.desc {
			display: none;
		}
		.custom {
			order: 2;
			margin-top: 4px;
		}
		.custom .own {
			padding-left: 0;
			font-size: 16px;
			line-height: 24px;
		}
		.paren,
		.ideas {
			padding-left: 0;
		}
		.custom:not(.on) .ideas {
			display: none;
		}
		.m-desc {
			display: block;
			font: 400 15px/22px var(--text);
			color: var(--ink-2);
			min-height: 22px;
			margin: 2px 0 4px;
		}
	}
</style>
