<!--
  Details: engine (format, switch, storage), quality (steps), seed (reuse for new lines, new seed),
  last render stats, every take in this chat (play, seed, stats, Recreate, retake, WAV/MP3, remove),
  appearance, and the credit.
-->
<script lang="ts">
	import { FORMAT_ORDER, FORMATS, LOW_MEMORY_NOTE, STEPS, type Steps } from '../app/studio.svelte';
	import type { Chat, EnginePhase, ThreadApp } from './thread.svelte';
	import FormatGlyph from './FormatGlyph.svelte';
	import Icon from './Icon.svelte';
	import ToneGlyph from './ToneGlyph.svelte';
	import Credit from './Credit.svelte';
	import { approx, clock, firstSound, formatBytes, speedX, toneName } from './util';

	interface Props {
		app: ThreadApp;
		chat: Chat;
		phase: EnginePhase;
		theme: 'auto' | 'light' | 'dark';
		onclose: () => void;
		onrecreate: () => void;
		credit?: boolean;
	}
	let { app, chat, phase, theme = $bindable(), onclose, onrecreate, credit = false }: Props = $props();
	const s = $derived(app.s);
	const cachedTotal = $derived(s.cachedTotalBytes);
	const takes = $derived(app.takesOf(chat));
	const st = $derived(app.lastStats);
	const slow = $derived(!!st && speedX(st) < 1);
	let confirmRemove = $state(false);
	let seedInput = $state('');
	$effect.pre(() => {
		seedInput = String(s.seed);
	});

	function setSeed() {
		const n = Math.floor(Number(seedInput));
		if (Number.isFinite(n) && n >= 0) {
			s.lockSeed(Math.min(999_999, n));
			app.say(`Seed locked at ${s.seed}.`);
		} else seedInput = String(s.seed);
	}
	function setSteps(v: Steps) {
		s.steps = v;
		app.say(`Quality: ${STEPS[v].label}.`);
	}
	function toggleBestOf() {
		s.bestOf = s.bestOf === 4 ? 1 : 4;
		app.say(s.bestOf === 4 ? 'Best of 4 on. Generates 4 takes and picks the cleanest.' : 'Best of 4 off. Single take.');
	}
</script>

<div class="details">
	<header>
		<h2>Details</h2>
		<button class="x" aria-label="Close details" onclick={onclose}><Icon name="close" size={18} /></button>
	</header>

	<section>
		<h3>Engine</h3>
		{#if s.loadedFormat}
			<p class="engine">
				<span class="fmt"><Icon name="check" size={14} stroke={2.4} />{FORMATS[s.loadedFormat].short} · {FORMATS[s.loadedFormat].tag}</span>
				{#if s.mock}<span class="mock">mock</span>{/if}
			</p>
			<p class="muted mono">{s.gpuName}{s.gpuName ? ' · ' : ''}GPU {FORMATS[s.loadedFormat].gpu}</p>
		{:else}
			<p class="engine">
				<span class="fmt off">
					{phase === 'unsupported' ? 'No WebGPU' : phase === 'download' ? 'Downloading…' : phase === 'gpu' || phase === 'cache' ? 'Loading…' : phase === 'lost' ? 'GPU reset' : 'Not loaded'}
				</span>
			</p>
			{#if phase === 'lost'}
				<button class="btn wide primary" onclick={() => app.reconnect()}>Reconnect</button>
			{/if}
		{/if}
		{#if phase !== 'unsupported'}
			<div class="fmt-list" role="group" aria-label="Weight formats">
				{#each FORMAT_ORDER as f (f)}
					{@const info = FORMATS[f]}
					{@const active = s.loadedFormat === f}
					{@const left = s.downloadBytes(f)}
					<button
						type="button"
						class="fmt-row"
						class:active
						disabled={active || s.busy || s.status === 'loading'}
						onclick={() => s.load(f)}
					>
						<span class="fr-top">
							<span class="fr-name"><FormatGlyph id={f} size={15} /> {info.short} <span class="mono fr-tag">{info.tag}</span></span>
							{#if active}
								<span class="fr-badge"><Icon name="check" size={12} stroke={2.4} /> Active</span>
							{:else}
								<span class="fr-stat mono">{left === 0 ? 'cached' : formatBytes(left)}</span>
							{/if}
						</span>
						<span class="fr-desc">{info.desc}</span>
						<span class="fr-vram mono">{formatBytes(s.totalBytes(f))} download · GPU {info.gpu}</span>
					</button>
				{/each}
			</div>
		{/if}
	</section>

	<section>
		<h3 id="q-label">Quality</h3>
		<div class="seg" role="radiogroup" aria-labelledby="q-label">
			{#each [7, 16] as const as v (v)}
				<button role="radio" aria-checked={s.steps === v} onclick={() => setSteps(v)}>
					{STEPS[v].label}
				</button>
			{/each}
		</div>
		<p class="muted">{STEPS[s.steps].note}</p>
		<label class="switch">
			<input type="checkbox" checked={s.bestOf === 4} onchange={toggleBestOf} />
			<span class="track" aria-hidden="true"><span></span></span>
			<span>Best of 4</span>
		</label>
		<p class="muted">
			{s.bestOf === 4
				? 'Makes 4 takes in parallel and picks the cleanest. Plays once ready.'
				: 'Off: single take. Streams live when your GPU keeps up.'}
		</p>
		{#if s.lowMemory}
			<p class="muted">{LOW_MEMORY_NOTE} Best of 4 is much slower here and may run out of memory.</p>
		{/if}
		<label class="row">
			<span>Pause between lines</span>
			<select bind:value={s.gapMs}>
				{#each [150, 300, 500, 800] as g (g)}<option value={g}>{g} ms</option>{/each}
			</select>
		</label>
	</section>

	<section>
		<h3>Seed</h3>
		<label class="switch">
			<input type="checkbox" checked={s.seedLocked} onchange={() => app.toggleLock()} />
			<span class="track" aria-hidden="true"><span></span></span>
			<span>Reuse seed for new lines</span>
		</label>
		<div class="seedrow">
			<label class="seedfield">
				<span class="hash">#</span>
				<span class="sr">Seed</span>
				<input
					class="mono"
					inputmode="numeric"
					bind:value={seedInput}
					onchange={setSeed}
					onkeydown={(e) => e.key === 'Enter' && setSeed()}
				/>
			</label>
			<button class="btn" onclick={() => (s.newSeed(), app.say(`New seed ${s.seed}.`))} title="Roll a new seed">
				<Icon name="dice" size={16} /> New seed
			</button>
		</div>
		<p class="muted">
			{s.seedLocked ? `Every new line uses #${s.seed}. New take moves the lock to its fresh seed.` : 'Off: every line gets a fresh random seed. The last one is shown.'}
			<kbd>⌘L</kbd>
		</p>
	</section>

	<section>
		<h3>Last render</h3>
		{#if st}
			<p class="stats mono">
				<span>first sound <strong>{firstSound(st)}</strong></span>
				<span class:warn={slow && (st.bestOf ?? 1) === 1}><strong>{speedX(st).toFixed(1)}×</strong> real time</span>
			</p>
			{#if (st.bestOf ?? 1) > 1}
				<p class="muted">Best of {st.bestOf}: picked take {(st.bestIndex ?? 0) + 1}{st.seed !== undefined ? ` (#${st.seed})` : ''}.</p>
			{:else if slow}
				<p class="warnbox">
					Slower than real time on this GPU, so lines play once they are finished.
					{#if s.steps !== 7}<button class="link" onclick={() => setSteps(7)}>Use Live quality</button>{/if}
				</p>
			{/if}
		{:else}
			<p class="muted">Nothing rendered yet.</p>
		{/if}
	</section>

	<section class="takes">
		<h3>All takes <span class="n mono">{takes.length}</span></h3>
		{#if takes.length}
			<ul>
				{#each takes.slice().reverse() as { b, t, line, n, of } (t.id)}
					{@const playing = s.playing?.takeId === t.id}
					{@const shown = b.v === n}
					<li class:shown>
						<button class="pl {t.voice === 'female' ? 'she' : 'he'}" aria-label="{playing ? 'Stop' : 'Play'} line {line + 1}, take {n + 1}" onclick={() => app.playTake(t)}>
							<svg viewBox="0 0 36 36" class="ring" aria-hidden="true">
								<circle cx="18" cy="18" r="16" pathLength="100" stroke-dasharray="{playing ? Math.min(100, (app.pos / t.duration) * 100) : 0} 100" />
							</svg>
							<Icon name={playing ? 'stop' : 'play'} size={13} />
						</button>
						<div class="tx">
							<span class="head">
								<strong>Line {line + 1}</strong>
								<span class="muted">take {n + 1}/{of}{shown ? ' · shown' : ''}</span>
								<span class="mono seed">#{t.seed}</span>
							</span>
							<span class="quote">{t.text.replace(/<p:\d+>/g, '…')}</span>
							<span class="sub">
								<span class="tone" style="--tc: var(--t-{t.tone.id})"><ToneGlyph id={t.tone.id} size={11} />{toneName(t.tone)}</span>
								<span class="mono">{clock(t.duration)}</span>
								<span class="mono" title="first sound · speed">{firstSound(t.stats)} · <span class:warn={speedX(t.stats) < 1 && (t.bestOf ?? 1) === 1}>{speedX(t.stats).toFixed(1)}×</span></span>
							</span>
							<span class="acts">
								<button class="tb" onclick={() => (app.recreate(chat, t), onrecreate())} title="Restore text, voice, tone, quality and seed (locks seed, single take; a best-of-4 take comes back close, not identical)"><Icon name="restore" size={13} />Recreate</button>
								{#if s.ready || s.busy}<button class="tb" onclick={() => app.newTake(chat, b)} aria-label="Retake line {line + 1}" title="Retake (new seed)"><Icon name="retake" size={13} />Retake</button>{/if}
								<button class="tb" onclick={() => app.downloadTake(t, 'wav')} aria-label="Download take as WAV">WAV</button>
								<button class="tb" onclick={() => app.downloadTake(t, 'mp3')} aria-label="Download take as MP3">MP3</button>
								<button class="tb ic" onclick={() => app.removeVersion(b, t)} aria-label="Remove take {n + 1} of line {line + 1}" title="Remove take"><Icon name="trash" size={13} /></button>
							</span>
						</div>
					</li>
				{/each}
			</ul>
		{:else}
			<p class="muted">Every take you make in this chat shows up here{chat.kind === 'library' ? ' (use this conversation first)' : ''}.</p>
		{/if}
		{#if chat.kind !== 'solo' && chat.bubbles.length}
			<p class="muted small">≈ {approx(chat.estimate)} for {chat.bubbles.length} lines{chat.duration !== null ? ` · ${clock(chat.duration)} rendered` : ''}</p>
		{/if}
	</section>

	<section>
		<h3>Storage</h3>
		<p class="row"><span>{cachedTotal ? `${formatBytes(cachedTotal)} in this browser` : 'Nothing downloaded'}</span></p>
		{#if cachedTotal}
			{#if confirmRemove}
				<p class="muted">Remove the voice files? The next visit downloads them again.</p>
				<div class="two">
					<button class="btn danger" onclick={() => (s.forgetDownloads(), (confirmRemove = false), app.say('Voice removed from this browser.'))}>Remove {formatBytes(cachedTotal)}</button>
					<button class="btn" onclick={() => (confirmRemove = false)}>Keep</button>
				</div>
			{:else}
				<button class="btn wide" onclick={() => (confirmRemove = true)}><Icon name="trash" size={15} /> Remove from this browser</button>
			{/if}
		{/if}
	</section>

	<section>
		<h3 id="ap-label">Appearance</h3>
		<div class="seg" role="radiogroup" aria-labelledby="ap-label">
			{#each [['auto', 'Auto'], ['light', 'Light'], ['dark', 'Dark']] as const as [k, l] (k)}
				<button role="radio" aria-checked={theme === k} onclick={() => (theme = k)}><Icon name={k === 'auto' ? 'auto' : k === 'light' ? 'sun' : 'moon'} size={14} />{l}</button>
			{/each}
		</div>
	</section>

	{#if credit}
		<section class="credit"><Credit /></section>
	{/if}
</div>

<style>
	.details {
		display: flex;
		flex-direction: column;
		min-height: 100%;
		background: var(--sidebar);
		font-size: 13px;
	}
	header {
		position: sticky;
		top: 0;
		z-index: 2;
		display: flex;
		align-items: center;
		justify-content: space-between;
		height: 64px;
		padding: 0 12px 0 20px;
		background: var(--sidebar);
		border-bottom: 1px solid var(--line);
		box-sizing: border-box;
	}
	h2 {
		margin: 0;
		font-size: 12px;
		font-weight: 700;
		letter-spacing: 0.08em;
		text-transform: uppercase;
		color: var(--text-2);
	}
	section {
		padding: 16px 20px;
		border-bottom: 1px solid var(--line);
		display: flex;
		flex-direction: column;
		gap: 8px;
	}
	h3 {
		display: flex;
		align-items: center;
		gap: 6px;
		margin: 0;
		font-size: 12px;
		font-weight: 600;
		color: var(--text-2);
	}
	h3 .n {
		padding: 0 6px;
		border-radius: 999px;
		background: var(--hover);
		font-size: 11px;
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
	.engine {
		display: flex;
		align-items: center;
		gap: 6px;
		margin: 0;
	}
	.fmt {
		display: inline-flex;
		align-items: center;
		gap: 5px;
		padding: 4px 10px;
		border-radius: 999px;
		background: color-mix(in srgb, var(--ok) 14%, var(--surface));
		color: var(--ok-ink);
		font-weight: 600;
	}
	.fmt.off {
		background: var(--hover);
		color: var(--text-2);
	}
	.mock {
		padding: 2px 8px;
		border-radius: 999px;
		border: 1px dashed var(--text-3);
		color: var(--text-2);
		font-size: 11px;
	}
	.muted {
		margin: 0;
		color: var(--text-2);
		font-size: 12px;
		line-height: 1.45;
	}
	.small {
		font-size: 11.5px;
	}
	.mono {
		font-family: 'DM Mono', ui-monospace, monospace;
	}
	.btn {
		display: inline-flex;
		align-items: center;
		justify-content: center;
		gap: 6px;
		min-height: 34px;
		padding: 4px 12px;
		border-radius: 999px;
		border: 1px solid var(--line);
		background: var(--surface);
		color: var(--text);
		font-size: 13px;
		font-weight: 600;
		cursor: pointer;
	}
	.btn:hover:not(:disabled) {
		border-color: var(--text-3);
	}
	.btn:disabled {
		opacity: 0.45;
	}
	.btn.wide {
		width: 100%;
		flex-wrap: wrap;
	}
	.btn.primary {
		background: var(--primary);
		border-color: var(--primary);
		color: var(--on-primary);
	}
	.btn.danger {
		border-color: var(--error);
		color: var(--error-ink);
	}
	.two {
		display: flex;
		gap: 6px;
	}
	.seg {
		display: flex;
		padding: 3px;
		border-radius: 999px;
		background: var(--hover);
	}
	.seg button {
		flex: 1;
		display: inline-flex;
		align-items: center;
		justify-content: center;
		gap: 6px;
		height: 30px;
		border: 0;
		border-radius: 999px;
		background: none;
		color: var(--text-2);
		font-size: 13px;
		font-weight: 600;
		cursor: pointer;
	}
	.seg button[aria-checked='true'] {
		background: var(--surface);
		color: var(--text);
		box-shadow: var(--shadow-1);
	}
	.row {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 8px;
		margin: 0;
	}
	select {
		height: 30px;
		padding: 0 8px;
		border-radius: 8px;
		border: 1px solid var(--line);
		background: var(--surface);
		color: var(--text);
		font-size: 12.5px;
	}
	.switch {
		position: relative;
		display: flex;
		align-items: center;
		gap: 10px;
		font-weight: 600;
		cursor: pointer;
	}
	.switch input {
		position: absolute;
		opacity: 0;
		width: 36px;
		height: 22px;
		margin: 0;
		cursor: pointer;
	}
	.track {
		position: relative;
		flex: none;
		width: 36px;
		height: 22px;
		border-radius: 999px;
		background: var(--text-3);
		transition: background 0.15s;
	}
	.track span {
		position: absolute;
		top: 3px;
		left: 3px;
		width: 16px;
		height: 16px;
		border-radius: 50%;
		background: #fff;
		transition: transform 0.15s;
	}
	.switch input:checked + .track {
		background: var(--accent);
	}
	.switch input:checked + .track span {
		transform: translateX(14px);
	}
	.switch input:focus-visible + .track {
		outline: 2px solid var(--accent);
		outline-offset: 2px;
	}
	.seedrow {
		display: flex;
		gap: 6px;
	}
	.seedfield {
		flex: 1;
		min-width: 0;
		display: flex;
		align-items: center;
		height: 34px;
		padding: 0 10px;
		border-radius: 10px;
		border: 1px solid var(--line);
		background: var(--surface);
	}
	.seedfield:focus-within {
		border-color: var(--accent);
	}
	.hash {
		color: var(--text-2);
		font-family: 'DM Mono', monospace;
	}
	.seedfield input {
		flex: 1;
		min-width: 0;
		border: 0;
		background: none;
		color: var(--text);
		font-size: 15px;
		outline: none;
	}
	kbd {
		font: 10.5px 'DM Mono', monospace;
		padding: 0 4px;
		border-radius: 4px;
		background: var(--hover);
		color: var(--text);
	}
	.stats {
		display: flex;
		flex-wrap: wrap;
		gap: 4px 12px;
		margin: 0;
		font-size: 12.5px;
		color: var(--text-2);
	}
	.stats strong {
		color: var(--text);
		font-weight: 500;
	}
	.warn,
	.warn strong {
		color: var(--warn-ink) !important;
	}
	.warnbox {
		margin: 0;
		padding: 8px 10px;
		border-radius: 10px;
		background: color-mix(in srgb, var(--warn) 12%, var(--surface));
		color: var(--warn-ink);
		font-size: 12px;
	}
	.link {
		border: 0;
		padding: 0;
		background: none;
		color: inherit;
		font: inherit;
		font-weight: 700;
		text-decoration: underline;
		cursor: pointer;
	}
	.takes ul {
		margin: 0;
		padding: 0;
		list-style: none;
		display: flex;
		flex-direction: column;
		gap: 4px;
	}
	.takes li {
		display: flex;
		gap: 10px;
		padding: 8px;
		margin: 0 -8px;
		border-radius: 12px;
	}
	.takes li:hover {
		background: var(--hover);
	}
	.pl {
		position: relative;
		display: grid;
		place-items: center;
		flex: none;
		width: 32px;
		height: 32px;
		border-radius: 50%;
		border: 0;
		color: #fff;
		cursor: pointer;
	}
	.pl.she {
		background: var(--she-av);
	}
	.pl.he {
		background: var(--he-av);
	}
	.ring {
		position: absolute;
		inset: -3px;
		width: 38px;
		height: 38px;
		transform: rotate(-90deg);
		pointer-events: none;
	}
	.ring circle {
		fill: none;
		stroke: var(--text);
		stroke-width: 2;
		stroke-linecap: round;
	}
	.tx {
		flex: 1;
		min-width: 0;
		display: flex;
		flex-direction: column;
		gap: 3px;
	}
	.head {
		display: flex;
		align-items: baseline;
		gap: 6px;
	}
	.head .muted {
		font-size: 11.5px;
	}
	.seed {
		margin-left: auto;
		font-size: 11.5px;
		color: var(--text-2);
	}
	.quote {
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
		color: var(--text);
	}
	.sub {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 4px 8px;
		font-size: 11.5px;
		color: var(--text-2);
	}
	.tone {
		display: inline-flex;
		align-items: center;
		gap: 3px;
		max-width: 110px;
		overflow: hidden;
		white-space: nowrap;
		text-overflow: ellipsis;
	}
	.tone :global(.tg) {
		color: var(--tc);
	}
	.acts {
		display: flex;
		flex-wrap: wrap;
		gap: 4px;
		margin-top: 2px;
	}
	.tb {
		display: inline-flex;
		align-items: center;
		gap: 4px;
		height: 24px;
		padding: 0 8px;
		border-radius: 999px;
		border: 1px solid var(--line);
		background: var(--surface);
		color: var(--text);
		font-size: 11.5px;
		font-weight: 600;
		cursor: pointer;
	}
	.tb:hover {
		border-color: var(--text-3);
	}
	.tb.ic {
		width: 24px;
		padding: 0;
		justify-content: center;
		color: var(--text-2);
	}
	.credit {
		border-bottom: 0;
	}
	.sr {
		position: absolute;
		width: 1px;
		height: 1px;
		overflow: hidden;
		clip-path: inset(50%);
	}
	.fmt-list {
		display: flex;
		flex-direction: column;
		gap: 6px;
		margin-top: 2px;
	}
	.fmt-row {
		display: flex;
		flex-direction: column;
		gap: 2px;
		width: 100%;
		padding: 8px 10px;
		border-radius: 12px;
		border: 1px solid var(--line);
		background: var(--surface);
		color: var(--text);
		text-align: left;
		cursor: pointer;
		transition: border-color 0.15s, background 0.15s;
	}
	.fmt-row:hover:not(:disabled) {
		border-color: var(--text-3);
	}
	.fmt-row:disabled {
		cursor: default;
	}
	.fmt-row:not(.active):disabled {
		opacity: 0.55;
	}
	.fmt-row.active {
		border-color: color-mix(in srgb, var(--ok) 45%, var(--line));
		background: color-mix(in srgb, var(--ok) 7%, var(--surface));
	}
	.fr-top {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 6px;
		width: 100%;
	}
	.fr-name {
		font-size: 12.5px;
		font-weight: 600;
	}
	.fr-tag {
		font-size: 11px;
		font-weight: 400;
		color: var(--text-2);
	}
	.fr-badge {
		display: inline-flex;
		align-items: center;
		gap: 3px;
		font-size: 11px;
		font-weight: 600;
		color: var(--ok-ink);
	}
	.fr-stat {
		font-size: 11px;
		color: var(--text-2);
	}
	.fr-desc {
		font-size: 12px;
		color: var(--text-2);
	}
	.fr-vram {
		font-size: 11px;
		color: var(--text-2);
	}
	.seedfield input:focus-visible {
		outline: none;
	}
</style>
