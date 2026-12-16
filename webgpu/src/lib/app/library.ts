/**
 * Example phrases and ready-made conversations (written with Claude Sonnet 5.5, following
 * Caramel-2's guidance: spoken-style text, hesitations, pause tags, numbers as words).
 * Caramel-2 is trained on English; other languages are marked experimental.
 */
import phrasesJson from './data/phrases.json';
import conversationsJson from './data/conversations.json';
import type { ToneId } from './tones';
import type { ScriptLine, Voice } from './script';

export interface Phrase {
	id: string;
	lang: string;
	category: string;
	text: string;
	tone: ToneId;
	voice: Voice;
}

export interface LibraryConversation {
	id: string;
	title: string;
	lang: string;
	category: string;
	lines: ScriptLine[];
}

export interface Language {
	code: string;
	name: string;
	native: string;
	/** Not a language Caramel-2 was trained on. */
	experimental: boolean;
}

const LANGS: [string, string, string][] = [
	['en', 'English', 'English'],
	['es', 'Spanish', 'Español'],
	['fr', 'French', 'Français'],
	['de', 'German', 'Deutsch'],
	['it', 'Italian', 'Italiano'],
	['pt', 'Portuguese', 'Português'],
	['nl', 'Dutch', 'Nederlands'],
	['sv', 'Swedish', 'Svenska'],
	['pl', 'Polish', 'Polski'],
	['tr', 'Turkish', 'Türkçe'],
	['el', 'Greek', 'Ελληνικά'],
	['ja', 'Japanese', '日本語'],
	['zh', 'Mandarin Chinese', '中文'],
	['ko', 'Korean', '한국어'],
	['hi', 'Hindi', 'हिन्दी'],
	['ar', 'Arabic', 'العربية']
];

type RawLine = { speaker: Voice; tone: string; text: string };

export const PHRASES = phrasesJson.phrases as Phrase[];
export const CONVERSATIONS: LibraryConversation[] = (
	conversationsJson.conversations as { id: string; title: string; lang: string; category: string; lines: RawLine[] }[]
).map((c) => ({ ...c, lines: c.lines.map((l) => ({ speaker: l.speaker, tone: { id: l.tone as ToneId }, text: l.text })) }));

const used = new Set([...PHRASES.map((p) => p.lang), ...CONVERSATIONS.map((c) => c.lang)]);
/** Languages present in the library, English first. */
export const LANGUAGES: Language[] = LANGS.filter(([code]) => used.has(code)).map(([code, name, native]) => ({
	code,
	name,
	native,
	experimental: code !== 'en'
}));

export const language = (code: string): Language =>
	LANGUAGES.find((l) => l.code === code) ?? { code, name: code, native: code, experimental: code !== 'en' };

/** Phrase categories in library order. */
export const CATEGORIES = [...new Set(PHRASES.map((p) => p.category))];
export const CONVERSATION_CATEGORIES = [...new Set(CONVERSATIONS.map((c) => c.category))];

export function randomPhrase(filter: (p: Phrase) => boolean = (p) => p.lang === 'en'): Phrase {
	const pool = PHRASES.filter(filter);
	return pool[Math.floor(Math.random() * pool.length)];
}
