"""Dump snapshot fixtures from the MLX reference engine for the WebGPU port.

Run from the repo root (after the Python setup in README.md):

    .venv/bin/python webgpu/reference/make_fixtures.py --dtype bf16
    .venv/bin/python webgpu/reference/make_fixtures.py --dtype f32

bf16 runs the shipped engine unchanged (compiled steps and all), so its output is what
`caramel.py` users hear. f32 runs the same code paths with every parameter, activation and
the noise upcast to float32 (the noise is still drawn in bf16, so it is the same values).
The WebGPU runtime computes in f32, so the f32 fixtures are the tight reference and the
bf16 fixtures the "sounds the same" reference.

Each case is written as webgpu/fixtures/<dtype>/<case>.safetensors with a JSON
`__metadata__["meta"]` describing it. Tensors (all float32 unless noted):

  text_ids            int32 [L]          token ids incl. BOS, tone prefix and AUDIO_START
  noise               [cap, 4, 64]       per-patch flow noise (drawn in bf16)
  prefill.text_emb    [L, 2048]          embedding rows for text_ids
  prefill.enc_out     [L, 2048]          base_lm output (after final norm)
  prefill.res_out     [L, 2048]          residual_lm output (after final norm)
  sched.t_embs        [steps, 1024]      time embedding table (time_mlp + delta_time_mlp)
  sched.dts / sched.ws [steps]           Euler step sizes / guidance weights
  flow0.both_mu       [2, 2, 1024]       flow conditioning for patch 0 (cond, uncond)
  flow0.both_cond     [2, 4, 1024]       cond_proj(prefix_cond) twice
  flow0.x             [steps-zero, 4, 64] x after every Euler step of patch 0
  trace.pred          [n, 4, 64]         generated patches (free-running, like caramel.py)
  trace.lm_h          [n+1, 2048]        lm_h before patch i (row 0 = prefill), FSQ-quantized
  trace.res_h         [n+1, 2048]        res_h before patch i
  trace.stop          int32 [n]          stop flag after patch i
  ops.*                                  single-module checks, see `op_fixtures`
  wav                 [samples]          vocoder.decode(all patches), one shot
  wav_stream          [samples]          vocoder.decode in 2-patch chunks with carried state
  wav_master          [samples]          _master_audio(wav) without the ffmpeg Opus round trip
"""

import argparse
import json
import math
import sys
import time
from pathlib import Path
from unittest import mock

import numpy as np

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT))

import mlx.core as mx  # noqa: E402

import caramel  # noqa: E402
from caramel import AUDIO_START_ID, STYLES, CaramelEngine, FlowEstimator  # noqa: E402

OUT = ROOT / "webgpu" / "fixtures"

CASES = [
    # name, text, voice, style, seed, steps
    ("female_normal", "Hey, um... I'm Caramel. This is actually my voice.", "caramel-2-female", "normal", 697, 16),
    ("male_happy_pause", "Wait, hold on... <p:500> you actually got the apartment?", "caramel-2-male", "happy", 42, 16),
    # Same settings as CaramelEngine.stream(): seed 697, 7 steps, normal tone.
    ("female_stream", "Okay. Let's try that again.", "caramel-2-female", "normal", 697, 7),
]

TOKENIZER_TEXTS = [
    "Hey, um... I'm Caramel. This is actually my voice.",
    "(warm, smiling, cheerful tone)I can't believe you remembered.",
    "Wait, hold on... <p:500> you actually got the apartment?",
    "I did. <p:200>I, um...<p:900> I still can't believe it.",
    "Numbers: four eight one five — call +1 (555) 010-9999!",
    "Ünïcödé café naïve 日本語 😀 emoji",
    "  multiple   spaces\tand\nnewlines ",
    "I... I think so",
    "<p:500>",
    "Hmm—\"quoted\" & <tags> 'single' {braces} [brackets] 100% #1 @home ~tilde",
]


def f32(a) -> np.ndarray:
    return np.array(a.astype(mx.float32), dtype=np.float32)


def sin_emb_f32(self, val: float) -> mx.array:
    half = self.hidden // 2
    freq = np.exp(np.arange(half, dtype=np.float32) * -(math.log(10000.0) / (half - 1)))
    ang = 1000.0 * float(val) * freq
    return mx.array(np.concatenate([np.sin(ang), np.cos(ang)])[None, :], dtype=mx.float32)


def make_engine(dtype: str) -> CaramelEngine:
    engine = CaramelEngine()
    if dtype == "f32":
        mx.set_memory_limit(11 * 1024**3)
        engine.model.set_dtype(mx.float32)
        for v in engine.voices.values():
            for k in ("bk", "bv", "rk", "rv"):
                v[k] = v[k].astype(mx.float32)
        FlowEstimator._sin_emb = sin_emb_f32
        orig_normal = mx.random.normal

        def normal_then_upcast(shape, dtype=mx.float32, *a, **kw):
            return orig_normal(shape, dtype=dtype, *a, **kw).astype(mx.float32)

        mx.random.normal = normal_then_upcast
        mx.eval(engine.model.parameters())
    return engine


def master_without_opus(wav: np.ndarray) -> np.ndarray:
    with mock.patch.object(caramel.shutil, "which", return_value=None), \
         mock.patch.object(caramel, "Path") as fake_path:
        fake_path.return_value.exists.return_value = False
        return caramel._master_audio(wav)


def run_case(engine: CaramelEngine, name, text, voice, style, seed, steps) -> tuple[dict, dict]:
    m = engine.model
    rec = {"prefix": None, "ar": [], "flow_calls": [], "flow0_args": None}

    orig_prefix = engine._prepare_prefix

    def prefix_spy(*a, **kw):
        out = orig_prefix(*a, **kw)
        rec["prefix"] = out
        return out

    orig_ar, orig_flow = engine._get_ar_step, engine._get_flow_step

    def ar_spy(*a, **kw):
        step = orig_ar(*a, **kw)

        def wrapped(lm_h, pred, pos, *caches):
            out = step(lm_h, pred, pos, *caches)
            rec["ar"].append((out[0], out[1], out[2]))
            return out
        return wrapped

    def flow_spy(*a, **kw):
        step = orig_flow(*a, **kw)

        def wrapped(x, both_mu, t_emb, both_cond, w_s, dt_s):
            if rec["flow0_args"] is None:
                rec["flow0_args"] = (both_mu, both_cond)
            out = step(x, both_mu, t_emb, both_cond, w_s, dt_s)
            if not rec["ar"]:  # still on patch 0
                rec["flow_calls"].append(out)
            return out
        return wrapped

    engine._prepare_prefix, engine._get_ar_step, engine._get_flow_step = prefix_spy, ar_spy, flow_spy
    t0 = time.perf_counter()
    try:
        patches = list(engine._patches(text, voice, seed, steps, style, "cosine125_180"))
    finally:
        engine._prepare_prefix, engine._get_ar_step, engine._get_flow_step = orig_prefix, orig_ar, orig_flow
    gen_s = time.perf_counter() - t0

    lm_h0, res_h0, _, _, prefix_len, cap, cache_len = rec["prefix"]
    n = len(patches)
    stops = [int(s[0].item()) for s, _, _ in rec["ar"]]
    stopped = n < cap

    # Recompute prefill internals (deterministic, same inputs as _prepare_prefix).
    prompt_text = f"({STYLES[style]}){text}" if STYLES[style] else text
    text_ids = engine.tokenizer.encode(prompt_text) + [AUDIO_START_ID]
    v = engine.voices[voice]
    ref_len = int(v["bk"].shape[3])
    tok = mx.array(np.array(text_ids, dtype=np.int32)[None, :])
    text_emb = m.base_lm.embed_tokens(tok)
    enc_out, _ = m.base_lm(text_emb, causal=True, past_kvs=(v["bk"], v["bv"]), pos_offset=ref_len)
    res_in = m.fusion_concat_proj(mx.concatenate([enc_out, mx.zeros_like(enc_out)], axis=-1))
    res_out, _ = m.residual_lm(res_in, causal=True, past_kvs=(v["rk"], v["rv"]), pos_offset=ref_len)
    assert np.allclose(f32(enc_out[:, -1]), f32(lm_h0), atol=1e-6)

    mx.random.seed(int(seed))
    noise = mx.random.normal((cap, 1, engine.patch_size, engine.feat_dim), dtype=mx.bfloat16)

    dts, ws, t_embs, zero = engine._get_schedule(steps, "cosine125_180")
    all_patches = mx.concatenate(patches, axis=1)
    wav = engine.vocoder.decode(all_patches)
    state, chunks = {}, []
    for i in range(0, n, 2):
        chunks.append(engine.vocoder.decode(all_patches[:, 4 * i:4 * min(i + 2, n), :], state))
    wav_stream = np.concatenate(chunks)

    tensors = {
        "text_ids": np.array(text_ids, dtype=np.int32),
        "noise": f32(noise)[:, 0],
        "prefill.text_emb": f32(text_emb)[0],
        "prefill.enc_out": f32(enc_out)[0],
        "prefill.res_out": f32(res_out)[0],
        "sched.t_embs": f32(t_embs)[:, 0, 0, :],
        "sched.dts": f32(dts),
        "sched.ws": f32(ws),
        "flow0.both_mu": f32(rec["flow0_args"][0]),
        "flow0.both_cond": f32(rec["flow0_args"][1]),
        "flow0.x": np.stack([f32(x)[0] for x in rec["flow_calls"]]),
        "trace.pred": np.stack([f32(p)[0] for p in patches]),
        "trace.lm_h": np.stack([f32(lm_h0)[0]] + [f32(l)[0] for _, l, _ in rec["ar"]]),
        "trace.res_h": np.stack([f32(res_h0)[0]] + [f32(r)[0] for _, _, r in rec["ar"]]),
        "trace.stop": np.array(stops, dtype=np.int32),
        "wav": wav.astype(np.float32),
        "wav_stream": wav_stream.astype(np.float32),
        "wav_master": master_without_opus(wav).astype(np.float32),
    }
    tensors.update(op_fixtures(engine, voice, tensors, ref_len))
    meta = {
        "name": name, "text": text, "voice": voice, "style": style, "seed": seed, "steps": steps,
        "schedule": "cosine125_180", "prompt_text": prompt_text, "ref_len": ref_len,
        "prefix_len": int(prefix_len), "cap": int(cap), "cache_len": int(cache_len), "zero": int(zero),
        "n_patches": n, "stopped": bool(stopped), "seconds_audio": len(wav) / caramel.SAMPLE_RATE,
        "seconds_generate": round(gen_s, 3),
    }
    return tensors, meta


def op_fixtures(engine: CaramelEngine, voice: str, t: dict, ref_len: int) -> dict:
    """Single-module input/output pairs, so a failing kernel can be pinned to one module."""
    m = engine.model
    dt = m.base_lm.norm.weight.dtype
    v = engine.voices[voice]
    out = {}

    # One backbone block with the voice KV prefix and RoPE offset (prefill shape).
    x = mx.array(t["prefill.text_emb"][None]).astype(dt)
    rope = m.base_lm._rope.slice(x.shape[1], ref_len)
    y, _ = m.base_lm.layers[0](x, rope, True, (v["bk"][0], v["bv"][0]))
    out["ops.base_layer0.out"] = f32(y)[0]

    # Patch encoder + projection into the LM (the AR step's input embedding) for patch 0.
    pred0 = mx.array(t["trace.pred"][0][None, None]).astype(dt)
    enc = m.feat_encoder(pred0)
    out["ops.feat_encoder.out"] = f32(enc)[0, 0]
    out["ops.enc_to_lm.out"] = f32(m.enc_to_lm_proj(enc))[0, 0]

    # FSQ bottleneck on the prefill output's last row (unquantized lm hidden).
    h = mx.array(t["prefill.enc_out"][-1:][None]).astype(dt)
    out["ops.fsq.out"] = f32(m.fsq_layer(h))[0, 0]

    # Stop head on prefill lm_h.
    lm = mx.array(t["trace.lm_h"][0:1]).astype(dt)
    out["ops.stop_logits"] = f32(m.stop_head(caramel.nn.silu(m.stop_proj(lm))))[0]

    # One flow velocity evaluation (cond + uncond batch) at the first Euler step of patch 0.
    zero = 1 if t["sched.dts"].shape[0] >= 1 else 0
    x0 = mx.array(t["noise"][0][None]).astype(dt)
    both_mu = mx.array(t["flow0.both_mu"]).astype(dt)
    both_cond = mx.array(t["flow0.both_cond"]).astype(dt)
    t_emb = mx.array(t["sched.t_embs"][zero][None, None]).astype(dt)
    out["ops.flow_velocity.out"] = f32(m.estimator.velocity(x0, both_mu, t_emb, both_cond))
    mx.eval(*[mx.array(a) for a in out.values()])
    return out


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--dtype", choices=("bf16", "f32"), default="bf16")
    ap.add_argument("--cases", nargs="*", help="subset of case names")
    args = ap.parse_args()

    engine = make_engine(args.dtype)
    out_dir = OUT / args.dtype
    out_dir.mkdir(parents=True, exist_ok=True)

    for name, text, voice, style, seed, steps in CASES:
        if args.cases and name not in args.cases:
            continue
        tensors, meta = run_case(engine, name, text, voice, style, seed, steps)
        meta["dtype"] = args.dtype
        path = out_dir / f"{name}.safetensors"
        mx.save_safetensors(str(path), {k: mx.array(v) for k, v in tensors.items()},
                            metadata={"meta": json.dumps(meta)})
        print(f"{path.relative_to(ROOT)}: {meta['n_patches']} patches, {meta['seconds_audio']:.2f}s audio, "
              f"stopped={meta['stopped']}, gen {meta['seconds_generate']}s, {path.stat().st_size / 1e6:.1f} MB")

    if args.dtype == "bf16":
        tok = engine.tokenizer
        cases = []
        for text in TOKENIZER_TEXTS:
            for style in ("normal", "happy"):
                prompt = f"({STYLES[style]}){text}" if STYLES[style] else text
                cases.append({"text": text, "style": style, "ids": tok.encode(prompt) + [AUDIO_START_ID]})
        (OUT / "tokenizer.json").write_text(json.dumps(cases, ensure_ascii=False, indent=1))

        rng = []
        for seed, shape in [(697, (58, 1, 4, 64)), (42, (3, 1, 4, 64)), (0, (1, 1, 4, 64)),
                            (2**40 + 7, (5, 1, 4, 64)), (1, (7,))]:
            mx.random.seed(seed)
            bits = np.array(mx.random.normal(shape, dtype=mx.bfloat16).view(mx.uint16)).reshape(-1)
            rng.append({"seed": seed, "shape": list(shape), "bf16_bits": bits.tolist()})
        (OUT / "rng.json").write_text(json.dumps(rng))
        print("wrote tokenizer.json and rng.json")


if __name__ == "__main__":
    main()
