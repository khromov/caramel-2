<!-- The colophon: credit, where it runs, storage (switch format, remove), keyboard. -->
<script lang="ts">
	import { FORMATS, type Format } from '../../../lib/app/studio.svelte';
	import { CONVERSATIONS, LANGUAGES, PHRASES } from '../../../lib/app/library';
	import { REPO } from '../../../lib/caramel/hub';
	import { useDesk } from './desk.svelte';
	import { ALT, MOD, fmtBytes } from './util';

	const desk = useDesk();
	const studio = desk.studio;
	const formats = Object.keys(FORMATS) as Format[];

	let confirming = $state(false);
	const loaded = $derived(studio.loadedFormat);
	const other = $derived<Format>((loaded ?? studio.format) === 'q8' ? 'bf16' : 'q8');
	const cachedTotal = $derived(studio.cached.q8 + studio.cached.bf16);
	const busy = $derived(studio.status === 'loading' || studio.busy);

	async function remove() {
		confirming = false;
		await desk.forget();
	}
</script>

<footer id="colophon" class="colophon" aria-labelledby="colophon-h">
	<div class="wrap">
		<h2 id="colophon-h" class="label">Colophon</h2>
		<div class="cols">
			<div class="credit">
				<p class="big">
					Caramel‑2 by <a href="https://cloudy.so" rel="noopener">Cloudy (cloudy.so)</a>,
					<a href="https://www.apache.org/licenses/LICENSE-2.0" rel="noopener">Apache 2.0</a>.
				</p>
				<p>
					{#if studio.mock}
						This copy runs the stand-in mock engine (<code>?mock</code>): no GPU, no model, a hum in place of a voice.
					{:else}
						Runs on your GPU through WebGPU{studio.gpuName ? ` (${studio.gpuName})` : ''}.
					{/if}
					Nothing you type leaves this page. Weights from <a href="https://huggingface.co/{REPO}" rel="noopener">Hugging Face</a>,
					kept in this browser after the first download.
				</p>
				<p class="small">
					The Index holds {PHRASES.length} phrases in {LANGUAGES.length} languages; the repertoire, {CONVERSATIONS.length} scenes. Set in
					Fraunces, Newsreader and IBM Plex Mono.
				</p>
			</div>

			<div class="storage">
				<h3 class="label">In this browser</h3>
				<ul>
					{#each formats as f (f)}
						{@const c = studio.cached[f]}
						{@const t = studio.totalBytes(f)}
						<li>
							<span class="f">{FORMATS[f].label}</span>
							<span class="mono">{c >= t ? fmtBytes(t) : c > 0 ? `${fmtBytes(c)} of ${fmtBytes(t)}` : `not kept · ${fmtBytes(t)}`}</span>
							{#if loaded === f}<span class="badge sc">loaded</span>{/if}
						</li>
					{/each}
				</ul>
				<p class="actions">
					{#if desk.everReady && studio.hasWebGPU}
						<button class="tl sc" disabled={busy} onclick={() => studio.load(other)}>
							Switch to {FORMATS[other].short}
							{studio.downloadBytes(other) > 0 ? `(${fmtBytes(studio.downloadBytes(other))} download)` : '(kept here)'}
						</button>
					{/if}
					{#if cachedTotal > 0 || loaded}
						{#if confirming}
							<span class="confirm">
								Remove {fmtBytes(cachedTotal)}?
								<button class="tl sc danger" onclick={remove}>Yes, remove</button>
								<button class="tl sc" onclick={() => (confirming = false)}>Keep</button>
							</span>
						{:else}
							<button class="tl sc" disabled={busy} onclick={() => (confirming = true)}>Remove from this browser</button>
						{/if}
					{/if}
				</p>
			</div>

			<div class="keys">
				<h3 class="label">Keyboard</h3>
				<dl>
					<dt><kbd>{MOD}↵</kbd></dt>
					<dd>Speak (in The Scene: Perform)</dd>
					<dt><kbd>Esc</kbd></dt>
					<dd>Stop</dd>
					<dt><kbd>{ALT}↵</kbd></dt>
					<dd>New take</dd>
					<dt><kbd>{MOD}L</kbd>, <kbd>L</kbd></dt>
					<dd>Lock or unlock the seed</dd>
					<dt><kbd>&lt;p</kbd></dt>
					<dd>Insert a pause</dd>
				</dl>
			</div>
		</div>
	</div>
</footer>

<style>
	.colophon {
		border-top: 1px solid var(--ink);
		padding: 24px 0 72px;
		font-size: 16px;
		line-height: 26px;
		scroll-margin-top: var(--mast);
	}
	.colophon > .wrap > .label {
		color: var(--ink);
		margin-bottom: 16px;
	}
	.cols {
		display: grid;
		grid-template-columns: minmax(0, 6fr) minmax(0, 3fr) minmax(0, 3fr);
		gap: var(--gutter);
	}
	.credit {
		display: grid;
		gap: 10px;
		align-content: start;
		color: var(--ink-2);
	}
	.big {
		font: 400 22px/32px var(--display);
		color: var(--ink);
	}
	.small {
		font-size: 14px;
		line-height: 22px;
	}
	code {
		font: 13px var(--mono);
	}
	.storage,
	.keys {
		border-left: 1px solid var(--hair);
		padding-left: var(--gutter);
	}
	h3 {
		margin-bottom: 8px;
	}
	.storage li {
		display: flex;
		flex-wrap: wrap;
		align-items: baseline;
		gap: 2px 8px;
		padding: 2px 0;
	}
	.f {
		font-style: italic;
	}
	.storage .mono {
		font-size: 12px;
		color: var(--ink-2);
	}
	.badge {
		color: var(--ok);
		font-weight: 600;
	}
	.actions {
		display: grid;
		justify-items: start;
		gap: 2px;
		margin-top: 10px;
		font-size: 17px;
	}
	.confirm {
		display: flex;
		align-items: baseline;
		gap: 10px;
		flex-wrap: wrap;
		font-style: italic;
	}
	.danger {
		color: var(--err);
	}
	dl {
		display: grid;
		grid-template-columns: auto 1fr;
		gap: 2px 14px;
		margin: 0;
	}
	dt {
		white-space: nowrap;
	}
	dd {
		margin: 0;
		color: var(--ink-2);
	}
	kbd {
		font: 12px/1 var(--mono);
		border: 1px solid var(--hair);
		padding: 2px 5px;
	}
	@media (max-width: 900px) {
		.cols {
			grid-template-columns: 1fr 1fr;
		}
		.credit {
			grid-column: 1 / -1;
		}
		.storage {
			border-left: 0;
			padding-left: 0;
		}
	}
	@media (max-width: 720px) {
		.colophon {
			padding-bottom: 120px;
		}
		.cols {
			grid-template-columns: 1fr;
			gap: 24px;
		}
		.keys {
			display: none;
		}
		.big {
			font-size: 20px;
			line-height: 28px;
		}
	}
</style>
