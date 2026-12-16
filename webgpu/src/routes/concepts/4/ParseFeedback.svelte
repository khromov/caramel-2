<!--
  Live feedback for a pasted script (parsing itself is the core's parseScript): speakers and their
  voices with a swap, line count, ≈ duration, unknown tones (use as custom / pick a preset), the
  more-than-two-speakers notice and the core's other warnings.
-->
<script lang="ts">
	import type { ParsedScript, Voice } from '../../../lib/app/script';
	import { TONES, type ToneId } from '../../../lib/app/tones';
	import { getCrate } from './crate.svelte';
	import { estConversation, TONE_COLORS, VOICE_LABEL } from './util';
	import Icon from './Icon.svelte';
	import Menu from './Menu.svelte';
	import ToneGlyph from './ToneGlyph.svelte';

	let {
		parsed,
		accepted,
		variant = 'strip',
		onswap,
		onvoice,
		onaccept,
		onpick
	}: {
		parsed: ParsedScript;
		accepted: string[];
		variant?: 'strip' | 'table';
		onswap: () => void;
		onvoice?: (name: string, v: Voice) => void;
		onaccept: (tone: string) => void;
		onpick: (tone: string, preset: ToneId) => void;
	} = $props();

	const crate = getCrate();
	const est = $derived(estConversation(parsed.lines, crate.studio.gapMs));
	const custom = $derived([...new Set(parsed.lines.flatMap((l) => (l.tone.id === 'custom' ? [l.tone.text.trim()] : [])))]);
	const unknown = $derived(custom.filter((t) => !accepted.includes(t)));
	const known = $derived(custom.filter((t) => accepted.includes(t)));
	const extra = $derived(parsed.speakers.slice(2));
	const others = $derived(parsed.warnings.filter((w) => !/^Custom tones|speakers found/.test(w)));
	const voiceWords = (v: Voice) => (v === 'female' ? 'the female voice (She)' : 'the male voice (He)');
</script>

<div class="pf {variant}" aria-live="polite">
	{#if variant === 'table'}
		<table class="map">
			<caption class="sr-only">Speakers and their voices</caption>
			<thead>
				<tr><th scope="col">Speaker</th><th scope="col">Lines</th><th scope="col">Voice</th></tr>
			</thead>
			<tbody>
				{#each parsed.speakers as s, i (s.name)}
					<tr>
						<th scope="row"><span class="who"><span class="dot" style="color:var(--{s.voice === 'female' ? 'she' : 'he'})"></span>{s.name}</span></th>
						<td class="mono">{s.lines}</td>
						<td>
							<div class="seg vs" role="radiogroup" aria-label="Voice for {s.name}">
								{#each ['female', 'male'] as const as v (v)}
									<button role="radio" aria-checked={s.voice === v} class={v} onclick={() => onvoice?.(s.name, v)}>{VOICE_LABEL[v]}</button>
								{/each}
							</div>
							{#if i >= 2}<span class="cyc">cycled</span>{/if}
						</td>
					</tr>
				{:else}
					<tr><td colspan="3" class="none">Speakers appear here as you type <code>Name:</code> lines.</td></tr>
				{/each}
			</tbody>
		</table>
		<div class="sum">
			<span class="mono">{parsed.lines.length} {parsed.lines.length === 1 ? 'line' : 'lines'} · ≈ {Math.round(est)} s</span>
			<button class="btn btn-ghost btn-sm" onclick={onswap} disabled={parsed.speakers.length < 2}><Icon name="swap" size={16} /> Swap voices</button>
		</div>
	{:else}
		<div class="row">
			{#each parsed.speakers as s (s.name)}
				<span class="pill {s.voice}"><b>{s.name}</b> <Icon name="chevronRight" size={14} /> {VOICE_LABEL[s.voice]}</span>
			{/each}
			{#if parsed.speakers.length >= 2}
				<button class="btn btn-ghost btn-sm" onclick={onswap}><Icon name="swap" size={16} /> Swap</button>
			{/if}
			<span class="mono count">{parsed.lines.length} {parsed.lines.length === 1 ? 'line' : 'lines'} · ≈ {Math.round(est)} s</span>
		</div>
	{/if}

	{#if unknown.length || known.length || extra.length || others.length}
		<ul class="warns">
			{#each unknown as t (t)}
				<li class="warn">
					<Icon name="alert" size={16} />
					<span>“{t}” isn't a preset tone.</span>
					<span class="acts">
						<button class="btn btn-ghost btn-sm" onclick={() => onaccept(t)}>Use as custom <span class="exp">Exp</span></button>
						<Menu label="Pick a preset for “{t}”" cls="btn btn-ghost btn-sm" align="start">
							{#snippet trigger()}Pick a preset <Icon name="chevronDown" size={14} />{/snippet}
							{#snippet children(close)}
								{#each TONES as p (p.id)}
									<button
										class="menu-item"
										role="menuitem"
										onclick={() => {
											onpick(t, p.id);
											close();
										}}><span style="color:{TONE_COLORS[p.id]}"><ToneGlyph id={p.id} /></span>{p.label}</button
									>
								{/each}
							{/snippet}
						</Menu>
					</span>
				</li>
			{/each}
			{#each known as t (t)}
				<li class="ok"><Icon name="check" size={16} /><span>“{t}” will be sent as a custom tone</span> <span class="exp" title="Custom tones are experimental">Experimental</span></li>
			{/each}
			{#if extra.length}
				<li class="warn">
					<Icon name="alert" size={16} />
					<span>{parsed.speakers.length} speakers: {extra.map((s) => `${s.name} will use ${voiceWords(s.voice)}`).join('; ')}. There are two voices, so extra speakers take turns.</span>
				</li>
			{/if}
			{#each others as w (w)}
				<li class="info"><Icon name="info" size={16} /><span>{w}</span></li>
			{/each}
		</ul>
	{/if}
</div>

<style>
	.pf {
		display: grid;
		gap: 10px;
	}
	.row {
		display: flex;
		align-items: center;
		flex-wrap: wrap;
		gap: 8px;
	}
	.pill {
		display: inline-flex;
		align-items: center;
		gap: 4px;
		height: 32px;
		padding: 0 12px;
		border-radius: 999px;
		font-size: 13px;
		background: var(--surface-2);
		box-shadow: inset 0 0 0 1.5px currentColor;
	}
	.pill b {
		color: var(--text);
		font-weight: 600;
	}
	.pill.female {
		color: var(--she);
	}
	.pill.male {
		color: var(--he);
	}
	.count {
		margin-left: auto;
		color: var(--text-2);
		font-size: 12.5px;
	}
	.warns {
		list-style: none;
		margin: 0;
		padding: 0;
		display: grid;
		gap: 6px;
	}
	.warns li {
		display: flex;
		align-items: center;
		flex-wrap: wrap;
		gap: 6px 10px;
		padding: 8px 10px;
		border-radius: 10px;
		font-size: 13px;
		line-height: 1.4;
	}
	.warns li > :global(svg) {
		flex: none;
	}
	.warn {
		background: color-mix(in srgb, var(--warning) 13%, transparent);
		color: var(--text);
	}
	.warn > :global(svg) {
		color: var(--warning);
	}
	.ok {
		background: var(--surface-2);
	}
	.ok > :global(svg) {
		color: var(--ok);
	}
	.info {
		color: var(--text-2);
		background: var(--surface-2);
	}
	.acts {
		display: inline-flex;
		gap: 6px;
		margin-left: auto;
	}
	.acts .exp {
		height: 16px;
		font-size: 9.5px;
	}
	.map {
		width: 100%;
		border-collapse: collapse;
		font-size: 13.5px;
	}
	.map th,
	.map td {
		text-align: left;
		padding: 7px 8px;
		border-bottom: 1px solid var(--line);
	}
	.map thead th {
		font: 600 11px/1 var(--font-ui);
		letter-spacing: 0.08em;
		text-transform: uppercase;
		color: var(--text-2);
	}
	.map tbody th {
		font-weight: 600;
	}
	.who {
		display: inline-flex;
		align-items: center;
		gap: 8px;
	}
	.vs button {
		height: 26px;
		padding: 0 12px;
	}
	.vs button.female[aria-checked='true'] {
		background: var(--she);
		color: var(--on-voice);
	}
	.vs button.male[aria-checked='true'] {
		background: var(--he);
		color: var(--on-voice);
	}
	.cyc {
		margin-left: 8px;
		font-size: 11.5px;
		color: var(--warning);
	}
	.none {
		color: var(--text-2);
	}
	.none code {
		font: 12px var(--font-mono);
	}
	.sum {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 10px;
		color: var(--text-2);
		font-size: 12.5px;
	}
</style>
