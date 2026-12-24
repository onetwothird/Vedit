import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { Link, useParams } from "react-router-dom";
import FilmFrame from "../components/FilmFrame";
import NoCloudVideo, { needsDesktop } from "../components/NoCloudVideo";
import Screen from "../components/Screen";
import TourCoach from "../components/TourCoach";
import { tourKey } from "../lib/tour";
import { engine, isTauri } from "../engine/client";
import { isWeb } from "../engine/flavor";
import { jobStore, useJob, useJobs } from "../engine/events";
import type { Aspect, ExportBody, ExportLink, ExportResult, FilmstripInfo, Job, Project, ProjectClip } from "../engine/types";
import { t } from "../i18n/t";
import { frameSize, parseAspect, RESOLUTIONS, type Resolution } from "../lib/frame";
import { defaultFormat, isWhole } from "../lib/projectKind";
import { useClipStore } from "../edit/edlStore";
import { sortClips } from "../lib/clips";
import { useBoxWidth } from "../lib/useBoxWidth";
import { useFilmstrip } from "../lib/useFilmstrip";
import { formatClock } from "../lib/time";
import { CLOUD_ACTIVE_JOBS, clearExports, dropWaiting, retryExport, rowState, startExports, useExportQueue, type ExportRow } from "../lib/exportQueue";
import { baseName, pickFolderNative, showInFolder } from "../lib/native";
import { defaultOutputFolder } from "../lib/outputFolder";
import { getSettings } from "../lib/prefs";

type Quality = "normal" | "high";

const ACTIVE = ["queued", "running"];

/** A download link lasts 24 hours; one this old is replaced before it is followed. */
const LINK_STALE_MS = 23 * 3600 * 1000;

/** Every queued or running export job of the project, straight from the engine and into the live job store. */
async function seedActive(pid: string): Promise<Job[]> {
  try {
    const list = await engine.activeJobs(pid, "export");
    list.forEach((j) => jobStore.upsert(j, "http"));
    return list;
  } catch {
    return [];
  }
}

const FORMATS: { value: Aspect; label: string }[] = [
  { value: "9:16", label: "export.format.916" },
  { value: "1:1", label: "export.format.11" },
  { value: "16:9", label: "export.format.169" },
];

const plural = (key: string, n: number, vars: Record<string, string | number> = {}) =>
  t(`${key}.${n === 1 ? "one" : "other"}`, { n, ...vars });

function Check({ checked, onChange, children }: { checked: boolean; onChange(v: boolean): void; children: ReactNode }) {
  return (
    <label className="opt">
      <span className="keep">
        <input type="checkbox" className="sr-only" checked={checked} onChange={(e) => onChange(e.target.checked)} />
        <span className="box" aria-hidden="true">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round">
            <path d="M5 12.5l4.5 4.5L19 7.5" />
          </svg>
        </span>
      </span>
      <span className="opt-text">{children}</span>
    </label>
  );
}

/** One kept clip as its own first frame: click anywhere on it to leave it out of this export. */
function ClipPick({ clip, film, checked, onChange }: { clip: ProjectClip; film: FilmstripInfo | null; checked: boolean; onChange(v: boolean): void }) {
  const [box, w] = useBoxWidth<HTMLSpanElement>(200);
  const h = clip.highlight;
  return (
    <label className={`ex-clip${checked ? "" : " off"}`}>
      <span className="ex-frame" ref={box}>
        <FilmFrame film={film} t={h.start} fit={{ width: w, height: Math.round((w * 9) / 16) }} />
        <span className="ex-len mono" aria-hidden="true">{formatClock(h.end - h.start)}</span>
      </span>
      <span className="keep">
        <input type="checkbox" className="sr-only" checked={checked} onChange={(e) => onChange(e.target.checked)} />
        <span className="box" aria-hidden="true">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round">
            <path d="M5 12.5l4.5 4.5L19 7.5" />
          </svg>
        </span>
      </span>
      <span className="ex-title">{h.title}</span>
    </label>
  );
}

/** The website: finished files as Download links. A link about to expire is replaced by a fresh one before it is followed. */
function DownloadList({ pid, links: given, since }: { pid: string; links: ExportLink[]; since: number }) {
  const nameId = useId();
  const [fresh, setFresh] = useState<{ links: ExportLink[]; at: number } | null>(null);
  const [failed, setFailed] = useState(false);
  const current = fresh && fresh.at > since ? fresh : { links: [], at: since };

  async function follow(e: React.MouseEvent<HTMLAnchorElement>, link: ExportLink) {
    setFailed(false);
    if (Date.now() - current.at < LINK_STALE_MS) return; // still good: the browser follows it
    e.preventDefault();
    try {
      const again = await engine.projectExports(pid);
      const next = again.find((l) => l.name === link.name);
      if (!next) throw new Error("gone");
      setFresh({ links: again, at: Date.now() });
      const a = document.createElement("a"); // follow the new link for the person
      a.href = next.url;
      a.download = next.name;
      a.click();
    } catch {
      setFailed(true);
    }
  }

  return (
    <>
      <ul className="q-files">
        {given.map((g) => current.links.find((l) => l.name === g.name) ?? g).map((link, i) => (
          <li key={link.name} className="q-file">
            <span className="q-name mono" id={`${nameId}-${i}`} title={link.name}>{link.name}</span>
            <a className="secondary inline" href={link.url} download={link.name} aria-label={t("export.download.label", { name: link.name })} onClick={(e) => void follow(e, link)}>
              {t("export.download")}
            </a>
          </li>
        ))}
      </ul>
      {failed && <p className="error" role="alert">{t("export.download.error")}</p>}
    </>
  );
}

/** The website: everything exported from this project that is still stored, so leaving Export never loses a file. */
function FinishedExports({ pid, version }: { pid: string; version: number }) {
  const [found, setFound] = useState<{ links: ExportLink[]; at: number } | "error" | null>(null);
  const [again, setAgain] = useState(0);
  useEffect(() => {
    let live = true;
    engine.projectExports(pid).then(
      (links) => live && setFound({ links, at: Date.now() }),
      () => live && setFound((old) => (old && old !== "error" ? old : "error")),
    );
    return () => {
      live = false;
    };
  }, [pid, version, again]);

  if (!found || (found !== "error" && !found.links.length)) return null;
  return (
    <section className="set-sec" aria-labelledby="ex-finished">
      <h2 id="ex-finished">{t("export.finished")}</h2>
      {found === "error" ? (
        <div className="q-fail">
          <p className="error" role="alert">{t("export.finished.error")}</p>
          <button type="button" className="secondary" onClick={() => setAgain((n) => n + 1)}>{t("export.row.retry")}</button>
        </div>
      ) : (
        <>
          <p className="set-note">{t("export.finished.note")}</p>
          <DownloadList pid={pid} links={found.links} since={found.at} />
        </>
      )}
    </section>
  );
}

function QueueRow({ row, pid, desktop }: { row: ExportRow; pid: string; desktop: boolean }) {
  const job = useJob(row.jobId);
  const nameId = useId();
  const web = isWeb();
  const [showError, setShowError] = useState(false);
  const state = rowState(row, job);
  const pct = Math.round(job?.pct ?? 0);
  const result = job?.result as ExportResult | null | undefined;
  const files = (result?.renders ?? []).map((r) => r.path);
  const links = (result?.files ?? []).filter((f): f is ExportLink => typeof f === "object");
  const warnedThumb = !!result?.warnings?.some((w) => w.kind === "thumbnail");
  const why = row.error !== undefined ? row.error || t("export.error.start") : job?.error || t("export.row.failed");

  async function show(path: string) {
    setShowError(false);
    try {
      await showInFolder(path);
    } catch {
      setShowError(true);
    }
  }

  return (
    <li className={`q-row ${state}`}>
      <div className="q-main">
        <span className="q-title">{row.title}</span>
        {state === "queued" && <span className="q-state">{t("export.row.waiting")}</span>}
        {state === "running" && <span className="q-state mono">{t("export.row.pct", { pct })}</span>}
        {state === "cancelled" && <span className="q-state">{t("export.row.cancelled")}</span>}
      </div>
      {state === "running" && (
        <div className="meter" role="progressbar" aria-label={t("export.row.progress", { title: row.title })} aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct}>
          <i style={{ width: `${pct}%` }} />
        </div>
      )}
      {state === "done" && web && <DownloadList pid={pid} links={links} since={row.sentAt} />}
      {state === "done" && !web && (
        <ul className="q-files">
          {files.map((path, i) => (
            <li key={path} className="q-file">
              <span className="q-name mono" id={`${nameId}-${i}`} title={path}>{baseName(path)}</span>
              <button type="button" className="secondary" disabled={!desktop} aria-describedby={`${nameId}-${i}`} onClick={() => void show(path)}>
                {t("export.row.show")}
              </button>
            </li>
          ))}
        </ul>
      )}
      {state === "done" && warnedThumb && <p className="set-note">{t("export.row.thumbwarn")}</p>}
      {state === "done" && showError && <p className="error" role="alert">{t("export.row.show.error")}</p>}
      {(state === "failed" || state === "cancelled") && (
        <div className="q-fail">
          {state === "failed" && <p className="error" role="alert">{why}</p>}
          <button type="button" className="secondary" disabled={row.sending} onClick={() => retryExport(pid, row.hid)}>{t("export.row.retry")}</button>
        </div>
      )}
    </li>
  );
}

export default function Export() {
  const { id } = useParams();
  const desktop = isTauri();
  const web = isWeb();
  const [project, setProject] = useState<Project | null>(null);
  const [missing, setMissing] = useState(false);
  const [off, setOff] = useState<ReadonlySet<string>>(new Set()); // kept clips switched off for this export
  const [formats, setFormats] = useState<ReadonlySet<Aspect>>(new Set<Aspect>(["9:16"]));
  const [quality, setQuality] = useState<Quality>("normal");
  const [resolution, setResolution] = useState<Resolution | "auto">("auto");
  const [customOn, setCustomOn] = useState(false);
  const [customW, setCustomW] = useState("21");
  const [customH, setCustomH] = useState("9");
  const customShape = `${customW}:${customH}`;
  const customOk = parseAspect(customShape) !== null;
  const [srt, setSrt] = useState(true);
  const [thumb, setThumb] = useState(true);
  const [override, setOverride] = useState<string | null>(null); // "Change folder": this export only
  const rows = useExportQueue((q) => (id ? q.queues[id] : undefined)) ?? null;
  const [starting, setStarting] = useState(false);
  const jobs = useJobs();
  const film = useFilmstrip(id);
  const live = useRef(true);

  useEffect(() => {
    live.current = true;
    return () => {
      live.current = false;
      // the desktop engine already has the clips and shows them as a running export; on the website the queue has to
      // go on sending them, so it is kept and found again when the person comes back
      if (id && !web) clearExports(id);
    };
  }, [id, web]);

  useEffect(() => {
    if (!id) return;
    let alive = true;
    setProject(null);
    setMissing(false);
    engine.getProject(id).then(
      (p) => {
        if (!alive) return;
        setProject(p);
        setFormats(new Set<Aspect>([defaultFormat(p.type)]));
        // coming back to a running export (after a reload the live events may not have arrived yet): ask the engine
        // for every active export of this project, so they are shown and Export waits for all of them
        void seedActive(p.id);
      },
      () => alive && setMissing(true),
    );
    return () => {
      alive = false;
    };
  }, [id]);

  // exports of this project that this visit did not start: Export waits for them (or they can be cancelled)
  const own = new Set((rows ?? []).map((r) => r.jobId));
  const oldJobs = [...jobs.values()].filter((j) => j.project_id === id && j.kind === "export" && ACTIVE.includes(j.state) && !own.has(j.id));
  const blocked = oldJobs.length > 0;
  // the finished files are read again whenever an export of this project has ended
  const ended = [...jobs.values()].filter((j) => j.project_id === id && j.kind === "export" && !ACTIVE.includes(j.state)).length;

  const kept: ProjectClip[] = sortClips(project?.clips.filter((c) => c.kept) ?? [], "order");
  const chosen = kept.filter((c) => !off.has(c.highlight.id));
  const settings = getSettings();
  // an explicit folder is sent to the engine; "next to the video" is the engine's own default
  const sendFolder = web ? "" : override ?? (settings.outputMode === "folder" ? settings.outputFolder : "");
  const shownFolder = web ? "" : sendFolder || (project ? defaultOutputFolder(project.source) : "");
  const bar = { fileName: project ? baseName(project.source) : undefined, step: 4 as const, whole: isWhole(project?.type), project: id };

  function bodyFor(clip: ProjectClip, number: number): ExportBody {
    return {
      clips: [clip.highlight.id],
      formats: [...FORMATS.map((f) => f.value).filter((f) => formats.has(f)),
        ...(customOn && customOk && !FORMATS.some((f) => f.value === customShape) ? [customShape as Aspect] : [])],
      quality,
      ...(resolution !== "auto" ? { resolution } : {}),
      srt,
      thumbnail: thumb,
      first_number: number,
      ...(sendFolder ? { out_dir: sendFolder } : {}),
    };
  }

  async function start() {
    if (!id || starting || blocked || !chosen.length || !(formats.size || (customOn && customOk))) return;
    setStarting(true);
    // an edit made a moment ago may still be on its way: the export must have it. If it cannot be saved the notice says
    // so, and the person decides whether to export without it
    const before = useClipStore.getState().lost;
    await useClipStore.getState().settled();
    const lost = useClipStore.getState().lost;
    if (lost && lost !== before && lost.pid === id) {
      if (live.current) setStarting(false);
      return;
    }
    const others = await seedActive(id); // jobs we had not heard of are running: wait for them instead
    if (!live.current) return;
    setStarting(false);
    if (others.length) return;
    startExports(id, chosen.map((c, i) => ({
      hid: c.highlight.id, title: c.highlight.title, number: i + 1, body: bodyFor(c, i + 1),
    })), web ? CLOUD_ACTIVE_JOBS : Infinity);
  }

  /** Stops the clips still waiting or rendering; the ones already finished stay. */
  async function cancel() {
    if (!id) return;
    dropWaiting(id);
    // ask the engine again: jobs this screen never heard of must be cancelled too, or they would still write the files
    const fresh = await seedActive(id);
    const ids = new Set([...(rows ?? []).map((r) => r.jobId), ...oldJobs.map((j) => j.id), ...fresh.map((j) => j.id)]);
    await Promise.all([...ids].filter((j): j is string => !!j && (!jobs.get(j) || ACTIVE.includes(jobs.get(j)!.state))).map((j) => engine.cancelJob(j).catch(() => undefined)));
  }

  async function changeFolder() {
    try {
      const path = await pickFolderNative();
      if (path) setOverride(path);
    } catch {
      // the dialog failed to open: the folder stays as it was
    }
  }

  if (missing) {
    return (
      <Screen bar={{ step: 4 }} narrow>
        <h1 className="title">{t("export.title")}</h1>
        <p className="note-text" role="alert">{t("export.missing")}</p>
        <Link className="secondary inline" to="/">{t("export.home")}</Link>
      </Screen>
    );
  }
  if (!project) {
    return (
      <Screen bar={{ step: 4 }} narrow>
        <h1 className="title">{t("export.title")}</h1>
      </Screen>
    );
  }
  if (needsDesktop(project)) return <NoCloudVideo bar={{ fileName: bar.fileName, step: 4, whole: bar.whole }} title={t("export.title")} />;
  if (!kept.length && !rows) {
    return (
      <Screen bar={bar} narrow>
        <h1 className="title">{t("export.title")}</h1>
        <p className="note-text" role="status">{t("export.none")}</p>
        <Link className="secondary inline" to={`/p/${project.id}/pick`}>{t("export.none.action")}</Link>
        {web && <div className="settings"><FinishedExports pid={project.id} version={ended} /></div>}
      </Screen>
    );
  }

  if (rows) {
    const states = rows.map((r) => rowState(r, jobs.get(r.jobId ?? "")));
    const finished = states.filter((s) => s === "done").length;
    const bad = states.filter((s) => s === "failed" || s === "cancelled").length;
    const over = finished + bad === rows.length && !rows.some((r) => r.sending);
    const summary = !over
      ? t("export.summary.running", { done: finished + bad, n: rows.length })
      : bad
        ? t("export.summary.failed", { ok: finished, bad })
        : plural("export.summary.done", finished);
    return (
      <Screen bar={bar} narrow>
        <h1 className="title">{t("export.title")}</h1>
        <div className="settings">
          <section className="set-sec" aria-label={t("export.queue")}>
            <h2 aria-live="polite">{summary}</h2>
            {!web && <p className="set-note wrap-path" title={shownFolder}>{shownFolder}</p>}
            <ul className="q-list">
              {rows.map((row) => <QueueRow key={row.hid} row={row} pid={project.id} desktop={desktop} />)}
            </ul>
            {web && rows.some((r) => r.waiting) && <p className="set-note">{t("export.queue.keep")}</p>}
            {web ? <p className="set-note">{t("export.download.note")}</p> : !desktop && <p className="set-note">{t("export.show.browser")}</p>}
          </section>
          <div className="row wrap">
            {/* two buttons, never one that changes its meaning: a press on Cancel that lands as the last clip finishes
                must not become "Change options", which would throw the results away */}
            {over ? (
              <button key="again" type="button" className="secondary" onClick={() => clearExports(project.id)}>{t("export.again")}</button>
            ) : (
              <button key="cancel" type="button" className="secondary" onClick={() => void cancel()}>{t("export.cancel")}</button>
            )}
          </div>
        </div>
      </Screen>
    );
  }

  const count = chosen.length;
  const ready = count > 0 && (formats.size > 0 || (customOn && customOk)) && !starting && !blocked;
  return (
    <Screen bar={bar}>
      <TourCoach screen="export" guide={project ? tourKey(project) : "clip"} />
      <h1 className="title">{t("export.title")}</h1>
      <div className="settings ex-grid">
        <section className="ex-clips" aria-labelledby="ex-clips">
          <div className="ex-head">
            <h2 id="ex-clips">{t("export.clips")}</h2>
            <p className="set-note">{t("export.clips.count", { k: count, n: kept.length })}</p>
          </div>
          <div role="group" aria-labelledby="ex-clips">
          <ul className="ex-list">
            {kept.map((c) => (
              <li key={c.highlight.id}>
                <ClipPick
                  clip={c}
                  film={film}
                  checked={!off.has(c.highlight.id)}
                  onChange={(on) => setOff((s) => { const n = new Set(s); if (on) n.delete(c.highlight.id); else n.add(c.highlight.id); return n; })}
                />
              </li>
            ))}
          </ul>
          </div>
        </section>

        <div className="ex-side">
        <section className="ex-options" aria-label={t("export.options")}>
            <fieldset className="field">
              <legend>{t("export.formats")}</legend>
              {FORMATS.map((f) => (
                <Check
                  key={f.value}
                  checked={formats.has(f.value)}
                  onChange={(on) => setFormats((s) => { const n = new Set(s); if (on) n.add(f.value); else n.delete(f.value); return n; })}
                >
                  {t(f.label)}
                </Check>
              ))}
              <Check checked={customOn} onChange={setCustomOn}>{t("export.format.custom")}</Check>
              {customOn && (
                <span className="ed-custom">
                  <input className="ed-input" inputMode="numeric" maxLength={3} aria-label={t("edit.shape.custom.w")} value={customW}
                    onChange={(e) => setCustomW(e.target.value.replace(/\D/g, ""))} />
                  <span aria-hidden="true">:</span>
                  <input className="ed-input" inputMode="numeric" maxLength={3} aria-label={t("edit.shape.custom.h")} value={customH}
                    onChange={(e) => setCustomH(e.target.value.replace(/\D/g, ""))} />
                </span>
              )}
              {customOn && !customOk && <p className="error" role="alert">{t("edit.shape.custom.bad")}</p>}
            </fieldset>
            <fieldset className="field">
              <legend>{t("export.resolution")}</legend>
              <div className="seg">
                {(["auto", ...RESOLUTIONS] as const).map((r) => (
                  <label key={r} className="seg-opt">
                    <input type="radio" name="resolution" value={r} checked={resolution === r} onChange={() => setResolution(r)} />
                    <span>{r === "auto" ? t("edit.resolution.auto") : r === "2160p" ? "4K" : r}</span>
                  </label>
                ))}
              </div>
              <p className="set-note">
                {resolution === "auto" ? t("export.resolution.auto") : t("export.resolution.size", {
                  w: frameSize("9:16", parseInt(resolution, 10))[0], h: frameSize("9:16", parseInt(resolution, 10))[1],
                  wide: frameSize("16:9", parseInt(resolution, 10))[0],
                })}
              </p>
            </fieldset>
            <fieldset className="field">
              <legend>{t("export.quality")}</legend>
              <div className="seg">
                {(["normal", "high"] as Quality[]).map((q) => (
                  <label key={q} className="seg-opt">
                    <input type="radio" name="quality" value={q} checked={quality === q} onChange={() => setQuality(q)} />
                    <span>{t(`export.quality.${q}`)}</span>
                  </label>
                ))}
              </div>
              {quality === "high" && <p className="set-note">{t("export.quality.hint")}</p>}
            </fieldset>
            <fieldset className="field">
              <legend>{t("export.also")}</legend>
              <Check checked={srt} onChange={setSrt}>{t("export.also.srt")}</Check>
              <Check checked={thumb} onChange={setThumb}>{t("export.also.thumb")}</Check>
            </fieldset>
        </section>

        {!web && <section className="ex-folder" aria-labelledby="ex-folder">
          <h2 id="ex-folder">{t("export.folder")}</h2>
          <p className="set-note wrap-path" title={shownFolder} data-testid="export-folder">{shownFolder}</p>
          <div className="row wrap">
            <button type="button" className="secondary" disabled={!desktop} onClick={() => void changeFolder()}>{t("export.folder.change")}</button>
            {override && <button type="button" className="secondary" onClick={() => setOverride(null)}>{t("export.folder.reset")}</button>}
          </div>
          {!desktop && <p className="set-note">{t("export.folder.browser")}</p>}
        </section>}

        {blocked && (
          <div className="ex-busy" role="status">
            <p className="set-note">{t("export.busy")}</p>
            <div className="row wrap"><button type="button" className="secondary" onClick={() => void cancel()}>{t("export.cancel")}</button></div>
          </div>
        )}

        <button type="button" className="primary ex-go" disabled={!ready} aria-busy={starting} onClick={() => void start()}>
          {plural("export.go", count)}
        </button>
        </div>

        {web && <FinishedExports pid={project.id} version={ended} />}
      </div>
    </Screen>
  );
}
