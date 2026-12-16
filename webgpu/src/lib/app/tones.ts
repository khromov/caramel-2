import { STYLES, type Style } from '../caramel/text';

export type ToneId = Style;
/** A preset tone, or a free-text description (experimental: the model reads tones as text). */
export type Tone = { id: ToneId } | { id: 'custom'; text: string };

export interface TonePreset {
	id: ToneId;
	label: string;
	/** The exact description caramel.py puts in front of the line ('' for normal). */
	prompt: string;
	/** One short phrase for UI hints. */
	hint: string;
}

export const TONES: TonePreset[] = [
	{ id: 'normal', label: 'Normal', prompt: STYLES.normal, hint: 'Plain, natural delivery' },
	{ id: 'thinking', label: 'Thinking', prompt: STYLES.thinking, hint: 'Thoughtful, warm, little pauses' },
	{ id: 'happy', label: 'Happy', prompt: STYLES.happy, hint: 'Warm and smiling' },
	{ id: 'excited', label: 'Excited', prompt: STYLES.excited, hint: 'Joyful and animated' },
	{ id: 'serious', label: 'Serious', prompt: STYLES.serious, hint: 'Lower, slower, restrained' },
	{ id: 'shout', label: 'Shout', prompt: STYLES.shout, hint: 'Projecting across a distance' }
];

/** Ideas for the custom tone box (descriptions in the style of the presets). */
export const CUSTOM_TONE_IDEAS = [
	'whispering softly, sleepy and slow',
	'nervous and hesitant, speaking quickly',
	'sarcastic and dry, unimpressed',
	'tender and reassuring, very gentle',
	'out of breath, just finished running',
	'dramatic movie trailer narrator, deep and slow'
];

export const isPreset = (id: string): id is ToneId => Object.hasOwn(STYLES, id);
export const toneLabel = (t: Tone) => (t.id === 'custom' ? t.text : TONES.find((p) => p.id === t.id)!.label);

/** Tone from user text: a preset id or label (any case) gives the preset, anything else is custom. */
export function parseTone(s: string): Tone {
	const k = s.trim().toLowerCase();
	const p = TONES.find((t) => t.id === k || t.label.toLowerCase() === k);
	return p ? { id: p.id } : { id: 'custom', text: s.trim() };
}

/** Engine request fields for a tone. */
export function toneRequest(t: Tone): { style: ToneId; toneText?: string } {
	return t.id === 'custom' ? { style: 'normal', toneText: t.text } : { style: t.id };
}
