<!--
  Minimal, unstyled use of the shared Studio core (src/lib/app). Not a design: a reference for
  how a page drives the model, and a smoke test. Add ?mock to run without a GPU.
-->
<script lang="ts">
	import { onDestroy, onMount } from 'svelte';
	import { createStudio, FORMATS } from '../../../lib/app/studio.svelte';
	import { TONES, type Tone } from '../../../lib/app/tones';
	import { parseScript } from '../../../lib/app/script';
	import { CONVERSATIONS, PHRASES, randomPhrase } from '../../../lib/app/library';

	const studio = createStudio();
	let text = $state("Hey, um... I'm Caramel. This is actually my voice.");
	let script = $state(`Anna (excited): Wait, hold on... you actually got the apartment?
Ben (happy): I did. <p:500> I, um... I still can't believe it.`);
	const parsed = $derived(parseScript(script));
	onMount(() => studio.init());
	onDestroy(() => studio.destroy());
	const setTone = (t: Tone) => (studio.tone = t);
</script>

{#if !import.meta.env.DEV}
	<p style="font: 14px system-ui; margin: 24px">This page is only available on the dev server.</p>
{:else}
<main style="max-width: 760px; margin: 24px auto; font: 14px system-ui">
	<h1>Studio core</h1>
	<p data-testid="status">status: {studio.status} {studio.mock ? '(mock)' : ''} · loaded: {studio.loadedFormat ?? '-'} · {studio.gpuName}</p>
	{#if studio.progress}<p>{studio.progress.phase} {Math.round((100 * studio.progress.loaded) / studio.progress.total)}%</p>{/if}
	{#if studio.error}<p style="color: red" data-testid="error">{studio.error}</p>{/if}
	{#each Object.entries(FORMATS) as [f, info] (f)}
		<button onclick={() => studio.load(f as 'bf16' | 'q8')} disabled={studio.status === 'loading' || studio.busy}>
			Load {info.label} ({(studio.downloadBytes(f as 'bf16' | 'q8') / 1e9).toFixed(2)} GB to download)
		</button>
	{/each}

	<h2>Line</h2>
	<textarea bind:value={text} rows="2" style="width: 100%"></textarea>
	<button onclick={() => (text = randomPhrase().text)}>Random phrase ({PHRASES.length})</button>
	<select bind:value={studio.voice}><option>female</option><option>male</option></select>
	{#each TONES as t (t.id)}<button onclick={() => setTone({ id: t.id })} aria-pressed={studio.tone.id === t.id}>{t.label}</button>{/each}
	<button onclick={() => setTone({ id: 'custom', text: 'whispering softly, sleepy and slow' })}>custom</button>
	<label><input type="checkbox" bind:checked={studio.seedLocked} /> lock seed {studio.seed}</label>
	<button onclick={() => studio.newSeed()}>new seed</button>
	<select bind:value={studio.steps}><option value={7}>7</option><option value={16}>16</option></select>
	<button data-testid="speak" onclick={() => studio.speak(text)} disabled={!studio.ready}>Speak</button>
	<button onclick={() => studio.stop()}>Stop</button>
	{#if studio.live}<p data-testid="live">live: line {studio.live.lineIndex + 1}/{studio.live.lineCount}, {studio.live.seconds.toFixed(2)} s, seed {studio.live.seed}</p>{/if}

	<h2>Conversation ({CONVERSATIONS.length} in library)</h2>
	<textarea bind:value={script} rows="4" style="width: 100%"></textarea>
	<p>{parsed.lines.length} lines · {parsed.speakers.map((s) => `${s.name}→${s.voice}`).join(', ')} · {parsed.warnings.join(' ')}</p>
	<button onclick={() => (script = CONVERSATIONS[0].lines.map((l) => `${l.speaker} (${l.tone.id}): ${l.text}`).join('\n'))}>Load library #1</button>
	<button data-testid="render" onclick={() => studio.renderConversation(parsed.lines)} disabled={!studio.ready}>Render</button>

	<h2>Takes</h2>
	<ol data-testid="takes">
		{#each studio.takes as t (t.id)}
			<li>
				{t.kind === 'line' ? t.text : `${t.title} (${t.lines.length} lines)`} · {t.duration.toFixed(2)} s
				· {t.kind === 'line' ? `seed ${t.seed}` : t.lines.map((l) => l.seed).join('/')}
				<button onclick={() => studio.play(t)}>play</button>
				<button onclick={() => studio.download(t, 'wav')}>wav</button>
				<button data-testid="mp3" onclick={() => studio.download(t, 'mp3')}>mp3</button>
				{#if t.kind === 'line'}<button onclick={() => studio.retake(t)}>retake</button>{/if}
				{#if t.kind === 'conversation'}<button onclick={() => studio.regenerateLine(t, 0)}>redo line 1</button>{/if}
			</li>
		{/each}
	</ol>
</main>
{/if}
