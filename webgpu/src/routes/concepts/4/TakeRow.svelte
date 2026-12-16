<!-- One take in the Remix drawer: play/stop with progress, ★ keep, ⤓ WAV/MP3, ⋮ recreate / lock seed / retake / stats / remove. -->
<script lang="ts">
	import type { LineTake } from '../../../lib/app/studio.svelte';
	import { getCrate } from './crate.svelte';
	import { fmtSec, fmtSpeed, quote, speedX, toneName, VOICE_LABEL } from './util';
	import Icon from './Icon.svelte';
	import Menu from './Menu.svelte';
	import Wave from './Wave.svelte';
	import LiveBars from './LiveBars.svelte';

	let { take: t }: { take: LineTake } = $props();
	const crate = getCrate();
	const studio = crate.studio;
	const playing = $derived(crate.isPlaying(t));
	const retaking = $derived(crate.isActive(`take:${t.id}`));
	const starred = $derived(crate.starred.has(t.id));
	const speed = $derived(speedX(t.stats));
	const locked = $derived(studio.seedLocked && studio.seed === t.seed);

	async function copySeed() {
		try {
			await navigator.clipboard.writeText(String(t.seed));
			crate.toast(`Seed ${t.seed} copied`);
		} catch {
			crate.toast(`Seed ${t.seed}`);
		}
	}
</script>

<li class="tk" class:playing class:cur={crate.currentId === t.id}>
	<button class="play sm" class:active={playing} onclick={() => crate.togglePlay(t)} aria-label="{playing ? 'Stop' : 'Play'} take {t.id}">
		<Icon name={playing ? 'stop' : 'play'} size={16} />
	</button>
	<div class="mid">
		<p class="line"><span class="n mono">#{t.id}</span><span class="q">{quote(t.text, 64)}</span><span class="d mono">{fmtSec(t.duration)}</span></p>
		<div class="wv">
			{#if retaking}
				<LiveBars values={crate.meter} height={20} gap={4} thin />
			{:else}
				<Wave peaks={t.peaks} bars={40} height={20} progress={playing ? crate.pos / t.duration : 0} color="var(--primary)" rest="var(--text-3)" />
			{/if}
		</div>
		<p class="meta mono">
			<span class={t.voice}>{VOICE_LABEL[t.voice]}</span> · {toneName(t.tone)} ·
			<button class="seed" class:locked onclick={() => crate.lockTakeSeed(t.seed)} title="Lock this take's seed" aria-label="Lock this take's seed, {t.seed}">
				<Icon name={locked ? 'lock' : 'unlock'} size={12} />{t.seed}
			</button>
		</p>
	</div>
	<div class="acts">
		<button class="icon-btn sm" aria-pressed={starred} aria-label={starred ? 'Unstar take' : 'Star take (keep)'} title={starred ? 'Starred' : 'Star to keep'} onclick={() => (starred ? crate.starred.delete(t.id) : crate.starred.add(t.id))}>
			<Icon name={starred ? 'star' : 'starOutline'} size={18} />
		</button>
		<Menu label="Download take {t.id}" cls="icon-btn sm">
			{#snippet trigger()}<Icon name="download" size={18} />{/snippet}
			{#snippet children(close)}
				<button class="menu-item" role="menuitem" onclick={() => (studio.download(t, 'wav'), close())}>WAV <span class="meta">24-bit</span></button>
				<button class="menu-item" role="menuitem" onclick={() => (studio.download(t, 'mp3'), close())}>MP3 <span class="meta">128 kbps</span></button>
			{/snippet}
		</Menu>
		<Menu label="More for take {t.id}" cls="icon-btn sm" minWidth="240px">
			{#snippet trigger()}<Icon name="more" size={18} />{/snippet}
			{#snippet children(close)}
				<button class="menu-item" role="menuitem" onclick={() => (crate.recreate(t), close())}><Icon name="refresh" size={16} /> Recreate (text, tone, seed)</button>
				<button class="menu-item" role="menuitem" onclick={() => (crate.lockTakeSeed(t.seed), close())}><Icon name="lock" size={16} /> Lock this take's seed <span class="meta">{t.seed}</span></button>
				<button class="menu-item" role="menuitem" disabled={!studio.hasWebGPU} onclick={() => (crate.retake(t), close())}><Icon name="retake" size={16} /> Retake with a new seed</button>
				<button class="menu-item" role="menuitem" onclick={() => (copySeed(), close())}><Icon name="copy" size={16} /> Copy seed</button>
				<div class="menu-sep"></div>
				<p class="menu-label stats mono">
					first sound {(t.stats.firstAudioMs / 1000).toFixed(2)} s<br />
					<span class:slow={speed < 1}>{fmtSpeed(speed)} real time</span> · {t.steps} steps · {t.format === 'q8' ? 'Fast' : 'Reference'}
				</p>
				<div class="menu-sep"></div>
				<button class="menu-item danger" role="menuitem" onclick={() => (crate.removeTake(t), close())}><Icon name="trash" size={16} /> Remove take</button>
			{/snippet}
		</Menu>
	</div>
</li>

<style>
	.tk {
		display: grid;
		grid-template-columns: auto minmax(0, 1fr) auto;
		align-items: center;
		gap: 10px;
		padding: 8px 6px 8px 8px;
		border-radius: 12px;
	}
	.tk:hover,
	.tk.playing {
		background: var(--surface-2);
	}
	.mid {
		display: grid;
		gap: 4px;
		min-width: 0;
	}
	.line {
		display: flex;
		gap: 8px;
		align-items: baseline;
		min-width: 0;
		font-size: 13px;
	}
	.n {
		font-size: 12px;
		color: var(--primary-text);
		font-weight: 600;
	}
	.d {
		margin-left: auto;
		flex: none;
		font-size: 11.5px;
		color: var(--text-2);
	}
	.q {
		white-space: nowrap;
		overflow: hidden;
		text-overflow: ellipsis;
		color: var(--text);
	}
	.meta {
		display: flex;
		align-items: center;
		flex-wrap: wrap;
		gap: 0 5px;
		font-size: 11.5px;
		color: var(--text-2);
	}
	.female {
		color: var(--she);
	}
	.male {
		color: var(--he);
	}
	.seed {
		display: inline-flex;
		align-items: center;
		gap: 3px;
		padding: 1px 5px;
		margin: 0 -2px;
		border-radius: 6px;
		color: var(--text-2);
	}
	.seed:hover {
		background: var(--surface-3);
		color: var(--text);
	}
	.seed.locked {
		color: var(--primary-text);
	}
	.acts {
		display: flex;
		align-items: center;
	}
	.stats {
		font-size: 12px;
		line-height: 1.6;
		color: var(--text-2);
	}
	.slow {
		color: var(--warning);
	}
</style>
