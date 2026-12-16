/**
 * Screenshot a page of the dev server for visual review (system Chrome, headless).
 *   node scripts/shot.mjs <path, e.g. /concepts/1?mock> <out.png> [width=1280] [--script=steps.mjs]
 * With --script, the module's default export `async (page) => {}` runs before the shot
 * (to click through states). Prints console errors and failed requests.
 */
import { chromium } from '@playwright/test';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const [route, out, widthArg] = process.argv.slice(2).filter((a) => !a.startsWith('--'));
const scriptArg = process.argv.find((a) => a.startsWith('--script='));
const width = Number(widthArg ?? 1280);
const browser = await chromium.launch({ channel: 'chrome', headless: true, args: ['--autoplay-policy=no-user-gesture-required'] });
const page = await browser.newPage({ viewport: { width, height: width < 600 ? 844 : 900 }, deviceScaleFactor: width < 600 ? 2 : 1 });
const problems = [];
page.on('console', (m) => m.type() === 'error' && problems.push(`console: ${m.text()}`));
page.on('pageerror', (e) => problems.push(`pageerror: ${e.message}`));
page.on('response', (r) => r.status() >= 400 && problems.push(`HTTP ${r.status()} ${r.url()}`));
await page.goto(`http://localhost:5173${route}`, { waitUntil: 'networkidle' });
if (scriptArg) {
	const mod = await import(pathToFileURL(path.resolve(scriptArg.slice('--script='.length))).href);
	await mod.default(page);
}
await page.waitForTimeout(300);
await page.screenshot({ path: out, fullPage: true });
console.log(`saved ${out}${problems.length ? `\nproblems:\n${problems.join('\n')}` : ''}`);
await browser.close();
