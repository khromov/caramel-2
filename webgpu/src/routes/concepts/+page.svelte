<script lang="ts">
	import { resolve } from '$app/paths';
	const concepts = [
		{ n: 1, href: resolve('/concepts/1'), name: 'Broadsheet', idea: 'An editorial page: your line as a pull quote, tones as stage directions, takes as footnotes.' },
		{ n: 2, href: resolve('/concepts/2'), name: 'Booth', idea: 'A voice DAW: two lanes of clips, a transport, an inspector, and comping between takes.' },
		{ n: 3, href: resolve('/concepts/3'), name: 'Thread', idea: 'Dialogue as a chat: every line a voice-note bubble with a pager for its takes.' },
		{ n: 4, href: resolve('/concepts/4'), name: 'Crate', idea: 'Library first: a wall of playable phrases and episodes, remixed in a drawer.' },
		{ n: 5, href: resolve('/concepts/5'), name: 'Caramel Box', idea: 'A tactile instrument: tone pads, a seed odometer, a tape of takes, a duet sequencer.' }
	];
</script>

<svelte:head><title>Caramel-2 · five UI concepts</title></svelte:head>

<main>
	<h1>Caramel-2: five UI concepts</h1>
	<p>Each runs the real model on your GPU. Add <code>?mock</code> to try the interface without downloading it.</p>
	<ol>
		{#each concepts as c (c.n)}
			<li>
				<a href={c.href}><strong>{c.n}. {c.name}</strong></a>
				<span>{c.idea}</span>
				<a class="mock" href="{c.href}?mock">mock</a>
			</li>
		{/each}
	</ol>
	<p class="note">Briefs and research: <code>webgpu/design/concepts.md</code>.</p>
</main>

<style>
	main { max-width: 720px; margin: 48px auto; padding: 0 20px; font: 16px/1.5 system-ui, sans-serif; }
	h1 { font-weight: 600; }
	ol { list-style: none; padding: 0; }
	li { display: grid; grid-template-columns: 180px 1fr auto; gap: 12px; padding: 12px 0; border-bottom: 1px solid #ddd; align-items: baseline; }
	.mock, .note { color: #666; font-size: 0.9em; }
	@media (max-width: 600px) { li { grid-template-columns: 1fr auto; } li span { grid-column: 1 / -1; } }
</style>
