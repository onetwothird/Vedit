import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type DragEvent } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import DropArt from "../components/DropArt";
import LanguagePicker from "../components/LanguagePicker";
import Screen from "../components/Screen";
import TourCoach from "../components/TourCoach";

import UploadList, { type UploadRow } from "../components/UploadList";
import { engine, engineMediaUrl, isMock, isTauri } from "../engine/client";
import { isWeb } from "../engine/flavor";
import { useJob } from "../engine/events";
import {
  EngineError, type ExportLink, type Story as StoryDoc, type StoryAspect, type StoryBody, type StoryCaptions,
  type StoryMotion, type StoryResult, type StoryScene, type StoryVoice,
} from "../engine/types";
import { t } from "../i18n/t";
import { dropArea } from "../lib/droparea";
import { languageName } from "../lib/languages";
import { assetKind, isAssetRef, rememberAssetInfo, useAssetNames } from "../lib/assetInfo";
import {
  AUDIO_ACCEPT, AUDIO_EXTENSIONS, PHOTO_EXTENSIONS, STORY_ACCEPT, VIDEO_EXTENSIONS, acceptFor, baseName,
  isStoryMediaName, listenNativeDrop, pickAudioNative, pickManyNative, showInFolder,
} from "../lib/native";
import { pickedUrl, rememberAsset, rememberPicked } from "../lib/overlayMedia";
import { getSettings } from "../lib/prefs";
import { STORY_MAX_SECONDS, clock, estimateStorySeconds } from "../lib/storyLength";
import { UploadError, kindOfName, uploadAsset, videoDuration } from "../lib/upload";
import "./import.css";
import "./story.css";

const NO_STEPS = { steps: false };

const ASPECTS: StoryAspect[] = ["9:16", "16:9", "1:1"];
const CAPTIONS: StoryCaptions[] = ["pop", "box", "clean", "none"];
const MOTIONS: StoryMotion[] = ["auto", "in", "out", "left", "right", "none"];
const SAVE_DELAY_MS = 500;

type SaveState = "idle" | "saving" | "saved" | "error";

const kindOf = (path: string): StoryScene["kind"] =>
  isAssetRef(path)
    ? (assetKind(path) === "image" ? "image" : "video")
    : PHOTO_EXTENSIONS.includes(path.split(".").pop()?.toLowerCase() ?? "") ? "image" : "video";

/** The website: the length of each clip uploaded this session, for the 3-minute estimate. */
const clipSeconds = new Map<string, number>();
/** A download link lasts 24 hours; one this old is replaced before it is followed. */
const LINK_STALE_MS = 23 * 3600 * 1000;

const bodyOf = (s: StoryDoc): StoryBody => ({
  title: s.title, aspect: s.aspect, voice: s.voice, captions: s.captions, music: s.music, music_volume: s.music_volume,
  scenes: s.scenes.map(({ media, text, motion, keep_audio }) => ({ media, text, motion, keep_audio })),
});

const message = (e: unknown, fallback: string): string => (e instanceof EngineError && e.status !== 0 ? e.message : fallback);

const RATIO: Record<StoryAspect, string> = { "9:16": "9 / 16", "16:9": "16 / 9", "1:1": "1 / 1" };
/** what "Automatic" becomes for each scene: the same turn the engine takes (scripts/story.py AUTO_MOTIONS) */
const AUTO_MOTIONS = ["in", "right", "out", "left", "up", "in", "down"];
const pad = (n: number) => String(n).padStart(2, "0");
const firstLine = (text: string) => text.split("\n").map((l) => l.trim()).find(Boolean) ?? "";

/** Where a scene's photo or clip can be loaded from: the picked file in a browser, else the engine. */
function sceneUrl(sid: string, scene: StoryScene, version: string): string | null {
  return pickedUrl(scene.media) ?? (isMock() ? null : engineMediaUrl(`/stories/${sid}/file`, { path: scene.media, v: version }));
}

function Seg<T extends string>({ legend, name, keys, prefix, value, onChange }: {
  legend: string; name: string; keys: T[]; prefix: string; value: T; onChange(v: T): void;
}) {
  return (
    <fieldset className="field">
      <legend>{legend}</legend>
      <div className="seg">
        {keys.map((k) => (
          <label key={k} className="seg-opt">
            <input type="radio" name={name} value={k} checked={value === k} onChange={() => onChange(k)} />
            <span>{t(`${prefix}.${k.replace(":", "")}`)}</span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}

/** What a scene shows in the list: the photo itself, or the clip's first frame. */
function SceneThumb({ sid, scene, version }: { sid: string; scene: StoryScene; version: string }) {
  const [broken, setBroken] = useState(false);
  const url = sceneUrl(sid, scene, version);
  useEffect(() => setBroken(false), [url]);
  if (!url || broken) {
    return <span className="sc-thumb empty" aria-hidden="true">{scene.kind === "image" ? <PhotoIcon /> : <ClipIcon />}</span>;
  }
  return (
    <span className="sc-thumb" aria-hidden="true">
      {scene.kind === "image"
        ? <img src={url} alt="" onError={() => setBroken(true)} />
        : <video src={url} muted preload="metadata" onError={() => setBroken(true)} />}
    </span>
  );
}

/** The selected scene as it will look: framed to the story's shape, with its camera move and its first caption. */
function ScenePreview({ sid, scene, index, version, captions }: {
  sid: string; scene: StoryScene; index: number; version: string; captions: StoryCaptions;
}) {
  const [broken, setBroken] = useState(false);
  const url = sceneUrl(sid, scene, version);
  useEffect(() => setBroken(false), [url]);
  const move = scene.kind === "image" ? (scene.motion === "auto" ? AUTO_MOTIONS[index % AUTO_MOTIONS.length] : scene.motion) : "none";
  const line = scene.keep_audio || captions === "none" ? "" : firstLine(scene.text);
  // Pop shows a few words at a time, the first one lit; the preview shows the first three
  const [lead, ...rest] = line.split(/\s+/);
  return (
    <>
      {!url || broken ? (
        <span className="st-still">{scene.kind === "image" ? <PhotoIcon /> : <ClipIcon />}</span>
      ) : scene.kind === "image" ? (
        <img key={`${url}-${move}`} className={`st-media mo-${move}`} src={url} alt="" onError={() => setBroken(true)} />
      ) : (
        <video key={url} className="st-media" src={url} muted loop playsInline autoPlay onError={() => setBroken(true)} />
      )}
      {line && (
        <span className={`st-cap st-cap-${captions}`}>
          {captions === "pop" ? <><b>{lead}</b>{rest.length ? ` ${rest.slice(0, 2).join(" ")}` : ""}</> : line}
        </span>
      )}
    </>
  );
}

export default function Story() {
  const { sid } = useParams();
  const navigate = useNavigate();
  const desktop = isTauri();
  const web = isWeb();
  // the website: files on their way to the library, the finished video's download links
  const [uploads, setUploads] = useState<UploadRow[]>([]);
  const [musicRow, setMusicRow] = useState<UploadRow | null>(null);
  const controllers = useRef(new Map<string, AbortController>());
  const alive = useRef(true);
  const [links, setLinks] = useState<ExportLink[] | null>(null);
  const [linkError, setLinkError] = useState(false);
  const issued = useRef(0);
  useEffect(() => {
    alive.current = true;
    const live = controllers.current;
    return () => {
      alive.current = false; // leaving the screen stops every upload; nothing is added after it
      live.forEach((c) => c.abort());
    };
  }, []);
  const [story, setStory] = useState<StoryDoc | null>(null);
  const [missing, setMissing] = useState(false);
  const [voices, setVoices] = useState<StoryVoice[]>([]);
  const [saveState, setSaveState] = useState<SaveState>("idle");
  const [saveError, setSaveError] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [jobId, setJobId] = useState<string | undefined>();
  const [starting, setStarting] = useState(false);
  const [over, setOver] = useState(false);
  const [showError, setShowError] = useState(false);
  const [active, setActive] = useState(0);
  const creating = useRef(false);
  const latest = useRef<StoryDoc | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const saving = useRef<Promise<boolean>>(Promise.resolve(true));
  const mediaInput = useRef<HTMLInputElement>(null);
  const musicInput = useRef<HTMLInputElement>(null);
  const narrates = useMemo(() => new Set(voices.map((v) => v.language)), [voices]);
  const job = useJob(jobId);
  const running = job?.state === "queued" || job?.state === "running";

  useEffect(() => {
    // Piper voices run on this computer only: the website never offers them
    engine.storyVoices().then((v) => setVoices(web ? v.filter((x) => !x.id.toLowerCase().startsWith("piper")) : v), () => setVoices([]));
  }, [web]);

  useEffect(() => {
    if (!sid) return;
    if (sid === "new") {
      if (creating.current) return;
      creating.current = true;
      engine.createStory().then(
        (s) => navigate(`/s/${s.id}`, { replace: true }),
        () => setMissing(true),
      );
      return;
    }
    creating.current = false; // a later "new story" from here makes another one
    let live = true;
    setMissing(false);
    engine.getStory(sid).then(
      (s) => {
        if (!live) return;
        latest.current = s;
        setStory(s);
        if (web && s.output) {
          engine.storyExports(s.id).then((l) => {
            if (!live) return;
            issued.current = Date.now();
            setLinks(l);
          }, () => undefined);
        }
        const last = s.last_job;
        if (last && (last.state === "queued" || last.state === "running")) {
          setJobId(last.id);
          engine.getJob(last.id).catch(() => undefined);
        }
      },
      () => live && setMissing(true),
    );
    return () => {
      live = false;
    };
  }, [sid, navigate, web]);

  const save = useCallback((): Promise<boolean> => {
    if (timer.current) {
      clearTimeout(timer.current);
      timer.current = null;
    }
    const doc = latest.current;
    if (!doc) return Promise.resolve(true);
    setSaveState("saving");
    saving.current = saving.current.then(() => engine.saveStory(doc.id, bodyOf(doc)).then(
      (saved) => {
        if (latest.current === doc) {
          latest.current = saved;
          setStory(saved);
        }
        setSaveState("saved");
        setSaveError(null);
        return true;
      },
      (e) => {
        setSaveState("error");
        setSaveError(message(e, t("story.save.failed")));
        return false;
      },
    ));
    return saving.current;
  }, []);

  // a change waiting to be saved is saved when the screen closes
  useEffect(() => () => {
    if (timer.current) void save();
  }, [save]);

  function change(fn: (s: StoryDoc) => StoryDoc) {
    const cur = latest.current;
    if (!cur) return;
    const next = fn(cur);
    latest.current = next;
    setStory(next);
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => void save(), SAVE_DELAY_MS);
  }

  const setScene = (i: number, patch: Partial<StoryScene>) =>
    change((s) => ({ ...s, scenes: s.scenes.map((sc, k) => (k === i ? { ...sc, ...patch } : sc)) }));

  function move(i: number, by: -1 | 1) {
    setActive(i + by);
    change((s) => {
      const scenes = [...s.scenes];
      const [sc] = scenes.splice(i, 1);
      scenes.splice(i + by, 0, sc);
      return { ...s, scenes };
    });
  }

  function addMedia(paths: string[]) {
    const ok = paths.filter((p) => isStoryMediaName(baseName(p)));
    const skipped = paths.length - ok.length;
    setNotice(skipped ? t(skipped === 1 ? "story.add.skipped.one" : "story.add.skipped.other", { n: skipped }) : null);
    if (!ok.length) return;
    setActive(latest.current?.scenes.length ?? 0); // show the first one just added
    change((s) => ({
      ...s,
      scenes: [...s.scenes, ...ok.map((media): StoryScene => ({ media, kind: kindOf(media), text: "", motion: "auto", keep_audio: false }))],
    }));
  }

  const addRef = useRef(addMedia);
  addRef.current = addMedia;
  useEffect(() => listenNativeDrop({ onOver: setOver, onDrop: (paths) => addRef.current(paths) }), []);

  async function chooseMedia() {
    if (!desktop) {
      mediaInput.current?.click();
      return;
    }
    try {
      addMedia(await pickManyNative(t("story.add.dialog"), [...PHOTO_EXTENSIONS, ...VIDEO_EXTENSIONS]));
    } catch {
      setError(t("story.add.failed"));
    }
  }

  function onMediaInput(e: React.ChangeEvent<HTMLInputElement>) {
    const files = [...(e.target.files ?? [])];
    e.target.value = "";
    if (web) void uploadMedia(files);
    else addMedia(files.map(rememberPicked));
  }

  function onDrop(e: DragEvent) {
    e.preventDefault();
    setOver(false);
    if (web) void uploadMedia([...e.dataTransfer.files]);
    else if (!desktop) addMedia([...e.dataTransfer.files].map(rememberPicked));
  }

  /** The website: one file into the library with its own progress row; resolves its `asset:` or null when stopped. */
  async function send(file: File, kind: "image" | "video" | "audio", row: UploadRow, onPct: (pct: number) => void): Promise<string | null> {
    const ctl = new AbortController();
    controllers.current.set(row.id, ctl);
    try {
      onPct(0);
      const { ref } = await uploadAsset(file, kind, onPct, ctl.signal);
      if (!alive.current || ctl.signal.aborted) return null;
      rememberAssetInfo(ref, file.name, kind);
      rememberAsset(ref, file); // the preview shows the local copy this session
      if (kind === "video") {
        const seconds = await videoDuration(file).catch(() => null);
        if (seconds !== null) clipSeconds.set(ref, seconds);
      }
      return ref;
    } catch (e) {
      if (alive.current && !(e instanceof UploadError && e.code === "aborted")) {
        setError(e instanceof EngineError || e instanceof UploadError ? e.message : t("upload.failed"));
      }
      return null;
    } finally {
      controllers.current.delete(row.id);
    }
  }

  /** The website: photos and clips are uploaded one after another, each added as a scene once it is in. */
  async function uploadMedia(files: File[]) {
    const ok = files.filter((f) => kindOfName(f.name) === "image" || kindOfName(f.name) === "video");
    const skipped = files.length - ok.length;
    setNotice(skipped ? t(skipped === 1 ? "story.add.skipped.one" : "story.add.skipped.other", { n: skipped }) : null);
    if (!ok.length) return;
    setError(null);
    const rows = ok.map((f, i): UploadRow => ({ id: `${Date.now()}-${i}-${f.name}`, name: f.name, pct: null }));
    setUploads((cur) => [...cur, ...rows]);
    const setPct = (id: string, pct: number) => setUploads((cur) => cur.map((r) => (r.id === id ? { ...r, pct } : r)));
    for (const [i, file] of ok.entries()) {
      if (!alive.current) return;
      const row = rows[i];
      if (cancelledRows.current.has(row.id)) continue; // stopped before its turn
      const ref = await send(file, kindOfName(file.name) as "image" | "video", row, (pct) => setPct(row.id, pct));
      if (!alive.current) return;
      setUploads((cur) => cur.filter((r) => r.id !== row.id));
      if (ref) addMedia([ref]);
    }
  }

  const cancelledRows = useRef(new Set<string>());
  function cancelUpload(id: string) {
    cancelledRows.current.add(id);
    controllers.current.get(id)?.abort();
    setUploads((cur) => cur.filter((r) => r.id !== id));
  }

  async function follow(e: React.MouseEvent<HTMLAnchorElement>, link: ExportLink) {
    setLinkError(false);
    if (Date.now() - issued.current < LINK_STALE_MS) return; // still good: the browser follows it
    e.preventDefault();
    try {
      const again = await engine.storyExports(story!.id);
      const next = again.find((l) => l.name === link.name);
      if (!next) throw new Error("gone");
      issued.current = Date.now();
      setLinks(again);
      const a = document.createElement("a"); // follow the new link for the person
      a.href = next.url;
      a.download = next.name;
      a.click();
    } catch {
      setLinkError(true);
    }
  }

  async function chooseMusic() {
    if (!desktop) {
      musicInput.current?.click();
      return;
    }
    try {
      const path = await pickAudioNative();
      if (path) change((s) => ({ ...s, music: path }));
    } catch {
      setError(t("story.add.failed"));
    }
  }

  function onMusicInput(e: React.ChangeEvent<HTMLInputElement>) {
    const f = e.target.files?.[0];
    e.target.value = "";
    if (web && f && kindOfName(f.name) === "audio") {
      const row: UploadRow = { id: `music-${Date.now()}`, name: f.name, pct: 0 };
      setMusicRow(row);
      setError(null);
      void send(f, "audio", row, (pct) => setMusicRow((r) => (r ? { ...r, pct } : r))).then((ref) => {
        if (!alive.current) return;
        setMusicRow(null);
        if (ref) change((s) => ({ ...s, music: ref }));
      });
      return;
    }
    if (f && AUDIO_EXTENSIONS.includes(f.name.split(".").pop()?.toLowerCase() ?? "")) change((s) => ({ ...s, music: rememberPicked(f) }));
  }

  async function make() {
    if (!story || starting || running || tooLong) return;
    setStarting(true);
    setError(null);
    setShowError(false);
    try {
      if (!(await save())) return;
      const settings = getSettings();
      const out_dir = settings.outputMode === "folder" ? settings.outputFolder : undefined;
      const started = await engine.buildStory(story.id, out_dir ? { out_dir } : {});
      setJobId(started.id);
    } catch (e) {
      setError(message(e, t("story.make.failed")));
    } finally {
      setStarting(false);
    }
  }

  async function cancel() {
    if (!jobId) return;
    try {
      await engine.cancelJob(jobId);
    } catch (e) {
      setError(message(e, t("story.make.failed")));
    }
  }

  async function show(path: string) {
    setShowError(false);
    try {
      await showInFolder(path);
    } catch {
      setShowError(true);
    }
  }

  // a finished video becomes the story's latest one
  useEffect(() => {
    if (job?.state !== "done" || !story) return;
    const first = (job.result as StoryResult | null)?.files?.[0];
    const file = typeof first === "object" && first ? first.name : first;
    if (file && story.output !== file) {
      const next = { ...story, output: file };
      latest.current = next;
      setStory(next);
    }
  }, [job?.state, job?.result, story]);

  // the website: the finished video's download links come with the job
  useEffect(() => {
    if (!web || job?.state !== "done") return;
    const got = ((job.result as StoryResult | null)?.files ?? []).filter((f): f is ExportLink => typeof f === "object" && !!f);
    if (got.length) {
      issued.current = Date.now();
      setLinks(got);
    }
  }, [web, job?.state, job?.result]);

  useAssetNames([...(story?.scenes.map((sc) => sc.media) ?? []), story?.music]);
  const estimate = web && story ? estimateStorySeconds(story.scenes, clipSeconds) : null;
  const tooLong = !!estimate && estimate.seconds > STORY_MAX_SECONDS;

  if (missing) {
    return (
      <Screen bar={NO_STEPS} narrow>
        <h1 className="title">{t("story.title")}</h1>
        <p className="note-text" role="alert">{t("story.missing")}</p>
        <Link className="secondary inline" to="/">{t("story.home")}</Link>
      </Screen>
    );
  }

  if (!story) {
    return (
      <Screen bar={NO_STEPS} narrow>
        <h1 className="title">{t("story.title")}</h1>
        <p className="note-text">{t("story.loading")}</p>
      </Screen>
    );
  }

  const pct = Math.round(job?.pct ?? 0);
  const n = story.scenes.length;
  const at = Math.min(active, Math.max(0, n - 1));
  const cur = n ? story.scenes[at] : null;
  const output = story.output;
  const failed = job?.state === "failed";
  const rendering = job?.stage === "render";
  const voiceLanguage = voices.find((v) => v.id === story.voice)?.language ?? "en";
  const offered = voices.filter((v) => v.language === voiceLanguage);
  const stage = t(rendering ? "story.stage.render" : "story.stage.voices");

  return (
    <Screen bar={NO_STEPS}>
      <TourCoach screen="story" />
      <div className={`imp st${over ? " over" : ""}`} {...dropArea(setOver, onDrop)}>
        <div className="story-head">
          <h1 className="title imp-title">{t("story.title")}</h1>
          <span className="story-saved" role="status">
            {saveState === "saving" && t("story.save.saving")}
            {saveState === "saved" && t("story.save.saved")}
          </span>
        </div>
        {saveError && <p className="error" role="alert">{saveError}</p>}

        <div className="imp-grid">
          <div className="imp-monitor">
            <div
              className={`viewer st-viewer${cur ? " has-file" : ""}${running ? " working" : ""}`}
              role="group"
              aria-label={t("story.add.label")}
            >
              {cur ? (
                <span className="st-frame" style={{ "--ar": RATIO[story.aspect] } as CSSProperties} aria-hidden="true">
                  <ScenePreview sid={story.id} scene={cur} index={at} version={story.updated} captions={story.captions} />
                </span>
              ) : (
                <div className="vf-empty">
                  <DropArt kind="photos" />
                  <span className="vf-empty-title">
                    <span className="by-mouse">{t("story.drop.title")}</span><span className="by-touch">{t("story.drop.touch")}</span>
                  </span>
                  <span className="vf-empty-hint">{t("story.add.empty")}</span>
                  <button type="button" className="vf-choose" onClick={() => void chooseMedia()}>{t("story.add")}</button>
                </div>
              )}
              {running && (
                <>
                  <span className="vf-scan" aria-hidden="true" />
                  <div className="vf-work">
                    <span className="vf-work-pct">{pct}%</span>
                    <span className="vf-work-stage" aria-hidden="true" data-stage={stage} />
                  </div>
                </>
              )}
              {cur && (
                <div className="vf-bar">
                  <span className="vf-tc mono">{pad(at + 1)} / {pad(n)}</span>
                  <span className="vf-file"><span className="file-name mono" title={cur.media}>{baseName(cur.media)}</span></span>
                </div>
              )}
              <input ref={mediaInput} type="file" accept={web ? acceptFor([...PHOTO_EXTENSIONS, ...VIDEO_EXTENSIONS]) : STORY_ACCEPT} multiple hidden onChange={onMediaInput} />
            </div>

            {n > 0 && (
              <section className="st-scenes" aria-labelledby="scenes-h">
                <div className="st-scenes-head">
                  <h2 id="scenes-h">{t("story.scenes")}</h2>
                  <span className="set-note">{t("story.scenes.hint")}</span>
                </div>
                <ol className="sc-list">
                  {story.scenes.map((sc, i) => {
                    const name = baseName(sc.media);
                    return (
                      <li key={`${sc.media}-${i}`} className={`sc${i === at ? " active" : ""}`} onFocus={() => setActive(i)} onClick={() => setActive(i)}>
                        <span className="sc-num" aria-hidden="true">{pad(i + 1)}</span>
                        <SceneThumb sid={story.id} scene={sc} version={story.updated} />
                        <div className="sc-body">
                          <div className="sc-top">
                            <span className="sc-name mono" title={sc.media}>{name}</span>
                            <span className="sc-tools">
                              <button type="button" className="icon-btn" aria-label={t("story.scene.up", { n: i + 1 })} disabled={i === 0} onClick={() => move(i, -1)}>
                                <ArrowIcon up />
                              </button>
                              <button type="button" className="icon-btn" aria-label={t("story.scene.down", { n: i + 1 })} disabled={i === n - 1} onClick={() => move(i, 1)}>
                                <ArrowIcon />
                              </button>
                              <button type="button" className="icon-btn" aria-label={t("story.scene.remove", { n: i + 1 })}
                                onClick={() => change((s) => ({ ...s, scenes: s.scenes.filter((_, k) => k !== i) }))}>
                                <RemoveIcon />
                              </button>
                            </span>
                          </div>
                          {sc.keep_audio ? (
                            <p className="set-note">{t("story.scene.ownsound.note")}</p>
                          ) : (
                            <label className="sc-text">
                              <span className="sr-only">{t("story.scene.say", { n: i + 1 })}</span>
                              <textarea
                                rows={2}
                                maxLength={2000}
                                value={sc.text}
                                placeholder={t(sc.kind === "image" ? "story.scene.say.placeholder" : "story.scene.say.placeholder.clip")}
                                onChange={(e) => setScene(i, { text: e.target.value })}
                              />
                            </label>
                          )}
                          <div className="sc-opts">
                            {sc.kind === "image" ? (
                              <label className="sc-motion">
                                <span>{t("story.scene.motion")}</span>
                                <select value={sc.motion} onChange={(e) => setScene(i, { motion: e.target.value as StoryMotion })}>
                                  {MOTIONS.map((m) => <option key={m} value={m}>{t(`story.motion.${m}`)}</option>)}
                                </select>
                              </label>
                            ) : (
                              <label className="sc-own">
                                <input type="checkbox" checked={sc.keep_audio} onChange={(e) => setScene(i, { keep_audio: e.target.checked })} />
                                <span>{t("story.scene.ownsound")}</span>
                              </label>
                            )}
                          </div>
                        </div>
                      </li>
                    );
                  })}
                </ol>
                <button type="button" className="st-add" onClick={() => void chooseMedia()}>
                  <PlusIcon />
                  <span>{t("story.add")}</span>
                  <span className="st-add-hint">{t("story.add.more")}</span>
                </button>
              </section>
            )}
            <UploadList rows={uploads} onCancel={cancelUpload} label={t("story.add.label")} />
            {notice && <p className="set-note" role="status">{notice}</p>}
          </div>

          <aside className="imp-slate st-slate" aria-label={t("story.look")}>
            <label className="field story-name">
              <span className="legend">{t("story.name")}</span>
              <input
                className="ed-input"
                value={story.title}
                maxLength={80}
                placeholder={t("story.name.placeholder")}
                onChange={(e) => change((s) => ({ ...s, title: e.target.value }))}
              />
            </label>
            <div className="imp-fields">
              <Seg legend={t("story.shape")} name="aspect" keys={ASPECTS} prefix="story.shape" value={story.aspect}
                onChange={(aspect) => change((s) => ({ ...s, aspect }))} />
              <Seg legend={t("story.captions")} name="captions" keys={CAPTIONS} prefix="story.captions" value={story.captions}
                onChange={(captions) => change((s) => ({ ...s, captions }))} />
              {narrates.size > 1 && (
                <LanguagePicker label={t("story.language")} value={voiceLanguage} only={narrates}
                  onChange={(code) => {
                    const first = voices.find((v) => v.language === code);
                    if (first && code !== voiceLanguage) change((s) => ({ ...s, voice: first.id }));
                  }} />
              )}
              <label className="field story-voice">
                <span className="legend">{t("story.voice")}</span>
                <select value={story.voice} onChange={(e) => change((s) => ({ ...s, voice: e.target.value }))}>
                  {(offered.length ? offered : [{ id: story.voice, name: story.voice }]).map((v) => <option key={v.id} value={v.id}>{v.name}</option>)}
                </select>
                <span className="set-note">
                  {offered.find((v) => v.id === story.voice)?.borrowed && <>{t("story.voice.borrowed", { language: languageName(voiceLanguage) })} </>}
                  {t("story.voice.note")}
                </span>
              </label>
              <div className="field story-music" role="group" aria-labelledby="music-l">
                <span className="legend" id="music-l">{t("story.music")}</span>
                {story.music ? (
                  <>
                    <span className="st-music-name">
                      <NoteIcon />
                      <span className="sc-name mono" title={story.music}>{baseName(story.music)}</span>
                    </span>
                    <label className="story-volume">
                      <span>{t("story.music.volume")}</span>
                      <input type="range" min={0} max={0.5} step={0.01} value={story.music_volume}
                        onChange={(e) => change((s) => ({ ...s, music_volume: Number(e.target.value) }))} />
                    </label>
                    <div className="row">
                      <button type="button" className="secondary" onClick={() => void chooseMusic()}>{t("story.music.change")}</button>
                      <button type="button" className="secondary" onClick={() => change((s) => ({ ...s, music: null }))}>{t("story.music.remove")}</button>
                    </div>
                  </>
                ) : (
                  <button type="button" className="secondary st-music-add" onClick={() => void chooseMusic()}>{t("story.music.add")}</button>
                )}
                {musicRow && <UploadList rows={[musicRow]} onCancel={(id) => controllers.current.get(id)?.abort()} />}
                <input ref={musicInput} type="file" accept={web ? acceptFor(AUDIO_EXTENSIONS) : AUDIO_ACCEPT} hidden onChange={onMusicInput} />
              </div>
            </div>

            <section className="st-make" aria-labelledby="make-h">
              <h2 id="make-h" className="sr-only">{t("story.make")}</h2>
              {running ? (
                <div className="st-run">
                  <ol className="st-stages">
                    <li className={rendering ? "done" : "current"}>{t("story.stage.voices")}</li>
                    <li className={rendering ? "current" : undefined}>{t("story.stage.render")}</li>
                  </ol>
                  <div className="meter" role="progressbar" aria-label={t("story.progress")} aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct}>
                    <i style={{ width: `${pct}%` }} />
                  </div>
                  <button type="button" className="secondary" onClick={() => void cancel()}>{t("story.cancel")}</button>
                </div>
              ) : (
                <>
                  {failed && <p className="error" role="alert">{job?.error || t("story.make.failed")}</p>}
                  {job?.state === "cancelled" && <p className="note-text" role="status">{t("story.cancelled")}</p>}
                  {error && <p className="error" role="alert">{error}</p>}
                  <button type="button" className="primary imp-start" disabled={n === 0 || starting || tooLong || uploads.length > 0} onClick={() => void make()}>
                    {starting ? t("story.make.starting") : t(output ? "story.make.again" : "story.make")}
                  </button>
                  {n === 0 && <p className="imp-start-note">{t("story.make.needs")}</p>}
                  {estimate && (tooLong ? (
                    <p className="error" role="alert">{t("story.cap.over", { t: clock(estimate.seconds) })}</p>
                  ) : (
                    <p className="imp-start-note">
                      {n === 0 ? t("story.cap") : t(estimate.unknown ? "story.cap.unknown" : "story.cap.estimate", { t: clock(estimate.seconds) })}
                    </p>
                  ))}
                  {output && web && (
                    <div className={`st-out${job?.state === "done" ? " fresh" : ""}`} role="status">
                      <span className="st-out-label">{t(job?.state === "done" ? "story.done" : "story.last")}</span>
                      {(links ?? []).map((link) => (
                        <span key={link.name} className="row">
                          <span className="sc-name mono" title={link.name}>{link.name}</span>
                          <a className="secondary inline" href={link.url} download={link.name} aria-label={t("export.download.label", { name: link.name })}
                            onClick={(e) => void follow(e, link)}>
                            {t("export.download")}
                          </a>
                        </span>
                      ))}
                      <span className="set-note">{t("story.download.note")}</span>
                    </div>
                  )}
                  {linkError && <p className="error" role="alert">{t("export.download.error")}</p>}
                  {output && !web && (
                    <div className={`st-out${job?.state === "done" ? " fresh" : ""}`} role="status">
                      <span className="st-out-label">{t(job?.state === "done" ? "story.done" : "story.last")}</span>
                      <span className="sc-name mono" title={output}>{baseName(output)}</span>
                      <button type="button" className="secondary" disabled={!desktop} onClick={() => void show(output)}>{t("story.show")}</button>
                    </div>
                  )}
                  {showError && <p className="error" role="alert">{t("story.show.error")}</p>}
                </>
              )}
            </section>
          </aside>
        </div>
      </div>
    </Screen>
  );
}

const ICON = { viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", strokeWidth: 1.8, strokeLinecap: "round", strokeLinejoin: "round" } as const;

function ArrowIcon({ up }: { up?: boolean }) {
  return <svg {...ICON} aria-hidden="true"><path d={up ? "M12 19V5m-6 6 6-6 6 6" : "M12 5v14m6-6-6 6-6-6"} /></svg>;
}

function RemoveIcon() {
  return <svg {...ICON} aria-hidden="true"><path d="M5 7h14M10 11v6m4-6v6M9 7l1-3h4l1 3m-9 0 1 13h10l1-13" /></svg>;
}

function PhotoIcon() {
  return <svg {...ICON}><rect x="3" y="5" width="18" height="14" rx="2.5" /><circle cx="9" cy="10" r="1.6" /><path d="m4 17 5-5 4 4 3-3 4 4" /></svg>;
}

function ClipIcon() {
  return <svg {...ICON}><rect x="3" y="5" width="18" height="14" rx="2.5" /><path d="m10 9.5 4.5 2.5-4.5 2.5z" /></svg>;
}

function PlusIcon() {
  return <svg {...ICON} aria-hidden="true"><path d="M12 5v14M5 12h14" /></svg>;
}

function NoteIcon() {
  return <svg {...ICON} aria-hidden="true"><path d="M9 18V5l11-2v13" /><circle cx="6" cy="18" r="3" /><circle cx="17" cy="16" r="3" /></svg>;
}
