/**
 * Two-voice conversation scripts as plain text:
 *
 *   Anna: Wait, hold on... you actually got the apartment?
 *   Ben (happy): I did. <p:500> I, um... I still can't believe it.
 *
 * `Name:` starts a line; an optional tone follows the name in () or [] (a preset like happy,
 * or any description, which becomes a custom tone). A line without `Name:` continues the
 * previous one. Blank lines are ignored. Speakers map to the female and male voices.
 */
import { parseTone, toneLabel, type Tone } from './tones';

export type Voice = 'female' | 'male';

export interface ScriptLine {
	speaker: Voice;
	tone: Tone;
	text: string;
	/** Speaker name as written in a pasted script (kept for round-tripping). */
	name?: string;
}

export interface ParsedSpeaker {
	name: string;
	voice: Voice;
	lines: number;
}

export interface ParsedScript {
	lines: ScriptLine[];
	speakers: ParsedSpeaker[];
	warnings: string[];
}

const FEMALE = /^(female|woman|women|girl|lady|her|she|f|caramel-2-female)$/i;
const MALE = /^(male|man|men|guy|boy|him|he|m|caramel-2-male)$/i;
// Name (≤ 32 chars, no colon, brackets or pause-tag angle brackets), optional (tone) or [tone],
// then a colon followed by whitespace or end-of-line (so times like 10:30 or URLs aren't matched).
const LINE = /^([^:()[\]<>\n]{1,32}?)\s*(?:\(\s*([^:\n]{1,80}?)\s*\)|\[\s*([^:\n]{1,80}?)\s*\])?\s*:(?:\s+(.*)|\s*$)/;
/** Drop list bullets and markdown emphasis that chat apps put around speaker names. */
const clean = (s: string) => s.replace(/^\s*(?:[-*•]|\d+[.)])\s+/, '').replace(/\*\*|__/g, '').trim();

function defaultVoice(name: string, speakers: ParsedSpeaker[]): Voice {
	if (FEMALE.test(name)) return 'female';
	if (MALE.test(name)) return 'male';
	let f = 0;
	let m = 0;
	for (const sp of speakers) {
		if (sp.voice === 'female') f++;
		else m++;
	}
	return f <= m ? 'female' : 'male';
}

/**
 * Parse a pasted script. `mapping` overrides the voice for speaker names (e.g. after the user
 * swaps voices); without it, female/male-ish names map directly and others alternate,
 * starting with female.
 */
export function parseScript(text: string, mapping: Record<string, Voice> = {}): ParsedScript {
	const rawEntries: { line: ScriptLine; speakerKey?: string }[] = [];
	const speakers: ParsedSpeaker[] = [];
	const warnings: string[] = [];
	const byName = new Map<string, ParsedSpeaker>();
	let orphan = 0;

	for (const raw of text.split(/\r?\n/)) {
		const s = clean(raw);
		if (!s) continue;
		const m = LINE.exec(s);
		// A "name" of more than three words is probably a sentence that contains a colon.
		if (m && m[1].trim().split(/\s+/).length <= 3) {
			const name = m[1].trim();
			const key = name.toLowerCase();
			let sp = byName.get(key);
			if (!sp) {
				const mapped = Object.hasOwn(mapping, name)
					? mapping[name]
					: Object.hasOwn(mapping, key)
						? mapping[key]
						: undefined;
				sp = { name, voice: mapped ?? defaultVoice(name, speakers), lines: 0 };
				byName.set(key, sp);
				speakers.push(sp);
			}
			const rawTone = m[2] ?? m[3];
			const tone: Tone = rawTone ? parseTone(rawTone) : { id: 'normal' };
			rawEntries.push({
				line: { speaker: sp.voice, tone, text: (m[4] ?? '').trim(), name: sp.name },
				speakerKey: key
			});
		} else if (rawEntries.length) {
			const last = rawEntries[rawEntries.length - 1].line;
			last.text = last.text ? `${last.text} ${s}` : s;
		} else {
			orphan++;
			rawEntries.push({ line: { speaker: 'female', tone: { id: 'normal' }, text: s } });
		}
	}

	const keptEntries = rawEntries.filter((e) => e.line.text.trim());
	for (const e of keptEntries) {
		if (e.speakerKey) byName.get(e.speakerKey)!.lines++;
	}
	const activeSpeakers = speakers.filter((sp) => sp.lines > 0);
	const kept = keptEntries.map((e) => e.line);
	if (kept.length < rawEntries.length) warnings.push(`${rawEntries.length - kept.length} line(s) had no text and were skipped.`);
	if (orphan) warnings.push('Some text came before any "Name:" and was given to the female voice.');
	if (activeSpeakers.length > 2)
		warnings.push(`${activeSpeakers.length} speakers found but there are only two voices, so they alternate female and male.`);
	const custom = new Set(kept.filter((l) => l.tone.id === 'custom').map((l) => toneLabel(l.tone)));
	if (custom.size) warnings.push(`Custom tones (experimental): ${[...custom].join(', ')}.`);
	if (kept.some((l) => /\d/.test(l.text.replace(/<p:\d+>/g, '')))) warnings.push('Numbers work best written out as words.');
	if (kept.some((l) => l.text.split(/\s+/).length > 45)) warnings.push('Some lines are long; one to three sentences per line works best.');
	return { lines: kept, speakers: activeSpeakers, warnings };
}

/** Lines back to script text (inverse of parseScript for the editor's "edit as text"). */
export function formatScript(lines: ScriptLine[], names: Partial<Record<Voice, string>> = {}): string {
	return lines
		.map((l) => {
			const name = l.name ?? names[l.speaker] ?? (l.speaker === 'female' ? 'Female' : 'Male');
			const tone = l.tone.id === 'normal' ? '' : ` (${l.tone.id === 'custom' ? l.tone.text : l.tone.id})`;
			return `${name}${tone}: ${l.text}`;
		})
		.join('\n');
}
