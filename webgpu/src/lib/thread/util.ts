/** Small presentation helpers for the Thread concept (no state). */
import { TONES, type Tone, type ToneId } from '../app/tones';
import type { ScriptLine, Voice } from '../app/script';
import type { SpeakStats } from '../caramel/engine';

export type ToneKey = ToneId | 'custom';

export const VOICE_LABEL: Record<Voice, string> = { female: 'She', male: 'He' };
export const flip = (v: Voice): Voice => (v === 'female' ? 'male' : 'female');

export const sameTone = (a: Tone, b: Tone) =>
	a.id === b.id && (a.id !== 'custom' || (b.id === 'custom' && a.text === b.text));

export const toneKey = (t: Tone): ToneKey => t.id;
export const toneName = (t: Tone) => (t.id === 'custom' ? t.text : TONES.find((p) => p.id === t.id)!.label);
/** What the model is told for a tone (the preset prompt, or the custom text). */
export function toneDescription(t: Tone | ToneId): string {
	const tone: Tone = typeof t === 'string' ? { id: t } : t;
	if (tone.id === 'custom') return tone.text;
	const p = TONES.find((x) => x.id === tone.id)!;
	return p.prompt || 'plain, neutral read';
}

export const PAUSES = [
	{ tag: '<p:200>', ms: 200, dots: '·', label: '0.2s' },
	{ tag: '<p:500>', ms: 500, dots: '··', label: '0.5s' },
	{ tag: '<p:900>', ms: 900, dots: '···', label: '0.9s' }
] as const;
export const PAUSE_MS = new Set([200, 500, 900]);
export const hasBadPause = (text: string) => [...text.matchAll(/<p:(\d+)>/g)].some((m) => !PAUSE_MS.has(Number(m[1])));

/** Rough spoken length: characters ÷ 15 plus the pauses (shown with "≈"). */
export function estSeconds(text: string): number {
	let pauses = 0;
	const plain = text.replace(/<p:(\d+)>/g, (_, ms) => {
		pauses += Number(ms) / 1000;
		return '';
	});
	return plain.trim().length / 15 + pauses;
}

export function formatBytes(n: number): string {
	if (n >= 1e9) return `${(n / 1e9).toFixed(1)} GB`;
	if (n >= 1e6) return `${Math.round(n / 1e6)} MB`;
	return `${Math.max(0, Math.round(n / 1e3))} KB`;
}

/** 3.14 → "0:03.1" */
export function clock(sec: number): string {
	const s = Math.max(0, sec);
	const m = Math.floor(s / 60);
	return `${m}:${(s - m * 60).toFixed(1).padStart(4, '0')}`;
}

/** 45.2 → "45 s", 95 → "1 min 35 s" */
export function approx(sec: number): string {
	const s = Math.max(1, Math.round(sec));
	return s < 60 ? `${s} s` : `${Math.floor(s / 60)} min ${String(s % 60).padStart(2, '0')} s`;
}

export function eta(sec: number): string {
	if (!isFinite(sec) || sec <= 0) return 'a moment';
	if (sec < 60) return `about ${Math.max(1, Math.round(sec))} s`;
	return `about ${Math.round(sec / 60)} min`;
}

/** Audio seconds per compute second (a 160 ms patch is real time). */
export const speedX = (s: SpeakStats) => 160 / Math.max(1, s.msPerPatch);
export const firstSound = (s: SpeakStats) => `${(s.firstAudioMs / 1000).toFixed(2)} s`;

/** Apply "pick a preset" choices for unknown (custom) tones found in a parsed script. */
export function applyToneFixes(lines: ScriptLine[], fixes: Record<string, ToneKey>): ScriptLine[] {
	return lines.map((l) => {
		if (l.tone.id !== 'custom') return l;
		const fix = fixes[l.tone.text];
		return fix && fix !== 'custom' ? { ...l, tone: { id: fix } } : l;
	});
}

export function summarise(text: string): string {
	const words = text.replace(/<p:\d+>/g, ' ').split(/\s+/).filter(Boolean);
	const head = words.slice(0, 5).join(' ').replace(/[,.;:!?…]+$/, '');
	return words.length > 5 ? `${head}…` : head || 'New chat';
}

export const prefersReducedMotion = () =>
	typeof matchMedia !== 'undefined' && matchMedia('(prefers-reduced-motion: reduce)').matches;

/** Is the event target a text field (single-key shortcuts stay off there)? */
export function inTextField(t: EventTarget | null): boolean {
	const el = t as HTMLElement | null;
	if (!el) return false;
	return el.tagName === 'TEXTAREA' || el.tagName === 'SELECT' || el.isContentEditable || (el.tagName === 'INPUT' && !['checkbox', 'radio', 'button', 'range'].includes((el as HTMLInputElement).type));
}
