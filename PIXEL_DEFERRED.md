# Pixel 10 Pro (PowerVR): work deferred from PR #10

On-device work for PR #10 (`perf/powervr`) stopped on 2026-12-20 at about 01:10 CET. The Pixel 10 Pro was at 14% battery and discharging faster than it charged over USB, and it had been at ThermalStatus 1 (light) since about 00:20. This file lists what is not finished, with the status of each item and the command to resume it.

- **Device:** Pixel 10 Pro, adb serial `56231FDCH003US`, Imagination PowerVR D-Series (vendor `img-tec`), Chrome 159.
- **Harness:** `/private/tmp/claude-501/s/181027755255/scratchpad/mobile-perf/pvr/harness/` (scratch, outside git). Results are in `../results/`.
- **Rules:**
  - pass `-s 56231FDCH003US` to every adb command;
  - use host ports 9224 (DevTools) and 4175 (Vite);
  - wrap Mac-GPU-heavy commands in the `scratchpad/mac-gpu.lock` mkdir lock;
  - serve the main and branch trees one at a time on the same port, so they share the origin and the OPFS cache.
- **Trees:** `.worktrees/pvr` is the branch. `.worktrees/pvr-base` is main, detached at `0d5eb0c`.
- **Setup before any resume:** `cd <harness> && ./chrome-up.sh && ./serve.sh branch` (or `base`).
- **Afterwards:** close tabs with `node closetabs.mjs`, stop the Vite server on port 4175, and remove the forward (`adb -s 56231FDCH003US forward --remove tcp:9224`) and the reverse (`adb -s 56231FDCH003US reverse --remove tcp:4175`).

## 1. Unfinished validations

| Item | Status | What is left | Resume |
|---|---|---|---|
| **Timing A/B, merged tree vs main `0d5eb0c`** | Round 1 at best of 4 only, for int8 (161.67 → 57.51 s) and Q4_K_M (118.85 → 52.64 s). One timed run each, at ThermalStatus 1 with the GPU clock at its 1094 MHz maximum (mean 1088–1092 MHz) and the battery low and falling. Earlier rounds measured a pre-merge build that has since been replaced, so they are not usable. | Two interleaved rounds for all four formats at best of 4 and best of 1, on a cool phone (ThermalStatus 0) charged above 50%. | `./runq.sh resume 30 ../jobs-resume-ab.txt`, then `python3 abmd.py abz freq-resume.log` for the PR tables (timings with spread and clocks, memory, load time). |
| **bf16 full takes byte-identical to main, merged tree** | Best of 1 is done: the merged branch's take of the standard line is identical to main's take, captured from `195dc8e`. #9 is documented as bit-identical. Best of 4 is not done. | bf16 at best of 4 on both sides, compared. | `./runq.sh resumeid 20 ../jobs-resume-id.txt && /Users/k/Documents/GitHub/caramel-2/webgpu/node_modules/.bin/tsx compare.mts ../results idz-main idz-pvr bf16` |
| **Tier A identity of Q4_K_M / Q4_K_S / int8 at M ≤ 4** | These formats carry the Tier V q8 change, so their takes differ from main by design. The Tier A parts are covered by: the lab (bitwise per layer); the equivalence below; CI and the Mac `linear.spec` bitwise cases. | Nothing more is needed unless a reviewer wants it. | — |
| **Tier V: equivalence to main's `q8Mode: 'baseline'`** | Done on the merged tree. These takes are byte-identical, every candidate's latents and audio: <br>• standard line, best of 1: int8, Q4_K_M, Q4_K_S; <br>• "Hi there.", best of 4: int8, Q4_K_M. | — | `jobs-post.txt` (tags `eqvm*`) |
| **Tier V: sound tests** | Done on the pre-merge branch: <br>• the 8 eval lines plus the 12-take listening set at best of 1, for int8, Q4_K_M and Q4_K_S; <br>• the 3 fixture lines at best of 4, for int8 and Q4_K_M. <br>All 24 takes of the eval lines at best of 1 are byte-identical between the pre- and post-merge branch, so the results carry over. | Optional: best of 4 on more lines. The listening set ran at the app default of 7 steps, not the 16 in `listen/sentences.json`, to save phone time. | `node drive.mjs --mode run --lines ../lines-b1.json --formats <fmt> --bestOf 1 --tag <tag>` (also `../lines-b4.json --bestOf 4`). Analyse with `npx tsx ../analyze-val.mts`, run from a `webgpu/` dir. |
| **Tier V: teacher-forced metrics on the phone** | Not done; only the Mac proxy exists (`eval.ts --fast --perf '{"q8Direct":true}'`). The fixtures load from files in node, and the phone harness has no path for them. | Needs a fixture loader in the in-page harness. | — |
| **Load time** | Single samples only. <br>• int8: main 8.8 and 11.3 s; branch 9.6 and 9.3 s; branch without q8Direct 8.4 and 8.5 s. <br>• Q4_K_M: 6.7 vs 6.7 s. <br>The flow decoder's CPU tile repack costs up to about 1 s for int8 (200 MB). | A clean interleaved series per format (it comes with the A/B above). | as for the A/B |
| **Per-program GPU breakdown for the final kernels** | Done for int8 and Q4_K_M on the final code: flow 1031 / 1008 ms and AR 204 / 201 ms per patch at best of 4. The bf16 and Q4_K_S numbers are from a slightly earlier build (bf16Direct the same, attnSmall missing). | Rerun `--mode kernels` for bf16 and Q4_K_S at best of 4 and best of 1. | `node drive.mjs --mode kernels --formats bf16,q4_k_s --bestOf 4 --ts --reps 3 --tag kfinal` |

## 2. Listening pairs

132 WAV files (16-bit, 48 kHz) with `manifest.json` are in `/private/tmp/claude-501/s/181027755255/scratchpad/mobile-perf/pvr/listen/`. They are main-vs-branch pairs at the same seed, generated on the phone:
- int8, Q4_K_M and Q4_K_S at best of 1: the 8 eval lines and the 12 listening takes (20 pairs per format);
- the best-of-4 winners for int8 and Q4_K_M on the 3 fixture lines.

**Missing:**
- bf16 pairs: not needed. bf16 is Tier A and byte-identical, so the pairs would be the same file twice.
- Q4_K_S at best of 4: not run.
- Listening-set takes at 16 steps: run at 7 (see above).

## 3. Ideas not implemented

- **The subgroup-shuffle M = 1 GEMV / rmsnorm.** It would reproduce `linearWGSL`'s 32-lane tree with `subgroupShuffleXor`. Skipped: PowerVR reports subgroups of 32–128, and both PR #5's consecutive-lane assumption and the subgroup size actually used are unverified there. The estimate is −1…−1.5 s per best-of-1 line.
- **Low-bit (q4a / q3a) tile retuning for PowerVR.** Single lab runs gave 0.7–1.36× per layer, within the ±15–20% noise of single runs. It needs repeated A/B runs and would be worth −1…−3 s at most for Q4_K_S.
- **attn_pv for rows with a KV cache** (the AR stacks, hundreds of keys). attnSmall covers only ≤ 32 keys without a cache. A Tier A version would have to reproduce the 128-lane tree with per-lane strided partial sums. That is small on PowerVR (AR attention is about 15 ms per patch).
- **Vocoder `v3DirectF16WGSL` tile shape for small M** (up0 at 8 frames: 1.37×; in1: 1.67×), about −0.1…−0.2 s per best-of-4 line. The current vocoder kernel would need its own bitwise check on PowerVR, because its f16 arithmetic is compiler-dependent there.
- **attn_scores, rmsnorm, rope and silu_mul** together take about 80 ms per patch in the flow. No candidates are worked out.
- **bf16Direct, q8Direct and attnSmall on other GPUs.** Only PowerVR is measured. Mac: bf16Direct 0.83–1.02× at M = 22 / 88, 2.3–2.8× at M = 4; attnSmall is not bitwise there. The iOS agent reuses `directLinearWGSL` for Safari.
- **Other PowerVR generations** (BXM / Rogue in other phones). The defaults key on vendor `img-tec`. The Tier A parts give the same bits on any IEEE GPU, and the Tier V part runs main's own f32 path, but the speed there is unmeasured.

## 4. Open questions

1. **Split-K scratch on PowerVR is slightly larger.** At best of 4, live memory after a line grows by 0.6 MB for int8 (1184.7 → 1185.3 MB) and 1.4 MB for Q4_K_M (889.5 → 890.9 MB); peak grows by the same amount. Load-time live and peak are unchanged. The cause is that the q8 Tier V path uses `Ops.tileShape`'s split-K, which splits the pruned flow layer's `down` five ways, where `q1TiledF16WGSL` split it two ways, and the shared partial-sum buffer grows to fit. Using `Ops.q1Shape`-style splits for this path would keep main's scratch size, but it would change the Tier V numerics, so it needs the phone validation again. Is this small increase acceptable, or should the split rule change?
2. **Defaults per format on PowerVR.** After this PR, best of 4 on the standard line takes int8 57.5 s, Q4_K_M 52.6 s and Q4_K_S about 50 s (an earlier build of this branch), so int8 (the current default on this 8 GB phone) is close to the smaller formats. No change was made.
3. **Q4_K_S `s2_lighthouse`, seed 2026, runs to the patch cap** on both main and the branch. This is a pre-existing Q4_K_S quality issue, not this PR's.
4. **The Mac teacher-forced int8 prefill error** is +3.9% relative (0.0087 → 0.0090) with q8Direct forced on Metal, above the ~2% guide; one of the three fixtures accounts for most of it. On the phone the same path is byte-identical to main's own `q8Mode: 'baseline'`, so it is the f32 path main already ships for f16-less GPUs. Does that settle it?
