# faster-whisper(CPU)로 자막을 만든다. 사용: python transcribe.py --model medium --in a.wav --out t.json
import argparse
import json
import sys


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--model", default="medium")
    ap.add_argument("--in", dest="infile", required=True)
    ap.add_argument("--out", dest="outfile", required=True)
    args = ap.parse_args()

    from faster_whisper import WhisperModel

    model = WhisperModel(args.model, device="cpu", compute_type="int8")
    segments, info = model.transcribe(args.infile, word_timestamps=True)  # 언어는 자동 감지
    out = {"language": info.language, "segments": []}
    for seg in segments:
        words = [
            {"start": round(w.start, 3), "end": round(w.end, 3), "word": w.word}
            for w in (seg.words or [])
        ]
        out["segments"].append(
            {"start": round(seg.start, 3), "end": round(seg.end, 3), "text": seg.text, "words": words}
        )
    with open(args.outfile, "w", encoding="utf-8") as f:
        json.dump(out, f, ensure_ascii=False, indent=2)


if __name__ == "__main__":
    sys.exit(main())
