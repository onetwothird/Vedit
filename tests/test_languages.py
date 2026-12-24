"""Every language Whisper writes down can be chosen, and what is cut follows the language."""
import languages as L
import pytest


def test_every_language_whisper_knows_can_be_chosen():
    fw = pytest.importorskip("faster_whisper.tokenizer")
    assert L.CODES == set(fw._LANGUAGE_CODES)
    assert L.is_choice("taglish") and L.is_choice("auto") and L.is_choice("yue")
    assert not L.is_choice("xx") and not L.is_choice("") and not L.is_choice(None) and not L.is_choice(["en"])


def test_names_people_use_become_whispers_codes():
    assert L.whisper_code("Taglish") == L.whisper_code("filipino") == "tl"
    assert L.whisper_code("auto") is None and L.whisper_code(None) is None and L.whisper_code("ja") == "ja"


def test_only_english_gets_the_small_model():
    assert L.model_for("en") == "small"
    for other in ("tl", "taglish", "es", "ja", "auto"):
        assert L.model_for(other) == "large-v3", other


@pytest.mark.parametrize("language, word", [
    ("pt", "um"),   # "a", "one"
    ("de", "er"),   # "he"
    ("de", "um"),   # "around", "at"
    ("sv", "er"),   # "your"
    ("da", "er"),   # "is"
    ("no", "er"),   # "is"
    ("af", "um"),   # no list of its own: nothing but hums is cut
])
def test_a_real_word_is_never_a_hard_filler(language, word):
    assert word not in L.fillers(language)[0]


@pytest.mark.parametrize("language, sound", [
    ("en", "um"), ("tl", "uh"), ("fr", "euh"), ("de", "ähm"), ("es", "ehm"), ("ja", "えーと"), ("zh", "嗯"), ("sw", "hmm")])
def test_the_sound_people_make_while_thinking_is(language, sound):
    assert sound in L.fillers(language)[0]


def _chars(text, step=0.1, start=0.0):
    return [{"start": start + i * step, "end": start + (i + 1) * step, "text": c, "p": 0.9} for i, c in enumerate(text)]


def test_characters_become_pieces_a_person_can_read():
    got = [w["text"] for w in L.join_characters(_chars("今日は東京に行きます。楽しい"), "ja")]
    assert "".join(got) == "今日は東京に行きます。楽しい"  # nothing lost, nothing reordered
    assert got == ["今日は", "東京に", "行きます。", "楽しい"]


def test_pieces_keep_their_times_and_break_at_a_pause():
    words = _chars("你好") + _chars("世界", start=2.0)
    got = L.join_characters(words, "zh")
    assert [w["text"] for w in got] == ["你好", "世界"]
    assert got[0]["start"] == 0.0 and got[0]["end"] == pytest.approx(0.2) and got[1]["start"] == 2.0


def test_a_filler_stays_apart_so_it_can_be_cut():
    words = [{"start": 0.0, "end": 0.3, "text": "嗯", "p": 0.9}, *_chars("我们走", start=0.3)]
    assert [w["text"] for w in L.join_characters(words, "zh")] == ["嗯", "我们走"]


def test_languages_with_spaces_are_left_alone():
    words = [{"start": 0.0, "end": 0.3, "text": "Hola", "p": 0.9}, {"start": 0.3, "end": 0.6, "text": "mundo", "p": 0.9}]
    assert L.join_characters(words, "es") is words
    assert L.joiner("es") == " " and L.joiner("ja") == ""


# the same pairs are checked for the app in app/src/lib/words.test.ts
@pytest.mark.parametrize("before, after, gap", [
    ("Hello", "world", " "), ("東京に", "行きます", ""), ("你好，", "世界", ""), ("สวัสดี", "ครับ", ""), ("안녕", "하세요", " "),
    ("2026", "年", ""), ("第", "3", ""), ("iPhone", "を", " "), ("مرحبا", "بكم", " "), ("नमस्ते", "दुनिया", " "), ("", "a", "")])
def test_spaces_only_where_the_writing_has_them(before, after, gap):
    assert L.word_gap(before, after) == gap


def test_a_line_is_put_together_the_way_it_is_written():
    assert L.join_words(["今日は", "東京に", "行きます。"]) == "今日は東京に行きます。"
    assert L.join_words(["Hola", "a", "todos"]) == "Hola a todos"
    assert L.join_words([]) == ""


def test_right_to_left_text_is_recognised():
    assert L.is_rtl("مرحبا") and L.is_rtl("שלום") and not L.is_rtl("hello 你好")


def test_width_counts_wide_characters_twice_and_marks_not_at_all():
    assert L.text_width("abc") == 3 and L.text_width("東京") == 4 and L.text_width("한국") == 4
    assert L.text_width("ที่") == 1  # one letter with a vowel and a tone mark above it


def test_capitals_follow_the_language():
    assert L.upper("birinci", "tr") == "BİRİNCİ" and L.upper("birinci", "en") == "BIRINCI"
    assert L.upper("καλημέρα", "el") == "ΚΑΛΗΜΕΡΑ"
    assert L.upper("გამარჯობა", "ka") == "გამარჯობა"
    assert L.upper("straße", "de") == "STRASSE"


# the same texts are counted for the app in app/src/lib/webHelpers.test.ts
@pytest.mark.parametrize("text, words", [
    ("one two three", 3), ("", 0), ("今日は楽しい一日でした。", 6), ("ฉันไปตลาด", 1.8), ("我用 Vedit 做视频", 3.5),
    ("a" * 200, 10), ("Lebensversicherungsgesellschaft", 2)])
def test_narration_is_counted_by_characters_where_there_are_no_spaces(text, words):
    assert L.narrated_words(text) == words
