<!--
  Persistent player bar. It is also where the model lifecycle shows: the download track (bytes, %,
  speed, time left, Cancel, the queued phrase), "Loading from this browser…", and the red GPU-reset
  / download-failed bar with Reload or Retry. Otherwise it plays the current take or draws the live
  chunks as they stream (unplayed chunks at 40 %).
-->
<script lang="ts">
	import { FORMATS } from '../../../lib/app/studio.svelte';
	import { getCrate } from './crate.svelte';
	import { fmtBytes, fmtClock, fmtEta, fmtSpeed, quote, speedX, toneName, VOICE_LABEL } from './util';
	import Icon from './Icon.svelte';
	import Menu from './Menu.svelte';
	import Wave from './Wave.svelte';

	let { mobile = false }: { mobile?: boolean } = $props();

	const crate = getCrate();
	const studio = crate.studio;

	const p = $derived(studio.progress);
	const downloading = $derived(studio.status === 'loading' && p?.phase === 'download');
	const loadingGpu = $derived(studio.status === 'loading' && !downloading);
	const pct = $derived(p && p.total ? p.loaded / p.total : 0);
	const eta = $derived(crate.rate > 0 && p ? (p.total - p.loaded) / crate.rate : NaN);
	const live = $derived(studio.live);
	const cur = $derived(crate.current);
	const playingState = $derived(cur && crate.playingNow?.takeId === cur.id ? crate.playingNow : null);
	const lineIdx = $derived(playingState?.lineIndex);

	const playedChunks = $derived(
		live && live.firstAudioMs !== null ? Math.floor((crate.now - live.startedAt - live.firstAudioMs) / 1000 / 0.32) : -1
	);

	const info = $derived.by(() => {
		if (!cur) return null;
		if (cur.kind === 'line') {
			return {
				title: `“${quote(cur.text, 70)}”`,
				sub: `${VOICE_LABEL[cur.voice]} · ${toneName(cur.tone)} · seed ${cur.seed}`,
				voice: cur.voice,
				peaks: cur.peaks,
				duration: cur.duration,
				first: cur.stats.firstAudioMs / 1000,
				speed: speedX(cur.stats)
			};
		}
		const ls = cur.lines;
		const l = lineIdx !== undefined ? ls[lineIdx] : null;
		return {
			title: cur.title,
			sub: l ? `Line ${lineIdx! + 1} of ${ls.length}` : `${ls.length} lines · conversation`,
			voice: l?.line.speaker ?? null,
			peaks: l ? l.peaks : cur.peaks,
			duration: l ? l.duration : cur.duration,
			first: ls[0].stats.firstAudioMs / 1000,
			speed: speedX({ msPerPatch: ls.reduce((a, x) => a + x.stats.msPerPatch, 0) / ls.length })
		};
	});
	const progress = $derived(playingState && info ? Math.min(1, crate.pos / info.duration) : 0);
	const statTip = 'First sound · speed vs real time';
	const slowTip = 'Slower than real time on this GPU. 7 steps plays live.';
</script>

<div class="pb" class:mobile class:err={studio.status === 'error'} class:dl={downloading || loadingGpu}>
	{#if downloading && p}
		<div class="icon-cell"><span class="ic"><Icon name="cloud" size={20} /></span></div>
		<div class="main">
			<p class="ttl">
				<strong>Downloading voice</strong> · {FORMATS[studio.format].short}
				<span class="mono pct">{Math.floor(pct * 100)} %</span>
			</p>
			<div class="bar" role="progressbar" aria-label="Voice download" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.floor(pct * 100)}>
				<span style="width:{pct * 100}%"></span>
			</div>
			<p class="sub mono">
				<span>{[`${fmtBytes(p.loaded)} of ${fmtBytes(p.total)}`, crate.rate > 0 ? `${fmtBytes(crate.rate)}/s` : '', isFinite(eta) ? fmtEta(eta) : ''].filter(Boolean).join(' · ')}</span>
				{#if crate.queued && !mobile}<span class="queued"><Icon name="clock" size={13} /> then plays “{crate.queued.label}”</span>{/if}
			</p>
		</div>
		<button class="btn btn-ghost btn-sm" aria-label="Cancel download" onclick={() => studio.cancelLoad()}>Cancel</button>
	{:else if loadingGpu}
		<div class="icon-cell"><span class="ic pulse"><Icon name="chip" size={20} /></span></div>
		<div class="main">
			<p class="ttl"><strong>Loading from this browser…</strong> · {FORMATS[studio.format].short}</p>
			<div class="bar indet" aria-hidden="true"><span></span></div>
			<p class="sub">Putting the voice on your GPU. A few seconds.{#if crate.queued} Then “{crate.queued.label}” plays.{/if}</p>
		</div>
		<button class="btn btn-ghost btn-sm" aria-label="Cancel download" onclick={() => studio.cancelLoad()}>Cancel</button>
	{:else if studio.status === 'error'}
		<div class="icon-cell"><span class="ic"><Icon name="alert" size={20} /></span></div>
		<div class="main">
			{#if crate.loadFailed}
				<p class="ttl"><strong>Download stopped</strong> · {fmtBytes(studio.cached[studio.format])} kept in this browser</p>
				<p class="sub">{studio.error || 'The network dropped.'} Retry picks up from what is kept.</p>
			{:else}
				<p class="ttl"><strong>GPU reset</strong> · your text and takes are safe</p>
				<p class="sub">{studio.error || 'The GPU stopped responding.'}</p>
			{/if}
		</div>
		<button class="btn btn-primary btn-sm" onclick={() => studio.load(studio.format)}>
			<Icon name="refresh" size={16} />
			{crate.loadFailed ? 'Retry' : 'Reload voice'}
		</button>
	{:else if live}
		<button class="play active" aria-label="Stop" onclick={() => crate.stop()}><Icon name="stop" size={18} /></button>
		<div class="main">
			<p class="ttl">
				<span class="live-dot" aria-hidden="true"></span>
				<strong class="t">{crate.liveTitle}</strong>
				{#if live.kind === 'conversation' && live.lineCount > 1}<span class="mono dim">line {live.lineIndex + 1}/{live.lineCount}</span>{/if}
			</p>
			{#if !mobile}
				<div class="wave">
					<Wave peaks={crate.liveTrack?.chunks ?? []} chunks bars={56} played={playedChunks} height={30} color="var(--primary)" rest="var(--primary)" />
				</div>
			{/if}
		</div>
		<p class="time mono">
			{fmtClock(live.seconds)}<span class="dim">.{String(Math.floor((live.seconds % 1) * 10))}</span>
			{#if live.firstAudioMs !== null && !mobile}<span class="stat" title="First sound">· {(live.firstAudioMs / 1000).toFixed(2)} s</span>{/if}
		</p>
	{:else if cur && info}
		<button class="play" class:active={!!playingState} aria-label={playingState ? 'Stop' : `Play ${info.title}`} onclick={() => crate.togglePlay(cur, lineIdx)}>
			<Icon name={playingState ? 'stop' : 'play'} size={18} />
		</button>
		<div class="main">
			<p class="ttl">
				<strong class="t">{info.title}</strong>
				<span class="dim sub-inline">{info.sub}</span>
			</p>
			{#if !mobile}
				<div class="wave">
					<Wave peaks={info.peaks} bars={96} {progress} height={30} color={info.voice === 'male' ? 'var(--he)' : info.voice === 'female' ? 'var(--she)' : 'var(--primary)'} rest="var(--text-3)" />
				</div>
			{/if}
		</div>
		<p class="time mono">
			{fmtClock(playingState ? crate.pos : 0)} / {fmtClock(info.duration)}
			{#if !mobile}
				<span class="stat" class:slow={info.speed < 1} title={info.speed < 1 ? `${statTip}. ${slowTip}` : statTip}>· {info.first.toFixed(2)} s · {fmtSpeed(info.speed)}</span>
			{/if}
		</p>
		<Menu label="Download {cur.kind === 'line' ? 'take' : 'conversation'}" cls="icon-btn" title="Download">
			{#snippet trigger()}<Icon name="download" />{/snippet}
			{#snippet children(close)}
				<p class="menu-label eyebrow">{cur.kind === 'line' ? `Take #${cur.id}` : cur.title}</p>
				<button class="menu-item" role="menuitem" onclick={() => (studio.download(cur, 'wav'), close())}>WAV <span class="meta">24-bit</span></button>
				<button class="menu-item" role="menuitem" onclick={() => (studio.download(cur, 'mp3'), close())}>MP3 <span class="meta">128 kbps</span></button>
			{/snippet}
		</Menu>
	{:else}
		<span class="play muted idle" aria-hidden="true"><Icon name="play" size={18} /></span>
		<div class="main">
			<p class="ttl"><strong>Nothing playing yet</strong></p>
			<p class="sub">
				{#if crate.checked && !studio.hasWebGPU}Browsing only: this browser has no WebGPU.
				{:else if mobile}Press ▶ on any line to hear it.
				{:else if studio.ready}Press ▶ on any card. Every line is spoken live on your GPU.
				{:else}Press ▶ on anything. The voice downloads once, then plays.{/if}
			</p>
		</div>
		{#if crate.checked && studio.hasWebGPU && studio.status === 'idle' && !mobile}
			<button class="btn btn-primary btn-sm" onclick={() => (crate.dialog = true)}>Choose download</button>
		{/if}
	{/if}
</div>

<style>
	.pb {
		display: grid;
		grid-template-columns: auto minmax(0, 1fr) auto auto;
		align-items: center;
		gap: 16px;
		height: 72px;
		padding: 0 20px 0 18px;
		background: var(--surface);
		border-top: 1px solid var(--line);
	}
	.pb.err {
		background: color-mix(in srgb, var(--error) 18%, var(--surface));
		border-top-color: var(--error);
	}
	.pb.err .ic {
		color: var(--error);
	}
	.icon-cell {
		display: grid;
		place-items: center;
		width: 44px;
	}
	.ic {
		display: grid;
		place-items: center;
		width: 40px;
		height: 40px;
		border-radius: 999px;
		background: var(--surface-2);
		color: var(--primary-text);
	}
	.pulse {
		animation: pulse 1.2s ease-in-out infinite;
	}
	@keyframes pulse {
		50% {
			opacity: 0.45;
		}
	}
	.main {
		display: grid;
		gap: 4px;
		min-width: 0;
	}
	.pb:not(.dl):not(.err) .main {
		grid-template-columns: minmax(180px, 0.9fr) minmax(0, 1.4fr);
		align-items: center;
		gap: 18px;
	}
	.ttl {
		display: flex;
		align-items: baseline;
		gap: 8px;
		min-width: 0;
		font-size: 14px;
		white-space: nowrap;
	}
	.pb:not(.dl):not(.err) .ttl {
		flex-direction: column;
		gap: 2px;
	}
	.t {
		font-weight: 600;
		overflow: hidden;
		text-overflow: ellipsis;
		max-width: 100%;
	}
	.dim,
	.sub-inline {
		color: var(--text-2);
		font-size: 12.5px;
		font-weight: 400;
		overflow: hidden;
		text-overflow: ellipsis;
		max-width: 100%;
	}
	.pct {
		margin-left: auto;
		font-weight: 600;
	}
	.sub {
		display: flex;
		flex-wrap: wrap;
		gap: 2px 10px;
		color: var(--text-2);
		font-size: 12.5px;
	}
	.queued {
		display: inline-flex;
		align-items: center;
		gap: 4px;
		color: var(--primary-text);
		font-family: var(--font-ui);
	}
	.bar {
		height: 6px;
		border-radius: 999px;
		background: var(--surface-3);
		overflow: hidden;
	}
	.bar span {
		display: block;
		height: 100%;
		border-radius: 999px;
		background: var(--primary);
		transition: width 280ms linear;
	}
	.bar.indet span {
		width: 30%;
		animation: slide 1.1s ease-in-out infinite;
	}
	@keyframes slide {
		from {
			transform: translateX(-100%);
		}
		to {
			transform: translateX(340%);
		}
	}
	.wave {
		min-width: 0;
	}
	.time {
		font-size: 12.5px;
		color: var(--text);
		white-space: nowrap;
	}
	.stat {
		color: var(--text-3);
		margin-left: 4px;
		cursor: help;
	}
	.stat.slow {
		color: var(--warning);
	}
	.live-dot {
		display: inline-block;
		width: 8px;
		height: 8px;
		border-radius: 999px;
		background: var(--error);
		margin-right: 2px;
		animation: pulse 1s ease-in-out infinite;
		align-self: center;
	}
	.pb:not(.dl):not(.err) .ttl:has(.live-dot) {
		flex-direction: row;
		flex-wrap: wrap;
		align-items: center;
	}
	.idle {
		cursor: default;
	}

	/* mini player */
	.mobile {
		height: 60px;
		gap: 10px;
		padding: 0 8px 0 10px;
		grid-template-columns: auto minmax(0, 1fr) auto auto;
	}
	.mobile .main,
	.pb.mobile:not(.dl):not(.err) .main {
		grid-template-columns: minmax(0, 1fr);
		gap: 2px;
	}
	.mobile .ttl {
		font-size: 13.5px;
	}
	.mobile .sub {
		display: block;
		font-size: 11.5px;
		white-space: nowrap;
		overflow: hidden;
		text-overflow: ellipsis;
	}
	.mobile .ttl strong {
		overflow: hidden;
		text-overflow: ellipsis;
	}
	.mobile .icon-cell {
		width: 36px;
	}
	.mobile .ic {
		width: 34px;
		height: 34px;
	}
	.mobile .play {
		width: 40px;
		height: 40px;
	}
	.mobile .time {
		font-size: 11.5px;
	}
</style>
