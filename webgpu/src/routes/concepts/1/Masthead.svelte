<script lang="ts">
	import { FORMATS } from '../../../lib/app/studio.svelte';
	import { useDesk } from './desk.svelte';
	import Icon from './Icon.svelte';
	import Pop from './Pop.svelte';

	const desk = useDesk();
	const studio = desk.studio;

	const SECTIONS = [
		{ id: 'line', n: 'I', name: 'The Line' },
		{ id: 'scene', n: 'II', name: 'The Scene' },
		{ id: 'index', n: 'III', name: 'The Index' }
	];

	const state = $derived.by((): { tone: 'idle' | 'busy' | 'ok' | 'pulse' | 'err'; text: string; short: string } => {
		if (!desk.initDone) return { tone: 'idle', text: 'Checking this browser…', short: 'Checking…' };
		if (!studio.hasWebGPU) return { tone: 'err', text: 'No WebGPU in this browser', short: 'No WebGPU' };
		if (studio.status === 'loading') {
			const p = studio.progress;
			if (p?.phase === 'download') {
				const pct = Math.floor((100 * p.loaded) / p.total);
				return { tone: 'pulse', text: `Downloading ${FORMATS[studio.format].short} · ${pct} %`, short: `${pct} %` };
			}
			return { tone: 'pulse', text: 'Loading from this browser…', short: 'Loading…' };
		}
		if (studio.status === 'error') return { tone: 'err', text: desk.deviceLost ? 'Erratum: GPU reset' : 'Erratum', short: 'Erratum' };
		if (studio.busy) {
			const l = studio.live;
			const text = l?.kind === 'conversation' ? `Setting line ${l.lineIndex + 1} of ${l.lineCount}` : 'Speaking…';
			return { tone: 'busy', text, short: l?.kind === 'conversation' ? `${l.lineIndex + 1}/${l.lineCount}` : 'Speaking' };
		}
		if (studio.ready) {
			const f = FORMATS[studio.loadedFormat ?? studio.format].short;
			return { tone: 'ok', text: `Ready — ${f}${studio.mock ? ' (mock)' : ''}`, short: 'Ready' };
		}
		return { tone: 'idle', text: 'Not loaded', short: 'Not loaded' };
	});

	function jump(id: string, close?: () => void) {
		close?.();
		document.getElementById(id)?.scrollIntoView({ behavior: desk.dur(1) ? 'smooth' : 'auto', block: 'start' });
	}
</script>

<header class="mast">
	<div class="wrap row">
		<a class="word" href="#top" aria-label="Caramel-2, back to top">Caramel‑2</a>
		<nav aria-label="Sections">
			{#each SECTIONS as s, i (s.id)}
				{#if i}<span class="sep" aria-hidden="true">·</span>{/if}
				<a href="#{s.id}" aria-current={desk.section === s.id ? 'location' : undefined}>
					<span class="n">{s.n}</span>
					<span class="sc">{s.name}</span>
				</a>
			{/each}
		</nav>
		<p class="status" title={studio.gpuName || undefined}>
			<span class="dot {state.tone}" aria-hidden="true"></span>
			<span class="long">{state.text}</span>
			<span class="short">{state.short}</span>
		</p>
		<button
			class="icon-btn theme"
			onclick={() => desk.toggleTheme()}
			aria-label={desk.theme === 'day' ? 'Switch to the night edition' : 'Switch to the day edition'}
			title={desk.theme === 'day' ? 'Night edition' : 'Day edition'}
		>
			<Icon name={desk.theme === 'day' ? 'moon' : 'sun'} />
		</button>
		<div class="burger">
			<Pop label="Sections and edition" align="end">
				{#snippet trigger()}<Icon name="menu" />{/snippet}
				{#snippet children(close)}
					{#each SECTIONS as s (s.id)}
						<button role="menuitem" onclick={() => jump(s.id, close)}>
							<span class="mi-n">{s.n}.</span>
							{s.name}
						</button>
					{/each}
					<button role="menuitem" onclick={() => jump('colophon', close)}><span class="mi-n"></span>Colophon</button>
					<hr />
					<button
						role="menuitem"
						onclick={() => {
							desk.toggleTheme();
							close();
						}}
					>
						<Icon name={desk.theme === 'day' ? 'moon' : 'sun'} />
						{desk.theme === 'day' ? 'Night edition' : 'Day edition'}
					</button>
				{/snippet}
			</Pop>
		</div>
	</div>
</header>

<style>
	.mast {
		position: sticky;
		top: 0;
		z-index: 50;
		background: var(--paper);
		border-bottom: 1px solid var(--hair);
		transition: background-color 200ms ease, border-color 200ms ease;
	}
	.row {
		height: var(--mast);
		display: flex;
		align-items: center;
		gap: 32px;
	}
	.word {
		font: 600 26px/1 var(--display);
		font-variation-settings: 'opsz' 144, 'SOFT' 50;
		letter-spacing: -0.02em;
		text-decoration: none;
		white-space: nowrap;
	}
	nav {
		display: flex;
		align-items: baseline;
		gap: 12px;
		font-size: 17px;
		flex: 1;
	}
	nav a {
		text-decoration: none;
		color: var(--ink-2);
		padding: 6px 0;
		border-bottom: 2px solid transparent;
		white-space: nowrap;
		transition: color 120ms ease, border-color 120ms ease;
	}
	nav a:hover {
		color: var(--ink);
	}
	nav a[aria-current] {
		color: var(--ink);
		border-bottom-color: var(--accent);
	}
	nav .n {
		font: italic 500 16px/1 var(--display);
		margin-right: 4px;
	}
	.sep {
		color: var(--hair);
	}
	.status {
		display: flex;
		align-items: center;
		gap: 8px;
		font: 400 13px/1 var(--mono);
		color: var(--ink);
		white-space: nowrap;
	}
	.dot {
		width: 9px;
		height: 9px;
		border-radius: 50%;
		background: var(--ink-2);
		flex: none;
	}
	.dot.idle {
		background: transparent;
		box-shadow: inset 0 0 0 1.5px var(--ink-2);
	}
	.dot.ok {
		background: var(--ok);
	}
	.dot.busy {
		background: var(--accent);
	}
	.dot.err {
		background: var(--err);
	}
	.dot.pulse {
		background: var(--accent);
		animation: pulse 1.1s ease-in-out infinite;
	}
	@keyframes pulse {
		50% {
			opacity: 0.25;
		}
	}
	.short {
		display: none;
	}
	.burger {
		display: none;
	}
	:global(.mi-n) {
		font: italic 500 15px/1 var(--display);
		width: 26px;
		color: var(--ink-2);
	}
	@media (max-width: 900px) {
		.row {
			gap: 20px;
		}
		nav {
			gap: 8px;
			font-size: 16px;
		}
	}
	@media (max-width: 820px) {
		nav {
			display: none;
		}
		.status {
			flex: 1;
			justify-content: flex-end;
		}
		.theme {
			display: none;
		}
		.burger {
			display: block;
		}
	}
	@media (max-width: 720px) {
		.word {
			font-size: 22px;
		}
		.long {
			display: none;
		}
		.short {
			display: inline;
		}
		.row {
			gap: 12px;
		}
	}
</style>
