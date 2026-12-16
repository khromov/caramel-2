<!--
  First run, triggered by intent: pressing any ▶ before the voice exists opens this. Two cards
  (Fast / Reference) with sizes from the core; the phrase you pressed plays once it's ready.
-->
<script lang="ts">
	import { FORMATS, type Format } from '../../../lib/app/studio.svelte';
	import { getCrate } from './crate.svelte';
	import { fmtBytes } from './util';
	import Icon from './Icon.svelte';

	const crate = getCrate();
	const studio = crate.studio;
	let dlg: HTMLDialogElement | undefined = $state();
	let choice = $state<Format>('q8');
	let started = false;

	$effect(() => {
		if (!dlg) return;
		if (crate.dialog && !dlg.open) {
			started = false;
			choice = studio.format;
			dlg.showModal();
		} else if (!crate.dialog && dlg.open) dlg.close();
	});

	const precision = (f: Format) => FORMATS[f].label.match(/\((.+)\)/)?.[1] ?? f;
	const size = (f: Format) => {
		const left = studio.downloadBytes(f);
		return left === 0 ? 'Cached' : fmtBytes(left);
	};

	function go() {
		started = true;
		crate.dialog = false;
		void studio.load(choice);
	}

	function onclose() {
		if (!started && crate.queued) crate.queued = null;
		crate.dialog = false;
	}
</script>

<dialog bind:this={dlg} class="fd" aria-labelledby="fd-title" aria-describedby="fd-desc" {onclose}>
	<div class="in">
		<header>
			<div>
				<p class="eyebrow">One-time setup</p>
				<h2 id="fd-title">Download the voice to play</h2>
			</div>
			<button class="icon-btn" aria-label="Close" onclick={() => dlg?.close()}><Icon name="x" /></button>
		</header>

		{#if crate.queued}
			<p class="then"><Icon name="clock" size={16} /> Then we'll play: <q>{crate.queued.label}</q></p>
		{/if}

		<p class="desc" id="fd-desc">
			Everything here is generated live on your GPU. The voice downloads once from Hugging Face and stays in this browser. Nothing you type is uploaded.
		</p>

		<div class="opts" role="radiogroup" aria-label="Format">
			{#each ['q8', 'bf16'] as const as f (f)}
				<button class="opt" class:rec={f === 'q8'} role="radio" aria-checked={choice === f} onclick={() => (choice = f)} ondblclick={go}>
					<span class="top">
						<span class="radio" aria-hidden="true"></span>
						<strong>{FORMATS[f].short}</strong>
						<span class="prec mono">{precision(f)}</span>
						{#if f === 'q8'}<span class="badge-rec">Recommended</span>{/if}
					</span>
					<span class="size">{size(f)}</span>
					<span class="note">{FORMATS[f].note}</span>
				</button>
			{/each}
		</div>

		<footer>
			<button class="btn btn-quiet" onclick={() => dlg?.close()}>Not now</button>
			<button class="btn btn-primary" onclick={go}>
				<Icon name="download" size={18} />
				{studio.downloadBytes(choice) === 0 ? `Load ${FORMATS[choice].short} from this browser` : `Download ${FORMATS[choice].short} · ${fmtBytes(studio.downloadBytes(choice))}`}
			</button>
		</footer>
	</div>
</dialog>

<style>
	.fd {
		width: min(560px, calc(100vw - 24px));
		max-height: calc(100dvh - 24px);
		padding: 0;
		border: 1px solid var(--line);
		border-radius: 22px;
		background: var(--surface);
		color: var(--text);
		box-shadow: var(--shadow);
	}
	.fd::backdrop {
		background: var(--scrim);
		backdrop-filter: blur(1.5px);
	}
	.fd[open] {
		animation: pop 220ms var(--ease);
	}
	@keyframes pop {
		from {
			opacity: 0;
			transform: translateY(8px) scale(0.98);
		}
	}
	.in {
		display: grid;
		gap: 16px;
		padding: 22px 24px 20px;
	}
	header {
		display: flex;
		justify-content: space-between;
		align-items: flex-start;
	}
	h2 {
		margin-top: 4px;
		font: 700 26px/30px var(--font-display);
		letter-spacing: -0.02em;
	}
	.then {
		display: flex;
		align-items: center;
		gap: 8px;
		padding: 10px 12px;
		border-radius: 12px;
		background: var(--primary-tint);
		color: var(--text);
		font-size: 14px;
	}
	.then :global(svg) {
		color: var(--primary-text);
	}
	.then q {
		font: 500 15px/1.3 var(--font-display);
	}
	.desc {
		color: var(--text-2);
		font-size: 14px;
	}
	.opts {
		display: grid;
		grid-template-columns: 1fr 1fr;
		gap: 12px;
	}
	.opt {
		display: grid;
		align-content: start;
		gap: 8px;
		padding: 16px;
		border-radius: 16px;
		text-align: left;
		background: var(--surface-2);
		box-shadow: inset 0 0 0 1.5px var(--line);
		transition: box-shadow 140ms;
	}
	.opt.rec {
		box-shadow: inset 0 0 0 1.5px color-mix(in srgb, var(--primary) 55%, var(--line));
	}
	.opt[aria-checked='true'] {
		box-shadow:
			inset 0 0 0 2px var(--primary),
			0 0 0 4px var(--primary-tint);
	}
	.top {
		display: flex;
		align-items: center;
		flex-wrap: wrap;
		gap: 8px;
	}
	.top strong {
		font: 700 18px/1 var(--font-display);
	}
	.prec {
		font-size: 11.5px;
		color: var(--text-2);
	}
	.radio {
		width: 16px;
		height: 16px;
		border-radius: 999px;
		box-shadow: inset 0 0 0 2px var(--text-3);
	}
	.opt[aria-checked='true'] .radio {
		box-shadow: inset 0 0 0 5px var(--primary);
	}
	.badge-rec {
		height: 20px;
		padding: 0 8px;
		border-radius: 999px;
		display: inline-flex;
		align-items: center;
		background: var(--primary-fill);
		color: var(--on-primary);
		font: 600 10.5px/1 var(--font-ui);
		letter-spacing: 0.04em;
		text-transform: uppercase;
	}
	.size {
		font: 600 24px/1 var(--font-mono);
		letter-spacing: -0.02em;
	}
	.note {
		color: var(--text-2);
		font-size: 13px;
		line-height: 1.45;
	}
	footer {
		display: flex;
		justify-content: flex-end;
		gap: 8px;
		flex-wrap: wrap;
	}
	@media (max-width: 560px) {
		.opts {
			grid-template-columns: 1fr;
		}
		.in {
			padding: 18px 16px 16px;
		}
		footer .btn-primary {
			flex: 1;
		}
	}
</style>
