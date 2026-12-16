/** Crate: small presentation helpers (colours, formatting, pause tags, estimates). */
import { TONES, toneLabel, type Tone, type ToneId } from '../../../lib/app/tones';
import type { Voice } from '../../../lib/app/script';
import type { SpeakStats } from '../../../lib/caramel/engine';

export const VOICE_LABEL: Record<Voice, string> = { female: 'She', male: 'He' };
export const VOICE_LONG: Record<Voice, string> = { female: 'She (female voice)', male: 'He (male voice)' };
export const otherVoice = (v: Voice): Voice => (v === 'female' ? 'male' : 'female');

/** Category colours from the brief; any extra category cycles through the same eleven. */
export const CATEGORY_COLORS: Record<string, string> = {
	Everyday: '#F4B860',
	Storytelling: '#9B8CFF',
	Bedtime: '#5B7CFA',
	Comedy: '#FFD84D',
	'Podcast & Radio': '#FF7A45',
	'Customer Service': '#4FD1C5',
	Announcements: '#F25F5C',
	Motivation: '#7BE495',
	'Games & Characters': '#C77DFF',
	'Excitement & Surprise': '#FF5DA2',
	'Thinking Out Loud': '#8FB8DE'
};
const PALETTE = Object.values(CATEGORY_COLORS);

export function hash(s: string): number {
	let h = 2166136261;
	for (let i = 0; i < s.length; i++) {
		h ^= s.charCodeAt(i);
		h = Math.imul(h, 16777619);
	}
	return h >>> 0;
}

export const categoryColor = (c: string): string => CATEGORY_COLORS[c] ?? PALETTE[hash(c) % PALETTE.length];

export const TONE_COLORS: Record<ToneId, string> = {
	normal: '#B8BCC6',
	thinking: '#9B8CFF',
	happy: '#FFD84D',
	excited: '#FF7A45',
	serious: '#4A6FA5',
	shout: '#F25F5C'
};
/** Tiles whose colour needs light text on top. */
export const DARK_TONES = new Set<string>(['serious']);

export const toneName = (t: Tone): string => (t.id === 'custom' ? t.text || 'custom' : toneLabel(t).toLowerCase());
export function toneDescription(id: ToneId): string {
	const p = TONES.find((t) => t.id === id)!;
	return p.prompt || 'plain, neutral read';
}
export const sameTone = (a: Tone, b: Tone): boolean =>
	a.id === b.id && (a.id !== 'custom' || (b.id === 'custom' && a.text.trim() === b.text.trim()));

/* ---------- pause tags ---------- */

export const PAUSES = [
	{ tag: '<p:200>', ms: 200, dots: '·', label: '0.2s' },
	{ tag: '<p:500>', ms: 500, dots: '··', label: '0.5s' },
	{ tag: '<p:900>', ms: 900, dots: '···', label: '0.9s' }
] as const;
export const PAUSE_HINT = 'Pauses are 200, 500 or 900 ms';

export type Seg =
	| { kind: 'text'; text: string }
	| { kind: 'pause'; text: string; ms: number; dots: string; label: string }
	| { kind: 'bad'; text: string };

/** Split text into plain runs, valid pause tags and unknown `<p:…>` tags. */
export function segments(s: string): Seg[] {
	const out: Seg[] = [];
	const re = /<p:[^<>\s]{0,8}>/g;
	let last = 0;
	for (const m of s.matchAll(re)) {
		const i = m.index ?? 0;
		if (i > last) out.push({ kind: 'text', text: s.slice(last, i) });
		const p = PAUSES.find((x) => x.tag === m[0]);
		out.push(p ? { kind: 'pause', text: m[0], ms: p.ms, dots: p.dots, label: p.label } : { kind: 'bad', text: m[0] });
		last = i + m[0].length;
	}
	if (last < s.length) out.push({ kind: 'text', text: s.slice(last) });
	return out;
}
export const hasBadPause = (s: string): boolean => segments(s).some((x) => x.kind === 'bad');
export const plain = (s: string): string => s.replace(/<p:[^<>\s]{0,8}>/g, ' ').replace(/\s+/g, ' ').trim();

/** ≈ seconds of speech: characters ÷ 15, plus the pauses. */
export function estSeconds(s: string): number {
	const pauses = segments(s).reduce((a, x) => a + (x.kind === 'pause' ? x.ms / 1000 : 0), 0);
	return plain(s).length / 15 + pauses;
}
export function estConversation(lines: { text: string }[], gapMs = 300): number {
	const t = lines.filter((l) => l.text.trim());
	return t.reduce((a, l) => a + estSeconds(l.text), 0) + (Math.max(0, t.length - 1) * gapMs) / 1000;
}

/* ---------- formatting ---------- */

export function fmtBytes(n: number): string {
	if (n >= 1e9) return `${(n / 1e9).toFixed(1)} GB`;
	if (n >= 1e6) return `${Math.round(n / 1e6)} MB`;
	if (n >= 1e3) return `${Math.round(n / 1e3)} KB`;
	return `${n} B`;
}
export function fmtClock(s: number): string {
	const t = Math.max(0, Math.floor(s));
	return `${Math.floor(t / 60)}:${String(t % 60).padStart(2, '0')}`;
}
export const fmtSec = (s: number): string => `${s.toFixed(1)} s`;
export function fmtEta(s: number): string {
	if (!isFinite(s) || s <= 0) return '';
	if (s < 60) return `about ${Math.max(1, Math.round(s))} s left`;
	return `about ${Math.round(s / 60)} min left`;
}

/** Speed vs real time: audio seconds per compute second (a patch is 160 ms of audio). */
export const speedX = (stats: Pick<SpeakStats, 'msPerPatch'>): number => 160 / Math.max(1, stats.msPerPatch);
export const fmtSpeed = (x: number): string => `${x.toFixed(1)}×`;

export const quote = (s: string, n = 40): string => {
	const p = plain(s);
	return p.length > n ? `${p.slice(0, n - 1).trimEnd()}…` : p;
};

export const initial = (name: string): string => (name.trim()[0] ?? '?').toUpperCase();
