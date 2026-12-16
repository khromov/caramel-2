/**
 * Caramel Box: constants and pure helpers (no state). Pad colours, glyph names, pause tags,
 * text tokenising for the LCD and paper-roll highlight overlays, and number formatting.
 */
import { TONES, type Tone, type ToneId } from '../../../lib/app/tones';
import { parseScript, type ParsedScript, type Voice } from '../../../lib/app/script';

export type PadId = ToneId | 'custom';

/** Rubber pad colours (brief). Shout is darkened slightly so its light label passes AA. */
export const PAD: Record<PadId, { bg: string; fg: string; short: string; icon: string }> = {
	normal: { bg: '#CFCBC2', fg: '#1A1A1A', short: 'NORMAL', icon: 'tone-normal' },
	thinking: { bg: '#B7AEFF', fg: '#1A1A1A', short: 'THINK', icon: 'tone-thinking' },
	happy: { bg: '#FFD23F', fg: '#1A1A1A', short: 'HAPPY', icon: 'tone-happy' },
	excited: { bg: '#FF8A3D', fg: '#1A1A1A', short: 'EXCITE', icon: 'tone-excited' },
	serious: { bg: '#3C5A99', fg: '#F4F1EA', short: 'SERIOUS', icon: 'tone-serious' },
	shout: { bg: '#D02838', fg: '#F4F1EA', short: 'SHOUT', icon: 'tone-shout' },
	custom: { bg: '#FFFFFF', fg: '#1A1A1A', short: 'CUSTOM', icon: 'tone-custom' }
};

export const padOf = (t: Tone): PadId => t.id;

/** What the LCD prints for a tone: the preset's description, or the custom text. */
export function toneDescription(t: Tone): string {
	if (t.id === 'custom') return t.text;
	const p = TONES.find((x) => x.id === t.id)!;
	return p.prompt || 'plain, neutral read';
}

export const toneName = (t: Tone): string => (t.id === 'custom' ? 'CUSTOM' : PAD[t.id].short);

export const VOICE_NAME: Record<Voice, string> = { female: 'SHE', male: 'HE' };
export const VOICE_COLOR: Record<Voice, string> = { female: '#B8420F', male: '#1F4FB8' };
export const other = (v: Voice): Voice => (v === 'female' ? 'male' : 'female');

export const PAUSES = [
	{ tag: '<p:200>', dots: '·', label: '.2', secs: '0.2 s' },
	{ tag: '<p:500>', dots: '··', label: '.5', secs: '0.5 s' },
	{ tag: '<p:900>', dots: '···', label: '.9', secs: '0.9 s' }
] as const;

const PAUSE_RE = /<p:(\d*)>/g;

export type Tok = { kind: 'text'; s: string } | { kind: 'pause'; s: string; ok: boolean; chip: string };

/** Split text into plain runs and `<p:…>` tags; known tags get their chip text. */
export function tokenize(s: string): Tok[] {
	const out: Tok[] = [];
	let at = 0;
	for (const m of s.matchAll(PAUSE_RE)) {
		if (m.index! > at) out.push({ kind: 'text', s: s.slice(at, m.index) });
		const p = PAUSES.find((x) => x.tag === m[0]);
		out.push({ kind: 'pause', s: m[0], ok: !!p, chip: p ? `${p.dots}${p.label}` : '?' });
		at = m.index! + m[0].length;
	}
	if (at < s.length) out.push({ kind: 'text', s: s.slice(at) });
	return out;
}

export const hasBadPause = (s: string) => [...s.matchAll(PAUSE_RE)].some((m) => !PAUSES.some((p) => p.tag === m[0]));

/** Characters → estimated seconds (chars ÷ 15), pause tags excluded. */
export const estimateSeconds = (s: string) => s.replace(PAUSE_RE, ' ').trim().length / 15;

/* ---------- paper roll: per-row highlighting of a pasted script ---------- */

export interface ScriptRow {
	kind: 'blank' | 'name' | 'cont' | 'orphan';
	raw: string;
	/** For name rows: [start, end) of the "Name (tone):" head, and of the tone inside it. */
	head?: [number, number];
	tone?: [number, number];
	toneKnown?: boolean;
	voice?: Voice;
	speaker?: string;
}

/**
 * Classify each raw line of a script the way `parseScript` will read it (a single-line parse
 * tells us whether it starts a speaker), so the overlay can colour names and mark continuations.
 */
export function scriptRows(text: string, parsed: ParsedScript): ScriptRow[] {
	const voiceOf = new Map(parsed.speakers.map((s) => [s.name.toLowerCase(), s.voice]));
	let last: string | undefined;
	return text.split('\n').map((raw): ScriptRow => {
		if (!raw.trim()) return { kind: 'blank', raw };
		const one = parseScript(raw);
		if (one.speakers.length === 1) {
			const sp = one.speakers[0].name;
			last = sp;
			const colon = raw.indexOf(':', raw.indexOf(sp) + sp.length - 1);
			const start = Math.max(0, raw.indexOf(sp));
			const head: [number, number] = [start, colon + 1];
			let tone: [number, number] | undefined;
			let toneKnown = true;
			const open = raw.slice(start, colon).search(/[([]/);
			if (open >= 0) {
				const o = start + open;
				const close = raw.slice(o, colon).search(/[)\]]/);
				tone = [o, close >= 0 ? o + close + 1 : colon];
				toneKnown = one.lines[0]?.tone.id !== 'custom';
			}
			return { kind: 'name', raw, head, tone, toneKnown, speaker: sp, voice: voiceOf.get(sp.toLowerCase()) };
		}
		return last ? { kind: 'cont', raw, speaker: last, voice: voiceOf.get(last.toLowerCase()) } : { kind: 'orphan', raw };
	});
}

/** Does pasted text look like a two-person script ("Name: …" on two or more lines)? */
export function looksLikeScript(s: string): boolean {
	const p = parseScript(s);
	return p.speakers.length >= 1 && p.speakers.reduce((a, x) => a + x.lines, 0) >= 2;
}

/** Replace `(tone)` / `[tone]` after speaker names with another tone. */
export function replaceTone(text: string, from: string, to: string): string {
	const esc = from.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
	return text.replace(new RegExp(`([([])\\s*${esc}\\s*([)\\]])`, 'gi'), `$1${to}$2`);
}

/* ---------- formatting ---------- */

export const pad2 = (n: number) => String(n).padStart(2, '0');
export const mb = (b: number) => Math.round(b / 1e6);
export const gb = (b: number) => (b / 1e9).toFixed(b >= 1e10 ? 0 : 2);

export function sizeLabel(b: number): string {
	return b >= 1e9 ? `${gb(b)} GB` : `${mb(b)} MB`;
}

/** 63 s → "01:03". */
export function clock(s: number): string {
	if (!isFinite(s) || s < 0) return '--:--';
	const t = Math.round(s);
	return `${pad2(Math.floor(t / 60))}:${pad2(t % 60)}`;
}

/** 1.234 → "0:01.2". */
export function tc(s: number): string {
	const m = Math.floor(s / 60);
	const r = s - m * 60;
	return `${m}:${r.toFixed(1).padStart(4, '0')}`;
}

/** Speed vs real time from engine stats: 160 ms of audio per patch. */
export const speedX = (msPerPatch: number) => (msPerPatch > 0 ? 160 / msPerPatch : 0);

/** Downsample a 0..1 envelope to `n` bars. */
export function bars(peaks: number[], n: number): number[] {
	if (!peaks.length) return new Array(n).fill(0);
	const per = peaks.length / n;
	return Array.from({ length: n }, (_, i) => {
		let m = 0;
		for (let j = Math.floor(i * per); j < Math.min(peaks.length, Math.floor((i + 1) * per)); j++) m = Math.max(m, peaks[j]);
		return m;
	});
}

export const isTextField = (el: Element | null): boolean =>
	!!el && (el instanceof HTMLTextAreaElement || (el instanceof HTMLInputElement && !['radio', 'checkbox', 'button'].includes(el.type)) || (el as HTMLElement).isContentEditable);

/** Category label colours for phrase cartridges (cycled). */
export const CART_COLORS = ['#FFD23F', '#B7AEFF', '#7FA6FF', '#FF8A3D', '#6FD69A', '#FF7A85', '#5ED3C7', '#CFCBC2', '#FF9CCB', '#9DB7E8', '#F2E3B3', '#B9E36B', '#D7A6FF'];

export const EXP_TIP = 'Caramel-2 is trained on English only; other languages may sound wrong.';
