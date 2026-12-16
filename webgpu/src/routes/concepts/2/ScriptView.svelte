<!--
  Script view: the session as text ("Name (tone): line"). A code-editor-like textarea with line
  numbers, coloured speakers, pause chips, a squiggle on unknown tones and a render-state
  gutter, next to the Parse panel (speaker → voice mapping, counts, warnings). Text and clips
  are two views of one model: edits re-parse after 300 ms, clip edits rewrite the text.
-->
<script lang="ts">
	import { onDestroy, onMount, untrack } from 'svelte';
	import { parseScript, type Voice } from '../../../lib/app/script';
	import { TONES, isPreset } from '../../../lib/app/tones';
	import type { Booth, ClipState, Session } from './booth.svelte';
	import Icon from './Icon.svelte';
	import { MOD, VOICE_COLOR, VOICE_LABEL, estimateSeconds, hasBadPause, hasDigits, otherVoice, tokenize, TONE_COLOR } from './ui';

	let { booth, session, compact = false }: { booth: Booth; session: Session; compact?: boolean } = $props();
	const uid = $props.id();

	const EXAMPLE = `Anna: Wait, hold on... you actually got the apartment?
Ben (happy): I did. <p:500> I, um... I still can't believe it.
  And honestly? The rent is fine.
Anna [grumpy]: Fine? Fine how?
Ben (thinking): Well... <p:200> fine like, I can still afford pizza.
Carl (shout): Are you two coming or not?`;

	let timer: ReturnType<typeof setTimeout> | null = null;
	function flush() {
		if (timer) clearTimeout(timer);
		timer = null;
		session.applyScript(session.script);
	}
	function oninput() {
		if (timer) clearTimeout(timer);
		timer = setTimeout(flush, 300);
	}
	onMount(() => untrack(() => session.syncScript()));
	onDestroy(() => timer && flush());

	// Clip edits made elsewhere (inspector, lanes) rewrite the text.
	$effect(() => {
		for (const c of session.clips) void (c.text + c.speaker + c.name + JSON.stringify(c.tone));
		if (!timer) untrack(() => session.syncScript());
	});

	const parsed = $derived(parseScript(session.script, session.mapping));
	const voiceOf = $derived(new Map(parsed.speakers.map((s) => [s.name.toLowerCase(), s.voice])));

	// Display split of a "Name (tone): text" line (parsing itself is the core's).
	const HEAD = /^(\s*(?:[-*•]\s+|\d+[.)]\s+)?)([^:()[\]\n]{1,32}?)(\s*)(?:([([])(\s*)([^)\]\n]{1,80}?)(\s*)([)\]]))?(\s*:)(.*)$/;
	type Row = {
		raw: string;
		head: boolean;
		parts: string[] | null;
		voice: Voice | null;
		line: number | null;
		cont: string | null;
	};
	const rows = $derived.by<Row[]>(() => {
		const out: Row[] = [];
		const groups: { text: string; rows: number[]; name: string | null }[] = [];
		for (const raw of session.script.split('\n')) {
			const one = parseScript(raw);
			const blank = !one.lines.length && !one.speakers.length;
			const head = one.speakers.length > 0;
			const k = out.length;
			if (blank) {
				out.push({ raw, head: false, parts: null, voice: null, line: null, cont: null });
				continue;
			}
			if (head) {
				const m = HEAD.exec(raw);
				const name = one.speakers[0].name;
				groups.push({ text: one.lines[0]?.text ?? '', rows: [k], name });
				out.push({ raw, head, parts: m ? m.slice(1).map((x) => x ?? '') : null, voice: voiceOf.get(name.toLowerCase()) ?? one.speakers[0].voice, line: null, cont: null });
			} else if (groups.length) {
				const g = groups[groups.length - 1];
				g.text += ` ${raw.trim()}`;
				g.rows.push(k);
				out.push({ raw, head, parts: null, voice: null, line: null, cont: g.name ?? 'the line above' });
			} else {
				groups.push({ text: raw, rows: [k], name: null });
				out.push({ raw, head, parts: null, voice: 'female', line: null, cont: null });
			}
		}
		let n = 0;
		for (const g of groups) {
			if (!g.text.trim()) continue;
			for (const r of g.rows) out[r].line = n;
			n++;
		}
		return out;
	});

	const accepted = $derived(new Set(session.acceptedTones.map((t) => t.toLowerCase())));
	const unknownTones = $derived([...new Set(parsed.lines.filter((l) => l.tone.id === 'custom').map((l) => (l.tone.id === 'custom' ? l.tone.text : '')))]);
	// The core's digit check also counts pause tags (<p:500>), so numbers are checked here instead.
	const otherWarnings = $derived([
		...parsed.warnings.filter((w) => !w.startsWith('Custom tones') && !w.includes('speakers found') && !w.startsWith('Numbers')),
		...(parsed.lines.some((l) => hasDigits(l.text)) ? ['Numbers work best written out as words.'] : []),
		...(parsed.lines.some((l) => hasBadPause(l.text)) ? ['Pauses are 200, 500 or 900 ms.'] : [])
	]);
	const duration = $derived(parsed.lines.reduce((a, l) => a + estimateSeconds(l.text), 0) + (Math.max(0, parsed.lines.length - 1) * booth.studio.gapMs) / 1000);

	function toneClass(t: string): string {
		const k = t.trim().toLowerCase();
		if (isPreset(k) || TONES.some((p) => p.label.toLowerCase() === k)) return 'tone';
		return accepted.has(k) ? 'tone custom' : 'tone unknown';
	}
	function toneColor(t: string): string | undefined {
		const k = t.trim().toLowerCase();
		return isPreset(k) ? TONE_COLOR[k] : undefined;
	}

	const glyph: Partial<Record<ClipState, string>> = { idle: 'idle', empty: 'idle', queued: 'queued', rendering: 'rendering', streamed: 'done', done: 'done', stale: 'stale', interrupted: 'interrupted' };
	function rowState(r: Row): string | null {
		if (!r.head && r.voice === null) return null;
		if (r.line === null) return null;
		if (rows.findIndex((x) => x.line === r.line) !== rows.indexOf(r)) return null;
		const c = session.clips[r.line];
		return c ? (glyph[booth.clipState(c)] ?? null) : null;
	}

	function setVoice(name: string, v: Voice) {
		session.mapping = { ...session.mapping, [name]: v };
		flush();
	}
	function swap() {
		session.mapping = Object.fromEntries(parsed.speakers.map((s) => [s.name, otherVoice(s.voice)]));
		flush();
		booth.say(`Swapped voices: ${parsed.speakers.map((s) => `${s.name} ${VOICE_LABEL[s.voice]}`).join(', ')}.`);
	}
	function acceptTone(t: string) {
		session.acceptedTones = [...session.acceptedTones, t];
		booth.say(`“${t}” will be used as a custom tone (experimental).`);
	}
	function replaceTone(t: string, preset: string) {
		const esc = t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
		session.script = session.script.replace(new RegExp(`([(\\[])\\s*${esc}\\s*([)\\]])`, 'g'), `$1${preset}$2`);
		flush();
		booth.say(`Replaced “${t}” with ${preset}.`);
	}

	let ta: HTMLTextAreaElement | undefined = $state();
	function followCaret() {
		if (!ta) return;
		const row = ta.value.slice(0, ta.selectionStart).split('\n').length - 1;
		const line = rows[row]?.line;
		if (line === null || line === undefined) return;
		const c = session.clips[line];
		if (c && session.selectedId !== c.id) session.selectedId = c.id;
	}
	function useExample() {
		session.script = EXAMPLE;
		session.mapping = {};
		flush();
		booth.say(`Example script inserted: ${session.clips.length} lines.`);
	}
</script>

{#snippet text(str: string)}{#each tokenize(str) as t, i (i)}{#if t.kind === 'text'}{t.text}{:else if t.kind === 'pause'}<span class="pz"><span class="raw">{t.text}</span><span class="chip">{t.dots} {t.label.replace(' s', 's')}</span></span>{:else}<span class="bad">{t.text}</span>{/if}{/each}{/snippet}

<div class="sv" class:compact>
	<section class="ed" aria-label="Script editor">
		<header class="edh">
			<span class="k">Script</span>
			<span class="fmt"><code>Name (tone): line</code> · a line without a name continues the one above · <code>&lt;p:500&gt;</code> pauses</span>
			{#if !session.script.trim()}<button type="button" class="btn sm" onclick={useExample}><Icon name="script" size={14} />Insert example</button>{/if}
		</header>
		<div class="scroll">
			<div class="inner">
				<div class="mirror" aria-hidden="true">
					{#each rows as r, k (k)}
						{@const st = rowState(r)}
						<div class="row" class:dim={r.line === null && r.raw.trim() !== ''}><span class="ln" class:cont={!!r.cont}>{#if r.cont}<span class="arrow" title="continues {r.cont}">↳</span>{/if}{k + 1}</span>{#if st}<span class="st {st}"></span>{/if}{#if r.head && r.parts}<span class="name" style:color={r.voice ? VOICE_COLOR[r.voice] : undefined}>{r.parts[0]}{r.parts[1]}</span>{r.parts[2]}{#if r.parts[3]}<span class="punct">{r.parts[3]}{r.parts[4]}</span><span class={toneClass(r.parts[5])} style:color={toneColor(r.parts[5])}>{r.parts[5]}</span><span class="punct">{r.parts[6]}{r.parts[7]}</span>{/if}<span class="punct">{r.parts[8]}</span>{@render text(r.parts[9])}{:else}{@render text(r.raw)}{/if}{'\u200b'}</div>
					{/each}
				</div>
				<textarea
					bind:this={ta}
					bind:value={session.script}
					id="{uid}-script"
					aria-label="Conversation script. One line per speaker: Name (tone): text"
					aria-describedby="{uid}-parse"
					placeholder={'Anna: Wait, hold on... you actually got the apartment?\nBen (happy): I did. <p:500> I, um... I still can\'t believe it.'}
					spellcheck="false"
					{oninput}
					onclick={followCaret}
					onkeyup={followCaret}
					onblur={() => timer && flush()}
				></textarea>
			</div>
		</div>
	</section>

	<aside class="parse" id="{uid}-parse" aria-label="Parse" aria-live="polite">
		<h3>Parse</h3>
		<div class="blk">
			<div class="bh">
				<span class="k">Speakers</span>
				<button type="button" class="btn sm" disabled={parsed.speakers.length < 2} onclick={swap} data-tip="Swap which speaker uses which voice"><Icon name="swap" size={14} />Swap</button>
			</div>
			{#if !parsed.speakers.length}
				<p class="none">No <code>Name:</code> lines yet. Text without a name uses the SHE lane.</p>
			{/if}
			<ul class="map">
				{#each parsed.speakers as s, i (s.name)}
					<li>
						<span class="who" style:color={VOICE_COLOR[s.voice]} title={s.name}>{s.name}</span>
						<Icon name="right" size={12} />
						<span class="seg mini" role="group" aria-label="Voice for {s.name}">
							{#each ['female', 'male'] as const as v (v)}
								<button type="button" class={v === 'female' ? 'she' : 'he'} aria-pressed={s.voice === v} onclick={() => setVoice(s.name, v)}>{VOICE_LABEL[v]}</button>
							{/each}
						</span>
						<span class="cnt">{s.lines}</span>
						{#if i >= 2}<span class="cyc" data-tip="Lanes hold two voices, so extra speakers alternate">cycled</span>{/if}
					</li>
				{/each}
			</ul>
		</div>
		<div class="blk stats">
			<span><b>{parsed.lines.length}</b> line{parsed.lines.length === 1 ? '' : 's'}</span>
			<span>≈ <b>{Math.round(duration)}</b> s</span>
			<span><b>{parsed.speakers.length}</b> speaker{parsed.speakers.length === 1 ? '' : 's'}</span>
		</div>
		{#if parsed.speakers.length > 2 || unknownTones.length || otherWarnings.length}
			<div class="blk">
				<span class="k">Warnings</span>
				<ul class="warns">
					{#each parsed.speakers.slice(2) as s (s.name)}
						<li><Icon name="warn" size={12} /><span>{parsed.speakers.length} speakers: <b>{s.name}</b> → {VOICE_LABEL[s.voice]} (cycled). Lanes hold two voices.</span></li>
					{/each}
					{#each unknownTones as t (t)}
						{#if accepted.has(t.toLowerCase())}
							<li class="ok"><Icon name="check" size={12} /><span>“{t}” is a custom tone <span class="exp" data-tip="Experimental: free-text tones may or may not work">EXP</span></span></li>
						{:else}
							<li>
								<Icon name="warn" size={12} />
								<span>“<b>{t}</b>” is not a preset tone.
									<span class="fix">
										<button type="button" class="btn sm" onclick={() => acceptTone(t)}>Use as custom tone (experimental)</button>
										<select class="pick" aria-label="Pick a preset tone instead of {t}" onchange={(e) => replaceTone(t, e.currentTarget.value)}>
											<option value="" selected disabled>Pick a preset…</option>
											{#each TONES as p (p.id)}<option value={p.id}>{p.id}</option>{/each}
										</select>
									</span>
								</span>
							</li>
						{/if}
					{/each}
					{#each otherWarnings as w (w)}
						<li><Icon name="info" size={12} /><span>{w}</span></li>
					{/each}
				</ul>
			</div>
		{/if}
		<div class="go">
{#if session.pendingClips.length || !session.clips.length}
				<button type="button" class="btn primary" disabled={!booth.canRender || !session.pendingClips.length} onclick={() => booth.renderPending(session)}>
					<Icon name="record" size={12} />Render {session.pendingClips.length} line{session.pendingClips.length === 1 ? '' : 's'}
				</button>
			{:else}
				<button type="button" class="btn" disabled={!booth.canRender} onclick={() => booth.renderAll(session)}><Icon name="take" size={14} />Render all again</button>
				<button type="button" class="btn" onclick={() => booth.playSession(session)}><Icon name={booth.mixPlaying ? 'stop' : 'play'} size={12} />{booth.mixPlaying ? 'Stop' : 'Play'}</button>
			{/if}
			{#if session.pendingClips.length}<span class="kb">{MOD}⇧↵ renders all</span>{/if}
		</div>
	</aside>
</div>

<style>
	.sv {
		display: flex;
		flex: 1;
		min-height: 0;
		background: var(--bg);
	}
	.ed {
		display: flex;
		flex-direction: column;
		flex: 1;
		min-width: 0;
	}
	.edh {
		display: flex;
		align-items: center;
		gap: 12px;
		height: 32px;
		padding: 0 12px;
		border-bottom: 1px solid var(--line);
		font-size: 12px;
		color: var(--text-2);
		white-space: nowrap;
		overflow: hidden;
	}
	.ed:focus-within .edh {
		box-shadow: inset 0 -2px 0 var(--amber);
	}
	.edh .btn {
		margin-left: auto;
	}
	.fmt {
		overflow: hidden;
		text-overflow: ellipsis;
	}
	.k {
		font: 600 10px/1 var(--sans);
		letter-spacing: 0.08em;
		text-transform: uppercase;
		color: var(--text-2);
	}
	code {
		font: 12px var(--mono);
		color: var(--text);
	}
	.scroll {
		flex: 1;
		min-height: 0;
		overflow-y: auto;
		scrollbar-width: thin;
		scrollbar-color: var(--line-2) transparent;
	}
	.inner {
		position: relative;
		min-height: 100%;
	}
	.mirror,
	textarea {
		font: 400 14px/22px var(--mono);
		padding: 10px 34px 24px 56px;
		margin: 0;
		border: 0;
		white-space: pre-wrap;
		overflow-wrap: anywhere;
		tab-size: 2;
		box-sizing: border-box;
		width: 100%;
		letter-spacing: 0;
	}
	.mirror {
		color: var(--text);
		pointer-events: none;
	}
	textarea {
		position: absolute;
		inset: 0;
		height: 100%;
		resize: none;
		overflow: hidden;
		background: transparent;
		color: transparent;
		caret-color: var(--amber);
		outline: none;
	}
	textarea::placeholder {
		color: var(--text-3);
	}
	textarea::selection {
		background: rgb(245 184 61 / 0.3);
		color: transparent;
	}
	.row {
		position: relative;
		min-height: 22px;
	}
	.row.dim {
		color: var(--text-2);
	}
	.ln {
		position: absolute;
		left: -50px;
		width: 38px;
		text-align: right;
		font: 400 12px/22px var(--mono);
		color: var(--text-3);
		user-select: none;
	}
	.ln.cont {
		color: var(--text-3);
	}
	.arrow {
		margin-right: 4px;
		color: var(--text-2);
	}
	.st {
		position: absolute;
		right: -26px;
		top: 6px;
		width: 10px;
		height: 10px;
		border-radius: 50%;
		border: 1.5px solid var(--text-3);
		box-sizing: border-box;
	}
	.st.queued {
		border-style: dashed;
	}
	.st.rendering {
		border-color: var(--amber);
		background: conic-gradient(var(--amber) 0 50%, transparent 50% 100%);
		animation: spin 1s linear infinite;
	}
	.st.done {
		border-color: var(--ok);
		background: var(--ok);
	}
	.st.stale {
		border-color: var(--warn);
		background: conic-gradient(var(--warn) 0 50%, transparent 50%);
	}
	.st.interrupted {
		border-color: var(--danger);
		background: var(--danger);
		border-radius: 2px;
	}
	.name {
		font-weight: 600;
	}
	.punct {
		color: var(--text-3);
	}
	.tone {
		color: var(--text-2);
	}
	.tone.custom {
		color: var(--t-custom);
	}
	.tone.unknown {
		color: var(--warn);
		text-decoration: underline wavy var(--warn);
		text-underline-offset: 4px;
	}
	.pz {
		position: relative;
	}
	.raw {
		color: transparent;
	}
	.chip {
		position: absolute;
		top: 1px;
		height: 16px;
		left: 0;
		right: 0;
		display: flex;
		align-items: center;
		justify-content: center;
		border-radius: 3px;
		background: rgb(245 184 61 / 0.16);
		box-shadow: inset 0 0 0 1px rgb(245 184 61 / 0.45);
		color: var(--amber);
		font: 600 10.5px/1 var(--mono);
		white-space: nowrap;
	}
	.bad {
		color: var(--warn);
		text-decoration: underline wavy var(--warn);
		text-underline-offset: 4px;
	}

	.parse {
		flex: none;
		width: 300px;
		border-left: 1px solid var(--line);
		background: var(--panel);
		overflow-y: auto;
		padding: 10px 14px 14px;
		display: flex;
		flex-direction: column;
		gap: 12px;
		scrollbar-width: thin;
	}
	h3 {
		margin: 0;
		font: 600 11px/1 var(--sans);
		letter-spacing: 0.08em;
		text-transform: uppercase;
		color: var(--text);
	}
	.blk {
		display: flex;
		flex-direction: column;
		gap: 6px;
	}
	.bh {
		display: flex;
		align-items: center;
		justify-content: space-between;
	}
	.none {
		margin: 0;
		font-size: 12px;
		color: var(--text-2);
	}
	.map {
		list-style: none;
		margin: 0;
		padding: 0;
		display: flex;
		flex-direction: column;
		gap: 4px;
	}
	.map li {
		display: flex;
		align-items: center;
		gap: 8px;
		height: 30px;
		padding: 0 6px 0 8px;
		background: var(--bg);
		border: 1px solid var(--line);
		border-radius: 4px;
		color: var(--text-3);
	}
	.who {
		flex: 1;
		min-width: 0;
		font: 600 13px var(--sans);
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.seg {
		display: inline-flex;
		border: 1px solid var(--line);
		border-radius: 4px;
		overflow: hidden;
	}
	.seg button {
		height: 22px;
		padding: 0 8px;
		border: 0;
		background: var(--panel);
		color: var(--text-2);
		font: 700 11px/1 var(--mono);
		cursor: pointer;
	}
	.seg button + button {
		border-left: 1px solid var(--line);
	}
	.seg .she[aria-pressed='true'] {
		background: color-mix(in srgb, var(--she) 24%, transparent);
		color: var(--she);
	}
	.seg .he[aria-pressed='true'] {
		background: color-mix(in srgb, var(--he) 24%, transparent);
		color: var(--he);
	}
	.cnt {
		font: 500 11px var(--mono);
		color: var(--text-2);
		min-width: 14px;
		text-align: right;
	}
	.cyc {
		font: 600 9px/1 var(--mono);
		text-transform: uppercase;
		color: var(--warn);
	}
	.stats {
		flex-direction: row;
		gap: 14px;
		padding: 8px 10px;
		background: var(--bg);
		border: 1px solid var(--line);
		border-radius: 4px;
		font-size: 12px;
		color: var(--text-2);
	}
	.stats b {
		font: 600 14px var(--mono);
		color: var(--text);
	}
	.warns {
		list-style: none;
		margin: 0;
		padding: 0;
		display: flex;
		flex-direction: column;
		gap: 6px;
	}
	.warns li {
		display: flex;
		gap: 7px;
		align-items: flex-start;
		font-size: 12px;
		line-height: 1.45;
		color: var(--text);
		padding: 7px 8px;
		border-radius: 4px;
		background: rgb(251 191 36 / 0.07);
		border: 1px solid rgb(251 191 36 / 0.22);
	}
	.warns li > :global(svg) {
		margin-top: 2px;
		color: var(--warn);
	}
	.warns li.ok {
		background: rgb(232 121 249 / 0.07);
		border-color: rgb(232 121 249 / 0.25);
	}
	.warns li.ok > :global(svg) {
		color: var(--t-custom);
	}
	.fix {
		display: flex;
		flex-wrap: wrap;
		gap: 4px;
		margin-top: 6px;
	}
	.pick {
		height: 24px;
		border: 1px solid var(--line-2);
		border-radius: 4px;
		background: var(--panel-2);
		color: var(--text);
		font: 500 12px var(--sans);
		padding: 0 4px;
	}
	.exp {
		font: 700 9px/1 var(--mono);
		letter-spacing: 0.06em;
		color: var(--bg);
		background: var(--t-custom);
		padding: 2px 4px;
		border-radius: 2px;
		vertical-align: 1px;
	}
	.go {
		margin-top: auto;
		display: flex;
		align-items: center;
		gap: 10px;
		padding-top: 4px;
	}
	.kb {
		font: 11px var(--mono);
		color: var(--text-3);
	}
	@keyframes spin {
		to {
			transform: rotate(360deg);
		}
	}

	.compact {
		flex-direction: column;
	}
	.compact .ed {
		flex: none;
	}
	.compact .scroll {
		max-height: none;
		overflow: visible;
	}
	.compact .mirror,
	.compact textarea {
		font-size: 13px;
		line-height: 21px;
		padding: 10px 28px 16px 40px;
	}
	.compact .ln {
		left: -36px;
		width: 28px;
		font-size: 11px;
		line-height: 21px;
	}
	.compact .st {
		right: -22px;
		top: 5px;
	}
	.compact .edh .fmt {
		display: none;
	}
	.compact .parse {
		width: auto;
		border-left: 0;
		border-top: 1px solid var(--line);
		overflow: visible;
	}
	.compact .go {
		margin-top: 0;
	}
	.compact .row {
		min-height: 21px;
	}
	.compact .chip {
		height: 15px;
		font-size: 10px;
	}
</style>
