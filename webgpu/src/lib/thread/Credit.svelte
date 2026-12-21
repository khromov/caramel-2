<script lang="ts">
	let { local = true }: { local?: boolean } = $props();
	const sha = typeof __COMMIT_SHA__ === 'string' ? __COMMIT_SHA__ : '';
	const shortSha = sha.slice(0, 7);
</script>

<p class="credit">
	Caramel-2 by Cloudy (<a href="https://cloudy.so" target="_blank" rel="noopener">cloudy.so</a>),
	<a href="https://www.apache.org/licenses/LICENSE-2.0" target="_blank" rel="noopener">Apache 2.0</a>{#if local}<span class="sep" aria-hidden="true">·</span><span class="local">everything runs locally on-device</span>{/if}{#if shortSha}<span class="sep" aria-hidden="true">·</span><a class="sha" href="https://github.com/khromov/caramel-2/commit/{sha}" target="_blank" rel="noopener noreferrer" title="Deployed commit {shortSha}">{shortSha}</a>{/if}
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
	.sha {
		font-family: 'DM Mono', ui-monospace, monospace;
		font-size: 11px;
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
