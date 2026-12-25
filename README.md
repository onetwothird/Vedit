<div align="center">

# Vedit

**The free, open-source video editor that cuts, clips and captions for you. Raw footage in, finished video out: talks, streams, gameplay, events and vlogs, in about 100 languages.**

**[Download Vedit Studio for Windows](https://github.com/onetwothird/vedit/releases/latest)** · no coding, no account needed · [first steps](START_HERE.md)

[![CI](https://github.com/onetwothird/vedit/actions/workflows/ci.yml/badge.svg)](https://github.com/onetwothird/vedit/actions/workflows/ci.yml)
[![Python](https://img.shields.io/badge/python-3.10%2B-3776AB?logo=python&logoColor=white)](https://www.python.org/)
[![FFmpeg](https://img.shields.io/badge/powered%20by-FFmpeg-007808?logo=ffmpeg&logoColor=white)](https://ffmpeg.org/)
[![License: MIT](https://img.shields.io/badge/license-MIT-yellow.svg)](LICENSE)
[![Claude Code Skill](https://img.shields.io/badge/Claude%20Code-skill-D97757)](SKILL.md)

[Features](#features) ·
[Installation](#installation) ·
[Quick start](#quick-start) ·
[Vedit Studio](#option-c-vedit-studio-desktop-app) ·
[Languages](#languages) ·
[Commands](#command-reference) ·
[How it works](#how-it-works) ·
[Contributing](#contributing)

<img src="docs/images/edit.png" alt="Vedit Studio editing a clip: the clip list, the vertical preview with captions, the tool rail and the timeline" width="900">

</div>

---

## Overview

Editing a talking-head video takes hours of repetitive work: cutting pauses and filler words, removing bad takes, adding captions, reframing for vertical platforms, balancing audio and making thumbnails.

**Vedit automates that work.** It runs as:

- **A desktop app, Vedit Studio.** Choose what you are making (nine ways to start), import a long video, pick the best clips, edit them with one rail of tools, export. Each way to start has a short tour and sample works.
- **A command-line tool.** One command turns a raw recording into a platform-ready video.
- **A [Claude Code](https://docs.claude.com/en/docs/claude-code) skill.** Claude reads the word-level transcript, looks at frames from the video, and makes editorial decisions: picking the hook, removing tangents, choosing the best moments for Shorts. Then it renders the result.

```bash
vedit auto raw.mp4 --preset youtube --formats 9:16 --thumbs
```

Every edit is stored as a plain JSON file (`edl.json`, an *edit decision list*). That makes edits reviewable, repeatable, version-controllable, and easy for both people and AI to change.

## Features

### Highlights
- **Speech highlights.** Finds the 20 to 90 second moments worth posting in a talk, podcast, webinar or sermon, with the reason each was picked.
- **Game and event highlights.** For footage where speech is not the signal, it scores every second for loud bursts, fast motion and scene cuts (and excited commentary when there is a transcript), then keeps the best 15 to 60 second peaks. It works offline, for any game, with no AI key.
- **Category suggestion.** After a first look at your video, Vedit suggests the category that fits (talk, game or event). It is a prompt with one button, never automatic.

### Editing
- **Smart cuts.** Removes dead air, filler words (*um*, *uh*) and flubbed takes, keeping the final take. Cuts follow the voice itself, so they land in the quiet around a word.
- **Jump-cut masking.** Alternating punch-in zooms hide cuts in single-camera footage.
- **Platform presets.** YouTube, Shorts, TikTok, Reels, LinkedIn (square), podcast, tutorial.
- **Multi-format export.** Render one edit as 16:9, 9:16, 1:1 and 4:5, with face-aware cropping.
- **Overlays.** Titles, lower thirds, b-roll, picture-in-picture, images, sound effects.
- **Gameplay stays whole.** A wide recording fits a vertical frame with a blurred copy behind it, and you set its size and place.
- **Motion and color.** Ken Burns zoom and pan, slow motion and speed per piece, fades, 20 filters with a strength, color adjustment, 3D LUTs.
- **Transitions.** 27 of them, such as crossfade, whip, slides, wipes and zoom: one for every cut, or a different one on each.
- **Effects and sounds.** 15 effects, such as shake, glitch, VHS and zoom punch, and 10 sounds, such as boom, whoosh and riser, dragged on the timeline.
- **B-roll suggestions.** Finds the moments the transcript names a thing or place and matching photos or clips in a folder.
- **B-roll modes.** Each layer is a *Cover* (full screen over the video), a *Small window* (a corner, the default for new drops) or an *Insert* (the main video pauses, the b-roll plays full screen with its own sound, then the video continues; captions and chapters shift to match).

### Captions
- Animated word-by-word captions (`pop`, `box`, `karaoke`, `emoji`) or standard subtitles (`clean`)
- `emoji` adds an emoji after keywords, in English and Filipino/Taglish
- Every script: right-to-left Arabic and Hebrew, Japanese, Chinese and Thai without stray spaces, Hindi, Khmer and more
- Ten bundled caption fonts (Montserrat ExtraBold by default, the usual Reels look), so the preview and the export
  match on any computer; size, text and highlight colour, outline, shadow, all caps and an exact words-at-a-time count
- `.srt` export for upload to YouTube and other platforms
- Every word can be corrected: retype one or several as any number of words, leave some out, or fix a spelling everywhere at once
- Wrong language picked on import? Vedit listens again in the right one and keeps your cuts (Windows app)
- Captions that come too early or late can be moved, and they sit at any height
- Caption colors per speaker

### Audio
- Voice clean-up: a soft speaker is brought up to a loud one, with compression and presence EQ, and optional noise reduction
- Recordings with the game and the microphone on separate tracks (OBS, ShadowPlay) keep both
- Background music that ducks automatically under speech
- Loudness normalization to platform targets (EBU R128)

### Export quality
- The picture is compressed once: clips are cut near-lossless, then encoded in one final pass at *Normal* or *High* quality
- HDR phone videos keep their colours, and recordings with an uneven frame rate stay smooth

### Creator tools
- **Brand kit.** Fonts, caption colors, logo watermark, intro/outro, music and LUT, applied to every video
- **Thumbnails.** Scores frames for sharpness, exposure and faces, then builds a 1280×720 thumbnail with a title
- **YouTube chapters.** Generated from the edit timeline
- **Batch processing.** Edit a whole folder in one command

### Podcasts and multicam
- Camera synchronization by audio cross-correlation
- Active-speaker detection from separate microphones, for automatic camera switching

### Story mode
- Turn **photos plus a script** into a voiced, captioned video or skit
- A different AI voice per character: free [edge-tts](https://github.com/rany2/edge-tts) voices in 98 languages, or OpenAI, ElevenLabs or Piper
- Automatic close-ups on whoever is speaking, scene transitions, titles and sound effects
- **Continuous narration**: the whole script is voiced in one take and long TTS pauses are tightened, so it flows like a real narrator
- **Pronunciation fixes** (`say`): the voice reads a phonetic spelling while the subtitle shows the real one, kept word-for-word in sync
- **Motion-graphics cards**: flat fact cards are split into elements that pop in, pulse on each line and snap out

## Requirements

| Requirement | Notes |
|---|---|
| Python 3.10+ | |
| FFmpeg | Must include `libass` (standard builds do) |
| *Optional:* NVIDIA GPU | Used automatically for transcription and the preview copy (NVENC). PyTorch is not needed. On Windows also run `pip install nvidia-cublas-cu12 nvidia-cudnn-cu12` (or point `VEDIT_CUDA` at a folder with `cublas64_12.dll` and `cudnn64_9.dll`). Set `VEDIT_DEVICE=cpu` to turn the GPU off |
| *Optional:* `OPENAI_API_KEY` / `ELEVENLABS_API_KEY` | Premium voices in story mode |

## Installation

### Vedit Studio for Windows (easiest)

Download the setup file from the [latest release](https://github.com/onetwothird/vedit/releases/latest) and open it. It
brings everything it needs, FFmpeg included, installs for your user only (no admin rights) and offers updates by itself.

### Windows, drag and drop, no app

Double-click **`1_INSTALL.bat`** (it installs Python, FFmpeg and everything else), then drag a video onto
**`2_MAKE_VIDEO.bat`**. See [START_HERE.md](START_HERE.md).

### Any computer, no coding: `easy.py`

After installing (below), run **`easy.py`**. It asks you to drag a video into the window, asks where you'll
post it and which language you speak, then makes the video. Same on Windows, macOS and Linux:

```bash
python easy.py            # Windows
python3 easy.py           # macOS / Linux
```

In **VS Code**: open the vedit folder, open `easy.py`, press the **Run** (▷) button at the top right, then
answer the questions in the terminal panel. `2_MAKE_VIDEO.bat` uses `easy.py` too.

### Manual install (Windows, macOS, Linux)

**1. Install FFmpeg**

```bash
winget install Gyan.FFmpeg      # Windows
brew install ffmpeg             # macOS
sudo apt install ffmpeg         # Debian / Ubuntu
```

Open a **new** terminal afterwards so `PATH` refreshes.

**2. Install Vedit**

```bash
git clone https://github.com/onetwothird/vedit.git
cd vedit
pip install -e ".[all]"
```

If `git clone` says the folder already exists, you already have it: just `cd vedit` and `git pull`.

**3. Verify the setup**

```bash
vedit doctor
```

You should see `ready` at the end. The `OPENAI_API_KEY` / `ELEVENLABS_API_KEY` lines are optional.

> **`'vedit' is not recognized` (Windows)?** pip installed the command into a folder that is not on your `PATH`
> (look for the *"script vedit.exe is installed in ... which is not on PATH"* warning). Pick one fix:
>
> - **Run it without the command.** From the `vedit` folder, replace `vedit` with `python scripts\vedit.py`:
>   `python scripts\vedit.py doctor`
> - **Add the folder to PATH** (run once, then open a new terminal), using the folder named in the warning:
>   `setx PATH "%PATH%;%APPDATA%\Python\Python312\Scripts"` (change `Python312` to your Python version)
> - **Use a virtual environment**, whose scripts folder is on `PATH` once activated:
>   `python -m venv .venv`, then `.venv\Scripts\activate`, then `pip install -e ".[all]"`
>
> Every example in this README works with `python scripts\vedit.py` in place of `vedit`.

<details>
<summary>Minimal install (no transcription, voices or face detection)</summary>

```bash
pip install -e .
```

Optional extras: `transcribe` (faster-whisper), `voices` (edge-tts), `face` (OpenCV), `all`, `dev`.
</details>

## Quick start

### Option A: Command line

Put your raw video in a folder and run:

```bash
cd path/to/my-video
vedit auto raw.mp4 --preset youtube
```

The output is written next to the source file:

```
my-video/
├── raw.mp4                 original (never modified)
├── raw_youtube.mp4         finished video
├── raw_youtube.srt         subtitles
└── raw.edit/               transcript, edit decision list, thumbnails, cache
```

More examples:

```bash
vedit auto raw.mp4 --preset shorts                       # vertical, fast-paced, animated captions
vedit auto *.mp4 --preset tiktok                         # batch a folder
vedit auto raw.mp4 --preset youtube --formats 9:16,1:1   # one edit, three formats
vedit auto raw.mp4 --preset youtube --thumbs             # plus thumbnail candidates
vedit auto raw.mp4 --preset podcast --language tl        # force transcription language
```

### Option B: Claude Code (recommended)

Register Vedit as a Claude Code skill:

```bash
# macOS / Linux
mkdir -p ~/.claude/skills && ln -s "$(pwd)" ~/.claude/skills/vedit
```

```powershell
# Windows (PowerShell, no admin required)
New-Item -ItemType Directory -Force "$HOME\.claude\skills" | Out-Null
New-Item -ItemType Junction -Path "$HOME\.claude\skills\vedit" -Target (Get-Location)
```

Then open Claude Code in your video folder and describe the result you want:

> *"Edit raw.mp4 into a tight YouTube video. Remove mistakes and slow parts, add captions and chapters, and suggest three titles."*
>
> *"Create three TikToks from podcast_ep12.mp4, each with a strong hook."*
>
> *"Make a 30-second skit from these four photos with a different voice for each character."*

Claude analyzes the footage, drafts and refines the edit, renders a preview, checks it visually and delivers the final files.

### Option C: Vedit Studio (desktop app)

Vedit Studio is the same engine with a screen: drop in a long video, pick the best moments, edit each clip, export.

Start from Home with one of nine things to make. Each card has a **Tour and samples** link: three short steps and three
sample works, so you know what to expect before you start. Not sure? **Choose a video** and Vedit suggests the category.

| Card | What it does |
|---|---|
| **Clip a long video** | A podcast, stream or interview becomes many 20 to 90 second clips (the steps below). |
| **Game highlights** | Finds the biggest moments in gameplay from loud bursts, fast action and big reactions. No speech needed. |
| **Tutorial or screen recording** | One clean video: dead air and mistakes cut, zooms off so text stays readable, chapters and captions. |
| **Webinar, class, or sermon** | Short clips of complete thoughts from a long talk, ready to share. |
| **Event or sports recap** | The best moments of a wedding, trip, match or party, from cheers, movement and scene changes. |
| **Edit a vlog** | The whole video, tidied: dead air, filler words and retakes cut, clean captions, its own shape (16:9 for a landscape video). Import goes straight to Edit. |
| **Quick Reel / Short** | One phone video as a fast vertical cut with pop-up captions, for Reels, Shorts or TikTok. |
| **Photos + script to Reel** | Put photos and clips in order and write what the narrator says over each. Pick the shape, caption style, voice and optional music, then **Make video**: Vedit records the narration with a free neural voice in the language you write in (needs the internet the first time), animates the photos, adds captions and saves the video to `Videos\Vedit` (or the folder chosen in Settings). A clip can keep its own sound instead. Stories are saved as you type. |
| **Batch & automate** | Add many videos at once, choose a type for each, and Vedit analyses them one after another and exports as each finishes. You can leave the screen while it works. |

It opens in a bright theme; the sun and moon button in the top bar switches to dark. Two colours always mean the same
thing: yellow is the part that is kept, red is the part that is cut.

**Guided tours.** Every screen (sign in, Home, Import, Pick, Edit, Export, Settings, Batch, Story) plays a short tour the
first time you open it: a cursor points at each part and says what it is for, in words that fit the category you
chose. It waits while you move the mouse, and ends when you click the screen. The **Tour** button in the top bar plays it again, and **Settings > General > Guided tours** turns the automatic
tours off or replays them all.

<img src="docs/images/home.png" alt="Vedit Studio home: nine things to make, from clipping a long video to a batch of videos" width="800">

1. **Import.** Choose a video. Vedit listens to it, finds the 20 to 90 second moments worth posting and frames
   them for vertical.
2. **Pick clips.** Play each suggestion, keep the good ones, or ask for more.

   <img src="docs/images/pick.png" alt="Pick clips: suggested moments with scores, the selected clip playing in 9:16, and why it was picked" width="800">

3. **Edit.** One rail holds every tool, so nothing is hidden in another screen:

   | Tool | What it does |
   |---|---|
   | Transcript | Click a word, or shift-click several, to cut them, change what the captions say or leave them out of the captions; crossed-out words are removed. **Wrong language?** listens to the video again in another one and keeps the cuts |
   | Captions | Style, font, size, all caps, exact words at a time, text and highlight colour, outline, shadow, word bounce, height, timing (up to 2 s earlier or later); Reset look |
   | Text | Add text at the playhead, type it, choose its font, size, colour, box or outline and how it comes in, drag it anywhere on the video, copy or delete it |
   | B-roll | A photo or video over the clip as a cover, a small window or an insert that pauses the main video, with a fade. A small window can be dragged anywhere and be any size, and layers can be see-through. **Suggest b-roll** finds the moments the clip names a thing or place and the photos or videos in a folder you pick that show it (by file name, and by meaning with an AI key; only the words and file names are sent) |
   | Effects | 15 effects and 10 sounds at the playhead; drag them on the timeline to change when they play and for how long |
   | Sound | Loudness, voice polish, noise reduction, background music |
   | Framing | Shape (9:16, 1:1, 4:5, 16:9 or your own, from 1:3 to 3:1), resolution (480p to 4K), face tracking, zoom, fill, blurred background or bars, the size and place of the picture |
   | Color | 20 filters with a strength, warmth, brightness, contrast, saturation, sharpen, vignette |
   | Speed | 0.1× to 16×, for the whole clip or for each piece of a gameplay clip; voices keep their pitch, captions and layers stay on their words |
   | Transition | A cut or one of 27 transitions, with a length; fade in from black and out to black |

   The timeline under the player has split, trim, delete, undo and redo, zoom, and lanes for text, b-roll, effects and
   sounds you can drag. Gameplay and event clips are cut by time: split a piece with **S**, drag it to move it, pull its edges to
   trim it, and press the mark on a cut to give that cut its own transition. The preview shows what the export will draw: the
   same cuts, speed, captions, text, b-roll, colour, effects and sounds (sharpen shows in the export only, and during a
   transition the preview holds the outgoing picture still).

   <img src="docs/images/gameplay.png" alt="The gameplay editor: the whole picture in a 9:16 frame over a blurred copy, and a timeline of pieces with effects, sounds and text" width="800">

4. **Export.** Every kept clip is rendered to a folder next to your video, `<video name> - Vedit`.

   <img src="docs/images/export.png" alt="Export: the kept clips, formats (9:16, 1:1, 16:9), quality, subtitles and thumbnails" width="800">

   Screenshots are from the built-in demo (`npm run dev:mock`). The footage is from Pexels, free to use.

**Run it on your own videos (from source):**

```powershell
pip install -e ".[all,dev]"
cd app
npm ci
$env:VEDIT_DEV_ENGINE = "1"; npm run tauri dev
```

`VEDIT_DEV_ENGINE=1` starts the engine from `scripts/` with your Python, so the app always runs the code in this
folder. Without it, a debug build looks for the bundled engine, which only exists after a release build.

`npm run dev:mock` (in `app/`) opens a **demo** in the browser with a built-in sample clip and a pretend engine. It
never reads your files, so use it to try the screens, not to edit your videos.

### Building the installer

Vedit Studio ships as one Windows installer (NSIS) with the engine and FFmpeg inside, so the people who install it
need nothing else. From the repo root, on Windows with Python 3.10+, Node 22+ and Rust:

```powershell
powershell -ExecutionPolicy Bypass -File packaging\build_installer.ps1
```

It makes a clean virtual environment with only the engine's dependencies, packs the engine with PyInstaller,
copies FFmpeg from your PATH (or pass `--ffmpeg-dir <folder>`), and builds
`app\src-tauri\target\release\bundle\nsis\Vedit Studio_<version>_x64-setup.exe`. The installer needs no admin
rights; it installs for the current user.

Updates are signed. The private updater key lives outside the repo (`%USERPROFILE%\.tauri\vedit-updater.key`, made
with `npx tauri signer generate`); only its public half is in `tauri.conf.json`. Keep a backup of the private key:
without it, installed copies can't be updated.

`python packaging/release_files.py` then puts everything a release needs in `dist_release/<version>/`: the setup `.exe`,
its `.sig`, `latest.json`, the command line and the Claude Code skill. Upload all of them to GitHub Releases. Installed
apps read `latest.json` to find an update, so a release without it leaves them on their old version.

FFmpeg is a separate program under its own license, shipped beside the app with its license file.

#### Sign-in and sync with the website

Two optional build settings, read from `app/.env.local` or the environment when the installer is built (copy
`app/.env.example` to start):

- `VITE_SUPABASE_URL` and `VITE_SUPABASE_PUBLISHABLE_KEY`: sign-in with a Vedit account (Supabase). Only the
  publishable key belongs here; it ships inside the app.
- `VITE_CLOUD_URL`: the website's cloud engine, `https://<workspace>--vedit-engine-api.modal.run` (the address
  `modal deploy cloud/modal_app.py` prints). With it, a signed-in app keeps its projects in step with the website.
  Without it there is no sync and the app works on its own.

With `VITE_CLOUD_URL` set, `build_installer.ps1` also narrows the app's security policy (CSP) from every
`*.modal.run` address to that one engine (`npm run csp:desktop` writes `app/src-tauri/tauri.cloud.conf.json`, which
`tauri build --config` merges in). The cloud engine must list `http://tauri.localhost` in `VEDIT_ORIGINS` for the
app to reach it (`cloud/README.md`, step 4).

## Website

The same app can also run as a website: sign in, upload a video, and a cloud engine does the work. It is the web build of `app/` (`npm run build:web`, `VITE_ENGINE=cloud`) on Vercel, the engine in
`cloud/modal_app.py` on Modal, uploads and downloads in Cloudflare R2, and accounts and monthly minutes in Supabase
(`cloud/supabase/001_usage.sql`). Videos and finished clips are removed 7 days after a project was last used.

To put it online, follow [`cloud/README.md`](cloud/README.md): the accounts, keys, deploy, a live check
(`cloud/smoke.py`) and the Vercel project, in order.

## Languages

> New in 0.4.0, in the Windows app, on the command line and in the drag-and-drop files.

**Speech and captions: 100 languages**, plus Taglish (mixed English and Filipino). Choose the one you speak, or let Vedit
listen to the start and find it. English uses a small, fast speech model; every other language uses the most accurate one,
which is a bigger download (1.6 GB, or 3 GB with an NVIDIA GPU) and slower.

**Filler words** (*um*, *este*, *kasi* and so on) are removed in the languages Vedit has a list for. In the others it
still removes pauses, repeated takes and plain hums.

**Narration for photo stories: 98 languages.** 73 have a native voice. The other 25 are read by a voice from a related
language, with an accent; the app says so, and it is worth a listen before you post. Yoruba and Tibetan have no voice yet.

The app's own menus are in English. The full list is in [`scripts/languages.py`](scripts/languages.py) and the voices are
in [`scripts/voices.py`](scripts/voices.py).

## Presets

| Preset | Use case | Aspect | Max pause | Captions | Loudness |
|---|---|---|---|---|---|
| `youtube` | Long-form, vlogs | source | 0.45 s + punch-ins | clean | −14 LUFS |
| `shorts` | YouTube Shorts | 9:16 | 0.28 s | pop | −14 LUFS |
| `tiktok` | TikTok | 9:16 | 0.25 s | pop | −14 LUFS |
| `reels` | Instagram Reels | 9:16 | 0.28 s | pop | −14 LUFS |
| `square` | LinkedIn, feeds | 1:1 | 0.35 s | box | −14 LUFS |
| `podcast` | Interviews | source | 0.8 s, keeps fillers | clean | −16 LUFS |
| `tutorial` | Screen recordings | source | 0.5 s, no zoom | clean | −14 LUFS |
| `clean` | Dead-air removal only | source | 0.45 s | none | −14 LUFS |

Run `vedit auto --list-presets` to see them in the terminal.

## Brand kit

Create a `brand.json` next to your videos, or at `~/.vedit/brand.json` to apply it everywhere:

```json
{
  "font": "Montserrat",
  "highlight": "#00E5FF",
  "logo": { "path": "logo.png", "position": "top-right", "scale": 0.12, "opacity": 0.85 },
  "intro": "intro.mp4",
  "outro": "outro.mp4",
  "music": { "path": "bgm.mp3", "volume": 0.12 },
  "lut": "my-look.cube",
  "replace": { "my brand": "MyBrand" }
}
```

See [`examples/brand.example.json`](examples/brand.example.json) for every option.

## Story mode

```bash
vedit story grid  story.json    # gridded photos for choosing focus points
vedit story voices story.json   # synthesize voice lines and review timing
vedit story build story.json    # render the final video
```

Start from [`examples/story.example.json`](examples/story.example.json). The full schema is in [`references/story.md`](references/story.md).

## Command reference

| Command | Description |
|---|---|
| `vedit doctor` | Check FFmpeg, Python dependencies and voice engines |
| `vedit auto VIDEO… --preset NAME` | Full pipeline: analyze → cut → brand → render |
| `vedit analyze VIDEO…` | Transcript, silences, scene cuts, loudness, contact sheets |
| `vedit autocut WORKDIR` | Generate a draft `edl.json` |
| `vedit render EDL` | Render an edit (`--preview`, `--formats`, `--clips`) |
| `vedit frames VIDEO` | Contact sheets for visual review |
| `vedit thumbs VIDEO` | Thumbnail candidates and final thumbnail (`--title`) |
| `vedit captions EDL` | Build caption files only |
| `vedit multicam sync\|speakers` | Multicam synchronization and speaker detection |
| `vedit reframe VIDEO` | Subject position for vertical crops |
| `vedit tts "TEXT"` | Text-to-speech with word timings |
| `vedit story grid\|voices\|build` | Photo-and-script video creation |
| `vedit reels build\|story` | Fact Reels from a kit you already have (Vedit no longer comes with one) |

Run `vedit <command> -h` for all options.

## How it works

```
             ┌──────────── analyze ────────────┐
raw.mp4 ───▶ │ transcript (word timings)        │ ──▶ autocut ──▶ edl.json ──▶ render ──▶ final.mp4
             │ silences · scenes · loudness     │                  ▲                     + .srt
             │ contact sheets (frames)          │                  │                     + chapters
             └──────────────────────────────────┘                  │                     + thumbnail
                                                     Claude Code / you refine the edit
```

1. **Analyze** extracts facts: a word-level transcript (faster-whisper), silences, scene changes, loudness and frame contact sheets.
2. **Autocut** writes a draft edit decision list from those facts, using the preset and brand kit.
3. **Refine.** Claude Code (or you) edits `edl.json`: reorders clips, adds overlays, chapters, and so on.
4. **Render** encodes each clip into a cached segment, then runs one final pass for captions, overlays and audio. Only changed clips are re-rendered.

The full `edl.json` schema is documented in [`references/edl.md`](references/edl.md).

## Project structure

```
vedit/
├── SKILL.md               Claude Code skill instructions
├── app/                   Vedit Studio: React + Tauri desktop app (see app/README.md)
├── scripts/               Python package (installed as `vedit`)
│   ├── vedit.py           CLI entry point
│   ├── studio_server.py   local API the desktop app talks to (127.0.0.1, token-protected)
│   ├── studio_jobs.py     background jobs and progress for the app
│   ├── relisten.py        hears a video again in another language and keeps its cuts
│   ├── studio_projects.py saved projects
│   ├── studio_stories.py  story projects for the app
│   ├── engine_entry.py    entry point of the packaged engine
│   ├── cloud_*.py         the website's engine: settings, sign-in, R2 storage, monthly minutes, jobs on Modal
│   ├── edl_ops.py         the edits the app sends: cut, restore, trim, fix a word, patch a section
│   ├── auto.py            one-command pipeline
│   ├── analyze.py         footage analysis
│   ├── transcribe.py      word-level transcription (batched, GPU when available)
│   ├── soundtracks.py     which sound tracks of a recording belong together (game, microphone)
│   ├── accel.py           NVIDIA GPU detection for speech recognition and NVENC
│   ├── models.py          Whisper model downloads and status
│   ├── proxy.py           fast preview copy of the source video
│   ├── highlights.py      finds the moments worth posting (speech)
│   ├── activity.py        highlights from loudness, motion and cuts (game, event)
│   ├── categories.py      the home categories and what each one runs
│   ├── suggest.py         suggests a category after a first look
│   ├── highlights_llm.py  optional AI ranking of those moments
│   ├── broll.py           b-roll suggestions from the transcript
│   ├── autocut.py         draft edit generation
│   ├── presets.py         platform presets and brand kit
│   ├── edl.py             edit decision list → timeline
│   ├── render.py          FFmpeg renderer with caching
│   ├── captions.py        ASS/SRT caption builder
│   ├── thumbs.py          thumbnail generator
│   ├── multicam.py        sync and speaker detection
│   ├── reframe.py         face-aware cropping
│   ├── frames.py          contact sheets
│   ├── languages.py       the 100 languages: speech model, filler words, hooks, word spacing
│   ├── voices.py          narrator voices for 98 of them
│   ├── tts.py             text-to-speech engines
│   ├── story.py           photo-and-script videos
│   ├── animate_card.py    motion-graphics animation for fact cards (over images or video)
│   ├── reels.py           builds fact Reels from a kit you already have
│   ├── cards.py           fact cards + thumbnails from brand.json
│   ├── brand.py           brand.json loader + generated card background
│   └── sfx.py             royalty-free whoosh / ding / pop generator
├── cloud/                 the website's engine on Modal, its Supabase SQL and the setup guide (cloud/README.md)
├── references/            edl.json and story.json schemas
├── examples/              sample brand kit and story
├── fonts/                 the bundled caption fonts and their licenses
├── docs/                  usage guide
└── tests/                 pytest suite (no models or network required)
```

## Troubleshooting

| Problem | Solution |
|---|---|
| `'vedit' is not recognized` | The install folder is not on `PATH`. Use `python scripts\vedit.py ...` from the `vedit` folder, or see [Installation](#installation) |
| `can't open file '...\scripts\vedit.py'` | You are in the wrong folder. `cd` into the `vedit` folder first |
| `ffmpeg not found` | Install FFmpeg and open a new terminal so `PATH` refreshes |
| pip warnings about `license` / `BuildBackendWarning` | Harmless setuptools deprecation notices; ignore them |
| First run is slow | The Whisper model is downloaded once: `small` 484 MB, `large-v3` 3 GB, `large-v3-turbo` 1.6 GB. Use `--model base` on slower machines |
| Transcription is slow on a laptop | Without an NVIDIA GPU, Vedit uses `large-v3-turbo` in place of `large-v3` (about 2× real time on a 6-core CPU). With a GPU, check `pip install nvidia-cublas-cu12 nvidia-cudnn-cu12` on Windows |
| Game or event finds nothing | The video is flat (a static screen or a constant roar). Try another recording, or use Clip a long video if people are talking |
| Wrong transcription language | Pass `--language en` (or `tl`, `es`, `ja`, … any of the [100 codes](scripts/languages.py)) |
| Captions use the wrong font | Set `captions.font` to an installed font, or add `.ttf` files to `fonts/` |
| Vertical crop misses the subject | `pip install opencv-python`, or set `crop_x` per clip (see `vedit frames VIDEO --grid`) |
| Vedit Studio plays a sample clip, not my video | That is the demo (`npm run dev:mock`, the page says Demo). Start the real app with `VEDIT_DEV_ENGINE=1 npm run tauri dev` |
| Vedit Studio says "This video can't be previewed" | The engine is not reachable or the video moved. Restart the app; export still works from the saved edit |
| Captions appear twice, one set over the other | The video already has captions burned in (for example a Reel exported earlier). Import the original recording, or set Captions to off |
| Render error | The message names the failing clip; the full FFmpeg command is saved in `<workdir>/.render_cache/last_final_cmd.txt` |

See [`docs/USAGE.md`](docs/USAGE.md) for a step-by-step guide.

## Roadmap

- [x] Transitions, filters, effects and sound effects
- [x] Split, trim, reorder and slow down gameplay by time
- [ ] Keyframes, freeze frames and reverse playback
- [x] Automatic b-roll suggestions from the transcript
- [ ] Speaker diarization for single-microphone podcasts
- [x] Karaoke and emoji caption styles
- [x] Game and event highlights, category suggestion, b-roll inserts
- [ ] Tune the activity scoring on more real gameplay and event footage (timed: 1 hour of 720p30 in about 3.5 min)
- [x] Automatic chapters for long talks, classes and tutorials (from pauses and keywords)
- [x] Speech, captions and narration in about 100 languages
- [ ] The app's own menus in other languages
- [ ] In-app GPU (CUDA) download
- [ ] Claude Code plugin marketplace listing
- [ ] PyPI release

## Contributing

Contributions are welcome. Read [CONTRIBUTING.md](CONTRIBUTING.md) to get started. To report a security problem privately, see [SECURITY.md](SECURITY.md).

```bash
pip install -e ".[all,dev,studio,cloud]"
ruff check scripts tests
pytest -q
cd app && npm ci && npx tsc --noEmit && npx vitest run && npx playwright test --project=chromium
```

GitHub Actions runs the same checks on every push and pull request (the engine on Python 3.10 and 3.12, and the app's
types, unit tests, screen tests and build). Dependabot opens monthly pull requests (one per ecosystem, minor and patch only) for Python, npm, Cargo and Actions updates.

## Acknowledgements

Built on [FFmpeg](https://ffmpeg.org/), [libass](https://github.com/libass/libass), [faster-whisper](https://github.com/SYSTRAN/faster-whisper), [edge-tts](https://github.com/rany2/edge-tts), [OpenCV](https://opencv.org/) and [NumPy](https://numpy.org/).

## License

The code is released under the [MIT License](LICENSE). © 2026 Angelito P. Decatoria III

- Fonts in `fonts/` and `app/src/fonts/` are under the [SIL Open Font License 1.1](fonts/OFL.txt): Poppins, Montserrat,
  Anton, Bebas Neue, Archivo Black, Bangers, Pacifico and DM Serif Display, and the app's own Bricolage Grotesque and
  Geist (each with its `*-OFL.txt`); Permanent Marker
  is under the Apache License 2.0 (`fonts/PermanentMarker-LICENSE.txt`).
- Videos you edit stay yours. No third-party footage is included in this repository or in release builds.
- The **Juan Fact a Day** name, mascot, logo and artwork are **not** included in this repository and are not covered by the MIT License.
