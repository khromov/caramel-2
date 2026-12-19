<!-- "Set up the voice engine": format choice, download status (minimisable), errors with retry. -->
<script lang="ts">
	import { FORMATS, type Format } from '../../../lib/app/studio.svelte';
	import type { Booth } from './booth.svelte';
	import Icon from './Icon.svelte';
	import { bytes, clock } from './ui';

	let {
		booth,
		open,
		rate,
		errorKind,
		onclose
	}: { booth: Booth; open: boolean; rate: number; errorKind: 'download' | 'gpu' | null; onclose: () => void } = $props();

	const studio = $derived(booth.studio);
	const uid = $props.id();
	const FORMAT_IDS: Format[] = ['q8', 'bf16'];
	let choice = $state<Format>('q8');
	let dlg: HTMLDialogElement | undefined = $state();

	$effect(() => {
		if (!dlg) return;
		if (open && !dlg.open) {
			dlg.showModal();
			dlg.querySelector<HTMLElement>('.btn.primary')?.focus();
		}
		else if (!open && dlg.open) dlg.close();
	});

	const p = $derived(studio.progress);
	const loading = $derived(studio.status === 'loading');
	const dl = $derived(loading && p?.phase === 'download');
	const pct = $derived(p ? (100 * p.loaded) / Math.max(1, p.total) : 0);
	const eta = $derived(p && rate > 0 ? (p.total - p.loaded) / rate : null);
	const failed = $derived(studio.status === 'error' && errorKind === 'download');
	const left = $derived(studio.downloadBytes(choice));
</script>

<dialog
	bind:this={dlg}
	class="setup"
	aria-labelledby="{uid}-t"
	aria-describedby="{uid}-d"
	oncancel={(e) => {
		e.preventDefault();
		onclose();
	}}
>
	<header>
		<h2 id="{uid}-t">
			{#if dl}Downloading the voice engine{:else if loading}Loading the voice engine{:else if failed}Download stopped{:else}Set up the voice engine{/if}
		</h2>
		<button type="button" class="ib" aria-label={loading ? 'Minimise: work while it downloads' : 'Close'} onclick={onclose}>
			<Icon name={loading ? 'down' : 'x'} />
		</button>
	</header>

	{#if loading}
		<div class="status" id="{uid}-d">
			<p class="what">{FORMATS[studio.format].label}</p>
			{#if dl && p}
				<div class="bar" role="progressbar" aria-label="Download" aria-valuemin="0" aria-valuemax="100" aria-valuenow={Math.round(pct)}>
					<i style:width="{pct}%"></i>
				</div>
				<div class="nums">
					<span><b>{bytes(p.loaded)}</b> of {bytes(p.total)} · <b>{Math.floor(pct)} %</b></span>
					<span class="r">{rate > 0 ? `${bytes(rate)}/s` : 'starting…'}{eta !== null ? ` · about ${clock(eta)} left` : ''}</span>
				</div>
				<p class="small">You can keep writing, pasting scripts and browsing; SPEAK unlocks when the engine is ready.</p>
			{:else}
				<div class="bar indet" role="progressbar" aria-label="Loading onto the GPU"><i></i></div>
				<div class="nums"><span>Loading from this browser onto the GPU…</span></div>
				<p class="small">This takes a few seconds and happens on every visit.</p>
			{/if}
		</div>
		<footer>
			<button type="button" class="btn" onclick={() => studio.cancelLoad()}>Cancel</button>
			<button type="button" class="btn primary" onclick={onclose}><Icon name="down" />Work while it downloads</button>
		</footer>
	{:else}
		<p class="lede" id="{uid}-d">
			{#if failed}
				<span class="errtxt"><Icon name="warn" size={14} />{studio.error}</span>
				{#if studio.cached[studio.format] > 0}<span class="kept">{bytes(studio.cached[studio.format])} of {bytes(studio.totalBytes(studio.format))} is kept; Retry continues from there.</span>{/if}
			{:else}
				Caramel-2 runs entirely on your GPU, in this tab. Pick a format to download once.
			{/if}
		</p>
		<div class="opts" role="radiogroup" aria-label="Weight format">
			{#each FORMAT_IDS as f (f)}
				{@const need = studio.downloadBytes(f)}
				<label class="opt" class:on={choice === f}>
					<input type="radio" name="{uid}-fmt" value={f} bind:group={choice} />
					<i class="radio"></i>
					<span class="ot">
						<span class="on1"><b>{FORMATS[f].short}</b> · {f === 'q8' ? 'int8' : 'bf16'}{#if f === 'q8'}<span class="rec">Recommended</span>{/if}</span>
						<span class="note">{FORMATS[f].desc}</span>
					</span>
					<span class="size">{need === 0 ? 'cached' : bytes(need)}</span>
				</label>
			{/each}
		</div>
		<p class="fine"><Icon name="info" size={14} />Downloads once from Hugging Face and is cached in this browser. Nothing is uploaded: your text and audio never leave this page.</p>
		<footer>
			<button type="button" class="btn" onclick={onclose}>Not now, just look around</button>
			<button type="button" class="btn primary big" onclick={() => studio.load(choice)}>
				<Icon name={left === 0 ? 'chip' : 'download'} />
				{failed ? 'Retry' : left === 0 ? `Load ${FORMATS[choice].short} (cached)` : `Download ${bytes(left)}`}
			</button>
		</footer>
	{/if}
</dialog>

<style>
	.setup {
		width: min(520px, calc(100vw - 24px));
		padding: 0;
		border: 1px solid var(--line-2);
		border-radius: 6px;
		background: var(--panel);
		color: var(--text);
		box-shadow: 0 24px 64px rgb(0 0 0 / 0.6);
	}
	.setup::backdrop {
		background: rgb(14 15 18 / 0.66);
		backdrop-filter: grayscale(0.4);
	}
	header {
		display: flex;
		align-items: center;
		justify-content: space-between;
		padding: 14px 14px 0 20px;
	}
	h2 {
		margin: 0;
		font: 700 15px/1.3 var(--sans);
	}
	.lede {
		margin: 6px 20px 14px;
		color: var(--text-2);
		font-size: 13px;
		line-height: 1.5;
	}
	.errtxt {
		display: flex;
		gap: 6px;
		align-items: center;
		color: #ff8a8b;
	}
	.kept {
		display: block;
		margin-top: 4px;
	}
	.opts {
		display: flex;
		flex-direction: column;
		margin: 0 20px;
		border: 1px solid var(--line);
		border-radius: 4px;
		overflow: hidden;
	}
	.opt {
		position: relative;
		display: flex;
		align-items: flex-start;
		gap: 12px;
		padding: 14px 14px;
		cursor: pointer;
		background: var(--bg);
	}
	.opt + .opt {
		border-top: 1px solid var(--line);
	}
	.opt.on {
		background: color-mix(in srgb, var(--amber) 7%, var(--bg));
		box-shadow: inset 2px 0 0 var(--amber);
	}
	.opt input {
		position: absolute;
		opacity: 0;
		pointer-events: none;
	}
	.opt:has(input:focus-visible) {
		outline: 2px solid var(--amber);
		outline-offset: -2px;
	}
	.radio {
		flex: none;
		width: 14px;
		height: 14px;
		margin-top: 2px;
		border-radius: 50%;
		border: 1.5px solid var(--text-3);
	}
	.opt.on .radio {
		border-color: var(--amber);
		background: radial-gradient(circle, var(--amber) 0 3.5px, transparent 4px);
	}
	.ot {
		flex: 1;
		display: flex;
		flex-direction: column;
		gap: 4px;
	}
	.on1 {
		display: flex;
		align-items: center;
		gap: 4px;
		font-size: 14px;
		color: var(--text-2);
	}
	.on1 b {
		color: var(--text);
	}
	.rec {
		margin-left: 6px;
		font: 700 9.5px/1 var(--mono);
		letter-spacing: 0.06em;
		text-transform: uppercase;
		color: var(--amber-ink);
		background: var(--amber);
		padding: 3px 5px;
		border-radius: 2px;
	}
	.note {
		font-size: 12.5px;
		line-height: 1.45;
		color: var(--text-2);
	}
	.size {
		font: 600 15px var(--mono);
		color: var(--text);
		white-space: nowrap;
	}
	.fine {
		display: flex;
		gap: 8px;
		align-items: flex-start;
		margin: 12px 20px 0;
		font-size: 12px;
		line-height: 1.5;
		color: var(--text-2);
	}
	.fine :global(svg) {
		margin-top: 1px;
		color: var(--text-3);
	}
	footer {
		display: flex;
		justify-content: space-between;
		gap: 8px;
		padding: 16px 20px 18px;
	}
	.status {
		padding: 10px 20px 0;
	}
	.what {
		margin: 0 0 12px;
		font: 600 12px var(--mono);
		color: var(--text-2);
		letter-spacing: 0.04em;
	}
	.bar {
		position: relative;
		height: 8px;
		border-radius: 4px;
		background: var(--bg);
		box-shadow: inset 0 0 0 1px var(--line);
		overflow: hidden;
	}
	.bar i {
		position: absolute;
		inset: 0 auto 0 0;
		border-radius: 4px;
		background: linear-gradient(90deg, #d99a1e, var(--amber));
		transition: width 0.3s linear;
	}
	.bar.indet i {
		width: 30%;
		animation: indet 1.1s ease-in-out infinite;
	}
	.nums {
		display: flex;
		justify-content: space-between;
		gap: 12px;
		margin-top: 10px;
		font: 500 12.5px var(--mono);
		color: var(--text-2);
		flex-wrap: wrap;
	}
	.nums b {
		color: var(--text);
		font-weight: 600;
	}
	.small {
		margin: 12px 0 0;
		font-size: 12px;
		color: var(--text-2);
	}
	@keyframes indet {
		from {
			left: -30%;
		}
		to {
			left: 100%;
		}
	}
	@media (max-width: 600px) {
		footer {
			flex-direction: column-reverse;
		}
		footer :global(.btn) {
			justify-content: center;
			height: 40px;
		}
	}
</style>
