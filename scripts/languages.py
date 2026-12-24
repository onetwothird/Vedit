"""The languages people can say their video is in, and what changes with them.

Whisper writes down 100 languages. What Vedit does with the words has to follow the language too: "um" is a sound to cut
in English but means "a" in Portuguese, "er" means "he" in German, and Japanese or Thai put no spaces between words.
The app keeps the same list, with each language's own name, in app/src/lib/languages.ts (a test compares them).
"""
from __future__ import annotations

import re
import unicodedata

from common import is_word_char

AUTO = "auto"  # Whisper listens to the first half minute and decides

# every code Whisper takes ("jw" is its name for Javanese)
CODES = frozenset("""
af am ar as az ba be bg bn bo br bs ca cs cy da de el en es et eu fa fi fo fr gl gu ha haw he hi hr ht hu hy id is it ja
jw ka kk km kn ko la lb ln lo lt lv mg mi mk ml mn mr ms mt my ne nl nn no oc pa pl ps pt ro ru sa sd si sk sl sn so sq
sr su sv sw ta te tg th tk tl tr tt uk ur uz vi yi yo yue zh
""".split())
# what a project may be set to: any of those, Tagalog mixed with English, or "listen and decide"
CHOICES = CODES | {"taglish", AUTO}

ALIASES = {"taglish": "tl", "tagalog": "tl", "filipino": "tl", "fil": "tl", "jv": "jw", "nb": "no", "iw": "he", "in": "id"}

# written without spaces between words
NO_SPACES = frozenset({"zh", "yue", "ja", "th", "lo", "my", "km", "bo"})


def is_choice(language: object) -> bool:
    return isinstance(language, str) and language in CHOICES


def whisper_code(language: str | None) -> str | None:
    """The code Whisper takes for a choice or a name people use; None lets it decide."""
    if not language:
        return None
    key = language.strip().lower()
    return None if key == AUTO else ALIASES.get(key, key)


def model_for(language: str | None) -> str:
    """"small" is fine for English. Every other language, and a language nobody named, needs the big one."""
    return "small" if whisper_code(language) == "en" else "large-v3"


def joiner(language: str | None) -> str:
    """What stands between two words in this language."""
    return "" if whisper_code(language) in NO_SPACES else " "


# --- fillers ------------------------------------------------------------------------------------------------------
# hard: a sound that is never a word in that language, so it can be cut without asking. Anything that also means
# something ("um" in Portuguese, "er" in German, "eh" and "ah" as real interjections) stays out.
# soft: a filler only sometimes; marked, never cut by itself.
_HUMS = {"hmm", "hm", "hmmm", "mm", "mmm", "mhm"}  # nobody spells a word this way
_ENGLISH = _HUMS | {"um", "umm", "uh", "uhh", "uhm", "erm", "er", "ah", "ahh", "eh"}
_HARD: dict[str, set[str]] = {
    "en": _ENGLISH,
    "tl": _ENGLISH,  # Taglish hesitates in English; "eh" is handled below
    "es": {"ehm", "ehh", "eeh", "emm", "mmm", "uhm"},
    "pt": {"hã", "hum", "ahn", "ãh", "éé", "uhm", "ehm"},
    "fr": {"euh", "heu", "euhh", "hum", "hem"},
    "de": {"äh", "ähm", "ääh", "öh", "öhm", "hm", "ähh"},
    "it": {"ehm", "ehmm", "uhm", "mmh"},
    "nl": {"uh", "uhm", "ehm", "eh", "euh"},
    "sv": {"öh", "öhm", "eh", "ehm"},
    "da": {"øh", "øhm", "øhh"},
    "no": {"eh", "ehm", "øh", "øhm"},
    "fi": {"öö", "ööh", "ääh", "öh"},
    "pl": {"yyy", "yy", "eee", "ee", "yhm"},
    "cs": {"ehm", "eee", "ee", "hmm"},
    "ro": {"ăă", "ăăă", "îî", "ăm"},
    "hu": {"öö", "ööö", "őő", "ööm"},
    "tr": {"ııı", "ıı", "eee", "ıhm", "eeee"},
    "ru": {"эээ", "ээ", "эм", "эмм", "ммм", "мм", "хм", "гм"},
    "uk": {"еее", "ее", "ем", "емм", "ммм", "мм", "хм"},
    "el": {"εεε", "εε", "εμ", "χμ"},
    "id": {"eee", "ee", "emm", "ehm"},
    "ms": {"eee", "emm", "ehm"},
    "vi": {"ờm", "ừm", "ờờ"},
    "ja": {"えーと", "えーっと", "えっと", "ええと", "えー", "えーー", "うーん", "うーんと", "んー"},
    "ko": {"음", "으음", "흠", "음음"},
    "zh": {"嗯", "呃", "嗯嗯", "呃呃", "唔"},
    "yue": {"嗯", "呃"},
    "th": {"เอ่อ", "อืม", "อ่า", "เอิ่ม"},
    "hi": {"उम्म", "उम", "अम्म", "हम्म"},
    "ar": {"اممم", "امم", "اه", "ااا", "ممم"},
    "he": {"אהה", "אממ", "אמ", "הממ"},
}
_SOFT: dict[str, set[str]] = {
    "en": {"like", "so", "basically", "actually", "literally", "right", "okay", "ok", "well"},
    "es": {"este", "pues", "bueno", "eh"},
    "pt": {"tipo", "né", "então", "bom"},
    "fr": {"ben", "bah", "enfin", "genre", "voilà"},
    "de": {"also", "halt", "eben", "naja", "eh"},
    "it": {"cioè", "allora", "tipo", "insomma", "eh"},
    "ja": {"あの", "あのー", "まあ", "なんか"},
    "ko": {"어", "그", "저기", "막"},
    "zh": {"那个", "这个", "然后", "就是"},
}
_SOFT["tl"] = _SOFT["en"] | {"ano", "parang", "kasi", "ganun"}
_PHRASES: dict[str, list[tuple[str, str]]] = {
    "en": [("you", "know"), ("i", "mean"), ("kind", "of"), ("sort", "of")],
}
_PHRASES["tl"] = _PHRASES["en"]


def fillers(language: str | None) -> tuple[set[str], set[str], list[tuple[str, str]]]:
    """(hard fillers, soft fillers, two-word soft fillers) of a language, as `norm_word` spells them. A language without
    a list of its own only loses its hums: cutting nothing is better than cutting a word. No language at all (an old
    transcript) is treated as English, as it always was."""
    code = whisper_code(language) or "en"
    return _HUMS | _HARD.get(code, set()), _SOFT.get(code, set()), _PHRASES.get(code, [])


# --- what makes a good clip ----------------------------------------------------------------------------------------
# hook: words that open a clip strongly; direct: talking to the viewer; dangling: a clip must not stop on one of these.
# English and Filipino are in highlights.py. A language not listed is still judged by questions, numbers, loudness,
# pace and length.
_CUES: dict[str, tuple[str, str, str]] = {
    "es": ("nadie nunca secreto error verdad cómo qué mejor peor para", "tú tu te ti usted ustedes vosotros",
           "y o pero porque que entonces con de para"),
    "pt": ("ninguém nunca segredo erro verdade como porquê melhor pior pare", "você vocês tu te teu seu",
           "e ou mas porque que então com de para"),
    "fr": ("personne jamais secret erreur vérité pourquoi comment meilleur pire arrêtez", "tu te toi vous votre vos ton",
           "et ou mais parce que donc avec de pour"),
    "de": ("niemand nie geheimnis fehler wahrheit warum wie beste schlimmste stopp", "du dich dir dein ihr euch sie",
           "und oder aber weil dass also mit von für"),
    "it": ("nessuno mai segreto errore verità perché come migliore peggiore basta", "tu ti te voi vi tuo",
           "e o ma perché che quindi con di per"),
    "nl": ("niemand nooit geheim fout waarheid waarom hoe beste slechtste stop", "jij je jou jullie jouw u",
           "en of maar omdat dat dus met van voor"),
    "id": ("nggak rahasia kesalahan kenapa mengapa bagaimana gimana jangan terbaik terburuk", "kamu kalian anda lo lu",
           "dan atau tapi karena bahwa jadi dengan untuk yang"),
    "ms": ("rahsia kesilapan kenapa mengapa bagaimana jangan terbaik terburuk", "awak kamu anda korang",
           "dan atau tapi kerana bahawa jadi dengan untuk yang"),
    "vi": ("bí mật sai sao đừng nhất", "bạn các", "và hoặc nhưng vì rằng nên với cho"),
    "tr": ("kimse asla sır hata gerçek neden nasıl dur en", "sen siz sana size senin sizin", "ve veya ama çünkü ki ile için"),
    "pl": ("nikt nigdy sekret błąd prawda dlaczego jak najlepszy najgorszy stop", "ty ci cię wy wam twój",
           "i lub ale bo że więc z dla"),
    "ru": ("никто никогда секрет ошибка правда почему как лучший худший стоп", "ты тебе тебя вы вам вас",
           "и или но потому что поэтому с для"),
    "uk": ("ніхто ніколи секрет помилка правда чому як найкращий найгірший стоп", "ти тобі тебе ви вам вас",
           "і й або але бо що тому з для"),
    "hi": ("कोई कभी राज़ गलती सच क्यों कैसे रुको", "तुम आप तू आपको तुम्हें आपका", "और या लेकिन क्योंकि कि तो के"),
    "ar": ("سر خطأ الحقيقة لماذا كيف أفضل أسوأ توقف", "أنت انت لك أنتم", "و أو لكن لأن أن مع من في"),
    "ko": ("비밀 실수 진실 왜 어떻게 절대 최고 최악", "당신 여러분 너", "그리고 하지만 그래서 근데"),
}


def cues(language: str | None) -> tuple[set[str], set[str], set[str]]:
    """(hook words, words to the viewer, words a clip must not stop on) of a language; empty for one without a list."""
    hook, direct, dangling = _CUES.get(whisper_code(language) or "", ("", "", ""))
    return set(hook.split()), set(direct.split()), set(dangling.split())


# --- writing without spaces ---------------------------------------------------------------------------------------
_CLOSING = "、。，．！？!?,.…」』）)】》〉ๆฯ၊။།"
_OPENING = "「『（(【《〈"


def _kind(ch: str) -> str:
    """Which script a character is in, as far as it says where one word ends: Japanese grammar is written in hiragana
    after a word that starts in kanji or katakana."""
    o = ord(ch)
    if 0x3040 <= o <= 0x309F:
        return "hira"
    if 0x30A0 <= o <= 0x30FF:
        return "kata"
    if 0x4E00 <= o <= 0x9FFF or 0x3400 <= o <= 0x4DBF or ch == "々":
        return "han"
    return "latin" if ch.isascii() and ch.isalnum() else "other"


def join_characters(words: list[dict], language: str | None, max_chars: int = 5, gap: float = 0.25) -> list[dict]:
    """Whisper times languages without spaces one or two characters at a time. Put them together into pieces a person can
    read, click and cut: a new piece starts after punctuation or a pause, at a new word (in Japanese, where the writing
    goes back from hiragana to kanji or katakana), or when the piece is full. A filler stays a piece of its own."""
    if joiner(language) == " ":
        return words
    hard = fillers(language)[0]
    out: list[dict] = []
    for w in words:
        text = w["text"]
        if out and text:
            last = out[-1]
            a, b = last["text"], text
            closes = b[0] in _CLOSING
            starts = (a[-1:] in _CLOSING or b[0] in _OPENING or w["start"] - last["end"] > gap
                      or len(a) + len(b) > max_chars
                      or (_kind(a[-1]) == "hira" and _kind(b[0]) in ("han", "kata", "latin"))
                      or (_kind(a[-1]) == "latin") != (_kind(b[0]) == "latin")
                      or "".join(filter(is_word_char, a)) in hard or b in hard)
            if closes or not starts or a[-1:] in _OPENING:
                out[-1] = {**last, "text": a + b, "end": w["end"], "p": round(min(last["p"], w["p"]), 3)}
                continue
        out.append(dict(w))
    return out


# --- putting words together on screen -----------------------------------------------------------------------------
# These go by the letters themselves, not by the project's language: a Japanese video may say an English word, and
# transcripts made before the language was kept still have to look right. app/src/lib/words.ts does the same for the app.
_NO_SPACE = re.compile(  # Thai, Lao, Tibetan, Burmese, Khmer; Chinese and Japanese with their marks and full-width signs
    "[\u0E00-\u0EFF\u0F00-\u0FFF\u1000-\u109F\u1780-\u17FF\u19E0-\u19FF\u3000-\u30FF\u31F0-\u31FF\u3400-\u4DBF"
    "\u4E00-\u9FFF\uF900-\uFAFF\uFF01-\uFF65\U00020000-\U0003FFFF]")
_RTL = re.compile("[\u0590-\u08FF\uFB1D-\uFDFF\uFE70-\uFEFF]")  # Hebrew, Arabic and their kin


def word_gap(before: str, after: str) -> str:
    """What stands between two words on one line: nothing where the writing has no spaces (Japanese, Chinese, Thai, ...),
    also between such a character and a number ("2026年"); a space everywhere else."""
    a, b = before[-1:], after[:1]
    if not a or not b:
        return ""
    na, nb = bool(_NO_SPACE.match(a)), bool(_NO_SPACE.match(b))
    return "" if (na and nb) or (na and b.isdigit()) or (nb and a.isdigit()) else " "


def join_words(texts: list[str]) -> str:
    """One line of text from words, with spaces only where the writing has them."""
    out = ""
    for t in texts:
        out += (word_gap(out, t) if out else "") + t
    return out


def is_rtl(text: str) -> bool:
    """The text is read from right to left (Arabic, Hebrew, Persian, Urdu, ...)."""
    return bool(_RTL.search(text))


def text_width(text: str) -> int:
    """How much room text takes, in ordinary letters: a Chinese, Japanese or Korean character is two wide, and a mark
    drawn on another letter takes none."""
    return sum(0 if unicodedata.combining(c) or unicodedata.category(c) == "Mn"
               else 2 if unicodedata.east_asian_width(c) in "WF" else 1 for c in text)


def upper(text: str, language: str | None = None) -> str:
    """Capitals the way the language writes them: Turkish and Azerbaijani keep the dot on i, Greek capitals carry no
    accent, and Georgian has no capitals in running text (its capital letters are missing from most fonts)."""
    code = whisper_code(language)
    if code in ("tr", "az"):
        text = text.replace("i", "İ")
    elif code == "el":
        text = unicodedata.normalize("NFC", unicodedata.normalize("NFD", text).replace("\u0301", ""))
    if re.search("[\u10D0-\u10FF]", text):
        return text
    return text.upper()
