# edl.json reference

Paths are relative to the edl.json file. Times can be seconds (`12.5`) or `"1:02.5"`.

```jsonc
{
  "sources": {
    "main": "../raw.mp4",                                    // reference source (transcript.main.json beside edl)
    "cam2": {"path": "../cam2.mp4", "offset": 1.234},        // synced: times/words in MAIN's time base
    "broll1": "../broll/city.mp4",                           // unsynced: its own time base
    "photo": "../img/product.png"                            // still images work as sources too
  },
  "output": {"path": "../final.mp4", "aspect": "16:9",       // 16:9 | 9:16 | 1:1 | 4:5   (or width/height)
             "fps": 30, "crf": 18, "preset": "medium"},
  "fit": "crop",                                             // default fit when aspect differs: crop | blur | pad
  "fit_size": 0, "fit_x": 0.5, "fit_y": 0.5,                  // blur and pad only: 0 shows the whole picture, 1 fills the frame; its place, 0 to 1
  "pad": [0.10, 0.18],                                       // default padding around "words" clips (before, after)
  "intro": {"path": "../intro.mp4", "fade_out": 0.3},        // optional bumpers
  "outro": "../outro.mp4",

  "captions": {"enabled": true, "style": "pop",             // pop | box | clean
               "max_words": 3, "font": "Montserrat", "size": null,
               "color": "#FFFFFF", "highlight": "#FFD400", "uppercase": true,
               "position": "lower",                          // lower | middle | bottom
               "hide_fillers": true, "srt": true,
               "replace": {"cloud code": "Claude Code"},     // spelled this way everywhere
               "edits": [{"words": [12, 14], "text": "Claude Code itself"}], // these words only; "" leaves them out
               "shift": -0.2,                                // seconds later (or earlier, below 0)
               "speaker_colors": {"host": "#FFD400"}},

  "audio": {"normalize": true, "target_lufs": -14,           // -14 social/YouTube, -16 podcasts
            "voice_polish": true,                            // even out speakers, compression, presence EQ, cut rumble
            "denoise": false,                                // afftdn, only for noisy rooms
            "music": {"path": "../music.mp3", "volume": 0.15, "duck": true, "fade_in": 1, "fade_out": 2.5}},

  "color": {"contrast": 1.05, "saturation": 1.1, "brightness": 0.0, "gamma": 1.0,
            "lut": "../luts/warm.cube", "sharpen": false, "vignette": false},

  "overlays": [
    {"type": "text", "text": "3 tips for X", "at": {"word": ["main", 120]}, "duration": 2.5,
     "position": "top"},                                     // top | lower-third | center ; optional color, size
    {"type": "video", "path": "../broll/city.mp4", "src_in": 4, "at": {"word": ["main", 300]},
     "duration": 3, "mode": "full"},                         // full | pip  (+ position, scale)
    {"type": "image", "path": "../logo.png", "at": 0, "duration": 4, "mode": "pip",
     "position": "top-right", "scale": 0.2},
    {"type": "audio", "path": "../sfx/whoosh.wav", "at": {"clip": 3, "t": 0}, "volume": 0.6},
    {"id": "o1", "type": "text", "text": "Wait for it", "at": {"src": "main", "t": 12.4}, "duration": 3,
     "position": "top", "size": 1}                           // a Vedit Studio layer, see below
  ],

  "clips": [
    {"src": "main", "words": [0, 18], "note": "hook"},
    {"src": "main", "words": [25, 60], "zoom": 1.12},                       // static punch-in
    {"src": "main", "words": [61, 90], "zoom": {"from": 1.0, "to": 1.15}},   // slow push-in
    {"src": "cam2", "words": [91, 120]},                                     // other angle, main audio
    {"src": "broll1", "in": 3, "out": 7.5, "mute": true},
    {"src": "main", "in": "4:10", "out": "4:20", "speed": 1.5},
    {"src": "main", "words": [400, 420], "crop_x": "auto", "fit": "crop", "fade_out": 0.5},
    {"src": "photo", "duration": 3, "zoom": {"from": 1.0, "to": 1.2, "focus_from": [0.2, 0.5], "focus_to": [0.8, 0.5]}}
  ]
}
```

## Vedit Studio layers

Text and b-roll added in the app's Edit screen carry an `id` and are anchored to a moment of the source,
`"at": {"src": "main", "t": seconds}`, so they stay on their words when clips are cut or sped up (a moment that was
cut is skipped). render.py draws text layers in Poppins Bold, wrapped to 88% of the frame width and centred, on a
55% black box; `position` is `top`, `center` or `bottom` and `size` is 0.2 to 5. B-roll `mode` is `full` or
`pip` (a corner, `position` `top-left` to `bottom-right`, at 35% of the width or `scale` 0.05 to 1), fading in and out
over 0.25 s, with an `opacity` of 0 to 1. `x` and `y` (0 to 1) put the middle of a text or `pip` layer anywhere in the
frame, in place of its `position`.
Text overlays without an `id` are hand-written ones and are drawn by captions.py as before.
A text layer can also have a `font` (one of the caption fonts), a `color`, `box: false` (an outline in place of the box)
and an `anim`: `fade`, `rise`, `drop` or `blink`.

Two more kinds of layer sit on the timeline (their names are in `scripts/looks.py`, which the app reads too):
- `{"type": "effect", "effect": "shake", "at": ..., "duration": 1.5, "strength": 0.6}`: `punch`, `pulse`, `push`, `shake`,
  `glitch`, `rgb`, `vhs`, `grain`, `flash`, `strobe`, `blur`, `glow`, `edges`, `bars` or `negative`; `strength` is 0 to 1
- `{"type": "sound", "sound": "boom", "at": ..., "duration": 1.6, "volume": 0.8}`: `whoosh`, `pop`, `ding`, `click`,
  `shutter`, `hit`, `boom`, `riser`, `glitch` or `beep`, made from scratch by `scripts/sfx.py`

The app's Speed tool sets `speed` on every clip (0.1 to 16); the Color tool writes `brightness` (−0.5 to 0.5),
`contrast` (0.3 to 2), `saturation` (0 to 3), `sharpen` and `vignette`, and also a `filter` (a name from
`scripts/looks.py`, such as `vivid`, `cinema` or `mono`), its `filter_strength` (0 to 1) and `warmth` (-1 cool to 1 warm).

A clip cut by time (`in` and `out`, no `words`), such as gameplay, is edited as pieces in the app: each has its own
`speed`, `volume`, `flip` and `transition`.

## Transitions
`"transition": {"type": "crossfade", "duration": 0.4, "fade_in": 0.5, "fade_out": 1}` is used on every cut. `type` is `none`,
`crossfade`, `whip` or any other name in `scripts/looks.py` (`TRANSITIONS`). `fade_in` and `fade_out` are the seconds the whole
video takes to come from black and go to black. A `transition` on a clip is used on the cut before it, in place of the shared one.

## Clip fields
| field | meaning |
|---|---|
| `src` | source alias (default: main) |
| `words` | `[first, last]` word numbers from transcript.<src>.txt (synced sources use main's) |
| `in`, `out` / `duration` | seconds in source time base |
| `pad` | `[before, after]` seconds around `words` clips, never overlapping neighbor words |
| `speed` | 0.1–16 (audio pitch preserved) |
| `zoom` | number (static) or `{from, to, focus_from?, focus_to?, ease?}` (animated, Ken Burns/pan) |
| `punchin` | `true` on autocut's jump-cut zooms: render keeps them only as far as the source has pixels to spare (none when the crop is already enlarged), so no cut looks softer. `false` = a zoom you chose, kept as it is |
| `focus` | `[x, y]` subject point in source (0–1) for zooms |
| `crop_x`, `crop_y` | center of the crop window (0–1) when output aspect differs; `"auto"` = face detection |
| `fit` | `crop` (fill), `blur` (fit over blurred fill — screen recordings to vertical), `pad` (letterbox) |
| `audio_src` | take audio from another source (voice-over, external mic) |
| `mute`, `volume` | audio control |
| `fade_in`, `fade_out` | seconds, to/from black (video) and silence (audio) |
| `color` | per-clip override of the global color block |
| `captions` | `false` = no captions over this clip |
| `flip` | `true` = mirrored left to right |
| `transition` | `{type, duration?}` for the cut before this clip, in place of the shared one |

## Overlay anchors (`at`)
- number: seconds in the **output** timeline
- `{"word": ["main", 135]}`: when that word is spoken in the edit (skipped if the word was cut)
- `{"clip": 4, "t": 0.5}`: 0.5 s into clip 4 of the output
- `{"src": "main", "t": 92.3}`: source time mapped through the edit
