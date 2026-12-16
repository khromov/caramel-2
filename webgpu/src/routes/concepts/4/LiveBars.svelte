<!-- Twelve live level bars, driven by the real output level (sampled by the page from the analyser). -->
<script lang="ts">
	let {
		values,
		color = 'var(--primary)',
		height = 40,
		gap = 3,
		align = 'center',
		thin = false
	}: { values: number[]; color?: string; height?: number | string; gap?: number; align?: 'center' | 'end'; thin?: boolean } = $props();
</script>

<div class="bars" class:thin style="height:{typeof height === 'number' ? `${height}px` : height}; gap:{gap}px; align-items:{align === 'end' ? 'flex-end' : 'center'}" aria-hidden="true">
	{#each values as v, i (i)}
		<span style="height:{Math.max(align === 'end' ? 4 : 8, Math.min(1, Math.sqrt(Math.max(0, v)) * 1.1) * 100)}%; background:{color}"></span>
	{/each}
</div>

<style>
	.bars {
		display: flex;
		align-items: center;
		width: 100%;
	}
	.thin span {
		flex: 0 0 3px;
	}
	span {
		flex: 1;
		min-width: 2px;
		border-radius: 999px;
		transition: height 90ms linear;
	}
</style>
