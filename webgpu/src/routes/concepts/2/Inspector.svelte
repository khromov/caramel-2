<!-- The inspector: edits the selected clip (text, voice, steps, seed, tone) and comps its takes. -->
<script lang="ts">
	import { tick } from 'svelte';
	import { STEPS, type Steps } from '../../../lib/app/studio.svelte';
	import type { Booth, Clip, ClipTake, Session } from './booth.svelte';
	import Icon from './Icon.svelte';
	import Menu from './Menu.svelte';
	import PauseField from './PauseField.svelte';
	import ToneChips from './ToneChips.svelte';
	import Wave from './Wave.svelte';
	import { MOD, PAUSES, VOICE_COLOR, VOICE_LABEL, hasBadPause, hasDigits, secs, speedX, toneColor, toneTag } from './ui';

	let { booth, session, pos, compact = false }: { booth: Booth; session: Session; pos: number; compact?: boolean } = $props();
	const studio = $derived(booth.studio);
	const clip = $derived(session.selected);
	const index = $derived(clip ? session.clips.indexOf(clip) : -1);
	const takes = $derived(clip ? [...clip.takes].reverse() : []);
	const active = $derived(clip?.active ?? null);
	const cstate = $derived(clip ? booth.clipState(clip) : "idle");
	const uid = $props.id();
	const STEP_OPTIONS: Steps[] = [7, 16];
	let field: PauseField | undefined = $state();

	// A clip added from a lane's + (or a phrase) takes the focus straight into its text.
	let seenFocus = -1;
	$effect(() => {
		const n = booth.focusReq;
		if (seenFocus === -1 || compact) seenFocus = n;
		else if (n !== seenFocus) {
			seenFocus = n;
			tick().then(() => field?.focus());
		}
	});

	const totalEst = $derived(
		session.clips.reduce((a, c) => a + c.duration, 0) + (Math.max(0, session.clips.length - 1) * studio.gapMs) / 1000
	);
	const speakHint = $derived(
		!studio.hasWebGPU ? 'WebGPU unavailable in this browser' : !studio.ready ? 'Available when the engine is ready' : ''
	);

	function playing(ct: ClipTake) {
		return studio.playing?.takeId === ct.take.id;
	}
	function setSeed(v: string) {
		const n = Number.parseInt(v.replace(/\D/g, ''), 10);
		if (Number.isFinite(n)) {
			studio.lockSeed(Math.min(999_999, Math.max(0, n)));
			booth.say(`Seed ${studio.seed} locked.`);
		}
	}
</script>

{#snippet seedControls(c: Clip | null)}
	<div class="grp">
		<label class="lbl" for="{uid}-seed">Seed</label>
		<input
			id="{uid}-seed"
			class="seed"
			class:locked={studio.seedLocked}
			inputmode="numeric"
			autocomplete="off"
			value={studio.live?.seed ?? studio.seed}
			data-tip={studio.seedLocked ? 'Locked: SPEAK reuses this seed' : 'Last seed used. Type a seed to lock it'}
			onchange={(e) => setSeed(e.currentTarget.value)}
			onkeydown={(e) => e.key === 'Enter' && setSeed(e.currentTarget.value)}
		/>
		<button
			type="button"
			class="ib"
			class:amber={studio.seedLocked}
			aria-pressed={studio.seedLocked}
			aria-label={studio.seedLocked ? 'Unlock seed' : 'Lock seed'}
			data-tip="{studio.seedLocked ? 'Locked: every SPEAK reuses this seed' : 'Unlocked: every take draws a new random seed'} ({MOD}L)"
			onclick={() => booth.toggleLock()}
		>
			<Icon name={studio.seedLocked ? 'lock' : 'unlock'} />
		</button>
		{#if c}
			<button
				type="button"
				class="ib dice"
				aria-label="New take"
				disabled={!booth.canRender || !c.text.trim()}
				data-tip={speakHint || `New take: a fresh seed, rendered now (Alt+Enter)${studio.seedLocked ? '; the lock moves to it' : ''}`}
				onclick={() => booth.speakClip(session, c, true)}
			>
				<Icon name="dice" />
			</button>
		{/if}
	</div>
{/snippet}

{#snippet stepsControl()}
	<div class="grp">
		<span class="lbl" id="{uid}-steps">Steps</span>
		<div class="seg" role="group" aria-labelledby="{uid}-steps">
			{#each STEP_OPTIONS as n (n)}
				<button type="button" aria-pressed={studio.steps === n} data-tip={STEPS[n].note} onclick={() => (booth.studio.steps = n)}>
					<Icon name={n === 7 ? 'bolt' : 'star'} size={12} />{n}
					<span class="sub">{STEPS[n].label}</span>
				</button>
			{/each}
		</div>
	</div>
{/snippet}

<section class="insp" class:compact aria-label="Inspector">
	{#if clip}
		<div class="cols">
		<div class="edit">
		<header>
			<h2>
				<span class="k">Inspector</span>
				<span class="sep">—</span>
				line {index + 1}
				<span class="vc" style:color={VOICE_COLOR[clip.speaker]}>· {VOICE_LABEL[clip.speaker]}</span>
				{#if active}<span class="muted">· take {takes.length - takes.indexOf(active)} of {takes.length}</span>{:else}<span class="muted">· no takes yet</span>{/if}
			</h2>
			{#if cstate === 'stale'}<span class="badge warn" data-tip="Text, voice or tone changed since this take was made. SPEAK renders it again.">edited</span>{/if}
			{#if cstate === 'interrupted'}<span class="badge err">interrupted</span>{/if}
			{#if cstate === 'rendering'}<span class="badge amber">rendering…</span>{/if}
			{#if cstate === 'queued'}<span class="badge">queued</span>{/if}
			<div class="acts">
				<button type="button" class="ib" aria-label="Move earlier" data-tip="Move earlier" disabled={index <= 0} onclick={() => booth.moveClip(session, clip, index - 1)}><Icon name="left" /></button>
				<button type="button" class="ib" aria-label="Move later" data-tip="Move later" disabled={index >= session.clips.length - 1} onclick={() => booth.moveClip(session, clip, index + 1)}><Icon name="right" /></button>
				<button type="button" class="ib" aria-label="Delete line" data-tip="Delete line" disabled={!!booth.job?.clipIds.includes(clip.id)} onclick={() => booth.removeClip(session, clip)}><Icon name="trash" /></button>
				{#if !compact}<button type="button" class="ib" aria-label="Close inspector (show session)" data-tip="Deselect: show the session" onclick={() => booth.select(null, session)}><Icon name="x" /></button>{/if}
			</div>
		</header>

		<div class="row text">
			<label class="lbl" for="{uid}-text">Text</label>
			<PauseField bind:this={field} bind:value={clip.text} id="{uid}-text" placeholder="Type a line. Hesitations like “um,” and pauses make it sound real." describedby="{uid}-hints" />
			<div class="pauses" role="group" aria-label="Insert a pause">
				<Icon name="pause" size={14} />
				{#each PAUSES as p (p.tag)}
					<button type="button" class="pbtn" aria-label="Insert a {p.label} pause" data-tip="Insert {p.tag} · {p.label} (Alt+{p.key})" onclick={() => field?.insert(p.tag)}>{p.dots}<span>{p.label.replace(' s', '')}</span></button>
				{/each}
				<Menu label="Writing tips" role="dialog" triggerClass="ib" triggerLabel="Writing tips" triggerTip="Writing tips" align="end" width="320px">
					{#snippet trigger()}<Icon name="help" />{/snippet}
					<div class="tips">
						<h3>Writing for Caramel-2</h3>
						<ul>
							<li><b>Pauses:</b> type <code>&lt;p:200&gt;</code>, <code>&lt;p:500&gt;</code> or <code>&lt;p:900&gt;</code> (or start with <code>&lt;p</code>). They are hints, not timers.</li>
							<li><b>Hesitations:</b> write them the way people say them: “um,” “I... I think so.”</li>
							<li><b>Numbers:</b> write them out as words (“twenty-five”, not “25”).</li>
							<li>Laughs and breaths come on their own; there is no tag for them.</li>
							<li>Keep a line to one to three sentences.</li>
						</ul>
					</div>
				</Menu>
			</div>
		</div>
		<p class="hints" id="{uid}-hints" aria-live="polite">
			{#if hasBadPause(clip.text)}<span class="warnline"><Icon name="warn" size={12} />Pauses are 200, 500 or 900 ms</span>{/if}
			{#if hasDigits(clip.text)}<span class="warnline"><Icon name="warn" size={12} />Numbers work best written out as words</span>{/if}
		</p>

		<div class="row ctrls">
			<div class="grp">
				<span class="lbl" id="{uid}-voice">Voice</span>
				<div class="seg voice" role="group" aria-labelledby="{uid}-voice">
					<button type="button" class="she" aria-pressed={clip.speaker === 'female'} data-tip="Female voice (she)" onclick={() => booth.setSpeaker(session, clip, 'female')}>SHE<span class="sub">female</span></button>
					<button type="button" class="he" aria-pressed={clip.speaker === 'male'} data-tip="Male voice (he)" onclick={() => booth.setSpeaker(session, clip, 'male')}>HE<span class="sub">male</span></button>
				</div>
			</div>
			{@render stepsControl()}
			{@render seedControls(clip)}
		</div>

		<div class="row tone">
			<span class="lbl">Tone</span>
			<div class="tonewrap">
				<ToneChips tone={clip.tone} customText={clip.customText} onchange={(t) => booth.setTone(clip, t)} {compact} />
			</div>
		</div>

		</div>
		<div class="takescol" aria-labelledby="{uid}-takes">
			<div class="th">
				<span class="lbl" id="{uid}-takes">Takes</span>
				{#if takes.length}<span class="cnt">{takes.length}</span><span class="thint">the checked take is on the timeline</span>{/if}
			</div>
			{#if !takes.length}
				<p class="empty">
					{#if cstate === 'rendering'}Rendering the first take…{:else}No takes yet. Press <b>SPEAK</b> ({MOD}↵) to render this line. Every SPEAK adds a take; compare them here and pick the one that sits on the timeline.{/if}
				</p>
			{:else}
				<div class="tlist" role="radiogroup" aria-label="Take on the timeline">
					{#each takes as ct (ct.key)}
						{@const on = ct === active}
						{@const sx = speedX(ct.take.stats.msPerPatch)}
						<div class="tk" class:on class:play={playing(ct)} style:--c={VOICE_COLOR[ct.take.voice]}>
							<button
								type="button"
								class="pick"
								role="radio"
								aria-checked={on}
								aria-label="Take {ct.n}, {secs(ct.take.duration)}, seed {ct.take.seed}"
								data-tip="T{ct.n} · {ct.take.voice === 'female' ? 'she' : 'he'} · {toneTag(ct.take.tone)} · seed {ct.take.seed} · 1st {Math.round(ct.take.stats.firstAudioMs)} ms · {sx.toFixed(1)}×"
								onclick={() => (clip.activeKey = ct.key)}
							>
								<i class="radio"></i>
								<b>T{ct.n}</b>
								<span class="mini"><Wave peaks={ct.take.peaks} color={on ? 'var(--c)' : '#7D8592'} bar={2} progress={playing(ct) ? pos / ct.take.duration : -1} /></span>
								<span class="dur">{ct.take.duration.toFixed(1)}s</span>
								<code class="sd">#{ct.take.seed}</code>
							</button>
							<button type="button" class="ib sm" aria-label={playing(ct) ? `Stop take ${ct.n}` : `Play take ${ct.n}`} onclick={() => booth.playTake(ct.take)}>
								<Icon name={playing(ct) ? 'stop' : 'play'} size={12} />
							</button>
						</div>
						{#if on}
							<div class="tdet" style:--c={VOICE_COLOR[ct.take.voice]}>
								<span class="meta">
									<span class="tt"><i style:background={toneColor(ct.take.tone)}></i>{toneTag(ct.take.tone)}</span>
									<span>1st <code>{Math.round(ct.take.stats.firstAudioMs)} ms</code></span>
									<span class:slow={sx < 1} data-tip={sx < 1 ? 'Slower than real time on this GPU. 7 steps plays live.' : 'Speed vs real time'}><code>{sx.toFixed(1)}×</code></span>
									<span>{ct.take.steps} steps</span>
								</span>
								<span class="dacts">
									<button type="button" class="btn sm" data-tip="Lock this take's seed ({ct.take.seed}) for the next SPEAK" onclick={() => booth.lockTakeSeed(ct)} aria-label="Lock this take's seed, {ct.take.seed}"><Icon name="lock" size={12} />Lock</button>
									<button type="button" class="btn sm" data-tip="Restore this take's text, voice, tone, steps and seed (locks the seed)" onclick={() => booth.recreate(session, clip, ct)}><Icon name="recreate" size={12} />Recreate</button>
									<button type="button" class="btn sm" aria-label="Download take {ct.n} as WAV" onclick={() => booth.exportClip(clip, 'wav')}><Icon name="download" size={12} />WAV</button>
									<button type="button" class="btn sm" aria-label="Download take {ct.n} as MP3" onclick={() => booth.exportClip(clip, 'mp3')}><Icon name="download" size={12} />MP3</button>
									<button type="button" class="ib sm" aria-label="Remove take {ct.n}" data-tip="Remove this take" onclick={() => booth.removeClipTake(clip, ct)}><Icon name="trash" size={12} /></button>
								</span>
							</div>
						{/if}
					{/each}
				</div>
			{/if}
		</div>
		</div>
	{:else}
		<header>
			<h2><span class="k">Session</span><span class="sep">—</span>{session.title}</h2>
			<span class="muted">{session.clips.length} clip{session.clips.length === 1 ? '' : 's'} · {session.renderedCount} rendered · ≈ {Math.round(totalEst)} s</span>
		</header>
		<div class="row">
			<label class="lbl" for="{uid}-title">Title</label>
			<input id="{uid}-title" class="inp" bind:value={session.title} />
			<label class="lbl gapl" for="{uid}-gap">Gap</label>
			<input id="{uid}-gap" class="inp num" type="number" min="0" max="2000" step="50" bind:value={booth.studio.gapMs} />
			<span class="unit">ms between lines</span>
		</div>
		<div class="row ctrls">
			{@render stepsControl()}
			{@render seedControls(null)}
		</div>
		<div class="row">
			<span class="lbl">Render</span>
			<div class="btnrow">
				<button type="button" class="btn primary" disabled={!booth.canRender || !session.pendingClips.length} data-tip={speakHint || `Render every clip without a current take (${MOD}↵)`} onclick={() => booth.renderPending(session)}>
					<Icon name="record" size={12} />Render {session.pendingClips.length} pending
				</button>
				<button type="button" class="btn" disabled={!booth.canRender || !session.clips.length} data-tip={speakHint || `Render all clips again with new takes (${MOD}⇧↵)`} onclick={() => booth.renderAll(session)}>
					<Icon name="take" />Render all
				</button>
				<button type="button" class="btn" disabled={!session.renderedCount} data-tip="Play the takes on the timeline (Space)" onclick={() => booth.playSession(session)}>
					<Icon name={booth.mixPlaying ? 'stop' : 'play'} size={12} />{booth.mixPlaying ? 'Stop' : 'Play session'}
				</button>
				<button type="button" class="btn" disabled={!session.renderedCount && !booth.canRender} onclick={() => booth.exportSession(session, 'wav')}><Icon name="download" />WAV</button>
				<button type="button" class="btn" disabled={!session.renderedCount && !booth.canRender} onclick={() => booth.exportSession(session, 'mp3')}><Icon name="download" />MP3</button>
			</div>
		</div>
		<p class="help">
			Click a clip to edit it · drag clips to reorder · drop one on the other lane to switch speaker · double-click a phrase to add it ·
			<kbd>{MOD}↵</kbd> speak · <kbd>Space</kbd> play · <kbd>L</kbd> lock seed
		</p>
	{/if}
</section>

<style>
	.insp {
		display: flex;
		flex-direction: column;
		gap: 8px;
		padding: 10px 16px 12px;
		min-width: 0;
	}
	header {
		display: flex;
		align-items: center;
		gap: 8px;
		min-height: 28px;
	}
	h2 {
		margin: 0;
		font: 600 11px/1 var(--sans);
		letter-spacing: 0.08em;
		text-transform: uppercase;
		color: var(--text);
		white-space: nowrap;
		overflow: hidden;
		text-overflow: ellipsis;
	}
	.k {
		color: var(--text-2);
	}
	.sep {
		color: var(--text-3);
		margin: 0 4px;
	}
	.muted {
		color: var(--text-2);
		font-size: 12px;
		letter-spacing: 0;
		text-transform: none;
		font-weight: 400;
	}
	h2 .muted {
		font-size: 11px;
		letter-spacing: 0.08em;
		text-transform: uppercase;
		font-weight: 600;
	}
	.acts {
		margin-left: auto;
		display: flex;
		gap: 2px;
	}
	.row {
		display: flex;
		align-items: center;
		gap: 10px;
		min-width: 0;
	}
	.row.text {
		align-items: flex-start;
	}
	.row.text .lbl {
		padding-top: 9px;
	}
	.lbl {
		flex: none;
		width: 44px;
		font: 600 10px/1 var(--sans);
		letter-spacing: 0.08em;
		text-transform: uppercase;
		color: var(--text-2);
	}
	.grp .lbl {
		width: auto;
	}
	.gapl {
		width: auto;
		margin-left: 8px;
	}
	.pauses {
		display: flex;
		align-items: center;
		gap: 2px;
		color: var(--text-3);
		padding-top: 3px;
	}
	.pbtn {
		display: inline-flex;
		align-items: center;
		gap: 3px;
		height: 26px;
		padding: 0 7px;
		border: 1px solid var(--line);
		border-radius: 4px;
		background: var(--panel-2);
		color: var(--amber);
		font: 700 12px/1 var(--mono);
		cursor: pointer;
	}
	.pbtn span {
		color: var(--text-2);
		font-weight: 500;
		font-size: 11px;
	}
	.pbtn:hover {
		border-color: var(--line-2);
		background: var(--line);
	}
	.hints {
		margin: -4px 0 0 54px;
		display: flex;
		gap: 14px;
		min-height: 0;
		font-size: 12px;
		color: var(--warn);
	}
	.hints:empty {
		display: none;
	}
	.warnline {
		display: inline-flex;
		align-items: center;
		gap: 5px;
	}
	.ctrls {
		gap: 18px;
		flex-wrap: wrap;
		row-gap: 8px;
	}
	.ctrls > .grp:first-child {
		margin-left: 0;
	}
	.grp {
		display: flex;
		align-items: center;
		gap: 6px;
	}
	.ctrls > .grp:first-child .lbl {
		width: 44px;
	}
	.seg {
		display: inline-flex;
		border: 1px solid var(--line);
		border-radius: 4px;
		overflow: hidden;
		background: var(--bg);
	}
	.seg button {
		display: inline-flex;
		align-items: center;
		gap: 5px;
		height: 26px;
		padding: 0 10px;
		border: 0;
		background: none;
		color: var(--text-2);
		font: 600 12px/1 var(--mono);
		cursor: pointer;
	}
	.seg button + button {
		border-left: 1px solid var(--line);
	}
	.seg button:hover {
		color: var(--text);
	}
	.seg button[aria-pressed='true'] {
		background: var(--line);
		color: var(--text);
	}
	.sub {
		font: 500 10px/1 var(--sans);
		color: var(--text-3);
		text-transform: uppercase;
		letter-spacing: 0.06em;
	}
	.voice .she[aria-pressed='true'] {
		background: color-mix(in srgb, var(--she) 22%, transparent);
		color: var(--she);
	}
	.voice .he[aria-pressed='true'] {
		background: color-mix(in srgb, var(--he) 22%, transparent);
		color: var(--he);
	}
	.voice button[aria-pressed='true'] .sub {
		color: inherit;
		opacity: 0.75;
	}
	.ib.dice {
		border: 1px solid var(--line);
		background: var(--panel-2);
		color: var(--text);
	}
	.ib.dice:hover:not(:disabled) {
		border-color: var(--line-2);
		background: var(--line);
	}
	.seed {
		width: 76px;
		height: 28px;
		padding: 0 8px;
		border: 1px solid var(--line);
		border-radius: 4px;
		background: var(--bg);
		color: var(--text);
		font: 500 13px/1 var(--mono);
		text-align: right;
	}
	.seed.locked {
		border-color: var(--amber);
		color: var(--amber);
	}
	.row.tone {
		align-items: flex-start;
	}
	.row.tone .lbl {
		padding-top: 8px;
	}
	.tonewrap {
		flex: 1;
		min-width: 0;
	}
	.cols {
		display: grid;
		grid-template-columns: minmax(0, 1fr) 348px;
		gap: 18px;
	}
	.edit {
		display: flex;
		flex-direction: column;
		gap: 8px;
		min-width: 0;
		container-type: inline-size;
	}
	@container (max-width: 660px) {
		.ctrls .sub {
			display: none;
		}
		.ctrls {
			gap: 14px;
		}
	}
	.takescol {
		display: flex;
		flex-direction: column;
		gap: 4px;
		min-width: 0;
		max-height: 222px;
		padding-left: 16px;
		border-left: 1px solid var(--line);
	}
	.th {
		display: flex;
		align-items: center;
		gap: 8px;
		height: 28px;
	}
	.th .lbl {
		width: auto;
	}
	.cnt {
		font: 600 10px/1 var(--mono);
		color: var(--text);
		background: var(--line);
		padding: 3px 5px;
		border-radius: 2px;
	}
	.thint {
		margin-left: auto;
		font-size: 11px;
		color: var(--text-3);
	}
	.empty {
		margin: 0;
		color: var(--text-2);
		font-size: 12px;
		line-height: 1.55;
	}
	.tlist {
		display: flex;
		flex-direction: column;
		gap: 3px;
		flex: 1;
		min-height: 0;
		overflow-y: auto;
		scrollbar-width: thin;
		padding: 1px;
	}
	.tk {
		display: flex;
		align-items: center;
		height: 28px;
		border: 1px solid transparent;
		border-radius: 4px;
		background: var(--bg);
		padding-right: 2px;
	}
	.tk:hover {
		border-color: var(--line);
	}
	.tk.on {
		border-color: color-mix(in srgb, var(--c) 70%, transparent);
		background: color-mix(in srgb, var(--c) 9%, var(--bg));
		border-radius: 4px 4px 0 0;
	}
	.tk.play {
		box-shadow: 0 0 0 1px var(--amber);
	}
	.pick {
		flex: 1;
		min-width: 0;
		display: flex;
		align-items: center;
		gap: 8px;
		height: 100%;
		padding: 0 6px 0 8px;
		border: 0;
		background: none;
		color: var(--text-2);
		font: 600 11px/1 var(--mono);
		cursor: pointer;
	}
	.tk.on .pick {
		color: var(--text);
	}
	.radio {
		width: 10px;
		height: 10px;
		border-radius: 50%;
		border: 1.5px solid var(--text-3);
		flex: none;
	}
	.tk.on .radio {
		border-color: var(--c);
		background: radial-gradient(circle, var(--c) 0 2.4px, transparent 3px);
	}
	.mini {
		display: block;
		flex: 1;
		min-width: 30px;
		height: 18px;
	}
	.dur {
		font-weight: 500;
		color: var(--text);
	}
	.sd {
		font: 500 10.5px var(--mono);
		color: var(--text-3);
		min-width: 52px;
		text-align: right;
	}
	.tdet {
		display: flex;
		flex-direction: column;
		gap: 6px;
		margin-top: -3px;
		padding: 6px 8px 7px;
		border: 1px solid color-mix(in srgb, var(--c) 70%, transparent);
		border-top: 0;
		border-radius: 0 0 4px 4px;
		background: color-mix(in srgb, var(--c) 5%, var(--bg));
	}
	.meta {
		display: flex;
		align-items: center;
		gap: 10px;
		font-size: 11.5px;
		color: var(--text-2);
		white-space: nowrap;
	}
	.meta code {
		font: 500 11.5px var(--mono);
		color: var(--text);
	}
	.meta .slow code {
		color: var(--warn);
	}
	.tt {
		display: inline-flex;
		align-items: center;
		gap: 5px;
		text-transform: lowercase;
	}
	.tt i {
		width: 6px;
		height: 6px;
		border-radius: 50%;
	}
	.dacts {
		display: flex;
		gap: 4px;
		flex-wrap: wrap;
	}
	.inp {
		height: 28px;
		padding: 0 8px;
		border: 1px solid var(--line);
		border-radius: 4px;
		background: var(--bg);
		color: var(--text);
		font: 500 13px var(--sans);
		width: 280px;
	}
	.inp.num {
		width: 72px;
		font-family: var(--mono);
	}
	.unit {
		color: var(--text-2);
		font-size: 12px;
	}
	.btnrow {
		display: flex;
		flex-wrap: wrap;
		gap: 6px;
	}
	.help {
		margin: 4px 0 0;
		color: var(--text-2);
		font-size: 12px;
		line-height: 1.7;
	}
	.help kbd {
		font: 500 11px var(--mono);
		color: var(--text);
		background: var(--panel-2);
		border: 1px solid var(--line);
		border-radius: 3px;
		padding: 1px 5px;
	}
	.tips h3 {
		margin: 6px 8px 6px;
		font: 600 11px var(--sans);
		letter-spacing: 0.08em;
		text-transform: uppercase;
		color: var(--text-2);
	}
	.tips ul {
		margin: 0;
		padding: 0 12px 8px 26px;
		font-size: 12px;
		line-height: 1.55;
		color: var(--text);
	}
	.tips li + li {
		margin-top: 4px;
	}
	.tips code {
		font: 11px var(--mono);
		color: var(--amber);
	}

	/* mobile bottom sheet */
	.compact {
		padding: 4px 16px 16px;
		gap: 10px;
	}
	.compact .row {
		flex-wrap: wrap;
	}
	.compact .row.text {
		flex-direction: column;
		align-items: stretch;
		gap: 6px;
	}
	.compact .row.text .lbl,
	.compact .row.tone .lbl {
		padding-top: 0;
	}
	.compact .row.tone {
		flex-direction: column;
		align-items: stretch;
		gap: 6px;
	}
	.compact .hints {
		margin-left: 0;
		flex-wrap: wrap;
	}
	.compact .ctrls {
		gap: 10px 14px;
	}
	.compact .ctrls > .grp:first-child .lbl {
		width: auto;
	}
	.compact .cols {
		grid-template-columns: minmax(0, 1fr);
		gap: 14px;
	}
	.compact .edit {
		gap: 10px;
	}
	.compact .takescol {
		max-height: none;
		padding: 10px 0 0;
		border-left: 0;
		border-top: 1px solid var(--line);
	}
	.compact .tk {
		height: 36px;
	}
	.compact .meta {
		flex-wrap: wrap;
		white-space: normal;
		row-gap: 4px;
	}
	.compact .inp {
		width: 100%;
	}
</style>
