<!--
  Seed odometer: one rolling drum per digit with ▲/▼ keys (drums are independent, like a
  combination lock). Click the window to type a number. Six digits by default (seeds go to
  999,999); longer seeds widen the display.
-->
<script lang="ts">
	import Icon from './Icon.svelte';

	let {
		value,
		onset,
		dim = false,
		disabled = false,
		label = 'Seed'
	}: { value: number; onset: (v: number) => void; dim?: boolean; disabled?: boolean; label?: string } = $props();

	const n = $derived(Math.max(6, String(value).length));
	const digits = $derived(String(value).padStart(n, '0').split('').map(Number));
	let typing = $state(false);
	let draft = $state('');
	let input = $state<HTMLInputElement>();

	function bump(i: number, d: 1 | -1) {
		const next = digits.slice();
		next[i] = (next[i] + d + 10) % 10;
		onset(Number(next.join('')));
	}

	function startTyping() {
		if (disabled) return;
		draft = String(value);
		typing = true;
		queueMicrotask(() => {
			input?.focus();
			input?.select();
		});
	}

	function commit() {
		const v = parseInt(draft.replace(/\D/g, ''), 10);
		typing = false;
		if (!Number.isNaN(v) && v !== value) onset(v);
	}
</script>

<div class="odo" class:dim role="group" aria-label="{label}: {value}">
	<div class="keys">
		{#each digits as _, i (i)}
			<button type="button" class="nub" {disabled} aria-label="{label} digit {i + 1} up" onclick={() => bump(i, 1)}><Icon name="up" size={14} stroke={3} /></button>
		{/each}
	</div>
	{#if typing}
		<input
			bind:this={input}
			class="type"
			bind:value={draft}
			inputmode="numeric"
			maxlength="8"
			aria-label="Type a {label.toLowerCase()} number"
			onkeydown={(e) => {
				if (e.key === 'Enter') commit();
				if (e.key === 'Escape') {
					e.stopPropagation();
					typing = false;
				}
			}}
			onblur={commit}
		/>
	{:else}
		<button type="button" class="window" {disabled} title="Click to type a {label.toLowerCase()}" aria-label="{label} {value}. Click to type a number." onclick={startTyping}>
			{#each digits as d, i (i)}
				<span class="drum"><span class="strip" style="transform: translateY({-d * 10}%)">{#each [0, 1, 2, 3, 4, 5, 6, 7, 8, 9] as k (k)}<span>{k}</span>{/each}</span></span>
			{/each}
		</button>
	{/if}
	<div class="keys">
		{#each digits as _, i (i)}
			<button type="button" class="nub" {disabled} aria-label="{label} digit {i + 1} down" onclick={() => bump(i, -1)}><Icon name="down" size={14} stroke={3} /></button>
		{/each}
	</div>
</div>

<style>
	.odo {
		display: inline-grid;
		gap: 3px;
		justify-items: stretch;
		--dw: 23px;
	}
	.keys {
		display: flex;
		gap: 3px;
		padding: 0 6px;
	}
	.nub {
		width: var(--dw);
		height: 16px;
		display: grid;
		place-items: center;
		padding: 0;
		border: 0;
		border-radius: 4px;
		background: transparent;
		color: var(--ink);
		cursor: pointer;
	}
	.nub:hover:not(:disabled) {
		background: var(--inset);
	}
	.nub:active:not(:disabled) {
		transform: translateY(1px);
	}
	.window,
	.type {
		display: flex;
		gap: 3px;
		padding: 5px 6px;
		margin: 0;
		border: 2px solid var(--edge);
		border-radius: 8px;
		background: #121212;
		box-shadow: inset 0 2px 5px rgb(0 0 0 / 0.7);
		cursor: text;
	}
	.drum {
		position: relative;
		width: var(--dw);
		height: 34px;
		overflow: hidden;
		border-radius: 3px;
		background: linear-gradient(#0b0b0b, #3a3a3a 30%, #4a4a4a 50%, #3a3a3a 70%, #0b0b0b);
	}
	.strip {
		position: absolute;
		inset: 0 0 auto;
		display: flex;
		flex-direction: column;
		transition: transform 120ms ease-out;
	}
	.strip span {
		height: 34px;
		display: grid;
		place-items: center;
		font: 700 26px/1 'Space Mono', ui-monospace, monospace;
		color: #f4f1ea;
	}
	.dim .strip span {
		color: #b5b0a5;
	}
	.type {
		width: auto;
		height: 48px;
		box-sizing: border-box;
		font: 700 26px/1 'Space Mono', ui-monospace, monospace;
		color: #f4f1ea;
		letter-spacing: 0.18em;
		outline-offset: 3px;
		max-width: 100%;
	}
	@media (prefers-reduced-motion: reduce) {
		.strip {
			transition: none;
		}
	}
	@media (max-width: 760px) {
		.odo {
			--dw: 19px;
		}
		.keys {
			display: none;
		}
		.drum,
		.strip span {
			height: 30px;
		}
		.strip span {
			font-size: 22px;
		}
		.type {
			height: 44px;
			font-size: 22px;
		}
	}
</style>
