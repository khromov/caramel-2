/**
 * End to end in real Chrome: load Caramel-2 from Hugging Face (cached in a persistent profile
 * after the first run), speak a line, and check the take. Set CARAMEL_PROFILE to choose where
 * the browser profile (and its 2.4 GB model cache) lives.
 */
import { chromium, expect, test, type BrowserContext, type Page } from '@playwright/test';
import os from 'node:os';
import path from 'node:path';

const profile = process.env.CARAMEL_PROFILE ?? path.join(os.tmpdir(), 'caramel-2-e2e-profile');
let ctx: BrowserContext;
let page: Page;
const errors: string[] = [];

test.beforeAll(async () => {
	ctx = await chromium.launchPersistentContext(profile, {
		channel: 'chrome',
		headless: !process.env.HEADED,
		args: ['--enable-unsafe-webgpu', '--autoplay-policy=no-user-gesture-required']
	});
	page = await ctx.newPage();
	page.on('console', (m) => {
		if (m.type() === 'error' || m.type() === 'warning') errors.push(`${m.text()} @ ${m.location().url}`);
	});
	page.on('pageerror', (e) => errors.push(String(e)));
	page.on('response', (r) => {
		if (r.status() >= 400) errors.push(`HTTP ${r.status()} ${r.url()}`);
	});
	await page.goto('http://localhost:4173/');
});
test.afterAll(async () => ctx?.close());

async function loadModel(format: 'bf16' | 'q8') {
	await page.getByLabel('Weights').selectOption(format);
	await page.getByRole('button', { name: /Load|Switch|Download/ }).click();
	await expect(page.getByText(/^Ready:/)).toBeVisible({ timeout: 25 * 60 * 1000 });
}

async function speak(text: string, steps: 7 | 16) {
	const before = await page.locator('.takes li').count();
	await page.locator('textarea').fill(text);
	await page.getByLabel('Steps').selectOption(String(steps));
	await page.getByRole('button', { name: 'Speak' }).click();
	await expect(page.locator('.takes li')).toHaveCount(before + 1, { timeout: 5 * 60 * 1000 });
	const take = page.locator('.takes li').first();
	const meta = await take.locator('.meta').nth(1).innerText();
	// Decode the mastered WAV the page made and check it is real speech-length audio.
	const info = await take.locator('audio').evaluate(async (el: HTMLAudioElement) => {
		const buf = await (await fetch(el.src)).arrayBuffer();
		const audio = await new AudioContext({ sampleRate: 48000 }).decodeAudioData(buf);
		const d = audio.getChannelData(0);
		let peak = 0, sq = 0;
		for (const v of d) { peak = Math.max(peak, Math.abs(v)); sq += v * v; }
		return { seconds: audio.duration, peak, rms: Math.sqrt(sq / d.length) };
	});
	return { meta, ...info };
}

test('loads from Hugging Face and speaks (bf16)', async () => {
	await expect(page.locator('h1')).toHaveText('Caramel-2');
	await loadModel('bf16');
	const r = await speak("Hey, um... I'm Caramel. This is actually my voice.", 16);
	console.log('bf16, 16 steps:', r.meta);
	// caramel.py makes 28 patches (4.48 s) for this line with seed 697.
	expect(r.seconds).toBeCloseTo(4.48, 2);
	expect(r.peak).toBeGreaterThan(0.5);
	expect(r.peak).toBeLessThanOrEqual(0.86); // limiter ceiling -1.35 dBFS
	const fast = await speak("Wait, hold on... <p:500> you actually got the apartment?", 7);
	console.log('bf16, 7 steps:', fast.meta);
	expect(fast.seconds).toBeGreaterThan(1.5);
});

test('switches to int8 weights and speaks', async () => {
	await loadModel('q8');
	const r = await speak("Hey, um... I'm Caramel. This is actually my voice.", 7);
	console.log('q8, 7 steps:', r.meta);
	expect(r.seconds).toBeGreaterThan(2);
	expect(r.rms).toBeGreaterThan(0.02);
	expect(errors.filter((e) => !/favicon/.test(e))).toEqual([]);
});
