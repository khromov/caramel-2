import { describe, expect, it } from 'vitest';
import { formatScript, parseScript } from './script';
import { isPreset } from './tones';

describe('parseScript', () => {
	it('parses names, tones, continuations and maps voices', () => {
		const p = parseScript(`Anna: Wait, hold on...
you actually got the apartment?

Ben (happy): I did. <p:500> I, um... I still can't believe it.
**Anna** [whispering, very excited]: No way.
- Ben: Way.`);
		expect(p.lines).toEqual([
			{ speaker: 'female', tone: { id: 'normal' }, text: 'Wait, hold on... you actually got the apartment?', name: 'Anna' },
			{ speaker: 'male', tone: { id: 'happy' }, text: "I did. <p:500> I, um... I still can't believe it.", name: 'Ben' },
			{ speaker: 'female', tone: { id: 'custom', text: 'whispering, very excited' }, text: 'No way.', name: 'Anna' },
			{ speaker: 'male', tone: { id: 'normal' }, text: 'Way.', name: 'Ben' }
		]);
		expect(p.speakers.map((s) => [s.name, s.voice, s.lines])).toEqual([['Anna', 'female', 2], ['Ben', 'male', 2]]);
		expect(p.warnings.join(' ')).toMatch(/Custom tones/);
	});

	it('maps gendered names directly and honours an explicit mapping', () => {
		expect(parseScript('Man: Hi.\nWoman: Hello.').lines.map((l) => l.speaker)).toEqual(['male', 'female']);
		expect(parseScript('Speaker1: Hi.\nSpeaker2: Hey.', { Speaker1: 'male', Speaker2: 'female' }).lines.map((l) => l.speaker)).toEqual(['male', 'female']);
	});

	it('warns about extra speakers and numbers, and round-trips through formatScript', () => {
		const p = parseScript('A: One.\nB (serious): Two 2.\nC: Three.');
		expect(p.warnings.join(' ')).toMatch(/3 speakers/);
		expect(p.warnings.join(' ')).toMatch(/written out as words/);
		expect(parseScript(formatScript(p.lines)).lines).toEqual(p.lines);
	});

	it('keeps sentences that merely contain a colon', () => {
		const p = parseScript('Ann: Here is the thing.\nThe plan is simple: we wait.');
		expect(p.lines).toHaveLength(1);
		expect(p.lines[0].text).toBe('Here is the thing. The plan is simple: we wait.');
	});

	it('does not count pause tags as numbers', () => {
		expect(parseScript('Ann: Well <p:500> okay.').warnings.join(' ')).not.toMatch(/numbers/i);
	});

	it('does not mistake a pause tag on a continuation line for a speaker', () => {
		const p = parseScript('Ann: So I said yes.\nWell <p:500> okay, maybe.\nBob (thinking): <p:200> Right.');
		expect(p.lines.map((l) => [l.name, l.text])).toEqual([
			['Ann', 'So I said yes. Well <p:500> okay, maybe.'],
			['Bob', '<p:200> Right.']
		]);
	});

	it('handles times, mixed gendered pairs, prototype names, empty lines and nested parens', () => {
		const times = parseScript("Anna: Let's meet tomorrow.\n10:30 works for me.\nAt 3:00 we leave.");
		expect(times.lines).toHaveLength(1);
		expect(times.lines[0].text).toBe("Let's meet tomorrow. 10:30 works for me. At 3:00 we leave.");

		const mixed = parseScript('Man: Hey.\nAlex: Hi!');
		expect(mixed.lines.map((l) => l.speaker)).toEqual(['male', 'female']);

		const proto = parseScript('constructor: Hello.\ntoString: World.');
		expect(proto.lines.map((l) => l.speaker)).toEqual(['female', 'male']);
		expect(isPreset('toString')).toBe(false);
		expect(isPreset('happy')).toBe(true);

		const ghost = parseScript('Anna:\nBen: Hi.\nCara: Hey.');
		expect(ghost.speakers.map((s) => s.name)).toEqual(['Ben', 'Cara']);
		expect(ghost.warnings.join(' ')).not.toMatch(/3 speakers/);

		const nested = [{ speaker: 'female' as const, tone: { id: 'custom' as const, text: 'whispering (softly)' }, text: 'Hi', name: 'Anna' }];
		expect(parseScript(formatScript(nested)).lines).toEqual(nested);
	});
});
