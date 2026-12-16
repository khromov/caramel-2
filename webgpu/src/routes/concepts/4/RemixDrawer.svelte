<!--
  Remix drawer: the line (pause chips + `<p` autocomplete), SHE / HE, the mood ribbon, Quick 7 |
  Best 16, the seed (lock, roll, edit), Speak / Stop and ⟳ New take, then the takes list.
-->
<script lang="ts">
	import { tick } from 'svelte';
	import { STEPS, type LineTake, type Steps } from '../../../lib/app/studio.svelte';
	import { language } from '../../../lib/app/library';
	import { EXPERIMENTAL_TIP, getCrate, NO_GPU } from './crate.svelte';
	import { categoryColor, fmtSec, PAUSES } from './util';
	import Icon from './Icon.svelte';
	import LiveBars from './LiveBars.svelte';
	import Menu from './Menu.svelte';
	import PauseText from './PauseText.svelte';
	import TakeRow from './TakeRow.svelte';
	import ToneRibbon from './ToneRibbon.svelte';

	let { mobile = false }: { mobile?: boolean } = $props();

	const crate = getCrate();
	const studio = crate.studio;
	let editor: ReturnType<typeof PauseText> | undefined = $state();
	let showAll = $state(false);

	const lineTakes = $derived(studio.takes.filter((t): t is LineTake => t.kind === 'line'));
	const shownTakes = $derived(showAll ? lineTakes : lineTakes.slice(0, 8));
	const speaking = $derived(crate.isActive('remix'));
	const noGpu = $derived(crate.checked && !studio.hasWebGPU);
	const digits = $derived(/\d/.test(crate.text));
	const src = $derived(crate.source);

	$effect(() => {
		if (crate.focusRemix) tick().then(() => editor?.focus());
	});

	const speakLabel = $derived(
		speaking ? 'Stop' : studio.status === 'loading' ? 'Speak after download' : studio.status === 'idle' ? 'Speak' : 'Speak'
	);

	function setSeed(v: string) {
		const n = Number(v.replace(/[^\d]/g, ''));
		if (v.trim() && Number.isFinite(n)) {
			studio.lockSeed(Math.min(n, 2 ** 31 - 1));
			crate.announce(`Seed ${studio.seed}, locked`);
		}
	}

	const TIPS = [
		['Pauses', 'Use the · ·· ··· buttons or type <p for 0.2, 0.5 or 0.9 s. They are hints, not timers.'],
		['Hesitations', 'Write them the way people say them: “um,” “I... I think so”.'],
		['Laughs and breaths', 'They come on their own; there is no tag for them.'],
		['Length', 'One to three sentences per line works best.'],
		['Numbers', 'Write numbers out as words: “twenty-two”, not “22”.']
	];
</script>

<aside class="drawer" class:mobile aria-label="Remix">
	<header class="dh">
		<div class="dt">
			<h2>Remix</h2>
			{#if src}
				<p class="src">
					<span class="dot" style="color:{categoryColor(src.category)}"></span>
					From {src.category}
					{#if src.lang !== 'en'}<span class="exp" title={EXPERIMENTAL_TIP}>{language(src.lang).native} · Exp</span>{/if}
				</p>
			{:else}
				<p class="src">Blank remix · write anything</p>
			{/if}
		</div>
		<button class="icon-btn" aria-label="Close remix" onclick={() => (crate.drawer = false)}><Icon name="x" /></button>
	</header>

	<div class="body scroll">
		<section class="block">
			<PauseText
				bind:this={editor}
				bind:value={crate.text}
				variant="display"
				rows={3}
				label="Line to speak"
				placeholder="Type a line, or press Remix on any card…"
				describedby="rx-help"
			/>
			<div class="pauses">
				<span class="eyebrow" id="rx-help">Pause</span>
				{#each PAUSES as p (p.tag)}
					<button class="pbtn" onclick={() => editor?.insert(p.tag)} title="Insert a {p.ms} ms pause ({p.tag})" aria-label="Insert a {p.ms / 1000} second pause">
						<span aria-hidden="true">{p.dots}</span>&nbsp;{p.label}
					</button>
				{/each}
				<Menu label="Writing tips" cls="icon-btn sm" role="dialog" minWidth="300px">
					{#snippet trigger()}<Icon name="help" size={18} />{/snippet}
					{#snippet children()}
						<div class="tips">
							<p class="eyebrow">Writing for Caramel-2</p>
							<dl>
								{#each TIPS as [k, v] (k)}<dt>{k}</dt><dd>{v}</dd>{/each}
							</dl>
						</div>
					{/snippet}
				</Menu>
			</div>
			{#if digits}<p class="hint">Numbers work best written out as words.</p>{/if}
		</section>

		<section class="block">
			<span class="eyebrow" id="rx-voice">Voice</span>
			<div class="voices" role="radiogroup" aria-labelledby="rx-voice">
				<button role="radio" class="vb female" aria-checked={studio.voice === 'female'} onclick={() => (studio.voice = 'female')}>
					SHE <small>female</small>
				</button>
				<button role="radio" class="vb male" aria-checked={studio.voice === 'male'} onclick={() => (studio.voice = 'male')}>
					HE <small>male</small>
				</button>
			</div>
		</section>

		<section class="block">
			<span class="eyebrow">Tone</span>
			<ToneRibbon bind:tone={studio.tone} grid={mobile} />
		</section>

		<section class="block two">
			<div class="steps">
				<span class="eyebrow" id="rx-steps">Steps</span>
				<div class="seg" role="radiogroup" aria-labelledby="rx-steps">
					{#each [7, 16] as s (s)}
						<button role="radio" aria-checked={studio.steps === s} title={STEPS[s as Steps].note} onclick={() => (studio.steps = s as Steps)}>
							{s === 7 ? 'Quick' : 'Best'} <span class="mono sn">{s}</span>
						</button>
					{/each}
				</div>
				<p class="note">{studio.steps === 7 ? 'Streams live.' : 'May be slower than real time on weaker GPUs.'}</p>
			</div>
			<div class="seed">
				<label class="eyebrow" for="rx-seed">Seed</label>
				<div class="seed-row">
					<input
						id="rx-seed"
						class="seed-in mono"
						inputmode="numeric"
						value={studio.seed}
						onchange={(e) => setSeed(e.currentTarget.value)}
						onkeydown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
						aria-describedby="rx-seed-note"
					/>
					<button
						class="icon-btn sm lockb"
						aria-pressed={studio.seedLocked}
						aria-label={studio.seedLocked ? 'Unlock seed (⌘L)' : 'Lock seed (⌘L)'}
						title={studio.seedLocked ? 'Locked: takes reuse this seed (⌘L)' : 'Unlocked: every take rolls a new seed (⌘L)'}
						onclick={() => crate.toggleLock()}><Icon name={studio.seedLocked ? 'lock' : 'unlock'} size={18} /></button
					>
					<button class="icon-btn sm" aria-label="Roll a new seed and lock it" title="New seed (rolls and locks it)" onclick={() => crate.rollSeed()}><Icon name="dice" size={18} /></button>
				</div>
				<p class="note" id="rx-seed-note">{studio.seedLocked ? 'Locked: takes reuse it' : 'Random: each take rolls one'}</p>
			</div>
		</section>

		<section class="cta">
			{#if noGpu}
				<button class="btn btn-primary speak" disabled title={NO_GPU}><Icon name="play" size={18} /> Speak</button>
			{:else}
				<button class="btn btn-primary speak" class:stop={speaking} onclick={() => crate.speakRemix()} aria-keyshortcuts="Meta+Enter Control+Enter">
					<Icon name={speaking ? 'stop' : 'play'} size={18} />
					{speakLabel}
					{#if !speaking && !mobile}<kbd>⌘↵</kbd>{/if}
				</button>
			{/if}
			<button class="btn btn-ghost newtake" onclick={() => crate.newTake()} disabled={noGpu} title="New take: fresh seed, speaks right away (Alt+Enter)" aria-keyshortcuts="Alt+Enter">
				<Icon name="retake" size={18} /> New take
			</button>
		</section>
		{#if noGpu}<p class="hint err">{NO_GPU}</p>{/if}

		<section class="takes" aria-labelledby="rx-takes">
			<header class="th">
				<h3 id="rx-takes" class="eyebrow">Takes <span class="mono">{lineTakes.length}</span></h3>
				{#if lineTakes.length}<button class="btn btn-quiet btn-sm" onclick={() => (crate.view = { name: 'takes' }, mobile && (crate.drawer = false))}>Gallery <Icon name="chevronRight" size={14} /></button>{/if}
			</header>
			<ul class="list">
				{#if speaking && studio.live}
					<li class="live">
						<span class="play sm active" aria-hidden="true"><Icon name="stop" size={16} /></span>
						<div class="lmid">
							<p class="lt"><span class="mono n">new</span> Speaking · seed <span class="mono">{studio.live.seed}</span></p>
							<LiveBars values={crate.meter} height={20} gap={4} thin />
						</div>
						<span class="mono ls">{fmtSec(studio.live.seconds)}{#if studio.live.firstAudioMs !== null}<br /><span class="fs">1st {(studio.live.firstAudioMs / 1000).toFixed(2)} s</span>{/if}</span>
					</li>
				{/if}
				{#each shownTakes as t (t.id)}<TakeRow take={t} />{/each}
			</ul>
			{#if !lineTakes.length && !speaking}
				<p class="empty">Every Speak makes a numbered take with its own seed. Lock a seed you like to keep that delivery while you change the words.</p>
			{/if}
			{#if lineTakes.length > 8}
				<button class="btn btn-quiet btn-sm more" onclick={() => (showAll = !showAll)}>{showAll ? 'Show fewer' : `Show all ${lineTakes.length}`}</button>
			{/if}
		</section>
	</div>
</aside>

<style>
	.drawer {
		display: grid;
		grid-template-rows: auto minmax(0, 1fr);
		width: 380px;
		height: 100%;
		background: var(--surface);
		border-left: 1px solid var(--line);
	}
	.drawer.mobile {
		width: 100%;
		border-left: 0;
	}
	.dh {
		display: flex;
		align-items: flex-start;
		justify-content: space-between;
		gap: 12px;
		padding: 18px 16px 10px 22px;
	}
	.dh h2 {
		font: 700 22px/26px var(--font-display);
		letter-spacing: -0.01em;
	}
	.src {
		display: flex;
		align-items: center;
		gap: 6px;
		margin-top: 4px;
		color: var(--text-2);
		font-size: 12.5px;
	}
	.body {
		overflow-y: auto;
		padding: 4px 22px 28px;
		display: grid;
		align-content: start;
		gap: 16px;
	}
	.block {
		display: grid;
		gap: 8px;
	}
	.pauses {
		display: flex;
		align-items: center;
		gap: 6px;
	}
	.pauses .eyebrow {
		margin-right: 4px;
	}
	.pbtn {
		height: 30px;
		padding: 0 11px;
		border-radius: 999px;
		background: var(--primary-tint);
		color: var(--primary-text);
		font: 600 12px/1 var(--font-mono);
	}
	.pbtn:hover {
		box-shadow: inset 0 0 0 1px var(--primary);
	}
	.pauses :global(.icon-btn) {
		margin-left: auto;
	}
	.tips {
		padding: 8px 8px 4px;
		max-width: 320px;
	}
	.tips dl {
		margin: 8px 0 0;
		display: grid;
		gap: 2px;
	}
	.tips dt {
		font-weight: 600;
		margin-top: 6px;
	}
	.tips dd {
		margin: 0;
		color: var(--text-2);
		font-size: 13px;
	}
	.hint {
		color: var(--warning);
		font-size: 12.5px;
	}
	.hint.err {
		color: var(--error);
		margin-top: -8px;
	}
	.voices {
		display: grid;
		grid-template-columns: 1fr 1fr;
		gap: 8px;
	}
	.vb {
		height: 42px;
		border-radius: 999px;
		font: 700 15px/1 var(--font-display);
		letter-spacing: 0.06em;
		background: var(--surface-2);
		box-shadow: inset 0 0 0 1.5px var(--line);
		display: inline-flex;
		align-items: center;
		justify-content: center;
		gap: 8px;
		transition:
			background 160ms,
			color 160ms;
	}
	.vb small {
		font: 500 11.5px/1 var(--font-ui);
		letter-spacing: 0;
		opacity: 0.8;
	}
	.vb.female {
		color: var(--she);
	}
	.vb.male {
		color: var(--he);
	}
	.vb.female[aria-checked='true'] {
		background: var(--she);
		color: var(--on-voice);
		box-shadow: none;
	}
	.vb.male[aria-checked='true'] {
		background: var(--he);
		color: var(--on-voice);
		box-shadow: none;
	}
	.two {
		grid-template-columns: auto minmax(0, 1fr);
		gap: 18px;
		align-items: start;
	}
	.steps,
	.seed {
		display: grid;
		gap: 8px;
		align-content: start;
	}
	.sn {
		font-size: 11.5px;
		opacity: 0.75;
	}
	.note {
		font-size: 12px;
		color: var(--text-2);
	}
	.seed-row {
		display: flex;
		align-items: center;
		gap: 2px;
	}
	.seed-in {
		width: 0;
		flex: 1;
		min-width: 70px;
		height: 36px;
		padding: 0 10px;
		border-radius: 10px;
		border: 1px solid var(--line);
		background: var(--surface-2);
		font-size: 14px;
		outline: none;
	}
	.seed-in:focus,
	.seed-in:focus-visible {
		outline: none;
		border-color: var(--primary);
		box-shadow: 0 0 0 3px var(--primary-tint);
	}
	.lockb[aria-pressed='true'] {
		background: var(--primary-tint);
	}
	.cta {
		display: grid;
		grid-template-columns: 1fr auto;
		gap: 8px;
	}
	.speak {
		height: 48px;
		font-size: 16px;
	}
	.speak.stop {
		background: var(--text);
		color: var(--bg);
	}
	kbd {
		font: 500 11.5px/1 var(--font-mono);
		padding: 3px 6px;
		border-radius: 6px;
		box-shadow: inset 0 0 0 1px currentColor;
		opacity: 0.55;
	}
	.newtake {
		height: 48px;
	}
	.takes {
		display: grid;
		gap: 6px;
		border-top: 1px solid var(--line);
		padding-top: 14px;
	}
	.th {
		display: flex;
		align-items: center;
		justify-content: space-between;
	}
	.th .mono {
		margin-left: 6px;
		color: var(--text);
	}
	.list {
		list-style: none;
		margin: 0 -8px;
		padding: 0;
		display: grid;
		gap: 2px;
	}
	.live {
		display: grid;
		grid-template-columns: auto minmax(0, 1fr) auto;
		align-items: center;
		gap: 10px;
		padding: 10px 8px;
		border-radius: 12px;
		background: var(--primary-tint);
		animation: in 200ms var(--ease);
	}
	.lmid {
		display: grid;
		gap: 4px;
	}
	.lt {
		font-size: 13px;
	}
	.lt .n {
		color: var(--primary-text);
		font-weight: 600;
		margin-right: 4px;
	}
	.ls {
		font-size: 12px;
		text-align: right;
	}
	.fs {
		color: var(--text-2);
		font-size: 11px;
	}
	.empty {
		color: var(--text-2);
		font-size: 13px;
		padding: 6px 0;
	}
	.more {
		justify-self: start;
	}
	@keyframes in {
		from {
			opacity: 0;
			transform: translateY(-6px);
		}
	}
	@media (max-width: 720px) {
		.dh {
			padding: 14px 12px 6px 16px;
		}
		.body {
			padding: 4px 16px 24px;
		}
		.two {
			grid-template-columns: 1fr;
		}
	}
</style>
