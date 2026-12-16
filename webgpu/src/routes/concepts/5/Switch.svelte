<!--
  Two-position slide switch (a radio group underneath, so arrow keys and screen readers work).
  The lever slides to the chosen side in 100 ms.
-->
<script lang="ts" generics="T extends string | number">
	import Icon from './Icon.svelte';

	let {
		legend,
		options,
		value,
		onchange,
		onhint,
		disabled = false,
		small = false
	}: {
		legend: string;
		options: [{ value: T; label: string; sub?: string; icon?: string; title?: string }, { value: T; label: string; sub?: string; icon?: string; title?: string }];
		value: T;
		onchange: (v: T) => void;
		onhint?: (text: string) => void;
		disabled?: boolean;
		small?: boolean;
	} = $props();

	const id = $props.id();
	const right = $derived(value === options[1].value);
</script>

<fieldset class="sw" class:small {disabled}>
	<legend>{legend}</legend>
	<div class="track" class:right>
		<span class="lever" aria-hidden="true"></span>
		{#each options as o, i (i)}
			<label
				class:on={value === o.value}
				title={o.title}
				onpointerenter={() => o.title && onhint?.(o.title)}
				onpointerleave={() => onhint?.('')}
			>
				<input
					type="radio"
					name={id}
					checked={value === o.value}
					onchange={() => onchange(o.value)}
					onfocus={() => o.title && onhint?.(o.title)}
					onblur={() => onhint?.('')}
				/>
				<span class="lab">
					{o.label}{#if o.icon}<Icon name={o.icon} size={small ? 13 : 15} stroke={2.5} />{/if}
				</span>
				{#if o.sub}<span class="sub">{o.sub}</span>{/if}
			</label>
		{/each}
	</div>
</fieldset>

<style>
	.sw {
		margin: 0;
		padding: 0;
		border: 0;
		min-width: 0;
	}
	legend {
		padding: 0;
		margin-bottom: 6px;
		font: 800 11px/1 var(--ui);
		letter-spacing: 0.08em;
		color: var(--ink);
	}
	.track {
		position: relative;
		display: grid;
		grid-template-columns: 1fr 1fr;
		background: var(--inset);
		border: 2px solid var(--edge);
		border-radius: 10px;
		box-shadow: inset 0 2px 4px rgb(0 0 0 / 0.18);
		padding: 3px;
		min-width: 132px;
	}
	.lever {
		position: absolute;
		top: 3px;
		bottom: 3px;
		left: 3px;
		width: calc(50% - 3px);
		background: var(--key);
		border-radius: 7px;
		box-shadow: 0 3px 0 #000;
		transition: transform 100ms ease-out;
	}
	.right .lever {
		transform: translateX(100%);
	}
	label {
		position: relative;
		z-index: 1;
		display: grid;
		justify-items: center;
		align-content: center;
		gap: 1px;
		min-height: 40px;
		padding: 2px 8px 5px;
		cursor: pointer;
		color: var(--ink-2);
		user-select: none;
	}
	label.on {
		color: var(--key-ink);
	}
	input {
		position: absolute;
		opacity: 0;
		inset: 0;
		margin: 0;
		cursor: pointer;
	}
	.lab {
		display: inline-flex;
		align-items: center;
		gap: 4px;
		font: 800 14px/1 var(--ui);
		letter-spacing: 0.04em;
	}
	.sub {
		font: 700 9px/1 var(--mono);
		letter-spacing: 0.06em;
		opacity: 0.85;
	}
	label:has(input:focus-visible) {
		outline: 2px solid var(--focus);
		outline-offset: 2px;
		border-radius: 7px;
	}
	.sw:disabled label {
		cursor: not-allowed;
		opacity: 0.55;
	}
	.small .track {
		min-width: 108px;
	}
	.small label {
		min-height: 34px;
		padding: 2px 6px 4px;
	}
	.small .lab {
		font-size: 12.5px;
	}
	@media (prefers-reduced-motion: reduce) {
		.lever {
			transition: none;
		}
	}
</style>
