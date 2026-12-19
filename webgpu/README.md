# Caramel-2 on WebGPU

A browser runtime for [Caramel-2](../README.md): the whole model runs on the GPU with hand-written WGSL kernels, and the CPU-side helpers (tokenizer, MLX-compatible RNG) are WebAssembly. The weights are the original files from [Hugging Face](https://huggingface.co/naklecha/caramel-2), downloaded once and cached in the browser.

It is a port of `caramel.py`'s single-take path with streaming playback (`CaramelEngine._patches` + `stream`), plus the file mastering. Best-of-4 candidate scoring is not ported.

## Run it

```bash
cd webgpu
npm install
npm run dev        # http://localhost:5173
npm run build      # static site in build/
```

Open it in a desktop browser with WebGPU (Chrome or Edge). Press **Load**: the first time it fetches 2.4 GB from Hugging Face (pinned revision `c9d3330b`) into the origin-private file system. After that it loads from disk in a few seconds.

Four weight formats, chosen in the UI. Int8 is the default. iPhones and iPads (any browser there) default to Balanced: Safari doesn't report RAM and caps a tab at about 1.5 GiB, where int8 barely fits. Where the browser reports little RAM (`navigator.deviceMemory`, Chromium: the nearest power of two in GiB) it is Balanced at 2 (roughly 2–3 GB devices) and Compact at 1 or less, and those devices make one take per line by default instead of the best of 4 (a note says so); 4 and up (e.g. a 6 GB Pixel 6a) keeps int8. The last format you loaded wins. The 4-bit/3-bit layers have no mobile fast path yet: on a Pixel 6a, Balanced takes ~1.5× and Compact ~4.5× as long as int8 per line, while on desktop all three run at about the same speed.

| | download | GPU memory | what you get |
| --- | ---: | ---: | --- |
| **Fast (`q8`)** | 1.5 GB | ~1.15 GB | 8-bit weights from [skhromov/caramel-2-int8](https://huggingface.co/skhromov/caramel-2-int8); near-original takes |
| **Balanced (`q4_k_m`)** | 1.1 GB | ~0.85 GB | mixed precision from [skhromov/caramel-2-q4_k_m](https://huggingface.co/skhromov/caramel-2-q4_k_m): `q8` flow/residual/last LM layers, `q4a`/`q3a` elsewhere, `q8` vocoder; close to int8 |
| **Compact (`q4_k_s`)** | 0.9 GB | ~0.6 GB | mixed precision from [skhromov/caramel-2-q4_k_s](https://huggingface.co/skhromov/caramel-2-q4_k_s): mostly `q4a`/`q3a`, `q8` vocoder; least memory, more drift |
| **Reference (`bf16`)** | 2.4 GB | ~2.0 GB | the original weights with f32 math, matching the MLX float32 reference |

GPU memory is what the loaded model holds on a desktop GPU with `shader-f16` (f16 vocoder for int8/bf16); generating adds ~70 MB. All quantised repos hold pre-quantised weights that load as stored (`scripts/export-int8.ts`, `npm run export:quant`). See the [quantization report](docs/quantization-report.md) for full benchmarks and recipes.

## How it maps to caramel.py

| caramel.py | here |
| --- | --- |
| `CaramelTokenizer` (HF `tokenizers` 0.22.2) | `wasm/` → the same Rust crate compiled to WASM, plus `text.ts` |
| `mx.random.seed` + `mx.random.normal(bf16)` | `wasm/src/rng.rs`: threefry2x32 + MLX's Metal `erfinv`, bit-exact |
| `TransformerStack`, `PatchEncoder`, `FlowEstimator`, FSQ, stop head | `model.ts` (programs) + `kernels.ts` (WGSL) |
| `_prepare_prefix` / `_patches` | `Generator.prefill`, `flowProgram`, `arProgram` |
| `CaramelVocoder.decode` (with streaming state) | `vocoder.ts` |
| `_guidance_schedule`, `RotaryTable`, `_sin_emb` | `math.ts` (float32 arithmetic step by step) |
| `_master_audio` | `master.ts` (without the ffmpeg Opus round trip) |

Everything on the GPU computes in f32. bf16 weights stay bf16 in memory and are unpacked in the shaders, so the weights are bit-identical to the checkpoint.

`src/lib/caramel/`:

- `gpu.ts`: device, buffers, uniform arena, and `Program`, a list of pre-built dispatches. One patch (stop head, 15 flow steps, AR step) is about 2,600 dispatches that are recorded once and replayed.
- `ops.ts`: op recorder (linear layers, attention, RoPE, norms, vocoder convolutions).
- `kernels.ts`: WGSL. The main linear kernels are a subgroup GEMV for one row and a register-tiled GEMM for 2+ rows (with split-K), each for bf16, f32, int8 and int4 weights.
- `hub.ts`: Hugging Face download and OPFS cache. `engine.ts` is the public API.

`src/lib/app/` is the UI-independent app layer on top: random takes and seed locking, tones (presets and custom descriptions), conversations (pasted scripts or line by line), the phrase library, WAV/MP3 export, and a mock engine (`?mock`) for working on UIs without a GPU. See its [README](src/lib/app/README.md).

## Snapshots

`reference/make_fixtures.py` runs the real MLX engine with hooks and writes everything the port has to reproduce into `fixtures/`:

```bash
npm run fixtures     # needs the Python setup from the top-level README
```

- `fixtures/rng.json`, `fixtures/tokenizer.json`: noise for several seeds and shapes, token ids for 20 prompts.
- `fixtures/{bf16,f32}/<case>.safetensors`: three lines (female/normal/16 steps, male/happy/pause/16 steps, female/7 steps like `stream()`). Each has:
  - token ids and noise
  - prefill outputs and the time-embedding table
  - every Euler step of patch 0
  - every patch, `lm_h`, `res_h` and stop flag of the take
  - single-module checks
  - the one-shot, streamed and mastered audio

`bf16` is the shipped engine unchanged. `f32` runs the same code with every tensor upcast, which is the same math as the WebGPU runtime, so it is the tight reference.

```bash
npm run test:cpu     # tokenizer, RNG, schedule, mastering
npm run test:gpu     # every kernel path, then the model vs the fixtures (needs ../weights)
npm run test:e2e     # real Chrome: download from HF, load, speak, check the take
```

Results on an M3 MacBook Air (WebGPU bf16 vs MLX f32):

| check | relative L2 error |
| --- | --- |
| token ids, noise (bit for bit), guidance weights | exact |
| vocoder on reference patches | 1–2 × 10⁻⁶ |
| prefill (both LMs) | 1–2 × 10⁻⁶ |
| teacher-forced patch / `lm_h` / `res_h`, every step | ≤ 4 × 10⁻⁶ / 10⁻⁷ / 5 × 10⁻⁷ |
| free-running take, final waveform | 3 × 10⁻⁶ to 1.3 × 10⁻⁵, same patch count and stop |
| mastering vs `_master_audio` (no Opus) | < 10⁻⁶ |

The free-running takes are the same audio as MLX in float32. MLX's own bf16 engine differs from its f32 run by 0.5–1.3 dB log-mel distance. Different seeds of the same line differ by 16–34 dB.

## int8 vs int4

`npm run drift` compares quantised takes with the references and writes WAVs to `generations/`:

| | per-step error (teacher-forced) | log-mel distance vs MLX f32 | ms/patch (GPU, 16 steps) |
| --- | --- | --- | --- |
| bf16 | ~10⁻⁶ | 0.00 dB | 259 |
| int8, group 64 | ~9 × 10⁻³ | 0.9–1.7 dB | 227 |
| int4, group 32 | ~0.2 | 5–10 dB | 209 |

The flow transformer runs 22 rows per step (11 tokens × cond/uncond), so it is bound by f32 FMA throughput rather than memory, and smaller weights barely speed it up. f16 math is no faster on Apple GPUs either (3.2 vs 3.05 TFLOPS measured). Uniform `q4` buys little speed at 20× the drift, so mixed-precision `q4_k_m` and `q4_k_s` keep flow/stop-critical layers at higher precision and compress the rest with asymmetric `q4a`/`q3a`.

Evaluation and tooling scripts (see [docs/quantization-report.md](docs/quantization-report.md) for full results):

- `npm run eval` — 8-case WebGPU evaluation (VRAM, teacher-forced component drift, DTW mel/spectral metrics)
- `npm run sensitivity` — per-component, projection-family, layer-band, and vocoder sensitivity sweeps
- `npm run export:quant` — export pre-quantised `q4_k_m` / `q4_k_s` `.safetensors` + `vocoder-q8` (`npm run verify:quant` checks they load bit-for-bit like on-the-fly quantisation)

## Speed

Chrome, M3 MacBook Air (fanless, so long runs throttle). Real time is 160 ms per patch.

| | ms per patch | first sound |
| --- | --- | --- |
| bf16, 16 steps | ~250 | ~1.0 s |
| bf16, 7 steps (like `stream()`) | ~115 | ~0.3 s |
| int8, 7 steps | ~105 | ~0.3 s |

MLX does about 170 and 85 ms per patch on the same machine, so this is about 1.4× slower than native. Most of the time goes to the flow transformer's linear layers, which run at about a third of the GPU's FMA peak. Subgroup-matrix ops (experimental in Chrome) are the obvious next step.

## Not ported

- Best-of-4 takes with candidate scoring.
- The Opus encode/decode "voice conditioning" in `_master_audio` (ffmpeg-specific; files here get the high-pass, presence EQ, −16 LUFS normalisation and limiter only).

## License

Caramel-2 is © Cloudy Softwares Inc., Apache 2.0. Keep `../LICENSE` and `../NOTICE` and credit [Cloudy](https://cloudy.so) when you share this.
