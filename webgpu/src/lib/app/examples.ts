import type { Voice } from './script';
import type { ToneId } from './tones';

export const EXAMPLES = [
	{
		id: 'intro',
		label: "Hey, um… I'm Caramel",
		text: "Hey, um... I'm Caramel. This is actually my voice.",
		voice: 'female' as Voice,
		tone: 'normal' as ToneId,
		file: 'examples/intro.wav'
	},
	{
		id: 'apartment',
		label: 'You got the apartment?',
		text: 'Wait, hold on... <p:500> you actually got the apartment?',
		voice: 'male' as Voice,
		tone: 'happy' as ToneId,
		file: 'examples/apartment.wav'
	},
	{
		id: 'dinner',
		label: 'Dinner tonight?',
		text: 'Hmm, what are we having for dinner tonight? <p:500> I honestly have no idea.',
		voice: 'female' as Voice,
		tone: 'thinking' as ToneId,
		file: 'examples/dinner.wav'
	},
	{
		id: 'letter',
		label: 'Where the letter came from',
		text: 'Nobody knew where the letter had come from. <p:500> But once they read it, nothing was ever the same.',
		voice: 'male' as Voice,
		tone: 'serious' as ToneId,
		file: 'examples/letter.wav'
	}
] as const;

export type ExamplePhrase = (typeof EXAMPLES)[number];
