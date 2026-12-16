<!-- Line text with pause tags drawn as small dot pills; unknown tags get a warning underline. -->
<script lang="ts">
	import { PAUSES } from './util';
	let { text }: { text: string } = $props();

	type Part = { k: 't'; s: string } | { k: 'p'; dots: string; label: string } | { k: 'bad'; s: string };
	const parts = $derived.by(() => {
		const out: Part[] = [];
		let last = 0;
		for (const m of text.matchAll(/<p:(\d+)>/g)) {
			if (m.index! > last) out.push({ k: 't', s: text.slice(last, m.index) });
			const p = PAUSES.find((x) => x.ms === Number(m[1]));
			out.push(p ? { k: 'p', dots: p.dots, label: p.label } : { k: 'bad', s: m[0] });
			last = m.index! + m[0].length;
		}
		if (last < text.length) out.push({ k: 't', s: text.slice(last) });
		return out;
	});
</script>

{#each parts as p, i (i)}{#if p.k === 't'}{p.s}{:else if p.k === 'p'}<span class="pz" title="Pause {p.label}"><span class="dots" aria-hidden="true">{p.dots}</span><span class="sr">pause </span>{p.label}</span>{:else}<span class="bad" title="Pauses are 200, 500 or 900 ms">{p.s}</span>{/if}{/each}

<style>
	.pz {
		display: inline-flex;
		align-items: center;
		gap: 3px;
		height: 18px;
		padding: 0 7px;
		margin: 0 1px;
		border-radius: 999px;
		background: color-mix(in srgb, currentColor 11%, transparent);
		font: 500 11px/1 'DM Mono', ui-monospace, monospace;
		vertical-align: 2px;
		white-space: nowrap;
	}
	.dots {
		letter-spacing: -1px;
		font-weight: 700;
	}
	.bad {
		text-decoration: underline wavy var(--warn);
		text-underline-offset: 3px;
	}
	.sr {
		position: absolute;
		width: 1px;
		height: 1px;
		overflow: hidden;
		clip-path: inset(50%);
	}
</style>
