"""Suggesting a category from what a video turns out to be: mostly speech, fast action, or an edited, cut-heavy event."""
import pytest

from common import ffprobe, load_json, save_json, workdir_for
from suggest import CUTS, MOTION, SPEECH, suggest_category, suggestion_for
from test_activity import make_clip, workdir


def test_the_three_shapes():
    assert suggest_category(0.8, 0.1, 0.01) == "talk"
    assert suggest_category(0.1, 0.7, 0.01) == "game"
    assert suggest_category(0.1, 0.5, 0.08) == "event"


def test_quiet_and_still_is_talk():
    assert suggest_category(0.0, 0.0, 0.0) == "talk"


def test_boundaries_are_deterministic():
    assert suggest_category(SPEECH, 1.0, 1.0) == "talk"          # enough speech always wins
    assert suggest_category(SPEECH - 0.01, MOTION, 0.0) == "game"  # motion at its threshold counts
    assert suggest_category(SPEECH - 0.01, 0.0, CUTS) == "event"   # so do cuts
    assert suggest_category(SPEECH - 0.01, MOTION, CUTS) == "event"  # cuts outrank motion: a montage is not gameplay


def _with_words(wd, video, n_seconds, words_per_second=2):
    words = [{"word": "w", "start": s + k / 4, "end": s + k / 4 + 0.2}
             for s in range(n_seconds) for k in range(words_per_second)]
    save_json({"source": str(video), "words": words}, wd / "transcript.main.json")


@pytest.fixture(scope="module")
def action_clip(tmp_path_factory):
    d = tmp_path_factory.mktemp("action")
    return make_clip(d / "action.mp4", duration=40, motion=[(0, 40)], audio="quiet"), d


def test_fast_action_without_speech_looks_like_gameplay(action_clip):
    video, d = action_clip
    assert suggestion_for(workdir(d, video), "talk") == "game"


def test_no_suggestion_when_the_choice_already_fits(action_clip):
    video, d = action_clip
    assert suggestion_for(workdir(d, video), "game") is None


def test_a_talking_video_is_not_second_guessed(action_clip):
    video, d = action_clip
    wd = workdir(d, video)
    _with_words(wd, video, 40)
    try:
        assert suggestion_for(wd, "talk") is None
        assert suggestion_for(wd, "webinar") is None
        assert suggestion_for(wd, "game") == "talk"
    finally:
        (wd / "transcript.main.json").unlink()


def test_a_still_quiet_video_with_talk_chosen_gets_no_suggestion(tmp_path):
    video = make_clip(tmp_path / "still.mp4", duration=20)
    assert suggestion_for(workdir(tmp_path, video), "talk") is None
    assert ffprobe(video)["duration"] > 0


def test_a_missing_video_gives_no_suggestion(tmp_path):
    wd = tmp_path / "wd"
    wd.mkdir()
    assert suggestion_for(wd, "talk") is None


def test_the_highlights_step_measures_and_the_server_only_reads(action_clip, monkeypatch, tmp_path):
    """Measuring can decode the whole video twice: never on the server's one event thread."""
    from conftest import run_script

    video, d = action_clip
    wd = workdir(d, video)
    run_script("highlights.py", video, "--out", wd, "--category", "talk")
    data = load_json(wd / "highlights.json")
    assert data["suggestion"] == "game"
    run_script("highlights.py", video, "--out", wd)
    assert "suggestion" not in load_json(wd / "highlights.json")

    import studio_server
    from studio_projects import create_project, use_home

    monkeypatch.setattr("suggest.suggestion_for", lambda *a: pytest.fail("measured on the server"))
    monkeypatch.setattr("suggest.motion_raw", lambda *a: pytest.fail("measured on the server"))
    engine = studio_server.Engine("t")
    try:
        with use_home(tmp_path / "home"):
            p = create_project(video, "en", "reels", "clip")
            folder = workdir_for(p.source)
            for stored, told in (("game", "game"), ("nonsense", None), (["x"], None), (None, None)):
                save_json({"highlights": [], "reason": "none", "suggestion": stored}, folder / "highlights.json")
                assert engine._finish_analyze(p)["suggestion"] == told
    finally:
        engine.close()
