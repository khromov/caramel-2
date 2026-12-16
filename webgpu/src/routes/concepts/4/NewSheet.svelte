<!--
  New conversation: Paste a script (default) | Start blank | Copy from library. Pasting shows a
  live tracklist preview next to the text, with the speaker → voice mapping (swap uses parseScript's
  `mapping`), unknown tones and warnings, and "Create conversation (n lines)".
-->
<script lang="ts">
	import { CONVERSATIONS } from '../../../lib/app/library';
	import { parseScript, type Voice } from '../../../lib/app/script';
	import { getCrate, replaceTone, SAMPLE_SCRIPT } from './crate.svelte';
	import { estConversation, estSeconds, otherVoice, TONE_COLORS, toneName, VOICE_LABEL, initial } from './util';
	import Icon from './Icon.svelte';
	import ParseFeedback from './ParseFeedback.svelte';
	import PauseText from './PauseText.svelte';
	import RichText from './RichText.svelte';
	import ToneGlyph from './ToneGlyph.svelte';

	const crate = getCrate();
	let dlg: HTMLDialogElement | undefined = $state();
	let filter = $state('');

	$effect(() => {
		if (!dlg) return;
		if (crate.sheet && !dlg.open) dlg.showModal();
		else if (!crate.sheet && dlg.open) dlg.close();
	});

	const s = $derived(crate.sheet);
	const parsed = $derived(s ? parseScript(s.text, s.mapping) : null);
	const lib = $derived(
		CONVERSATIONS.filter((c) => !filter.trim() || `${c.title} ${c.category}`.toLowerCase().includes(filter.trim().toLowerCase()))
	);

	function swap() {
		if (!s || !parsed) return;
		s.mapping = Object.fromEntries(parsed.speakers.map((sp) => [sp.name, otherVoice(sp.voice)]));
	}
	function setVoice(name: string, v: Voice) {
		if (s) s.mapping = { ...s.mapping, [name]: v };
	}
	function pick(tone: string, preset: string) {
		if (s) s.text = replaceTone(s.text, tone, preset);
	}
</script>

<dialog bind:this={dlg} class="ns" aria-labelledby="ns-title" onclose={() => (crate.sheet = null)}>
	{#if s}
		<div class="in">
			<header class="hd">
				<div>
					<p class="eyebrow">Yours · Convos</p>
					<h2 id="ns-title">New conversation</h2>
				</div>
				<button class="icon-btn" aria-label="Close" onclick={() => dlg?.close()}><Icon name="x" /></button>
			</header>

			<div class="tabs" role="tablist" aria-label="How to start">
				<button role="tab" id="ns-t-paste" aria-controls="ns-p" aria-selected={s.tab === 'paste'} onclick={() => (s.tab = 'paste')}><Icon name="text" size={16} /> Paste a script</button>
				<button role="tab" id="ns-t-blank" aria-controls="ns-p" aria-selected={s.tab === 'blank'} onclick={() => (s.tab = 'blank')}><Icon name="rows" size={16} /> Start blank</button>
				<button role="tab" id="ns-t-library" aria-controls="ns-p" aria-selected={s.tab === 'library'} onclick={() => (s.tab = 'library')}><Icon name="copy" size={16} /> Copy from library</button>
			</div>

			<div class="panel" id="ns-p" role="tabpanel" aria-labelledby="ns-t-{s.tab}">
				{#if s.tab === 'paste' && parsed}
					<div class="paste">
						<div class="left">
							<label class="eyebrow" for="ns-text">Script</label>
							<PauseText
								id="ns-text"
								variant="ui"
								rows={11}
								maxHeight={420}
								bind:value={s.text}
								placeholder={'Anna: Wait, hold on... you actually got the apartment?\nBen (happy): I did. <p:500> I, um... I still can\'t believe it.\nAnna [grumpy]: And the rent?'}
							/>
							<p class="tip">
								<code>Name:</code> starts a line · <code>(tone)</code> or <code>[tone]</code> after the name · a line without a name continues the previous one.
								{#if !s.text.trim()}<button class="link" onclick={() => (s.text = SAMPLE_SCRIPT)}>Try an example</button>{/if}
							</p>
						</div>
						<div class="right">
							<ParseFeedback
								{parsed}
								accepted={s.accepted}
								variant="table"
								onswap={swap}
								onvoice={setVoice}
								onaccept={(t) => crate.acceptCustom(s, t)}
								onpick={pick}
							/>
							<p class="eyebrow pv">Preview</p>
							<ol class="preview scroll">
								{#each parsed.lines as l, i (i)}
									<li class={l.speaker}>
										<span class="n mono">{i + 1}</span>
										<span class="av">{l.name && l.name !== VOICE_LABEL[l.speaker] ? initial(l.name) : VOICE_LABEL[l.speaker]}</span>
										<span class="body">
											<span class="who">{l.name ?? VOICE_LABEL[l.speaker]}
												<span class="tn" style="color:{l.tone.id === 'custom' ? 'var(--primary)' : TONE_COLORS[l.tone.id]}"><ToneGlyph id={l.tone.id} size={12} /> {toneName(l.tone)}</span>
											</span>
											<span class="tx"><RichText text={l.text} /></span>
										</span>
										<span class="d mono">≈ {Math.max(1, Math.round(estSeconds(l.text)))} s</span>
									</li>
								{:else}
									<li class="none">Lines appear here as you paste.</li>
								{/each}
							</ol>
						</div>
					</div>
					<footer class="ft">
						<input class="field title" bind:value={s.title} placeholder="Title (optional)" aria-label="Conversation title" />
						<span class="mono sum">≈ {Math.round(estConversation(parsed.lines, crate.studio.gapMs))} s</span>
						<button class="btn btn-primary" disabled={!parsed.lines.length} onclick={() => crate.createFromSheet()}>
							Create conversation ({parsed.lines.length} {parsed.lines.length === 1 ? 'line' : 'lines'})
						</button>
					</footer>
				{:else if s.tab === 'blank'}
					<div class="blank">
						<div class="bl-art" aria-hidden="true"><span class="av female">She</span><span class="av male">He</span></div>
						<p>Two empty lines, one for each voice. Add as many as you like, then render.</p>
						<button class="btn btn-primary" onclick={() => crate.createBlank()}><Icon name="plus" size={18} /> Start a blank conversation</button>
					</div>
				{:else}
					<div class="libpick">
						<input class="field" type="search" bind:value={filter} placeholder="Filter {CONVERSATIONS.length} conversations" aria-label="Filter conversations" />
						<ul class="liblist scroll">
							{#each lib as c (c.id)}
								<li>
									<button onclick={() => crate.copyLibrary(c)}>
										<span class="lt">{c.title}</span>
										<span class="lm">{c.category}{#if c.lang !== 'en'} · <span class="exp">{c.lang.toUpperCase()} · Exp</span>{/if}</span>
										<span class="mono lm2">{c.lines.length} lines · ≈ {Math.round(estConversation(c.lines))} s</span>
										<Icon name="chevronRight" size={16} />
									</button>
								</li>
							{/each}
						</ul>
					</div>
				{/if}
			</div>
		</div>
	{/if}
</dialog>

<style>
	.ns {
		width: min(1040px, calc(100vw - 32px));
		max-height: calc(100dvh - 32px);
		padding: 0;
		border: 1px solid var(--line);
		border-radius: 22px;
		background: var(--surface);
		color: var(--text);
		box-shadow: var(--shadow);
	}
	.ns::backdrop {
		background: var(--scrim);
		backdrop-filter: blur(1.5px);
	}
	.ns[open] {
		animation: pop 220ms var(--ease);
	}
	@keyframes pop {
		from {
			opacity: 0;
			transform: translateY(10px);
		}
	}
	.in {
		display: grid;
		gap: 16px;
		padding: 22px 24px 20px;
	}
	.hd {
		display: flex;
		justify-content: space-between;
		align-items: flex-start;
	}
	h2 {
		margin-top: 4px;
		font: 700 26px/30px var(--font-display);
		letter-spacing: -0.02em;
	}
	.tabs {
		display: flex;
		gap: 4px;
		border-bottom: 1px solid var(--line);
		overflow-x: auto;
		scrollbar-width: none;
	}
	.tabs button {
		display: inline-flex;
		align-items: center;
		gap: 8px;
		height: 40px;
		padding: 0 14px;
		color: var(--text-2);
		font-weight: 600;
		border-bottom: 2px solid transparent;
		margin-bottom: -1px;
		white-space: nowrap;
	}
	.tabs button[aria-selected='true'] {
		color: var(--text);
		border-bottom-color: var(--primary);
	}
	.paste {
		display: grid;
		grid-template-columns: minmax(0, 1.05fr) minmax(0, 1fr);
		gap: 20px;
	}
	.left,
	.right {
		display: grid;
		gap: 10px;
		align-content: start;
		min-width: 0;
	}
	.tip {
		color: var(--text-2);
		font-size: 12.5px;
		line-height: 1.6;
	}
	.tip code {
		font: 12px var(--font-mono);
		padding: 1px 5px;
		border-radius: 5px;
		background: var(--surface-2);
	}
	.link {
		color: var(--primary-text);
		font-weight: 600;
		text-decoration: underline;
		text-underline-offset: 2px;
		margin-left: 4px;
	}
	.pv {
		margin-top: 4px;
	}
	.preview {
		list-style: none;
		margin: 0;
		padding: 0;
		max-height: 260px;
		overflow-y: auto;
		border-radius: 12px;
		box-shadow: inset 0 0 0 1px var(--line);
	}
	.preview li {
		display: grid;
		grid-template-columns: 22px 28px minmax(0, 1fr) auto;
		gap: 10px;
		align-items: start;
		padding: 9px 12px;
		border-bottom: 1px solid var(--line);
		animation: rowin 180ms var(--ease);
	}
	.preview li:last-child {
		border-bottom: 0;
	}
	@keyframes rowin {
		from {
			opacity: 0;
		}
	}
	.preview .n {
		color: var(--text-3);
		font-size: 12px;
		padding-top: 6px;
	}
	.av {
		display: grid;
		place-items: center;
		width: 28px;
		height: 28px;
		border-radius: 999px;
		font: 700 10.5px/1 var(--font-display);
		color: #121318;
	}
	.female .av,
	.av.female {
		background: #ff8fa3;
	}
	.male .av,
	.av.male {
		background: #7cc4ff;
	}
	.body {
		display: grid;
		gap: 2px;
		min-width: 0;
	}
	.who {
		display: flex;
		align-items: center;
		gap: 8px;
		font-weight: 600;
		font-size: 13px;
	}
	.female .who {
		color: var(--she);
	}
	.male .who {
		color: var(--he);
	}
	.tn {
		display: inline-flex;
		align-items: center;
		gap: 4px;
		font-weight: 500;
		font-size: 12px;
	}
	.tx {
		font-size: 13.5px;
		line-height: 1.45;
	}
	.d {
		font-size: 11.5px;
		color: var(--text-3);
		padding-top: 6px;
	}
	.none {
		display: block !important;
		color: var(--text-3);
		font-size: 13px;
	}
	.ft {
		display: flex;
		align-items: center;
		gap: 12px;
		margin-top: 16px;
		padding-top: 16px;
		border-top: 1px solid var(--line);
	}
	.ft .title {
		flex: 1;
		max-width: 360px;
	}
	.sum {
		margin-left: auto;
		color: var(--text-2);
		font-size: 12.5px;
	}
	.blank {
		display: grid;
		justify-items: start;
		gap: 14px;
		padding: 18px 0 8px;
		color: var(--text-2);
	}
	.bl-art {
		display: flex;
	}
	.bl-art .av {
		width: 48px;
		height: 48px;
		font-size: 13px;
		box-shadow: 0 0 0 3px var(--surface);
	}
	.bl-art .av.male {
		margin-left: -10px;
	}
	.bl-art .av.female {
		position: relative;
		z-index: 1;
	}
	.libpick {
		display: grid;
		gap: 12px;
	}
	.liblist {
		list-style: none;
		margin: 0;
		padding: 0;
		max-height: 420px;
		overflow-y: auto;
	}
	.liblist button {
		display: grid;
		grid-template-columns: minmax(0, 1fr) auto auto auto;
		align-items: center;
		gap: 14px;
		width: 100%;
		padding: 11px 10px;
		border-radius: 10px;
		text-align: left;
	}
	.liblist button:hover {
		background: var(--surface-2);
	}
	.lt {
		font-weight: 600;
	}
	.lm,
	.lm2 {
		color: var(--text-2);
		font-size: 12.5px;
	}
	@media (max-width: 760px) {
		.ns {
			width: 100vw;
			max-width: 100vw;
			height: 100dvh;
			max-height: 100dvh;
			border-radius: 0;
			border: 0;
		}
		.in {
			padding: 14px 16px;
		}
		.paste {
			grid-template-columns: 1fr;
		}
		.ft {
			flex-wrap: wrap;
		}
		.ft .title {
			max-width: none;
			flex-basis: 100%;
		}
		.ft .btn {
			flex: 1;
		}
		.liblist button {
			grid-template-columns: minmax(0, 1fr) auto;
		}
		.lm2 {
			display: none;
		}
	}
</style>
