<script lang="ts">
	let { local = true }: { local?: boolean } = $props();
</script>

<p class="credit">
	Caramel-2 by Cloudy (<a href="https://cloudy.so" target="_blank" rel="noopener">cloudy.so</a>),
	<a href="https://www.apache.org/licenses/LICENSE-2.0" target="_blank" rel="noopener">Apache 2.0</a>{#if local}<span class="sep" aria-hidden="true">·</span><span class="local">nothing leaves your device</span>{/if}
</p>

<style>
	.credit {
		margin: 0;
		font-size: 12px;
		line-height: 1.5;
		color: var(--text-2);
	}
	.sep {
		margin: 0 6px;
	}
	a {
		color: var(--text);
		text-decoration: underline;
		text-decoration-color: var(--text-3);
		text-underline-offset: 2px;
	}
	a:hover {
		text-decoration-color: currentColor;
	}
</style>
