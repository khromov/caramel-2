<!-- Display text with pause tags drawn as chips (· 0.2s, ·· 0.5s, ··· 0.9s); unknown tags get a warning underline. -->
<script lang="ts">
	import { PAUSE_HINT, segments } from './util';

	let { text }: { text: string } = $props();
	const segs = $derived(segments(text));
</script>

{#each segs as s, i (i)}{#if s.kind === 'text'}{s.text}{:else if s.kind === 'pause'}<span class="pchip" title="pause {s.ms / 1000} s"
			><span aria-hidden="true">{s.dots}&nbsp;</span>{s.label}<span class="sr-only"> pause</span></span
		>{:else}<span class="bad" title={PAUSE_HINT}>{s.text}</span>{/if}{/each}

<style>
	.bad {
		text-decoration: underline wavy var(--warning);
		text-underline-offset: 3px;
	}
</style>
