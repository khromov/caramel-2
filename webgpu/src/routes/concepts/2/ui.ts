/** Small presentation helpers for Booth (formatting, tone colours, pause-tag tokens). */
import { TONES, type Tone } from '../../../lib/app/tones';
import type { Voice } from '../../../lib/app/script';

export const TONE_COLOR: Record<string, string> = {
	normal: '#9AA1AD',
	thinking: '#A78BFA',
	happy: '#FACC15',
	excited: '#FB923C',
	serious: '#60A5FA',
	shout: '#F87171',
	custom: '#E879F9'
};

export const toneColor = (t: Tone) => TONE_COLOR[t.id] ?? TONE_COLOR.custom;
export const toneKey = (t: Tone) => (t.id === 'custom' ? `custom:${t.text}` : t.id);
/** Short tag text for a tone (custom tones are cut down to a few words). */
export function toneTag(t: Tone): string {
	if (t.id !== 'custom') return t.id;
	const s = t.text.trim() || 'custom';
	return s.length > 18 ? `${s.slice(0, 17)}…` : s;
}
/** The description the model receives (or a plain hint for 'normal'). */
export function toneDescription(id: string): string {
	const p = TONES.find((t) => t.id === id);
	if (!p) return '';
	return p.prompt || 'plain, neutral read';
}

export const VOICE_LABEL: Record<Voice, string> = { female: 'SHE', male: 'HE' };
export const VOICE_NAME: Record<Voice, string> = { female: 'She (female voice)', male: 'He (male voice)' };
export const VOICE_COLOR: Record<Voice, string> = { female: '#FF7A59', male: '#39C5BB' };
export const otherVoice = (v: Voice): Voice => (v === 'female' ? 'male' : 'female');

export const EXPERIMENTAL_TIP = 'Caramel-2 is trained on English only; other languages may sound wrong.';

/** "1.5 GB", "812 MB". */
export function bytes(n: number, digits = 1): string {
	if (n >= 1e9) return `${(n / 1e9).toFixed(digits)} GB`;
	if (n >= 1e6) return `${Math.round(n / 1e6)} MB`;
	if (n >= 1e3) return `${Math.round(n / 1e3)} kB`;
	return `${n} B`;
}

/** 00:03.42 */
export function timecode(s: number): string {
	const v = Math.max(0, s);
	const m = Math.floor(v / 60);
	const sec = v - m * 60;
	return `${String(m).padStart(2, '0')}:${sec.toFixed(2).padStart(5, '0')}`;
}

/** 0:31 */
export function clock(s: number): string {
	const v = Math.max(0, Math.round(s));
	return `${Math.floor(v / 60)}:${String(v % 60).padStart(2, '0')}`;
}

export const secs = (s: number) => `${s.toFixed(1)} s`;

/** Speed vs real time: Caramel-2 makes 160 ms of audio per patch. */
export const speedX = (msPerPatch: number) => (msPerPatch > 0 ? 160 / msPerPatch : 0);

export const PAUSES = [
	{ tag: '<p:200>', ms: 200, dots: '·', label: '0.2 s', key: '1' },
	{ tag: '<p:500>', ms: 500, dots: '··', label: '0.5 s', key: '2' },
	{ tag: '<p:900>', ms: 900, dots: '···', label: '0.9 s', key: '3' }
] as const;

export type Token = { kind: 'text'; text: string } | { kind: 'pause'; text: string; dots: string; label: string } | { kind: 'bad'; text: string };

/** Split text into plain runs, known pause tags (chips) and unknown <p:…> tags (warnings). */
export function tokenize(text: string): Token[] {
	const out: Token[] = [];
	const re = /<p:(\d+)>/g;
	let last = 0;
	for (let m = re.exec(text); m; m = re.exec(text)) {
		if (m.index > last) out.push({ kind: 'text', text: text.slice(last, m.index) });
		const p = PAUSES.find((x) => x.tag === m![0]);
		out.push(p ? { kind: 'pause', text: m[0], dots: p.dots, label: p.label } : { kind: 'bad', text: m[0] });
		last = m.index + m[0].length;
	}
	if (last < text.length) out.push({ kind: 'text', text: text.slice(last) });
	return out;
}

export const hasBadPause = (text: string) => tokenize(text).some((t) => t.kind === 'bad');
export const hasDigits = (text: string) => /\d/.test(text.replace(/<p:\d+>/g, ''));

/** ≈ seconds of speech: characters ÷ 15, plus the pauses. */
export function estimateSeconds(text: string): number {
	const pauses = [...text.matchAll(/<p:(\d+)>/g)].reduce((a, m) => a + Math.min(2000, Number(m[1])) / 1000, 0);
	const chars = text.replace(/<p:\d+>/g, '').trim().length;
	return Math.max(0.8, chars / 15 + pauses);
}

/** Text without pause tags, for clip labels. */
export const plain = (text: string) => text.replace(/<p:\d+>/g, '‖').replace(/\s+/g, ' ').trim();

/** Fractions (0..1) along the text where pause tags sit, for the ‖ markers on clips. */
export function pausePositions(text: string): number[] {
	const len = text.length || 1;
	return [...text.matchAll(/<p:\d+>/g)].map((m) => (m.index! + m[0].length / 2) / len);
}

/** Downsample a 0..1 envelope to n bars (max per bucket). */
export function resample(peaks: number[], n: number): number[] {
	if (n <= 0 || !peaks.length) return [];
	const out = new Array<number>(n).fill(0);
	const per = peaks.length / n;
	for (let i = 0; i < n; i++) {
		let m = 0;
		const end = Math.min(peaks.length, Math.max(Math.floor(i * per) + 1, Math.floor((i + 1) * per)));
		for (let j = Math.floor(i * per); j < end; j++) m = Math.max(m, peaks[j]);
		out[i] = m;
	}
	return out;
}

export const isTextField = (el: EventTarget | null) =>
	el instanceof HTMLElement && (el.tagName === 'TEXTAREA' || el.tagName === 'SELECT' || el.isContentEditable || (el.tagName === 'INPUT' && !['button', 'checkbox', 'radio', 'range'].includes((el as HTMLInputElement).type)));

export const isMac = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);
export const MOD = isMac ? '⌘' : 'Ctrl+';
