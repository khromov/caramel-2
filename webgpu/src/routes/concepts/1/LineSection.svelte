<!-- I. The Line: the pull quote, its ink rule, the controls, the margin directions and footnotes. -->
<script lang="ts">
	import { fade, slide } from 'svelte/transition';
	import { STEPS, type LineTake, type Steps } from '../../../lib/app/studio.svelte';
	import { useDesk } from './desk.svelte';
	import Controls from './Controls.svelte';
	import Directions from './Directions.svelte';
	import Footnotes from './Footnotes.svelte';
	import InkRule from './InkRule.svelte';
	import MirrorField from './MirrorField.svelte';
	import { PAUSES, STEP_NAME, chunksFromPeaks, fmtSec, speedOf } from './util';

	const desk = useDesk();
	const studio = desk.studio;

	let field: ReturnType<typeof MirrorField> | undefined = $state();
	$effect(() => {
		if (field) desk.quote = { focus: () => field?.focus('end'), insert: (t) => field?.insert(t) };
	});

	let houseStyle = $state(false);
	const stepList = Object.keys(STEPS).map(Number) as Steps[];

	const live = $derived(studio.live?.kind === 'line' ? studio.live : null);
	const lastTake = $derived(studio.takes.find((t): t is LineTake => t.kind === 'line'));
	const playingTake = $derived.by(() => {
		const p = studio.playing;
		if (!p) return undefined;
		const t = studio.takes.find((x) => x.id === p.takeId);
		return t?.kind === 'line' ? t : undefined;
	});
	const shown = $derived(playingTake ?? lastTake);
	const shownChunks = $derived(shown ? chunksFromPeaks(shown.peaks, shown.duration) : []);
	const shownNo = $derived(shown ? desk.numbers().get(shown.id) : undefined);

	const rule = $derived.by(() => {
		if (live) {
			const fa = live.firstAudioMs;
			const played = fa == null ? 0 : Math.max(0, (desk.frame.now - live.startedAt - fa - 60) / 1000);
			return {
				chunks: desk.liveChunks,
				played: Math.min(played, live.seconds),
				active: true,
				label: fmtSec(live.seconds),
				description: `Streaming: ${live.seconds.toFixed(1)} seconds received`
			};
		}
		if (shown) {
			const p = playingTake ? desk.frame.pos : 0;
			return {
				chunks: shownChunks,
				played: p,
				active: !!playingTake,
				label: playingTake ? `${p.toFixed(1)} / ${fmtSec(shown.duration)}` : `fn. ${shownNo} · ${fmtSec(shown.duration)}`,
				description: `Footnote ${shownNo}, ${shown.duration.toFixed(1)} seconds`
			};
		}
		return { chunks: [], played: 0, active: false, label: '', description: 'No audio yet' };
	});

	const stats = $derived(lastTake?.stats);
	const speed = $derived(stats ? speedOf(stats.msPerPatch) : 0);
	const digits = $derived(/\d/.test(desk.text.replace(/<p:\d*>/g, '')));

	function stepKeys(e: KeyboardEvent) {
		if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(e.key)) return;
		e.preventDefault();
		studio.steps = studio.steps === 7 ? 16 : 7;
		(e.currentTarget as HTMLElement).querySelector<HTMLElement>(`[data-steps="${studio.steps}"]`)?.focus();
	}
</script>

{#snippet steps()}
	<div class="steps" role="radiogroup" aria-label="Quality" tabindex="-1" onkeydown={stepKeys}>
		{#each stepList as n, i (n)}
			{#if i}<span class="bar" aria-hidden="true">|</span>{/if}
			<button
				role="radio"
				data-steps={n}
				aria-checked={studio.steps === n}
				tabindex={studio.steps === n ? 0 : -1}
				title={n === 16 ? `${STEPS[n].note} Fine may be slower than real time on weaker GPUs.` : STEPS[n].note}
				onclick={() => (studio.steps = n)}
			>
				{STEP_NAME[n]} <span class="mono">{n}</span>
			</button>
		{/each}
	</div>
{/snippet}

<section id="line" class="sec" aria-labelledby="line-h">
	<div class="wrap">
		<header class="sh">
			<h2 id="line-h"><span class="num">I.</span> <span class="sc">The Line</span></h2>
			<p class="dek">Write a line. Choose who reads it and how; every take is kept as a footnote.</p>
		</header>

		<div class="grid">
			<div class="quote">
				<MirrorField
					bind:this={field}
					bind:value={desk.text}
					variant="quote"
					id="the-line"
					label="The line to speak"
					describedby="pause-help"
					placeholder="Type a line to hear it read…"
				/>
				{#if digits}
					<p class="hint warn-text" transition:fade={{ duration: desk.dur(120) }}>
						Numbers read best as words: “twenty-four”, not 24.
					</p>
				{/if}
			</div>

			<div class="rule">
				<InkRule {...rule} level={desk.frame.level} />
				{#if !shown && !live}
					<p class="rule-empty">The rule fills with ink as the voice arrives, a tick for every third of a second.</p>
				{/if}
			</div>

			<div class="ctrl">
				<div class="ctl-main"><Controls /></div>
				<div class="steps-d">{@render steps()}</div>
			</div>

			<div class="pause">
				<div class="pause-row" id="pause-help">
					<span class="label">Pause</span>
					{#each PAUSES as p (p.ms)}
						<button
							class="pz"
							onclick={() => desk.quote?.insert(`<p:${p.ms}>`)}
							aria-label="Insert a {p.sec} second pause at the caret"
							title="Insert <p:{p.ms}> (or type <p)"
						>
							<span class="dots">{p.dots}</span>
							<span class="mono">{p.sec}</span>
						</button>
					{/each}
					<button class="tl house" aria-expanded={houseStyle} aria-controls="house-style" onclick={() => (houseStyle = !houseStyle)}>
						<i>House style</i>
					</button>
					<span class="steps-m">{@render steps()}</span>
				</div>
				<p class="stats mono" aria-live="off">
					{#if live}
						speaking · {fmtSec(live.seconds)}{#if live.firstAudioMs != null} · first sound {(live.firstAudioMs / 1000).toFixed(2)} s{/if}
					{:else if stats}
						first sound {(stats.firstAudioMs / 1000).toFixed(2)} s ·
						<span class:slow={speed < 1}>{speed.toFixed(1)}× real time</span>
					{/if}
				</p>
				{#if !live && stats && speed < 1}
					<p class="slow-hint warn-text">Slower than real time on this GPU. 7 steps plays live.</p>
				{/if}
				{#if houseStyle}
					<ul id="house-style" class="house-notes" transition:slide={{ duration: desk.dur(200) }}>
						<li>Write hesitations the way people say them: “um,” “I… I think so.”</li>
						<li>Pauses are <code>&lt;p:200&gt;</code>, <code>&lt;p:500&gt;</code> and <code>&lt;p:900&gt;</code>: hints, not timers. Type <code>&lt;p</code> for a menu.</li>
						<li>Laughs and breaths come on their own; there is no tag for them.</li>
						<li>Keep a line to one to three sentences. Write numbers out as words.</li>
					</ul>
				{/if}
			</div>

			<div class="notes">
				{#if desk.loadNote}
					<p class="load-note" transition:fade={{ duration: desk.dur(400) }}><sup>*</sup> {desk.loadNote}.</p>
				{/if}
				{#if studio.error && studio.status === 'ready'}
					<div class="erratum" role="alert">
						<span class="head sc">Erratum</span>
						<p>{studio.error}</p>
						<p><button class="tl sc" onclick={() => (studio.error = '')}>Dismiss</button></p>
					</div>
				{/if}
			</div>

			<div class="fn"><Footnotes /></div>
			<div class="dir"><Directions /></div>
		</div>
	</div>
</section>

<style>
	.sec {
		padding: 72px 0 112px;
		scroll-margin-top: var(--mast);
	}
	.sh {
		display: grid;
		grid-template-columns: auto 1fr;
		align-items: baseline;
		gap: 24px;
		border-top: 2px solid var(--ink);
		padding-top: 12px;
		margin-bottom: 48px;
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
	.dek {
		font-style: italic;
		color: var(--ink-2);
		justify-self: end;
		text-align: right;
	}

	.grid {
		display: grid;
		grid-template-columns: minmax(0, 8fr) minmax(0, 4fr);
		grid-template-areas:
			'quote dir'
			'rule  dir'
			'ctrl  dir'
			'pause dir'
			'notes dir'
			'fn    dir';
		grid-template-rows: auto auto auto auto auto 1fr;
		column-gap: var(--gutter);
	}
	.quote {
		grid-area: quote;
		padding-left: 4px;
	}
	.rule {
		grid-area: rule;
		margin-top: 28px;
	}
	.rule-empty {
		font: italic 400 15px/22px var(--text);
		color: var(--ink-2);
		margin-top: 4px;
	}
	.ctrl {
		grid-area: ctrl;
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 16px;
		flex-wrap: wrap;
		margin-top: 24px;
	}
	.pause {
		grid-area: pause;
		margin-top: 18px;
	}
	.notes {
		grid-area: notes;
	}
	.fn {
		grid-area: fn;
		margin-top: 40px;
	}
	.dir {
		grid-area: dir;
		border-left: 1px solid var(--hair);
		padding-left: var(--gutter);
	}
	.hint {
		font: italic 400 15px/22px var(--text);
		margin-top: 10px;
	}

	.steps {
		display: inline-flex;
		align-items: baseline;
		gap: 10px;
		font-size: 18px;
	}
	.steps:focus {
		outline: none;
	}
	.steps button {
		color: var(--ink-2);
		border-bottom: 2px solid transparent;
		padding: 2px 0;
		transition: color 120ms ease, border-color 120ms ease;
	}
	.steps button:hover {
		color: var(--ink);
	}
	.steps button[aria-checked='true'] {
		color: var(--ink);
		border-bottom-color: var(--ink);
	}
	.steps .mono {
		font-size: 14px;
	}
	.steps .bar {
		color: var(--hair);
	}

	.pause-row {
		display: flex;
		align-items: center;
		gap: 14px;
		flex-wrap: wrap;
	}
	.pz {
		display: inline-flex;
		align-items: center;
		gap: 6px;
		height: 30px;
		padding: 0 10px;
		border: 1px solid var(--hair);
		transition: border-color 120ms ease, background-color 120ms ease;
	}
	.pz:hover {
		border-color: var(--accent);
		background: var(--tint);
	}
	.pz .dots {
		color: var(--accent);
		font: 700 22px/0 var(--display);
		letter-spacing: 0.04em;
		transform: translateY(-1px);
	}
	.pz .mono {
		font-size: 12px;
		color: var(--ink-2);
	}
	.house {
		font-size: 16px;
		color: var(--ink-2);
		margin-left: 4px;
	}
	.steps-m {
		display: none;
	}
	.stats {
		font-size: 12px;
		line-height: 18px;
		color: var(--ink-2);
		margin-top: 12px;
		min-height: 18px;
	}
	.stats .slow {
		color: var(--warn-ink);
	}
	.slow-hint {
		font: italic 400 14px/20px var(--text);
	}
	.house-notes {
		margin-top: 12px;
		padding: 12px 0 12px 16px;
		border-left: 2px solid var(--accent);
		display: grid;
		gap: 4px;
		font-size: 16px;
		line-height: 24px;
		max-width: 40em;
	}
	.house-notes code {
		font: 13px var(--mono);
		color: var(--accent);
	}
	.load-note {
		margin-top: 16px;
		font: italic 400 15px/22px var(--text);
		color: var(--ink-2);
	}
	.load-note sup {
		color: var(--accent);
		font-style: normal;
	}
	.notes .erratum {
		margin-top: 16px;
	}

	@media (max-width: 960px) {
		.dek {
			display: none;
		}
	}
	@media (max-width: 720px) {
		.sec {
			padding: 40px 0 72px;
		}
		.sh {
			margin-bottom: 28px;
		}
		.grid {
			grid-template-columns: minmax(0, 1fr);
			grid-template-areas: 'quote' 'rule' 'dir' 'pause' 'notes' 'fn';
			grid-template-rows: none;
		}
		.quote {
			padding-left: 14px;
		}
		.rule {
			margin-top: 20px;
		}
		.ctrl {
			display: none;
		}
		.dir {
			border-left: 0;
			padding-left: 0;
			margin-top: 20px;
		}
		.pause {
			margin-top: 20px;
		}
		.pause-row {
			gap: 10px;
		}
		.house {
			display: none;
		}
		.steps-m {
			display: inline-flex;
			margin-left: auto;
		}
		.steps {
			font-size: 16px;
		}
		.fn {
			margin-top: 28px;
		}
	}
</style>
