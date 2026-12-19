/**
 * CI smoke test of the built app in ?mock mode: the stand-in engine needs no GPU and no download.
 * The page boots and hydrates, "downloads" the voice, speaks a line and shows a playable take,
 * with no page errors. Run alone with `npx playwright test src/routes/mock.e2e.ts`; port 4173 must be
 * free, because Playwright reuses any server already on it (reuseExistingServer in playwright.config.ts).
 */
import { expect, test } from '@playwright/test';

test('boots in mock mode, loads the voice and speaks a line', async ({ page }) => {
	const errors: string[] = [];
	page.on('pageerror', (e) => errors.push(String(e)));
	page.on('console', (m) => {
		if (m.type() === 'error') errors.push(`${m.text()} @ ${m.location().url}`);
	});
	await page.goto('http://localhost:4173/?mock');

	// The mock "download" takes about 6 s.
	await page.getByRole('group', { name: 'Download the voice' }).getByRole('button').first().click();
	const speak = page.getByRole('button', { name: 'Speak (Enter)' });
	await expect(speak).toBeVisible({ timeout: 30_000 });

	await page.getByRole('textbox', { name: 'Line to speak' }).fill('Hey, this is a smoke test.');
	await speak.click();
	const thread = page.getByRole('main', { name: 'Thread' });
	const play = thread.getByRole('button', { name: 'Play line 1, take 1' });
	await expect(play).toBeVisible({ timeout: 30_000 });
	await expect(speak).toBeVisible({ timeout: 30_000 }); // back to Speak once the take is done
	// The take's own play control works: it flips to Stop while playing.
	await play.click();
	await expect(thread.getByRole('button', { name: 'Stop line 1, take 1' })).toBeVisible({ timeout: 10_000 });
	expect(errors).toEqual([]);
});
