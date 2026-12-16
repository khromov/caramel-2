<!--
  Episode-style cover for a conversation (library item or one of yours): two overlapping speaker
  circles on a dark square. ▶ renders it (playing as it goes) or replays the finished take.
-->
<script lang="ts">
	import { language, type LibraryConversation } from '../../../lib/app/library';
	import { EXPERIMENTAL_TIP, getCrate, NO_GPU, type Draft } from './crate.svelte';
	import { categoryColor, estConversation, fmtClock, initial, VOICE_LABEL } from './util';
	import Icon from './Icon.svelte';
	import LiveBars from './LiveBars.svelte';

	let { convo, draft }: { convo?: LibraryConversation; draft?: Draft } = $props();

	const crate = getCrate();
	const studio = crate.studio;
	const d = $derived(draft ?? (convo ? crate.libraryDraft(convo, false) : undefined));
	const title = $derived(draft?.title ?? convo?.title ?? '');
	const category = $derived(draft?.category ?? convo?.category ?? 'Yours');
	const lang = $derived(draft?.lang ?? convo?.lang ?? 'en');
	const lines = $derived(draft?.rows ?? convo?.lines ?? []);
	const est = $derived(estConversation(lines, studio.gapMs));
	const take = $derived(d ? crate.draftTake(d) : null);
	const fresh = $derived(!!d && crate.fresh(d));
	const rendering = $derived(!!d && crate.isActive(`draft:${d.id}`));
	const playing = $derived(!!take && crate.isPlaying(take));
	const queued = $derived(!!d && crate.isQueued(`draft:${d.id}`));
	const interrupted = $derived(!!d && crate.interrupted === `draft:${d.id}`);
	const live = $derived(rendering || playing);
	const noGpu = $derived(crate.checked && !studio.hasWebGPU);
	const names = $derived({
		female: d ? crate.voiceName(d, 'female') : VOICE_LABEL.female,
		male: d ? crate.voiceName(d, 'male') : VOICE_LABEL.male
	});
	const label = (n: string) => (n === 'She' || n === 'He' ? n : initial(n));

	function open() {
		if (draft) crate.openDraft(draft);
		else if (convo) crate.openLibrary(convo);
	}
	function play() {
		if (draft) {
			if (take && fresh) void crate.togglePlay(take);
			else void crate.renderDraft(draft);
		} else if (convo) void crate.playLibrary(convo);
	}
	const playLabel = $derived(rendering ? 'Stop rendering' : playing ? 'Stop playback' : take && fresh ? `Play ${title}` : `Render and play ${title}`);
</script>

<article class="cc" class:live>
	<div class="cover" style="--cat:{categoryColor(category)}">
		<button class="open" onclick={open} aria-label="Open {title}">
			<span class="avs" aria-hidden="true">
				<span class="av she">{label(names.female)}</span>
				<span class="av he">{label(names.male)}</span>
			</span>
		</button>
		<span class="tag">{category}</span>
		{#if live}
			<div class="prog" aria-hidden="true">
				<LiveBars values={crate.meter} color="#F4B860" height={28} gap={2} />
				<span class="mono">
					{#if rendering && studio.live}{studio.live.lineIndex + 1}/{studio.live.lineCount}{:else}{fmtClock(crate.pos)}{/if}
				</span>
			</div>
		{:else if queued}
			<span class="flag"><Icon name="clock" size={13} /> Plays when ready</span>
		{:else if interrupted}
			<span class="flag x"><Icon name="alert" size={13} /> Interrupted</span>
		{:else if take && fresh}
			<span class="flag ok"><Icon name="check" size={13} /> {fmtClock(take.duration)}</span>
		{/if}
		{#if noGpu}
			<span class="play sm muted cplay" title={NO_GPU} aria-label={NO_GPU} role="img">–</span>
		{:else}
			<button class="play cplay" class:active={live} aria-label={playLabel} title={playLabel} onclick={play}>
				<Icon name={live ? 'stop' : 'play'} size={18} />
			</button>
		{/if}
	</div>
	<button class="title" onclick={open}>{title}</button>
	<p class="meta">
		<span class="mono">{lines.length} lines · ≈ {Math.round(est)} s</span>
		{#if lang !== 'en'}<span class="exp" title={EXPERIMENTAL_TIP}>{lang.toUpperCase()} · Exp</span>{/if}
		{#if lang !== 'en'}<span class="sr-only">{language(lang).name}</span>{/if}
	</p>
</article>

<style>
	.cc {
		display: grid;
		gap: 10px;
		align-content: start;
		min-width: 0;
	}
	.cover {
		position: relative;
		aspect-ratio: 1;
		border-radius: 14px;
		background:
			radial-gradient(120% 90% at 100% 0%, color-mix(in srgb, var(--cat) 30%, transparent), transparent 60%),
			#22252c;
		overflow: hidden;
		transition:
			transform 160ms var(--ease),
			box-shadow 160ms;
	}
	.cover::after {
		content: '';
		position: absolute;
		left: 0;
		right: 0;
		bottom: 0;
		height: 4px;
		background: var(--cat);
	}
	.cc:hover .cover {
		transform: translateY(-2px);
		box-shadow: var(--shadow-sm);
	}
	.live .cover {
		box-shadow: 0 0 0 2px var(--primary);
	}
	.open {
		position: absolute;
		inset: 0;
		display: grid;
		place-items: center;
		border-radius: 14px;
	}
	.open:focus-visible {
		outline-offset: -4px;
	}
	.avs {
		display: flex;
	}
	.av {
		display: grid;
		place-items: center;
		width: 48px;
		height: 48px;
		border-radius: 999px;
		font: 700 13px/1 var(--font-display);
		color: #121318;
		box-shadow: 0 0 0 3px #22252c;
	}
	.av.she {
		background: #ff8fa3;
		position: relative;
		z-index: 1;
	}
	.av.he {
		background: #7cc4ff;
		margin-left: -10px;
	}
	.tag {
		position: absolute;
		left: 12px;
		top: 12px;
		font: 600 10.5px/1 var(--font-ui);
		letter-spacing: 0.08em;
		text-transform: uppercase;
		color: rgba(242, 242, 243, 0.78);
		pointer-events: none;
	}
	.prog {
		position: absolute;
		left: 12px;
		right: 60px;
		bottom: 16px;
		display: flex;
		align-items: center;
		gap: 8px;
		color: #f2f2f3;
		font-size: 12px;
		pointer-events: none;
	}
	.flag {
		position: absolute;
		left: 12px;
		bottom: 18px;
		display: inline-flex;
		align-items: center;
		gap: 4px;
		height: 22px;
		padding: 0 8px;
		border-radius: 999px;
		font: 600 11.5px/1 var(--font-mono);
		background: rgba(244, 184, 96, 0.18);
		color: #f4b860;
		pointer-events: none;
	}
	.flag.ok {
		background: rgba(255, 255, 255, 0.1);
		color: #f2f2f3;
	}
	.flag.x {
		background: rgba(255, 92, 92, 0.2);
		color: #ff8a8a;
	}
	.cplay {
		position: absolute;
		right: 12px;
		bottom: 14px;
		background: #f2f2f3;
		color: #101114;
	}
	.cplay.active {
		background: #f4b860;
		color: #17130c;
	}
	.title {
		text-align: left;
		font: 600 16px/21px var(--font-display);
		letter-spacing: -0.01em;
	}
	.title:hover {
		text-decoration: underline;
		text-underline-offset: 3px;
	}
	.meta {
		display: flex;
		align-items: center;
		gap: 8px;
		margin-top: -6px;
		color: var(--text-2);
		font-size: 12px;
	}
</style>
