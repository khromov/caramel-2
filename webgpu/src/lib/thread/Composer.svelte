<!--
  The composer: tone tray, "Paste as conversation?" card, Quick lines tray, and the input card.
  ↵ speaks (adds the line and speaks it), Shift+↵ newline, Alt+↵ adds without speaking
  (or, with an empty composer, makes a new take of the last line). ⌘/Ctrl+↵ speaks too.
-->
<script lang="ts">
	import { parseScript, type Voice } from '../app/script';
	import type { Phrase } from '../app/library';
	import type { Chat, EnginePhase, ThreadApp } from './thread.svelte';
	import TagArea from './TagArea.svelte';
	import ToneTray from './ToneTray.svelte';
	import QuickLines from './QuickLines.svelte';
	import ParseFeedback from './ParseFeedback.svelte';
	import PauseText from './PauseText.svelte';
	import ToneGlyph from './ToneGlyph.svelte';
	import Icon from './Icon.svelte';
	import { floating } from './float';
	import { applyToneFixes, hasBadPause, PAUSES, toneName, VOICE_LABEL, type ToneKey } from './util';

	interface Props {
		app: ThreadApp;
		chat: Chat;
		phase: EnginePhase;
		pct: number;
		quickOpen: boolean;
		onsent?: () => void;
	}
	let { app, chat, phase, pct, quickOpen = $bindable(false), onsent }: Props = $props();
	const s = $derived(app.s);

	let area: TagArea | undefined = $state();
	let tipsBtn: HTMLButtonElement | undefined = $state();
	let tipsOpen = $state(false);
	let paste = $state<{ text: string; mapping: Record<string, Voice>; fixes: Record<string, ToneKey> } | null>(null);
	const pparsed = $derived(paste ? parseScript(paste.text, paste.mapping) : null);

	const ready = $derived(phase === 'ready');
	const text = $derived(chat.draft.trim());
	const solo = $derived(chat.kind === 'solo');
	const senderName = $derived(solo ? VOICE_LABEL[s.voice] : chat.names[s.voice]);
	const active = $derived(s.busy || !!s.playing);
	const placeholder = $derived(
		phase === 'download'
			? `Voice is downloading… ${pct} %`
			: phase === 'first-run'
				? 'Type a line… (no voice downloaded yet)'
				: phase === 'gpu' || phase === 'cache'
					? 'Loading voice from this browser…'
					: phase === 'lost'
						? 'GPU reset. Reconnect to speak…'
						: phase === 'load-error'
							? 'Download stopped. Retry to speak…'
							: solo
								? 'Type a line…'
								: `Type a line as ${senderName}…`
	);

	// The composer unlocks with a short highlight when the voice becomes ready.
	let glow = $state(false);
	let lastPhase: EnginePhase | null = null;
	$effect(() => {
		const ph = phase;
		if (lastPhase !== null && lastPhase !== 'ready' && ph === 'ready') {
			glow = true;
			setTimeout(() => (glow = false), 700);
		}
		lastPhase = ph;
	});

	export function focus(end = true) {
		area?.focus(end);
	}
	export function insertPause(tag: string) {
		area?.insert(tag);
	}

	function speak() {
		if (!text) return;
		app.send(chat, chat.draft, true);
		chat.draft = '';
		onsent?.();
	}
	function addOnly() {
		if (!text) return;
		app.send(chat, chat.draft, false);
		chat.draft = '';
		onsent?.();
	}
	function keydown(e: KeyboardEvent) {
		if (e.key !== 'Enter' || e.shiftKey || e.isComposing) return;
		e.preventDefault();
		e.stopPropagation();
		if (e.altKey) {
			if (text) addOnly();
			else {
				const last = chat.bubbles.at(-1);
				if (last) app.newTake(chat, last);
			}
			return;
		}
		if (ready || s.busy) speak();
		else addOnly();
	}

	function onpaste(e: ClipboardEvent) {
		const t = e.clipboardData?.getData('text/plain') ?? '';
		if (!t.includes('\n')) return;
		const p = parseScript(t);
		if (p.lines.filter((l) => l.name).length >= 2) {
			e.preventDefault();
			paste = { text: t, mapping: {}, fixes: {} };
			app.say(`Looks like a script: ${p.lines.length} lines. Paste as conversation?`);
		}
	}
	function pasteLines() {
		if (!paste || !pparsed) return null;
		return { lines: applyToneFixes(pparsed.lines, paste.fixes), speakers: pparsed.speakers };
	}
	function pasteAdd(replace: boolean) {
		const r = pasteLines();
		if (!r) return;
		if (solo) app.startFromLines(r.lines, r.speakers);
		else app.addLines(chat, r.lines, r.speakers, replace);
		paste = null;
	}
	function pastePlain() {
		const t = paste?.text ?? '';
		paste = null;
		requestAnimationFrame(() => area?.insertRaw(t));
	}

	function pick(p: Phrase) {
		chat.draft = p.text;
		s.voice = p.voice;
		s.tone = { id: p.tone };
		quickOpen = false;
		app.say(`Quick line added to the composer: ${VOICE_LABEL[p.voice]}, ${toneName({ id: p.tone })}.`);
		requestAnimationFrame(() => area?.focus(true));
	}
</script>

<div class="composer-wrap">
	{#if paste && pparsed}
		<div class="paste" role="dialog" aria-label="Paste as conversation?">
			<div class="ph">
				<span class="pi"><Icon name="paste" size={18} /></span>
				<div>
					<strong>Paste as conversation?</strong>
					<span class="sub">This looks like a script. Check the speakers and tones.</span>
				</div>
				<button class="x" aria-label="Dismiss" onclick={() => (paste = null)}><Icon name="close" size={18} /></button>
			</div>
			<ParseFeedback parsed={pparsed} bind:mapping={paste.mapping} bind:fixes={paste.fixes} />
			<ol class="pv" aria-label="Preview of the first lines">
				{#each applyToneFixes(pparsed.lines, paste.fixes).slice(0, 4) as l, i (i)}
					<li class={l.speaker === 'female' ? 'she' : 'he'}>
						<span class="who">{l.name ?? VOICE_LABEL[l.speaker]}</span>
						<span class="t"><PauseText text={l.text} /></span>
						<span class="tone" style="--tc: var(--t-{l.tone.id})"><ToneGlyph id={l.tone.id} size={11} />{toneName(l.tone)}</span>
					</li>
				{/each}
				{#if pparsed.lines.length > 4}<li class="more">+ {pparsed.lines.length - 4} more</li>{/if}
			</ol>
			<div class="acts">
				{#if solo}
					<button class="btn primary" onclick={() => pasteAdd(false)} disabled={!pparsed.lines.length}>New chat with {pparsed.lines.length} lines</button>
				{:else}
					<button class="btn primary" onclick={() => pasteAdd(false)} disabled={!pparsed.lines.length}>Add {pparsed.lines.length} lines</button>
					{#if chat.bubbles.length}<button class="btn" onclick={() => pasteAdd(true)}>Replace thread</button>{/if}
				{/if}
				<button class="btn ghost" onclick={pastePlain}>Paste as plain text</button>
			</div>
		</div>
	{/if}

	{#if quickOpen}
		<div class="quick">
			<QuickLines {app} onpick={pick} onclose={() => (quickOpen = false)} />
		</div>
	{/if}

	<ToneTray {app} />

	{#if chat.insertAt !== null}
		<div class="inserting">
			<Icon name="plus" size={14} /> Inserting after line {chat.insertAt}
			<button class="x sm" aria-label="Cancel inserting" onclick={() => (chat.insertAt = null)}><Icon name="close" size={14} /></button>
		</div>
	{/if}

	<div class="composer">
		<button
			class="sender {s.voice === 'female' ? 'she' : 'he'}"
			aria-label="Sending as {senderName} ({s.voice} voice). Switch to {solo ? VOICE_LABEL[s.voice === 'female' ? 'male' : 'female'] : chat.names[s.voice === 'female' ? 'male' : 'female']}"
			title="Switch voice"
			onclick={() => {
				s.voice = s.voice === 'female' ? 'male' : 'female';
				app.say(`Voice: ${s.voice === 'female' ? 'She (female)' : 'He (male)'}.`);
			}}
		>
			<span class="av">{senderName.slice(0, 1).toUpperCase()}</span>
			<span class="caret"><Icon name="swap" size={11} stroke={2.4} /></span>
		</button>

		<div class="card" class:locked={!ready} class:glow>
			<div class="input">
				<TagArea
					bind:this={area}
					bind:value={chat.draft}
					label="Line to speak"
					id="composer"
					describedby="composer-help"
					{placeholder}
					onkeydown={keydown}
					{onpaste}
				/>
			</div>
			<div class="tools">
				<div class="pauses" role="group" aria-label="Insert a pause">
					{#each PAUSES as p (p.ms)}
						<button class="pz" title="Pause {p.label} ({p.tag})" aria-label="Insert a {p.label.replace('s', '')} second pause" onclick={() => area?.insert(p.tag)}>
							<span class="dots" aria-hidden="true">{#each p.dots.split("") as _, k (k)}<i></i>{/each}</span>
						</button>
					{/each}
				</div>
				<button class="tool" class:on={quickOpen} aria-pressed={quickOpen} aria-label="Quick lines (phrase library)" onclick={() => (quickOpen = !quickOpen)}>
					<Icon name="grid" size={18} /><span class="lbl">Quick lines</span>
				</button>
				<button bind:this={tipsBtn} class="tool icon-only" aria-label="Writing tips" aria-expanded={tipsOpen} onclick={() => (tipsOpen = !tipsOpen)}>
					<Icon name="help" size={18} />
				</button>
				<span class="sp"></span>
				<button
					class="seed"
					class:on={s.seedLocked}
					aria-pressed={s.seedLocked}
					aria-label={s.seedLocked ? `Seed locked at ${s.seed}. Unlock` : `Seed: random each line (last ${s.seed}). Lock it`}
					title={s.seedLocked ? `Seed locked: every line reuses #${s.seed} (⌘L)` : `Random seed for every line. Lock to reuse #${s.seed} (⌘L)`}
					onclick={() => app.toggleLock()}
				>
					<Icon name={s.seedLocked ? 'lock' : 'dice'} size={15} />
					<span class="mono">{s.seedLocked ? `#${s.seed}` : 'Random'}</span>
				</button>
				{#if active}
					<button class="send stop" onclick={() => app.stop()} aria-label="Stop (Esc)">
						<Icon name="stop" size={16} /><span class="lbl">Stop</span>
					</button>
				{:else if ready}
					<button class="send" onclick={speak} disabled={!text} aria-label="Speak (Enter)">
						<Icon name="enter" size={17} /><span class="lbl">Speak</span>
					</button>
				{:else}
					<button class="send" onclick={addOnly} disabled={!text || phase === 'unsupported'} aria-label="Add line without speaking" title="Adds the line now; render it when the voice is ready">
						<Icon name="plus" size={17} /><span class="lbl">Add</span>
					</button>
				{/if}
			</div>
		</div>
	</div>
	<p class="help" id="composer-help">
		{#if hasBadPause(chat.draft)}
			<span class="bad"><Icon name="alert" size={13} /> Pauses are 200, 500 or 900 ms</span>
		{:else}
			<span><kbd>↵</kbd> speak</span><span><kbd>⇧↵</kbd> new line</span><span><kbd>⌥↵</kbd> add without speaking</span><span class="hide-sm">type <kbd>&lt;p</kbd> for a pause</span>
		{/if}
	</p>
</div>

{#if tipsOpen}
	<div class="tips" use:floating={{ anchor: tipsBtn, onclose: () => (tipsOpen = false), above: true }} role="dialog" aria-label="Writing tips">
		<h3>Writing for Caramel-2</h3>
		<ul>
			<li><strong>Hesitations</strong> the way people say them: “um,” “I… I think so.”</li>
			<li><strong>Pauses</strong> <code>&lt;p:200&gt;</code> <code>&lt;p:500&gt;</code> <code>&lt;p:900&gt;</code> are hints, not timers.</li>
			<li><strong>Numbers</strong> as words: “twenty-five”, not “25”.</li>
			<li><strong>Laughs and breaths</strong> come on their own; there is no tag.</li>
			<li><strong>One to three sentences</strong> per line works best.</li>
		</ul>
		<button class="btn ghost" data-autofocus onclick={() => (tipsOpen = false)}>Got it</button>
	</div>
{/if}

<style>
	.composer-wrap {
		position: relative;
		display: flex;
		flex-direction: column;
		gap: 6px;
		padding: 10px 16px 6px;
		background: var(--surface);
		border-top: 1px solid var(--line);
	}
	.quick,
	.paste {
		position: absolute;
		left: 12px;
		right: 12px;
		bottom: calc(100% + 8px);
		z-index: 20;
		animation: up 0.2s cubic-bezier(0.2, 0.9, 0.3, 1.2);
	}
	@keyframes up {
		from {
			opacity: 0;
			transform: translateY(12px);
		}
	}
	.paste {
		display: flex;
		flex-direction: column;
		gap: 12px;
		max-height: min(560px, 70vh);
		overflow-y: auto;
		padding: 14px;
		background: var(--surface);
		border: 1px solid var(--line);
		border-radius: 20px;
		box-shadow: var(--shadow-2);
	}
	.ph {
		display: flex;
		align-items: flex-start;
		gap: 10px;
	}
	.ph > div {
		flex: 1;
		display: flex;
		flex-direction: column;
		gap: 2px;
	}
	.ph strong {
		font-size: 15px;
	}
	.ph .sub {
		font-size: 12.5px;
		color: var(--text-2);
	}
	.pi {
		display: grid;
		place-items: center;
		width: 34px;
		height: 34px;
		border-radius: 10px;
		background: color-mix(in srgb, var(--accent) 14%, var(--surface));
		color: var(--accent-ink);
	}
	.pv {
		display: flex;
		flex-direction: column;
		gap: 4px;
		margin: 0;
		padding: 10px;
		list-style: none;
		border-radius: 14px;
		background-color: var(--wall);
		background-image: var(--dots);
	}
	.pv li {
		display: flex;
		align-items: baseline;
		gap: 8px;
		max-width: 82%;
		padding: 6px 10px;
		border-radius: 14px;
		font-size: 13px;
		line-height: 1.4;
	}
	.pv li.she {
		background: var(--she-bg);
		color: var(--she-fg);
		align-self: flex-start;
		border-bottom-left-radius: 4px;
	}
	.pv li.he {
		background: var(--he-bg);
		color: var(--he-fg);
		align-self: flex-end;
		border-bottom-right-radius: 4px;
	}
	.pv li.more {
		align-self: center;
		color: var(--text-2);
		font-size: 12px;
	}
	.pv .who {
		font-weight: 700;
		font-size: 12px;
		flex: none;
	}
	.pv .t {
		flex: 1;
		min-width: 0;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.pv .tone {
		display: inline-flex;
		align-items: center;
		gap: 3px;
		flex: none;
		font-size: 11px;
		font-weight: 600;
	}
	.pv .tone :global(.tg) {
		color: var(--tc);
	}
	.acts {
		display: flex;
		flex-wrap: wrap;
		gap: 8px;
	}
	.btn {
		height: 36px;
		padding: 0 14px;
		border-radius: 999px;
		border: 1px solid var(--line);
		background: var(--surface);
		color: var(--text);
		font-size: 13.5px;
		font-weight: 600;
		cursor: pointer;
	}
	.btn.primary {
		background: var(--primary);
		border-color: var(--primary);
		color: var(--on-primary);
	}
	.btn.ghost {
		border-color: transparent;
		background: none;
		color: var(--text-2);
	}
	.btn:disabled {
		opacity: 0.4;
	}
	.x {
		display: grid;
		place-items: center;
		width: 32px;
		height: 32px;
		border-radius: 50%;
		border: 0;
		background: none;
		color: var(--text-2);
		cursor: pointer;
	}
	.x:hover {
		background: var(--hover);
	}
	.x.sm {
		width: 22px;
		height: 22px;
	}
	.inserting {
		display: inline-flex;
		align-items: center;
		gap: 6px;
		align-self: flex-start;
		margin-left: 48px;
		padding: 2px 4px 2px 10px;
		border-radius: 999px;
		background: color-mix(in srgb, var(--accent) 12%, var(--surface));
		color: var(--accent-ink);
		font-size: 12.5px;
		font-weight: 600;
	}
	.composer {
		display: flex;
		align-items: flex-end;
		gap: 8px;
	}
	.sender {
		position: relative;
		flex: none;
		width: 40px;
		height: 40px;
		margin-bottom: 4px;
		padding: 0;
		border: 0;
		border-radius: 50%;
		background: none;
		cursor: pointer;
	}
	.sender .av {
		display: grid;
		place-items: center;
		width: 40px;
		height: 40px;
		border-radius: 50%;
		color: #fff;
		font-weight: 700;
		font-size: 16px;
		transition: background 0.2s, transform 0.2s;
	}
	.sender.she .av {
		background: var(--she-av);
	}
	.sender.he .av {
		background: var(--he-av);
	}
	.sender:active .av {
		transform: scale(0.94);
	}
	.sender .caret {
		position: absolute;
		right: -3px;
		bottom: -3px;
		display: grid;
		place-items: center;
		width: 18px;
		height: 18px;
		border-radius: 50%;
		background: var(--surface);
		color: var(--text);
		box-shadow: 0 0 0 1.5px var(--line);
	}
	.card {
		flex: 1;
		min-width: 0;
		display: flex;
		flex-direction: column;
		border: 1px solid var(--line);
		border-radius: 20px;
		background: var(--surface);
		box-shadow: var(--shadow-1);
		transition: border-color 0.15s, box-shadow 0.3s;
	}
	.card:focus-within {
		border-color: color-mix(in srgb, var(--accent) 60%, var(--line));
		box-shadow: 0 0 0 3px color-mix(in srgb, var(--accent) 16%, transparent);
	}
	.card.glow {
		animation: glow 0.7s ease-out;
	}
	@keyframes glow {
		0% {
			box-shadow: 0 0 0 0 color-mix(in srgb, var(--accent) 55%, transparent);
			border-color: var(--accent);
		}
		45% {
			box-shadow: 0 0 0 6px color-mix(in srgb, var(--accent) 22%, transparent);
			border-color: var(--accent);
		}
	}
	.input {
		display: flex;
		padding: 2px 12px 0;
	}
	.tools {
		display: flex;
		align-items: center;
		gap: 4px;
		padding: 0 6px 6px 8px;
	}
	.pauses {
		display: flex;
		gap: 2px;
		padding: 2px;
		border-radius: 999px;
		background: var(--wall);
	}
	.pz {
		display: grid;
		place-items: center;
		min-width: 32px;
		height: 28px;
		padding: 0 6px;
		border-radius: 999px;
		border: 0;
		background: none;
		color: var(--text);
		cursor: pointer;
	}
	.pz:hover {
		background: var(--surface);
		box-shadow: var(--shadow-1);
	}
	.pz .dots {
		display: flex;
		gap: 3px;
	}
	.pz .dots i {
		width: 4.5px;
		height: 4.5px;
		border-radius: 50%;
		background: currentColor;
	}
	.tool {
		display: inline-flex;
		align-items: center;
		gap: 6px;
		height: 32px;
		padding: 0 10px;
		border-radius: 999px;
		border: 0;
		background: none;
		color: var(--text-2);
		font-size: 13px;
		font-weight: 500;
		cursor: pointer;
	}
	.tool.icon-only {
		width: 32px;
		padding: 0;
		justify-content: center;
	}
	.tool:hover,
	.tool.on {
		background: var(--hover);
		color: var(--text);
	}
	.sp {
		flex: 1;
	}
	.seed {
		display: inline-flex;
		align-items: center;
		gap: 6px;
		height: 32px;
		padding: 0 11px;
		border-radius: 999px;
		border: 1px solid var(--line);
		background: var(--surface);
		color: var(--text-2);
		font-size: 12.5px;
		cursor: pointer;
	}
	.seed.on {
		border-color: var(--accent);
		background: color-mix(in srgb, var(--accent) 12%, var(--surface));
		color: var(--accent-ink);
	}
	.mono {
		font-family: 'DM Mono', ui-monospace, monospace;
	}
	.send {
		display: inline-flex;
		align-items: center;
		gap: 7px;
		height: 36px;
		padding: 0 16px 0 13px;
		border-radius: 999px;
		border: 0;
		background: var(--primary);
		color: var(--on-primary);
		font-size: 14px;
		font-weight: 600;
		cursor: pointer;
		transition: transform 0.12s, opacity 0.15s;
	}
	.send:active {
		transform: scale(0.96);
	}
	.send:disabled {
		opacity: 0.3;
		cursor: default;
	}
	.send.stop {
		background: var(--error);
		color: #fff;
	}
	.help {
		display: flex;
		flex-wrap: wrap;
		gap: 14px;
		margin: 0 0 0 52px;
		min-height: 18px;
		font-size: 11.5px;
		color: var(--text-2);
	}
	.help kbd {
		font: 11px 'DM Mono', monospace;
		padding: 0 4px;
		border-radius: 4px;
		background: var(--hover);
		color: var(--text);
	}
	.help .bad {
		display: inline-flex;
		align-items: center;
		gap: 5px;
		color: var(--warn-ink);
		font-weight: 600;
	}
	.tips {
		width: 320px;
		padding: 14px 16px;
		background: var(--surface);
		border: 1px solid var(--line);
		border-radius: 16px;
		box-shadow: var(--shadow-2);
		color: var(--text);
	}
	.tips h3 {
		margin: 0 0 8px;
		font-size: 14px;
	}
	.tips ul {
		margin: 0 0 10px;
		padding-left: 18px;
		display: flex;
		flex-direction: column;
		gap: 6px;
		font-size: 13px;
		line-height: 1.45;
		color: var(--text-2);
	}
	.tips strong {
		color: var(--text);
		font-weight: 600;
	}
	.tips code {
		font: 11.5px 'DM Mono', monospace;
		padding: 1px 4px;
		border-radius: 4px;
		background: var(--hover);
		color: var(--text);
	}
	@media (max-width: 859px) {
		.composer-wrap {
			padding: 8px 8px calc(6px + env(safe-area-inset-bottom));
		}
		.tool .lbl,
		.send .lbl {
			display: none;
		}
		.tool {
			width: 32px;
			padding: 0;
			justify-content: center;
		}
		.send {
			width: 40px;
			padding: 0;
			justify-content: center;
		}
		.help {
			display: none;
		}
		.quick,
		.paste {
			left: 0;
			right: 0;
		}
		.sender,
		.sender .av {
			width: 36px;
			height: 36px;
		}
		.pz {
			min-width: 28px;
		}
		.seed {
			padding: 0 9px;
		}
		.inserting {
			margin-left: 44px;
		}
	}
	@media (prefers-reduced-motion: reduce) {
		.quick,
		.paste,
		.card.glow {
			animation: none;
		}
	}
</style>
