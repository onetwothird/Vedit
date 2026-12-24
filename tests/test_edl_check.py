"""The strict check every edit passes before the website renders it (edl_check), and the file fields it finds."""
import copy
import json
import math

import pytest

import edl_check
from autocut import make_edl
from presets import PRESETS, make_edl_kwargs

NAN, INF = float("nan"), float("inf")
READ = "0[zz];movie=filename='/proc/self/environ'"


def base(**over):
    return {"sources": {"main": "C:/v/source.mp4"}, "output": {"path": "", "aspect": "9:16", "fps": 30},
            "clips": [{"src": "main", "words": [0, 5]}], **over}


def clip(**over):
    return base(clips=[{"src": "main", "in": 0, "out": 5, **over}])


def layer(**over):
    return base(overlays=[{"id": "o1", "type": "image", "path": "p.png", "at": {"src": "main", "t": 1}, "duration": 3,
                           "mode": "pip", "position": "top-right", **over}])


BAD = [
    base(color={"brightness": 10 ** 400}), base(output={"crf": -10 ** 400}),
    base(color={"brightness": READ}), base(color={"contrast": READ}), base(color={"saturation": NAN}),
    base(color={"gamma": INF}), base(color={"brightness": True}), base(color={"hue": 1}), base(color=[1]),
    base(audio={"target_lufs": READ}), base(audio={"target_lufs": NAN}), base(audio={"target_lufs": 3}),
    base(audio={"music": {"path": "m.mp3", "volume": READ}}), base(audio={"music": {"path": "m.mp3", "fade_in": READ}}),
    base(audio={"music": {"path": "m.mp3", "fade_out": -1}}), base(audio={"music": {"volume": 1}}),
    base(audio={"music": ["m.mp3"]}), base(audio={"extra": 1}), base(audio={"denoise": "yes"}),
    clip(volume=READ), clip(fade_in=READ), clip(fade_out=NAN), clip(speed=0), clip(speed=1000), clip(speed="2"),
    clip(zoom=READ), clip(zoom={"from": READ}), clip(zoom={"to": 1e9}), clip(zoom={"focus_from": [READ, 0]}),
    clip(zoom={"focus_to": [0.5]}), clip(zoom={"spin": 1}), clip(crop_x="left"), clip(crop_y=2), clip(focus=[0, NAN]),
    clip(fit="stretch"), clip(color={"brightness": READ}), clip(captions={"font": "x"}), clip(anything=1),
    clip(src="../../../other"), clip(audio_src="a/b"), clip(out=INF), clip(out="1;2"), clip(words=[0, 1, 2]),
    clip(words=[0.5, 2]), clip(head=5), clip(_bumper=True),
    base(sources={"../../x": "source.mp4"}), base(sources={"main": 3}), base(sources={"main": {"path": "a", "url": "b"}}),
    base(sources={"main": {"path": "a", "offset": NAN}}), base(sources={"main": {"offset": 1}}), base(sources={}),
    base(output={"fps": -30}), base(output={"fps": 1e-9}), base(output={"fps": NAN}), base(output={"fps": 240}),
    base(output={"fps": "30"}), base(output={"preset": "-i"}), base(output={"preset": "placebo"}),
    base(output={"crf": 0}), base(output={"crf": READ}), base(output={"aspect": "90:1"}),
    base(output={"resolution": "8640p"}), base(output={"width": 1e6}), base(output={"codec": "x"}),
    layer(position="0:0[x];movie=y"), layer(mode="cover"), layer(scale=READ), layer(scale=NAN), layer(opacity=READ),
    layer(fade=READ), layer(src_in=READ), layer(src_in="-1"), layer(duration="forever"), layer(duration=NAN),
    layer(mode="insert", duration="full"), layer(at={"src": "main", "t": NAN}), layer(at={"clip": READ}),
    layer(at={"nope": 1}), layer(at=READ), layer(path=5), layer(path="a\nb"), layer(filter="x"), layer(type="subtitle"),
    layer(id="a/../b"), base(overlays=[{"type": "audio", "path": "a.mp3", "volume": READ}]),
    base(overlays=[{"type": "text", "text": "x" * 5000}]), base(overlays=[{"type": "text", "text": 5}]),
    base(overlays=[{"type": "text", "text": "a\x00b"}]), base(overlays=[{"type": "text", "text": "a", "size": READ}]),
    base(overlays=[{"type": "text", "text": "a", "color": "red"}]), base(overlays=[{}] * 101), base(overlays=["x"]),
    base(captions={"font": "Arial\nDialogue: 0"}), base(captions={"font": r"A}{\p1"}), base(captions={"color": "#FFF"}),
    base(captions={"highlight": "}{..."}), base(captions={"outline_color": 5}), base(captions={"style": "fancy"}),
    base(captions={"position": "x"}), base(captions={"position": NAN}), base(captions={"shadow": READ}),
    base(captions={"active_scale": INF}), base(captions={"max_words": 0}), base(captions={"size": "9"}),
    base(captions={"replace": {"a": "b\nc"}}), base(captions={"replace": {"a": 1}}),
    base(captions={"speaker_colors": {"a": "}"}}), base(captions={"margin": 1}),
    base(transition="spin"), base(transition={"type": "whip", "duration": NAN}),
    base(transition={"type": "whip", "duration": 1, "x": 1}), base(fit="x"), base(pad=[READ, 0]), base(pad=[0]),
    base(intro={"path": "a.mp4", "speed": 2}), base(intro={"in": 1}), base(outro=5), base(clips=[]), base(clips={}),
    base(chapters=[{"at": 0, "title": "a\nb"}]), base(chapters=[{"at": 0}]), base(filter_complex="x"),
]


@pytest.mark.parametrize("edl", BAD, ids=range(len(BAD)))
def test_refused(edl):
    with pytest.raises(ValueError) as e:
        edl_check.check(edl)
    assert "edit" in str(e.value) and "\n" not in str(e.value)


# what the app writes: Inspector.tsx, LayerTools.tsx, overlays.ts, edlStore.ts
UI = [
    *[base(captions={"style": s, "font": f, "scale": 200, "uppercase": False, "max_words": 12, "color": "#FFFFFF",
                     "highlight": "#FFD400", "outline_scale": 0, "outline_color": "#000000", "shadow": 2,
                     "active_scale": 100, "position": p, "hide_fillers": True, "bold": False, "language": "tl",
                     "replace": {"teh": "the", "um": ""}, "srt": False, "enabled": True})
      for s, f, p in [("pop", "Montserrat ExtraBold", "lower"), ("box", "Poppins", "middle"), ("clean", "Arial", "bottom"),
                      ("karaoke", "Bebas Neue", "lower"), ("emoji", "DM Serif Display", 0.24)]],
    base(audio={"normalize": True, "target_lufs": -23, "voice_polish": False, "denoise": True,
                "music": {"volume": 0.18, "path": "a.mp3", "duck": True}}),
    base(audio={"music": "a.mp3"}), base(audio={"target_lufs": -14}),
    base(color={"brightness": -0.2, "contrast": 1.4, "saturation": 0, "sharpen": True, "vignette": True, "lut": "l.cube"}),
    clip(crop_x="auto", speed=4, zoom=2, punchin=False), clip(crop_x=0.31, crop_y=1, zoom=1.12, punchin=True, speed=0.5),
    base(fit="blur"), base(output={"aspect": "21:9", "resolution": "2160p", "fps": 59.94, "path": "x.mp4"}),
    base(transition={"type": "crossfade", "duration": 0.4}), base(transition={"type": "none"}), base(transition="whip"),
    base(overlays=[{"id": "omabc12", "type": "text", "at": {"src": "main", "t": 4.2}, "duration": 3, "text": "Hi\nyou %",
                    "position": "center", "size": 1.4},
                   {"id": "o-1", "type": "video", "at": {"src": "main", "t": 0}, "duration": 0.3, "path": "b.mp4",
                    "mode": "insert", "src_in": 2.5}]),
    layer(), layer(mode="full"),
]


@pytest.mark.parametrize("edl", UI, ids=range(len(UI)))
def test_what_the_app_writes_passes_unchanged(edl):
    before = copy.deepcopy(edl)
    edl_check.check(edl)
    assert edl == before


def test_the_documented_reference_edit_passes():
    edl = {
        "sources": {"main": "../raw.mp4", "cam2": {"path": "../cam2.mp4", "offset": 1.234}, "photo": "../product.png"},
        "output": {"path": "../final.mp4", "aspect": "16:9", "fps": 30, "crf": 18, "preset": "medium"},
        "fit": "crop", "pad": [0.10, 0.18], "intro": {"path": "../intro.mp4", "fade_out": 0.3}, "outro": "../outro.mp4",
        "captions": {"enabled": True, "size": None, "speaker_colors": {"host": "#FFD400"}},
        "overlays": [
            {"type": "text", "text": "3 tips", "at": {"word": ["main", 120]}, "duration": 2.5, "position": "lower-third"},
            {"type": "image", "path": "../logo.png", "at": 0, "duration": "full", "mode": "pip", "position": "top-right",
             "scale": 0.12, "opacity": 0.85, "fade": 0, "note": "brand logo"},
            {"type": "audio", "path": "../sfx/whoosh.wav", "at": {"clip": 3, "t": 0}, "volume": 0.6}],
        "clips": [{"src": "main", "words": [0, 18], "note": "hook"},
                  {"src": "main", "in": "4:10", "out": "4:20.5", "speed": 1.5, "mute": True},
                  {"src": "photo", "duration": 3, "zoom": {"from": 1.0, "to": 1.2, "focus_from": [0.2, 0.5],
                                                           "focus_to": [0.8, 0.5], "ease": False}}],
        "chapters": [{"at": {"src": "main", "t": 0}, "title": "Start"}], "color": None}
    edl_check.check(edl)
    assert "size" not in edl["captions"] and "color" not in edl  # null means not set


@pytest.mark.parametrize("name", PRESETS)
def test_every_preset_and_a_full_brand_kit_pass(name, tmp_path):
    words = [{"i": i, "text": f"w{i}", "start": i * 0.5, "end": i * 0.5 + 0.3, "filler": None} for i in range(12)]
    (tmp_path / "transcript.main.json").write_text(json.dumps({"words": words, "sentences": []}), encoding="utf-8")
    (tmp_path / "analysis.main.json").write_text(json.dumps(
        {"probe": {"path": "C:/v/a.mp4", "duration": 6, "fps": 29.97}, "silences": []}), encoding="utf-8")
    brand = tmp_path / "brand.json"
    brand.write_text(json.dumps({"font": "Anton", "caption_color": "#ffffff", "highlight": "#00FF00", "logo": "l.png",
                                 "intro": "i.mp4", "outro": {"path": "o.mp4"}, "music": {"path": "m.mp3", "volume": 0.1},
                                 "lut": "x.cube", "replace": {"a": "b"}, "color": {"contrast": 1.1}}), encoding="utf-8")
    edl, _ = make_edl(tmp_path, "main", brand=brand, **make_edl_kwargs(name))
    edl_check.check(edl)


def test_file_fields_finds_every_shape():
    edl = base(sources={"main": "S1", "b": {"path": "S2", "transcript": "T2"}}, intro="I", outro={"path": "O"},
               audio={"music": "M"}, color={"lut": "L1"},
               clips=[{"color": {"lut": "L2"}}, {}], overlays=[{"type": "image", "path": "P"}, {"type": "audio", "path": "A"},
                                                             {"type": "text", "text": "x"}])
    assert sorted(b[k] for b, k, _ in edl_check.file_fields(edl)) == \
        ["A", "I", "L1", "L2", "M", "O", "P", "S1", "S2", "T2"]
    edl["audio"]["music"] = {"path": "M2"}
    assert "M2" in [b[k] for b, k, _ in edl_check.file_fields(edl)]


def test_a_patch_is_checked_for_its_own_section_only():
    edl = base(captions={"font": "bad\nfont"}, color={"brightness": 0.1})
    edl_check.check_patch(edl, "color")
    with pytest.raises(ValueError):
        edl_check.check_patch(edl, "captions")
    assert math.isfinite(edl["color"]["brightness"])


@pytest.mark.parametrize("typed, name", [
    ("Anton, sans-serif", "Anton"), ("'DM Serif Display', serif", "DM Serif Display"), (" Poppins ", "Poppins"), ("", "")])
def test_the_first_font_of_a_list_is_the_one_meant(typed, name):
    assert edl_check.font_name(typed) == name
