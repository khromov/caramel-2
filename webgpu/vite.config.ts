import { execSync } from 'node:child_process';
import { defineConfig } from 'vitest/config';
import adapter from '@sveltejs/adapter-static';
import { sveltekit } from '@sveltejs/kit/vite';

function gitSha(): string {
	const env = process.env.GITHUB_SHA?.trim();
	if (env) return env;
	try {
		return execSync('git rev-parse HEAD', { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
	} catch {
		return '';
	}
}

const COMMIT_SHA = gitSha();

export default defineConfig({
	define: {
		__COMMIT_SHA__: JSON.stringify(COMMIT_SHA)
	},
	plugins: [
		sveltekit({
			compilerOptions: {
				// Force runes mode for the project, except for libraries. Can be removed in svelte 6.
				runes: ({ filename }) =>
					filename.split(/[/\\]/).includes('node_modules') ? undefined : true
			},

			// Client-only app (everything runs in the browser), so build static files. GitHub Pages
			// serves 404.html for unknown paths, which boots the app as an SPA.
			adapter: adapter({ fallback: '404.html' }),
			// Served from a sub-path on GitHub Pages (e.g. /caramel-2); empty for local dev.
			paths: { base: (process.env.BASE_PATH ?? '') as '' | `/${string}` }
		})
	],
	test: {
		expect: { requireAssertions: true },
		projects: [
			{
				extends: './vite.config.ts',
				test: {
					name: 'server',
					environment: 'node',
					include: ['src/**/*.{test,spec}.{js,ts}'],
					exclude: ['src/**/*.svelte.{test,spec}.{js,ts}']
				}
			}
		]
	}
});
