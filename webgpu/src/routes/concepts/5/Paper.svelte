<!--
  The paper roll: a receipt-style plain textarea for pasting or typing a script. A mirror behind
  it colours speaker names by their mapped voice, dims tones, squiggles unknown tones, turns
  pause tags into chips and marks continuation lines (↳) in the gutter. The footer prints the
  totals and the parser's warnings like a till receipt. The LCD shows the live parse.
-->
<script lang="ts">
	import { slide } from 'svelte/transition';
	import type { Box } from './box.svelte';
	import Icon from './Icon.svelte';
	import { estimateSeconds, pad2, scriptRows, tokenize, VOICE_COLOR, VOICE_NAME, type ScriptRow } from './ui';

	let { box }: { box: Box } = $props();

	let ta = $state<HTMLTextAreaElement>();
	let mirror = $state<HTMLDivElement>();
	const p = $derived(box.parsed);
	const rows = $derived(scriptRows(box.paperText, p));
	// The core flags digits, but pause tags (<p:500>) contain digits too: only warn for real numbers.
	const warnings = $derived(
		p.warnings.filter((w) => !/^Numbers work best/.test(w) || p.lines.some((l) => /\d/.test(l.text.replace(/<p:\d*>/g, ''))))
	);
	const secs = $derived(Math.round(p.lines.reduce((a, l) => a + estimateSeconds(l.text), 0)));
	const reduce = typeof matchMedia !== 'undefined' && matchMedia('(prefers-reduced-motion: reduce)').matches;

	$effect(() => {
		ta?.focus();
	});

	function parts(r: ScriptRow): { s: string; cls: string }[] {
		if (r.kind !== 'name' || !r.head) return [{ s: r.raw, cls: '' }];
		const [h0, h1] = r.head;
		const out = [{ s: r.raw.slice(0, h0), cls: '' }];
		if (r.tone) {
			out.push({ s: r.raw.slice(h0, r.tone[0]), cls: 'nm' });
			out.push({ s: r.raw.slice(r.tone[0], r.tone[1]), cls: r.toneKnown ? 'tn' : 'tn bad' });
			out.push({ s: r.raw.slice(r.tone[1], h1), cls: 'nm' });
		} else out.push({ s: r.raw.slice(h0, h1), cls: 'nm' });
		out.push({ s: r.raw.slice(h1), cls: '' });
		return out.filter((x) => x.s);
	}

	const mark = (r: ScriptRow) =>
		r.kind === 'name' ? '●' : r.kind === 'cont' ? `↳${(r.speaker ?? '').slice(0, 1).toUpperCase()}` : r.kind === 'orphan' ? '?' : '';
</script>

<div class="paper" transition:slide={{ duration: reduce ? 0 : 240 }} role="region" aria-label="Script roll">
	<svg class="perf" viewBox="0 0 560 10" preserveAspectRatio="none" aria-hidden="true">
		<path d="M0 10V4 {Array.from({ length: 56 }, (_, i) => `L${i * 10 + 5} 0 L${i * 10 + 10} 4`).join(' ')} V10Z" fill="#fff" />
	</svg>
	<div class="inner">
		<header>
			<span>SCRIPT ROLL</span>
			<span class="small">NAME (TONE): LINE · ONE LINE EACH</span>
		</header>
		<div class="ed">
			<div class="mirror" bind:this={mirror} aria-hidden="true">
				{#each rows as r, i (i)}
					<div class="row {r.kind}" data-mark={mark(r)} style="--v: {r.voice ? VOICE_COLOR[r.voice] : '#888'}">
						{#if !r.raw}&#8203;{/if}{#each parts(r) as part, j (j)}{#if part.cls}<span class={part.cls}>{#each tokenize(part.s) as t, k (k)}{#if t.kind === 'text'}{t.s}{:else}<span
											class="pz"
											class:badp={!t.ok}
											data-chip={t.chip}>{t.s}</span
										>{/if}{/each}</span
								>{:else}{#each tokenize(part.s) as t, k (k)}{#if t.kind === 'text'}{t.s}{:else}<span class="pz" class:badp={!t.ok} data-chip={t.chip}
										>{t.s}</span
									>{/if}{/each}{/if}{/each}
					</div>
				{/each}
			</div>
			<textarea
				bind:this={ta}
				bind:value={box.paperText}
				aria-label="Script text. One line per speaker, like Anna (happy): Hello."
				placeholder={'Anna: Wait, hold on... you actually got the apartment?\nBen (happy): I did. <p:500> I, um...'}
				spellcheck="false"
				onscroll={() => mirror && ta && (mirror.scrollTop = ta.scrollTop)}
			></textarea>
		</div>
		<footer class="receipt">
			<p><span>LINES</span><i></i><span>{pad2(p.lines.length)}</span></p>
			<p>
				<span>SPEAKERS</span><i></i><span
					>{#each p.speakers as sp, k (sp.name)}{k ? ' · ' : ''}<b style="color: {VOICE_COLOR[sp.voice]}">{sp.name}→{VOICE_NAME[sp.voice]}</b>{:else}–{/each}</span
				>
			</p>
			<p><span>EST. LENGTH</span><i></i><span>≈{secs} S</span></p>
			{#each warnings as w (w)}
				<p class="w">* {w}</p>
			{/each}
		</footer>
		<div class="actions">
			<button type="button" class="act primary" onclick={() => box.loadPaper()}><Icon name="down" size={16} stroke={3} /> LOAD INTO SEQUENCER</button>
			<button type="button" class="act" disabled={!p.speakers.length} onclick={() => box.swapVoices()}><Icon name="swap" size={16} stroke={2.75} /> SWAP VOICES</button>
			<button type="button" class="act ghost" disabled={!box.paperText} onclick={() => (box.paperText = '')}>CLEAR</button>
		</div>
	</div>
</div>

<style>
	.paper {
		position: absolute;
		left: 50%;
		top: -6px;
		z-index: 20;
		width: min(560px, 100%);
		transform: translateX(-50%);
		filter: drop-shadow(0 10px 14px rgb(0 0 0 / 0.25)) drop-shadow(0 2px 0 rgb(0 0 0 / 0.25));
	}
	.perf {
		display: block;
		width: 100%;
		height: 10px;
	}
	.inner {
		background:
			linear-gradient(180deg, rgb(0 0 0 / 0.07), transparent 18px),
			#fff;
		color: var(--receipt);
		padding: 8px 18px 16px;
		font: 400 14px/22px var(--mono);
		clip-path: polygon(0 0, 100% 0, 100% calc(100% - 8px), 97% 100%, 94% calc(100% - 8px), 91% 100%, 88% calc(100% - 8px), 85% 100%, 82% calc(100% - 8px), 79% 100%, 76% calc(100% - 8px), 73% 100%, 70% calc(100% - 8px), 67% 100%, 64% calc(100% - 8px), 61% 100%, 58% calc(100% - 8px), 55% 100%, 52% calc(100% - 8px), 49% 100%, 46% calc(100% - 8px), 43% 100%, 40% calc(100% - 8px), 37% 100%, 34% calc(100% - 8px), 31% 100%, 28% calc(100% - 8px), 25% 100%, 22% calc(100% - 8px), 19% 100%, 16% calc(100% - 8px), 13% 100%, 10% calc(100% - 8px), 7% 100%, 4% calc(100% - 8px), 0 100%);
	}
	header {
		display: flex;
		justify-content: space-between;
		align-items: baseline;
		border-bottom: 1.5px dashed #bbb;
		padding-bottom: 6px;
		margin-bottom: 8px;
		font: 700 13px/1 var(--mono);
		letter-spacing: 0.08em;
	}
	.small {
		font-size: 10px;
		color: #6b665c;
	}
	.ed {
		position: relative;
		height: 264px;
	}
	.mirror,
	textarea {
		position: absolute;
		inset: 0;
		margin: 0;
		padding: 0 0 0 30px;
		border: 0;
		box-sizing: border-box;
		font: inherit;
		white-space: pre-wrap;
		overflow-wrap: break-word;
		tab-size: 4;
	}
	.mirror {
		overflow: hidden;
		pointer-events: none;
	}
	textarea {
		color: transparent;
		caret-color: #222;
		background: transparent;
		resize: none;
		outline: none;
		overflow-y: auto;
		scrollbar-width: none;
	}
	textarea::-webkit-scrollbar {
		display: none;
	}
	textarea::placeholder {
		color: #8b867c;
	}
	textarea::selection {
		background: rgb(255 176 0 / 0.35);
		color: transparent;
	}
	.ed:has(textarea:focus-visible) {
		outline: 2px solid var(--focus);
		outline-offset: 4px;
		border-radius: 2px;
	}
	.row {
		position: relative;
		min-height: 22px;
	}
	.row::before {
		content: attr(data-mark);
		position: absolute;
		left: -30px;
		width: 24px;
		text-align: center;
		color: var(--v);
		font-size: 12px;
	}
	.row.orphan::before {
		color: #b8420f;
	}
	.nm {
		color: var(--v);
		font-weight: 700;
	}
	.tn {
		color: #8b867c;
		font-weight: 400;
	}
	.tn.bad {
		color: #a35f00;
		text-decoration: wavy underline #e09a00;
		text-underline-offset: 4px;
	}
	.pz {
		position: relative;
		color: transparent;
	}
	.pz::after {
		content: attr(data-chip);
		position: absolute;
		inset: 2px 1px;
		display: grid;
		place-items: center;
		background: #fff3d6;
		border: 1px solid #e0a100;
		border-radius: 999px;
		color: #7a4b00;
		font-size: 11px;
		line-height: 1;
		font-weight: 700;
		white-space: nowrap;
	}
	.pz.badp {
		color: #a35f00;
		text-decoration: wavy underline #e09a00;
	}
	.pz.badp::after {
		content: none;
	}
	.receipt {
		margin-top: 10px;
		padding-top: 8px;
		border-top: 1.5px dashed #bbb;
		font-size: 12px;
		line-height: 18px;
	}
	.receipt p {
		display: flex;
		align-items: baseline;
		gap: 6px;
		margin: 0;
	}
	.receipt i {
		flex: 1;
		border-bottom: 1.5px dotted #aaa;
		transform: translateY(-3px);
	}
	.receipt .w {
		display: block;
		color: #8a4a00;
	}
	.actions {
		display: flex;
		flex-wrap: wrap;
		gap: 8px;
		margin-top: 12px;
	}
	.act {
		display: inline-flex;
		align-items: center;
		gap: 6px;
		height: 34px;
		padding: 0 12px;
		border: 2px solid var(--edge);
		border-radius: 8px;
		background: var(--key);
		color: var(--key-ink);
		font: 800 11px/1 var(--ui);
		letter-spacing: 0.06em;
		box-shadow: 0 3px 0 #000;
		cursor: pointer;
	}
	.act.primary {
		background: var(--speak);
		color: #1a1a1a;
	}
	.act.ghost {
		background: transparent;
		color: var(--receipt);
		box-shadow: none;
		margin-left: auto;
	}
	.act:active:not(:disabled) {
		transform: translateY(2px);
		box-shadow: 0 1px 0 #000;
	}
	.act:disabled {
		opacity: 0.4;
		cursor: not-allowed;
	}
	@media (max-width: 760px) {
		.paper {
			position: relative;
			left: 0;
			top: 0;
			width: 100%;
			transform: none;
		}
		.inner {
			padding: 8px 12px 14px;
			font-size: 13px;
			line-height: 20px;
		}
		.ed {
			height: 240px;
		}
		.row {
			min-height: 20px;
		}
		.small {
			display: none;
		}
	}
</style>
