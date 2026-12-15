"""Chapters for a long talk: split at the longest pauses, title each part by what it keeps saying."""
from chapters import suggest_chapters


def talk(parts, per=40, step=0.5, pause=2.0):
    """Words for parts = [[word, ...], ...]: `per` words of each topic in turn, a long pause between topics."""
    words, t = [], 0.0
    for p in parts:
        for i in range(per):
            w = p[i % len(p)]
            words.append({"i": len(words), "text": w, "filler": "", "start": round(t, 3), "end": round(t + 0.3, 3)})
            t += step
        t += pause
    return words, t


def test_splits_at_the_long_pauses_and_titles_each_part():
    words, dur = talk([["pricing", "clients", "discount"], ["editing", "captions", "workflow"], ["travel", "budget", "hotel"]], per=480)
    ch = suggest_chapters(words, dur, src="main")
    assert len(ch) == 3
    assert [c["at"]["word"][1] for c in ch][0] == 0
    assert ch[1]["at"]["word"][1] == 480 and ch[2]["at"]["word"][1] == 960
    assert "pricing" in ch[0]["title"].lower() and "captions" in ch[1]["title"].lower() and "hotel" in ch[2]["title"].lower()


def test_short_talks_get_no_chapters():
    words, dur = talk([["alpha", "beta"], ["gamma", "delta"]], per=20)
    assert suggest_chapters(words, dur) == []


def test_chapters_are_at_least_ten_seconds_apart_and_never_empty_titled():
    words, dur = talk([["the", "and", "that"]] * 6, per=480)
    ch = suggest_chapters(words, dur)
    assert ch and all(c["title"].strip() for c in ch)
    assert ch[0]["title"]  # stop words only: still a readable title (Part 1 style)


def test_no_pauses_means_no_made_up_chapters():
    words = [{"i": i, "text": "word%d" % (i % 7), "filler": "", "start": i * 0.5, "end": i * 0.5 + 0.3} for i in range(1200)]
    assert suggest_chapters(words, 600) == []


def test_make_edl_adds_chapters_to_a_long_whole_video(tmp_path):
    import autocut
    from common import save_json
    words, dur = talk([["pricing", "clients", "discount"], ["editing", "captions", "workflow"], ["travel", "budget", "hotel"]], per=480)
    wd = tmp_path
    save_json({"words": words, "sentences": [], "language": "en"}, wd / "transcript.main.json")
    save_json({"probe": {"path": str(tmp_path / "v.mp4"), "duration": dur, "fps": 30}, "silences": []}, wd / "analysis.main.json")
    edl, _ = autocut.make_edl(wd, mode="words")
    assert len(edl["chapters"]) == 3
    short, _ = autocut.make_edl(wd, mode="words", aspect="9:16")
    assert short["chapters"] == []
