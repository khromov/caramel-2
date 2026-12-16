<!--
  II. The Scene: conversations as a play. The Manuscript (a pasted script, parsed by the shared
  parseScript) and the Proof (the line editor) are two live views of one list of lines. An
  editor's note shows the parse feedback; Perform renders every line, then each can be played or
  re-set alone.
-->
<script lang="ts">
	import { onMount, tick, untrack } from 'svelte';
	import { fly, slide } from 'svelte/transition';
	import type { ConversationTake, LiveState } from '../../../lib/app/studio.svelte';
	import { formatScript, parseScript, type ScriptLine, type Voice } from '../../../lib/app/script';
	import { CONVERSATIONS, CONVERSATION_CATEGORIES, language, type LibraryConversation } from '../../../lib/app/library';
	import { TONES, type Tone, type ToneId } from '../../../lib/app/tones';
	import { useDesk } from './desk.svelte';
	import Icon from './Icon.svelte';
	import InkRule from './InkRule.svelte';
	import MirrorField from './MirrorField.svelte';
	import Pop from './Pop.svelte';
	import { DEFAULT_NAMES, PAUSES, VOICES, VOICE_LABEL, estimate, fmtSec, toneKey, toneName } from './util';

	const desk = useDesk();
	const studio = desk.studio;

	type SceneLine = ScriptLine & { uid: number };
	type LineState = { kind: 'idle' | 'queued' | 'rendering' | 'done' | 'failed'; duration?: number; seed?: number; stale?: boolean; idx: number };

	const SAMPLE = `Anna: Wait, hold on... you actually got the apartment?
Ben (happy): I did. <p:500> I, um... I still can't believe it.
Anna [grumpy]: And the rent?
Ben (thinking): Let's just say... I'll be eating a lot of pasta.
Anna (excited): Then I'm coming over for dinner.
Every single night.`;
	const EXP_TIP = 'Caramel-2 is trained on English only; other languages may sound wrong.';

	let uidN = 1;
	const withUid = (l: ScriptLine, uid = uidN++): SceneLine => ({
		speaker: l.speaker,
		tone: l.tone.id === 'custom' ? { id: 'custom', text: l.tone.text } : { id: l.tone.id },
		text: l.text,
		name: l.name ?? DEFAULT_NAMES[l.speaker],
		uid
	});
	const plain = (l: SceneLine): ScriptLine => ({
		speaker: l.speaker,
		tone: l.tone.id === 'custom' ? { id: 'custom', text: l.tone.text } : { id: l.tone.id },
		text: l.text,
		name: l.name
	});

	const initial = parseScript(SAMPLE);
	let title = $state('Moving day');
	let script = $state(SAMPLE);
	let mapping = $state<Record<string, Voice>>({});
	let parsed = $state.raw(initial);
	let lines = $state<SceneLine[]>(initial.lines.map((l) => withUid(l)));
	let accepted = $state<string[]>([]);
	let view = $state<'manuscript' | 'proof'>('proof');
	let showRep = $state(false);

	let sceneTakeId = $state<number | null>(null);
	let renderedUids = $state<number[]>([]);
	let performing = $state(false);
	let pendingUids = $state<number[]>([]);
	let liveDur = $state<Record<number, number>>({});
	let regenUid = $state<number | null>(null);
	let failedUids = $state<number[]>([]);
	let saving = $state<string | null>(null);

	let manuscript: ReturnType<typeof MirrorField> | undefined = $state();
	// DOM refs per line, kept by attachments (keyed by the line's uid).
	const handles = new Map<number, HTMLButtonElement>();
	const lineEls = new Map<number, HTMLElement>();
	const keep =
		<T extends HTMLElement>(map: Map<number, T>, uid: number) =>
		(el: T) => {
			map.set(uid, el);
			return () => {
				if (map.get(uid) === el) map.delete(uid);
			};
		};
	function focusLine(uid: number, at: 'start' | 'end' = 'end') {
		const ta = lineEls.get(uid)?.querySelector('textarea');
		if (!ta) return;
		ta.focus();
		const n = at === 'end' ? ta.value.length : 0;
		ta.setSelectionRange(n, n);
	}
	let proofEl: HTMLOListElement | undefined = $state();

	// ------------------------------------------------------------ one model, two views

	let timer: ReturnType<typeof setTimeout> | undefined;
	function manuscriptEdited() {
		clearTimeout(timer);
		timer = setTimeout(fromManuscript, 300);
	}
	function fromManuscript() {
		parsed = parseScript(script, mapping);
		const old = lines;
		lines = parsed.lines.map((l, i) => withUid(l, old[i]?.uid ?? uidN++));
	}
	function fromProof() {
		clearTimeout(timer);
		script = formatScript(lines.map(plain));
		parsed = parseScript(script, mapping);
	}

	const speakers = $derived.by(() => {
		const m = new Map<string, { name: string; voice: Voice; count: number }>();
		for (const l of lines) {
			const name = l.name ?? DEFAULT_NAMES[l.speaker];
			const s = m.get(name.toLowerCase());
			if (s) s.count++;
			else m.set(name.toLowerCase(), { name, voice: l.speaker, count: 1 });
		}
		return [...m.values()];
	});
	const voiceMap = $derived(Object.fromEntries(speakers.map((s) => [s.name.toLowerCase(), s.voice])));
	const spoken = $derived(lines.filter((l) => l.text.trim()));
	const estSec = $derived(spoken.reduce((a, l) => a + estimate(l.text), 0) + (Math.max(0, spoken.length - 1) * studio.gapMs) / 1000);
	const customTones = $derived([...new Set(lines.flatMap((l) => (l.tone.id === 'custom' ? [l.tone.text] : [])))]);
	const unknownTones = $derived(customTones.filter((t) => !accepted.includes(t)));
	const acceptedTones = $derived(customTones.filter((t) => accepted.includes(t)));
	const otherWarnings = $derived(parsed.warnings.filter((w) => !w.startsWith('Custom tones') && !w.includes('speakers found')));

	function setVoice(name: string, v: Voice) {
		mapping = { ...mapping, [name]: v };
		for (const l of lines) if ((l.name ?? '').toLowerCase() === name.toLowerCase()) l.speaker = v;
		fromProof();
		desk.say(`${name} is read by ${v === 'female' ? 'she, the female voice' : 'he, the male voice'}.`);
	}
	function swap() {
		const [a, b] = speakers;
		if (!a || !b) return;
		const va = a.voice;
		const vb = b.voice === va ? (va === 'female' ? 'male' : 'female') : b.voice;
		mapping = { ...mapping, [a.name]: vb, [b.name]: va };
		for (const l of lines) {
			const k = (l.name ?? '').toLowerCase();
			if (k === a.name.toLowerCase()) l.speaker = vb;
			else if (k === b.name.toLowerCase()) l.speaker = va;
		}
		fromProof();
		desk.say(`Voices swapped: ${a.name} is ${VOICE_LABEL[vb]}, ${b.name} is ${VOICE_LABEL[va]}.`);
	}
	function presetFor(text: string, id: ToneId) {
		for (const l of lines) if (l.tone.id === 'custom' && l.tone.text === text) l.tone = { id };
		fromProof();
	}

	// ------------------------------------------------------------ proof editing

	function nextSpeaker(l?: SceneLine): { name: string; voice: Voice } {
		if (!l) return speakers[0] ?? { name: DEFAULT_NAMES.female, voice: 'female' };
		const i = speakers.findIndex((s) => s.name.toLowerCase() === (l.name ?? '').toLowerCase());
		if (speakers.length >= 2) return speakers[(i + 1) % speakers.length];
		const v: Voice = l.speaker === 'female' ? 'male' : 'female';
		return { name: DEFAULT_NAMES[v], voice: v };
	}
	function cycleSpeaker(line: SceneLine) {
		const n = nextSpeaker(line);
		line.name = n.name;
		line.speaker = n.voice;
		fromProof();
	}
	function setLineTone(line: SceneLine, t: Tone) {
		if (t.id === 'custom' && !t.text.trim()) return;
		line.tone = t.id === 'custom' ? { id: 'custom', text: t.text.trim() } : { id: t.id };
		fromProof();
	}
	async function addLine(after = lines.length - 1) {
		const n = nextSpeaker(lines[after]);
		const l: SceneLine = { uid: uidN++, speaker: n.voice, name: n.name, tone: { id: 'normal' }, text: '' };
		lines.splice(after + 1, 0, l);
		fromProof();
		await tick();
		focusLine(l.uid);
	}
	async function removeLine(i: number) {
		lines.splice(i, 1);
		fromProof();
		desk.say(`Line ${i + 1} deleted.`);
		await tick();
		const prev = lines[Math.max(0, i - 1)];
		if (prev) focusLine(prev.uid, 'end');
	}
	async function move(from: number, to: number, focusHandle = false) {
		if (to < 0 || to >= lines.length || to === from) return;
		const [l] = lines.splice(from, 1);
		lines.splice(to, 0, l);
		fromProof();
		desk.say(`Line moved to position ${to + 1} of ${lines.length}.`);
		if (focusHandle) {
			await tick();
			handles.get(l.uid)?.focus();
		}
	}
	function lineKeys(e: KeyboardEvent, i: number) {
		const line = lines[i];
		if (e.key === 'Enter' && !e.shiftKey && !e.metaKey && !e.ctrlKey && !e.altKey) {
			e.preventDefault();
			addLine(i);
		} else if (e.key === 'Backspace' && !line.text && lines.length > 1) {
			e.preventDefault();
			removeLine(i);
		}
	}

	// Drag to reorder (pointer events, so it works with touch too).
	let drag = $state<{ from: number; to: number } | null>(null);
	function dragStart(e: PointerEvent, i: number) {
		if (e.button !== 0) return;
		(e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
		drag = { from: i, to: i };
	}
	function dragMove(e: PointerEvent) {
		if (!drag || !proofEl) return;
		const items = [...proofEl.querySelectorAll<HTMLElement>(':scope > li.pl')];
		let to = items.length;
		for (let k = 0; k < items.length; k++) {
			const r = items[k].getBoundingClientRect();
			if (e.clientY < r.top + r.height / 2) {
				to = k;
				break;
			}
		}
		drag.to = to;
	}
	function dragEnd() {
		if (!drag) return;
		const { from, to } = drag;
		drag = null;
		const dest = to > from ? to - 1 : to;
		if (dest !== from) move(from, dest);
	}
	function handleKeys(e: KeyboardEvent, i: number) {
		if (e.key === 'ArrowUp') {
			e.preventDefault();
			move(i, i - 1, true);
		} else if (e.key === 'ArrowDown') {
			e.preventDefault();
			move(i, i + 1, true);
		}
	}

	// ------------------------------------------------------------ performance

	const sceneTake = $derived(studio.takes.find((t): t is ConversationTake => t.kind === 'conversation' && t.id === sceneTakeId));
	const others = $derived(studio.takes.filter((t): t is ConversationTake => t.kind === 'conversation' && t.id !== sceneTakeId));
	const changed = $derived(!!sceneTake && !performing && spoken.map((l) => l.uid).join() !== renderedUids.join());
	const liveConv = $derived(studio.live?.kind === 'conversation' ? studio.live : null);

	let lastLive: LiveState | null = null;
	let lastIdx = 0;
	$effect(() => {
		const l = studio.live;
		untrack(() => {
			if (performing && l && lastLive && l.lineIndex > lastLive.lineIndex)
				liveDur = { ...liveDur, [pendingUids[lastLive.lineIndex]]: lastLive.seconds };
			if (performing && l && (!lastLive || l.lineIndex !== lastLive.lineIndex)) desk.say(`Setting line ${l.lineIndex + 1} of ${l.lineCount}.`);
			if (l) lastIdx = l.lineIndex;
			lastLive = l;
		});
	});

	async function perform() {
		if (studio.busy) {
			studio.stop();
			desk.say('Stopped.');
			return;
		}
		if (!studio.ready) return;
		const todo = lines.filter((l) => l.text.trim());
		if (!todo.length) {
			desk.say('The proof is empty: add a line first.');
			return;
		}
		pendingUids = todo.map((l) => l.uid);
		liveDur = {};
		failedUids = [];
		lastIdx = 0;
		performing = true;
		const take = await studio.renderConversation(todo.map(plain), { title: title.trim() || undefined });
		performing = false;
		if (take) {
			sceneTakeId = take.id;
			renderedUids = pendingUids.slice(0, take.lines.length);
			desk.say(`Performance set: ${take.lines.length} lines, ${take.duration.toFixed(1)} seconds.`);
		} else if (studio.error) {
			failedUids = [pendingUids[lastIdx]];
			desk.say(`Line ${lastIdx + 1} failed: ${studio.error}`);
		}
	}

	async function regen(line: SceneLine) {
		const t = sceneTake;
		const idx = renderedUids.indexOf(line.uid);
		if (!t || idx < 0 || !studio.ready) return;
		regenUid = line.uid;
		failedUids = failedUids.filter((u) => u !== line.uid);
		const r = await studio.regenerateLine(t, idx, { text: line.text, tone: plain(line).tone, speaker: line.speaker });
		regenUid = null;
		if (r) desk.say(`Line ${lines.indexOf(line) + 1} re-set with seed ${r.lines[idx].seed}.`);
		else if (studio.error) failedUids = [...failedUids, line.uid];
	}

	function stateOf(line: SceneLine): LineState {
		const idx = sceneTake ? renderedUids.indexOf(line.uid) : -1;
		if (performing) {
			const k = pendingUids.indexOf(line.uid);
			const li = liveConv?.lineIndex ?? 0;
			if (k < 0) return { kind: 'idle', idx: -1 };
			if (k < li) return { kind: 'done', duration: liveDur[line.uid], idx: -1 };
			return { kind: k === li ? 'rendering' : 'queued', idx: -1 };
		}
		if (regenUid === line.uid) return { kind: 'rendering', idx };
		if (failedUids.includes(line.uid)) return { kind: 'failed', idx };
		if (idx >= 0 && sceneTake?.lines[idx]) {
			const r = sceneTake.lines[idx];
			const stale = r.line.text !== line.text || r.line.speaker !== line.speaker || toneKey(r.line.tone) !== toneKey(line.tone);
			return { kind: 'done', duration: r.duration, seed: r.seed, idx, stale };
		}
		return { kind: 'idle', idx: -1 };
	}

	const playingScene = $derived(!!sceneTake && studio.playing?.takeId === sceneTake.id);
	const playingAll = $derived(playingScene && studio.playing?.lineIndex === undefined);
	const currentIdx = $derived.by(() => {
		if (!playingScene || !sceneTake) return -1;
		const p = studio.playing!;
		if (p.lineIndex !== undefined) return p.lineIndex;
		let cur = 0;
		sceneTake.lines.forEach((l, i) => {
			if (desk.frame.pos >= l.start - 0.05) cur = i;
		});
		return cur;
	});
	const currentUid = $derived(currentIdx >= 0 ? renderedUids[currentIdx] : null);

	$effect(() => {
		const u = currentUid;
		if (u == null || !playingAll) return;
		untrack(() => {
			const el = lineEls.get(u);
			if (!el) return;
			const r = el.getBoundingClientRect();
			if (r.top < 90 || r.bottom > innerHeight - 90) el.scrollIntoView({ block: 'center', behavior: desk.dur(1) ? 'smooth' : 'auto' });
		});
	});

	function lineProgress(idx: number): number {
		if (!sceneTake || idx < 0 || idx !== currentIdx) return 0;
		const l = sceneTake.lines[idx];
		const pos = studio.playing?.lineIndex === undefined ? desk.frame.pos - l.start : desk.frame.pos;
		return Math.max(0, Math.min(1, pos / l.duration));
	}

	function playAll() {
		if (!sceneTake) return;
		if (playingAll) studio.stopPlayback();
		else studio.play(sceneTake);
	}
	function playLine(st: LineState) {
		if (!sceneTake || st.idx < 0) return;
		if (playingScene && studio.playing?.lineIndex === st.idx) studio.stopPlayback();
		else studio.play(sceneTake, st.idx);
	}
	async function save(t: ConversationTake, f: 'wav' | 'mp3', lineIndex?: number) {
		saving = `${t.id}-${lineIndex ?? 'all'}-${f}`;
		try {
			await studio.download(t, f, lineIndex);
			desk.say(`Saved ${studio.fileName(t, f, lineIndex)}.`);
		} finally {
			saving = null;
		}
	}

	// ------------------------------------------------------------ repertoire

	function load(c: LibraryConversation) {
		lines = c.lines.map((l) => withUid(l));
		mapping = {};
		accepted = [];
		title = c.title;
		sceneTakeId = null;
		renderedUids = [];
		failedUids = [];
		fromProof();
		showRep = false;
		desk.say(`“${c.title}” set in the proof: ${c.lines.length} lines.`);
	}
	function open(t: ConversationTake) {
		lines = t.lines.map((r) => withUid(r.line));
		renderedUids = lines.map((l) => l.uid);
		sceneTakeId = t.id;
		title = t.title;
		mapping = {};
		failedUids = [];
		fromProof();
		desk.say(`“${t.title}” opened in the proof.`);
	}
	const convEstimate = (c: LibraryConversation) =>
		c.lines.reduce((a, l) => a + estimate(l.text), 0) + (Math.max(0, c.lines.length - 1) * studio.gapMs) / 1000;

	onMount(() => {
		desk.performScene = perform;
		return () => {
			desk.performScene = null;
			clearTimeout(timer);
		};
	});
</script>

{#snippet status(st: LineState)}
	{#if st.kind === 'queued'}
		<span class="st queued" title="Queued"><Icon name="queued" size={14} /><span class="sc">queued</span></span>
	{:else if st.kind === 'rendering'}
		<span class="st rendering" title="Being set now"><Icon name="rendering" size={14} /><span class="sc">setting</span></span>
	{:else if st.kind === 'done'}
		<span class="st done" class:stale={st.stale} title={st.stale ? 'Edited since it was performed: use the new-take button to re-set it' : `Seed ${st.seed ?? ''}`}>
			<Icon name="done" size={14} />
			<span class="mono">{st.duration !== undefined ? fmtSec(st.duration) : '…'}</span>
			{#if st.stale}<span class="sc">edited</span>{/if}
		</span>
	{:else if st.kind === 'failed'}
		<span class="st failed" title="This line failed"><Icon name="failed" size={14} /><span class="sc">failed</span></span>
	{/if}
{/snippet}

{#snippet editorsNote(where: string)}
		<aside class="note" aria-labelledby="note-h-{where}">
			<h3 class="label" id="note-h-{where}">Editor’s note</h3>
			<div class="note-body">
				<p class="voices-line">
					{#if speakers.length}
						<span>{speakers.length} {speakers.length === 1 ? 'voice' : 'voices'}:</span>
						{#each speakers as s, i (s.name)}
							<span class="spk-map">
								<span class="sc nm {s.voice}">{s.name}</span>
								<span aria-hidden="true">→</span>
								<span class="vpick" role="radiogroup" aria-label="Voice for {s.name}">
									{#each VOICES as v, k (v)}
										{#if k}<span class="vsep" aria-hidden="true">·</span>{/if}
										<button
											role="radio"
											aria-checked={s.voice === v}
											class="sc v {v}"
											onclick={() => setVoice(s.name, v)}
											aria-label="{s.name}: {v === 'female' ? 'she, female voice' : 'he, male voice'}">{VOICE_LABEL[v]}</button
										>
									{/each}
								</span>{#if i < speakers.length - 1}<span class="comma">;</span>{/if}
							</span>
						{/each}
						{#if speakers.length >= 2}
							<button class="tl sc swap" onclick={swap}><Icon name="swap" size={14} /> swap voices</button>
						{/if}
					{:else}
						<span class="quiet">No speakers yet. Start a row with a name and a colon.</span>
					{/if}
				</p>
				<p class="count">
					<span class="mono">{spoken.length}</span>
					{spoken.length === 1 ? 'line' : 'lines'} · <span class="mono">≈ {Math.round(estSec)} s</span>
				</p>
				{#if speakers.length > 2}
					<p class="warn"><Icon name="warning" size={14} /> {speakers.length} speakers: {speakers.slice(2).map((s) => `${s.name} will use the ${s.voice} voice`).join('; ')}.</p>
				{/if}
				{#each unknownTones as t (t)}
					<div class="warn tone-warn">
						<Icon name="warning" size={14} />
						<span>“{t}” is not one of the six tones.</span>
						<button class="tl sc" onclick={() => (accepted = [...accepted, t])}>Use as custom tone <span class="exp">Exp.</span></button>
						<Pop label="Pick a preset tone for “{t}”" triggerClass="tl sc" align="end">
							{#snippet trigger()}Pick a preset <Icon name="chevron" size={13} />{/snippet}
							{#snippet children(close)}
								{#each TONES as p (p.id)}
									<button
										role="menuitem"
										onclick={() => {
											presetFor(t, p.id);
											close();
										}}><i>{p.id}</i> <span class="quiet">{p.hint}</span></button
									>
								{/each}
							{/snippet}
						</Pop>
					</div>
				{/each}
				{#if acceptedTones.length}
					<p class="ok-line">Custom tones: {acceptedTones.map((t) => `“${t}”`).join(', ')} <span class="exp" title="The model reads a tone as a free description; results vary.">Experimental</span></p>
				{/if}
				{#each otherWarnings as w (w)}
					<p class="warn"><Icon name="warning" size={14} /> {w}</p>
				{/each}
			</div>
		</aside>
{/snippet}

<section id="scene" class="sec" aria-labelledby="scene-h">
	<div class="wrap">
		<header class="sh">
			<h2 id="scene-h"><span class="num">II.</span> <span class="sc">The Scene</span></h2>
			<button class="tl rep-toggle" aria-expanded={showRep} aria-controls="repertoire" onclick={() => (showRep = !showRep)}>
				<span>From the repertoire</span>
				<span class="mono small">({CONVERSATIONS.length})</span>
				<Icon name="chevron" />
			</button>
		</header>

		{#if showRep}
			<nav id="repertoire" class="rep" aria-label="Repertoire: ready-made scenes" transition:slide={{ duration: desk.dur(240) }}>
				<p class="rep-intro">
					A table of contents of {CONVERSATIONS.length} two-person scenes. Picking one sets a copy in the manuscript and the proof.
				</p>
				<div class="rep-cols">
					{#each CONVERSATION_CATEGORIES as cat (cat)}
						<div class="rep-cat">
							<h3 class="label">{cat}</h3>
							<ul>
								{#each CONVERSATIONS.filter((c) => c.category === cat) as c (c.id)}
									{@const lang = language(c.lang)}
									<li>
										<button class="rep-item" onclick={() => load(c)}>
											<span class="rep-t" lang={c.lang}>{c.title}{#if lang.experimental}<span class="dagger" aria-hidden="true">†</span>{/if}</span>
											<span class="leader" aria-hidden="true"></span>
											<span class="rep-m mono">{c.lines.length} lines · ≈ {Math.round(convEstimate(c))} s</span>
										</button>
										{#if lang.experimental}<span class="exp" title={EXP_TIP}>{lang.native} · Experimental</span>{/if}
									</li>
								{/each}
							</ul>
						</div>
					{/each}
				</div>
				<p class="rep-foot"><span class="dagger">†</span> Experimental: {EXP_TIP}</p>
			</nav>
		{/if}

		<div class="title-row">
			<label class="sr-only" for="scene-title">Scene title (used for the file name)</label>
			<input id="scene-title" class="title" bind:value={title} placeholder="Untitled scene" maxlength="80" />
		</div>

		<div class="toolbar">
			<button
				class="perform"
				class:stop={performing}
				onclick={perform}
				disabled={!performing && (!studio.ready || studio.busy || !spoken.length)}
				aria-keyshortcuts="Meta+Enter Control+Enter"
				title="Set every line, one by one ({studio.ready ? 'plays as it goes' : 'after the model is ready'})"
			>
				{#if performing}Stop <Icon name="stop" size={12} />{:else}Perform{#if !studio.ready}<span class="after">&nbsp;(after download)</span>{/if} <Icon name="play" size={13} />{/if}
			</button>

			{#if performing}
				<div class="prog" aria-hidden="true">
					<span class="prog-l">Setting line {(liveConv?.lineIndex ?? 0) + 1} of {pendingUids.length}</span>
					<span class="segs">
						{#each pendingUids as u, k (u)}
							<span class="seg" class:done={k < (liveConv?.lineIndex ?? 0)} class:now={k === (liveConv?.lineIndex ?? 0)}></span>
						{/each}
					</span>
				</div>
			{:else if sceneTake}
				<button class="tl playall" onclick={playAll}>
					<Icon name={playingAll ? 'stop' : 'play'} size={13} />
					{playingAll ? 'Stop' : 'Play the performance'}
				</button>
				<span class="export">
					<span class="label">Export</span>
					<button class="tl sc" disabled={saving !== null} onclick={() => save(sceneTake, 'wav')} aria-label="Export the performance as WAV"
						>{saving === `${sceneTake.id}-all-wav` ? 'Saving…' : 'WAV'}</button
					>
					<span aria-hidden="true">·</span>
					<button class="tl sc" disabled={saving !== null} onclick={() => save(sceneTake, 'mp3')} aria-label="Export the performance as MP3"
						>{saving === `${sceneTake.id}-all-mp3` ? 'Saving…' : 'MP3'}</button
					>
				</span>
				<span class="perf-meta mono">{sceneTake.lines.length} lines · {fmtSec(sceneTake.duration)}</span>
			{:else}
				<span class="perf-hint">Each line is set in turn and joined with a short gap; you hear it as it is made.</span>
			{/if}
		</div>
		{#if changed}
			<p class="changed warn-text">
				The proof has changed since this performance. Perform again to set every line, or re-set single lines with
				<Icon name="retake" size={13} />.
			</p>
		{/if}

		<div class="seg-toggle" role="tablist" aria-label="View">
			<button role="tab" aria-selected={view === 'manuscript'} aria-controls="manuscript-col" onclick={() => (view = 'manuscript')}>Manuscript</button>
			<button role="tab" aria-selected={view === 'proof'} aria-controls="proof-col" onclick={() => (view = 'proof')}>Proof</button>
		</div>

		<div class="cols">
			<div class="col man" id="manuscript-col" class:m-hide={view !== 'manuscript'}>
				<h3 class="label col-h" id="man-h">Manuscript</h3>
				<p class="col-dek">Paste a script from anywhere: <code>Name (tone): line</code>, one per row. Rows without a name continue the line above.</p>
				<MirrorField
					bind:this={manuscript}
					bind:value={script}
					variant="manuscript"
					labelledby="man-h"
					voices={voiceMap}
					placeholder={'Anna: Wait, hold on...\nBen (happy): I did. <p:500> I, um...'}
					onedit={manuscriptEdited}
				/>
				<div class="man-pauses">
					<span class="label">Pause</span>
					{#each PAUSES as p (p.ms)}
						<button class="pz" onclick={() => manuscript?.insert(`<p:${p.ms}>`)} aria-label="Insert a {p.sec} second pause in the manuscript">
							<span class="dots">{p.dots}</span><span class="mono">{p.sec}</span>
						</button>
					{/each}
				</div>
				<div class="m-note">{@render editorsNote('manuscript')}</div>
			</div>

			<div class="col proof-col" id="proof-col" class:m-hide={view !== 'proof'}>
				{@render editorsNote('proof')}

				<h3 class="label col-h proof-h">Proof</h3>
				{#if !lines.length}
					<p class="quiet empty">The proof is empty. Paste a script in the manuscript, pick one from the repertoire, or add a line.</p>
				{/if}
				<ol class="proof" bind:this={proofEl} class:dragging={drag !== null}>
					{#each lines as line, i (line.uid)}
						{@const st = stateOf(line)}
						{@const current = currentUid === line.uid}
						<li
							class="pl"
							class:current
							class:dim={playingAll && !current}
							class:lifted={drag?.from === i}
							class:drop-before={drag && drag.to === i && drag.to !== drag.from && drag.to !== drag.from + 1}
							class:drop-after={drag && i === lines.length - 1 && drag.to === lines.length && drag.from !== lines.length - 1}
							{@attach keep(lineEls, line.uid)}
							in:fly={{ y: -8, duration: desk.dur(160) }}
						>
							<div class="gut">
								<button
									class="grip"
									{@attach keep(handles, line.uid)}
									aria-label="Line {i + 1}: drag, or use the arrow keys, to reorder"
									title="Drag to reorder (or focus and press ↑/↓)"
									onpointerdown={(e) => dragStart(e, i)}
									onpointermove={dragMove}
									onpointerup={dragEnd}
									onpointercancel={() => (drag = null)}
									onkeydown={(e) => handleKeys(e, i)}
								>
									<Icon name="grip" />
								</button>
							</div>
							<div class="pl-body">
								<div class="pl-head">
									<button
										class="spk sc {line.speaker}"
										onclick={() => cycleSpeaker(line)}
										aria-label="Speaker {line.name}, {line.speaker} voice. Switch speaker"
										title="Switch speaker">{line.name}</button
									>
									<Pop kind="dialog" label="Tone for line {i + 1}: {toneName(line.tone)}" triggerClass="tonebtn" align="start">
										{#snippet trigger()}<span class="paren">(</span>{toneName(line.tone)}<span class="paren">)</span>{#if line.tone.id === 'custom'}<span class="exp mini">Exp.</span>{/if}{/snippet}
										{#snippet children(close)}
											<div class="tp">
												{#each TONES as p (p.id)}
													<button
														class="tp-t"
														aria-pressed={line.tone.id === p.id}
														onclick={() => {
															setLineTone(line, { id: p.id });
															close();
														}}><i>{p.id}</i><span>{p.hint}</span></button
													>
												{/each}
												<label class="tp-own">
													<span>or, in your words <span class="exp">Exp.</span></span>
													<input
														type="text"
														value={line.tone.id === 'custom' ? line.tone.text : ''}
														placeholder="whispering, sleepy and slow"
														onkeydown={(e) => {
															if (e.key === 'Enter') {
																e.preventDefault();
																setLineTone(line, { id: 'custom', text: e.currentTarget.value });
																close();
															}
														}}
														onchange={(e) => setLineTone(line, { id: 'custom', text: e.currentTarget.value })}
													/>
												</label>
											</div>
										{/snippet}
									</Pop>
								</div>
								<MirrorField
									bind:value={line.text}
									variant="proof"
									label="Line {i + 1}, {line.name}"
									placeholder="Write the line…"
									onedit={fromProof}
									onkeydown={(e) => lineKeys(e, i)}
								/>
								{#if st.kind === 'rendering'}
									<div class="mini" transition:slide={{ duration: desk.dur(160) }}>
										<InkRule chunks={desk.liveChunks} compact active level={desk.frame.level} played={0} />
									</div>
								{/if}
								{#if current}
									<span class="lp" aria-hidden="true"><span style:width="{lineProgress(st.idx) * 100}%"></span></span>
								{/if}
							</div>
							<div class="pl-margin">
								{@render status(st)}
								<div class="pl-acts">
									<button
										class="icon-btn"
										disabled={st.idx < 0}
										aria-label="{current && studio.playing?.lineIndex === st.idx ? 'Stop' : 'Play'} line {i + 1}"
										title={st.idx < 0 ? 'Perform the scene first' : 'Play this line'}
										onclick={() => playLine(st)}
									>
										<Icon name={current && studio.playing?.lineIndex === st.idx ? 'stop' : 'play'} />
									</button>
									<button
										class="icon-btn"
										disabled={st.idx < 0 || !studio.ready}
										aria-label="New take of line {i + 1}"
										title={st.idx < 0 ? 'Perform the scene first' : 'A new take of this line (new seed, current text and tone)'}
										onclick={() => regen(line)}
									>
										<Icon name="retake" />
									</button>
									<Pop label="More for line {i + 1}">
										{#snippet trigger()}<Icon name="more" />{/snippet}
										{#snippet children(close)}
											<button
												role="menuitem"
												onclick={() => {
													cycleSpeaker(line);
													close();
												}}><Icon name="swap" /> Switch speaker</button
											>
											<button
												role="menuitem"
												disabled={i === 0}
												onclick={() => {
													move(i, i - 1);
													close();
												}}><Icon name="up" /> Move up</button
											>
											<button
												role="menuitem"
												disabled={i === lines.length - 1}
												onclick={() => {
													move(i, i + 1);
													close();
												}}><Icon name="down" /> Move down</button
											>
											<button
												role="menuitem"
												onclick={() => {
													close();
													addLine(i);
												}}><Icon name="plus" /> Add a line below</button
											>
											<hr />
											<button
												role="menuitem"
												disabled={st.seed === undefined}
												onclick={() => {
													if (st.seed !== undefined) desk.lockTakeSeed(st.seed);
													close();
												}}><Icon name="lock" /> Lock seed{st.seed !== undefined ? ` No. ${st.seed}` : ''}</button
											>
											<button
												role="menuitem"
												disabled={st.idx < 0 || saving !== null}
												onclick={() => {
													if (sceneTake) save(sceneTake, 'wav', st.idx);
													close();
												}}>Download line as WAV</button
											>
											<button
												role="menuitem"
												disabled={st.idx < 0 || saving !== null}
												onclick={() => {
													if (sceneTake) save(sceneTake, 'mp3', st.idx);
													close();
												}}>Download line as MP3</button
											>
											<hr />
											<button
												role="menuitem"
												onclick={() => {
													close();
													removeLine(i);
												}}><Icon name="close" /> Delete line</button
											>
										{/snippet}
									</Pop>
								</div>
								{#if st.kind === 'failed'}
									<button class="tl sc retry" onclick={() => (st.idx >= 0 ? regen(line) : perform())}>Retry</button>
								{/if}
							</div>
						</li>
					{/each}
				</ol>
				<button class="tl add" onclick={() => addLine()}><Icon name="plus" /> Add a line</button>

				{#if others.length}
					<div class="earlier">
						<h3 class="label">Earlier performances</h3>
						<ul>
							{#each others as t (t.id)}
								{@const on = studio.playing?.takeId === t.id}
								<li>
									<button class="icon-btn play" aria-label="{on ? 'Stop' : 'Play'} “{t.title}”" onclick={() => (on ? studio.stopPlayback() : studio.play(t))}>
										<Icon name={on ? 'stop' : 'play'} />
									</button>
									<span class="e-t">{t.title}</span>
									<span class="mono e-m">{t.lines.length} lines · {fmtSec(t.duration)}</span>
									<span class="e-acts">
										<button class="tl sc" onclick={() => open(t)}>Open</button>
										<button class="tl sc" disabled={saving !== null} onclick={() => save(t, 'wav')} aria-label="Download “{t.title}” as WAV">WAV</button>
										<button class="tl sc" disabled={saving !== null} onclick={() => save(t, 'mp3')} aria-label="Download “{t.title}” as MP3">MP3</button>
										<button class="icon-btn" aria-label="Remove “{t.title}”" onclick={() => studio.removeTake(t)}><Icon name="close" /></button>
									</span>
								</li>
							{/each}
						</ul>
					</div>
				{/if}
			</div>
		</div>
	</div>
</section>

<style>
	.sec {
		padding: 0 0 112px;
		scroll-margin-top: var(--mast);
	}
	.sh {
		display: flex;
		align-items: baseline;
		justify-content: space-between;
		gap: 24px;
		border-top: 2px solid var(--ink);
		padding-top: 12px;
		margin-bottom: 32px;
	}
	.sh h2 {
		display: flex;
		align-items: baseline;
		gap: 12px;
		font: 500 22px/28px var(--text);
		letter-spacing: 0.08em;
	}
	.sh .num {
		font: italic 400 32px/28px var(--display);
		letter-spacing: 0;
		color: var(--accent);
	}
	.rep-toggle {
		font-size: 18px;
		font-style: italic;
	}
	.rep-toggle[aria-expanded='true'] :global(svg) {
		transform: rotate(180deg);
	}
	.small {
		font-size: 13px;
		font-style: normal;
		color: var(--ink-2);
	}
	.quiet {
		color: var(--ink-2);
		font-style: italic;
	}
	code {
		font: 13px var(--mono);
	}

	/* Repertoire: a table of contents with dotted leaders. */
	.rep {
		border-bottom: 1px solid var(--hair);
		padding-bottom: 32px;
		margin-bottom: 40px;
		overflow: hidden;
	}
	.rep-intro {
		font-style: italic;
		color: var(--ink-2);
		margin-bottom: 24px;
	}
	.rep-cols {
		columns: 3;
		column-gap: var(--gutter);
		column-rule: 1px solid var(--hair);
	}
	.rep-cat {
		break-inside: avoid;
		margin-bottom: 24px;
	}
	.rep-cat h3 {
		margin-bottom: 4px;
		color: var(--ink);
	}
	.rep-cat li {
		display: grid;
		gap: 0;
		margin-bottom: 2px;
	}
	.rep-item {
		display: flex;
		align-items: baseline;
		gap: 6px;
		width: 100%;
		padding: 3px 0;
	}
	.rep-item:hover .rep-t {
		text-decoration: underline 1px var(--accent);
		text-underline-offset: 0.2em;
	}
	.rep-t {
		font: 400 17px/24px var(--text);
	}
	.leader {
		flex: 1;
		border-bottom: 1.5px dotted color-mix(in srgb, var(--ink-2) 70%, transparent);
		transform: translateY(-4px);
		min-width: 12px;
	}
	.rep-m {
		font-size: 12px;
		color: var(--ink-2);
		white-space: nowrap;
	}
	.rep li .exp {
		justify-self: start;
		margin-bottom: 4px;
	}
	.dagger {
		color: var(--accent);
		margin-left: 1px;
	}
	.rep-foot {
		font-size: 15px;
		color: var(--ink-2);
		font-style: italic;
	}

	.title-row {
		margin-bottom: 16px;
	}
	.title {
		width: 100%;
		background: transparent;
		border: 0;
		border-bottom: 1px solid transparent;
		font: italic 400 44px/52px var(--display);
		font-variation-settings: 'opsz' 96;
		letter-spacing: -0.01em;
		padding: 0;
		transition: border-color 120ms ease;
	}
	.title:hover {
		border-bottom-color: var(--hair);
	}
	.title:focus {
		outline: none;
		border-bottom-color: var(--accent);
	}
	.title::placeholder {
		color: var(--ink-2);
		opacity: 0.6;
	}

	.toolbar {
		display: flex;
		align-items: center;
		gap: 24px;
		flex-wrap: wrap;
		margin-bottom: 12px;
		min-height: 48px;
	}
	.perform {
		display: inline-flex;
		align-items: center;
		gap: 10px;
		height: 42px;
		padding: 0 20px;
		border: 1.5px solid var(--ink);
		font: 500 17px/1 var(--text);
		transition: background-color 120ms ease, color 120ms ease;
	}
	.perform:hover:not(:disabled) {
		background: var(--ink);
		color: var(--paper);
	}
	.perform.stop {
		background: var(--ink);
		color: var(--paper);
	}
	.perform:disabled {
		color: var(--ink-2);
		border-color: var(--hair);
	}
	.after {
		font-style: italic;
	}
	.playall {
		font-size: 17px;
	}
	.export {
		display: inline-flex;
		align-items: baseline;
		gap: 8px;
		font-size: 17px;
	}
	.perf-meta {
		font-size: 13px;
		color: var(--ink-2);
		margin-left: auto;
	}
	.perf-hint {
		font-style: italic;
		color: var(--ink-2);
		font-size: 16px;
	}
	.prog {
		display: flex;
		align-items: center;
		gap: 16px;
		flex: 1;
	}
	.prog-l {
		font: 400 13px/1 var(--mono);
		white-space: nowrap;
	}
	.segs {
		display: flex;
		gap: 3px;
		flex: 1;
		max-width: 420px;
	}
	.seg {
		flex: 1;
		height: 4px;
		background: var(--hair);
	}
	.seg.done {
		background: var(--ink);
	}
	.seg.now {
		background: var(--accent);
		animation: breathe 1s ease-in-out infinite;
	}
	@keyframes breathe {
		50% {
			opacity: 0.45;
		}
	}
	.changed {
		font: italic 400 15px/22px var(--text);
		display: flex;
		align-items: center;
		gap: 6px;
		flex-wrap: wrap;
		margin-bottom: 8px;
	}

	.seg-toggle {
		display: none;
	}
	.m-note {
		display: none;
	}

	.cols {
		display: grid;
		grid-template-columns: minmax(0, 5fr) minmax(0, 7fr);
		gap: var(--gutter);
		margin-top: 28px;
		align-items: start;
	}
	.col-h {
		border-bottom: 1px solid var(--ink);
		padding-bottom: 6px;
		margin-bottom: 10px;
		color: var(--ink);
	}
	.col-dek {
		font-size: 15px;
		line-height: 22px;
		color: var(--ink-2);
		margin-bottom: 12px;
	}
	.man {
		position: sticky;
		top: calc(var(--mast) + 24px);
	}
	.man-pauses {
		display: flex;
		align-items: center;
		gap: 10px;
		margin-top: 12px;
	}
	.pz {
		display: inline-flex;
		align-items: center;
		gap: 6px;
		height: 28px;
		padding: 0 9px;
		border: 1px solid var(--hair);
	}
	.pz:hover {
		border-color: var(--accent);
		background: var(--tint);
	}
	.pz .dots {
		color: var(--accent);
		font: 700 20px/0 var(--display);
		letter-spacing: 0.04em;
		transform: translateY(-1px);
	}
	.pz .mono {
		font-size: 12px;
		color: var(--ink-2);
	}

	/* Editor's note: italic, between hairlines. */
	.note {
		border-top: 1px solid var(--ink);
		border-bottom: 1px solid var(--hair);
		padding: 8px 0 14px;
		margin-bottom: 28px;
		background: linear-gradient(var(--paper-2), var(--paper-2)) no-repeat;
		background-size: 100% 100%;
		padding-inline: 16px;
	}
	.note h3 {
		color: var(--ink);
		margin-bottom: 6px;
	}
	.note-body {
		display: grid;
		gap: 6px;
		font-size: 16px;
		line-height: 26px;
	}
	.voices-line {
		display: flex;
		flex-wrap: wrap;
		align-items: baseline;
		gap: 4px 10px;
	}
	.spk-map {
		display: inline-flex;
		align-items: baseline;
		gap: 6px;
	}
	.nm {
		font-weight: 600;
		font-size: 18px;
	}
	.nm.female {
		color: var(--she);
	}
	.nm.male {
		color: var(--he);
	}
	.vpick {
		display: inline-flex;
		align-items: baseline;
		gap: 5px;
	}
	.vsep {
		color: var(--ink-2);
	}
	.comma {
		margin-left: -4px;
		color: var(--ink-2);
	}
	.v {
		color: var(--ink-2);
		border-bottom: 2px solid transparent;
		font-size: 17px;
		line-height: 22px;
	}
	.v:hover {
		color: var(--ink);
	}
	.v[aria-checked='true'] {
		color: var(--ink);
	}
	.v.female[aria-checked='true'] {
		border-bottom-color: var(--she);
	}
	.v.male[aria-checked='true'] {
		border-bottom-color: var(--he);
	}
	.swap {
		font-size: 16px;
		color: var(--accent);
		margin-left: 4px;
	}
	.count {
		color: var(--ink-2);
	}
	.count .mono {
		font-size: 13px;
		color: var(--ink);
	}
	.warn {
		display: flex;
		align-items: baseline;
		gap: 6px;
		color: var(--warn-ink);
		font-style: italic;
	}
	.warn :global(svg) {
		transform: translateY(2px);
	}
	.tone-warn {
		flex-wrap: wrap;
		gap: 4px 12px;
	}
	.tone-warn .tl {
		font-style: normal;
		font-size: 16px;
		color: var(--ink);
	}
	.tone-warn :global(.tl) {
		font-style: normal;
		color: var(--ink);
	}
	.ok-line {
		color: var(--ink-2);
	}

	/* The proof: a play script. */
	.proof-h {
		margin-bottom: 4px;
	}
	.proof {
		display: grid;
	}
	.pl {
		position: relative;
		display: grid;
		grid-template-columns: 28px minmax(0, 1fr) 104px;
		gap: 0 8px;
		padding: 14px 0 16px;
		border-bottom: 1px solid var(--hair);
		transition: opacity 220ms ease;
	}
	.pl.dim {
		opacity: 0.4;
	}
	.pl.current .pl-body :global(.mirror) {
		color: var(--ink);
	}
	.pl.lifted {
		opacity: 0.35;
	}
	.pl.drop-before::before,
	.pl.drop-after::after {
		content: '';
		position: absolute;
		left: 0;
		right: 0;
		height: 2px;
		background: var(--accent);
	}
	.pl.drop-before::before {
		top: -1px;
	}
	.pl.drop-after::after {
		bottom: -1px;
	}
	.gut {
		padding-top: 2px;
	}
	.grip {
		width: 28px;
		height: 32px;
		display: grid;
		place-items: center;
		color: var(--ink-2);
		cursor: grab;
		touch-action: none;
		opacity: 0;
		transition: opacity 120ms ease;
	}
	.proof.dragging .grip {
		cursor: grabbing;
	}
	.pl-head {
		display: flex;
		justify-content: center;
		align-items: baseline;
		gap: 10px;
		margin-bottom: 4px;
	}
	.spk {
		font: 600 18px/26px var(--text);
		letter-spacing: 0.12em;
		border-bottom: 1px solid transparent;
	}
	.spk.female {
		color: var(--she);
	}
	.spk.male {
		color: var(--he);
	}
	.spk:hover {
		border-bottom-color: currentColor;
	}
	:global(.tonebtn) {
		font: italic 400 17px/26px var(--display);
		color: var(--ink-2);
		display: inline-flex;
		align-items: baseline;
		gap: 1px;
		max-width: 22em;
	}
	:global(.tonebtn:hover) {
		color: var(--ink);
	}
	.paren {
		font-style: normal;
	}
	.exp.mini {
		margin-left: 6px;
		font-size: 11px;
		padding: 0 3px;
	}
	.pl-body {
		min-width: 0;
		padding-left: 24px;
		position: relative;
	}
	.mini {
		margin-top: 6px;
	}
	.lp {
		position: absolute;
		left: 24px;
		right: 0;
		bottom: -17px;
		height: 2px;
	}
	.lp span {
		display: block;
		height: 2px;
		background: var(--accent);
	}
	.pl-margin {
		display: grid;
		align-content: start;
		justify-items: end;
		gap: 4px;
		padding-top: 2px;
	}
	.st {
		display: inline-flex;
		align-items: center;
		gap: 5px;
		font-size: 15px;
		line-height: 26px;
		color: var(--ink-2);
		white-space: nowrap;
	}
	.st .mono {
		font-size: 12px;
	}
	.st.rendering {
		color: var(--accent);
	}
	.st.rendering :global(svg) {
		animation: spin 1.2s linear infinite;
	}
	@keyframes spin {
		to {
			transform: rotate(360deg);
		}
	}
	.st.done {
		color: var(--ink);
	}
	.st.done.stale {
		color: var(--warn-ink);
	}
	.st.failed {
		color: var(--err);
	}
	.pl-acts {
		display: flex;
		gap: 0;
		opacity: 0;
		transition: opacity 120ms ease;
	}
	.pl:hover .pl-acts,
	.pl:focus-within .pl-acts,
	.pl:hover .grip,
	.pl:focus-within .grip,
	.pl.current .pl-acts {
		opacity: 1;
	}
	.retry {
		color: var(--err);
		font-size: 16px;
	}
	.add {
		margin-top: 14px;
		font-size: 17px;
		color: var(--ink-2);
		padding-left: 60px;
	}
	.add:hover {
		color: var(--ink);
	}
	.empty {
		padding: 16px 0;
	}

	.tp {
		display: grid;
		min-width: 280px;
		padding: 2px 0;
	}
	.tp-t {
		display: grid;
		grid-template-columns: 92px 1fr;
		align-items: baseline;
		gap: 8px;
		padding: 6px 14px;
		text-align: left;
	}
	.tp-t i {
		font: italic 400 18px/24px var(--display);
	}
	.tp-t span {
		font-size: 14px;
		color: var(--ink-2);
	}
	.tp-t:hover,
	.tp-t:focus-visible {
		background: var(--tint);
		outline: none;
	}
	.tp-t[aria-pressed='true'] i {
		color: var(--accent);
	}
	.tp-own {
		display: grid;
		gap: 4px;
		padding: 8px 14px 8px;
		border-top: 1px solid var(--hair);
		margin-top: 4px;
		font: italic 400 15px/20px var(--text);
		color: var(--ink-2);
	}
	.tp-own input {
		font: italic 400 17px/26px var(--display);
		background: transparent;
		border: 0;
		border-bottom: 1px solid var(--ink-2);
		padding: 2px 0;
	}
	.tp-own input:focus {
		outline: none;
		border-bottom-color: var(--accent);
	}

	.earlier {
		margin-top: 40px;
	}
	.earlier h3 {
		border-bottom: 1px solid var(--hair);
		padding-bottom: 6px;
		margin-bottom: 4px;
	}
	.earlier li {
		display: flex;
		align-items: center;
		gap: 12px;
		padding: 6px 0;
		border-bottom: 1px solid var(--hair);
		flex-wrap: wrap;
	}
	.earlier .play {
		border: 1px solid var(--ink);
		border-radius: 50%;
		width: 28px;
		height: 28px;
	}
	.e-t {
		font: italic 400 17px/24px var(--display);
	}
	.e-m {
		font-size: 12px;
		color: var(--ink-2);
	}
	.e-acts {
		margin-left: auto;
		display: inline-flex;
		align-items: center;
		gap: 12px;
		font-size: 16px;
	}

	@media (max-width: 960px) {
		.rep-cols {
			columns: 2;
		}
	}
	@media (max-width: 720px) {
		.sec {
			padding-bottom: 72px;
		}
		.sh {
			flex-wrap: wrap;
			gap: 8px;
		}
		.rep-toggle {
			font-size: 16px;
		}
		.rep-cols {
			columns: 1;
		}
		.title {
			font-size: 32px;
			line-height: 40px;
		}
		.toolbar {
			gap: 14px 20px;
		}
		.perf-meta {
			margin-left: 0;
		}
		.perf-hint {
			display: none;
		}
		.seg-toggle {
			display: grid;
			grid-template-columns: 1fr 1fr;
			border: 1px solid var(--ink);
			margin-top: 20px;
		}
		.seg-toggle button {
			height: 40px;
			text-align: center;
			font-variant-caps: all-small-caps;
			letter-spacing: 0.08em;
			font-size: 17px;
			color: var(--ink-2);
		}
		.seg-toggle button[aria-selected='true'] {
			background: var(--ink);
			color: var(--paper);
		}
		.cols {
			grid-template-columns: minmax(0, 1fr);
			margin-top: 20px;
		}
		.m-hide {
			display: none;
		}
		.col-h {
			position: absolute;
			width: 1px;
			height: 1px;
			overflow: hidden;
			clip: rect(0 0 0 0);
		}
		.m-note {
			display: block;
			margin-top: 16px;
		}
		.man .man-pauses {
			margin-bottom: 8px;
		}
		.man {
			position: static;
		}
		.pl {
			grid-template-columns: 24px minmax(0, 1fr);
			padding: 12px 0 14px;
		}
		.pl-body {
			padding-left: 4px;
		}
		.pl-margin {
			grid-column: 2;
			display: flex;
			justify-content: space-between;
			align-items: center;
			margin-top: 6px;
			padding-left: 4px;
		}
		.pl-acts,
		.grip {
			opacity: 1;
		}
		.lp {
			left: 4px;
		}
		.add {
			padding-left: 28px;
		}
		.note {
			padding-inline: 12px;
		}
	}
</style>
