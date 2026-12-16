<!--
  Conversation page: an episode header and a tracklist (one row per line). Rows switch speaker,
  edit inline (pause chips), change tone through the ribbon, reorder (drag or ↑/↓), render, play
  and re-take one at a time. [Lines | Text] shows the same lines as an editable script with live
  parse feedback; switching never loses data.
-->
<script lang="ts">
	import { language } from '../../../lib/app/library';
	import { parseScript } from '../../../lib/app/script';
	import type { Tone } from '../../../lib/app/tones';
	import { EXPERIMENTAL_TIP, getCrate, NO_GPU, type Draft, type Row } from './crate.svelte';
	import { categoryColor, estConversation, estSeconds, fmtClock, fmtSec, fmtSpeed, initial, speedX, TONE_COLORS, toneName, VOICE_LABEL } from './util';
	import Icon from './Icon.svelte';
	import LiveBars from './LiveBars.svelte';
	import Menu from './Menu.svelte';
	import ParseFeedback from './ParseFeedback.svelte';
	import PauseText from './PauseText.svelte';
	import RichText from './RichText.svelte';
	import ToneGlyph from './ToneGlyph.svelte';
	import ToneRibbon from './ToneRibbon.svelte';
	import Wave from './Wave.svelte';

	let { draft: d, mobile = false }: { draft: Draft; mobile?: boolean } = $props();

	const crate = getCrate();
	const studio = crate.studio;

	const take = $derived(crate.draftTake(d));
	const shape = $derived(crate.sameShape(d));
	const editedRows = $derived(d.rows.filter((r) => crate.edited(d, r)));
	const fresh = $derived(shape && !editedRows.length);
	const rendering = $derived(crate.isActive(`draft:${d.id}`));
	const busyRow = $derived(crate.activeId?.startsWith(`row:${d.id}:`) ?? false);
	const playingAll = $derived(!!take && crate.isPlaying(take));
	const est = $derived(estConversation(d.rows, studio.gapMs));
	const parsed = $derived(d.mode === 'text' ? parseScript(d.text, d.mapping) : null);
	const noGpu = $derived(crate.checked && !studio.hasWebGPU);
	const names = $derived({ female: crate.voiceName(d, 'female'), male: crate.voiceName(d, 'male') });
	const liveIdx = $derived(rendering && studio.live?.kind === 'conversation' ? studio.live.lineIndex : -1);
	const queued = $derived(crate.isQueued(`draft:${d.id}`));

	/** Which take line is audible now (whole-take playback, one line, or the line being rendered). */
	const nowKey = $derived.by(() => {
		if (rendering && crate.renderingKeys.length) {
			const i = crate.renderingKeys.length === 1 ? 0 : liveIdx;
			return crate.renderingKeys[i] ?? null;
		}
		if (busyRow) return crate.activeId!.split(':')[2];
		const p = crate.playingNow;
		if (!take || !d.render || !p || p.takeId !== take.id) return null;
		if (p.lineIndex !== undefined) return d.render.keys[p.lineIndex] ?? null;
		const t = crate.pos;
		const i = take.lines.findIndex((l) => t >= l.start && t < l.start + l.duration + take.gapMs / 1000);
		return d.render.keys[i] ?? null;
	});

	const stats = $derived.by(() => {
		if (!take) return null;
		const ls = take.lines;
		return {
			first: ls[0].stats.firstAudioMs / 1000,
			speed: speedX({ msPerPatch: ls.reduce((a, l) => a + l.stats.msPerPatch, 0) / ls.length })
		};
	});

	let editing = $state<string | null>(null);
	let dragKey = $state<string | null>(null);
	let dropAt = $state<number | null>(null);
	let armed = $state<string | null>(null);

	async function primary() {
		if (rendering) return crate.stop();
		if (take && fresh) return crate.togglePlay(take);
		if (take && shape && editedRows.length) {
			await crate.updateEdited(d);
			const t = crate.draftTake(d);
			if (t && crate.fresh(d)) void crate.togglePlay(t);
			return;
		}
		return crate.renderDraft(d);
	}
	const primaryLabel = $derived(
		rendering
			? 'Stop'
			: playingAll
				? 'Stop'
				: take && fresh
					? 'Play'
					: take && shape && editedRows.length
						? `Update ${editedRows.length} edited ${editedRows.length === 1 ? 'line' : 'lines'}`
						: 'Render & play'
	);

	function rowState(r: Row) {
		const live = crate.rowLive(d, r);
		if (live) return live;
		if (d.failed === r.key) return 'failed';
		if (crate.takeIndex(d, r) >= 0) return crate.edited(d, r) ? 'edited' : 'done';
		return 'idle';
	}

	function setText(r: Row, v: string) {
		r.text = v;
		crate.touch(d);
	}
	function setTone(r: Row, t: Tone) {
		r.tone = t;
		crate.touch(d);
	}

	function startEdit(r: Row) {
		editing = r.key;
		requestAnimationFrame(() => (document.querySelector(`[data-edit="${r.key}"] textarea`) as HTMLTextAreaElement | null)?.focus());
	}

	function addLine() {
		const r = crate.addRow(d);
		startEdit(r);
	}

	function drop(i: number) {
		if (!dragKey) return;
		const from = d.rows.findIndex((r) => r.key === dragKey);
		const to = from < i ? i - 1 : i;
		crate.moveRow(d, from, to);
		dragKey = null;
		dropAt = null;
	}
</script>

<div class="page">
	<header class="hero">
		<div class="cover" style="--cat:{categoryColor(d.category ?? 'Yours')}" aria-hidden="true">
			<span class="av she">{names.female === 'She' ? 'She' : initial(names.female)}</span>
			<span class="av he">{names.male === 'He' ? 'He' : initial(names.male)}</span>
		</div>
		<div class="info">
			<p class="eyebrow">
				{d.sourceId && !d.saved ? 'From the library · a copy, the original stays unchanged' : d.sourceId ? 'Yours · copied from the library' : 'Yours'}
				{#if d.lang && d.lang !== 'en'}<span class="exp" title={EXPERIMENTAL_TIP}>{language(d.lang).native} · Exp</span>{/if}
			</p>
			<input
				class="title"
				value={d.title}
				aria-label="Conversation title"
				oninput={(e) => {
					d.title = e.currentTarget.value;
					crate.touch(d);
				}}
			/>
			<p class="meta">
				<span class="mono">{d.rows.length} lines · ≈ {Math.round(est)} s</span>
				{#if take}<span class="mono">· rendered {fmtClock(take.duration)}</span>{/if}
				<span class="who"><span class="dot" style="color:var(--she)"></span>{names.female}</span>
				<span class="who"><span class="dot" style="color:var(--he)"></span>{names.male}</span>
				{#if stats}<span class="mono stat" title="First sound (line 1) · speed vs real time" class:slow={stats.speed < 1}
						>{stats.first.toFixed(2)} s · {fmtSpeed(stats.speed)}</span
					>{/if}
			</p>
		</div>
		<div class="acts">
			{#if noGpu}
				<button class="btn btn-primary" disabled title={NO_GPU}><Icon name="play" size={18} /> Render & play</button>
			{:else}
				<button class="btn btn-primary" onclick={primary} aria-label={primaryLabel}>
					<Icon name={rendering || playingAll ? 'stop' : take && fresh ? 'play' : editedRows.length && shape ? 'retake' : 'play'} size={18} />
					{primaryLabel}
				</button>
			{/if}
			{#if take && !rendering}
				<button class="btn btn-ghost" onclick={() => crate.renderDraft(d)} title="Render every line again with new seeds"><Icon name="retake" size={18} /> Render again</button>
			{/if}
			<Menu label="Export" cls="btn btn-ghost" disabled={!take} title={take ? 'Download the whole conversation' : 'Render first to export'}>
				{#snippet trigger()}<Icon name="download" size={18} /> Export <Icon name="chevronDown" size={16} />{/snippet}
				{#snippet children(close)}
					{#if take}
						<p class="menu-label eyebrow">Whole conversation · {fmtClock(take.duration)}</p>
						<button class="menu-item" role="menuitem" onclick={() => (studio.download(take, 'wav'), close())}>WAV <span class="meta">24-bit</span></button>
						<button class="menu-item" role="menuitem" onclick={() => (studio.download(take, 'mp3'), close())}>MP3 <span class="meta">128 kbps</span></button>
						{#if !fresh}<p class="menu-label stale">The export has the last render; update edited lines first.</p>{/if}
					{/if}
				{/snippet}
			</Menu>
		</div>
	</header>

	<div class="bar">
		<div class="seg" role="radiogroup" aria-label="View">
			<button role="radio" aria-checked={d.mode === 'lines'} onclick={() => crate.setMode(d, 'lines')}><Icon name="rows" size={16} /> Lines</button>
			<button role="radio" aria-checked={d.mode === 'text'} onclick={() => crate.setMode(d, 'text')}><Icon name="text" size={16} /> Text</button>
		</div>
		<button class="btn btn-ghost btn-sm" onclick={() => crate.swapVoices(d)}><Icon name="swap" size={16} /> Swap voices</button>
		{#if queued}<span class="flag"><Icon name="clock" size={14} /> Renders when the voice is ready</span>{/if}
	</div>

	{#if rendering || busyRow}
		{@const total = crate.renderingKeys.length}
		<div class="progress" role="status">
			<span>
				{#if busyRow}Making a new take of one line…{:else if total === 1}Updating an edited line…{:else}Rendering line {liveIdx + 1} of {total}{/if}
			</span>
			<span class="track"><span class="fill" style="width:{total > 1 ? ((liveIdx + Math.min(1, (studio.live?.seconds ?? 0) / Math.max(1, estSeconds(d.rows[liveIdx]?.text ?? '')))) / total) * 100 : 50}%"></span></span>
			<button class="btn btn-quiet btn-sm" onclick={() => crate.stop()}><Icon name="stop" size={14} /> Stop</button>
		</div>
	{:else if take && !shape && crate.partial(d)}
		<p class="notice">Only {take.lines.length} of {d.rows.filter((r) => r.text.trim()).length} lines were rendered before it stopped. <button class="link" onclick={() => crate.renderDraft(d)}>Render again</button> to make the whole conversation.</p>
	{:else if take && !shape}
		<p class="notice">Lines were added, removed or reordered since the last render. <button class="link" onclick={() => crate.renderDraft(d)}>Render again</button> to hear them in order.</p>
	{:else if editedRows.length}
		<p class="notice">{editedRows.length} {editedRows.length === 1 ? 'line has' : 'lines have'} changed since the render. <button class="link" onclick={primary}>Update {editedRows.length === 1 ? 'it' : 'them'}</button> (only those lines are re-made).</p>
	{/if}

	{#if d.mode === 'text' && parsed}
		<section class="text-mode" aria-label="Script text">
			<ParseFeedback
				{parsed}
				accepted={d.accepted}
				onswap={() => crate.swapVoices(d)}
				onvoice={(n, v) => crate.setSpeakerVoice(d, n, v)}
				onaccept={(t) => crate.acceptCustom(d, t)}
				onpick={(t, p) => crate.pickPreset(d, t, p)}
			/>
			<PauseText
				variant="ui"
				rows={10}
				maxHeight={560}
				label="Conversation script"
				placeholder="Anna: Wait, hold on... you actually got the apartment?&#10;Ben (happy): I did. <p:500> I, um... I still can't believe it."
				bind:value={() => d.text, (v) => crate.setText(d, v)}
			/>
			<p class="tip">One line per turn: <code>Name: text</code>. Add a tone after the name: <code>Ben (happy):</code>. A line without a name continues the previous speaker.</p>
		</section>
	{:else}
		<div class="tl" role="table" aria-label="Lines">
			{#if !mobile}
				<div class="th" role="row">
					<span role="columnheader">#</span>
					<span role="columnheader">Who</span>
					<span role="columnheader">Line</span>
					<span role="columnheader">Tone</span>
					<span role="columnheader" class="r">Time</span>
					<span role="columnheader" class="wcol">Wave</span>
					<span role="columnheader"><span class="sr-only">Actions</span></span>
				</div>
			{/if}
			{#each d.rows as r, i (r.key)}
				{@const st = rowState(r)}
				{@const ti = crate.takeIndex(d, r)}
				{@const line = take && ti >= 0 ? take.lines[ti] : null}
				{@const now = nowKey === r.key}
				{@const linePlaying = !!take && ti >= 0 && crate.isPlaying(take, ti)}
				{@const ri = crate.renderingKeys.indexOf(r.key)}
				{#if dropAt === i}<div class="drop" aria-hidden="true"></div>{/if}
				<div
					class="tr {r.speaker}"
					class:now
					class:dragging={dragKey === r.key}
					role="row"
					tabindex="-1"
					draggable={armed === r.key}
					ondragstart={(e) => {
						dragKey = r.key;
						e.dataTransfer?.setData('text/plain', r.key);
						if (e.dataTransfer) e.dataTransfer.effectAllowed = 'move';
					}}
					ondragend={() => {
						dragKey = null;
						dropAt = null;
						armed = null;
					}}
					ondragover={(e) => {
						if (!dragKey) return;
						e.preventDefault();
						const rect = e.currentTarget.getBoundingClientRect();
						dropAt = e.clientY < rect.top + rect.height / 2 ? i : i + 1;
					}}
					ondrop={(e) => {
						e.preventDefault();
						if (dropAt !== null) drop(dropAt);
					}}
				>
					<span class="c num" role="cell">
						{#if line}
							<button class="nbtn" aria-label="{linePlaying ? 'Stop' : 'Play'} line {i + 1}" onclick={() => take && crate.togglePlay(take, ti)}>
								<span class="n mono">{i + 1}</span>
								<span class="pi"><Icon name={linePlaying ? 'stop' : 'play'} size={16} /></span>
							</button>
						{:else}
							<span class="n mono solo">{i + 1}</span>
						{/if}
					</span>
					<span class="c who" role="cell">
						<button class="spk" onclick={() => crate.switchSpeaker(d, r)} title="Switch speaker" aria-label="Speaker {crate.nameOf(d, r)} ({VOICE_LABEL[r.speaker]}). Switch speaker">
							<span class="av {r.speaker}">{crate.nameOf(d, r) === VOICE_LABEL[r.speaker] ? VOICE_LABEL[r.speaker] : initial(crate.nameOf(d, r))}</span>
							<span class="nm">{crate.nameOf(d, r)}</span>
						</button>
					</span>
					<span class="c txt" role="cell">
						{#if editing === r.key}
							<div data-edit={r.key}>
								<PauseText
									variant="inline"
									rows={1}
									label="Line {i + 1} text"
									bind:value={() => r.text, (v) => setText(r, v)}
									onkeydown={(e) => {
										if (e.key === 'Escape' || (e.key === 'Enter' && !e.shiftKey && !e.metaKey && !e.ctrlKey && !e.altKey)) {
											e.preventDefault();
											editing = null;
										}
									}}
									onblur={() => setTimeout(() => editing === r.key && (editing = null), 160)}
								/>
							</div>
						{:else}
							<button class="tbtn" class:empty={!r.text.trim()} onclick={() => startEdit(r)} aria-label="Edit line {i + 1}: {r.text || 'empty'}">
								{#if r.text.trim()}<RichText text={r.text} />{:else}Write this line…{/if}
							</button>
						{/if}
					</span>
					<span class="c tone" role="cell">
						<Menu label="Tone for line {i + 1}: {toneName(r.tone)}" cls="tchip" role="dialog" align="start" minWidth="360px">
							{#snippet trigger()}
								<span class="tg" style="color:{r.tone.id === 'custom' ? 'var(--primary)' : TONE_COLORS[r.tone.id]}"><ToneGlyph id={r.tone.id} size={14} /></span>
								<span class="tlabel">{toneName(r.tone)}</span>
								{#if r.tone.id === 'custom'}<span class="exp xs">Exp</span>{/if}
							{/snippet}
							{#snippet children()}
								<div class="tpop">
									<p class="eyebrow">Tone for line {i + 1}</p>
									<ToneRibbon bind:tone={() => r.tone, (t) => setTone(r, t)} label="Tone for line {i + 1}" />
								</div>
							{/snippet}
						</Menu>
					</span>
					<span class="c dur mono" role="cell">
						{#if st === 'rendering'}
							<span class="spin" aria-hidden="true"></span>{fmtSec(studio.live?.seconds ?? 0)}
						{:else if st === 'queued'}
							<span class="ring" aria-hidden="true"></span><span class="q">queued</span>
						{:else if st === 'done' && (line || crate.liveTrack?.lineSecs[crate.renderingKeys.indexOf(r.key)])}
							<span class="ok"><Icon name="check" size={14} /></span>{fmtSec(line && !crate.rowLive(d, r) ? line.duration : (crate.liveTrack?.lineSecs[crate.renderingKeys.indexOf(r.key)] ?? 0))}
						{:else if st === 'done'}
							<span class="ok"><Icon name="check" size={14} /></span>
						{:else if st === 'failed'}
							<button class="retry" onclick={() => (take && ti >= 0 ? crate.regenerateRow(d, r) : crate.renderDraft(d))}><Icon name="x" size={14} /> retry</button>
						{:else if st === 'edited'}
							<span class="ed" title="Changed since the render: update to hear it">edited</span>
						{:else}
							<span class="est" title="Estimated">≈ {Math.round(estSeconds(r.text))} s</span>
						{/if}
					</span>
					<span class="c wv" class:stale={st === 'edited'} role="cell">
						{#if st === 'rendering'}
							<LiveBars values={crate.meter} color="var(--{r.speaker === 'female' ? 'she' : 'he'})" height={24} gap={4} thin />
						{:else if st === 'done' && rendering && crate.liveTrack?.lineChunks[ri]}
							<Wave peaks={crate.liveTrack.lineChunks[ri]} bars={22} height={24} progress={1} color="var(--{r.speaker === 'female' ? 'she' : 'he'})" />
						{:else if line}
							<Wave
								peaks={line.peaks}
								bars={22}
								height={24}
								color="var(--{r.speaker === 'female' ? 'she' : 'he'})"
								progress={linePlaying ? crate.pos / line.duration : now && playingAll && take ? (crate.pos - line.start) / line.duration : 0}
								rest="var(--text-3)"
							/>
						{:else}
							<span class="flat" aria-hidden="true"></span>
						{/if}
					</span>
					<span class="c act" role="cell">
						<button
							class="icon-btn sm"
							aria-label={st === 'rendering' ? `Stop line ${i + 1}` : line ? `New take of line ${i + 1}` : `Render to make line ${i + 1}`}
							title={line ? 'New take of this line (new seed)' : 'Render the conversation first'}
							disabled={noGpu || (!line && !!take)}
							onclick={() => crate.regenerateRow(d, r)}><Icon name={st === 'rendering' ? 'stop' : 'retake'} size={18} /></button
						>
						<Menu label="More for line {i + 1}" cls="icon-btn sm">
							{#snippet trigger()}<Icon name="more" size={18} />{/snippet}
							{#snippet children(close)}
								<button class="menu-item" role="menuitem" disabled={!line} onclick={() => (take && crate.togglePlay(take, ti), close())}><Icon name="play" size={16} /> Play line</button>
								<button class="menu-item" role="menuitem" onclick={() => (crate.switchSpeaker(d, r), close())}><Icon name="swap" size={16} /> Switch speaker</button>
								<button class="menu-item" role="menuitem" disabled={!line} onclick={() => (crate.toggleRowSeed(d, r), close())}>
									<Icon name={r.lockedSeed !== undefined ? 'unlock' : 'lock'} size={16} />
									{r.lockedSeed !== undefined ? 'Unlock seed' : 'Lock seed'}
									{#if line}<span class="meta">{r.lockedSeed ?? line.seed}</span>{/if}
								</button>
								<div class="menu-sep"></div>
								<button class="menu-item" role="menuitem" disabled={i === 0} onclick={() => (crate.moveRow(d, i, i - 1), close())}><Icon name="up" size={16} /> Move up</button>
								<button class="menu-item" role="menuitem" disabled={i === d.rows.length - 1} onclick={() => (crate.moveRow(d, i, i + 1), close())}><Icon name="down" size={16} /> Move down</button>
								<div class="menu-sep"></div>
								<button class="menu-item" role="menuitem" disabled={!line} onclick={() => (take && studio.download(take, 'wav', ti), close())}><Icon name="download" size={16} /> Download line · WAV</button>
								<button class="menu-item" role="menuitem" disabled={!line} onclick={() => (take && studio.download(take, 'mp3', ti), close())}><Icon name="download" size={16} /> Download line · MP3</button>
								{#if line}
									<p class="menu-label mono small">seed {line.seed} · first sound {(line.stats.firstAudioMs / 1000).toFixed(2)} s · {fmtSpeed(speedX(line.stats))}</p>
								{/if}
								<div class="menu-sep"></div>
								<button class="menu-item danger" role="menuitem" onclick={() => (crate.deleteRow(d, r), close())}><Icon name="trash" size={16} /> Delete line</button>
							{/snippet}
						</Menu>
						{#if !mobile}
							<span
								class="handle"
								role="button"
								tabindex="-1"
								aria-label="Drag to reorder line {i + 1}"
								title="Drag to reorder (or use ↑/↓ in the menu)"
								onpointerdown={() => (armed = r.key)}
								onpointerup={() => (armed = null)}><Icon name="drag" size={16} /></span
							>
						{/if}
					</span>
				</div>
			{/each}
			{#if dropAt === d.rows.length}<div class="drop" aria-hidden="true"></div>{/if}
		</div>
		<div class="add-row" role="presentation" ondragover={(e) => dragKey && (e.preventDefault(), (dropAt = d.rows.length))} ondrop={(e) => (e.preventDefault(), drop(d.rows.length))}>
			<button class="btn btn-ghost btn-sm" onclick={addLine}><Icon name="plus" size={16} /> Add line</button>
			{#if !mobile}<span class="hint">Drag <Icon name="drag" size={14} /> to reorder · click a name to switch speaker · click a line to edit</span>{/if}
		</div>
	{/if}
</div>

<style>
	.page {
		display: grid;
		gap: 18px;
		min-width: 0;
		container-type: inline-size;
	}
	.hero {
		display: grid;
		grid-template-columns: auto minmax(0, 1fr);
		grid-template-areas: 'cover info' 'cover acts';
		gap: 12px 20px;
		align-items: center;
	}
	@container (min-width: 1100px) {
		.hero {
			grid-template-columns: auto minmax(0, 1fr) auto;
			grid-template-areas: 'cover info acts';
		}
	}
	.cover {
		grid-area: cover;
		position: relative;
		display: flex;
		align-items: center;
		justify-content: center;
		width: 112px;
		height: 112px;
		border-radius: 14px;
		background:
			radial-gradient(120% 90% at 100% 0%, color-mix(in srgb, var(--cat) 30%, transparent), transparent 60%),
			#22252c;
		overflow: hidden;
	}
	.cover::after {
		content: '';
		position: absolute;
		inset: auto 0 0;
		height: 4px;
		background: var(--cat);
	}
	.cover .av {
		width: 48px;
		height: 48px;
		box-shadow: 0 0 0 3px #22252c;
		font-size: 12.5px;
	}
	.cover .av.he {
		margin-left: -10px;
	}
	.cover .av.she {
		position: relative;
		z-index: 1;
	}
	.info {
		grid-area: info;
		min-width: 0;
		display: grid;
		gap: 4px;
	}
	.info .eyebrow {
		display: flex;
		align-items: center;
		gap: 8px;
		flex-wrap: wrap;
	}
	.title {
		width: 100%;
		min-width: 0;
		padding: 2px 6px;
		margin-left: -6px;
		border: 0;
		border-radius: 8px;
		background: transparent;
		font: 700 30px/36px var(--font-display);
		letter-spacing: -0.02em;
		color: var(--text);
		outline: none;
	}
	.title:hover {
		background: var(--surface);
	}
	.title:focus-visible {
		background: var(--surface);
		box-shadow: 0 0 0 2px var(--primary);
	}
	.meta {
		display: flex;
		align-items: center;
		flex-wrap: wrap;
		gap: 6px 12px;
		color: var(--text-2);
		font-size: 13px;
	}
	.meta .who {
		display: inline-flex;
		align-items: center;
		gap: 6px;
		color: var(--text);
		font-weight: 500;
	}
	.stat {
		color: var(--text-3);
	}
	.stat.slow {
		color: var(--warning);
	}
	.acts {
		grid-area: acts;
		display: flex;
		flex-wrap: wrap;
		gap: 8px;
	}
	.bar {
		display: flex;
		align-items: center;
		gap: 10px;
		flex-wrap: wrap;
	}
	.flag {
		display: inline-flex;
		align-items: center;
		gap: 6px;
		color: var(--primary-text);
		font-size: 13px;
		font-weight: 600;
	}
	.progress {
		display: grid;
		grid-template-columns: auto minmax(0, 1fr) auto;
		align-items: center;
		gap: 14px;
		padding: 10px 10px 10px 16px;
		border-radius: 12px;
		background: var(--surface);
		box-shadow: inset 0 0 0 1px var(--line);
		font-weight: 600;
		font-size: 13.5px;
	}
	.progress .track {
		height: 6px;
		border-radius: 999px;
		background: var(--surface-3);
		overflow: hidden;
	}
	.progress .fill {
		display: block;
		height: 100%;
		background: var(--primary);
		border-radius: 999px;
		transition: width 300ms linear;
	}
	.notice {
		padding: 10px 14px;
		border-radius: 12px;
		background: color-mix(in srgb, var(--warning) 12%, transparent);
		font-size: 13.5px;
	}
	.link {
		color: var(--primary-text);
		font-weight: 600;
		text-decoration: underline;
		text-underline-offset: 2px;
	}

	/* tracklist */
	.tl {
		display: grid;
	}
	.th,
	.tr {
		display: grid;
		grid-template-columns: 40px 132px minmax(0, 1fr) 130px 78px 92px 112px;
		align-items: center;
		gap: 10px;
		padding: 0 8px;
	}
	.th {
		height: 34px;
		border-bottom: 1px solid var(--line);
		font: 600 11px/1 var(--font-ui);
		letter-spacing: 0.08em;
		text-transform: uppercase;
		color: var(--text-2);
	}
	.th .r {
		text-align: right;
	}
	@container (max-width: 860px) {
		.th,
		.tr {
			grid-template-columns: 36px 120px minmax(0, 1fr) 120px 72px 104px;
		}
		.wcol,
		.c.wv {
			display: none;
		}
	}
	.tr {
		position: relative;
		min-height: 60px;
		border-bottom: 1px solid var(--line);
		border-radius: 0;
		transition: background 140ms;
	}
	.tr:hover,
	.tr:focus-within {
		background: var(--surface);
	}
	.tr.now {
		background: var(--surface);
		box-shadow: inset 3px 0 0 var(--primary);
	}
	.tr.dragging {
		opacity: 0.4;
	}
	.drop {
		height: 3px;
		margin: -2px 0 -1px;
		border-radius: 3px;
		background: var(--primary);
		position: relative;
		z-index: 1;
	}
	.c {
		min-width: 0;
		display: flex;
		align-items: center;
	}
	.num .n {
		color: var(--text-2);
		font-size: 13px;
		width: 30px;
		text-align: center;
	}
	.nbtn {
		position: relative;
		display: grid;
		place-items: center;
		width: 32px;
		height: 32px;
		border-radius: 999px;
	}
	.nbtn .pi {
		position: absolute;
		inset: 0;
		display: grid;
		place-items: center;
		opacity: 0;
		color: var(--text);
	}
	.tr:hover .nbtn .n,
	.nbtn:focus-visible .n,
	.tr.now .nbtn .n {
		opacity: 0;
	}
	.tr:hover .nbtn .pi,
	.nbtn:focus-visible .pi,
	.tr.now .nbtn .pi {
		opacity: 1;
	}
	.tr.now .nbtn .pi {
		color: var(--primary-text);
	}
	.spk {
		display: inline-flex;
		align-items: center;
		gap: 8px;
		min-width: 0;
		padding: 4px 8px 4px 4px;
		border-radius: 999px;
	}
	.spk:hover {
		background: var(--surface-2);
	}
	.av {
		display: grid;
		place-items: center;
		flex: none;
		width: 28px;
		height: 28px;
		border-radius: 999px;
		color: #121318;
		font: 700 11px/1 var(--font-display);
	}
	.av.female,
	.av.she {
		background: #ff8fa3;
	}
	.av.male,
	.av.he {
		background: #7cc4ff;
	}
	.nm {
		font-weight: 600;
		white-space: nowrap;
		overflow: hidden;
		text-overflow: ellipsis;
	}
	.female .nm {
		color: var(--she);
	}
	.male .nm {
		color: var(--he);
	}
	.txt {
		padding: 8px 0;
	}
	.txt > div {
		width: 100%;
	}
	.tbtn {
		width: 100%;
		text-align: left;
		padding: 6px 8px;
		margin-left: -8px;
		border-radius: 8px;
		font-size: 14.5px;
		line-height: 1.45;
		color: var(--text);
	}
	.tbtn:hover {
		background: var(--surface-2);
	}
	.tbtn.empty {
		color: var(--text-3);
		font-style: italic;
	}
	.tone :global(.tchip) {
		display: inline-flex;
		align-items: center;
		gap: 6px;
		max-width: 100%;
		height: 30px;
		padding: 0 10px;
		border-radius: 999px;
		background: var(--surface-2);
		box-shadow: inset 0 0 0 1px var(--line);
		font-size: 13px;
	}
	.tone :global(.tchip:hover) {
		box-shadow: inset 0 0 0 1px var(--text-3);
	}
	.tg {
		display: grid;
		flex: none;
	}
	.tlabel {
		white-space: nowrap;
		overflow: hidden;
		text-overflow: ellipsis;
	}
	.xs {
		height: 16px;
		font-size: 9px;
		padding: 0 5px;
	}
	.tpop {
		display: grid;
		gap: 10px;
		padding: 8px;
		width: 340px;
		max-width: calc(100vw - 40px);
	}
	.dur {
		justify-content: flex-end;
		gap: 5px;
		font-size: 12.5px;
		color: var(--text);
		white-space: nowrap;
	}
	.dur .ok {
		color: var(--ok);
		display: grid;
	}
	.dur .q,
	.dur .est {
		color: var(--text-3);
	}
	.dur .ed {
		color: var(--warning);
		font-weight: 600;
	}
	.spin,
	.ring {
		width: 12px;
		height: 12px;
		border-radius: 999px;
		border: 2px solid var(--text-3);
		flex: none;
	}
	.spin {
		border-color: var(--primary) var(--primary) var(--surface-3) var(--surface-3);
		animation: spin 800ms linear infinite;
	}
	@keyframes spin {
		to {
			transform: rotate(360deg);
		}
	}
	.retry {
		display: inline-flex;
		align-items: center;
		gap: 4px;
		color: var(--error);
		font-weight: 600;
		font-size: 12.5px;
		padding: 4px 8px;
		border-radius: 999px;
		background: var(--error-tint);
	}
	.wv {
		height: 28px;
	}
	.wv.stale {
		opacity: 0.35;
	}
	.flat {
		display: block;
		width: 100%;
		height: 0;
		border-top: 2px dashed var(--line);
	}
	.act {
		justify-content: flex-end;
		gap: 0;
	}
	.handle {
		display: grid;
		place-items: center;
		width: 24px;
		height: 30px;
		color: var(--text-3);
		cursor: grab;
		opacity: 0;
		transition: opacity 140ms;
	}
	.tr:hover .handle,
	.tr:focus-within .handle {
		opacity: 1;
	}
	:global(.menu-item.danger) {
		color: var(--error);
	}
	.small {
		font-size: 11.5px;
		color: var(--text-2);
	}
	.stale {
		max-width: 240px;
		font-size: 12px;
		color: var(--warning);
	}
	.add-row {
		display: flex;
		align-items: center;
		gap: 14px;
		padding: 4px 0 8px;
	}
	.hint {
		display: inline-flex;
		align-items: center;
		gap: 4px;
		color: var(--text-3);
		font-size: 12.5px;
	}
	.text-mode {
		display: grid;
		gap: 12px;
	}
	.tip {
		color: var(--text-2);
		font-size: 13px;
	}
	.tip code {
		font: 12.5px var(--font-mono);
		padding: 1px 5px;
		border-radius: 5px;
		background: var(--surface-2);
	}

	/* phones: stacked rows */
	@media (max-width: 720px) {
		.hero {
			grid-template-areas: 'cover info' 'acts acts';
		}
		.cover {
			width: 84px;
			height: 84px;
		}
		.cover .av {
			width: 38px;
			height: 38px;
			font-size: 12px;
		}
		.title {
			font-size: 24px;
			line-height: 30px;
		}
		.acts :global(.btn) {
			flex: 1;
		}
		.tr {
			grid-template-columns: 30px minmax(0, 1fr) auto;
			grid-template-areas:
				'num who act'
				'num txt txt'
				'num tone dur';
			gap: 2px 8px;
			padding: 10px 4px;
		}
		.num {
			grid-area: num;
			align-self: start;
			padding-top: 2px;
		}
		.who {
			grid-area: who;
		}
		.txt {
			grid-area: txt;
			padding: 0;
		}
		.tone {
			grid-area: tone;
		}
		.dur {
			grid-area: dur;
		}
		.c.wv {
			display: none;
		}
		.act {
			grid-area: act;
		}
		.tbtn {
			margin-left: 0;
			padding: 4px 0;
		}
		.nbtn .n,
		.num .n {
			width: 26px;
		}
	}
</style>
