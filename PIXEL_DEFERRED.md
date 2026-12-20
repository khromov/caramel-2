# Pixel 10 Pro (PowerVR): work deferred from PR #10

On-device work for PR #10 (`perf/powervr`) stopped on 2026-12-20 at about 01:10 CET. The Pixel 10 Pro was at 14% battery and discharging faster than it charged over USB, and it had been at ThermalStatus 1 (light) since about 00:20. The review round that followed was Mac- and CI-only.

This file lists what is not finished on the phone, ideas not implemented, and open questions.

## Setup for the next phone round

- **Device:** Pixel 10 Pro, adb serial `<PIXEL_SERIAL>` (from `adb devices`). Imagination PowerVR D-Series (vendor `img-tec`, architecture `d-series`), Chrome 159.
- **The harness is not in git.** It lived in this session's scratch (`/private/tmp/claude-501/s/…/mobile-perf/pvr/harness/`), which is local to one machine and session, so expect to rebuild it. What it did:
  1. Serve one tree at a time (main or the branch) with `vite dev --host 127.0.0.1 --port <PORT>`, checking which working directory is being served. Use the same port for both, so they share the origin and the OPFS weight cache.
  2. Bring Chrome to the front: `adb -s <PIXEL_SERIAL> shell am start -n com.android.chrome/com.google.android.apps.chrome.Main -a android.intent.action.VIEW -d about:blank`.
  3. Forward DevTools with `adb -s <PIXEL_SERIAL> forward tcp:<CDP_PORT> localabstract:chrome_devtools_remote`, and the server with `adb -s <PIXEL_SERIAL> reverse tcp:<PORT> tcp:<PORT>`.
  4. Drive Chrome with Playwright `chromium.connectOverCDP('http://127.0.0.1:<CDP_PORT>')`: open `http://localhost:<PORT>/dev/core` (not `/`, which auto-loads a model), and inject a script that does the following.
     - **Load:** `hub.loadEngine({ format, ...PerfOpts })`.
     - **Generate:** `engine.stream(...)` for the given text / voice / style / seed / steps / bestOf.
     - **Measure:** total time, prefill, loop, vocoder and scoring time, and `engine.memoryStats()`.
     - **Capture:** each candidate's latents and audio (it hooks `vstream.begin` / `vstream.decode`), with a SHA-256 of the audio.
  5. Run jobs back to back with 30 s cool-downs. Log the GPU clock (`/sys/class/devfreq/*gpu*/cur_freq`, readable over adb shell) and `dumpsys thermalservice`. Compare captures byte for byte; compute DTW-mel with `tests/audio-metrics.ts`.
- **Don't edit `src/`** while a job drives the dev server: Vite's hot reload resets the page.
- **Afterwards:** close the tabs, stop Vite, and remove the forward and reverse.

## Next phone round (cool phone, ThermalStatus 0, charged above 50%)

1. **Timing A/B, merged tree vs main `0d5eb0c`.** So far only round 1 at best of 4 for int8 (161.67 → 57.51 s) and Q4_K_M (118.85 → 52.64 s): one timed run each, at ThermalStatus 1, GPU clock at its 1094 MHz maximum, battery low and falling. To do: two interleaved rounds (one warm-up plus one timed run per side per round) for all four formats at best of 4 and best of 1, with clocks, `memoryStats()` and load time. Earlier rounds measured a pre-merge build, so they are not usable.
2. **bf16 byte-identity on the merged tree at best of 4** (best of 1 is done and identical). bf16 is Tier A, so every candidate's latents and audio must match main.
3. **attnSmall bitwise recheck on the final code.** `attnPvWGSL(T)` now emits the same WGSL text, character for character (pinned by SHA-256 in `cpu.spec.ts`), as the `attnPvSmallWGSL(T)` that was checked bitwise on the phone. So this is expected to be a formality: per-dispatch old-vs-new on the flow (11 keys, B = 8 and 2) and encoder (5 keys) shapes, plus one full take.
4. **Per-program GPU breakdown for bf16 and Q4_K_S on the final code** (int8 and Q4_K_M are done). Replay the recorded flow, AR and vocoder programs with timestamp queries. On this GPU, the pass timestamps inside a full run under-count; program replays match wall time.
5. **Load time:** an interleaved series per format. Single samples show int8 at about +1 s, from the CPU tile repack of the flow decoder's 200 MB; Q4_K_M is unchanged.
6. **Optional:**
   - teacher-forced metrics on the phone (they need a fixture loader in the in-page script; only the Mac proxy exists);
   - best of 4 on more lines;
   - the listening set at its 16 steps (it was run at the app default of 7).

## Status of what was verified

- **Tier V, q8 at M > 4 in f32 instead of f16.**
  - **Equivalence, merged tree:** the branch is byte-identical on the phone to main's own `q8Mode: 'baseline'` path, every candidate's latents and audio:
    - standard line at best of 1: int8, Q4_K_M, Q4_K_S;
    - "Hi there." at best of 4: int8, Q4_K_M.
  - **Kernel error vs main** on real weights: rel-L2 about 9e-4, which is f16 rounding.
  - **Sound tests**, on the pre-merge branch: 20 lines × int8 / Q4_K_M / Q4_K_S at best of 1, and the 3 fixture lines at best of 4. They carry over, because all 24 eval-line takes at best of 1 are byte-identical before and after the merge.
- **Tier A on the phone:**
  - bf16 at best of 1 on the merged tree;
  - lab old-vs-new bitwise per layer (bf16; q8 at M = 4);
  - attnSmall bitwise on 8 shapes.

## Listening pairs

132 WAV files (16-bit, 48 kHz) with `manifest.json` are in the session scratch, `…/mobile-perf/pvr/listen/` (local, session-only; hand them on before the scratch is cleared). They are main-vs-branch pairs at the same seed, from the phone:
- int8, Q4_K_M and Q4_K_S at best of 1 on the 8 eval lines and the 12-take listening set;
- the best-of-4 winners for int8 and Q4_K_M on the 3 fixture lines.

**Missing:**
- Q4_K_S at best of 4;
- the listening set at 16 steps;
- bf16, which is not needed: its takes are byte-identical.

## Ideas not implemented

- **The subgroup-shuffle M = 1 GEMV / rmsnorm.** It would reproduce `linearWGSL`'s 32-lane tree with `subgroupShuffleXor`. Skipped: PowerVR reports subgroups of 32–128, and the lane mapping and actual subgroup size are unverified. The estimate is −1…−1.5 s per best-of-1 line.
- **Low-bit (q4a / q3a) tile retuning for PowerVR.** Single lab runs gave 0.7–1.36× per layer, within noise. It needs repeated A/B runs; at most −1…−3 s for Q4_K_S.
- **attn_pv for cached attention** (the AR stacks and the cached prefill, with hundreds of keys). The small-row variant covers only self-attention over ≤ 32 keys without a cache. About 15 ms per patch on PowerVR.
- **Vocoder `v3DirectF16WGSL` tile shape for small M** (up0 at 8 frames: 1.37×; in1: 1.67×), about −0.1…−0.2 s per best-of-4 line.
- **attn_scores, rmsnorm, rope and silu_mul:** about 80 ms per patch in the flow together. No candidates yet.
- **These options on other GPUs.** Only PowerVR D-Series is measured. Mac: bf16Direct 0.83–1.02× at M = 22 / 88 and 2.3–2.8× at M = 4. The iOS agent reuses `directLinearWGSL` for Safari.
- **Other PowerVR generations** (BXM, Rogue). `bf16Direct` and `q8Direct` default on for vendor `img-tec`.
  - Their Tier A parts are explicit `fma` chains in the order `tiledWGSL` uses, so the bits match on any GPU that evaluates WGSL `fma` and f32 multiplies as IEEE operations.
  - Their Tier V part is main's own f32 path.
  - The speed is unmeasured.
  - `attnSmall` defaults on only for architecture `d-series`. Its tree is plain f32 adds, which a compiler may reassociate (Metal does), so elsewhere it would give last-bit differences: accepted under Tier V, but unmeasured.

## Open questions

1. **Split-K scratch on PowerVR grows.** The q8 Tier V path uses `Ops.tileShape`'s split-K, which is what makes it byte-identical to main's `q8Mode: 'baseline'`. `q1TiledF16WGSL` used its own split rule. The difference:
   - prefill `o_proj` / `down_proj` / `fusion` at M = 5..32 text ids now split three ways where `q1TiledF16WGSL` did not split;
   - the pruned flow layer's `down` splits five ways instead of two.

   So the shared partial-sum buffer grows. Measured on the Mac with q8Direct forced (int8; load-time memory unchanged):

   | Prompt text ids | Best of 4: live after the line / peak | Best of 1: live / peak | Part buffer, main → branch |
   |---|---|---|---|
   | ≤ 26 (e.g. the standard line, 20) | +0.63 / +0.63 MiB | +1.04 / ≤ +1.0 MiB | 65,536 → 163,840 floats (best of 4) |
   | 27–32 | **+1.88 / +1.88 MiB** | +1.04 / +1.0 MiB | 65,536 → 327,680 floats |
   | ≥ 33 | +0.63 / +0.63 MiB | +0.18 / +0.18 MiB | |

   The phone agrees at 20 ids: +0.6 MB at best of 4 (int8 1184.7 → 1185.3 MB; Q4_K_M +1.4 MB). Keeping `tileShape` is deliberate. Is up to about 1.9 MiB on PowerVR acceptable?
2. **Defaults per format on PowerVR.** After this PR, best of 4 on the standard line takes int8 57.5 s, Q4_K_M 52.6 s and Q4_K_S about 50 s (an earlier build), so int8 (the default on this 8 GB phone) is close to the smaller formats.
3. **Q4_K_S `s2_lighthouse`, seed 2026, runs to the patch cap** on both main and the branch: a pre-existing Q4_K_S issue.
4. **The Mac teacher-forced int8 prefill error** is +3.9% relative (0.0087 → 0.0090) with q8Direct forced on Metal, above the ~2% guide; one of three fixtures accounts for most of it. On the phone the path is byte-identical to main's own `q8Mode: 'baseline'`.
