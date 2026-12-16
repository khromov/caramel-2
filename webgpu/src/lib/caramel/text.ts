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
// Python's str.strip()/\s also cover the ASCII separators \x1c-\x1f.
const WS = /[\s\x1c-\x1f]+/g;

/** CaramelTokenizer.encode: BOS + BPE ids, with pause tags mapped to their own tokens. */
export function encodeText(helpers: Helpers, text: string): number[] {
	const t = text.replace(WS, ' ').trim();
	if (!t) throw new Error('Input text cannot be empty.');
	const ids = [BOS_ID];
	for (const chunk of t.split(PAUSE_RE)) {
		if (chunk in PAUSE_TOKENS) ids.push(PAUSE_TOKENS[chunk]);
		else if (chunk.trim()) ids.push(...helpers.encodeRaw(chunk.trim()));
	}
	return ids;
}

/** Token ids for a line, as CaramelEngine._prepare_prefix builds them. */
export function promptIds(helpers: Helpers, text: string, style: Style): number[] {
	const prefix = STYLES[style];
	const prompt = prefix ? `(${prefix})${text}` : text;
	return [...encodeText(helpers, prompt), AUDIO_START_ID];
}
