<!--
  ≡ Script: the whole thread as one plain-text editor (formatScript), parsed live (parseScript).
  A sticky parse bar shows lines, speakers → voices (swap), and warnings. Done flips back to
  bubbles; unchanged lines keep their takes. Library chats open read-only.
-->
<script lang="ts">
	import { formatScript, parseScript, type Voice } from '../app/script';
	import type { Chat, ThreadApp } from './thread.svelte';
	import TagArea from './TagArea.svelte';
	import ParseFeedback from './ParseFeedback.svelte';
	import Icon from './Icon.svelte';
	import { applyToneFixes, approx, estSeconds, flip, VOICE_LABEL, type ToneKey } from './util';

	let { app, chat, ondone, autofocus = false }: { app: ThreadApp; chat: Chat; ondone: () => void; autofocus?: boolean } = $props();

	const readonly = $derived(chat.kind === 'library');
	function initial() {
		return formatScript(chat.bubbles.map((b) => ({ ...b.line(), name: chat.nameOf(b) })));
	}
	function initialMapping(): Record<string, Voice> {
		const m: Record<string, Voice> = { [chat.names.female]: 'female', [chat.names.male]: 'male' };
		for (const b of chat.bubbles) m[chat.nameOf(b)] = b.speaker;
		return m;
	}
	let text = $state(initial());
	let mapping = $state(initialMapping());
	let fixes = $state<Record<string, ToneKey>>({});
	let open = $state(false);
	let area: TagArea | undefined = $state();

	const parsed = $derived(parseScript(text, mapping));
	const voices = $derived(Object.fromEntries(parsed.speakers.map((sp) => [sp.name.toLowerCase(), sp.voice])));
	const unknown = $derived(new Set(parsed.lines.flatMap((l) => (l.tone.id === 'custom' ? [l.tone.text] : []))).size);
	const warnCount = $derived(unknown + parsed.warnings.filter((w) => !/^Custom tones/.test(w)).length);
	const est = $derived(parsed.lines.reduce((a, l) => a + estSeconds(l.text), 0));

	$effect(() => {
		if (autofocus) requestAnimationFrame(() => area?.focus(true));
	});

	function done() {
		if (!readonly) app.applyScript(chat, applyToneFixes(parsed.lines, fixes), parsed.speakers);
		ondone();
	}
	function swap() {
		mapping = Object.fromEntries(parsed.speakers.map((sp) => [sp.name, flip(sp.voice)]));
	}
</script>

<div class="sv">
	<div class="sheet">
		<p class="hint">
			{#if readonly}
				Library script (read-only). <strong>Use this</strong> to edit a copy.
			{:else}
				One line per turn: <code>Name (tone): text</code>. A line without a name continues the previous one. <kbd>⌘↵</kbd> Done.
			{/if}
		</p>
		<div class="editor">
			<TagArea
				bind:this={area}
				bind:value={text}
				label="Script"
				script
				fill
				{voices}
				{readonly}
				placeholder={'Anna: Wait, hold on... you actually got the apartment?\nBen (happy): I did. <p:500> I, um... I still can\'t believe it.'}
				onkeydown={(e) => {
					if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
						e.preventDefault();
						e.stopPropagation();
						done();
					}
				}}
			/>
		</div>
	</div>

	<div class="parsebar" class:open>
		{#if open}
			<div class="drawer">
				<ParseFeedback {parsed} bind:mapping bind:fixes />
			</div>
		{/if}
		<div class="bar">
			<button class="sum" aria-expanded={open} onclick={() => (open = !open)}>
				<strong>{parsed.lines.length} lines</strong>
				<span class="mono">≈ {approx(est)}</span>
				<span class="spk">
					{#each parsed.speakers.slice(0, 2) as sp, i (sp.name)}
						{#if i === 1}<span class="arrow">⇄</span>{/if}
						<span class={sp.voice}>{sp.name}→{VOICE_LABEL[sp.voice]}</span>
					{/each}
					{#if parsed.speakers.length > 2}<span class="more">+{parsed.speakers.length - 2}</span>{/if}
				</span>
				{#if warnCount}<span class="warn"><Icon name="alert" size={14} />{warnCount} {warnCount === 1 ? 'warning' : 'warnings'}</span>{/if}
				<Icon name="chevD" size={14} />
			</button>
			{#if parsed.speakers.length >= 2 && !readonly}
				<button class="ico" aria-label="Swap voices" title="Swap voices" onclick={swap}><Icon name="swap" size={16} /></button>
			{/if}
			<button class="done" onclick={done}>{readonly ? 'Close' : 'Done'}</button>
		</div>
	</div>
</div>

<style>
	.sv {
		display: flex;
		flex-direction: column;
		height: 100%;
		min-height: 0;
		background: var(--surface);
	}
	.sheet {
		flex: 1;
		min-height: 0;
		display: flex;
		flex-direction: column;
		width: 100%;
		max-width: 760px;
		margin: 0 auto;
		padding: 16px 24px 0;
		box-sizing: border-box;
	}
	.hint {
		margin: 0 0 8px;
		font-size: 12.5px;
		color: var(--text-2);
	}
	.hint code,
	.hint kbd {
		font: 12px 'DM Mono', monospace;
		padding: 1px 5px;
		border-radius: 5px;
		background: var(--hover);
		color: var(--text);
	}
	.editor {
		flex: 1;
		min-height: 0;
		display: flex;
		--ta-size: 15px;
		--ta-lh: 26px;
		--pad-x: 2px;
		--pad-y: 6px;
	}
	.parsebar {
		position: sticky;
		bottom: 0;
		border-top: 1px solid var(--line);
		background: var(--sidebar);
	}
	.drawer {
		max-height: 42vh;
		overflow-y: auto;
		padding: 14px 16px 4px;
		max-width: 760px;
		margin: 0 auto;
	}
	.bar {
		display: flex;
		align-items: center;
		gap: 8px;
		padding: 8px 12px;
		max-width: 784px;
		margin: 0 auto;
	}
	.sum {
		flex: 1;
		min-width: 0;
		display: flex;
		align-items: center;
		gap: 10px;
		height: 36px;
		padding: 0 12px;
		border: 1px solid var(--line);
		border-radius: 999px;
		background: var(--surface);
		color: var(--text);
		font-size: 13px;
		text-align: left;
		cursor: pointer;
		overflow: hidden;
		white-space: nowrap;
	}
	.sum .mono {
		font-family: 'DM Mono', monospace;
		color: var(--text-2);
		font-size: 12px;
	}
	.spk {
		display: inline-flex;
		gap: 6px;
		overflow: hidden;
		text-overflow: ellipsis;
	}
	.spk .female {
		color: var(--she-ink);
		font-weight: 600;
	}
	.spk .male {
		color: var(--he-ink);
		font-weight: 600;
	}
	.spk .arrow,
	.spk .more {
		color: var(--text-2);
	}
	.warn {
		display: inline-flex;
		align-items: center;
		gap: 4px;
		color: var(--warn-ink);
		font-weight: 600;
		margin-left: auto;
	}
	.sum > :global(svg:last-child) {
		flex: none;
		color: var(--text-2);
		transition: transform 0.15s;
	}
	.open .sum > :global(svg:last-child) {
		transform: rotate(180deg);
	}
	.ico {
		display: grid;
		place-items: center;
		width: 36px;
		height: 36px;
		border-radius: 50%;
		border: 1px solid var(--line);
		background: var(--surface);
		color: var(--text-2);
		cursor: pointer;
	}
	.done {
		height: 36px;
		padding: 0 18px;
		border-radius: 999px;
		border: 0;
		background: var(--primary);
		color: var(--on-primary);
		font-size: 14px;
		font-weight: 600;
		cursor: pointer;
	}
	@media (max-width: 859px) {
		.sheet {
			padding: 12px 14px 0;
		}
		.spk {
			display: none;
		}
	}
</style>
