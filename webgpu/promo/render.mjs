// Render the promo page frame by frame with headless Chromium (Playwright from webgpu/node_modules).
// Usage: node promo/render.mjs <page dir> <out> [--frames t1,t2,...]
//   out: an .mp4 (frames piped to ffmpeg as PNGs), or with --frames a directory of PNG stills.
// Audio for the .mp4 comes from env PROMO_AUDIO, placed at PROMO_AUDIO_AT seconds.
import { createRequire } from 'node:module';
import { spawn } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const require = createRequire(new URL('../package.json', import.meta.url));
const { chromium } = require('@playwright/test');

const [dir, out] = process.argv.slice(2);
const fi = process.argv.indexOf('--frames');
const only = fi > 0 ? process.argv[fi + 1].split(',').map(Number) : null;
const FPS = 30;

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1920, height: 1080 }, deviceScaleFactor: 1 });
page.on('console', (m) => process.stderr.write(`[page] ${m.text()}\n`));
page.on('pageerror', (e) => process.stderr.write(`[page error] ${e.message}\n`));
await page.goto(pathToFileURL(path.join(dir, 'index.html')).href);
const info = await page.evaluate(() => window.ready);
if (!info.fonts) throw new Error('fonts did not load');
const stage = page.locator('#stage');

if (only) {
	mkdirSync(out, { recursive: true });
	for (const t of only) {
		await page.evaluate((t) => window.seek(t), t);
		await stage.screenshot({ path: path.join(out, `t${t.toFixed(2)}.png`) });
	}
} else {
	const n = Math.round(info.total * FPS);
	const audioAt = Number(process.env.PROMO_AUDIO_AT ?? 0);
	const args = ['-y', '-hide_banner', '-loglevel', 'error', '-f', 'image2pipe', '-framerate', String(FPS), '-c:v', 'png', '-i', '-'];
	if (process.env.PROMO_AUDIO) args.push('-i', process.env.PROMO_AUDIO);
	args.push('-map', '0:v');
	if (process.env.PROMO_AUDIO) {
		const ms = Math.round(audioAt * 1000);
		args.push('-map', '1:a', '-af', `adelay=${ms}:all=1,apad,aformat=channel_layouts=stereo`, '-c:a', 'aac', '-b:a', '192k', '-ar', '48000');
	}
	args.push(
		'-c:v', 'libx264', '-preset', 'slow', '-crf', '16', '-tune', 'animation', '-pix_fmt', 'yuv420p',
		'-profile:v', 'high', '-level', '4.1', '-r', String(FPS), '-g', String(FPS * 2), '-t', (n / FPS).toFixed(3),
		'-movflags', '+faststart', out
	);
	const ff = spawn('ffmpeg', args, { stdio: ['pipe', 'inherit', 'inherit'] });
	const t0 = Date.now();
	for (let f = 0; f < n; f++) {
		await page.evaluate((t) => window.seek(t), f / FPS);
		const png = await stage.screenshot({ type: 'png' });
		if (!ff.stdin.write(png)) await new Promise((r) => ff.stdin.once('drain', r));
		if (f % 150 === 0) process.stderr.write(`frame ${f}/${n} (${((Date.now() - t0) / 1000).toFixed(0)} s)\n`);
	}
	ff.stdin.end();
	await new Promise((r, j) => ff.on('close', (c) => (c === 0 ? r() : j(new Error(`ffmpeg exited ${c}`)))));
	process.stderr.write(`wrote ${out}: ${n} frames\n`);
}
await browser.close();
