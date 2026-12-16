import type { Helpers } from './helpers';

export const VOICES = ['caramel-2-female', 'caramel-2-male'] as const;
export type Voice = (typeof VOICES)[number];

export const STYLES = {
	normal: '',
	thinking: 'thoughtful and warm, speaking clearly with little pauses',
	happy: 'warm, smiling, cheerful tone',
	excited: 'joyful, warm and animated, speaking clearly at an easy pace',
	serious: 'serious, lower pitched, slow and restrained',
	shout: 'shouting loudly, projecting the voice over a long distance'
} as const;
export type Style = keyof typeof STYLES;

export const BOS_ID = 1;
export const AUDIO_START_ID = 101;
export const PAUSE_TOKENS: Record<string, number> = { '<p:200>': 73442, '<p:500>': 73443, '<p:900>': 73444 };
const PAUSE_RE = /(<p:200>|<p:500>|<p:900>)/;
// Match Python 3's \s / str.strip(): includes \x1c-\x1f and U+0085 (NEL), excludes U+FEFF (BOM).
const PY_WS_CLASS = '[\\x09-\\x0d\\x1c-\\x20\\u0085\\u00a0\\u1680\\u2000-\\u200a\\u2028\\u2029\\u202f\\u205f\\u3000]';
const PY_WS = new RegExp(`${PY_WS_CLASS}+`, 'g');
const PY_TRIM = new RegExp(`^${PY_WS_CLASS}+|${PY_WS_CLASS}+$`, 'g');
const pyStrip = (s: string) => s.replace(PY_TRIM, '');

/** CaramelTokenizer.encode: BOS + BPE ids, with pause tags mapped to their own tokens. */
export function encodeText(helpers: Helpers, text: string): number[] {
	const t = pyStrip(text.replace(PY_WS, ' '));
	if (!t) throw new Error('Input text cannot be empty.');
	const ids = [BOS_ID];
	for (const chunk of t.split(PAUSE_RE)) {
		if (Object.hasOwn(PAUSE_TOKENS, chunk)) ids.push(PAUSE_TOKENS[chunk]);
		else {
			const clean = pyStrip(chunk);
			if (clean) ids.push(...helpers.encodeRaw(clean));
		}
	}
	return ids;
}

/**
 * Token ids for a line, as CaramelEngine._prepare_prefix builds them. A tone is a plain-text
 * description put in parentheses before the line; `toneText` overrides the preset's.
 */
export function promptIds(helpers: Helpers, text: string, style: Style, toneText?: string): number[] {
	const prefix = pyStrip(toneText ?? STYLES[style]);
	const prompt = prefix ? `(${prefix})${text}` : text;
	return [...encodeText(helpers, prompt), AUDIO_START_ID];
}
