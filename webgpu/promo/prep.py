"""timeline.json (from promo.ts) + words.json (Whisper word timestamps) -> data.js for the video page.

Each display token gets [s, e] in seconds from its line's start. Pause tags become pause chips
that light up when the pause is reached. Usage: prep.py <takeDir> <out data.js> <audioAt> <tail>
"""
import json, re, sys

take, out, audio_at, tail = sys.argv[1], sys.argv[2], float(sys.argv[3]), float(sys.argv[4])
tl = json.load(open(f"{take}/timeline.json"))
words = json.load(open(f"{take}/words.json"))
NUM = {"two": "2", "four": "4", "one": "1"}
FILLERS = {"hmm", "hm", "mm", "mmm", "um", "uh", "erm"}
PAUSE = {"200": ("·", "0.2s"), "500": ("··", "0.5s"), "900": ("···", "0.9s")}


def norm(s):
    s = s.lower()
    s = re.sub(r"[^a-z0-9]", "", s)
    return s


def wnorm(s):
    n = norm(s)
    return NUM.get(n, n)


lines = []
for i, L in enumerate(tl["lines"], start=1):
    ws = words[str(i)]["words"]
    parts = re.split(r"\s+", L.get("display", L["text"]).strip())
    tokens, k = [], 0
    for p in parts:
        m = re.fullmatch(r"<p:(\d+)>", p)
        if m:
            dots, label = PAUSE[m.group(1)]
            tokens.append({"kind": "pause", "dots": dots, "label": label})
            continue
        target = norm(p)
        # Whisper drops fillers ("Hmm"): if the next Whisper word is not this token, the filler
        # takes the time before it (up to a short pause) and consumes nothing.
        if target in FILLERS and k < len(ws) and not wnorm(ws[k]["w"]).startswith(target[:2]):
            prev_end = next((t["e"] for t in reversed(tokens) if t.get("e") is not None), 0.0)
            tokens.append({"kind": "word", "text": p, "s": prev_end, "e": max(prev_end, ws[k]["s"] - 0.3)})
            continue
        got, start, end = "", None, None
        while k < len(ws) and len(got) < len(target):
            w = ws[k]
            got += wnorm(w["w"])
            start = w["s"] if start is None else start
            end = w["e"]
            k += 1
        if got != target:
            print(f"  line {i}: '{p}' matched '{got}'", file=sys.stderr)
        tokens.append({"kind": "word", "text": p, "s": start, "e": end})
    # pauses light up when the previous word ends; fill any unmatched word from its neighbour
    for j, tk in enumerate(tokens):
        if tk["kind"] == "pause" or tk.get("s") is None:
            prev = next((t for t in reversed(tokens[:j]) if t.get("e") is not None), None)
            tk["s"] = prev["e"] if prev else 0.0
            tk["e"] = tk["s"]
    if k != len(ws):
        print(f"  line {i}: {len(ws) - k} Whisper words left over", file=sys.stderr)
    print(f"line {i}: " + " ".join(f"{t.get('text', t.get('dots'))}@{t['s']:.2f}" for t in tokens), file=sys.stderr)
    lines.append({**{k2: L[k2] for k2 in ("speaker", "tone", "seed", "start", "duration", "peaks", "levels")}, "tokens": tokens})

end_audio = audio_at + tl["total"]
timing = {
    "audioAt": audio_at,
    "endIn": [end_audio + 0.55, end_audio + 1.35],
    "total": round(end_audio + tail, 3),
}
with open(out, "w") as f:
    f.write("window.PROMO = " + json.dumps({"fps": tl["fps"], "timing": timing, "lines": lines}) + ";\n")
print(json.dumps(timing), file=sys.stderr)
