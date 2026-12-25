# Changelog

## 0.6.0 - 2026-12-25

**Speech**
- **Whole sentences no longer go missing.** The speech model now and then jumped over a sentence, in any language: up to a quarter of
  a one-minute Hindi talk was not in its transcript, captions or cuts. It now listens in shorter stretches, and where a voice is heard
  but no words were written down it listens again. Nine test talks in nine languages, read by computer voices, all come out 97 % right or better
- Pauses are found in languages written without commas and full stops too, such as Japanese and Thai, so their dead air is cut as well
- Videos imported before keep their old words until they are imported again, or read again with "Wrong language?"

**Captions**
- **Correct anything the captions say**: pick one word or several in the Transcript and type any number of words in their place, or leave
  them out of the captions. The cuts stay where they are, and "Use what was heard" brings the words back. One word can still be
  changed everywhere in the clip
- **Wrong language?** in the Transcript listens to the video again in another language. The cuts and layers are kept, and an AI model is
  downloaded first if that language needs one. Windows app only
- Captions can come up to 2 seconds earlier or later, and sit at any height
- A gameplay clip somebody talks over has a Transcript too, to correct its captions

**Editing**
- **Text and small windows go anywhere**: drag them on the video, or use the sliders. Any size, and photos and videos can be see-through
- Wider ranges: speed 0.1x to 16x, zoom to 5x, transitions to 3 s, fades to 10 s, sounds and pieces to 4 times the volume, text up to
  1,000 letters, a timeline that zooms in 4 times closer, 200 clips in a video and 200 videos in a batch in the Windows app

**Export**
- **Big edits export**: a clip with hundreds of cuts, texts, sounds, effects or photos failed on Windows with a command that was too long.
  There is no such limit any more
- Photos and videos over the clip stay until their last frame; they went one frame early

## 0.5.1 - 2026-12-25

**Speech**
- **Cuts land in the quiet around a word**: word times at a pause now follow the voice itself, so a cut no longer takes the end of a
  word or keeps dead air, and captions come in with their word (they could be up to a third of a second early). Where the background
  is too loud to hear a pause, the times stay as they were. Videos imported before keep their old times until they are imported again
- **The microphone is no longer lost**: a recording with the game and the microphone on separate tracks (OBS, ShadowPlay) keeps both
  in the captions, the preview and the export. One that also has a full mix doubles nothing
- **Speakers come out closer in volume**: a guest 14 dB softer than the host ends up about 4 dB softer, and the room is not brought up

**Export**
- **HDR phone videos keep their colours** in the preview and the export, instead of looking grey. Full-range and older videos and photos
  are stored in the same kind of colour as the rest of the edit
- Recordings with an uneven frame rate stay smooth: the export uses the real rate, not the average
- Very short clips without sound can be exported, and faint noise in a short clip is not raised to full volume
- Gameplay and events keep their bass: the voice clean-up is on for speech only (Sound, "Clean up voice")
- Slow and fast pieces keep their sound with the picture, and a piece made louder does not distort

## 0.5.0 - 2026-12-25

**New**
- **Gameplay stays whole in a vertical clip**: the recording fits the width with a blurred copy behind it, so the minimap, the
  crosshair and the kill feed are all in the frame. Its size and place are yours to change (Framing)
- **Edit gameplay by time**: split a clip into pieces, drag them into another order, trim their edges, copy or delete them.
  Each piece has its own speed (0.25x to 4x), volume and mirror
- **20 colour filters** with a strength, and warmth
- **27 transitions**, the same on every cut or a different one on each, and a fade from and to black
- **15 effects** (shake, glitch, zoom punch, VHS and more) and **10 sound effects**, on lanes of their own
- **Text styles**: font, colour, outline or box, and four ways to come in
- The preview plays filters, effects, sounds, transitions and the blurred background. During a transition the outgoing picture is
  held still; in the export it keeps moving

**Better**
- Exports with a blurred background are quicker: a 20 s gameplay clip went from 50 s to 39 s

**Fixed**
- The app builds again after the Tauri update: its npm packages match the Rust ones, and a test checks they stay matched
- Google and Facebook sign in: when one is switched off, or the account service can't be reached, the app says so instead of
  opening a browser page that only shows an error

## 0.4.0 - 2026-12-24

**New**
- **About 100 languages**: speech, captions and clip picking work in 100 languages plus Taglish, chosen from a searchable
  list or found automatically. Right-to-left scripts, and languages written without spaces, are captioned as they are
  written (`scripts/languages.py`)
- **Narration in 98 languages** for photo stories: 73 with a native voice, 25 read by a voice from a related language with
  an accent, which the app says (`scripts/voices.py`)
- **A new look**: bright by default with a dark theme one click away, real footage on every card, and two colours that
  always mean the same thing (yellow is kept, red is cut). Import, Settings, sign in, Terms and Privacy are redesigned, and
  every screen works on a phone
- Drop a video anywhere on Import; a file dropped elsewhere no longer replaces the app

**Better**
- **Undo is exact**: undoing a cut no longer brings back the pauses Vedit had already removed around it, and each piece
  keeps its own zoom
- Clips no longer run into the goodbye ("Thank you for watching"), in about 20 languages (`signs_off`)
- A guided tour waits while the mouse moves and ends when you use the screen
- The transcript's footer counts removed pauses, not only cut words
- A vlog filmed upright keeps its upright shape
- The website keeps its built files in the browser between visits, and its script no longer carries the demo engine

**Fixed**
- A short last caption could replace the caption before it and show the last line twice, or stop the export of a very short
  clip (`merge_fast`)
- A video in a folder with a quote in its name ("Lito's videos") exports. Joining the clips, titles and colour looks all failed
- A photo story in Japanese, Chinese, Thai or another language written without spaces shows its real length

**Fixed on the website's engine**
- An upload that is really a playlist is refused: FFmpeg would have opened the files it names
- With too many pages open, a page that lost its live updates waits its turn instead of taking another page's place

**Removed**
- The Fact Reels starter kit. `vedit reels build` still builds a kit you already have; `vedit reels new` says so

**Also**
- Game and event scoring decodes with all CPU threads and runs its motion and scene passes side by side: a 40 s 1080p120
  clip went from 23 s to 13 s. A 1 hour 720p30 recording is scored in about 3.5 minutes
- **Automatic chapters** for a whole video of 6 minutes or more (a vlog, tutorial or long talk): split at the longest pauses,
  titled by the keywords of each part, written as `<output>.chapters.txt` in YouTube format (`scripts/chapters.py`)

## 0.3.0 - 2026-12-15
- **Vedit Studio**, the desktop app, with a Windows installer: nine ways to start (clips from a long video, game
  highlights, tutorial or screen recording, webinar or class, event recap, vlog, Quick Reel, photos and script, batch)
- **Game and event highlights** from loud bursts, fast motion and scene cuts, with no speech needed; a category
  suggestion after a quick look at a chosen video
- **Guided tours** on every screen (a pixel cursor points at each part, worded for the category), a Tour button in the
  top bar, and Settings > General > Guided tours to turn them off or replay them; a tour and samples page per category
- **Frame and resolution**: any shape from 1:3 to 3:1 for any platform, 480p to 4K, where the picture sits, crop or
  blur or pad; the preview matches the export
- **B-roll inserts** that pause the main video, spliced into the render with captions and chapters shifted
- Taglish, Tagalog and English work on the command line too (`--language taglish`, `tagalog`, `filipino`), and the
  speech model follows the language
- Sign in follows the theme (dark and light); the AI key Save, Test and Remove buttons always respond
- CI runs the app's checks as well as the engine's; Dependabot sends monthly grouped updates
- Python 3.10 or newer is required
- **Website setup guide** (`cloud/README.md`): the owner's steps in order for Modal (with the spending limit),
  Cloudflare R2, Supabase (with SQL checks: concurrent charges can't overspend, a refund counts once, the browser key
  can't call the usage functions), the `vedit-cloud` secret, deploy, the T4 or L4 choice, and Vercel
- `app/vercel.json`: the website on Vercel (`npm run build:web`) with a security policy that allows only the engine,
  the R2 bucket and Supabase; a Vercel build stops while its placeholders are not filled in
- `cloud/smoke.py`: a live check after `modal deploy` (engine, sign-in, usage, an upload round trip, and the Modal
  behaviours the engine relies on), printing PASS or FAIL lines and never a secret
- The cloud engine refuses to start, naming any missing setting, and builds its R2 storage and Supabase usage from the
  `vedit-cloud` secret; Supabase `sb_secret_` keys are sent only as `apikey`
- Cloud access logs show sign-in tokens in media and websocket addresses as `REDACTED`
- Desktop builds with `VITE_CLOUD_URL` allow only that cloud engine in their security policy (`npm run csp:desktop`)
- **Caption look in the editor**: font (ten bundled fonts, so preview and export match everywhere), size, text colour,
  outline and its colour, shadow, all caps, word bounce and Reset look. Default font is now Montserrat ExtraBold.
  Engine keys `scale`, `outline_scale`, `bold` (`scripts/captions.py`)
- **Words at a time is exact**: a count chosen in the editor is never exceeded (fast speech no longer joins two groups);
  Clean offers 4-12 words
- Settings: the brand-kit caption preview is drawn by the editor's caption renderer, so each style looks as exported
- Caption panels wrap instead of scrolling sideways on narrow windows and phones
- **Faster on NVIDIA GPUs**: speech recognition runs on the GPU through CTranslate2 (no PyTorch needed), batched
  with silence skipped and int8 weights: 120 s of Taglish went from 257 s on the CPU to 10 s. The preview copy
  encodes with NVENC when it works (`scripts/accel.py`). `VEDIT_DEVICE=cpu` turns the GPU off; on Windows the
  cuBLAS/cuDNN DLLs come from the `nvidia-cublas-cu12` / `nvidia-cudnn-cu12` wheels or `VEDIT_CUDA`
- **Computers without an NVIDIA GPU** use the new `large-v3-turbo` model in place of `large-v3` (downloaded
  automatically, 1.6 GB): about 2x real time on a 6-core CPU
- Editor: **Suggest b-roll** in the B-roll tool finds the moments a clip names a thing or place and the photos or
  videos in a folder you pick that show it (by file name, and by meaning with an AI key); add or skip each one
  (`scripts/broll.py`, `POST /projects/{pid}/clips/{hid}/broll`)
- **No-code Windows workflow**: `1_INSTALL.bat` (installs Python, FFmpeg and dependencies) and
  `2_MAKE_VIDEO.bat` (drag a video on it, pick platform and English / Filipino / Taglish); guide in `START_HERE.md`
- Transcription falls back to CPU when the GPU is unusable (e.g. missing cuBLAS DLLs) instead of crashing
- Reframe: no crash with OpenCV 5 (no `CascadeClassifier`); OpenCV pinned `<5`
- Fact cards: per-card `safe_bottom` to keep card text clear of the captions
- **Fact Reels starter kit** (`templates/fact_reels/`, `vedit reels new|story|build|demo`): make fact Reels with your own brand and raw footage; step-by-step guide in the kit's README
- Story mode: raw **video scenes with cards**: the card is composited over the footage (dimmed while visible,
  `card_hold` to hide it); clips shorter than the narration loop
- Story mode: **talking clips** (`"video"` + `"keep_audio": true`, no `lines`): real voice kept, auto-transcribed
  for word-by-word subtitles (`defaults.transcribe`); stories without any AI narration work
- New shared modules `scripts/brand.py`, `scripts/cards.py`, `scripts/sfx.py` (driven by `brand.json`)
- Transcription: pass samples to faster-whisper directly (fixes `metadata_errors` crash with some PyAV versions)
- Story mode: **continuous narration** (`defaults.narration: "continuous"`): whole script voiced in one take,
  long TTS pauses tightened (`max_pause`), cut only between scenes on frame boundaries
- Story mode: `say` pronunciation spelling per line; subtitles keep the real text, aligned word-for-word to the voice
- Story mode: motion-graphics card animation (`animate`, new `scripts/animate_card.py`), `motion_strength`,
  shared series settings via `extends`, TTS silence trimming in per-line mode
- Captions: numeric `position`, `outline_color`, `outline`, `shadow`, `active_scale`; speaker color no longer hides the highlight
- Bundled Poppins font (SIL OFL) in `fonts/`
- Tests: read script output as UTF-8 (fixes failures on Windows)

## 0.2.0
- `vedit auto`: one command from raw video to finished video, with platform presets
  (youtube, shorts, tiktok, reels, square, podcast, tutorial, clean) and batch processing
- Brand kit (`brand.json`): fonts, caption colors, logo watermark, intro/outro, music, LUT, spelling fixes
- Multi-format export from one edit: `vedit render edl.json --formats 9:16,1:1`
- `vedit thumbs`: thumbnail candidates + ready-made thumbnail with title text
- YouTube chapters file from `chapters` in edl.json
- `pip install` support with the `vedit` command; test suite + GitHub Actions CI
- Windows fixes: UTF-8 console output, ffmpeg filter path escaping

## 0.1.0
- Analyze (word-level transcript, silences, scenes, contact sheets), autocut, renderer with caching
- Captions (pop/box/clean), punch-ins, reframing, b-roll/image/text/sfx overlays, music ducking, loudness
- Multicam sync + speaker detection
- Story mode: photos + script -> AI-voiced skit (edge-tts, OpenAI, ElevenLabs, Piper, system)
