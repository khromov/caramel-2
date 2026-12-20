# Pixel 10 Pro (PowerVR): on-device work for PR #10

On-device work for PR #10 (`perf/powervr`) first stopped on 2026-12-20 at about 01:10 CET, with the Pixel 10 Pro at 14% battery and ThermalStatus 1. The phone round deferred from then (**round 2**) ran later the same day on a charged, cool phone: every item is done, and every identity check is byte-identical. Results are below.

This file records what was verified on the phone, how to run another round, ideas not implemented, and open questions.

## Setup for a phone round

- **Device:** Pixel 10 Pro, adb serial `<PIXEL_SERIAL>` (from `adb devices`). Imagination PowerVR D-Series (vendor `img-tec`, architecture `d-series`), Chrome 159.
- **The harness is not in git.** It is local to the machine it was built on, so expect to rebuild it elsewhere. What it does:
  1. Serve one tree at a time (main or the branch) with `vite dev --host 127.0.0.1 --port <PORT>`, checking which working directory is being served. Use the same port for both, so they share the origin and the OPFS weight cache.
  2. Bring Chrome to the front: `adb -s <PIXEL_SERIAL> shell am start -n com.android.chrome/com.google.android.apps.chrome.Main -a android.intent.action.VIEW -d about:blank`.
  3. Forward DevTools with `adb -s <PIXEL_SERIAL> forward tcp:<CDP_PORT> localabstract:chrome_devtools_remote`, and the server with `adb -s <PIXEL_SERIAL> reverse tcp:<PORT> tcp:<PORT>`.
  4. Drive Chrome with Playwright `chromium.connectOverCDP('http://127.0.0.1:<CDP_PORT>')`: open `http://localhost:<PORT>/dev/core` (not `/`, which auto-loads a model), and inject a script that does the following.
     - **Load:** `hub.loadEngine({ format, ...PerfOpts })`.
     - **Generate:** `engine.stream(...)` for the given text / voice / style / seed / steps / bestOf.
     - **Measure:** total time, prefill, loop, vocoder and scoring time, and `engine.memoryStats()`.
     - **Capture:** each candidate's latents and audio (it hooks `vstream.begin` / `vstream.decode`), with a SHA-256 of the audio.
  5. Run jobs back to back with 30 s cool-downs. Log the GPU clock (`/sys/class/devfreq/*gpu*/cur_freq`, readable over adb shell) and `dumpsys thermalservice`. Compare captures byte for byte; compute DTW-mel with `tests/audio-metrics.ts`.
- **Gate every job** on the battery (≥ 30%; pause to recharge below 40%) and on ThermalStatus 0 (wait it out otherwise). Under load the phone can discharge faster than USB charges it.
- **Stop the clock logger's children too.** Killing a wrapper script that runs `adb shell '… while true; do cat …; sleep 0.1; done'` leaves the adb loop running. In round 2, up to three stray loggers ran during the timing rounds, for main and the branch alike.
- **Don't edit `src/`** while a job drives the dev server: Vite's hot reload resets the page.
- **Afterwards:** close the tabs, stop Vite, and remove the forward and reverse.

## Round 2 results (2026-12-20)

Main `0d5eb0c` vs this branch `8b60577`, standard line ("Hey, um... I'm Caramel. This is actually my voice.", seed 697, 7 steps) unless noted. ThermalStatus 0 before and after every timed run, GPU clock cap at its 1094 MHz maximum throughout, battery 93–100% on AC.

### Identity
| Check | Result |
|---|---|
| bf16 (Tier A), main vs branch, best of 4 | byte-identical: all 4 candidates' latents and audio, in 3 main/branch pairs (one dedicated, one per timing round) |
| bf16, best of 1 | byte-identical audio in both timing rounds (best of 1 captures audio only) |
| Q4_K_S Tier V, branch vs main `q8Mode: 'baseline'`, "Hi there." at best of 4 | byte-identical, every candidate |
| attnSmall full take: int8 best of 4, branch with attnSmall on vs off | byte-identical, every candidate |
| Determinism: round 1 vs round 2, 4 formats × both sides × best of 4 and 1 | 16 / 16 identical |

### attnSmall on the final code
`attnPvWGSL()` against `attnPvWGSL(T)`, dispatched as `Ops.attention` dispatches them, plus the whole `Ops.attention` with attnSmall on and off. **0 differing f32 values in 31 cases.** They cover every real self-attention shape without a KV cache: the flow decoder at L = S = 11 with B = 2, 4, 6 and 8, its pruned last layer (L = 4 of S = 11), the encoder at L = S = 5 with B = 1–4, and its pruned last layer (L = 1). The cases also include score scales 0.01 and 30, and synthetic S = 1–32 boundaries, including 17 and 32.

As a control, the small kernel with a sequential exp sum differs from the normal kernel in every case with S ≥ 3, so the check does detect a change in summation order. Per dispatch, the small variant is 1.2–2.9× faster (flow, best of 4: 1.2 → 0.5 ms).

### Timing (seconds, round 1 / round 2)
| Format | Best of 4: main | branch | speed-up | Best of 1: main | branch | speed-up |
|---|---:|---:|---:|---:|---:|---:|
| int8 | 157.5 / 158.0 | 58.0 / 58.2 | 2.72× | 35.7 / 35.6 | 12.7 / 12.7 | 2.81× |
| Q4_K_M | 115.7 / 116.5 | 52.6 / 52.8 | 2.20× | 32.7 / 33.2 | 12.5 / 12.1 | 2.68× |
| Q4_K_S | 58.4 / 57.9 | 48.2 / 48.2 | 1.21× | 14.9 / 14.9 | 13.5 / 13.8 | 1.09× |
| bf16 | 321.8 / 317.7 | 53.8 / 53.0 | 5.99× | 90.3 / 89.7 | 16.6 / 16.9 | 5.37× |

- The sampling loop holds nearly all the gain. At best of 4:

  | Format | loop, main → branch |
  |---|---|
  | int8 | 153.0 → 53.2 s |
  | Q4_K_M | 107.5 → 48.0 s |
  | Q4_K_S | 49.4 → 43.6 s |
  | bf16 | 314.5 → 49.2 s |

- The mixed formats' q8 vocoder runs about twice as fast: 7.7–7.9 → 3.8–3.9 s.
- Prefill and scoring stay under 1.4 s on both sides.

### Memory (`memoryStats()`, MB, main → branch)
| Format | Load, live = peak | After best of 4: live / peak | After best of 1: live / peak |
|---|---|---|---|
| int8 | 1133.7 → same | 1184.7 / 1187.1 → 1185.3 / 1187.8 | 1147.4 / 1149.8 → 1148.5 / 1150.9 |
| Q4_K_M | 838.0 → same | 889.5 / 891.9 → 890.9 / 893.4 | 852.2 / 854.7 → 852.8 / 855.2 |
| Q4_K_S | 595.8 → same | 647.4 / 649.9 → 648.7 / 651.2 | same |
| bf16 | 2012.4 → same | same | same |

### Load time (seconds, median of 7 per side)
The 7 samples per side are 3 dedicated interleaved loads plus the 4 warm-up loads of the timing rounds.

| Format | main → branch |
|---|---|
| int8 | 7.5 → 8.1 |
| Q4_K_M | 5.6 → 6.2 |
| Q4_K_S | 5.1 → 5.3 |
| bf16 | 9.6 → 9.2 |

int8 and Q4_K_M keep the flow decoder in q8. Its pre-quantised weights are tile-interleaved on the CPU at load for the direct kernel, which most likely accounts for their +0.6 s. Q4_K_S's q4a decoder was already re-laid out on main.

### Per-program GPU time per patch (branch, program replay)
| | flow | AR | vocoder (8-frame chunk) |
|---|---|---|---|
| bf16, best of 4 | 1293 ms | 154 ms | 67 ms |
| bf16, best of 1 | 449 ms | 122 ms | 66 ms |
| Q4_K_S, best of 4 | 1076 ms | 187 ms | 71 ms |
| Q4_K_S, best of 1 | 359 ms | 112 ms | 70 ms |

In the flow program, gate_up, down, qkv and o_proj take 82–89% of the GPU time; gate_up alone takes about 40%. `attn_pv_small` is about 32 ms per patch at best of 4.

## Verified before round 2

- **Tier V, q8 at M > 4 in f32 instead of f16.**
  - **Equivalence, merged tree:** the branch is byte-identical on the phone to main's own `q8Mode: 'baseline'` path, every candidate's latents and audio:
    - standard line at best of 1: int8, Q4_K_M, Q4_K_S;
    - "Hi there." at best of 4: int8, Q4_K_M (and Q4_K_S in round 2).
  - **Kernel error vs main** on real weights: rel-L2 about 9e-4, which is f16 rounding.
  - **Sound tests**, on the pre-merge branch: 20 lines × int8 / Q4_K_M / Q4_K_S at best of 1, and the 3 fixture lines at best of 4. They carry over, because all 24 eval-line takes at best of 1 are byte-identical before and after the merge.
- **Tier A on the phone:** bf16 at best of 1 on the merged tree; lab old-vs-new bitwise per layer (bf16; q8 at M = 4).

## Listening pairs

132 WAV files (16-bit, 48 kHz) with `manifest.json`, kept locally (not in the repo). They are main-vs-branch pairs at the same seed, from the phone:
- int8, Q4_K_M and Q4_K_S at best of 1 on the 8 eval lines and the 12-take listening set;
- the best-of-4 winners for int8 and Q4_K_M on the 3 fixture lines.

**Missing:**
- Q4_K_S at best of 4;
- the listening set at 16 steps;
- bf16, which is not needed: its takes are byte-identical.

## Still open on the phone (optional)

- Teacher-forced metrics measured on the phone (they need a fixture loader in the in-page script; only the Mac proxy exists).
- Best of 4 on more lines; the listening set at its 16 steps (it was run at the app default of 7).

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

## Decisions and open questions

1. **Split-K scratch on PowerVR: accepted (2026-12-20).** The q8 Tier V path uses `Ops.tileShape`'s split-K, which is what makes it byte-identical to main's `q8Mode: 'baseline'`. `q1TiledF16WGSL` used its own split rule. The difference:
   - prefill `o_proj` / `down_proj` / `fusion` at M = 5..32 text ids now split three ways where `q1TiledF16WGSL` did not split;
   - the pruned flow layer's `down` splits five ways instead of two.

   So the shared partial-sum buffer grows. Measured on the Mac with q8Direct forced (int8; load-time memory unchanged):

   | Prompt text ids | Best of 4: live after the line / peak | Best of 1: live / peak | Part buffer, main → branch |
   |---|---|---|---|
   | ≤ 26 (e.g. the standard line, 20) | +0.63 / +0.63 MiB | +1.04 / ≤ +1.0 MiB | 65,536 → 163,840 floats (best of 4) |
   | 27–32 | **+1.88 / +1.88 MiB** | +1.04 / +1.0 MiB | 65,536 → 327,680 floats |
   | ≥ 33 | +0.63 / +0.63 MiB | +0.18 / +0.18 MiB | |

   The phone agrees: at 20 ids, int8 +0.6 MB and Q4_K_M +1.4 MB after a best-of-4 line; at best of 1, at most +1.1 MB. Up to about 1.9 MiB on PowerVR was accepted.
2. **Defaults per format on PowerVR.** After this PR, best of 4 on the standard line takes int8 58.1 s, Q4_K_M 52.7 s and Q4_K_S 48.2 s. int8 (the default here: Chrome reports `deviceMemory` 8) is now close to the smaller formats.
3. **Q4_K_S `s2_lighthouse`, seed 2026, runs to the patch cap** on both main and the branch: a pre-existing Q4_K_S issue.
4. **The Mac teacher-forced int8 prefill error: accepted after listening (2026-12-20).** It is +3.9% relative (0.0087 → 0.0090) with q8Direct forced on Metal, above the ~2% guide. Almost all of it is one fixture, `male_happy_pause` (+10%; the other two are within ±1%). Its free-run DTW-mel against MLX f32 improves (2.33 → 1.61 dB), and the phone's main and branch takes both sound fine. On the phone the path is byte-identical to main's own `q8Mode: 'baseline'`.
