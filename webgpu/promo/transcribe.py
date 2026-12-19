import json, sys, mlx_whisper
d = sys.argv[1]
n = int(sys.argv[2])
out = {}
for i in range(1, n + 1):
    r = mlx_whisper.transcribe(f"{d}/line{i}.wav", path_or_hf_repo="mlx-community/whisper-large-v3-turbo", word_timestamps=True, language="en")
    words = [{"w": w["word"].strip(), "s": round(w["start"], 3), "e": round(w["end"], 3), "p": round(w["probability"], 3)} for seg in r["segments"] for w in seg["words"]]
    out[i] = {"text": r["text"].strip(), "words": words}
    print(f"line {i}: {r['text'].strip()}")
    print("   ", " ".join(f"{w['w']}[{w['s']:.2f}-{w['e']:.2f} p{w['p']:.2f}]" for w in words))
json.dump(out, open(f"{d}/words.json", "w"), indent=1)
