<!--
  One line as a voice-note bubble. She (female) on the left, He (male) on the right.
  States: unrendered (dashed), queued, streaming (typing dots → growing bars), finished-in-render,
  rendered (play, waveform, time), changed since its take, failed (GPU reset).
-->
<script lang="ts">
	import type { Tone } from '../app/tones';
	import { FORMATS, STEPS, type Steps } from '../app/studio.svelte';
	import type { Bubble, Chat, ThreadApp } from './thread.svelte';
	import FormatGlyph from './FormatGlyph.svelte';
	import Icon from './Icon.svelte';
	import ToneGlyph from './ToneGlyph.svelte';
	import PauseText from './PauseText.svelte';
	import Waveform from './Waveform.svelte';
	import TonePicker from './TonePicker.svelte';
	import TagArea from './TagArea.svelte';
	import { floating } from './float';
	import { clock, firstSound, speedX, toneName, VOICE_LABEL, prefersReducedMotion } from './util';

	interface Props {
		app: ThreadApp;
		chat: Chat;
		b: Bubble;
		index: number;
		readonly?: boolean;
		groupStart?: boolean;
		groupEnd?: boolean;
		dim?: boolean;
		ondrop?: (uid: number, to: number) => void;
	}
	let { app, chat, b, index, readonly = false, groupStart = true, groupEnd = true, dim = false, ondrop }: Props = $props();

	const s = $derived(app.s);
	const t = $derived(b.take);
	const side = $derived(b.speaker === 'female' ? 'she' : 'he');
	const name = $derived(chat.nameOf(b));
	const isLive = $derived(app.liveUid() === b.uid && !!app.gen && app.gen.chatId === chat.id);
	const live = $derived(isLive ? s.live : null);
	const queued = $derived(!isLive && app.isQueued(b.uid));
	const done = $derived(app.doneSecs[b.uid]);
	const prog = $derived(app.progressFor(b));
	const playing = $derived(prog !== null && !!t && s.playing?.takeId === t.id);
	const heard = $derived(prog !== null && prog > 0 && prog < 1);
	const canMake = $derived(s.ready || s.busy);
	const seedLocked = $derived(!!t && s.seedLocked && s.seed === t.seed);
	const lv = $derived(isLive || heard ? app.level : 0);
	const solo = $derived(chat.kind === 'solo');

	let menuOpen = $state(false);
	let toneOpen = $state(false);
	let info = $state(false);
	let editing = $state(false);
	let editText = $state('');
	let moreBtn: HTMLButtonElement | undefined = $state();
	let toneBtn: HTMLButtonElement | undefined = $state();
	let row: HTMLDivElement | undefined = $state();
	let slide = $state('');

	// Replay a short slide when the bubble changes side.
	let lastFlip = -1;
	$effect(() => {
		const f = b.flipped;
		if (lastFlip >= 0 && f !== lastFlip && !prefersReducedMotion()) {
			slide = b.speaker === 'female' ? 'from-right' : 'from-left';
			setTimeout(() => (slide = ''), 240);
		}
		lastFlip = f;
	});

	function pickTone(tone: Tone) {
		toneOpen = false;
		app.retone(chat, b, tone);
	}
	function act(fn: () => void) {
		menuOpen = false;
		fn();
	}
	function startEdit() {
		editText = b.text;
		editing = true;
	}
	function saveEdit() {
		app.editText(b, editText);
		editing = false;
	}
	function setSteps(v: Steps | null) {
		b.steps = v;
		app.say(v ? `This line uses ${STEPS[v].label} quality.` : 'This line uses the thread setting.');
	}

	/** Drag to reorder (desktop): the handle arms the row; rows accept drops above/below. */
	function dnd(node: HTMLElement) {
		const zone = (e: DragEvent) => {
			const r = node.getBoundingClientRect();
			return e.clientY < r.top + r.height / 2 ? 'before' : 'after';
		};
		const clear = () => node.classList.remove('drop-before', 'drop-after');
		const start = (e: DragEvent) => {
			e.dataTransfer?.setData('text/x-thread-uid', String(b.uid));
			if (e.dataTransfer) e.dataTransfer.effectAllowed = 'move';
			node.classList.add('dragging');
		};
		const over = (e: DragEvent) => {
			if (readonly || !e.dataTransfer?.types.includes('text/x-thread-uid')) return;
			e.preventDefault();
			clear();
			node.classList.add(`drop-${zone(e)}`);
		};
		const drop = (e: DragEvent) => {
			const uid = Number(e.dataTransfer?.getData('text/x-thread-uid'));
			clear();
			if (!uid || uid === b.uid) return;
			e.preventDefault();
			ondrop?.(uid, zone(e) === 'before' ? index : index + 1);
		};
		const end = () => {
			node.classList.remove('dragging');
			node.draggable = false;
		};
		node.addEventListener('dragstart', start);
		node.addEventListener('dragover', over);
		node.addEventListener('dragleave', clear);
		node.addEventListener('drop', drop);
		node.addEventListener('dragend', end);
		return {
			destroy() {
				node.removeEventListener('dragstart', start);
				node.removeEventListener('dragover', over);
				node.removeEventListener('dragleave', clear);
				node.removeEventListener('drop', drop);
				node.removeEventListener('dragend', end);
			}
		};
	}
</script>

<div
	class="row {side} {slide}"
	class:first={groupStart}
	class:last={groupEnd}
	class:dim
	class:solo
	id="b-{b.uid}"
	bind:this={row}
	use:dnd
>
	<div class="avs" aria-hidden="true">
		{#if groupEnd}
			<span class="av {side}" style="--lv: {lv}">{name.slice(0, 1).toUpperCase()}</span>
		{/if}
	</div>

	<div class="col">
		{#if groupStart}
			<div class="who"><span class="nm">{name}</span>{#if name !== VOICE_LABEL[b.speaker]}<span class="vc">{VOICE_LABEL[b.speaker]}</span>{/if}{#if !readonly}<span class="ln">line {index + 1}</span>{/if}</div>
		{/if}

		<div
			class="bubble"
			class:dashed={!readonly && !t && !isLive && !done}
			class:stale={!readonly && !!t && !b.current && !isLive}
			class:failed={!!b.failed}
			class:live={isLive}
			class:heard
			role="group"
			aria-label="Line {index + 1}, {name} ({VOICE_LABEL[b.speaker]}), {toneName(b.tone)}"
		>
			{#if b.failed}
				<span class="bang" title="Not finished">!</span>
			{/if}
			{#if editing}
				<div class="edit">
					<TagArea
						bind:value={editText}
						label="Edit line {index + 1}"
						onkeydown={(e) => {
							if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
								e.preventDefault();
								saveEdit();
							} else if (e.key === 'Escape') {
								e.preventDefault();
								e.stopPropagation();
								editing = false;
							}
						}}
					/>
					<div class="edit-actions">
						<button class="txt" onclick={() => (editing = false)}>Cancel</button>
						<button class="txt strong" onclick={saveEdit}>Save</button>
					</div>
				</div>
			{:else}
				<p class="text"><PauseText text={b.text} /></p>
			{/if}

			{#if !readonly}
				<div class="player">
					{#if isLive && live}
						{#if live.firstAudioMs === null}
							<span class="typing" aria-label="Generating"><i></i><i></i><i></i></span>
						{:else}
							<span class="livebars"><Waveform live peaks={live.levels} /></span>
						{/if}
						<span class="time mono">{clock(live.seconds)}</span>
						{#if live.playback === 'held'}
							<span
								class="held"
								title={live.bestOf > 1
									? 'Generating 4 takes in parallel and picking the cleanest. Plays once ready.'
									: 'This GPU is slower than real time at this quality, so the line plays once it is finished instead of stuttering.'}
							>{live.bestOf > 1 ? `Best of ${live.bestOf}${live.finishedTakes ? ` (${live.finishedTakes}/${live.bestOf})` : ''} · Plays when ready` : 'Plays when ready'}</span>
						{/if}
						<span class="sp"></span>
						<span class="mono dim2">#{live.seed}</span>
					{:else if queued}
						<span class="state"><Icon name="clock" size={15} /> Queued</span>
					{:else if done !== undefined}
						<span class="state ok"><Icon name="check" size={15} /> Done</span>
						<span class="time mono">{clock(done)}</span>
					{:else if b.failed}
						<span class="state err">Not finished · {b.failed}</span>
						<button class="mini" onclick={() => app.retryFailed(chat, b)}><Icon name="retake" size={14} />Retry</button>
					{:else if t}
						<button
							class="play"
							aria-label="{playing ? 'Stop' : 'Play'} line {index + 1}, take {b.v + 1}"
							onclick={() => app.playBubble(b)}
						>
							<Icon name={playing ? 'stop' : 'play'} size={16} />
						</button>
						<Waveform peaks={t.peaks} progress={prog ?? 0} bars={30} />
						<span class="time mono">{heard ? clock((prog ?? 0) * t.duration) : clock(t.duration)}</span>
					{:else}
						<span class="state">Not rendered</span>
						{#if canMake}
							<button class="mini" onclick={() => app.renderOne(chat, b)}><Icon name="wave" size={14} />Render</button>
						{/if}
					{/if}
				</div>
				{#if t && !b.current && !isLive && !b.failed}
					<p class="note">
						Changed since this take.
						{#if canMake}<button class="link" onclick={() => app.newTake(chat, b)}>Make a new take</button>{/if}
					</p>
				{/if}
			{/if}

			<div class="meta">
				{#if readonly}
					<span class="tone ro" style="--tc: var(--t-{b.tone.id})"><ToneGlyph id={b.tone.id} size={12} />{toneName(b.tone)}</span>
				{:else}
					<button
						bind:this={toneBtn}
						class="tone"
						style="--tc: var(--t-{b.tone.id})"
						aria-haspopup="menu"
						aria-expanded={toneOpen}
						aria-label="Tone: {toneName(b.tone)}. Change tone"
						title={b.tone.id === 'custom' ? `Custom tone (experimental): ${b.tone.text}` : 'Change tone'}
						onclick={() => (toneOpen = !toneOpen)}
					>
						<ToneGlyph id={b.tone.id} size={12} /><span class="tl">{toneName(b.tone)}</span>
					</button>
				{/if}
				{#if t && !readonly}
					<span class="seed mono" title="Seed of this take">#{t.seed}</span>
					<button
						class="ico lock"
						class:on={seedLocked}
						aria-pressed={seedLocked}
						aria-label={seedLocked ? `Seed ${t.seed} locked. Unlock` : `Lock this take's seed (${t.seed})`}
						title={seedLocked ? 'Seed locked to this take' : "Lock this take's seed"}
						onclick={() => app.lockTake(t)}
					>
						<Icon name={seedLocked ? 'lock' : 'unlock'} size={14} />
					</button>
				{/if}
				{#if b.versions.length > 1}
					<span class="pager" role="group" aria-label="Takes of this line">
						<button class="ico" aria-label="Previous take" disabled={b.v === 0} onclick={() => (b.v = b.v - 1)}><Icon name="chevL" size={14} /></button>
						<span class="mono" aria-live="polite">{b.v + 1}/{b.versions.length}</span>
						<button class="ico" aria-label="Next take" disabled={b.v >= b.versions.length - 1} onclick={() => (b.v = b.v + 1)}><Icon name="chevR" size={14} /></button>
					</span>
				{/if}
				{#if b.steps}<span class="steps" title="This line uses {STEPS[b.steps].label} quality">{STEPS[b.steps].label}</span>{/if}
				<span class="sp"></span>
				{#if !readonly}
					{#if canMake && !isLive}
						<button class="ico mobile-only" aria-label="New take of line {index + 1}" onclick={() => app.newTake(chat, b)}><Icon name="retake" size={15} /></button>
					{/if}
					<button
						bind:this={moreBtn}
						class="ico"
						aria-label="More for line {index + 1}"
						aria-haspopup="menu"
						aria-expanded={menuOpen}
						onclick={() => (menuOpen = !menuOpen)}
					>
						<Icon name="more" size={16} />
					</button>
				{/if}
			</div>

			{#if info && t}
				<dl class="info">
					<div><dt>Seed</dt><dd class="mono">{t.seed}</dd></div>
					<div><dt>Quality</dt><dd>{STEPS[t.steps].label}{(t.bestOf ?? 1) > 1 ? ` · Best of ${t.bestOf}` : ''}</dd></div>
					<div><dt>Format</dt><dd>{#if FORMATS[t.format]}<FormatGlyph id={t.format} size={13} /> {/if}{FORMATS[t.format]?.short ?? t.format}</dd></div>
					<div><dt>Length</dt><dd class="mono">{t.duration.toFixed(2)} s</dd></div>
					<div><dt>First sound</dt><dd class="mono">{firstSound(t.stats)}</dd></div>
					<div><dt>Speed</dt><dd class="mono" class:warn={speedX(t.stats) < 1 && (t.bestOf ?? 1) === 1}>{speedX(t.stats).toFixed(1)}× real time</dd></div>
				</dl>
			{/if}
		</div>
	</div>

	{#if !readonly}
		<div class="tools">
			{#if canMake && !isLive}
				<button class="tool" aria-label="New take of line {index + 1}" title="New take (new seed)" onclick={() => app.newTake(chat, b)}><Icon name="retake" size={16} /></button>
			{/if}
			{#if !solo || chat.bubbles.length > 1}
				<button
					class="tool grip"
					aria-label="Drag to reorder line {index + 1} (or use Move up / Move down in the menu)"
					title="Drag to reorder"
					onpointerdown={() => row && (row.draggable = true)}
					onpointerup={() => row && (row.draggable = false)}
				>
					<Icon name="grip" size={16} />
				</button>
			{/if}
		</div>
	{/if}
</div>

{#if toneOpen}
	<div use:floating={{ anchor: toneBtn, onclose: () => (toneOpen = false) }}>
		<TonePicker
			value={b.tone}
			recent={app.customTones}
			onpick={pickTone}
			note={canMake ? 'Picking a tone makes a new take of this line.' : 'The line renders with this tone when the voice is ready.'}
		/>
	</div>
{/if}

{#if menuOpen}
	<div class="menu" role="menu" aria-label="Line {index + 1}" use:floating={{ anchor: moreBtn, onclose: () => (menuOpen = false), align: 'end' }}>
		{#if t}
			<button role="menuitem" onclick={() => act(() => app.playBubble(b))}><Icon name={playing ? 'stop' : 'play'} size={16} />{playing ? 'Stop' : 'Play'}</button>
			<button role="menuitem" onclick={() => act(() => (info = !info))}><Icon name="info" size={16} />{info ? 'Hide info' : 'Info'}</button>
		{/if}
		{#if canMake}
			<button role="menuitem" onclick={() => act(() => app.newTake(chat, b))}><Icon name="retake" size={16} />New take<kbd>new seed</kbd></button>
		{/if}
		<hr />
		<button role="menuitem" disabled={index === 0} onclick={() => act(() => app.move(chat, b, -1))}><Icon name="up" size={16} />Move up</button>
		<button role="menuitem" disabled={index === chat.bubbles.length - 1} onclick={() => act(() => app.move(chat, b, 1))}><Icon name="down" size={16} />Move down</button>
		{#if !solo}
			<button role="menuitem" onclick={() => act(() => app.switchSpeaker(chat, b))}><Icon name="swap" size={16} />Switch to {b.speaker === 'female' ? `${chat.names.male} (He)` : `${chat.names.female} (She)`}</button>
		{:else}
			<button role="menuitem" onclick={() => act(() => app.switchSpeaker(chat, b))}><Icon name="swap" size={16} />Switch to {b.speaker === 'female' ? 'He' : 'She'}</button>
		{/if}
		<button role="menuitem" onclick={() => act(() => (toneOpen = true))}><ToneGlyph id={b.tone.id} size={16} />Change tone…</button>
		<button role="menuitem" onclick={() => act(startEdit)}><Icon name="edit" size={16} />Edit text</button>
		{#if t}
			<button role="menuitem" onclick={() => act(() => app.lockTake(t))}><Icon name={seedLocked ? 'unlock' : 'lock'} size={16} />{seedLocked ? 'Unlock seed' : `Lock seed #${t.seed}`}</button>
			<button role="menuitem" onclick={() => act(() => app.recreate(chat, t))}><Icon name="restore" size={16} />Recreate in composer</button>
		{/if}
		<hr />
		<div class="grp" role="group" aria-label="Quality for this line">
			<span class="lbl">Quality</span>
			{#each [null, 7, 16] as const as v (v)}
				<button role="menuitemradio" aria-checked={b.steps === v} onclick={() => act(() => setSteps(v))}>
					{v === null ? `Thread (${STEPS[s.steps].label})` : STEPS[v].label}
				</button>
			{/each}
		</div>
		{#if t}
			<hr />
			<button role="menuitem" onclick={() => act(() => app.downloadTake(t, 'wav'))}><Icon name="download" size={16} />Download WAV</button>
			<button role="menuitem" onclick={() => act(() => app.downloadTake(t, 'mp3'))}><Icon name="download" size={16} />Download MP3</button>
			{#if b.versions.length > 1}
				<button role="menuitem" onclick={() => act(() => app.removeVersion(b, t))}><Icon name="trash" size={16} />Remove this take</button>
			{/if}
		{/if}
		<hr />
		<button role="menuitem" class="danger" onclick={() => act(() => app.deleteBubble(chat, b))}><Icon name="trash" size={16} />Delete line</button>
	</div>
{/if}

<style>
	.row {
		position: relative;
		display: flex;
		align-items: flex-end;
		gap: 8px;
		padding: 0 4px;
		transition: opacity 0.25s;
	}
	.row.he {
		flex-direction: row-reverse;
	}
	.row.dim {
		opacity: 0.55;
	}
	.row.from-left {
		animation: slide-l 0.2s ease-out;
	}
	.row.from-right {
		animation: slide-r 0.2s ease-out;
	}
	@keyframes slide-l {
		from {
			transform: translateX(-40px);
			opacity: 0.3;
		}
	}
	@keyframes slide-r {
		from {
			transform: translateX(40px);
			opacity: 0.3;
		}
	}
	:global(.row.dragging) {
		opacity: 0.4;
	}
	:global(.row.drop-before)::before,
	:global(.row.drop-after)::after {
		content: '';
		position: absolute;
		left: 44px;
		right: 44px;
		height: 3px;
		border-radius: 3px;
		background: var(--accent);
	}
	:global(.row.drop-before)::before {
		top: -5px;
	}
	:global(.row.drop-after)::after {
		bottom: -5px;
	}

	.avs {
		width: 32px;
		flex: none;
	}
	.av {
		display: grid;
		place-items: center;
		width: 32px;
		height: 32px;
		border-radius: 50%;
		color: #fff;
		font-weight: 700;
		font-size: 14px;
		box-shadow: 0 0 0 calc(var(--lv, 0) * 7px) var(--ring);
		transition: box-shadow 0.08s linear;
	}
	.av.she {
		background: var(--she-av);
		--ring: color-mix(in srgb, var(--she) 30%, transparent);
	}
	.av.he {
		background: var(--he-av);
		--ring: color-mix(in srgb, var(--he) 30%, transparent);
	}

	.col {
		display: flex;
		flex-direction: column;
		min-width: 0;
		max-width: min(520px, 100%);
	}
	.he .col {
		align-items: flex-end;
	}
	.who {
		display: flex;
		align-items: baseline;
		gap: 6px;
		margin: 0 12px 4px;
		font-size: 12px;
	}
	.who .nm {
		font-weight: 600;
	}
	.she .who .nm {
		color: var(--she-ink);
	}
	.he .who .nm {
		color: var(--he-ink);
	}
	.who .vc,
	.who .ln {
		color: var(--text-2);
	}
	.who .ln::before {
		content: '·';
		margin-right: 6px;
	}

	.bubble {
		position: relative;
		box-sizing: border-box;
		max-width: 100%;
		padding: 12px 16px 8px;
		border-radius: 20px;
		border: 1.5px solid transparent;
		box-shadow: var(--shadow-1);
		min-width: 220px;
	}
	.she .bubble {
		background: var(--she-bg);
		color: var(--she-fg);
		--wave-base: color-mix(in srgb, var(--she) 38%, transparent);
		--wave-played: var(--she);
		--acc: var(--she);
		--acc-ink: var(--she-ink);
	}
	.he .bubble {
		background: var(--he-bg);
		color: var(--he-fg);
		--wave-base: color-mix(in srgb, var(--he) 38%, transparent);
		--wave-played: var(--he);
		--acc: var(--he);
		--acc-ink: var(--he-ink);
	}
	.she.last .bubble {
		border-bottom-left-radius: 6px;
	}
	.he.last .bubble {
		border-bottom-right-radius: 6px;
	}
	.bubble.dashed {
		background: color-mix(in srgb, var(--surface) 55%, transparent);
		border: 1.5px dashed color-mix(in srgb, var(--acc) 55%, transparent);
		box-shadow: none;
	}
	.bubble.stale {
		border: 1.5px dashed color-mix(in srgb, var(--acc) 60%, transparent);
	}
	.bubble.failed {
		border: 1.5px solid var(--error);
	}
	.bubble.live {
		box-shadow: 0 0 0 4px color-mix(in srgb, var(--acc) 16%, transparent), var(--shadow-1);
	}
	.bang {
		position: absolute;
		top: -8px;
		right: -8px;
		display: grid;
		place-items: center;
		width: 20px;
		height: 20px;
		border-radius: 50%;
		background: var(--error);
		color: #fff;
		font-weight: 800;
		font-size: 13px;
	}
	.text {
		margin: 0;
		font-size: 16px;
		line-height: 24px;
		overflow-wrap: anywhere;
	}
	.edit {
		--ta-size: 16px;
		--pad-x: 0px;
		--pad-y: 0px;
	}
	.edit :global(.mirror) {
		color: inherit;
	}
	.edit :global(textarea) {
		caret-color: currentColor;
	}
	.edit-actions {
		display: flex;
		justify-content: flex-end;
		gap: 4px;
		margin-top: 6px;
	}

	.player {
		display: flex;
		align-items: center;
		gap: 10px;
		min-height: 34px;
		margin-top: 8px;
	}
	.play {
		display: grid;
		place-items: center;
		width: 32px;
		height: 32px;
		flex: none;
		border-radius: 50%;
		border: 0;
		background: var(--acc);
		color: #fff;
		cursor: pointer;
		transition: transform 0.12s;
	}
	.he .play {
		background: var(--he-av);
	}
	.she .play {
		background: var(--she-av);
	}
	.play:active {
		transform: scale(0.94);
	}
	.play :global(svg) {
		margin-left: 1px;
	}
	.time {
		font-size: 12.5px;
		color: color-mix(in srgb, currentColor 75%, transparent);
	}
	.mono {
		font-family: 'DM Mono', ui-monospace, monospace;
		font-variant-numeric: tabular-nums;
	}
	.dim2 {
		font-size: 12px;
		opacity: 0.7;
	}
	.sp {
		flex: 1;
	}
	.state {
		display: inline-flex;
		align-items: center;
		gap: 6px;
		font-size: 13px;
		color: color-mix(in srgb, currentColor 72%, transparent);
	}
	.state.ok {
		color: var(--acc-ink);
	}
	.state.err {
		color: var(--error-ink);
		font-weight: 600;
	}
	.typing {
		display: inline-flex;
		gap: 5px;
		padding: 0 4px;
		height: 26px;
		align-items: center;
	}
	.typing i {
		width: 7px;
		height: 7px;
		border-radius: 50%;
		background: var(--acc);
		opacity: 0.4;
		animation: bounce 1s infinite ease-in-out;
	}
	.typing i:nth-child(2) {
		animation-delay: 0.15s;
	}
	.typing i:nth-child(3) {
		animation-delay: 0.3s;
	}
	@keyframes bounce {
		0%,
		60%,
		100% {
			transform: translateY(0);
			opacity: 0.35;
		}
		30% {
			transform: translateY(-4px);
			opacity: 1;
		}
	}
	.livebars {
		display: flex;
		align-items: center;
		height: 26px;
		max-width: 260px;
		overflow: hidden;
		flex-direction: row-reverse;
		justify-content: flex-end;
	}
	.mini,
	.txt {
		display: inline-flex;
		align-items: center;
		gap: 5px;
		height: 28px;
		padding: 0 10px;
		border-radius: 999px;
		border: 1px solid color-mix(in srgb, currentColor 22%, transparent);
		background: color-mix(in srgb, var(--surface) 70%, transparent);
		color: inherit;
		font-size: 12.5px;
		font-weight: 600;
		cursor: pointer;
	}
	.txt {
		border-color: transparent;
		background: none;
	}
	.txt.strong {
		background: var(--acc);
		color: #fff;
	}
	.note {
		margin: 6px 0 0;
		font-size: 12px;
		color: color-mix(in srgb, currentColor 75%, transparent);
	}
	.link {
		border: 0;
		padding: 0;
		background: none;
		color: var(--acc-ink);
		font: inherit;
		font-weight: 600;
		text-decoration: underline;
		text-underline-offset: 2px;
		cursor: pointer;
	}

	.meta {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 4px;
		row-gap: 2px;
		margin-top: 6px;
		min-height: 26px;
		font-size: 12px;
	}
	.tone {
		display: inline-flex;
		align-items: center;
		gap: 5px;
		height: 24px;
		max-width: 180px;
		padding: 0 9px 0 7px;
		border-radius: 999px;
		border: 0;
		background: color-mix(in srgb, var(--tc) 16%, var(--surface));
		color: inherit;
		font-size: 12px;
		font-weight: 600;
		cursor: pointer;
	}
	.tone :global(.tg) {
		color: var(--tc);
	}
	.tone .tl {
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.tone.ro {
		cursor: default;
	}
	.tone:not(.ro):hover {
		box-shadow: inset 0 0 0 1.5px var(--tc);
	}
	.seed {
		margin-left: 6px;
		font-size: 12px;
		color: color-mix(in srgb, currentColor 72%, transparent);
	}
	.steps {
		margin-left: 4px;
		padding: 2px 6px;
		border-radius: 6px;
		background: color-mix(in srgb, currentColor 8%, transparent);
		font-size: 11px;
	}
	.ico {
		display: grid;
		place-items: center;
		width: 26px;
		height: 26px;
		border-radius: 8px;
		border: 0;
		background: none;
		color: inherit;
		opacity: 0.75;
		cursor: pointer;
	}
	.ico:hover:not(:disabled) {
		opacity: 1;
		background: color-mix(in srgb, currentColor 9%, transparent);
	}
	.ico:disabled {
		opacity: 0.25;
		cursor: default;
	}
	.lock.on {
		opacity: 1;
		color: var(--acc-ink);
		background: color-mix(in srgb, var(--acc) 18%, transparent);
	}
	.pager {
		display: inline-flex;
		align-items: center;
		margin-left: 4px;
		padding: 0 2px;
		border-radius: 999px;
		background: color-mix(in srgb, currentColor 7%, transparent);
	}
	.pager .mono {
		min-width: 26px;
		text-align: center;
		font-size: 12px;
	}
	.pager .ico {
		width: 22px;
		height: 22px;
	}
	.mobile-only {
		display: none;
	}

	.info {
		display: grid;
		grid-template-columns: repeat(3, auto);
		gap: 6px 16px;
		margin: 8px 0 2px;
		padding: 8px 10px;
		border-radius: 12px;
		background: color-mix(in srgb, var(--surface) 55%, transparent);
		font-size: 12px;
	}
	.info dt {
		color: color-mix(in srgb, currentColor 65%, transparent);
		font-size: 11px;
	}
	.info dd {
		margin: 0;
	}
	.info .warn {
		color: var(--warn-ink);
	}

	.tools {
		display: flex;
		flex-direction: column;
		gap: 2px;
		align-self: center;
		opacity: 0;
		transition: opacity 0.15s;
	}
	.row:hover .tools,
	.row:focus-within .tools {
		opacity: 1;
	}
	.tool {
		display: grid;
		place-items: center;
		width: 30px;
		height: 30px;
		border-radius: 50%;
		border: 1px solid var(--line);
		background: var(--surface);
		color: var(--text-2);
		cursor: pointer;
		box-shadow: var(--shadow-1);
	}
	.tool:hover {
		color: var(--text);
	}
	.grip {
		cursor: grab;
	}

	.menu {
		min-width: 230px;
		padding: 6px;
		background: var(--surface);
		border: 1px solid var(--line);
		border-radius: 14px;
		box-shadow: var(--shadow-2);
		color: var(--text);
		max-height: min(80vh, 560px);
		overflow-y: auto;
	}
	.menu button {
		display: flex;
		align-items: center;
		gap: 10px;
		width: 100%;
		padding: 7px 10px;
		border: 0;
		border-radius: 9px;
		background: none;
		color: inherit;
		font-size: 13.5px;
		text-align: left;
		cursor: pointer;
	}
	.menu button:hover:not(:disabled),
	.menu button:focus-visible {
		background: var(--hover);
	}
	.menu button:disabled {
		opacity: 0.4;
		cursor: default;
	}
	.menu button :global(svg) {
		color: var(--text-2);
	}
	.menu kbd {
		margin-left: auto;
		font: 11px 'DM Mono', monospace;
		color: var(--text-2);
	}
	.menu .danger {
		color: var(--error-ink);
	}
	.menu .danger :global(svg) {
		color: var(--error-ink);
	}
	.menu hr {
		margin: 5px 4px;
		border: 0;
		border-top: 1px solid var(--line);
	}
	.grp {
		display: flex;
		align-items: center;
		gap: 2px;
		padding: 2px 4px;
	}
	.grp .lbl {
		font-size: 12px;
		color: var(--text-2);
		margin-right: 4px;
	}
	.grp button {
		width: auto;
		padding: 5px 8px;
		font-size: 12px;
	}
	.grp button[aria-checked='true'] {
		background: var(--primary);
		color: var(--on-primary);
	}

	@media (max-width: 859px) {
		.tools {
			display: none;
		}
		.mobile-only {
			display: grid;
		}
		.bubble {
			min-width: 0;
			padding: 10px 14px 6px;
		}
		.col {
			max-width: calc(100% - 34px);
		}
		.row {
			gap: 6px;
			padding: 0;
		}
		.avs,
		.av {
			width: 28px;
		}
		.av {
			height: 28px;
			font-size: 13px;
		}
		.meta {
			gap: 2px;
		}
		.ico {
			width: 24px;
			height: 24px;
		}
		.pager .ico {
			width: 20px;
		}
		.pager .mono {
			min-width: 22px;
		}
		.seed {
			margin-left: 4px;
		}
		.tone {
			padding: 0 8px 0 6px;
		}
	}
	@media (prefers-reduced-motion: reduce) {
		.typing i {
			animation: none;
			opacity: 0.7;
		}
		.row {
			transition: none;
		}
	}
	.held {
		font-size: 12px;
		color: color-mix(in srgb, currentColor 75%, transparent);
		white-space: nowrap;
	}
</style>
