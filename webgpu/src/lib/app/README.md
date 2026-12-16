# App core (`src/lib/app`)

Everything a Caramel-2 UI needs, with no UI of its own. Every design concept uses this; only the presentation differs. `src/routes/dev/core/+page.svelte` is a minimal, unstyled example of all of it.

## Studio (`studio.svelte.ts`)

```ts
import { createStudio, FORMATS, STEPS } from '../../../lib/app/studio.svelte';
const studio = createStudio();          // ?mock in the URL → GPU-free mock engine (same API)
onMount(() => studio.init());           // detects WebGPU, reads what is cached
onDestroy(() => studio.destroy());
```

Reactive fields (Svelte 5 runes; read them directly in markup, assign to settings):

| field | meaning |
| --- | --- |
| `hasWebGPU` | false → show the "needs Chrome/Edge desktop" state |
| `status` | `'idle' \| 'loading' \| 'ready' \| 'busy' \| 'error'`; also `ready`, `busy` getters |
| `error` | last error message ('' if none); device loss sets status `'error'` |
| `format`, `loadedFormat` | `'q8'` (Fast, default) or `'bf16'` (Reference); see `FORMATS[f].label/.short/.note` |
| `progress` | `{ phase: 'download' \| 'gpu', loaded, total }` while loading, else null |
| `cached` | bytes cached per format; `downloadBytes(f)` = what is left to download, `totalBytes(f)` |
| `gpuName` | e.g. "apple metal-3" |
| `voice` | `'female' \| 'male'` |
| `tone` | `{ id: 'normal'\|'thinking'\|'happy'\|'excited'\|'serious'\|'shout' }` or `{ id: 'custom', text }` |
| `steps` | `7` (Live, default) or `16` (Best); see `STEPS` |
| `bestOf` | `4` (Best of 4, default — generates 4 parallel takes and picks the cleanest, playing once ready) or `1` (single take, streams live) |
| `seed`, `seedLocked` | every generation draws a new random seed unless `seedLocked`; `seed` shows the last used |
| `playWhileGenerating` | play audio as it is made (default true). Streams live when this GPU keeps up with real time; otherwise holds it and plays each line once finished (`live.playback` says which) |
| `speeds` | measured generation speed by `format:steps` (audio s per s; > 1 is faster than real time) |
| `gapMs` | silence between conversation lines (default 300) |
| `live` | while generating: `{ kind, seconds, level, levels[], firstAudioMs, lineIndex, lineCount, seed, bestOf, finishedTakes?, playback }`; `playback` is `'live' \| 'held' \| 'deciding' \| 'off'` |
| `takes` | newest first: `LineTake \| ConversationTake` (below) |
| `playing` | `{ takeId, lineIndex?, startedAt, duration }` while a finished take plays, including the tail of audio streamed while generating that is still sounding after the take is made |

Methods:

| method | does |
| --- | --- |
| `load(format?)` | download (first time, with progress) and load onto the GPU |
| `cancelLoad()` | cancel a download/load in progress; status goes back to `'idle'` (finished files stay cached) |
| `speak(text, { voice?, tone?, seed?, steps? })` | make one take; returns it (also prepended to `takes`), or null if stopped |
| `retake(take)` | same line and settings, new random seed |
| `renderConversation(lines, { title?, gapMs?, steps?, onLine?, seeds? })` | lines are made one by one (random seed each, or `seed + i` when locked), mastered, and joined; `onLine(line, i)` fires as each finishes; lines finished before an error are kept |
| `regenerateLine(take, i, { seed?, text?, tone?, speaker?, steps? })` | re-make one conversation line; the take is replaced in `takes` and `seed` becomes the new line's |
| `joinLines(renderedLines, { title?, gapMs?, add? })` | make a conversation take from lines you already have (e.g. a take picked per line), no generation |
| `stop()` | stop generating and playback |
| (busy) | calling `speak`/`renderConversation`/`regenerateLine` while busy stops the current job and starts the new one |
| `newSeed()` / `lockSeed(seed?)` | roll a new seed / lock to a seed (e.g. a take's, to recreate it) |
| `play(take, lineIndex?, offset?)`, `stopPlayback()`, `playbackPosition()` | play a finished take or one line; poll position from `requestAnimationFrame` |
| `download(take, 'wav' \| 'mp3', lineIndex?)` | save a file (WAV 24-bit, MP3 128 kbps encoded in the browser) |
| `removeTake(take)`, `clearTakes()`, `forgetDownloads()` | housekeeping (`forgetDownloads` deletes the cached model) |

Takes:

```ts
LineTake         { kind: 'line', id, text, voice, tone, seed, steps, format, audio, peaks, duration, stats, createdAt }
ConversationTake { kind: 'conversation', id, title, lines: RenderedLine[], gapMs, steps, format, audio, peaks, duration, createdAt }
RenderedLine     { line: ScriptLine, seed, audio, peaks, duration, start, stats }
stats            { seconds, firstAudioMs, totalMs, msPerPatch, ... }  // real time = 160 ms per patch
```

`audio` is mastered 48 kHz mono `Float32Array`; `peaks` is a 0..1 envelope (200 points for takes, 100 per line) for drawing waveforms. `studio.player.analyser` (a Web Audio `AnalyserNode`, created on the first sound) and `studio.player.level()` give live output for meters and oscilloscopes.

## Tones (`tones.ts`)

`TONES` is the six presets: `{ id, label, prompt, hint }`, where `prompt` is the exact text the model receives. `CUSTOM_TONE_IDEAS` is a list of example custom descriptions. Custom tones are experimental: the model reads a tone as a text description, so anything can be tried. `toneLabel(tone)` and `parseTone(text)` turn a preset id/label into the preset and anything else into a custom tone.

## Scripts (`script.ts`)

`parseScript(text, mapping?)` turns pasted text into lines:

```
Anna: Wait, hold on... you actually got the apartment?
Ben (happy): I did. <p:500> I, um... I still can't believe it.
```

It returns `{ lines: ScriptLine[], speakers: { name, voice, lines }[], warnings: string[] }`.
- **Voices:** names like female/woman/her/F map to female (and male/man/him/M to male). Otherwise the first speaker gets female and the second male. Pass `mapping` (e.g. `{ Anna: 'male', Ben: 'female' }`) to swap.
- **Tones:** `(tone)` or `[tone]` after the name.
- **Text:** a line without `Name:` continues the previous one. Bullets and `**bold**` names are cleaned up.
- **Warnings:** more than two speakers, custom tones, digits, long lines.

`formatScript(lines)` is the inverse, for a "Script ⇄ Lines" toggle. `ScriptLine` is `{ speaker: Voice, tone: Tone, text, name? }`.

## Library (`library.ts`)

- `PHRASES`: 292 phrases `{ id, lang, category, text, tone, voice }`.
- `CONVERSATIONS`: 32 conversations, each `{ id, title, lang, category, lines: ScriptLine[] }`.
- `LANGUAGES`: `{ code, name, native, experimental }`, English first. Every language except English is **experimental**: Caramel-2 is trained on English only. Always label it as such.
- Also: `CATEGORIES`, `CONVERSATION_CATEGORIES`, `language(code)`, `randomPhrase(filter?)`.

## Writing tips to surface in the UI

These come from the Caramel-2 README:
- Write hesitations the way people say them ("um,", "I... I think so").
- Pauses: `<p:200>`, `<p:500>`, `<p:900>`. They are hints, not timers.
- Laughs and breaths come on their own; there is no tag for them.
- Keep lines to one to three sentences.
- Write numbers out as words.

Required credit: "Caramel-2 by Cloudy (cloudy.so), Apache 2.0".
