# Promo video

`caramel-2-webgpu-promo.mp4` is a 28 s clip for social media: a short conversation between two Caramel-2 voices about the model running on WebGPU. It is 1920×1080 at 30 fps, H.264 High with AAC 48 kHz stereo (−16 LUFS).

Every voice in it is Caramel-2, generated with this repo's WebGPU engine:

- bf16 weights, 16 flow steps, Best of 4 per line, mastered and joined with 300 ms gaps, the same way the app's `renderConversation` does it
- run headless in Node through Dawn (the `webgpu` npm package, Chrome's WebGPU implementation), not in a browser tab

The model reads "Caramel two"; the video shows "Caramel-2". Spell numbers out in text Caramel-2 will speak: "Caramel-2" comes out as "Caramel D".

## Script

Mia is the female voice and Leo the male voice. Seeds are the requested batch seeds; Best of 4 picks the winner from `seed … seed + 3`.

| # | speaker | tone | line | seed → winner |
| --- | --- | --- | --- | --- |
| 1 | Mia | happy | Hi there! Did you hear? Caramel-2, the natural-sounding voice model, runs right in your browser now. | 838557 → 838558 |
| 2 | Leo | excited | Wait, really? No, I didn't! Tell me about it. | 284300 → 284300 |
| 3 | Mia | normal | It runs on your own GPU, through WebGPU. | 982635 → 982638 |
| 4 | Mia | excited | Nothing leaves your device. | 428175 → 428178 |
| 5 | Leo | thinking | So, no server at all? | 157652 → 157655 |
| 6 | Mia | happy | Nope. Download it once, and it just... talks. | 436508 → 436509 |
| 7 | Leo | excited | Okay, that's actually amazing. | 186816 → 186819 |

Takes were checked with Whisper (mlx-whisper, large-v3-turbo); lines that dropped or swapped a word were retaken with new seeds.

## Files

- `script.json`: the lines, tones, seeds and display text
- `page/index.html`: the animation, a page that draws any moment of the video with `seek(t)`. It uses the light-theme tokens from `src/lib/thread/ThreadApp.svelte` and the app's bubble, waveform, tone and pause styles
- `page/data.js`: line timings, waveform envelopes, levels and word timestamps for the page
- `../scripts/promo.ts` (`npm run promo`): renders the conversation audio
- `transcribe.py`, `prep.py`: Whisper word timestamps, then `page/data.js`
- `render.mjs`: renders the page frame by frame with Playwright's Chromium and encodes with ffmpeg

## Re-render

Needs the weights in `../weights` (as for the GPU tests), ffmpeg, Playwright's Chromium, and `mlx-whisper` for the word timings.

```bash
cd webgpu
npm run promo -- /tmp/promo                          # lineN.wav, conversation.wav, timeline.json
python3 -m venv /tmp/whisper && /tmp/whisper/bin/pip install mlx-whisper
/tmp/whisper/bin/python promo/transcribe.py /tmp/promo 7          # words.json
python3 promo/prep.py /tmp/promo promo/page/data.js 0.35 4.0      # audio starts at 0.35 s, 4 s end card
PROMO_AUDIO=/tmp/promo/conversation.wav PROMO_AUDIO_AT=0.35 node promo/render.mjs promo/page promo/caramel-2-webgpu-promo.mp4
```

`node promo/render.mjs promo/page <dir> --frames 0,5,12` writes stills instead, for checking a layout. To try other lines, put them in `script.json` (`text` is what the model reads, `display` what the video shows; leave out `seed` for a random one).

Caramel-2 is © Cloudy Softwares Inc., Apache 2.0; the end card credits Cloudy.
