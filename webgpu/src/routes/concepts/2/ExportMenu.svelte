<!-- EXPORT ▾: the selected clip or the whole session, as WAV or MP3; also Render all. -->
<script lang="ts">
	import type { Booth } from './booth.svelte';
	import Icon from './Icon.svelte';
	import Menu from './Menu.svelte';
	import { MOD, VOICE_LABEL } from './ui';

	let { booth, label = true }: { booth: Booth; label?: boolean } = $props();
	const session = $derived(booth.current);
	const sel = $derived(session.selected);
</script>

<Menu label="Export" triggerClass="tchip exp" triggerLabel="Export" align="end" width="260px">
	{#snippet trigger()}<Icon name="export" size={14} />{#if label}EXPORT{/if}<Icon name="chevron" size={12} />{/snippet}
	<p class="mh">Selected clip{sel ? ` · line ${session.clips.indexOf(sel) + 1} · ${VOICE_LABEL[sel.speaker]}` : ''}</p>
	<div class="mrow">
		<button type="button" class="mi" role="menuitem" disabled={!sel?.active} onclick={() => sel && booth.exportClip(sel, 'wav')}><Icon name="download" />WAV</button>
		<button type="button" class="mi" role="menuitem" disabled={!sel?.active} onclick={() => sel && booth.exportClip(sel, 'mp3')}><Icon name="download" />MP3</button>
	</div>
	<p class="mh">Whole session · {session.renderedCount}/{session.clips.length} rendered</p>
	<div class="mrow">
		<button type="button" class="mi" role="menuitem" disabled={!session.renderedCount && !booth.canRender} onclick={() => booth.exportSession(session, 'wav')}><Icon name="download" />WAV</button>
		<button type="button" class="mi" role="menuitem" disabled={!session.renderedCount && !booth.canRender} onclick={() => booth.exportSession(session, 'mp3')}><Icon name="download" />MP3</button>
	</div>
	{#if session.pendingClips.length && booth.canRender}<p class="mnote">Pending clips render first.</p>{/if}
	<hr />
	<button type="button" class="mi" role="menuitem" disabled={!booth.canRender || !session.clips.length} onclick={() => booth.renderAll()}><Icon name="take" />Render all<kbd>{MOD}⇧↵</kbd></button>
</Menu>

<style>
	.mh {
		margin: 10px 6px 6px;
		font: 600 10px/1 var(--sans);
		letter-spacing: 0.08em;
		text-transform: uppercase;
		color: var(--text-2);
	}
	.mh:first-child {
		margin-top: 6px;
	}
	.mnote {
		margin: 6px 6px 0;
		font-size: 11.5px;
		color: var(--text-2);
	}
	.mrow {
		display: flex;
		gap: 4px;
	}
	.mrow :global(.mi) {
		flex: 1;
	}
</style>
