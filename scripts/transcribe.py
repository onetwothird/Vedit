#!/usr/bin/env python3
"""Word-level transcription -> transcript.json + transcript.txt (Claude-readable).

Usage:
  python transcribe.py VIDEO [--model small] [--language en] [--out DIR] [--name main]

Backends (first one installed wins): faster-whisper (recommended), openai-whisper.
  pip install faster-whisper
"""
from __future__ import annotations

import argparse
import math
import sys
import tempfile
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent))
import accel  # noqa: E402
import models  # noqa: E402
from common import die, ffmpeg_bin, need, norm_word, progress, run, save_json, ts, workdir_for  # noqa: E402
from languages import fillers, join_characters, join_words, model_for, whisper_code  # noqa: E402
from soundtracks import sound_in  # noqa: E402

# Whisper drops disfluencies unless prompted with text that contains them.
FILLER_PROMPT = "Umm, let me think, like, hmm... Okay, uh, so here's what I'm, you know, thinking."


# Bump when prompts or decoding change, so cached transcripts get redone.
TRANSCRIBE_VERSION = 5

# Tagalog/Taglish: an English filler prompt makes Whisper guess English-sounding spellings.
# A short, correctly spelled Taglish sample steers spelling and sentence structure instead.
TAGLISH_PROMPT = ("Ito ay isang usapan sa Taglish. Okay, so ngayon, pag-usapan natin kung paano natin ito gagawin. "
                  "Hindi ba mas maganda kung araw-araw na itong nararanasan ng mga Pilipino, at hindi lang kapag may kondisyon?")


def normalize_language(language: str | None) -> str | None:
    """The language code Whisper takes: the names people use (taglish, tagalog, filipino) become "tl". "auto" is None:
    Whisper listens and decides."""
    return whisper_code(language)


def default_model(language: str | None) -> str:
    """The model to use when none was asked for: "small" is fine for English, every other language needs the big one."""
    return model_for(language) if language else "small"


def _norm(text: str) -> str:
    return " ".join("".join(c for c in text.lower() if c.isalnum() or c.isspace()).split())


def echoes_prompt(words: list[tuple[str, float]], prompt: str | None) -> bool:
    """Whisper sometimes 'hears' its prompt during silence or music. Catch those fake segments.

    Fake: mostly prompt words AND low confidence (seen: avg ~0.1). Real speech that happens to use the
    same words is kept, because Whisper is confident about it (real Tagalog median ~0.9).
    """
    if not prompt or len(words) < 3:
        return False
    vocab = set(_norm(prompt).split())
    toks = [(_norm(t), p) for t, p in words if _norm(t)]
    if not toks:
        return False
    overlap = sum(1 for t, _ in toks if t in vocab) / len(toks)
    confidence = sum(p for _, p in toks) / len(toks)
    return overlap >= 0.75 and confidence < 0.35


def pick_prompt(language: str | None, keep_fillers: bool):
    code = normalize_language(language)
    if code == "tl":
        return TAGLISH_PROMPT
    return FILLER_PROMPT if keep_fillers and code == "en" else None  # it would pull any other language towards English


def extract_audio(video: str, wav: str):
    need("ffmpeg")
    run([ffmpeg_bin("ffmpeg"), "-y", "-v", "error", "-i", video, "-vn", "-filter_complex", sound_in(video) + "anull",
         "-ac", "1", "-ar", "16000", "-c:a", "pcm_s16le", wav])


def _load_wav16k(path: str):
    """16 kHz mono 16-bit WAV (what extract_audio writes) -> float32 numpy array, else None."""
    import wave
    try:
        import numpy as np
        with wave.open(path, "rb") as w:
            if w.getframerate() != 16000 or w.getnchannels() != 1 or w.getsampwidth() != 2:
                return None
            return np.frombuffer(w.readframes(w.getnframes()), np.int16).astype(np.float32) / 32768.0
    except Exception:
        return None


def snap_words(words: list[dict], audio, sr: int = 16000) -> list[dict]:
    """Move the start and end of words at a pause to where the voice really stops and starts. Whisper's times are off by up
    to half a second there: a cut would slice a word or keep dead air, and a caption would come early. Where the voice does
    not stop, the pause is closed, so nothing is cut in the middle of speech. Sound that never gets quiet (music, a game) is left alone."""
    if audio is None or not words or len(audio) < sr:
        return words
    import numpy as np
    hop = sr // 100  # 10 ms
    n = len(audio) // hop
    x = np.asarray(audio[:n * hop], np.float32)
    x = x - 0.7 * np.concatenate((x[:1], x[:-1]))  # less rumble, more of the s and t that words end with
    power = (x.reshape(n, hop) ** 2).mean(1)
    db = 10 * np.log10(np.convolve(power, np.ones(3) / 3, "same") + 1e-12)

    def quiet(a: int, b: int, *said):
        """Which of the 10 ms steps a..b are silent, against the room and the softest of the words `said` (a guest can be
        much softer than the host before them); None if unclear."""
        around = db[max(0, a - 1000):b + 1000]
        room, least = np.percentile(around, 5), np.percentile(around, 95) - 30

        def level(w: dict, before: int, after: int) -> float:
            return np.percentile(db[max(0, step(w["start"]) - before):max(step(w["end"]), step(w["start"]) + 1) + after], 90)

        # Whisper times some words almost wholly over the silence beside them: that is not how softly they are spoken, so
        # such a word is measured with the speech on its other side
        voice = min(v if (v := level(w, 0, 0)) >= least else max(v, least, level(w, 40 * (w is said[0]), 40 * (w is said[-1])))
                    for w in said)
        return db[a:b] < max(room + 4, voice - 30) if voice - room >= 9 else None

    def runs(q) -> list[tuple[int, int]]:
        edge = np.flatnonzero(np.diff(np.concatenate(([0], q.astype(np.int8), [0]))))
        return list(zip(edge[::2].tolist(), edge[1::2].tolist()))

    def step(t: float) -> int:
        return min(n - 1, max(0, round(t * 100)))

    out = [dict(w) for w in words]
    for a, b in zip(out, out[1:]):
        gap = b["start"] - a["end"]
        # words that touch: a comma or a full stop says there is a pause. Many languages are written down without them, and
        # there only a silence too long to be the stop before a t or k counts
        least = 30 if gap < 0.1 and a["text"][-1:] not in SENTENCE_END + ",;:" else 6
        lo, hi = step(max(a["start"] + 0.05, a["end"] - 0.25)), step(b["end"] - 0.05)
        q = quiet(lo, hi, a, b) if hi - lo >= 5 else None
        if q is None:
            continue
        # a pause that touches the one Whisper heard; one further on is inside the next word
        near = [(e - s, s, e) for s, e in runs(q) if e - s >= least and lo + s <= step(b["start"]) + 5 and lo + e >= step(a["end"]) - 5]
        if near:
            _, s, e = max(near)
            a["end"], b["start"] = (lo + s) / 100, (lo + e) / 100
        elif gap >= 0.1:
            s, e = step(a["end"]), step(b["start"])
            if e - s >= 5 and not quiet(s, e, a, b)[2:-2].any():  # the voice goes right through it
                a["end"] = b["start"] = (s + int(np.argmin(db[s:e]))) / 100
    first, last = out[0], out[-1]
    lo, hi = step(first["start"] - 0.3), step(first["end"] - 0.05)
    q = quiet(lo, hi, first) if hi - lo >= 5 else None
    if q is not None and (r := [e for s, e in runs(q) if e - s >= 6 and lo + s <= step(first["start"]) + 5]):
        first["start"] = (lo + max(r)) / 100
    lo, hi = step(max(last["start"] + 0.05, last["end"] - 0.25)), step(last["end"] + 0.5)
    q = quiet(lo, hi, last) if hi - lo >= 5 else None
    if q is not None and (r := [s for s, e in runs(q) if e - s >= 6 and lo + e >= step(last["end"]) - 5]):
        last["end"] = (lo + min(r)) / 100
    return out


# Seconds of audio decoded in one go. With 30, the most it takes, the model jumps over whole sentences now and then: one English
# talk came out 98 % or 40 % right depending on a tenth of a second at its start. With 20 it was 98 % every time.
CHUNK = 20
MISSED = 1.0  # seconds of voice without words before it counts as missed: word times are off by a few tenths on both sides
LONGEST = 25.0  # seconds heard in one go; the model takes 30


def _said_by(w: dict) -> float:
    """When a word is over at the latest: one letter written over eight seconds stands for a sentence that was not."""
    return min(w["end"], w["start"] + 1.2 + 0.15 * len(w["text"]))


def unheard(words: list[dict], voice: list[tuple[float, float]]) -> list[tuple[float, float]]:
    """The stretches where somebody speaks (`voice`, from the voice detector) but no words were written down."""
    gaps, at, stretched = [], 0.0, None
    for w in words:
        gaps.append((at, w["start"], stretched))
        end = _said_by(w)
        at, stretched = max(at, end), w["start"] if w["end"] - end > 0.3 else None
    gaps.append((at, float("inf"), stretched))
    out = []
    for lo, hi, from_word in gaps:
        said = [(max(a, lo), min(b, hi)) for a, b in voice if min(b, hi) > max(a, lo)]
        if sum(b - a for a, b in said) < MISSED:
            continue
        if from_word is not None:
            said[0] = (from_word, said[0][1])
        parts = []
        for a, b in said:
            if parts and b - parts[-1][0] <= LONGEST:
                parts[-1][1] = b
            else:
                n = max(1, math.ceil((b - a) / LONGEST))  # a voice without a single pause: equal parts
                parts += [[a + (b - a) * k / n, a + (b - a) * (k + 1) / n] for k in range(n)]
        out += [(a, b) for a, b in parts if b - a >= 0.5]
    return out


def filled_in(words: list[dict], stretch: tuple[float, float], new: list[dict]) -> list[dict]:
    """`words` with those heard the second time in their place. Nothing changes when nothing was heard."""
    lo, hi = stretch
    before = [w for w in words if w["start"] < lo - 1e-6]
    after = [w for w in words if w["start"] >= hi - 1e-6]
    if before and new and _norm(new[0]["text"]) == _norm(before[-1]["text"]) and new[0]["start"] - before[-1]["end"] < 0.5:
        new = new[1:]  # the end of the word before, heard twice
    if after and new and _norm(new[-1]["text"]) == _norm(after[0]["text"]) and after[0]["start"] - new[-1]["end"] < 0.5:
        new = new[:-1]
    return before + new + after if new else words


def listen_again(model, audio, words: list[dict], voice: list[tuple[float, float]], language: str | None, prompt: str | None) -> list[dict]:
    """Whisper hears long audio in chunks, once each, and now and then jumps over a sentence without a sign. Every stretch with
    a voice but no words is heard again by itself. What it is not sure of (music, a crowd) is left out."""
    left = max(120.0, len(audio) / 16000 / 4)  # seconds: a game full of voices must not take twice as long
    for lo, hi in unheard(words, voice):
        if hi - lo > left:
            continue
        left -= hi - lo
        off = max(0.0, lo - 0.2)
        segs, _ = model.transcribe(audio[int(off * 16000):int((hi + 0.2) * 16000)], language=language, word_timestamps=True,
                                   initial_prompt=prompt, condition_on_previous_text=False, beam_size=5, vad_filter=False)
        new = []
        for s in segs:
            heard = [(w.word, w.probability) for w in s.words or []]
            # "probably silence" alone says little: whole clear sentences get it. With words it is unsure of, it is a guess
            guess = s.no_speech_prob > 0.6 and s.avg_logprob < -0.3
            if (not heard or guess or s.avg_logprob < -1.0 or s.compression_ratio > 2.4
                    or sum(p for _, p in heard) / len(heard) < 0.4 or echoes_prompt(heard, prompt)):
                continue
            new += [{"start": off + w.start, "end": min(off + w.end, hi + 0.2), "text": w.word.strip(), "p": round(w.probability, 3)}
                    for w in s.words if off + w.start < hi]
        words = filled_in(words, (lo, hi), new)
    return words


def voice_in(audio) -> list[tuple[float, float]]:
    """When somebody speaks, in seconds: the voice detector that comes with faster-whisper."""
    from faster_whisper.vad import VadOptions, get_speech_timestamps  # type: ignore
    found = get_speech_timestamps(audio, VadOptions(min_silence_duration_ms=160, speech_pad_ms=30))
    return [(v["start"] / 16000, v["end"] / 16000) for v in found]


def transcribe_words(wav: str, model_name: str, language: str | None, keep_fillers: bool):
    try:
        from faster_whisper import BatchedInferencePipeline, WhisperModel  # type: ignore
        audio = _load_wav16k(wav)  # hand over samples: avoids PyAV decoding (breaks on some av versions)

        def run(plan):
            name, device = plan["model"], plan["device"]
            print(f"[transcribe] faster-whisper model={name} device={device} compute={plan['compute']} "
                  f"batch={plan['batch']}", file=sys.stderr)
            if models.is_installed(name):  # managed download (Studio): load the local folder
                model = WhisperModel(str(models.model_dir() / name), device=device, compute_type=plan["compute"])
            else:  # plain CLI: faster-whisper downloads into the same managed folder
                model = WhisperModel(name, device=device, compute_type=plan["compute"],
                                     download_root=str(models.model_dir()))
            # nobody named the language: hear it first, so the prompt and the decoding are for the right one
            spoken = language or (model.detect_language(audio, language_detection_segments=4)[0] if audio is not None else None)
            prompt = pick_prompt(spoken, keep_fillers)
            # batched: speech is cut into chunks at the silences (which are skipped) and the chunks decoded together
            segs, info = BatchedInferencePipeline(model).transcribe(
                audio if audio is not None else wav, language=spoken, word_timestamps=True, initial_prompt=prompt,
                condition_on_previous_text=False, beam_size=5, batch_size=plan["batch"], chunk_length=CHUNK)
            words = []
            for s in segs:  # lazy: GPU errors (missing CUDA/cuBLAS DLLs) show up here, not at load
                if echoes_prompt([(w.word, w.probability) for w in s.words or []], prompt):
                    print(f"\n[transcribe] dropped fake caption (repeats the prompt): {s.text.strip()}", file=sys.stderr)
                    continue
                for w in s.words or []:
                    words.append({"start": w.start, "end": w.end, "text": w.word.strip(), "p": round(w.probability, 3)})
                print(f"\r[transcribe] {ts(s.end)}", end="", file=sys.stderr)
                if info.duration:
                    progress("transcribe", 100 * s.end / info.duration, "Transcribing")
            print(file=sys.stderr)
            if audio is not None:
                found = len(words)
                words = listen_again(model, audio, words, voice_in(audio), info.language, prompt)
                if len(words) != found:
                    print(f"[transcribe] {len(words) - found:+d} words from speech that was missed at first", file=sys.stderr)
            return snap_words(words, audio), info.language

        if accel.gpu_ready():
            try:
                return run(accel.speech_plan(model_name, on_gpu=True))
            except (RuntimeError, OSError) as e:  # out of GPU memory, a driver too old: fall back instead of crashing
                print(f"\n[transcribe] GPU not usable ({e}); using CPU instead", file=sys.stderr)
        return run(accel.speech_plan(model_name, on_gpu=False))
    except ImportError:
        pass
    try:
        import whisper  # type: ignore
        print(f"[transcribe] openai-whisper model={model_name}", file=sys.stderr)
        model = whisper.load_model(model_name)
        prompt = pick_prompt(language, keep_fillers)
        res = model.transcribe(wav, language=language, word_timestamps=True, initial_prompt=prompt,
                               condition_on_previous_text=False)
        words = [{"start": w["start"], "end": w["end"], "text": w["word"].strip(), "p": round(w.get("probability", 1), 3)}
                 for s in res["segments"]
                 if not echoes_prompt([(w["word"], w.get("probability", 1)) for w in s.get("words", [])], prompt)
                 for w in s.get("words", [])]
        return snap_words(words, _load_wav16k(wav)), res.get("language")
    except ImportError:
        die("No transcription backend. Install one:  pip install faster-whisper")


def mark_fillers(words: list[dict], language: str | None = None):
    hard, soft, phrases = fillers(language)
    n = [norm_word(w["text"]) for w in words]
    for i, w in enumerate(words):
        w["filler"] = "hard" if n[i] in hard else ("soft" if n[i] in soft else None)
    for a, b in phrases:
        for i in range(len(words) - 1):
            if n[i] == a and n[i + 1] == b:
                words[i]["filler"] = words[i + 1]["filler"] = "soft"


SENTENCE_END = ".?!。？！｡؟۔।॥။።"  # also Chinese and Japanese, Arabic and Urdu, Hindi, Burmese, Amharic


def sentences(words: list[dict], gap: float = 0.6, max_words: int = 40) -> list[dict]:
    out, cur = [], []
    for i, w in enumerate(words):
        if cur and (w["start"] - words[i - 1]["end"] > gap or len(cur) >= max_words):
            out.append(cur)
            cur = []
        cur.append(i)
        if w["text"][-1:] in SENTENCE_END and len(cur) >= 3:
            out.append(cur)
            cur = []
    if cur:
        out.append(cur)
    return [{"w0": c[0], "w1": c[-1], "start": words[c[0]]["start"], "end": words[c[-1]]["end"],
             "text": join_words([words[j]["text"] for j in c])} for c in out]


def flag_retakes(words: list[dict], sents: list[dict], k: int = 3, lookahead: int = 3):
    """A sentence whose opening k content-words reappear at the start of a later nearby sentence
    is probably a flubbed take. Usually keep the LAST take."""
    def head(s):
        toks = [norm_word(words[j]["text"]) for j in range(s["w0"], s["w1"] + 1) if not words[j]["filler"]]
        return tuple(t for t in toks if t)[:k]
    heads = [head(s) for s in sents]
    for i, h in enumerate(heads):
        if len(h) < k:
            continue
        for j in range(i + 1, min(len(sents), i + 1 + lookahead)):
            if heads[j] == h:
                sents[i]["retake_of_later"] = j
                break


def write_txt(path: Path, data: dict):
    words, sents = data["words"], data["sentences"]
    lines = [f"# Transcript: {Path(data['source']).name}  ({ts(data['duration'])}, lang={data['language']})",
             "# Format: [start → end] #firstWord-lastWord  text     {um}=hard filler  (like)=soft filler",
             "# Use word numbers in edl.json clips: {\"src\": \"%s\", \"words\": [first, last]}" % data["name"], ""]
    prev_end = 0.0
    for si, s in enumerate(sents):
        g = s["start"] - prev_end
        if g >= 0.6:
            lines.append(f"      ⏸ {g:.1f}s pause")
        toks = []
        for j in range(s["w0"], s["w1"] + 1):
            w = words[j]
            t = w["text"]
            if w["filler"] == "hard":
                t = "{" + t + "}"
            elif w["filler"] == "soft":
                t = "(" + t + ")"
            if w["p"] < 0.4:
                t += "?"
            toks.append(t)
        flag = f"   ⚠ possible flubbed take (redone at sentence starting #{sents[s['retake_of_later']]['w0']})" \
            if "retake_of_later" in s else ""
        lines.append(f"[{ts(s['start'])} → {ts(s['end'])}] #{s['w0']}-{s['w1']}  {' '.join(toks)}{flag}")
        prev_end = s["end"]
    if data["duration"] - prev_end >= 0.6:
        lines.append(f"      ⏸ {data['duration'] - prev_end:.1f}s pause (end)")
    path.write_text("\n".join(lines) + "\n", encoding="utf-8")


def build(video: str, words: list[dict], language: str | None, name: str, duration: float) -> dict:
    words = join_characters([w for w in words if w["text"]], language)
    for i, w in enumerate(words):
        w["i"] = i
        w["start"], w["end"] = round(w["start"], 3), round(max(w["end"], w["start"] + 0.02), 3)
    mark_fillers(words, language)
    sents = sentences(words)
    flag_retakes(words, sents)
    return {"source": str(Path(video).resolve()), "name": name, "language": language, "duration": duration,
            "words": words, "sentences": sents}


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("video")
    ap.add_argument("--model", default=None, help="tiny|base|small|medium|large-v3|distil-large-v3 (default: small for English, else large-v3)")
    ap.add_argument("--language", default=None, help="language spoken, e.g. en, tl, es, ja (taglish and tagalog mean tl; auto: listen and decide)")
    ap.add_argument("--name", default="main", help="source alias used in edl.json")
    ap.add_argument("--out", default=None, help="work dir (default: <video>.edit/)")
    ap.add_argument("--no-fillers", action="store_true", help="don't bias Whisper toward transcribing um/uh")
    a = ap.parse_args()
    a.model = a.model or default_model(a.language)  # before "auto" becomes None: a language to be found needs the big model
    a.language = normalize_language(a.language)

    from common import ffprobe
    info = ffprobe(a.video)
    wd = workdir_for(a.video, a.out)
    with tempfile.TemporaryDirectory() as td:
        wav = str(Path(td) / "a.wav")
        extract_audio(a.video, wav)
        progress("transcribe", 0, "Transcribing")
        words, lang = transcribe_words(wav, a.model, a.language, not a.no_fillers)
        progress("transcribe", 100, "Transcribed")
    data = build(a.video, words, lang, a.name, info["duration"])
    # what produced this transcript, so auto.py can redo it when the model/language/prompt changes
    data["made_with"] = {"model": a.model, "language": a.language, "version": TRANSCRIBE_VERSION}
    save_json(data, wd / f"transcript.{a.name}.json")
    write_txt(wd / f"transcript.{a.name}.txt", data)
    hard = sum(1 for w in data["words"] if w["filler"] == "hard")
    print(f"[transcribe] {len(data['words'])} words, {len(data['sentences'])} sentences, {hard} hard fillers "
          f"-> {wd / f'transcript.{a.name}.txt'}")


if __name__ == "__main__":
    main()
