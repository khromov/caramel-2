# Caramel-2 Mixed-Precision Quantization Report

## Status and caveats (2026-12-19, after review)

- **Shipped formats**: int8 (`q8`), `q4_k_m` and `q4_k_s`, plus the `bf16` original. Uniform `q4` is no longer offered by the app or `caramel.py --quant`; it stays in the eval scripts as a baseline.
- **Published weights**: [`skhromov/caramel-2-q4_k_m`](https://huggingface.co/skhromov/caramel-2-q4_k_m) (`0904ea14`) and [`skhromov/caramel-2-q4_k_s`](https://huggingface.co/skhromov/caramel-2-q4_k_s) (`f0be5f4e`). `hub.ts` loads them as stored: 1.12 GB / 0.88 GB downloads instead of the 2.4 GB original.
- **Default format**: int8, unless `navigator.deviceMemory` (nearest power of two in GiB, capped at 8) reports 2 (`q4_k_m`) or 1 or less (`q4_k_s`); 4 and up (e.g. a 6 GB Pixel 6a) stays int8. A format the user loaded before wins.
- **Mobile speed**: on a Pixel 6a (7 steps, best of 4, same seed) one 4.16 s line takes 26 s in `q8`, 39 s in `q4_k_m` and 117 s in `q4_k_s`. PR #2's phone fast paths (sdot int8 matmuls, f16 vocoder) do not cover `q4a`/`q3a` or the `q8` vocoder yet; on desktop (M3) the three formats run at about the same speed.
- **After merging the safe perf stack (PR #2)** the `bf16` and `q8` formats use an f16 vocoder (87 MiB instead of 174.5 MiB f32) on GPUs with `shader-f16`. GPU memory once loaded (M3): `bf16` 1936 MiB, `q8` 1097 MiB, `q4_k_m` 815 MiB, `q4_k_s` 584 MiB. The tables below were measured before that merge.
- **Tuned vs held-out cases**: the presets were tuned on the 3 fixture cases, so the "Fixture DTW" rows are in-sample. Split of the 8-case free-run DTW mel vs WebGPU `bf16` (recomputed from the saved WAVs):

  | | 3 tuning cases | 5 held-out cases | all 8 |
  | --- | ---: | ---: | ---: |
  | `q8` | 1.23 | 6.00 | 4.21 |
  | `q4_k_m` | 2.78 | 6.32 | 4.99 |
  | `q4_k_s` | 6.77 | 9.40 | 8.42 |
  | `q4` | 5.04 | 8.46 | 7.18 |

  The held-out cases are harder for every format; `q4_k_m` stays close to `q8` on them.
- **Free-run DTW measures drift, not only damage**: the same `bf16` weights on MLX vs WebGPU are already 3.83 dB apart on a 12-take listening set (6 new sentences × 2 seeds), where `q8` scores 5.19, `q4_k_m` 6.13 and `q4_k_s` 8.69 dB. In blind listening both mixed presets sounded good; uniform `q4` had audible artifacts. Teacher-forced rel-L2 is the steadier signal. The single-case sensitivity rankings in §3 (`dtwMelDb / MiB saved`, with the absolute drift) are noisy and should be read as hints.
- **`verify-quant` checks the export/load path only**: export and on-the-fly loading run the same GPU quantize kernel, so `max |diff| = 0` shows the files round-trip exactly, not that the quantization is right (that is covered by the CPU/GPU kernel tests against an independent CPU reference).
- **Raw data**: `generations/baseline/report.json` only holds the `q4_k_m`/`q4_k_s` run (a later subset run overwrote it). The `bf16`/`q8`/`q4` DTW figures reproduce from the saved WAVs; their VRAM and teacher-forced figures do not have raw output behind them.

## 1. Executive Summary & Headline Comparison

Uniform 4-bit symmetric quantization (`q4`, `G=32`) trims Caramel-2 weights from `1987.6 MiB` (`bf16`) to `755.6 MiB`, but degrades generation severely (`13.35 dB` 8-case mel distance, `5.04 dB` fixture DTW vs MLX `f32`) because sensitive flow-matching, residual-AR, and small projection layers amplify quantization noise across autoregressive and Euler steps.

Guided by layer/projection/component sensitivity sweeps, we introduced two compact asymmetric WGSL formats (`q4a` and `q3a` with `2×f16` packed `(scale, min)` metadata) and two mixed-precision presets:

- **`q4_k_m` (Balanced)**: `779.1 MiB` total weights (`815.3 MiB` live VRAM, `879.8 MiB` inference peak — **57.9% inference peak reduction** vs `bf16` and **29.5% lower peak** than `q8`). Matches `q8` flow fidelity (`8.55e-3` median rel-L2), keeps `4.99 dB` 8-case DTW mel (`2.78 dB` fixture DTW vs MLX `f32`, compared to `5.04 dB` for uniform `q4`), and preserves `100.0%` stop-head accuracy.
- **`q4_k_s` (Compact)**: `547.7 MiB` total weights (`583.9 MiB` live VRAM, `648.4 MiB` inference peak — **68.9% inference peak reduction** vs `bf16` and **24.3% lower peak** than uniform `q4`). Trades additional acoustic drift (`8.42 dB` 8-case DTW, `6.77 dB` fixture DTW vs MLX `f32`) to fit comfortably inside constrained browser GPU budgets (~650 MiB total peak).

> [!NOTE]
> **Measurement Methodology & Thermal Throttling**: Wall-clock latency (`ms/patch`) on a fanless M3 MacBook Air varies substantially across long sweeps due to thermal throttling. Consequently, **deterministic metrics** — exact GPU VRAM (`liveBytes` / `peakBytes`), pre-quantized checkpoint byte sizes, teacher-forced component rel-L2, Sakoe-Chiba DTW mel distance, STFT spectral convergence, and patch/stop drift — are the primary evaluation criteria throughout this study.

### Headline 5-Format Evaluation (8 Cases, WebGPU)

| Metric | `bf16` | `q8` | `q4` (sym G=32) | `q4_k_m` | `q4_k_s` |
| --- | ---: | ---: | ---: | ---: | ---: |
| **Acoustic Weights (MiB)** | 1813.1 | 973.1 | 581.1 | 732.5 | 501.1 |
| **Vocoder Weights (MiB)** | 174.5 (`f32`) | 174.5 (`f32`) | 174.5 (`f32`) | 46.6 (`q8`) | 46.6 (`q8`) |
| **Total Weights (MiB)** | 1987.6 | 1147.6 | 755.6 | **779.1** | **547.7** |
| **Live VRAM (MiB)** | 2023.5 | 1183.7 | 791.7 | **815.3** | **583.9** |
| **Infer Peak VRAM (MiB)** | 2088.0 | 1248.0 | 856.0 | **879.8** | **648.4** |
| **Flow Med rel-L2** | `7.21e-7` | `8.55e-3` | `1.59e-1` | **`8.55e-3`** | `1.49e-1` |
| **AR LM Med rel-L2** | `8.50e-8` | `3.47e-2` | `1.88e-1` | `6.05e-2` | `1.10e-1` |
| **AR Res Med rel-L2** | `3.79e-7` | `1.01e-2` | `1.10e-1` | `6.62e-2` | `1.43e-1` |
| **Stop Exact Rate** | 100.0% | 100.0% | 100.0% | 100.0% | 100.0% |
| **8-Case Mel (dB)** | 0.00 | 7.39 | 13.35 | 9.12 | 13.28 |
| **8-Case DTW Mel (dB)** | 0.00 | 4.21 | 7.18 | **4.99** | 8.42 |
| **Max DTW (dB)** | 0.00 | 10.03 | 10.85 | **7.18** | 10.94 |
| **Spec Dist** | 0.000 | 0.563 | 0.912 | **0.670** | 0.891 |
| **RMS Diff (dB)** | 0.00 | +0.07 | -0.33 | -0.19 | -2.02 |
| **Mean \|dPatches\|** | 0.00 | 1.63 | 2.63 | **2.00** | 2.38 |
| **Sanity OK** | 8/8 | 8/8 | 8/8 | 8/8 | 8/8 |
| **Fixture DTW vs MLX `f32` (dB)** | 0.00 | 1.23 | 5.04 | **2.78** | 6.77 |
| **Fixture DTW vs MLX `bf16` (dB)** | 0.69 | 1.34 | 4.91 | **2.55** | 6.64 |

Pre-quantized `.safetensors` exports (`export-quant.ts` + `verify-quant.ts`) load bit-for-bit like on-the-fly GPU quantization (`max |diff| = 0.000e+0`; both run the same quantize kernel, so this checks the file path) and reduce load time by ~42–49%:

- **`q4_k_m`**: `model-q4_k_m.safetensors` = `1019.1 MiB` (`1.069 GB`), `vocoder-q8.safetensors` = `46.6 MiB` (`0.049 GB`), `~1.12 GB` total download, `0.64s` load (vs `1.09s` on-the-fly).
- **`q4_k_s`**: `model-q4_k_s.safetensors` = `787.7 MiB` (`0.826 GB`), `vocoder-q8.safetensors` = `46.6 MiB` (`0.049 GB`), `~0.88 GB` total download, `0.57s` load (vs `1.11s` on-the-fly).

---

## 2. Evaluation Harness Design

All numbers come from `webgpu/scripts/eval.ts`, which measures memory, teacher-forced component drift, and free-running audio quality across an 8-case test suite (`EVAL_CASES`):

- **3 MLX Reference Fixture Cases** (`FIXTURE_CASES`, backed by `fixtures/{f32,bf16}/*.safetensors`):
  - `female_normal` (`caramel-2-female`, `normal`, 16 steps, seed `697`)
  - `male_happy_pause` (`caramel-2-male`, `happy`, 16 steps, seed `42`, includes `<p:500>`)
  - `female_stream` (`caramel-2-female`, `normal`, 7 steps, seed `697`)
- **5 Expanded Free-Run Cases**:
  - `female_excited` (`excited`, 16 steps, seed `101`)
  - `male_serious_long` (`serious`, 16 steps, seed `202`, long prompt with `<p:500>`)
  - `female_thinking_pause` (`thinking`, 16 steps, seed `303`, `<p:200>` and `<p:500>`)
  - `male_shout` (`shout`, 16 steps, seed `404`)
  - `male_stream` (`normal`, 7 steps, seed `505`)

### Metrics & Exact VRAM Tracking

- **GPU VRAM Accounting (`src/lib/caramel/gpu.ts`, `engine.ts`)**: `Gpu` tracks every live device buffer allocation (`_liveBytes`) and high-water mark (`_peakBytes`). `evaluatePolicy()` records `loadMem = engine.memoryStats()` after model load (capturing `acousticWeightBytes`, `vocoderWeightBytes`, `liveBytes`, and Load Peak), calls `engine.gpu.resetPeak()`, and records the subsequent inference high-water mark (`Infer Peak`).
- **Teacher-Forced Component Drift (vs MLX `f32` fixtures)**: Isolates each sub-network per patch step by pinning inputs (`gen.lmH`, `gen.resH`, `gen.prefixCond`, `gen.x`) to MLX `f32` ground truth:
  - `prefillBaseRelL2` / `prefillResRelL2`: prefix prefill hidden-state relative L2 error.
  - `flowMedianRelL2` / `flowMaxRelL2`: `feat_decoder` flow-matching patch prediction error.
  - `arLmMedianRelL2` / `arResMedianRelL2`: `base_lm` (with `feat_encoder` + `enc_to_lm_proj`) and `residual_lm` (with `fsq_layer`) AR hidden-state error.
  - `stopExactRate`: exact agreement with reference stop-head flags.
  - `vocoderMelDb` / `vocoderRelL2`: streaming `CaramelVocoder` decode on reference patches vs MLX `f32` audio.
- **Free-Running Audio Quality (vs WebGPU `bf16`, plus MLX `f32`/`bf16` on fixture cases)**:
  - `melDistance`: frame-aligned 80-band log10 mel spectrogram mean `|dB|` difference (2048-pt Hann FFT, 480-sample hop, 12 kHz fmax, `-60 dB` floor).
  - `dtwMelDistance`: Sakoe-Chiba banded DTW (`bandRatio = 0.25`) over the same log-mel features, separating timbre/prosody fidelity from minor duration shifts (`±dPatches`).
  - `spectralDistance`: linear STFT spectral convergence `||magA - magB||_F / ||magB||_F`.
  - `rmsDbDiff`, `patchDelta` (`|dPatches|`), `durationRatio`, `stopped`, and `audioSanity` (NaN/clipping/silence checks).

---

## 3. Sensitivity Analysis Findings

We ran four systematic sweeps on `female_normal` via `webgpu/scripts/sensitivity.ts`, ranking targets ascending by `dtwMelDb / MB saved` (lower = higher compression efficiency per dB of drift). All acoustic sweeps perturb a single target relative to the uniform `q8` baseline (`973.1 MiB` acoustic, `1.19 dB` DTW mel, `8.42e-3` Flow Med, `3.68e-2` AR LM Med, `1.02e-2` AR Res Med); the vocoder sweep compares against `f32` (`174.5 MiB`).

### 3.1 Vocoder (`generations/sensitivity-vocoder/sensitivity.md`)

Only the 25 `Linear` tensors in `vocoder.safetensors` are quantized; convolutional and Snake activation tensors remain `f32`.

| Vocoder Fmt | Vocoder (MiB) | MiB Saved | Voc-Only Mel (dB) | Voc-Only relL2 | Full DTW Mel (dB) | DTW / MiB | Spec Dist |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| `f32` | 174.5 | 0.00 | 0.000 | `8.50e-7` | 0.00 | - | 0.000 |
| `bf16` | 87.4 | 87.08 | 0.034 | `1.27e-3` | 0.11 | 0.001 | 0.001 |
| **`q8`** | **46.6** | **127.89** | **0.167** | **`5.41e-3`** | **0.20** | **0.002** | **0.004** |
| `q4` | 27.5 | 146.94 | 2.228 | `8.12e-2` | 2.31 | 0.016 | 0.066 |

**Finding**: `vocoder` `q8` saves `127.89 MiB` (73.3% of vocoder VRAM) with virtually imperceptible distortion (`0.167 dB` vocoder-only mel, `0.004` spec dist), whereas `q4` crosses `2.23 dB`. Both `q4_k_m` and `q4_k_s` use `vocoder: 'q8'`.

### 3.2 Components (`generations/sensitivity-components/sensitivity.md`)

| Rank | Target | Quant | Acoustic (MiB) | MiB Saved | DTW Mel (dB) | DTW / MiB | \|dPatches\| | Flow Med | AR LM Med | AR Res Med |
| ---: | --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 1 | `feat_encoder` | `q4(G=32)` | 886.4 | 86.63 | 1.66 | **0.019** | 0.0 | `8.42e-3` | `4.46e-2` | `4.96e-2` |
| 2 | `base_lm` | `q4(G=64)` | 784.1 | 189.00 | 4.50 | 0.024 | 2.0 | `8.42e-3` | `2.34e-1` | `5.07e-2` |
| 3 | `base_lm` | `q4(G=32)` | 807.7 | 165.38 | 4.58 | 0.028 | 2.0 | `8.42e-3` | `2.04e-1` | `4.73e-2` |
| 4 | `feat_encoder` | `q4(G=64)` | 874.1 | 99.00 | 4.06 | 0.041 | 2.0 | `8.42e-3` | `4.75e-2` | `6.15e-2` |
| 5 | `feat_decoder` | `q4(G=64)` | 874.1 | 99.00 | 5.97 | 0.060 | 4.0 | **`2.08e-1`** | `3.68e-2` | `1.02e-2` |
| 6 | `residual_lm` | `q4(G=32)` | 925.8 | 47.25 | 3.20 | 0.068 | 1.0 | `8.42e-3` | `3.68e-2` | **`7.52e-2`** |
| 7 | `feat_decoder` | `q4(G=32)` | 886.4 | 86.63 | 6.54 | 0.075 | 1.0 | **`1.49e-1`** | `3.68e-2` | `1.02e-2` |
| 8 | `residual_lm` | `q4(G=64)` | 919.1 | 54.00 | 4.36 | 0.081 | 2.0 | `8.42e-3` | `3.68e-2` | **`8.38e-2`** |
| 9 | `bridge_projs` | `q4(G=64)` | 966.1 | 7.00 | 1.06 | 0.151 | 0.0 | `8.42e-3` | `4.20e-2` | `3.64e-2` |
| 10 | `small_projs` | `q4(G=64)` | 958.3 | 14.74 | 3.48 | 0.236 | 0.0 | `1.11e-1` | `9.92e-2` | `3.15e-2` |
| 11 | `small_projs` | `q4(G=32)` | 959.0 | 14.10 | 6.13 | 0.435 | 2.0 | `9.78e-2` | `8.84e-2` | `3.13e-2` |
| 12 | `small_projs` | `q8(G=64)` | 963.5 | 9.61 | 6.19 | **0.644** | 2.0 | `1.18e-2` | `3.77e-2` | `1.04e-2` |
| 13 | `bridge_projs` | `q4(G=32)` | 966.9 | 6.13 | 4.83 | **0.788** | 1.0 | `8.42e-3` | `4.29e-2` | `3.28e-2` |

### 3.3 Projection Families & Layer Bands (`sensitivity-projections`, `sensitivity-layers`)

Selected highlights across the 16 projection-family tests and 9 layer-band tests (all `q4(G=32)` vs `q8` baseline):

- **Safe to compress aggressively**:
  - `base_lm.gu`: saves `73.50 MiB` at **`0.77 dB` DTW** (`0.011 dB/MiB`, `|dPatches| = 0.0`) — actually *lower* drift than the `q8` baseline (`1.19 dB`).
  - `base_lm.qkv`: saves `30.63 MiB` at **`0.92 dB` DTW** (`0.030 dB/MiB`, `|dPatches| = 0.0`).
  - `feat_encoder.down_proj` (`1.89 dB`, `0.090 dB/MiB`) and `feat_encoder.qkv` (`1.35 dB`, `0.103 dB/MiB`), plus all `feat_encoder` layer bands (`mid:L5-6` `1.22 dB`, `last:L10-11` `1.37 dB`, `first:L0-1` `1.47 dB`, all `|dPatches| = 0.0`).
- **Must be protected**:
  - **`small_projs`** (`feat_encoder.in_proj`, `feat_decoder.{in,cond,out,time_mlp,delta_time_mlp}`, `fsq_layer`, `lm_to_dit_proj`, `res_to_dit_proj`, `stop_head`): quantizing even to `q8(G=64)` saves just `9.61 MiB` while jumping DTW to `6.19 dB` (`0.644 dB/MiB`). Always kept in `bf16`.
  - **`feat_decoder`** (entire stack, especially `qkv` `0.460 dB/MiB`, `o_proj` `0.485 dB/MiB`, boundary layers `first:L0-1` `5.64 dB` / `0.391 dB/MiB` and `last:L10-11` `4.36 dB` / `0.302 dB/MiB`): quantized `feat_decoder` blows up flow matching (`Flow Med` `~1.5e-1–2.1e-1`).
  - **`base_lm.down_proj`** (`4.48 dB` DTW, `0.122 dB/MiB`, AR LM Med `1.98e-1`, `|dPatches| = 2.0`) and **`base_lm.o_proj`** (`4.56 dB` DTW, `0.186 dB/MiB`, Mel `12.16 dB`).
  - **`base_lm[last:L12-13]`** (`3.49 dB` DTW, AR LM Med `1.99e-1`, `|dPatches| = 1.0`): directly feeds the stop and AR heads, so protecting `L12-13` keeps AR LM drift bounded.
  - **`bridge_projs`** (`enc_to_lm_proj`, `fusion_concat_proj`, `stop_proj`): only `6–7 MiB` total, yet `q4(G=32)` causes `4.83 dB` DTW (`0.788 dB/MiB`). Kept in `q8` for `q4_k_m` and `q4a(G=32)` for `q4_k_s`.

---

## 4. Compact Asymmetric Formats (`q4a` and `q3a`)

In `webgpu/src/lib/caramel/quant.ts` and `kernels.ts`, we added two asymmetric affine group-quantization formats aligned with MLX (`mode="affine"`):

| Format | Payload | Quant Levels | Metadata per Group | Effective Bits/Weight (`G=64` / `G=32`) | Alignment Constraint |
| --- | --- | --- | --- | --- | --- |
| `q8` (sym) | `i8` (`4 / u32`) | `[-127, 127]` | `f32` scale (`4 B`) | `8.50` / `9.00` bpw | `G % 4 == 0` |
| `q4` (sym) | `i4` (`8 / u32`) | `[-7, 7]` (15 levels) | `f32` scale (`4 B`) | `4.50` / `5.00` bpw | `G % 8 == 0` |
| **`q4a`** (asym) | `u4` (`8 / u32`) | `[0, 15]` (16 levels) | packed `2×f16` `(scale, min)` (`4 B`) | **`4.50`** / **`5.00`** bpw | `G % 8 == 0` |
| **`q3a`** (asym) | `u3` (`32 / 3 u32`) | `[0, 7]` (8 levels) | packed `2×f16` `(scale, min)` (`4 B`) | **`3.50`** / **`4.00`** bpw | `G % 32 == 0` |

Key implementation details (`quant.ts` & `kernels.ts`):

- **Zero WGSL `f16` extension dependency**: Both `quantizeWGSL` and the GEMV/GEMM dequant paths use core WGSL `pack2x16float(vec2<f32>(scale, minVal))` and `unpack2x16float(S[...])`, keeping `scale` in the low 16 bits (`sm.x`) and `min` in the high 16 bits (`sm.y`).
- **Quantization/Dequantization parity**: `scale = (maxVal - minVal) / qmax` (`qmax = 15` for `q4a`, `7` for `q3a`); quantization rounds against the unpacked `f16` `(s16, m16)` pair so CPU (`quant.ts`), GPU (`kernels.ts`), and pre-quantized exports produce identical bit patterns; dequantization evaluates `fma(q, sm.x, sm.y)`.
- **3-bit bitpacking (`q3a`)**: 32 consecutive `uint3` weights (`96` bits) pack tightly across 3 consecutive `u32` words (`UNPACK3` handles the bit boundaries at indices `10` and `21` spanning `w0/w1` and `w1/w2`).

### Direct Symmetric vs Asymmetric Ablation (`generations/tune/tune.md`)

Comparing identical layer assignments (`m1_asym_balanced` using `q4a` vs `m4_sym_q4_balanced` using symmetric `q4`) across the 3 fixture cases at identical memory (`810.4 MiB` weights, `846.6 MiB` live VRAM):

| Policy | Total Weights | Live VRAM | Flow Med | AR LM Med | AR Res Med | DTW Mel (dB) | Mel (dB) | Spec Dist | \|dPatches\| |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| `m4_sym_q4_balanced` (`q4`) | 810.4 MiB | 846.6 MiB | `8.55e-3` | `6.25e-2` | `6.65e-2` | 2.73 | 4.20 | 0.442 | 0.67 |
| **`m1_asym_balanced` (`q4a`)** | **810.4 MiB** | **846.6 MiB** | `8.55e-3` | **`5.90e-2`** | **`5.95e-2`** | **2.41** | **3.05** | **0.315** | **0.33** |

Switching `q4` -> `q4a` at identical VRAM reduces DTW mel by `0.32 dB`, frame mel by `1.15 dB`, spectral distance by `28.7%`, and halves patch-count delta.

---

## 5. Preset Tuning Pareto Sweep & Final Recipes

We evaluated 16 candidate policies across three tuning rounds (`generations/tune/tune.md`, `tune-r2/tune.md`, `tune-r3/tune.md`) on `FIXTURE_CASES` (`female_normal`, `male_happy_pause`, `female_stream`) against cached WebGPU `bf16` references.

### Pareto Candidate Progression (3 Fixture Cases)

| Round | Candidate | Acoustic (MiB) | Total Weights (MiB) | Live VRAM (MiB) | Flow Med | AR LM Med | AR Res Med | DTW Mel (dB) | Mel (dB) | Spec Dist | \|dPatches\| | Outcome |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- |
| R1 | `m1_asym_balanced` | 763.8 | 810.4 | 846.6 | `8.55e-3` | `5.90e-2` | `5.95e-2` | 2.41 | 3.05 | 0.315 | 0.33 | Strong quality, >800 MiB weights |
| R1 | `m2_asym_compact` | 716.9 | 763.5 | 799.7 | `8.55e-3` | `6.77e-2` | `7.00e-2` | 3.53 | 4.83 | 0.403 | 0.67 | `male_happy_pause` +2 patches (`6.13 dB`) |
| R1 | `m3_asym_flowmid` | 695.9 | 742.5 | 778.7 | `5.06e-2` | `6.77e-2` | `7.00e-2` | 4.44 | 6.77 | 0.724 | 0.33 | Flow quantizing hurt Spec Dist (`0.724`) |
| **R2** | **`m_v2_tight` (`q4_k_m`)** | **732.5** | **779.1** | **815.3** | **`8.55e-3`** | **`6.05e-2`** | **`6.62e-2`** | **2.78** | **3.82** | **0.438** | **0.33** | **Selected as `q4_k_m`** |
| R2 | `m_v3_700` | 682.1 | 728.7 | 764.9 | `8.55e-3` | `9.28e-2` | `1.28e-1` | 3.49 | 5.60 | 0.570 | 0.67 | `q3a` in `base_lm` doubled AR drift |
| R3 | `m_v4_q4m` | 751.1 | 797.7 | 833.9 | `8.55e-3` | `6.24e-2` | `6.07e-2` | 2.97 | 4.10 | 0.386 | 0.67 | Slightly larger & higher DTW than `m_v2_tight` |
| R1 | `s4_q4a_uniform` | 525.1 | 571.7 | 607.9 | `1.60e-1` | `1.73e-1` | `1.05e-1` | 6.53 | 8.52 | 0.699 | 1.00 | Uniform `q4a(G=64)` baseline |
| R1 | `s1_q4a_pure` | 579.9 | 626.5 | 662.7 | `1.15e-1` | `7.26e-2` | `9.22e-2` | 6.90 | 11.32 | 0.755 | 0.67 | Above 600 MiB total weights |
| R1 | `s2_q3a_enc_lm` | 540.4 | 587.0 | 623.2 | `1.15e-1` | `9.26e-2` | `9.79e-2` | 6.70 | 10.92 | 0.750 | 1.33 | Higher VRAM than `s_v5_500_total` |
| R1 | `s3_q3a_ultra` | 480.8 | 527.4 | 563.6 | `1.50e-1` | `1.86e-1` | `1.52e-1` | 7.77 | 14.88 | 0.890 | 3.00 | Over-compressed `L12-13.down_proj` (`-5` on stream) |
| R2 | `s_v1_flowq8` | 564.1 | 610.7 | 646.9 | `8.55e-3` | `1.13e-1` | `1.66e-1` | 5.84 | 10.88 | 0.944 | 2.33 | Above 600 MiB total weights |
| R2 | `s_v2_500ac` | 513.1 | 559.7 | 595.9 | `6.90e-2` | `1.13e-1` | `2.02e-1` | 8.12 | 16.60 | 1.007 | 3.67 | Unstable duration (`-4` on stream) |
| R2 | `s_v3_sub500` | 495.1 | 541.7 | 577.9 | `9.93e-2` | `1.13e-1` | `2.02e-1` | 6.45 | 11.35 | 0.812 | 1.67 | `male_stream`/AR Res drift (`2.02e-1`) |
| R3 | `s_v4_q4s_g32` | 537.0 | 583.6 | 619.8 | `1.49e-1` | `7.43e-2` | `9.55e-2` | 6.29 | 10.08 | 0.695 | 1.00 | Exceeds 550 MiB total target |
| **R3** | **`s_v5_500_total` (`q4_k_s`)** | **501.1** | **547.7** | **583.9** | **`1.49e-1`** | **`1.10e-1`** | **`1.43e-1`** | **6.77** | **9.43** | **0.674** | **1.00** | **Selected as `q4_k_s`** |

### Why These Two Presets Won

- **`q4_k_m` (`m_v2_tight`)**: Keeps every flow-critical and stop-critical tensor (`feat_decoder`, `residual_lm`, `bridge_projs`, `base_lm.L12-13`, `base_lm.down_proj`) in `q8(G=64)`, while trimming `feat_encoder.L2-11` to `q3a(G=64)` (saving `~18.6 MiB` over `m_v4_q4m` with *better* 3-case DTW: `2.78 dB` vs `2.97 dB`, `0.33` vs `0.67` `|dPatches|`).
- **`q4_k_s` (`s_v5_500_total`)**: Hits `~501 MiB` acoustic / `547.7 MiB` total weights (`583.9 MiB` live VRAM), outperforming `s4_q4a_uniform` (`571.7 MiB` total) on both size (`-24 MiB`) and teacher-forced AR LM (`1.10e-1` vs `1.73e-1`) and Flow Med (`1.49e-1` vs `1.60e-1`), while preserving `base_lm.L12-13.down_proj` at `q8(G=64)` and `feat_decoder`/`residual_lm`/`bridge_projs` at `q4a(G=32)` for stable stopping (`100%` stopped, `0.674` Spec Dist).

### Final Layer-by-Layer Preset Recipes (`quant.ts` & `caramel.py`)

| Component / Tensor Group | `q4_k_m` | `q4_k_s` |
| --- | --- | --- |
| `small_projs` (time MLPs, `fsq_layer`, `*_to_dit_proj`, `in/cond/out_proj`, `stop_head`) | `bf16` | `bf16` |
| `vocoder` (25 `Linear` tensors; conv/snake stay `f32`) | `q8(G=64)` | `q8(G=64)` |
| `bridge_projs` (`enc_to_lm_proj`, `fusion_concat_proj`, `stop_proj`) | `q8(G=64)` | `q4a(G=32)` |
| `feat_decoder` (L0–11) | `q8(G=64)` | `q4a(G=32)` |
| `residual_lm` (L0–3) | `q8(G=64)` | `q4a(G=32)` |
| `feat_encoder` L0–1 | `q4a(G=32)` | `q3a(G=64)` |
| `feat_encoder` L2–11 | `q3a(G=64)` | `q3a(G=64)` |
| `base_lm` L12–13 `down_proj` | `q8(G=64)` | `q8(G=64)` |
| `base_lm` L12–13 `qkv`, `o_proj`, `gu` | `q8(G=64)` | `o_proj`: `q4a(G=64)`, `qkv`/`gu`: `q3a(G=64)` |
| `base_lm` L0–11 `down_proj` | `q8(G=64)` | `q4a(G=32)` |
| `base_lm` L0–11 `o_proj` | `q4a(G=32)` | `q4a(G=64)` |
| `base_lm` L0–11 `qkv`, `gu` | `q4a(G=64)` | `q3a(G=64)` |

### 8-Case Per-Case Breakdown (`generations/baseline/report.md`)

| Case | `q4_k_m` Patches (Ref) | `q4_k_m` DTW (dB) | `q4_k_m` Spec | `q4_k_s` Patches (Ref) | `q4_k_s` DTW (dB) | `q4_k_s` Spec |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| `female_normal` | 29 (28, +1) | 3.40 | 0.543 | 25 (28, -3) | 7.08 | 0.844 |
| `male_happy_pause` | 17 (17, +0) | 3.68 | 0.651 | 17 (17, +0) | 6.08 | 0.595 |
| `female_stream` | 14 (14, +0) | **1.26** | **0.120** | 14 (14, +0) | 7.15 | 0.582 |
| `female_excited` | 23 (25, -2) | 7.18 | 0.929 | 23 (25, -2) | 7.52 | 0.913 |
| `male_serious_long` | 34 (37, -3) | 7.14 | 1.076 | 36 (37, -1) | 9.64 | 0.968 |
| `female_thinking_pause` | 31 (35, -4) | 6.80 | 0.825 | 40 (35, +5) | 9.99 | 1.314 |
| `male_shout` | 23 (28, -5) | 7.07 | 0.919 | 23 (28, -5) | 8.93 | 1.012 |
| `male_stream` | 14 (15, -1) | 3.41 | 0.298 | 12 (15, -3) | 10.94 | 0.897 |

All 8 cases stopped cleanly (`100%` stopped) and passed audio sanity (`8/8`) in both presets.

---

## 6. Pre-Quantized Export, Bit-Exact Verification & Python MLX Support

### Pre-Quantized WebGPU Export (`export-quant.ts` & `verify-quant.ts`)

`webgpu/scripts/export-quant.ts` invokes the exact GPU `quantizeWGSL` compute shaders used at runtime and embeds per-tensor quantization metadata (`__metadata__.quantization` JSON) inside the exported `.safetensors` files. `webgpu/scripts/verify-quant.ts` verifies that loading pre-quantized weights matches on-the-fly quantization bit-for-bit:

| Preset | Exported Model File | Model Tensor Mix (712 tensors) | Vocoder Export (`vocoder-q8.safetensors`) | Total Download | Load Time (Pre vs On-the-Fly) | `max \|diff\|` |
| --- | --- | --- | --- | ---: | ---: | ---: |
| `q4_k_m` | `model-q4_k_m.safetensors` (`1019.1 MiB` / `1.069 GB`) | `q8=141, q4a=86, q3a=70, bf16=118` | `46.6 MiB` (`0.049 GB`, 167 tensors: `q8=22, bf16=3, f32=120`) | `~1.12 GB` | `0.64s` vs `1.09s` | `0.000e+0` (`PASS`) |
| `q4_k_s` | `model-q4_k_s.safetensors` (`787.7 MiB` / `0.826 GB`) | `q8=2, q4a=141, q3a=154, bf16=118` | `46.6 MiB` (`0.049 GB`, 167 tensors: `q8=22, bf16=3, f32=120`) | `~0.88 GB` | `0.57s` vs `1.11s` | `0.000e+0` (`PASS`) |

> [!NOTE]
> These exports are published as [`skhromov/caramel-2-q4_k_m`](https://huggingface.co/skhromov/caramel-2-q4_k_m) and [`skhromov/caramel-2-q4_k_s`](https://huggingface.co/skhromov/caramel-2-q4_k_s) (`model.safetensors` + `vocoder.safetensors`; config, tokenizer and voices unchanged from the original), and `src/lib/caramel/hub.ts` loads them as stored. Both files were re-exported and re-verified after merging PR #2.

### Python MLX Support (`caramel.py --quant`)

`caramel.py --quant {bf16,q8,q4_k_m,q4_k_s}` applies the same layer map as `quant.ts` (`_quant_spec`: same layers, bit widths and group sizes) through `mx.nn.quantize`, but it is **not numerically identical** to the WebGPU formats: MLX's affine quantizer anchors each group at its larger-magnitude edge and stores bf16 scales/biases, MLX `q8` is affine where WebGPU `q8` is symmetric, and the vocoder stays unquantized in Python. Takes are close to, not bit-identical with, the browser's. Smoke test results on `female_stream` (7-step take; MLX active memory includes the `287 MiB` `embed_tokens` table and `175 MiB` `f32` vocoder):

| Preset | MLX Active Memory | Audio Duration | RMS | Status |
| --- | ---: | ---: | ---: | --- |
| `bf16` | `2282.2 MiB` | `2.24s` | `0.053` | `ok=True` |
| `q8` | `1442.2 MiB` | `2.24s` | `0.053` | `ok=True` |
| `q4_k_m` | `1201.7 MiB` | `2.24s` | `0.052` | `ok=True` |
| `q4_k_s` | `970.2 MiB` | `2.24s` | `0.054` | `ok=True` |

---

## 7. How to Reproduce

All WebGPU scripts run from `webgpu/` (requiring `../weights` with `model.safetensors`, `vocoder.safetensors`, `voices.safetensors`, `config.json`, `tokenizer.json`, plus `fixtures/{f32,bf16}` generated via `npm run fixtures`).

```bash
cd webgpu

# 1. Unit & WebGPU kernel/model verification
npm run test:cpu
npm run test:gpu

# 2. 8-case evaluation across the formats (uniform q4 is an eval-only baseline)
npm run eval -- --formats bf16,q8,q4,q4_k_m,q4_k_s --out generations/baseline
npm run eval -- --fast --formats q4_k_m,q4_k_s   # 3 fixture cases only

# 3. Sensitivity sweeps (vocoder, components, projections, layers)
npm run sensitivity -- --mode all --case female_normal --out generations/sensitivity

# 4. Pareto preset tuning (Group M, Group S, or all)
npx tsx scripts/tune-presets.ts --group all --out generations/tune

# 5. Export pre-quantized checkpoints & verify bit-exact parity
npm run export:quant -- --format q4_k_m \
  --in ../weights/model.safetensors --out generations/quant/model-q4_k_m.safetensors \
  --vocoder-in ../weights/vocoder.safetensors --vocoder-out generations/quant/vocoder-q8.safetensors

npm run verify:quant -- --format q4_k_m \
  --model generations/quant/model-q4_k_m.safetensors \
  --vocoder generations/quant/vocoder-q8.safetensors
```

To run the Python MLX quantization presets from the repository root:

```bash
.venv/bin/python caramel.py "Okay. Let's try that again." --steps 7 --seed 697 --best-of 1 --quant q4_k_m
.venv/bin/python caramel.py "Okay. Let's try that again." --steps 7 --seed 697 --best-of 1 --quant q4_k_s
```
