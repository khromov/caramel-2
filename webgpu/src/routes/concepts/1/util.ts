/** Broadsheet helpers: formatting, the pause-chip and script highlighters, small utilities. */
import { TONES, type Tone, type ToneId } from '../../../lib/app/tones';
import type { Voice } from '../../../lib/app/script';
import type { Steps } from '../../../lib/app/studio.svelte';

export const VOICES: Voice[] = ['female', 'male'];
export const VOICE_LABEL: Record<Voice, string> = { female: 'She', male: 'He' };
export const VOICE_LONG: Record<Voice, string> = { female: 'She, the female voice', male: 'He, the male voice' };
/** Default speaker names for lines that have none (library conversations). */
export const DEFAULT_NAMES: Record<Voice, string> = { female: 'She', male: 'He' };
export const STEP_NAME: Record<Steps, string> = { 7: 'Draft', 16: 'Fine' };

export const PAUSES = [
	{ ms: 200, dots: '·', sec: '0.2' },
	{ ms: 500, dots: '··', sec: '0.5' },
	{ ms: 900, dots: '···', sec: '0.9' }
] as const;
export type Pause = (typeof PAUSES)[number];

export const isMac = typeof navigator !== 'undefined' && /Mac|iPhone|iPad|iPod/.test(navigator.platform || navigator.userAgent);
export const MOD = isMac ? '⌘' : 'Ctrl+';
export const ALT = isMac ? '⌥' : 'Alt+';

export function fmtBytes(n: number): string {
	if (n >= 1e9) return `${(n / 1e9).toFixed(1)} GB`;
	if (n >= 1e6) return `${Math.round(n / 1e6)} MB`;
	return `${Math.max(0, Math.round(n / 1e3))} KB`;
}
export const fmtRate = (bps: number) => (bps >= 1e9 ? `${(bps / 1e9).toFixed(1)} GB/s` : `${Math.max(1, Math.round(bps / 1e6))} MB/s`);
export function fmtEta(s: number): string {
	if (s < 1.5) return 'about a second left';
	if (s < 90) return `about ${Math.round(s)} seconds left`;
	return `about ${Math.round(s / 60)} minutes left`;
}
export const fmtSec = (s: number) => `${s.toFixed(1)} s`;
/** Audio seconds per compute second: Caramel-2 makes one 160 ms patch per step loop. */
export const speedOf = (msPerPatch: number) => (msPerPatch > 0 ? 160 / msPerPatch : 0);

export const toneName = (t: Tone) => (t.id === 'custom' ? t.text.trim() || 'in your words' : t.id);
export const toneKey = (t: Tone) => (t.id === 'custom' ? `custom:${t.text.trim()}` : t.id);
export function toneDesc(id: ToneId): string {
	const t = TONES.find((p) => p.id === id)!;
	return t.prompt || 'plain, neutral read';
}

/** Display text: pause tags as the dots the UI uses, and typographic ellipses. */
export const excerpt = (s: string) =>
	s
		.replace(/<p:200>/g, '·')
		.replace(/<p:500>/g, '··')
		.replace(/<p:900>/g, '···')
		.replace(/\.\.\./g, '…')
		.replace(/\s+/g, ' ')
		.trim();

/** Rough spoken length: characters ÷ 15 plus the pauses. */
export function estimate(text: string): number {
	const pauses = [...text.matchAll(/<p:(\d+)>/g)].reduce((a, m) => a + Number(m[1]) / 1000, 0);
	return text.replace(/<p:\d+>/g, '').trim().length / 15 + pauses;
}

export const hasBadPause = (s: string) => /<p:(?!(?:200|500|900)>)\d*>/.test(s);

export function esc(s: string): string {
	return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

/**
 * Text with pause tags as chips, for the mirror behind a textarea. The literal tag stays in the
 * chip (transparent) so every glyph keeps its width and the caret lines up.
 */
export function pausesHtml(s: string): string {
	let out = '';
	let last = 0;
	for (const m of s.matchAll(/<p:(\d*)>/g)) {
		out += esc(s.slice(last, m.index));
		const p = PAUSES.find((x) => String(x.ms) === m[1]);
		out += p
			? `<span class="chip" data-tip="pause ${p.sec} s"><span class="tag">${esc(m[0])}</span><span class="lab"><b>${p.dots}</b>${p.sec}</span></span>`
			: `<span class="bad" data-tip="Pauses are 200, 500 or 900 ms">${esc(m[0])}</span>`;
		last = m.index! + m[0].length;
	}
	return out + esc(s.slice(last));
}

// Mirrors the shape parseScript accepts: Name, optional (tone) or [tone], then a colon.
const HEAD = /^([^:()[\]\n]{1,32}?)(\s*)([([][^)\]\n]{1,80}?[)\]])?(\s*:)/;
export const cleanName = (s: string) =>
	s
		.replace(/^\s*(?:[-*•]|\d+[.)])\s+/, '')
		.replace(/\*\*|__/g, '')
		.trim();

/** A pasted script, one block per row: speaker names in their voice colour, ↳ for continuations. */
export function scriptHtml(s: string, voices: Record<string, Voice>): string {
	let seen = '';
	return s
		.split('\n')
		.map((raw) => {
			if (!raw.trim()) return '<div class="ln blank">\u200b</div>';
			const m = HEAD.exec(raw);
			const name = m ? cleanName(m[1]) : '';
			if (m && name && name.split(/\s+/).length <= 3) {
				seen = name;
				const v = voices[name.toLowerCase()] ?? '';
				return `<div class="ln say"><span class="nm ${v}">${esc(m[1])}</span>${esc(m[2])}${m[3] ? `<span class="tn">${esc(m[3])}</span>` : ''}<span class="co">${esc(m[4])}</span>${pausesHtml(raw.slice(m[0].length))}</div>`;
			}
			return `<div class="ln ${seen ? 'cont' : 'orphan'}" data-of="${esc(seen)}">${pausesHtml(raw)}</div>`;
		})
		.join('');
}

export type Chunk = { dur: number; level: number };

/** A finished take's peak envelope regrouped into 0.32 s chunks, like the live stream. */
export function chunksFromPeaks(peaks: number[], duration: number, chunk = 0.32): Chunk[] {
	if (!peaks.length || duration <= 0) return [];
	const n = Math.max(1, Math.round(duration / chunk));
	const out: Chunk[] = [];
	for (let i = 0; i < n; i++) {
		const a = Math.floor((i * peaks.length) / n);
		const b = Math.max(a + 1, Math.floor(((i + 1) * peaks.length) / n));
		let s = 0;
		for (let j = a; j < b; j++) s += peaks[j] ?? 0;
		out.push({ dur: duration / n, level: s / (b - a) });
	}
	return out;
}

export function isTextField(el: EventTarget | null): boolean {
	if (!(el instanceof HTMLElement)) return false;
	if (el instanceof HTMLTextAreaElement || el.isContentEditable) return true;
	if (el instanceof HTMLInputElement) return !['button', 'checkbox', 'radio', 'range', 'submit', 'reset', 'color', 'file'].includes(el.type);
	return el instanceof HTMLSelectElement;
}

export const reducedMotion = () =>
	typeof matchMedia !== 'undefined' && matchMedia('(prefers-reduced-motion: reduce)').matches;
