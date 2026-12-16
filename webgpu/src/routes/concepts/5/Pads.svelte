<!--
  Six rubber tone pads plus the CUSTOM pad (white, masking tape you write on, EXPERIMENTAL sticker).
  Hitting a pad picks its tone and speaks; Shift+click or a long press only selects. In DUET mode a
  hit assigns the tone to the selected step (and re-renders it); with the script roll out, a hit
  answers the unknown tone the LCD is asking about.
-->
<script lang="ts">
	import { CUSTOM_TONE_IDEAS, TONES, type Tone } from '../../../lib/app/tones';
	import type { Box } from './box.svelte';
	import Icon from './Icon.svelte';
	import { PAD, toneDescription, type PadId } from './ui';

	let { box, compact = false }: { box: Box; compact?: boolean } = $props();
	const s = $derived(box.studio);

	const current = $derived<Tone>(box.mode === 'duet' && box.selected ? box.selected.line.tone : s.tone);
	const off = $derived(!box.powered);
	const glow = $derived(box.paperOpen && box.unknownTones.length > 0);

	let timer: ReturnType<typeof setTimeout> | undefined;
	let longPressed = false;

	function down(e: PointerEvent, t: Tone) {
		longPressed = false;
		if (e.pointerType !== 'touch') return;
		clearTimeout(timer);
		timer = setTimeout(() => {
			longPressed = true;
			navigator.vibrate?.(10);
			box.hitPad(t, true);
		}, 450);
	}
	const up = () => clearTimeout(timer);

	function hit(e: MouseEvent, t: Tone) {
		if (longPressed) {
			longPressed = false;
			return;
		}
		box.hitPad(t, e.shiftKey);
	}

	function hint(t: Tone | null) {
		box.hint = t ? `${t.id === 'custom' ? 'CUSTOM (EXPERIMENTAL)' : PAD[t.id].short}: ${toneDescription(t)}` : '';
	}

	const verb = $derived(box.paperOpen ? 'use for the unknown tone' : box.mode === 'duet' ? 'assign to the selected step' : 'hit to speak');
</script>

<div class="pads" class:compact class:off class:glow role="group" aria-label="Tone pads">
	{#each TONES as t, i (t.id)}
		{@const p = PAD[t.id]}
		{@const tone = { id: t.id } as Tone}
		<button
			type="button"
			class="pad"
			style="--bg: {p.bg}; --fg: {p.fg}; --i: {i}"
			aria-pressed={current.id === t.id}
			aria-label="{t.label}: {verb}"
			title="{t.label}: {t.prompt || 'plain, neutral read'} · key {i + 1} · Shift+click selects only"
			onpointerdown={(e) => down(e, tone)}
			onpointerup={up}
			onpointerleave={() => {
				up();
				hint(null);
			}}
			onpointercancel={up}
			oncontextmenu={(e) => 'pointerType' in e && e.pointerType === 'touch' && e.preventDefault()}
			onpointerenter={() => hint(tone)}
			onfocus={() => hint(tone)}
			onblur={() => hint(null)}
			onclick={(e) => hit(e, tone)}
		>
			<span class="name">{p.short}</span>
			{#key box.sweep}<span class="led" class:lit={current.id === t.id} aria-hidden="true"></span>{/key}
			<span class="glyph"><Icon name={p.icon} size={compact ? 22 : 30} stroke={2.75} /></span>
			<span class="num" aria-hidden="true">{i + 1}</span>
		</button>
	{/each}

	<div class="pad custom" style="--i: 6" class:on={current.id === 'custom'}>
		<button
			type="button"
			class="hit"
			aria-pressed={current.id === 'custom'}
			aria-label="Custom tone (experimental): {verb}"
			title="Custom tone: the model reads it as a description. Experimental. Key 7"
			onpointerdown={(e) => down(e, box.customTone)}
			onpointerup={up}
			onpointerleave={() => {
				up();
				hint(null);
			}}
			onpointercancel={up}
			onpointerenter={() => hint(box.customTone)}
			onfocus={() => hint(box.customTone)}
			onblur={() => hint(null)}
			onclick={(e) => hit(e, box.customTone)}
		>
			<span class="name">CUSTOM</span>
			<span class="glyph"><Icon name={PAD.custom.icon} size={compact ? 18 : 22} stroke={2.5} /></span>
			<span class="num" aria-hidden="true">7</span>
		</button>
		{#key box.sweep}<span class="led" class:lit={current.id === 'custom'} aria-hidden="true"></span>{/key}
		<span class="sticker" aria-hidden="true">EXPERIMENTAL</span>
		<label class="tape">
			<span class="sr">Custom tone description (experimental)</span>
			<input
				value={box.custom}
				placeholder={CUSTOM_TONE_IDEAS[0]}
				maxlength="120"
				spellcheck="false"
				oninput={(e) => {
					box.custom = e.currentTarget.value;
					if (box.mode === 'solo' && !box.paperOpen) s.tone = box.customTone;
				}}
				onkeydown={(e) => {
					if (e.key === 'Enter' && !e.metaKey && !e.ctrlKey) {
						e.preventDefault();
						box.hitPad(box.customTone, e.shiftKey);
					}
				}}
				onfocus={() => hint(box.customTone)}
				onblur={() => hint(null)}
			/>
		</label>
		<button type="button" class="idea" aria-label="Next custom tone idea" title="Next idea" onclick={() => box.nextIdea()}>
			<Icon name="retake" size={14} stroke={2.75} />
		</button>
	</div>
</div>

<style>
	.pads {
		display: grid;
		grid-template-columns: repeat(6, minmax(0, 1fr)) minmax(0, 1.9fr);
		gap: 12px;
	}
	.pad {
		position: relative;
		display: block;
		height: 110px;
		padding: 0;
		border: 2px solid var(--edge);
		border-radius: 14px;
		background: var(--bg);
		color: var(--fg);
		box-shadow:
			0 4px 0 var(--edge),
			inset 0 -6px 10px rgb(0 0 0 / 0.1),
			inset 0 4px 6px rgb(255 255 255 / 0.28);
		cursor: pointer;
		transition:
			transform 60ms,
			box-shadow 60ms,
			filter 200ms;
		text-align: left;
		touch-action: manipulation;
		-webkit-tap-highlight-color: transparent;
	}
	button.pad:active,
	.custom:has(.hit:active) {
		transform: translateY(3px);
		box-shadow:
			0 1px 0 var(--edge),
			inset 0 -3px 8px rgb(0 0 0 / 0.12);
	}
	.name {
		position: absolute;
		left: 10px;
		right: 6px;
		top: 10px;
		font: 800 12px/1 var(--ui);
		letter-spacing: 0.04em;
		white-space: nowrap;
		overflow: hidden;
	}
	.glyph {
		position: absolute;
		left: 50%;
		top: 56%;
		transform: translate(-50%, -50%);
		opacity: 0.92;
	}
	.num {
		position: absolute;
		left: 11px;
		bottom: 8px;
		font: 700 10px/1 var(--mono);
		opacity: 0.7;
	}
	.led {
		position: absolute;
		right: 10px;
		bottom: 9px;
		width: 9px;
		height: 9px;
		border-radius: 50%;
		background: #6b2420;
		border: 1.5px solid rgb(0 0 0 / 0.55);
		animation: sweep 240ms calc(var(--i) * 40ms) both;
	}
	.led.lit {
		background: var(--led);
		box-shadow:
			0 0 8px 2px rgb(255 59 48 / 0.65),
			inset 0 -1px 1px rgb(0 0 0 / 0.3);
	}
	@keyframes sweep {
		0%,
		100% {
			filter: none;
		}
		40% {
			background: var(--led);
			box-shadow: 0 0 8px 2px rgb(255 59 48 / 0.65);
		}
	}

	/* custom pad */
	.custom {
		--bg: #ffffff;
		--fg: #1a1a1a;
		cursor: default;
		overflow: visible;
	}
	.hit {
		position: absolute;
		inset: 0;
		text-align: left;
		border: 0;
		background: transparent;
		color: inherit;
		border-radius: 12px;
		cursor: pointer;
		padding: 0;
		touch-action: manipulation;
	}
	.custom .glyph {
		left: auto;
		right: 12px;
		top: 8px;
		transform: none;
	}
	.custom .led {
		bottom: auto;
		top: 32px;
		right: 18px;
	}
	.custom .num {
		bottom: auto;
		top: 28px;
	}
	.custom .name {
		right: 40px;
	}
	.sticker {
		position: absolute;
		left: 70px;
		top: -11px;
		padding: 3px 7px 2px;
		background: var(--amber);
		color: #1a1a1a;
		font: 800 9.5px/1.1 var(--ui);
		letter-spacing: 0.08em;
		border: 1.5px solid var(--edge);
		border-radius: 3px;
		transform: rotate(-4deg);
		box-shadow: 0 2px 0 rgb(0 0 0 / 0.25);
		pointer-events: none;
	}
	.tape {
		position: absolute;
		left: 8px;
		right: 8px;
		bottom: 10px;
		display: block;
		background: var(--tape);
		border-radius: 2px;
		box-shadow: 0 1px 2px rgb(0 0 0 / 0.2);
		clip-path: polygon(0 6%, 2% 0, 5% 8%, 8% 0, 11% 6%, 14% 0, 100% 0, 100% 100%, 97% 92%, 94% 100%, 91% 94%, 88% 100%, 0 100%);
	}
	.tape input {
		display: block;
		width: 100%;
		box-sizing: border-box;
		padding: 9px 26px 8px 10px;
		border: 0;
		background: transparent;
		font: 700 12px/1.2 var(--mono);
		color: #2a2418;
		outline: none;
	}
	.tape:has(input:focus-visible) {
		outline: 2px solid var(--focus);
		outline-offset: 2px;
	}
	.tape input::placeholder {
		color: #7a6e52;
	}
	.idea {
		position: absolute;
		right: 12px;
		bottom: 16px;
		width: 22px;
		height: 22px;
		display: grid;
		place-items: center;
		padding: 0;
		border: 0;
		border-radius: 6px;
		background: transparent;
		color: #5a4f36;
		cursor: pointer;
	}
	.idea:hover {
		background: rgb(0 0 0 / 0.08);
	}

	/* states */
	.off .pad {
		filter: grayscale(1) brightness(0.92) contrast(0.85);
	}
	.glow .pad {
		animation: glow 1.2s ease-in-out infinite;
	}
	@keyframes glow {
		50% {
			box-shadow:
				0 4px 0 var(--edge),
				0 0 0 4px rgb(255 176 0 / 0.55);
		}
	}

	/* compact (DUET) */
	.compact .pad {
		height: 78px;
	}
	.compact .glyph {
		top: 60%;
	}
	.compact .custom .glyph {
		display: none;
	}
	.compact .custom .num {
		display: none;
	}
	.compact .tape {
		bottom: 6px;
	}
	.compact .tape input {
		padding: 5px 26px 4px 8px;
		font-size: 12px;
	}
	.compact .idea {
		bottom: 9px;
	}
	.compact .num {
		display: none;
	}

	.sr {
		position: absolute;
		width: 1px;
		height: 1px;
		overflow: hidden;
		clip: rect(0 0 0 0);
		white-space: nowrap;
	}

	@media (prefers-reduced-motion: reduce) {
		.led,
		.glow .pad {
			animation: none;
		}
		.pad {
			transition: none;
		}
	}

	@media (max-width: 760px) {
		.pads {
			grid-template-columns: repeat(3, minmax(0, 1fr));
			gap: 10px;
		}
		.pad {
			height: 70px;
		}
		.name {
			top: 8px;
		}
		.num {
			bottom: 6px;
		}
		.led {
			bottom: 7px;
		}
		.glyph {
			top: 54%;
		}
		.custom {
			grid-column: 1 / -1;
			height: 50px;
		}
		.custom .glyph {
			display: none;
		}
		.custom .num {
			display: none;
		}
		.custom .name {
			top: 50%;
			transform: translateY(-50%);
		}
		.tape {
			left: 92px;
			right: 34px;
			top: 50%;
			bottom: auto;
			transform: translateY(-50%);
		}
		.tape input {
			padding: 8px 10px 7px;
		}
		.idea {
			top: 50%;
			bottom: auto;
			right: 8px;
			transform: translateY(-50%);
		}
		.custom .led {
			right: auto;
			left: 76px;
			top: 50%;
			transform: translateY(-50%);
		}
		.sticker {
			left: auto;
			right: 40px;
			top: -10px;
		}
		.compact .pad {
			height: 56px;
		}
		.compact .custom {
			height: 52px;
		}
		.compact .glyph {
			top: 62%;
		}
	}
</style>
