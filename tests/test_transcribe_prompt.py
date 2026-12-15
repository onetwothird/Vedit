"""Tagalog prompt choice and the guard against Whisper repeating its own prompt."""
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
from transcribe import FILLER_PROMPT, TAGLISH_PROMPT, echoes_prompt, pick_prompt  # noqa: E402


def test_tagalog_gets_taglish_prompt_not_english():
    assert pick_prompt("tl", True) == TAGLISH_PROMPT
    assert pick_prompt("fil", False) == TAGLISH_PROMPT
    assert pick_prompt("en", True) == FILLER_PROMPT
    assert pick_prompt("en", False) is None


def test_drops_low_confidence_prompt_echo():
    # what large/small Whisper produced on a 3 s beep with the Taglish prompt
    fake = [("Hindi", 0.0), ("ba", 0.002), ("mas", 0.004), ("maganda", 0.018), ("kung", 0.001),
            ("paano", 0.012), ("natin", 0.374), ("ito", 0.336), ("gagawin?", 0.142)]
    assert echoes_prompt(fake, TAGLISH_PROMPT)


def test_keeps_real_speech_that_uses_prompt_words():
    real = [("Hindi", 0.95), ("ba", 0.9), ("natin", 0.92), ("ito", 0.88), ("gagawin?", 0.9)]
    assert not echoes_prompt(real, TAGLISH_PROMPT)


def test_keeps_low_confidence_words_that_are_not_the_prompt():
    mumbled = [("oh", 0.2), ("hindi", 0.3), ("na", 0.1), ("talaga", 0.2), ("eh", 0.1)]
    assert not echoes_prompt(mumbled, TAGLISH_PROMPT)


def test_no_prompt_or_short_segment_is_never_dropped():
    assert not echoes_prompt([("Hindi", 0.0), ("ba", 0.0), ("mas", 0.0)], None)
    assert not echoes_prompt([("Hindi", 0.0), ("ba", 0.0)], TAGLISH_PROMPT)


def test_taglish_and_tagalog_are_whisper_tl_and_get_the_big_model_by_default():
    from transcribe import default_model, normalize_language
    for name in ("tl", "taglish", "Taglish", "fil", "tagalog", "Filipino"):
        assert normalize_language(name) == "tl", name
        assert default_model(name) == "large-v3", name
    assert normalize_language("en") == "en" and default_model("en") == "small"
    assert normalize_language(None) is None and default_model(None) == "small"
    assert pick_prompt(normalize_language("taglish"), False) == TAGLISH_PROMPT


def test_the_cli_takes_taglish_and_picks_the_model_from_the_language(monkeypatch):
    import auto
    import transcribe
    for lang, model in (("taglish", "large-v3"), ("tl", "large-v3"), ("en", "small"), (None, "small")):
        a = auto.resolve_args(type("A", (), {"language": lang, "model": None})())
        assert (a.language, a.model) == ("tl" if lang in ("taglish", "tl") else lang, model)
    keep = auto.resolve_args(type("A", (), {"language": "tl", "model": "medium"})())
    assert keep.model == "medium", "a model you ask for is kept"
    assert transcribe.TRANSCRIBE_VERSION >= 4
