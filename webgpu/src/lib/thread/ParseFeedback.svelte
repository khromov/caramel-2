<!--
  What parseScript found: speakers with their voices (tap to switch, ⇄ to swap), line count and
  ≈ duration, warnings, and each unknown tone with "Use as custom" or "Pick a preset".
-->
<script lang="ts">
	import type { ParsedScript, Voice } from '../app/script';
	import { TONES } from '../app/tones';
	import Icon from './Icon.svelte';
	import ToneGlyph from './ToneGlyph.svelte';
	import { approx, estSeconds, flip, VOICE_LABEL, type ToneKey } from './util';

	interface Props {
		parsed: ParsedScript;
		mapping: Record<string, Voice>;
		fixes: Record<string, ToneKey>;
		/** Hide the speakers/count summary (the parse bar shows it already). */
		details?: boolean;
	}
	let { parsed, mapping = $bindable(), fixes = $bindable(), details = true }: Props = $props();

	const unknown = $derived([...new Set(parsed.lines.flatMap((l) => (l.tone.id === 'custom' ? [l.tone.text] : [])))]);
	const est = $derived(parsed.lines.reduce((a, l) => a + estSeconds(l.text), 0));
	const extra = $derived(
		parsed.speakers.length > 2
			? parsed.speakers.slice(2).map((sp) => `${parsed.speakers.length} speakers: ${sp.name} will use ${VOICE_LABEL[sp.voice]}'s voice (${sp.voice}).`)
			: []
	);
	const warnings = $derived([...extra, ...parsed.warnings.filter((w) => !/speakers found|^Custom tones/.test(w))]);

	function toggle(name: string, voice: Voice) {
		mapping = { ...mapping, [name]: flip(voice) };
	}
	function swapAll() {
		mapping = Object.fromEntries(parsed.speakers.map((sp) => [sp.name, flip(sp.voice)]));
	}
</script>

<div class="pf">
	{#if details}
		<div class="speakers" aria-label="Speakers and voices">
			{#each parsed.speakers as sp, i (sp.name)}
				{#if i === 1}
					<button class="swap" onclick={swapAll} aria-label="Swap voices" title="Swap voices"><Icon name="swap" size={16} /></button>
				{/if}
				<button
					class="sp {sp.voice}"
					onclick={() => toggle(sp.name, sp.voice)}
					aria-label="{sp.name} uses the {sp.voice} voice ({VOICE_LABEL[sp.voice]}). Switch"
					title="Switch {sp.name}'s voice"
				>
					<span class="av">{sp.name.slice(0, 1).toUpperCase()}</span>
					<span class="n">{sp.name}</span>
					<Icon name="chevR" size={12} />
					<span class="v">{VOICE_LABEL[sp.voice]}</span>
					<span class="c mono">{sp.lines}</span>
				</button>
			{/each}
			{#if !parsed.speakers.length}<span class="muted">No “Name:” lines yet</span>{/if}
		</div>
		<p class="count">
			<strong>{parsed.lines.length} {parsed.lines.length === 1 ? 'line' : 'lines'}</strong>
			<span class="mono">≈ {approx(est)}</span>
		</p>
	{/if}

	{#if unknown.length || warnings.length}
		<ul class="warns">
			{#each unknown as u (u)}
				<li class="tone-fix">
					<span class="wi"><Icon name="alert" size={15} /></span>
					<span class="msg">‘{u}’ isn't a preset tone.</span>
					<span class="acts">
						<button class="chip" aria-pressed={!fixes[u] || fixes[u] === 'custom'} onclick={() => (fixes = { ...fixes, [u]: 'custom' })}>
							<ToneGlyph id="custom" size={12} />Use as custom <em>experimental</em>
						</button>
						<label class="pick">
							<span class="sr">Pick a preset for {u}</span>
							<select
								value={fixes[u] && fixes[u] !== 'custom' ? fixes[u] : ''}
								onchange={(e) => (fixes = { ...fixes, [u]: ((e.currentTarget as HTMLSelectElement).value || 'custom') as ToneKey })}
							>
								<option value="">Pick a preset…</option>
								{#each TONES as t (t.id)}<option value={t.id}>{t.label}</option>{/each}
							</select>
						</label>
					</span>
				</li>
			{/each}
			{#each warnings as w (w)}
				<li><span class="wi"><Icon name="alert" size={15} /></span><span class="msg">{w}</span></li>
			{/each}
		</ul>
	{/if}
</div>

<style>
	.pf {
		display: flex;
		flex-direction: column;
		gap: 10px;
	}
	.speakers {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 6px;
	}
	.sp {
		display: inline-flex;
		align-items: center;
		gap: 6px;
		height: 32px;
		padding: 0 10px 0 4px;
		border-radius: 999px;
		border: 1px solid var(--line);
		background: var(--surface);
		color: var(--text);
		font-size: 13px;
		cursor: pointer;
	}
	.sp:hover {
		border-color: var(--text-3);
	}
	.sp .av {
		display: grid;
		place-items: center;
		width: 24px;
		height: 24px;
		border-radius: 50%;
		color: #fff;
		font-weight: 700;
		font-size: 12px;
	}
	.sp.female .av {
		background: var(--she-av);
	}
	.sp.male .av {
		background: var(--he-av);
	}
	.sp .n {
		font-weight: 600;
	}
	.sp :global(svg) {
		color: var(--text-3);
	}
	.sp.female .v {
		color: var(--she-ink);
		font-weight: 600;
	}
	.sp.male .v {
		color: var(--he-ink);
		font-weight: 600;
	}
	.sp .c {
		padding: 1px 6px;
		border-radius: 999px;
		background: var(--hover);
		font-size: 11px;
		color: var(--text-2);
	}
	.swap {
		display: grid;
		place-items: center;
		width: 30px;
		height: 30px;
		border-radius: 50%;
		border: 1px solid var(--line);
		background: var(--surface);
		color: var(--text-2);
		cursor: pointer;
	}
	.swap:hover {
		color: var(--text);
	}
	.count {
		display: flex;
		gap: 10px;
		align-items: baseline;
		margin: 0;
		font-size: 13px;
	}
	.mono {
		font-family: 'DM Mono', ui-monospace, monospace;
		color: var(--text-2);
	}
	.muted {
		color: var(--text-2);
		font-size: 13px;
	}
	.warns {
		margin: 0;
		padding: 0;
		list-style: none;
		display: flex;
		flex-direction: column;
		gap: 6px;
	}
	.warns li {
		display: flex;
		align-items: flex-start;
		gap: 8px;
		padding: 8px 10px;
		border-radius: 12px;
		background: color-mix(in srgb, var(--warn) 10%, var(--surface));
		font-size: 13px;
		line-height: 1.4;
	}
	.wi {
		color: var(--warn-ink);
		margin-top: 1px;
	}
	.tone-fix {
		flex-wrap: wrap;
	}
	.msg {
		flex: 1;
		min-width: 150px;
	}
	.acts {
		display: flex;
		flex-wrap: wrap;
		gap: 6px;
	}
	.chip {
		display: inline-flex;
		align-items: center;
		gap: 5px;
		height: 28px;
		padding: 0 10px;
		border-radius: 999px;
		border: 1px solid color-mix(in srgb, var(--t-custom) 45%, var(--line));
		background: var(--surface);
		color: var(--text);
		font-size: 12px;
		cursor: pointer;
	}
	.chip :global(.tg) {
		color: var(--t-custom);
	}
	.chip[aria-pressed='true'] {
		background: color-mix(in srgb, var(--t-custom) 14%, var(--surface));
		border: 1.5px solid var(--t-custom);
	}
	.chip em {
		font-style: normal;
		color: var(--teal-ink);
		font-weight: 600;
	}
	select {
		height: 28px;
		padding: 0 8px;
		border-radius: 999px;
		border: 1px solid var(--line);
		background: var(--surface);
		color: var(--text);
		font-size: 12px;
	}
	.sr {
		position: absolute;
		width: 1px;
		height: 1px;
		overflow: hidden;
		clip-path: inset(50%);
	}
</style>
