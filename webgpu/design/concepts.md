# Caramel-2 in the browser: five UI concepts

Briefs for five working pages. Every concept implements the same product (part 1 is the shared contract). They differ in layout, primary flow, interaction model and visual language. Part 0 lists the Mobbin research behind them.

Mobbin links point to the canonical screen page (`https://mobbin.com/screens/<id>`, `/flows/<id>`, `/sites/sections/<id>`).

---

## 0. What the research showed (28 Mobbin searches)

**The default TTS layout is a script on the left and settings on the right.** ElevenLabs, Hume, Mistral, OpenAI Platform and PlayAI all use a big text box, a right-hand column of dropdowns, and a player at the bottom. Since everyone uses it, at most one of our concepts should resemble it, and even that one should change it a lot.
[ElevenLabs TTS](https://mobbin.com/screens/bdc2bd46-9875-428a-8e4b-7a407302e03c) · [Hume playground](https://mobbin.com/screens/4bde4c5f-d079-49d3-9019-7138b99be5fe) · [Mistral TTS](https://mobbin.com/screens/e255de52-ebc6-4c85-87fe-358da1e1d844) · [OpenAI Platform audio](https://mobbin.com/screens/d34ff5a8-848a-4f6c-a6a6-e9a613d268ef)

Patterns worth taking:

| # | Pattern | Where | Use for |
|---|---|---|---|
| 1 | **Pause chips inline in the text**: ElevenLabs Studio shows `⏸ 1s` pills inside the paragraph | [ElevenLabs Studio](https://mobbin.com/screens/b668cc10-596a-4bda-8c0f-6f3a6c5fefc0) | Render `<p:500>` as a chip, never as raw markup |
| 2 | **Inline tone tag in the transcript**: Meta AI prints `[cheerful]` in front of a reply | [Meta AI](https://mobbin.com/screens/a13d716b-b9dc-4775-9934-b5c881b221a3) | Tone shown next to the line it affects |
| 3 | **Stats panel**: PlayAI shows "Time to first audio 1911 ms" and "Audio generation time" in mono | [PlayAI playground](https://mobbin.com/screens/6c259d2c-a30b-43d4-b7b2-26d9f72cf817) | First sound and speed vs real time |
| 4 | **Waveform that fills as it plays**: OpenAI's played part turns green | [OpenAI audio playing](https://mobbin.com/screens/9be463dc-c1fa-4053-a046-84830e184d05) | Streaming and playback feedback |
| 5 | **Numbered takes with play/star/download in a popover**; MP3/WAV in a small menu | [ElevenLabs SFX takes](https://mobbin.com/screens/f7c9fe74-6692-46c9-a916-178a56c12dc4) · [ElevenLabs Music history](https://mobbin.com/screens/81aa82cd-2491-42c0-881a-8341c4b98cd1) | Takes history and export |
| 6 | **Raw text and structured view side by side** for multi-speaker scripts | [Google AI Studio "Raw structure / Script builder"](https://mobbin.com/screens/a123560c-d274-4bc1-b1af-6af275ebde6d) · [Magnific speaker chips in script](https://mobbin.com/screens/dd78d18a-d9c1-406a-96a6-5298ce72fe61) | Paste a script next to the line editor |
| 7 | **Map detected columns to fields**, with sample data and a status tick per row | [Pipedrive import](https://mobbin.com/screens/6cd02d1d-995b-438c-82a5-723e8bbb597b) · [Xero import](https://mobbin.com/screens/c10e187f-8f80-4f00-ab76-bac7afc9c8e0) | Mapping speakers to voices, with a swap action |
| 8 | **Transcript above the timeline**, speaker names coloured, clips below | [Descript](https://mobbin.com/screens/c13adb46-5c67-4cae-b45c-559443094fb4) · [Riverside](https://mobbin.com/screens/2abaff3d-a45a-4939-88fc-a0b318faaef8) · [ElevenLabs Dubbing lanes](https://mobbin.com/screens/fcaeb035-69da-48a0-aaaf-759f1ecd45fe) | Studio concept |
| 9 | **Voice-note bubbles** (play, waveform, duration) and a **sheet of effect chips** | [Messenger](https://mobbin.com/screens/4f874d06-55e5-4054-89fa-d46dd7691f6a) · [Instagram voice effects](https://mobbin.com/screens/9ccede9c-db6e-4ea2-a188-23c0c4d60378) · [Telegram web](https://mobbin.com/screens/95f27584-231c-4492-bacc-4a9afd962eaa) | Chat concept |
| 10 | **Emotion pickers as colourful tiles**, not lists; Canva's "Tone of voice" is a 2×3 toggle grid | [Numo](https://mobbin.com/screens/c3274cf6-7896-4f47-9c9c-22c394da7cc2) · [Journal](https://mobbin.com/screens/36f9f1fa-524d-4fe9-8ef8-49f35df82009) · [Canva translate tone](https://mobbin.com/screens/9256f1a2-6cde-43de-b06a-213d19856f35) | Tones that feel better than a dropdown |
| 11 | **Sound libraries**: category art tiles, then rows with play, waveform, tags, download | [ElevenLabs SFX](https://mobbin.com/screens/f7c9fe74-6692-46c9-a916-178a56c12dc4) · [Artlist](https://mobbin.com/screens/b793ba5a-e3dc-43dd-a743-64de06d8fecd) · [PlayAI voice library](https://mobbin.com/screens/21cefd7c-ba42-4003-8fd6-c41d7eef8f9e) · [Epidemic Sound](https://mobbin.com/screens/3db6862a-ed09-4eb0-a803-ab7c6598d02d) | Library concept |
| 12 | **Download choice with sizes** (radio rows with MB on the right) and **transfer status** (remaining, ETA, rate) | [YouTube download quality](https://mobbin.com/screens/517082c8-d4c5-445e-a6b6-f66749318344) · [AWS upload status](https://mobbin.com/screens/d0b2a1fa-99a9-4c29-ba83-f77a3f850d40) | First run: Fast vs Reference |
| 13 | **Recorder screens**: huge timecode, a scrolling waveform past a fixed playhead, a mono dB readout | [Apple Notes recording](https://mobbin.com/screens/8d9a3b97-ce5f-4e8c-a06c-e4c1af9d7e2b) · [untitled recorder "40.3 dB"](https://mobbin.com/screens/bb04ae1a-9ea3-44ea-90cf-d11ef8d06726) | Live level meters |
| 14 | **Hardware-feel controls**: vertical faders, one bright "Hold to loop" key, soundboard tiles | [untitled stems mixer](https://mobbin.com/screens/8e6865d4-b878-4e14-a9b5-5a5f8e3a980d) · [Discord soundboard](https://mobbin.com/screens/feab845c-912e-4d17-871d-3bbab20f9db4) · [Deezer EQ](https://mobbin.com/screens/f0bedc78-d898-46b2-9968-5c71c1fbf75c) | Instrument concept |
| 15 | **Synced lyrics**: the current line is bright, the others dim, auto-scroll | [YouTube Music lyrics](https://mobbin.com/screens/9f870e67-8546-49b6-8786-e479e6b87256) · [Messenger lyrics](https://mobbin.com/screens/5bd11b62-52a7-4ba2-b82f-35055f2b379f) | Conversation playback |
| 16 | **Slash menu** to insert blocks inline | [Notion](https://mobbin.com/screens/8cbe99a8-57a4-40e6-85c8-5f55712b6cf3) · [Superhuman Docs](https://mobbin.com/screens/2dad22de-7e57-46a1-a33f-c264d1f39934) | `/` to insert a pause |
| 17 | **Editorial reading with audio**: a serif article with a pill player; Substack's "Speaking time" readout | [Voicenotes](https://mobbin.com/screens/b51e3768-be67-4799-914f-d8d206f33a7e) · [Substack post info](https://mobbin.com/screens/31cc9868-e256-41f2-af9d-37fd721ea469) | Editorial concept |
| 18 | **Voice list with one-line personalities** next to an orb that moves with the sound | [Grok Voice section](https://mobbin.com/sites/sections/a8d43438-943f-4b9f-9642-18bb0d9b3f9d) · [ElevenLabs voice categories](https://mobbin.com/sites/sections/65a318ca-93ba-47ef-9c48-e9d29af56365) | Showing tone descriptions |
| 19 | **Drag to reorder** with right-hand handles | [YouTube Music queue](https://mobbin.com/screens/21b81dae-d5e4-4c04-9122-309ff06ecbfb) · [N26 reorder](https://mobbin.com/screens/afdae6a3-47b4-440d-ac50-7ce3e408e475) | Conversation line editor |
| 20 | **Fixed seed** as a switch plus a number field under "Advanced" | [Leonardo AI](https://mobbin.com/screens/001752b6-42e1-4aa1-817f-dc39c7adddc7) | Seed lock (we make it far more visible) |

What to avoid: dropdowns for tone (every competitor does it), settings hidden under "Advanced" (seed and steps are part of the fun here), and credit or usage counters (everything is free and local).

---

## 1. Shared contract (all five concepts)

These rules are the same in every concept. The concept sections below only say how each one looks and behaves.

**Model lifecycle** (one state machine; every concept must draw every state):

| State | Trigger | Must show |
|---|---|---|
| `checking` | page load | under 300 ms; no flash of error |
| `unsupported` | `navigator.gpu` missing or no adapter | plain explanation ("Caramel-2 runs on your GPU through WebGPU. This browser doesn't offer it. Try a recent desktop Chrome or Edge."); libraries stay browsable; Speak disabled |
| `first-run` | no cached weights | format choice: **Fast** (int8, 1.5 GB download, about 1.1 GB GPU memory, near-identical, slightly faster; *recommended*) or **Reference** (bf16, 2.4 GB download, about 2.0 GB GPU memory, exact match with the original Python model); say that the download happens once and stays in this browser; say that nothing is uploaded |
| `downloading` | user picked a format | bytes done / total, %, MB/s, time left, Cancel; the page stays usable for writing and browsing |
| `loading` | cache hit or download finished | "Loading from this browser…" (a few seconds), indeterminate |
| `ready` | engine ready | format badge (Fast / Reference), a "Switch format" action (instant if that format is cached, otherwise a download), a "Remove from this browser" storage action with sizes |
| `generating` | Speak | live chunks; Stop available |
| `device-lost` | GPU device lost | "The GPU reset. Your text and takes are safe." + **Reload model** (seconds, from cache). Mark any take that was interrupted |
| `download-error` | network failure | bytes kept so far, **Retry** |

**Inputs and their values**
- Voices: `female`, `male`. Labels may differ by concept ("She / He", "Female / Male") but always say which is which.
- Tones (id, description shown in the UI):
  `normal` (plain, neutral read) · `thinking` ("thoughtful and warm, speaking clearly with little pauses") · `happy` ("warm, smiling, cheerful tone") · `excited` ("joyful, warm and animated, speaking clearly at an easy pace") · `serious` ("serious, lower pitched, slow and restrained") · `shout` ("shouting loudly, projecting the voice over a long distance").
  **Custom tone**: free text sent as the tone description, always labelled **Experimental**. Placeholder: "whispering, sleepy and slow". A custom tone sits beside the presets as a seventh option, not hidden away.
- Pause tags: only `<p:200>`, `<p:500>`, `<p:900>`. They stay as literal text in the value. On screen they render as chips (`· 0.2s`, `·· 0.5s`, `··· 0.9s`) through a **highlight overlay**: a mirror `<div>` behind a transparent `<textarea>`, so typing, undo and paste stay native. Do not use `contenteditable`. Every concept offers three insert buttons and autocompletes after typing `<p`. Unknown tags such as `<p:300>` get a warning underline with the hint "Pauses are 200, 500 or 900 ms".
- Steps: `7` ("Fast · streams live") or `16` ("Best · may be slower than real time on weaker GPUs"). Default 7.
- Seed: integer, shown in mono. Rules: **Lock off** means each Speak uses a fresh random seed. **Lock on** means Speak reuses the locked seed. **New take** always draws a fresh seed and speaks right away; if the lock is on, the lock moves to the new seed. Any take can be **recreated**: this restores its text, voice, tone, steps and seed, and turns the lock on.

**Output**
- Streaming: the first sound arrives about 0.3 s after Speak, then one chunk every 0.32 s of audio. Every concept draws chunks as they arrive (blocks, bars or ticks) and shows a live level.
- Take record: `{id, text, voice, tone (preset id or custom text), steps, seed, format, duration, firstSoundMs, speedX, createdAt, audio}`.
- Stats: **first sound** = Speak to first audible sample (for example "0.31 s"); **speed** = audio seconds ÷ compute seconds (for example "2.4× real time"). When speed is below 1.0×, show it in the warning colour with the hint "Slower than real time on this GPU. 7 steps plays live." Stats stay small and secondary.
- Export: every take and every conversation downloads as **WAV** or **MP3**. Filenames: `caramel2_<voice>_<tone>_<seed>.wav` and `caramel2_<conversation-slug>.mp3`.

**Libraries**
- Phrase library: about 292 phrases in categories (Everyday, Storytelling, Bedtime, Comedy, Podcast & Radio, Customer Service, Announcements, Motivation, Games & Characters, Excitement & Surprise, Thinking Out Loud, …). Each has a suggested tone and voice. There is a language filter (English plus about 15 others). Every non-English item carries an **Experimental** badge with the tooltip "Caramel-2 is trained on English only; other languages may sound wrong." Picking a phrase fills the text, tone and voice; it never speaks without the user's action, except where a concept defines a ▶ preview.
- Conversation library: about 32 ready-made two-person dialogues. Opening one loads it into the editor (as a copy; the library item stays unchanged).

**Conversations: line editor and pasted scripts (same data)**
- A line has a speaker, a tone, 1–3 sentences of text, and optionally takes and a seed.
- The editor can add, delete and reorder lines (drag, plus ↑/↓ buttons for keyboard users), switch a line's speaker, set its tone (preset or custom), and regenerate a single line as a new take.
- **Paste a script** (parsing is done by shared code; the UI only displays it). Example input: `Anna: Wait, hold on...` / `Ben (happy): I did. <p:500> I, um...`. The rules: `Name:` starts a line; an optional `(tone)` or `[tone]` follows the name; a line without `Name:` continues the previous speaker's line; blank lines are ignored. Names such as female/male/woman/man/her/him/F/M map directly to a voice; otherwise the first speaker gets the female voice and the second the male voice. Extra speakers cycle through the two voices.
- **Parse feedback must show**: the detected speakers, each with its mapped voice and a **Swap voices** action (or a per-speaker voice picker); the line count; the estimated duration (chars ÷ 15 ≈ seconds, labelled "≈"); **unknown tones** (any `(…)` that isn't a preset), each with the actions "Use as custom tone (experimental)" and "Pick a preset"; and a **warning for more than two speakers** ("3 speakers: Carl will use the female voice"). Continuation lines can be marked subtly ("↳ continues Ben").
- **Text and lines are two views of one model.** Switching views never loses data. The text view is regenerated from the lines. Parse errors never block switching: unparsable text becomes a line spoken by the previous speaker, or by the female voice if there is none.
- Render: lines render one at a time in order and are joined with short gaps (gap length set by the shared code). Show per-line state (queued, rendering, done with duration, failed) and overall progress. Play all, Stop, and per-line play are available. Export as WAV or MP3.

**Always**
- Credit line, visible without opening anything: "Caramel-2 by Cloudy (cloudy.so), Apache 2.0", with cloudy.so as a link.
- Keyboard: `⌘/Ctrl+Enter` Speak · `Esc` Stop · `Alt+Enter` New take · `⌘/Ctrl+L` lock or unlock the seed (while focus is not in a text field, plain `L` works too).
- Accessibility: every icon button has an `aria-label`; status changes (download %, ready, rendering line 3 of 8, errors) go to an `aria-live="polite"` region; focus rings are visible (2 px, concept accent); all motion respects `prefers-reduced-motion`.
- Icons: inline SVG only. Symbols in the wireframes (▶ ⟳ ⚿ ⚄ ⤓ ⋮ ⠿ ◯ ◔ ◡ ✶ ▬ ⌃ …) are placeholders for inline SVG icons, not text glyphs or emoji. Fonts: system fonts or Google Fonts only.
- Single-key shortcuts (Space, digits, `V`, `L`, `,` `.`) only fire when focus is not in a text field.

---

## Concept 1: **Broadsheet** (an editorial page)

**Idea:** Caramel-2 as a typeset page you read and write on. The line you type is set as a large pull quote. Tones are stage directions in the margin, takes are numbered footnotes, conversations are printed as a play script, and the phrase library is the index at the back.

**Primary flow:** single line first, as one long scrolling document. Section I *The Line* → II *The Scene* (conversations) → III *The Index* (phrases) → Colophon. A sticky masthead jumps between sections.

### Desktop (1280)

```
┌────────────────────────────────────────────────────────────────────────────────────────┐
│ Caramel‑2      I The Line · II The Scene · III The Index         ● Ready — Fast  ☾     │ masthead 64, sticky, hairline below
├────────────────────────────────────────────────────────────────────────────────────────┤
│ I. THE LINE                                                    │ DIRECTIONS            │ 8 cols │ 4 cols (margin)
│ “Wait, hold on… you actually got the                           │ Read by  SHE · he     │
│  apartment? ·· I, um… I can’t believe it.”                     │                       │
│                                    (Fraunces 48/56, textarea)  │ Tone                  │
│ ──┬────┬────┬────┬────┬──────────────────────── ink rule       │   normal              │
│ [ Speak  ⌘↵ ]   New take ⟳   No. 48213 ⚿ locked   Draft 7 | Fine 16 │ › thinking       │
│ Pause  · 0.2   ·· 0.5   ··· 0.9            first sound 0.31 s · 2.4× │  thoughtful and  │
│                                                                │  warm, little pauses  │
│ FOOTNOTES                                                      │   happy               │
│ ³ thinking · she · No. 48213 · fine · 3.4 s   ▶  WAV  MP3  Recreate │   excited          │
│ ² happy · she · No. 90112 · draft · 2.9 s     ▶  WAV  MP3  Recreate │   serious          │
│ ¹ normal · he · No. 7731 · draft · 3.0 s      ▶  WAV  MP3  Recreate │   shout            │
│                                                                │   or, in your words:  │
│                                                                │   ( whispering, sleepy│
│                                                                │     and slow )  Exp.  │
├────────────────────────────────────────────────────────────────────────────────────────┤
│ II. THE SCENE         From the repertoire ▾      Perform ▶    Stop ■    Export WAV · MP3 │
│ ┌ MANUSCRIPT ─────────────────────────┐  ┌ PROOF ────────────────────────────────────┐ │ 5 cols │ 7 cols
│ │ Anna: Wait, hold on... you actually │  │ EDITOR’S NOTE  2 voices: ANNA → She,      │ │
│ │ got the apartment?                  │  │ BEN → He  [swap] · 6 lines · ≈ 38 s       │ │
│ │ Ben (happy): I did. <p:500> I, um...│  │ ⚠ “grumpy” is not a tone  [use as custom] │ │
│ │ Anna [grumpy]: And the rent?        │  │                 ANNA                ● 3.1 s│ │
│ │ (IBM Plex Mono 15/24)               │  │   Wait, hold on… you actually got…  ▶ ⟳ ⋮ │ │
│ │                                     │  │                 BEN  (happy)        ◐      │ │
│ │                                     │  │   I did. ·· I, um… I still can’t…   ▶ ⟳ ⋮ │ │
│ └─────────────────────────────────────┘  └────────────────────────────────────────────┘ │
├────────────────────────────────────────────────────────────────────────────────────────┤
│ III. THE INDEX   English · Español† · Français† · Deutsch† · 日本語† · 中文† · …   ⌕     │
│  BEDTIME ........ 24    COMEDY ......... 22    CUSTOMER SERVICE ... 18                   │ 3 columns
│  ▶ Close your eyes, little one…  ↑    ▶ So a penguin walks into…  ↑                     │
│  † Experimental: Caramel‑2 is trained on English only.                                  │
├────────────────────────────────────────────────────────────────────────────────────────┤
│ COLOPHON  Caramel‑2 by Cloudy (cloudy.so), Apache 2.0 · Runs on your GPU · Fast int8,   │
│ 1.5 GB cached in this browser [Remove] [Switch to Reference]                            │
└────────────────────────────────────────────────────────────────────────────────────────┘
```

### Mobile (390)

```
┌──────────────────────────────────┐
│ Caramel‑2          ● Ready   ☰   │ 52, sticky; ☰ = section jump + theme
├──────────────────────────────────┤
│ I. THE LINE                      │
│ “Wait, hold on… you actually     │ Fraunces 30/38
│  got the apartment?”             │
│ ──┬───┬───┬───────────────────── │ ink rule
│ Read by   SHE · he               │
│ ‹ normal  › thinking  happy  … › │ horizontal scroll; selected one shows its description below
│ thoughtful and warm, little pauses│
│ · 0.2  ·· 0.5  ··· 0.9   Fine 16 │
│ FOOTNOTES ³ ² ¹ (stacked rows)   │
│ II. THE SCENE [Manuscript|Proof] │ segmented toggle replaces the two columns
│ III. THE INDEX (accordion)       │
├──────────────────────────────────┤
│ [ Speak ]   ⟳   No. 48213 ⚿      │ sticky action bar 64, safe‑area padding
└──────────────────────────────────┘
```

### Visual language
- **Type:** Fraunces (display: the pull quote, section numerals, italic tones; `opsz` 72–144 at large sizes), Newsreader (body, 17/28), IBM Plex Mono (seed numbers, stats, manuscript; 13–15). Small caps (`font-variant-caps: all-small-caps`, letter-spacing 0.06em) for labels: READ BY, FOOTNOTES, speaker names in the Proof.
- **Palette, Day edition:** paper `#F6F1E7`, ink `#1B1A17`, ink-2 `#5E584D`, hairline `#D9D0BF`, accent vermilion `#C8371D`, accent tint `#F3D9CF`, She `#C8371D`, He `#1F4E79`, ok `#2F6B3A`, warning `#A8660B`, error `#B42318`.
- **Palette, Night edition:** paper `#14130F`, ink `#EDE6D6`, ink-2 `#A39C8C`, hairline `#34302A`, accent `#FF6A4D`, tint `#3A1E16`, She `#FF6A4D`, He `#7FB2E5`, ok `#7CC08A`, warning `#E0A040`, error `#FF6B5E`. The ☾ toggle in the masthead switches; default follows `prefers-color-scheme`.
- **Radius:** 0 everywhere. The only exceptions are the Speak pill (999 px) and the experimental badge (2 px).
- **Spacing:** 8 px baseline: 4, 8, 12, 16, 24, 32, 48, 72, 112. Sections are separated by 112 px and a 1 px hairline. 12-column grid, 1120 max width, 32 px gutters.
- **Icons:** almost none; words do the work. The few icons (▶, ⟳, ⚿ lock, ⋮) are 16 px inline SVG with 1.25 px strokes in ink colour.
- **Motion:** quiet. The ink rule grows linearly. A new footnote slides down 8 px with a fade (160 ms ease-out). Theme change cross-fades over 200 ms. No bounces.

### Every feature
- **First run:** Section I is replaced by a "cover". Headline (Fraunces 64): "A voice that hesitates, laughs and breathes, running on your own GPU." Below it, two "editions" side by side, like subscription cards with a 1 px ink border and square corners. **Fast edition**: int8 · 1.5 GB once · about 1.1 GB GPU memory · near-identical · *Recommended*. **Reference edition**: bf16 · 2.4 GB once · about 2.0 GB GPU memory · identical to the Python original. Button: "Download the Fast edition (1.5 GB)". Line underneath: "Stored in this browser. Nothing you type leaves this page."
- **Download:** the cover's rule fills left to right (4 px vermilion on the hairline). A serif sentence beneath updates live: "612 MB of 1.5 GB · 18 MB/s · about 45 seconds left", plus Cancel. Sections II and III stay usable; the Speak pill reads "Speak (after download)" and is disabled. **Loading** from cache: the masthead dot pulses, with the text "Loading from this browser…".
- **Ready:** the masthead shows "● Ready — Fast"; a footnote-style note reads "Loaded from this browser in 2.1 s" and fades after 4 s. The cover collapses into the Line section with a 240 ms height animation.
- **Text and pause help:** the textarea *is* the pull quote, set in typographer's quotes (the quotes are decorative pseudo-elements, not part of the value). Pause chips appear as small raised dots (· ·· ···) in the accent colour, through the overlay. The "Pause" row under the rule inserts tags at the caret. Typing `<p` opens a three-item menu. Hovering a chip shows "pause 0.5 s".
- **Voice:** "Read by SHE · he" in small caps. The selected word is ink with a 2 px underline in the voice colour; the other is ink-2. Clicking a word or pressing `←/→` switches.
- **Tones:** the margin column lists six italic words, 20 px. The selected one gets a "›" and its description expands below it in 15 px Newsreader. Hovering any word previews its description. Custom tone: "or, in your words:" followed by an inline input shown inside parentheses like a stage direction, with an "Exp." badge (vermilion outline). Typing in it selects it.
- **Seed:** "No. 48213" in mono. Clicking the ⚿ toggles "locked / unlocked" (the word is printed after the icon). Clicking the number edits it. "New take ⟳" sits beside it.
- **Steps:** "Draft 7 | Fine 16", a typographic toggle: the selected word is in ink with an underline, the other in ink-2. Tooltip: "Fine may be slower than real time on weaker GPUs."
- **Speak / Stop:** a black pill (`#1B1A17` on Day, `#EDE6D6` on Night), 48 px tall, label "Speak ⌘↵". During generation it becomes "Stop ■" with an outlined style.
- **Streaming feedback:** the **ink rule** under the quote. Each arriving 0.32 s chunk adds a tick plus a segment whose thickness follows that chunk's RMS level (1–6 px). The played part is solid ink, the received but unplayed part is ink-2. The tick count is the duration so far.
- **Takes:** footnotes, newest on top, numbered with superscripts. Each reads "³ thinking · she · No. 48213 · fine · 3.4 s", then ▶, WAV, MP3 and Recreate as text links. Clicking ▶ re-runs the ink rule for that take. Footnotes past ten collapse behind "Earlier footnotes (n)".
- **Phrase library = The Index:** category headings in small caps with dotted leaders and counts, in three columns (one on mobile, as an accordion). Each entry: ▶ previews it (speaks with its suggested tone and voice; disabled before the model is ready), and "↑" sends it to The Line, filling text, tone and voice, then scrolling up. Language filter: a typographic row "English · Español† · Français† · …". The dagger marks experimental languages, and the footnote below the index explains it. Search: ⌕ opens an inline field.
- **Conversations = The Scene:** **Manuscript** (left) is the paste-a-script textarea in Plex Mono. **Proof** (right) is the line editor, typeset as a play: speaker names in centred small caps, the tone in italic parentheses, the text indented. Both views are live (300 ms debounce). Editing a Proof line rewrites the Manuscript. The **Editor's note** box above the Proof shows the parse feedback: voices with "[swap]", line count, ≈ duration, unknown tones (each with "[use as custom] [pick tone ▾]"), and the >2-speaker warning. Continuation lines show "↳" in the gutter. **Repertoire** (▾) is a table of contents for the 32 conversations with dotted leaders ("The apartment ....... 6 lines · ≈ 40 s"); picking one fills both views. Proof line controls appear on hover (always visible on mobile): ▶ play line, ⟳ new take, ⋮ menu (Switch speaker, Tone, Move up/down, Lock seed, Download WAV/MP3, Delete). A drag handle "⠿" sits in the left margin. "+ Add a line" appears after the last line. **Perform** renders all lines: the right margin of each line shows ○ queued, ◐ rendering, ● done with duration, ✕ failed (with retry). During playback the current line is ink and the others drop to 40 % opacity, like synced lyrics, with auto-scroll. Export: "WAV · MP3" text links.
- **Stats:** one Plex Mono line after the controls: "first sound 0.31 s · 2.4× real time"; the speed turns warning colour below 1×. Each footnote also stores its own stats, shown on hover.
- **Credit:** the Colophon at the foot: "Caramel‑2 by Cloudy (cloudy.so), Apache 2.0", plus the storage controls.
- **Errors:** an "Erratum" box, 1 px error-coloured border with "ERRATUM" in small caps. **No WebGPU:** it replaces the cover: "This browser can't reach your GPU…". The Index and Manuscript still work. **Device lost:** the erratum appears directly under the masthead: "The GPU was reset. Your text and footnotes are safe. [Reload model]". The interrupted footnote is struck through and marked "interrupted".

### Mobbin references
[Voicenotes article player](https://mobbin.com/screens/b51e3768-be67-4799-914f-d8d206f33a7e) · [Substack editor with speaking time](https://mobbin.com/screens/31cc9868-e256-41f2-af9d-37fd721ea469) · [Google AI Studio raw/structured script](https://mobbin.com/screens/a123560c-d274-4bc1-b1af-6af275ebde6d) · [YouTube Music synced lyrics](https://mobbin.com/screens/9f870e67-8546-49b6-8786-e479e6b87256)

### What makes it distinct
It is the only document-like concept. Words replace widgets (tones are stage directions, takes are footnotes, the library is an index), it has no panels or cards, square corners, and serif type. Its paste mode and line editor are side-by-side manuscript and proof.

---

## Concept 2: **Booth** (a voice DAW)

**Idea:** a compact studio where every utterance is a clip on one of two lanes (She, He). One line is a one-clip session and a conversation is many clips. You audition and swap takes per clip, the way vocal comping works in music.

**Primary flow:** a session or project workspace. A conversation is the natural unit; a single line is just a session with one clip. Several sessions are open as tabs.

### Desktop (1280)

```
┌────────────────────────────────────────────────────────────────────────────────────────┐
│ ◆ BOOTH │ ● SPEAK  ■  ⟳ TAKE │ 00:03.42 │ L ▮▮▮▮▮▮▯▯ │ 1st 312 ms · 2.1× │ FAST · READY ▾ │ EXPORT ▾│ transport 48
├─────┬──────────────┬───────────────────────────────────────────────────────────────────┤
│ ♫   │ PHRASES      │ [The apartment ×] [Untitled ×] [+]          [ Lanes | Script ]   │ tabs 36
│ ☰   │ ⌕ search     │  0s      1       2       3       4       5       6       7        │ ruler 24
│ ◷   │ EN ▾  (EXP)  │ SHE ▸│▐▌▐█▌▌▐ Wait, hold on…▌        ▐▌▐▌ So when do…▌          │ lane 72
│     │ ▾ Everyday 32│ HE  ▸│               ▐▌█▐▌ I did. ‖ I, um…▌░░░░ ← streaming      │ lane 72
│     │   ▶ Morning… │      │                         ▲ playhead                         │
│ 48  │ ▸ Bedtime 24 │                                                                   │
│ rail│ ▸ Comedy 22  ├───────────────────────────────────────────────────────────────────┤
│     │ 240          │ INSPECTOR — line 2 · HE · take 3 of 3                             │ 220
│     │              │ Text  [ I did. ·· I, um… I still can't believe it.          ] ⏸▾  │
│     │              │ Voice [ SHE | HE ]   Steps [ 7 ⚡ | 16 ★ ]   Seed [ 48213 ] ⚿ ⚄  │
│     │              │ Tone  [normal][thinking][HAPPY][excited][serious][shout][✎ custom]│
│     │              │ Takes ● T3 2.9 s ▶  ○ T2 3.1 s ▶  ○ T1 2.7 s ▶   ⤓ WAV  ⤓ MP3    │
├─────┴──────────────┴───────────────────────────────────────────────────────────────────┤
│ Caramel‑2 by Cloudy (cloudy.so), Apache 2.0 · WebGPU · Fast int8 · 1.1 GB VRAM        │ status bar 24
└────────────────────────────────────────────────────────────────────────────────────────┘

Script view (replaces lanes + ruler, inspector stays):
│ [ Lanes | Script ]                                                                     │
│ ┌──┬───────────────────────────────────────────────────────┬─┐ ┌ PARSE ────────────────┐│
│ │ 1│ Anna: Wait, hold on... you actually got the apartment? │●│ │ SPEAKERS              ││
│ │ 2│ Ben (happy): I did. ·· I, um... I still can't believe it│◐│ │ Anna  → [SHE ▾]   ⇄   ││
│ │ 3│   And honestly the rent is fine.        ↳ Ben          │ │ │ Ben   → [HE  ▾]       ││
│ │ 4│ Anna [grumpy]: Fine? Fine how?          ~~~~~~         │○│ │ 6 lines · ≈ 38 s      ││
│ └──┴───────────────────────────────────────────────────────┴─┘ │ ⚠ "grumpy" unknown     ││
│   line numbers · syntax colour · render‑state gutter            │ [as custom][preset ▾] ││
│                                                                 └───────────────────────┘│
```

### Mobile (390)

```
┌──────────────────────────────────┐
│ ● ■ ⟳  00:03.4  ▮▮▮▮▯  FAST ●    │ transport 52
├──────────────────────────────────┤
│ The apartment ▾          EXPORT ▾│ 44
│ ▌SHE Wait, hold on…  ▁▃▅▇ 3.1 s ⋮│ clip rows 64; lane colour stripe
│ ▌HE  I did. ·· I, um… ▁▅▃ 2.9 s ⋮│
│ ▌SHE So when do I…  ░░ queued   ⋮│
│ + Add line                       │
│                                  │
├──────────────────────────────────┤
│ Session │ Script │ Browse │ Takes│ tab bar 56
└──────────────────────────────────┘
Tapping a clip opens the Inspector as a bottom sheet (70 % height, drag handle)
```

### Visual language
- **Type:** Inter (UI, 13 px; labels 11 px uppercase, +0.08em tracking), JetBrains Mono (timecode 20 px tabular, seeds, stats, script view 14/22).
- **Theme:** deliberately dark only. A studio is dim, and waveform colours read better on dark.
  bg `#0E0F12` · panel `#16181D` · panel-2 `#1D2026` · line `#2A2E36` · text `#E6E8EC` · text-2 `#9AA1AD` · text-3 `#636B78` · **Speak / record accent `#F5B83D`** (caramel amber) · She lane `#FF7A59` · He lane `#39C5BB` · danger `#FF4D4F` · ok `#4ADE80` · warning `#FBBF24`.
  Tone tag colours (a 6 px dot plus text, used on clips and chips): normal `#9AA1AD` · thinking `#A78BFA` · happy `#FACC15` · excited `#FB923C` · serious `#60A5FA` · shout `#F87171` · custom `#E879F9`.
- **Radius:** 4 px for controls and panels, 3 px for clips, 2 px for tags.
- **Spacing:** 4, 8, 12, 16, 24. Row height 28 px, buttons 28 px, inputs 32 px. Dense on purpose.
- **Icons:** 16 px inline SVG, 1.5 px stroke, square caps; filled only for transport (● ■ ▶).
- **Motion:** functional only. The playhead moves linearly. Each new chunk block fades in over 80 ms. The lane highlight follows the playing clip. The inspector swaps content without animation.

### Every feature
- **First run:** the empty workspace is visible but dimmed to 40 %, under a centred 520 px modal "Set up the voice engine". It has two radio rows in the style of YouTube's download-quality sheet: "**Fast** · int8 · about 1.1 GB GPU memory · near-identical · Recommended … **1.5 GB**" and "**Reference** · bf16 · about 2.0 GB GPU memory · bit-exact with Python … **2.4 GB**". Below: "Downloads once from Hugging Face and is cached in this browser. Nothing is uploaded." Button: "Download 1.5 GB".
- **Download:** the modal shows an AWS-style status: a bar, "812 MB of 1.5 GB · 58 %", "22 MB/s", "about 0:31 left", Cancel. "Work while it downloads" minimises the modal into the transport's model chip, which becomes a 16 px progress ring plus "58 %". Lanes and the script view can be edited meanwhile. SPEAK is disabled with the tooltip "Available when the engine is ready".
- **Ready:** the model chip reads "FAST · READY" with a green dot. Its menu (▾) holds the format switch, storage sizes, "Remove cached weights" and "Reload model". On a cached visit the chip shows "LOADING…" with an indeterminate stripe for a few seconds.
- **Text input:** the Inspector text field (single-line look, grows to 3 lines). The ⏸▾ button lists 0.2 / 0.5 / 0.9 with `Alt+1/2/3` shortcuts. Pause chips are drawn with the overlay. On clips, pauses show as a thin vertical gap marker `‖`.
- **Voice:** segmented [SHE | HE] in the lane colours. Changing it moves the clip to the other lane (animated 120 ms vertical slide).
- **Tones:** a row of seven toggle chips (Canva-style toggle grid, flattened), each with its colour dot. Hover shows the description in a tooltip; the selected chip is filled with its colour at 20 % alpha plus a 1 px solid border. "✎ custom" expands into a 240 px inline input with an "EXP" tag. The clip's top-left tag shows the tone.
- **Seed and takes:** the Seed field in mono, ⚿ toggle (amber when locked), ⚄ = New take for this clip. **Takes are comp lanes:** the inspector lists T1…Tn for the selected clip; the radio picks which take sits on the timeline. Each take row has ▶, its duration, and on hover the seed, stats and "Recreate". The Browser rail's ◷ Takes tab lists all takes in the session with filters (voice, tone).
- **Steps:** [7 ⚡ | 16 ★] per clip in the inspector. The session default sits in the model chip menu.
- **Speak / Stop:** the transport's amber ● SPEAK renders the selected clip (or, with nothing selected, all unrendered clips). ■ stops generation and playback. ⟳ TAKE is New take on the selected clip. `Space` plays and pauses the session.
- **Streaming:** the clip grows chunk by chunk on its lane. Pending space is drawn with diagonal hatching (`#2A2E36` stripes). Received chunks become waveform peaks in the lane colour. The transport meter (8 segments; green, then amber, then red at the top) shows the live level of what is playing. The timecode runs.
- **WAV / MP3:** Inspector take row (⤓ WAV, ⤓ MP3) per take. EXPORT ▾ in the transport: "Selected clip", "Whole session", each as WAV or MP3.
- **Phrase library:** Browser rail ♫. Search, language dropdown (non-English entries carry an amber "EXP" tag; choosing one shows a one-time inline note), a category tree with counts. Each row: ▶ preview (renders live into a temporary "Preview" clip) and drag onto a lane, or double-click to add a clip at the end of the selected lane with its suggested tone and voice.
- **Conversation library:** Browser rail ☰ Scenes, 30 rows ("The apartment · 6 lines · ≈ 40 s"). Double-click opens the scene as a new session tab (a copy).
- **Conversation editor:** clips are lines. Drag a clip horizontally to reorder it (it snaps into order; position on the timeline is the order). Drag it to the other lane to switch speaker. `Delete` removes it. "+" at the end of each lane adds a line. Right-click menu: New take, Lock seed, Move earlier/later, Switch voice, Download. **Render all** (EXPORT ▾ and `⌘⇧↵`) renders clips left to right. Unrendered clips are outlined; the one rendering is hatched and filling. The tab title shows "3/8".
- **Paste a script:** [Lanes | Script] toggle above the ruler. The script view is a code-editor-like textarea with line numbers. Speaker names are coloured by their mapped voice, tones are dim, pause tags show as chips, and unknown tones get an amber squiggle. The right gutter shows render state per line (○ ◐ ● ✕). The **Parse** panel (280 px, right) is a Pipedrive-style mapping table: speaker → [SHE ▾/HE ▾] with a ⇄ Swap button, then line count, ≈ duration, and a warnings list. The >2-speaker warning reads: "Carl → SHE (cycled). Lanes hold two voices." Edits re-parse after 300 ms and update the lanes. Pasting into an empty session's Lanes view auto-switches to Script. Opening a library scene and toggling Script shows its text.
- **Stats:** transport readout "1st 312 ms · 2.1×", plus each take row's stats. Below 1× the readout turns warning amber and the tooltip suggests 7 steps.
- **Credit:** permanently in the 24 px status bar on the left.
- **Errors:** **No WebGPU:** a red 32 px bar under the transport: "WebGPU unavailable: you can browse and write scripts, but can't render. Use desktop Chrome or Edge." SPEAK is disabled. **Device lost:** the model chip turns red "GPU LOST", the rendering clip gets a red hatch with the label "interrupted", and the bar offers "Reload model (from cache)". After the reload, interrupted clips are re-queued with one click ("Resume render").

### Mobbin references
[Descript transcript + timeline](https://mobbin.com/screens/c13adb46-5c67-4cae-b45c-559443094fb4) · [ElevenLabs Dubbing lanes](https://mobbin.com/screens/fcaeb035-69da-48a0-aaaf-759f1ecd45fe) · [ElevenLabs Studio pause chips + export panel](https://mobbin.com/screens/b668cc10-596a-4bda-8c0f-6f3a6c5fefc0) · [Pipedrive field mapping](https://mobbin.com/screens/6cd02d1d-995b-438c-82a5-723e8bbb597b)

### What makes it distinct
It is the only concept built on time: two lanes, a ruler and a playhead. Takes are comp lanes per clip, the theme is dense and dark only, and the script view is a code editor with line numbers and a render-state gutter. It is aimed at people who produce, not people who browse.

---

## Concept 3: **Thread** (a dialogue builder that works like a chat)

**Idea:** you write dialogue the way you text. She and He talk in a messaging thread, sending a line speaks it, and every bubble becomes a voice note you can replay, re-take or re-tone. The conversation library is your chat list.

**Primary flow:** conversation first. A single line is the pinned **Solo** chat (a thread with one participant). Phrases are **Quick lines**, a picker drawer like a sticker or GIF tray.

### Desktop (1280)

```
┌───────────────────────┬──────────────────────────────────────────────────┬──────────────┐
│ Caramel‑2        ✎ New│ (A) Anna ⇄ (B) Ben      ▶ Play all  ⟳ Render all  │ DETAILS    × │ 64 headers
│ ⌕ Search chats        │                         ≡ Script   ⤓ Export ▾     │              │
│ [All] [Mine] [Library]│──────────────────────────────────────────────────│ Engine       │
│ ⌃ Solo · one voice     │ ┌─────────────────────────────┐                  │ Fast · int8 ✓│
│ ── Mine ──            │ │ Wait, hold on… you actually │                  │ Quality      │
│ (A)(B) The apartment  │ │ got the apartment?          │                  │ [7 Live|16 Best]
│   “I did. I, um…” 45s │ │ ▶ ▁▃▅▇▅▃▁▂▅ 0:03.1   ◔ normal│                  │ Last render  │
│ ── Library (30) ──    │ └─────────────────────────────┘ (A)              │ first 0.31 s │
│ (A)(B) Lost luggage   │                  ┌──────────────────────────────┐ │ 2.4× real time
│ (A)(B) First day      │                  │ I did. ·· I, um… I still     │ │ Storage      │
│ (A)(B) Pizza order    │                  │ can’t believe it.            │ │ 1.5 GB cached│
│ …                     │                  │ ● ● ●  → ▁▃▅▇ (streaming)    │ │ [Remove]     │
│ 320                   │              (B) │ ✶ happy  #48213 ⚿  ‹ 2/3 ›  │ │ 280, collapsible
│                       │                  └──────────────────────────────┘ │              │
│                       │──────────────────────────────────────────────────│              │
│                       │ [◯ normal][◔ thinking][◡ happy●][✶ excited][▬ serious][))) shout][✎ custom]│
│                       │ (A▾) Type a line…     ·  ··  ···  ⊞ Quick lines   [ ↵ Speak ] │ composer 120
├───────────────────────┴──────────────────────────────────────────────────┴──────────────┤
│                               Caramel‑2 by Cloudy (cloudy.so), Apache 2.0 · nothing leaves your device │ 28
└──────────────────────────────────────────────────────────────────────────────────────────┘
She (A) bubbles are left-aligned, He (B) bubbles right-aligned. Bubble max width 520.
```

### Mobile (390)

```
Screen 1: chats                      Screen 2: thread
┌──────────────────────────────┐     ┌──────────────────────────────┐
│ Caramel‑2            ✎  ⓘ    │     │ ‹  (A) Anna ⇄ (B) Ben   ▶ ⋯  │ 56
│ ⌕ Search                     │     ├──────────────────────────────┤
│ [All][Mine][Library]         │     │ ┌──────────────────────┐     │
│ ⌃ Solo · one voice            │     │ │ Wait, hold on…       │     │
│ (A)(B) The apartment   45s   │     │ │ ▶ ▁▃▅▇▅ 0:03  normal │     │
│ (A)(B) Lost luggage    38s   │     │ └──────────────────────┘     │
│ (A)(B) First day       52s   │     │        ┌─────────────────────┐│
│ …                            │     │        │ I did. ·· I, um…    ││
│                              │     │        │ ● ● ●   happy ‹2/3› ││
│                              │     │        └─────────────────────┘│
│                              │     ├──────────────────────────────┤
│                              │     │ ‹ normal thinking happy… ›   │ tone tray, h‑scroll 44
│ credit line (footer of list) │     │ (A▾) Type a line…  ⊞   [↵]   │ composer 56 + safe area
└──────────────────────────────┘     └──────────────────────────────┘
ⓘ opens Details as a bottom sheet; “⋯” holds Script view, Render all, Export.
```

### Visual language
- **Type:** Plus Jakarta Sans (UI and bubbles, 16/24 in bubbles, 14 in lists, 600 for names), DM Mono (seeds, durations, stats, 12–13).
- **Light:** wallpaper `#F4F1EC` with a 2 px dot pattern (`#E7E1D8`, 24 px grid, inline SVG data URI) · surface `#FFFFFF` · sidebar `#FBFAF7` · text `#1E1B18` · text-2 `#6B645C` · line `#E7E1D8` · **She bubble `#FFE2CC`, text `#3B1F0E`, accent `#F07B3F`** · **He bubble `#D6E9FF`, text `#0E2A47`, accent `#2F7BE5`** · primary (Speak/send) `#1E1B18` · error `#E5484D` · warning `#D98A00`.
- **Dark:** wallpaper `#121212` (dots `#1F1E1C`) · surface `#1C1B1A` · text `#F3EFE9` · text-2 `#A39A90` · line `#2C2A27` · She bubble `#4A2A17`, accent `#FF9A5C` · He bubble `#16304F`, accent `#5EA1FF` · primary `#F3EFE9`.
- **Tone colours (chip dot and the bubble tone badge):** normal `#8A8178` · thinking `#8B6CEF` · happy `#F2B705` · excited `#F0603F` · serious `#3D5A80` · shout `#E11D48` · custom `#0EA5A4`. Each tone also has a 14 px glyph drawn in inline SVG: ◯ normal, ◔ thinking, ◡ happy (a smile arc), ✶ excited, ▬ serious, ))) shout, ✎ custom.
- **Radius:** bubbles 20 px with a 6 px "tail" corner (bottom-left for She, bottom-right for He); chips 999 px; cards and sheets 16 px; avatars are circles (initial letter on the voice accent).
- **Spacing:** 4, 8, 12, 16, 20, 24, 32. Bubble padding 12×16; 6 px between bubbles from the same speaker, 16 px when the speaker changes.
- **Icons:** 20 px inline SVG, 1.75 px stroke, rounded joins.
- **Motion:** a sent bubble pops in (scale 0.96→1 and fade, 180 ms, `cubic-bezier(.2,.9,.3,1.2)`). The typing dots morph into waveform bars when the first chunk arrives. Chips press to scale 0.96. A swap avatars animation crossfades the two avatars over 200 ms.

### Every feature
- **First run, inside the chat:** the app opens on a pinned "Caramel" system thread. Its static text bubbles (no audio) say: "Hi! I talk with your GPU, right here in the browser. First I need to download my voice. It happens once." Then an **option card inside the thread** (two tappable cards, 16 px radius): **Fast** "1.5 GB · lighter on GPU memory (≈1.1 GB) · sounds near-identical", Recommended badge; **Reference** "2.4 GB · ≈2.0 GB GPU memory · identical to the original model".
- **Download:** a progress bubble with a bar, "38 % · 540 MB of 1.5 GB · 21 MB/s · about 40 s", and Cancel. Library chats are readable meanwhile; the composer is disabled with the placeholder "Voice is downloading… 38 %". **Loading** on later visits: a pill at the top of any thread, "Loading voice from this browser…".
- **Ready:** a system bubble, "Ready. Say something ↓", and the composer unlocks with a 300 ms highlight. The Details panel shows the engine as "Fast · int8 ✓".
- **Text input:** the composer (auto-grows to 6 lines). `↵` = Speak (adds the line and speaks it immediately), `Shift+↵` = newline, `Alt+↵` = add without speaking. The pause buttons `· ·· ···` are visible in the composer (hover shows 0.2 s / 0.5 s / 0.9 s). Chips render inside the composer through the overlay and inside bubbles as small dot pills.
- **Voice:** the composer's avatar button (A▾ or B▾) chooses who is "sending". Tapping it toggles, like switching sender. In Solo, the header avatar toggles the voice. The header **⇄** swaps which name uses which voice for the whole thread.
- **Tones:** a **tone tray** above the composer: seven pill chips with glyph and colour dot. The selected chip is filled with its tone colour at 18 % alpha plus a 1.5 px border. A long-press or hover tooltip shows the description. "✎ custom" expands the tray into a single input, "Describe a tone… e.g. whispering, sleepy and slow", with a teal "Experimental" badge; the last 5 custom tones are remembered as extra chips. The tone applies to the next line sent. On existing bubbles, the tone badge in the bubble footer opens the same tray as a popover to re-tone that line.
- **Seed lock and new take:** each bubble footer shows "#48213" and ⚿ (tap to lock this line's seed). **New take** is ⟳ on hover (or tap) of a bubble. It renders a new version, and the footer gains a **version pager "‹ 2/3 ›"**, like regenerated chat replies. The visible version is the one used in Play all and Export. The thread-level lock in Details ("Reuse seed for new lines") applies to lines sent next.
- **Steps:** in Details, "[7 Live | 16 Best]" for the thread; per line in the bubble ⋯ menu.
- **Speak / Stop:** the send button is "↵ Speak". While anything is generating or playing it becomes a filled ■ Stop (with `Esc`). Play all ▶ in the header becomes ■ as well.
- **Streaming:** a new bubble first shows typing dots (● ● ●). When the first chunk arrives, the dots turn into waveform bars that grow left to right as chunks arrive, each bar one 0.32 s chunk's peak. The play progress tints the played bars with the voice accent. The time counter runs in DM Mono.
- **Takes history:** the version pager per bubble, plus Details → "All takes" (a list of every rendered version in this chat with ▶, seed, stats and Recreate).
- **WAV / MP3:** bubble ⋯ → Download WAV or Download MP3 (the visible version). Header ⤓ Export ▾ exports the whole conversation (WAV or MP3).
- **Phrase library = Quick lines:** the ⊞ button opens a 360 px tall tray from the composer, styled like a sticker or GIF picker. Category tabs scroll horizontally, then search, then a language chip ("English ▾"; non-English options carry an "Experimental" badge, and a banner sits at the top of their lists). Each item is a mini bubble with ▶ preview; tapping the text drops it into the composer with its suggested tone and voice preselected.
- **Conversation library:** the chat list's "Library (30)" section. Rows show a double avatar, the title, the first line as preview, and the ≈ duration. Opening one shows a read-only thread with the bar "Library conversation. [Use this]", which copies it into Mine and enables editing. ✎ New starts an empty chat.
- **Editor:** a bubble's ⋯ menu offers Move up, Move down, Switch speaker (the bubble flips sides with a 200 ms slide), Change tone, Lock seed, Download, Delete. Desktop can also drag reorder by the bubble's hover handle (⠿ at the outer edge). A "＋" appears between bubbles on hover to insert a line at that position; the composer then shows "Inserting after line 3 ×".
- **Paste a script:** (1) **Paste into the composer.** If the clipboard has two or more lines matching `Name:`, a **"Paste as conversation?" card** slides up above the composer instead of inserting raw text. It shows the speakers row "Anna → ◯She ⇄ Ben → ◯He", the count "8 lines · ≈ 45 s", warnings ("⚠ 'grumpy' isn't a tone: [Use as custom] [Pick ▾]", "⚠ 3 speakers: Carl will use She's voice"), a preview of the first 4 parsed bubbles in mini form, and the buttons [Add 8 lines] [Replace thread] [Paste as plain text]. (2) **≡ Script** in the header flips the whole thread into one plain-text editor (same font, 15/26, wallpaper hidden). A sticky parse bar at the bottom reads "8 lines · Anna→She ⇄ Ben→He · 1 warning ▾". "Done" flips back to bubbles. A new empty chat offers "Paste a script" as an empty-state button.
- **Render all:** ⟳ Render all in the header. Unrendered bubbles have a dashed outline; bubbles render top to bottom; the header shows "Rendering 3 of 8" with a thin progress line under it. Play all auto-scrolls, the current bubble is at full opacity and the others at 55 % (lyrics style).
- **Stats:** Details → "Last render · first sound 0.31 s · 2.4× real time". Each bubble's ⋯ → "Info" shows its own stats. Below 1×, the Details value turns warning colour and suggests "7 Live".
- **Credit:** a centred 12 px line in the footer under the thread (desktop); at the bottom of the chat list and in Details (mobile).
- **Errors:** **No WebGPU:** a system bubble with a red 1.5 px outline, "I can't reach a GPU in this browser. Caramel-2 needs WebGPU (desktop Chrome or Edge).". The composer is replaced by "Voice unavailable in this browser". Library chats and Script view still work. **Device lost:** the bubble that was rendering shows a red "!" and "Not finished · GPU reset · [Retry]". A system bubble appears in the thread, "Lost the GPU. [Reconnect]", which reloads the model from cache and then resumes.

### Mobbin references
[Telegram web](https://mobbin.com/screens/95f27584-231c-4492-bacc-4a9afd962eaa) · [Messenger voice bubble](https://mobbin.com/screens/4f874d06-55e5-4054-89fa-d46dd7691f6a) · [Instagram voice effects sheet](https://mobbin.com/screens/9ccede9c-db6e-4ea2-a188-23c0c4d60378) · [Character AI story chat with audio](https://mobbin.com/screens/976906d5-cf52-48f3-8e84-ab6660dd7944)

### What makes it distinct
The conversation is the home screen, and sending a line speaks it. Takes are a version pager on each bubble, the library is a chat inbox, onboarding happens inside the chat, and pasted scripts are detected and offered as a card. It is warm and friendly, with soft rounded bubbles.

---

## Concept 4: **Crate** (library first, play first)

**Idea:** you start by listening, not typing. A record-shop wall of 292 phrases and 32 conversations, each playable live on your GPU. You find a moment you like and **Remix** it: change the words, tone, voice and seed.

**Primary flow:** library first. Browse, press ▶, then Remix (a single line) or Open (a conversation). Writing from scratch is a secondary "Blank remix" entry.

### Desktop (1280)

```
┌────────────────────────────────────────────────────────────────────────────────────────┐
│ ◖ Caramel‑2   ⌕ Search 292 lines and 32 conversations…   [ English ▾ ]  ● Ready · Fast │ 64
├──────────────┬──────────────────────────────────────────────────────┬──────────────────┤
│ DISCOVER     │ ┌Bedtime ─┐┌Comedy ──┐┌Podcast ─┐┌Games ───┐┌ … →     │ REMIX          × │ 380 drawer
│ ● Everyday 32│ │░░▒▒▓▓░░ ││▓▓░░▒▒▓▓ ││▒▒▓▓░░▒▒ ││░░▓▓▒▒░░ │          │ “Close your eyes,│
│ ● Storytel 28│ │ 24 lines││ 22 lines││ 26 lines││ 20 lines│  160 tall│  little one…”    │
│ ● Bedtime 24 │ └─────────┘└─────────┘└─────────┘└─────────┘          │ ·  ··  ···       │
│ ● Comedy  22 │ BEDTIME · 24 lines                         Sort ▾  ⊞ ≡ │ [ SHE ]  [ he ]  │
│ …            │ ┌──────────┐┌──────────┐┌──────────┐┌──────────┐       │ TONE             │
│ CONVERSATIONS│ │“Close    ││“Once upon││“Shh, the ││“Duerme,  │       │ ▇ ▇ ▇ ▇ ▇ ▇ [+]  │
│   30         │ │ your eyes││ a time,  ││ moon is  ││ mi niña…”│       │ thinking — warm, │
│ YOURS        │ │ little…” ││ in a…”   ││ up…”     ││ ES · EXP │       │ little pauses    │
│ ◷ Takes  12  │ │◔ thinking││◯ normal  ││◔ thinking││◡ happy   │       │ Quick 7 | Best 16│
│ ☰ Convos  3  │ │ She      ││ He       ││ She      ││ She      │       │ Seed 48213 ⚿ ⚄  │
│ + Blank remix│ │ (▶) Remix││ (▶) Remix││ (▶) Remix││ (▶) Remix│       │ [ Speak ] [ ⟳ ]  │
│ 220          │ └──────────┘└──────────┘└──────────┘└──────────┘       │ TAKES            │
│              │  cards 4‑up, 220 tall                                  │ #3 ▁▃▅ ★ ⤓       │
│              │                                                        │ #2 ▁▅▃   ⤓       │
├──────────────┴──────────────────────────────────────────────────────┴──────────────────┤
│ (▶) “Close your eyes…” · She · thinking  ▁▂▅▇▅▃▂▁▁▂▅▇█▇ 0:01 / 0:04  0.29 s · 2.3×  ⤓▾ │ player 72
│                                       Caramel‑2 by Cloudy (cloudy.so), Apache 2.0     │ (credit under the player, 11 px)
└────────────────────────────────────────────────────────────────────────────────────────┘

Conversation page (main area when a conversation is opened):
│ ┌cover┐ The apartment · 6 lines · ≈ 40 s     [ ▶ Render & play ] [ ⤓ Export ▾ ] │
│ └─────┘ (A)(B)                                [ Lines | Text ]   [ ⇄ Swap voices ]│
│  #  WHO      LINE                                   TONE        DUR   WAVE   ⟳  ⋮ │
│  1  (A) Anna Wait, hold on… you actually got…       ◯ normal    3.1   ▁▃▅▇   ⟳  ⋮ │
│  2  (B) Ben  I did. ·· I, um… I still can’t…        ◡ happy     ◐…    ░░░    ⟳  ⋮ │
│  + Add line                                                         drag ⠿ to reorder│
```

### Mobile (390)

```
┌──────────────────────────────────┐
│ ◖ Caramel‑2      ⌕   EN ▾   ●    │ 56
│ [Everyday][Story][Bedtime][…] →  │ category chips 40
├──────────────────────────────────┤
│ (▶) Close your eyes, little…     │ list rows 72 (Artlist style)
│     ◔ thinking · She      Remix ›│
│ (▶) Once upon a time, in a…      │
│     ◯ normal · He         Remix ›│
│ (▶) Duerme, mi niña…   ES·EXP    │
├──────────────────────────────────┤
│ (▶) Close your eyes…  ▁▃▅▇ 0:01 ⤓│ mini player 56
├──────────────────────────────────┤
│ Discover │ Convos │ Remix │ Takes │ tab bar 56
└──────────────────────────────────┘
Remix opens full screen; the tone ribbon becomes a 3×2 grid of 104×72 tiles + a full‑width custom tile.
```

### Visual language
- **Type:** Bricolage Grotesque (display: category names 28/32 at weight 700, card quotes 19/26 at 500), Inter (UI 14), IBM Plex Mono (durations, seeds, stats, 12).
- **Dark (default, a record shop at night):** bg `#101114` · surface `#191B20` · surface-2 `#22252C` · line `#2D3038` · text `#F2F2F3` · text-2 `#A6A9B2` · primary `#F4B860` (caramel) · She `#FF8FA3` · He `#7CC4FF` · error `#FF5C5C` · warning `#FFB547` · experimental badge: bg `#3A2F12`, text `#F4B860`.
- **Light:** bg `#F7F6F3` · surface `#FFFFFF` · surface-2 `#F0EEE9` · line `#E4E2DC` · text `#15161A` · text-2 `#5C606B` · primary `#B86E12` · She `#D63A5E` · He `#1F78C8` · experimental badge: bg `#FDF0D9`, text `#8A5200`.
- **Category colours** (tile art, card top stripe, sidebar dots): Everyday `#F4B860` · Storytelling `#9B8CFF` · Bedtime `#5B7CFA` · Comedy `#FFD84D` · Podcast & Radio `#FF7A45` · Customer Service `#4FD1C5` · Announcements `#F25F5C` · Motivation `#7BE495` · Games & Characters `#C77DFF` · Excitement & Surprise `#FF5DA2` · Thinking Out Loud `#8FB8DE` · any extra category: cycle these 11. Tile art is a generated inline-SVG pattern (stripes, dots or waves chosen by a hash of the category name) on that colour. Conversation covers use two overlapping 48 px initial circles in She and He colours on a `#22252C` square.
- **Tone colours (the ribbon):** normal `#B8BCC6` · thinking `#9B8CFF` · happy `#FFD84D` · excited `#FF7A45` · serious `#4A6FA5` · shout `#F25F5C` · custom: a striped tile (`#F4B860`/`#191B20` at 45°).
- **Radius:** cards 14 px, tiles 18 px, buttons and chips 999 px, drawer 0 (flush to the edge).
- **Spacing:** 4, 8, 12, 16, 24, 32, 40, 64. Card grid gap 16; page padding 32.
- **Icons:** 20 px inline SVG, *solid* style (filled play triangles, filled stars), 2 px stroke where outlined.
- **Motion:** cards lift 2 px with a shadow on hover (160 ms). A playing card's bottom half becomes live level bars (12 bars, driven by the real audio levels). The drawer slides from the right (240 ms ease-out). The category carousel uses scroll-snap.

### Every feature
- **First run, triggered by intent:** the whole library renders immediately (it is static data). A slim top banner on the first visit reads "Everything here is generated live on your GPU. Download the voice once to start." with [Choose download]. Pressing **any ▶** before the model exists opens a centred dialog (520 px) with two side-by-side cards. **Fast**: "1.5 GB · ≈1.1 GB GPU memory · near-identical · Recommended", primary-colour border. **Reference**: "2.4 GB · ≈2.0 GB GPU memory · exact Python match". The phrase you pressed is quoted at the top: "Then we'll play: 'Close your eyes…'".
- **Download:** it continues in the **player bar**, which becomes a progress track: "Downloading voice · 46 % · 650 MB of 1.5 GB · 24 MB/s · 0:32", with Cancel. The queued phrase shows a clock badge and plays automatically when the model is ready. Browsing goes on during the download.
- **Ready:** the top-right badge "● Ready · Fast" (menu: switch format, storage, remove). A toast reads "Voice ready, playing 'Close your eyes…'".
- **Text input:** the Remix drawer's textarea (Bricolage 19/26 to echo the cards), with pause buttons `· ·· ···` and chips drawn through the overlay. "Blank remix" opens the drawer with empty text.
- **Voice:** two big toggle buttons, "SHE" and "HE" (each 50 % width, 44 px tall, filled with the voice colour when selected).
- **Tones = mood ribbon:** six 48×48 colour tiles in a row plus a "+" custom tile. The selected tile gets a 2 px ring and the tone name and description appear beneath it. Hovering a tile previews its description. The custom tile flips (rotateY, 200 ms) into a text input with an "Experimental" badge. On mobile the ribbon becomes a 3×2 grid of labelled tiles.
- **Seed:** "Seed 48213" in mono, with ⚿ toggle and ⚄ New take. **Steps:** "Quick 7 | Best 16" segmented.
- **Speak / Stop:** a primary caramel pill "Speak" (becomes "Stop ■") in the drawer, plus ⟳ New take. Card ▶ is a preview with the card's own suggested tone and voice; Remix edits a copy.
- **Streaming:** the active card face (or Remix take row) shows live level bars; the player bar draws the waveform chunk by chunk, unplayed chunks at 40 % opacity and played ones at 100 %. The player time counts up as chunks arrive.
- **Takes:** the drawer's TAKES list (#n, mini waveform, ★ keep, ⤓ menu WAV/MP3, ⋮ Recreate / copy seed / show stats). "Yours → Takes" in the sidebar is the full gallery of takes: a card grid filterable by starred, voice and tone.
- **WAV / MP3:** ⤓ on take rows, ⤓▾ in the player bar (the current item), Export ▾ on conversation pages.
- **Phrase library:** the main surface. Sidebar categories with counts, category tiles carousel, card grid (⊞) or list rows (≡). Cards show the quote, the tone glyph and name, the voice, and a language tag for non-English items ("ES · EXP", amber badge). The language dropdown in the top bar filters everything. Its options carry "Experimental" badges, and choosing a non-English language shows an inline note above the grid: "Experimental: Caramel-2 is trained on English only. Expect accents and mistakes." Search matches text and category.
- **Conversation library:** sidebar "Conversations 30" shows a grid of episode-style covers ("The apartment · 6 lines · ≈ 40 s"); ▶ on a cover renders and plays it.
- **Conversation editor:** the conversation page is a **tracklist**, one row per line: #, speaker avatar and name (click to switch), line text (click to edit inline), tone chip (click for the ribbon popover), duration or render state, mini waveform, ⟳ new take, ⋮ (lock seed, move up/down, download, delete). Rows reorder by dragging (⠿ appears on hover) and "+ Add line" sits at the end. ▶ Render & play renders top to bottom (row states: queued · ◐ spinner · ✓ with duration · ✕ retry) and plays as it goes; the playing row is highlighted with the caramel left border. Export ▾ offers WAV or MP3.
- **Paste a script:** (1) the conversation page has a **[Lines | Text]** toggle. Text shows the whole conversation as an editable plain-text block (Inter 16/26), and a parse summary strip appears above it: speaker pills "Anna → She", "Ben → He" with ⇄, "6 lines · ≈ 38 s", and warning pills. (2) "Yours → Convos → **+ New conversation**" opens a sheet with tabs **Paste a script** (default) | Start blank | Copy from library. In the paste tab, a textarea on the left and a **live tracklist preview** on the right fill in as you type, with the mapping table above it (each speaker → [She ▾ / He ▾], ⇄ Swap) and a warnings list (unknown tones with [Use as custom] / [Pick ▾]; the >2-speaker cycling notice). The button reads "Create conversation (8 lines)".
- **Stats:** right side of the player bar, "0.29 s · 2.3×" (tooltip: "first sound · speed vs real time"). Also per take in its ⋮ menu.
- **Credit:** an 11 px line centred under the player bar on desktop; at the bottom of the Discover list on mobile.
- **Errors:** **No WebGPU:** the top banner turns red: "This browser can't run Caramel-2 (no WebGPU). You can still browse and write; try desktop Chrome or Edge to listen." ▶ buttons are replaced by a muted "–" with that tooltip. **Device lost:** the player bar turns red, "GPU reset · [Reload voice]". The item that was playing gets "interrupted, tap to retry".

### Mobbin references
[ElevenLabs Sound Effects explore + takes popover](https://mobbin.com/screens/f7c9fe74-6692-46c9-a916-178a56c12dc4) · [Artlist catalogue rows](https://mobbin.com/screens/b793ba5a-e3dc-43dd-a743-64de06d8fecd) · [PlayAI voice library category tiles](https://mobbin.com/screens/21cefd7c-ba42-4003-8fd6-c41d7eef8f9e) · [YouTube download quality sizes](https://mobbin.com/screens/517082c8-d4c5-445e-a6b6-f66749318344)

### What makes it distinct
The library is the home and pressing play comes first. The download is deferred until you show intent ("play this, then download"). Single lines get a Remix side drawer, conversations look like episodes and tracklists, and the look is colourful category art with a persistent player bar.

---

## Concept 5: **Caramel Box** (a tactile instrument)

**Idea:** Caramel-2 as a piece of hardware. A chunky device with an LCD, a voice switch, a seed odometer, **six tone pads you hit to speak**, a tape of takes, and a two-row sequencer for duets. It is made to be played, not filled in.

**Primary flow:** performance. Type on the LCD, then **hit a tone pad**; the pad both chooses the tone and speaks. SOLO mode handles single lines. DUET mode turns the pads into a step sequencer for conversations.

### Desktop (1280; device 1080×660, centred)

```
      ┌───────────────────────────────────────────────────────────────────────────────┐
      │ CARAMEL·2   POCKET VOICE      MODE [ SOLO ▮ | duet ]        ● PWR   FAST·INT8 │ 40
      │ ┌───────────────────────────────────────────────┐   VOICE        STEPS        │
      │ │> WAIT, HOLD ON… YOU ACTUALLY GOT THE           │   ┌────┬────┐  ┌────┬─────┐ │
      │ │  APARTMENT? ‧‧ I, UM… █                        │   │SHE▮│ he │  │7 ⚡▮│16 ★ │ │
      │ │ ▁▂▅▇▅▃▂▁▁▂▅▇█▇▅▂▁   (scope, 64 bars)           │   └────┴────┘  └────┴─────┘ │
      │ │ 1ST 0.31S   RT×2.4   SEED 48213   TAKE 03       │   SEED  ▲ ▲ ▲ ▲ ▲  [LOCK●]  │
      │ └───────────────────────────────────────────────┘         4 8 2 1 3   [DICE ⚄]  │
      │  LCD 600×220                                              ▼ ▼ ▼ ▼ ▼             │
      │ ┌───────┐┌───────┐┌───────┐┌───────┐┌───────┐┌───────┐┌────────────┐ ┌───────┐ │
      │ │NORMAL ││THINK  ││HAPPY  ││EXCITE ││SERIOUS││SHOUT  ││CUSTOM  EXP ││ SPEAK │ │ pads 120×110
      │ │   ◯   ││   ◔   ││   ◡   ││   ✶   ││   ▬   ││  )))  ││┌──────────┐││  ●    │ │ SPEAK Ø 104
      │ │       ││       ││   ●   ││       ││       ││       │││whisper,  │││       │ │
      │ └───────┘└───────┘└───────┘└───────┘└───────┘└───────┘│└──tape────┘│└───────┘ │
      │                                                       └────────────┘ [‧][‧‧][‧‧‧]│ pause keys .2 .5 .9
      │ TAPE ◂ [01 ▁▃▅ ◡][02 ▁▅▃ ◔][03 ▂▆▄ ◡●][04 ····][05][06][07][08] ▸  [CARTS][BOUNCE]│ 72
      └───────────────────────────────────────────────────────────────────────────────┘
                 Caramel‑2 by Cloudy (cloudy.so), Apache 2.0 · runs on your GPU, offline

DUET mode (the pad row and tape become a sequencer; the LCD edits the selected step):
      │  STEP   01      02      03      04      05      06      07      08     [SCRIPT] │
      │  SHE  [WAIT…◯] [      ] [SO WH◔] [      ] [      ] [      ] [  +   ] [      ]  │ cells 96×56
      │  HE   [      ] [I DID◡] [      ] [OK, O▬] [      ] [      ] [      ] [      ]  │
      │  LEDs  ●       ●       ◐       ○        progress ▮▮▮▯▯▯       [BOUNCE WAV|MP3] │
```

### Mobile (390; a vertical handheld)

```
┌──────────────────────────────────┐
│ CARAMEL·2   [SOLO|duet]   ● FAST │ 44
│ ┌──────────────────────────────┐ │
│ │> WAIT, HOLD ON… YOU ACTUALLY │ │ LCD 360×168
│ │  GOT THE APARTMENT? █        │ │
│ │ ▁▂▅▇▅▃▂▁▁▂▅▇█▇               │ │
│ │ 1ST 0.31S RT×2.4 SEED 48213  │ │
│ └──────────────────────────────┘ │
│ [SHE|he]  [7|16]  48213 [⚿][⚄]  │ 48
│ [01▁▃][02▁▅][03▂▆][04··]  →      │ tape, h‑scroll 56
│ ┌───────┐┌───────┐┌───────┐      │ pads 3×2, 112×84
│ │NORMAL ││THINK  ││HAPPY  │      │
│ ├───────┤├───────┤├───────┤      │
│ │EXCITE ││SERIOUS││SHOUT  │      │
│ └───────┘└───────┘└───────┘      │
│ [CUSTOM: whispering, sleepy… EXP]│ full‑width tape label 52
│ [‧][‧‧][‧‧‧]   (  SPEAK  )  [CARTS]│ bottom deck, sticky 88
└──────────────────────────────────┘
DUET on mobile: the sequencer turns 90° and lines run top to bottom, columns SHE | HE.
```

### Visual language
- **Type:** Archivo (labels in caps, 800 weight, letter-spacing 0.04em, 11–13 px; the device name 18 px in Archivo Black), VT323 (LCD text 26/28, uppercase; LCD stats 18), Space Mono (odometer digits 28 px, tape slot numbers, small print).
- **Theme:** deliberately single and light: physical objects don't change colour.
  backdrop `#E9E4DA` (with a subtle radial vignette to `#DCD5C8`) · device body `#F4F1EA` · body edge and shadow `#1A1A1A` · panel inset `#E2DDD2` · keys `#1E1E1E` with key text `#F4F1EA` · **SPEAK `#FF5A1F`** (pressed `#E04A12`) · LCD bg `#0F1A14`, LCD text `#B6F36B`, LCD dim `#4F7A3A` · LED on `#FF3B30`, LED ok `#3BD16F`, LED amber `#FFB000` · label ink `#1A1A1A` · masking tape `#F2E3B3` · paper roll `#FFFFFF`, receipt text `#222222`.
  Pad colours (rubber; text `#1A1A1A` unless noted): normal `#CFCBC2` · thinking `#B7AEFF` · happy `#FFD23F` · excited `#FF8A3D` · serious `#3C5A99` (text `#F4F1EA`) · shout `#E63946` (text `#F4F1EA`) · custom `#FFFFFF` with a tape strip.
- **Radius:** device 28 px · pads 14 px · keys 10 px · LCD 8 px (inset) · tape slots 6 px.
- **Depth:** hard, offset shadows only: rest `0 4px 0 #1A1A1A` plus a 2 px `#1A1A1A` border; pressed `translateY(3px)` with shadow `0 1px 0 #1A1A1A`. The LCD gets `inset 0 2px 6px rgba(0,0,0,.6)`.
- **Spacing:** 8-based: 4, 8, 12, 16, 24, 32, 48. 24 px between control groups.
- **Icons:** chunky 24 px inline SVG with 2.5 px strokes and round caps. Pad glyphs are 28 px: ◯ ◔ ◡ ✶ ▬ ))).
- **Motion:** key press 60 ms. The selected pad's LED (8 px dot) lights. On boot, a pad LED sweep runs left to right (40 ms stagger). The LCD flickers once on boot (150 ms) and the caret blinks at 1 Hz. Odometer digits roll vertically over 120 ms. Under `prefers-reduced-motion`: no sweep and no flicker.

### Every feature
- **First run:** the device is "off" (LCD dark, pads grey). Two **cartridges** sit beside the device (to its left on desktop, above it on mobile), 220×120 each, with label stickers: "FAST · INT8 · 1.5 GB · ≈1.1 GB GPU · NEAR-IDENTICAL · REC." and "REFERENCE · BF16 · 2.4 GB · ≈2.0 GB GPU · EXACT". Click a cartridge (or drag it into the slot) to insert it. The cartridge animates into the slot on the top edge, and the LCD reads "INSERT A CARTRIDGE TO DOWNLOAD THE VOICE (ONCE). NOTHING LEAVES THIS DEVICE."
- **Download:** the LCD shows a 20-segment LED bar plus "DOWNLOADING 612/1400 MB  18 MB/S  00:44". The DICE key doubles as CANCEL (labelled "CANCEL" in LCD-green during the download). The cartridges drawer (CARTS) stays usable.
- **Loading and ready:** a cached visit shows "LOADING FROM CACHE…" with a 1–3 s spinner made of LCD dots, then the pad LED sweep. The LCD reads "READY ▸ TYPE, THEN HIT A PAD", and the PWR LED turns green.
- **Text input:** click the LCD to type (a real textarea styled as the LCD, uppercase *display* only via `text-transform`, so the value keeps its case). Pause tags show as `‧ ‧‧ ‧‧‧` glyphs in amber through the overlay. Three **pause keys** (‧ .2, ‧‧ .5, ‧‧‧ .9) insert at the caret. An unknown `<p:…>` blinks amber.
- **Voice:** a big two-position toggle switch [SHE | he]; the lever slides (100 ms). Keyboard: `V`.
- **Tones = pads:** **hitting a pad selects that tone and speaks immediately** (mouse down = press visual; release = trigger). `Shift`+click (or long-press on touch) selects without speaking. The selected pad's LED is lit. Hovering a pad, or the first press, shows its description on the LCD's bottom line ("THOUGHTFUL AND WARM, LITTLE PAUSES"). Keyboard: `1`–`6` hit pads 1–6, `7` hits CUSTOM. **CUSTOM pad:** a white pad with a strip of masking tape you write on (an inline input in Space Mono: "whispering, sleepy and slow") and an "EXPERIMENTAL" sticker (amber, rotated −4°).
- **Seed:** a 5-digit **odometer** with ▲/▼ per digit (or click it to type; values above 99999 widen the display). **LOCK** is a latching key whose LED is red when on. **DICE ⚄** = New take (random seed, then speak; the odometer rolls).
- **Steps:** a two-position slide switch [7 ⚡ | 16 ★] labelled "LIVE" and "HI-FI".
- **Speak / Stop:** the 104 px round orange SPEAK key speaks with the selected pad's tone. While generating or playing, it shows a square ■ and its label reads STOP. `Space` or `⌘↵` = SPEAK, `Esc` = STOP.
- **Streaming:** the LCD **scope**: 64 bars scroll right to left, one per incoming 32 ms slice. The line under it counts "RX 0.96S" while chunks arrive, then "PLAY 0:01.2 / 0:03.4". A 10-LED level meter runs along the LCD's right edge (green, then amber, then red).
- **Takes = TAPE:** eight cassette-like slots. A new take pushes in from the left; older ones scroll off (◂ ▸ to scroll, up to 64 kept). A slot shows its number, mini waveform, the tone glyph and a colour stripe. Click plays it. Its menu (right-click or long-press) offers RECALL (recreate: restores text, tone, voice, steps and seed, and lights LOCK), SAVE WAV, SAVE MP3, and INFO (seed and stats on the LCD).
- **Phrase library = CARTS:** the CARTS key opens a drawer that slides up from beneath the device (460 px tall). It holds a row of **cartridges** (one per category, coloured labels) and a LANG rotary-style segmented control (EN · ES · FR · DE · JA · ZH · HI · AR · …) with an amber "EXP" LED that lights for any non-English choice, plus the printed note "EXPERIMENTAL: TRAINED ON ENGLISH ONLY". Picking a cartridge lists its phrases as label-maker strips (black tape, white raised caps). Click a strip to load it to the LCD with its tone pad and voice preselected; ▶ on a strip previews it.
- **Conversation library:** the CARTS drawer has a second tab, DUETS: 30 two-colour cartridges. Loading one switches to DUET mode and fills the sequencer.
- **Conversation editor = sequencer:** two rows (SHE / HE) by N steps (8 visible, ◂ ▸ to page, + to add). Each line occupies one cell in its speaker's row. The cell shows its first 6 characters and the tone glyph, and its background is the tone colour. Click a cell to edit its text on the LCD and its tone with the pads (in DUET mode a pad hit *assigns* the tone to the selected step and re-renders it). Move a step to the other row (switch speaker) with `↑/↓` or by drag. Reorder by dragging cells horizontally, or with `,` and `.` to swap with a neighbour. `⌫` deletes. DICE on a selected step = new take for that line; LOCK pins that step's seed. **Render:** SPEAK in DUET mode renders all steps left to right. The LEDs under the steps show ○ queued, ◐ blinking while rendering, ● done, red on error. The progress bar segments fill. Play runs a lit playhead across the steps. **BOUNCE** exports the whole conversation as WAV or MP3 (two small keys appear on hover or tap).
- **Paste a script:** the **SCRIPT** key (DUET mode) feeds a **paper roll** out of the device's top slot. It is a receipt-styled plain textarea (white, Space Mono 14/22, perforated top edge drawn in SVG) 560 px wide that unrolls over the device (animated height, 240 ms). Paste or type there. The LCD shows **parse feedback** live: "ANNA→SHE  BEN→HE  [⇄ SWAP]" (SWAP is the DICE key, relabelled while the paper is open), "LINES 08  SPK 2  ≈38S", "?TONE 1: GRUMPY" blinking amber (the pads glow; hitting one replaces the unknown tone with that preset, and CUSTOM keeps it as an experimental custom tone), and "SPK 3! CARL→SHE (CYCLED)" when there are more than two speakers. "LOAD" (the SPEAK key, relabelled) fills the sequencer and rolls the paper back. Re-opening SCRIPT prints the current sequencer as text (edits round-trip). Pasting while in SOLO mode with `Name:` lines detected shows on the LCD "LOOKS LIKE A SCRIPT · DUET? [SPEAK=YES]".
- **Stats:** the LCD status line "1ST 0.31S  RT×2.4"; RT turns amber below 1.0 and the LCD suggests "TRY 7 STEPS FOR LIVE".
- **Credit:** printed below the device as if embossed on the case (Space Mono 12, `#6B665C`): "Caramel‑2 by Cloudy (cloudy.so), Apache 2.0". On mobile it sits under the bottom deck.
- **Errors:** **No WebGPU:** the LCD shows a large "NO GPU", then "WEBGPU NOT AVAILABLE · TRY DESKTOP CHROME OR EDGE". Pads are grey and the PWR LED is red. CARTS and the paper roll still work, for reading and writing. **Device lost:** the LCD flashes "GPU LOST" with the red LED, the SPEAK key relabels to "RELOAD" and reloads from cache, and an interrupted take slot shows a red "×".

### Mobbin references
[untitled stems mixer ("Hold to loop", faders)](https://mobbin.com/screens/8e6865d4-b878-4e14-a9b5-5a5f8e3a980d) · [Discord soundboard tiles](https://mobbin.com/screens/feab845c-912e-4d17-871d-3bbab20f9db4) · [untitled recorder with dB readout](https://mobbin.com/screens/bb04ae1a-9ea3-44ea-90cf-d11ef8d06726) · [Numo emotion tiles](https://mobbin.com/screens/c3274cf6-7896-4f47-9c9c-22c394da7cc2)

### What makes it distinct
It is the only skeuomorphic, single-theme concept. Its interaction is performance: tone pads trigger speech. The seed is a physical odometer you roll, takes are a tape, conversations are a step sequencer, and pasted scripts come out on a paper roll with the parse feedback shown on an LCD.

---

## Summary matrix

| | Broadsheet | Booth | Thread | Crate | Caramel Box |
|---|---|---|---|---|---|
| Layout | one long typeset page, 12-col | 3-pane DAW, lanes + inspector | inbox + thread + details | sidebar + card grid + remix drawer + player bar | one centred device |
| Primary flow | write a single line | produce a session | converse | browse and listen, then remix | perform (hit pads) |
| Tone UI | margin stage directions | chip row on the inspector | tray of chips over the composer | colour ribbon | six rubber pads that trigger speech |
| Takes | footnotes | comp lanes per clip | version pager per bubble | take list + gallery | cassette tape slots |
| Conversation editor | play-script proof | clips on two lanes | bubbles | tracklist | two-row step sequencer |
| Paste-a-script | Manuscript next to Proof | code-style Script view + Parse panel | paste-detect card + ≡ Script view | Lines/Text toggle + New sheet | paper roll + LCD readout |
| Library | back-of-book index | browser rail tree | sticker-like Quick lines + chat list | the home screen | cartridges |
| First run | cover with two "editions" | setup modal, minimisable | inside a system chat | deferred until first ▶ | insert a cartridge |
| Theme | light + dark, serif, square | dark only, dense, mono | light + dark, rounded, friendly | dark default + light, colourful | single light, hardware |
| Fonts | Fraunces, Newsreader, IBM Plex Mono | Inter, JetBrains Mono | Plus Jakarta Sans, DM Mono | Bricolage Grotesque, Inter, IBM Plex Mono | Archivo, VT323, Space Mono |
