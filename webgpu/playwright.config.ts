import { defineConfig } from '@playwright/test';

export default defineConfig({
	webServer: { command: 'npm run build && npm run preview', port: 4173, reuseExistingServer: true },
	testMatch: '**/*.e2e.{ts,js}',
	// The first run downloads 2.4 GB from Hugging Face into the test browser profile.
	timeout: 30 * 60 * 1000,
	reporter: 'list'
});
