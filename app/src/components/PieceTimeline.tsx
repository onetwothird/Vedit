import { memo, useEffect, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent } from "react";
import type { Edl, EdlClip, FilmstripInfo, Overlay } from "../engine/types";
import { duplicateLayer, laneRows, lanesFor, withIds } from "../edit/overlays";
import { duplicate, move, piecesOf, pieceAt, remove, split, splitPoint, totalOf, trim, type Piece } from "../edit/pieces";
import { rulerTicks } from "../edit/lanes";
import { t } from "../i18n/t";
import { baseName } from "../lib/native";
import { cutInto } from "../preview/transitions";
import FilmFrame from "./FilmFrame";
import OverlayLane from "./OverlayLane";
import { FALLBACK_WIDTH, ToolIcon } from "./Timeline";

/* The timeline of a clip that is cut by time (gameplay, scenery). Its pieces lie end to end in the order they play, so
   it runs in output time: what you see is what you get. Split at the playhead, drag an edge to shorten a piece or bring
   back more of the video, drag a piece to move it, press the mark on a cut to choose its transition. */

export interface PieceTimelineProps {
  edl: Edl;
  film: FilmstripInfo | null;
  /** Seconds of video there are to pull a piece's edge out to. */
  sourceEnd: number;
  music: string | null;
  /** Output seconds. */
  playhead: number;
  onSeek(out: number): void;
  onPieces(items: EdlClip[]): void;
  piece: number | null;
  onPiece(i: number | null): void;
  /** The cut into piece `i` was pressed. */
  onCut(i: number): void;
  overlays: readonly Overlay[];
  onOverlays(items: Overlay[]): void;
  layer: string | null;
  onLayer(id: string | null): void;
  onUndo(): void;
  onRedo(): void;
  canUndo: boolean;
  canRedo: boolean;
}

const ZOOM_MAX = 40;
const MIN_PPS = 24; // a narrow window scrolls the lanes rather than squeezing them
const GRAB = 5; // pixels a press moves before it is a drag
const THUMB = 78; // one frame of the 16:9 strip at the lane's height

type Drag = { kind: "seek" } | { kind: "in" | "out"; i: number; x0: number } | { kind: "move"; i: number; x0: number; on: boolean };

const clock = (s: number): string => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;
const EDGE = { in: "start", out: "end" } as const;

function PieceTimeline(p: PieceTimelineProps) {
  const { edl, film, sourceEnd, music, playhead, onSeek, onPieces, piece, onPiece, onCut, overlays, onOverlays, layer, onLayer } = p;
  const [zoom, setZoom] = useState(1);
  const [laneW, setLaneW] = useState(FALLBACK_WIDTH);
  const [draft, setDraft] = useState<EdlClip[] | null>(null); // while an edge is dragged
  const [drop, setDrop] = useState<{ i: number; to: number; dx: number } | null>(null); // while a piece is dragged
  const scroller = useRef<HTMLDivElement>(null);
  const content = useRef<HTMLDivElement>(null);
  const drag = useRef<Drag | null>(null);

  useEffect(() => {
    const el = scroller.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const measure = () => el.clientWidth > 0 && setLaneW(el.clientWidth);
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const clips = draft ?? edl.clips;
  const saved = useMemo(() => piecesOf(edl), [edl]);
  const pieces = useMemo(() => (draft ? piecesOf({ ...edl, clips: draft }) : saved), [draft, edl, saved]);
  const total = totalOf(saved);
  const width = Math.max(laneW - 24, total * MIN_PPS) * zoom; // room to pull the last edge out
  const pps = width / Math.max(0.1, total);
  const x = (s: number) => s * pps;
  const picked = piece !== null && piece < edl.clips.length ? piece : null;
  const cutPoint = splitPoint(saved, playhead);

  // layers are saved at a moment of the video; here they are shown and dragged in the time the clip plays
  const items = useMemo(() => withIds(overlays), [overlays]);
  const shown = useMemo(() => items.flatMap((o) => {
    const at = saved.find((q) => o.at.t >= q.in - 1e-3 && o.at.t < q.out);
    return at ? [{ ...o, at: { ...o.at, t: at.at + (o.at.t - at.in) / at.speed } } as Overlay] : [];
  }), [items, saved]);
  const selected = items.find((o) => o.id === layer);
  const pick = (id: string | null) => { onLayer(id); if (id) onPiece(null); };
  const place = (o: Overlay) => {
    const hit = pieceAt(saved, o.at.t);
    if (hit) onOverlays(items.map((q) => (q.id === o.id ? { ...o, at: { ...o.at, t: Math.round(hit.src * 1000) / 1000 } } : q)));
  };

  const save = (next: EdlClip[], keep: number | null) => { onPieces(next); onPiece(keep); };
  function doSplit() {
    if (!cutPoint) return;
    const all = edl.transition as { type?: string } | undefined;
    save(split(edl.clips, cutPoint.i, cutPoint.src, !!all?.type && all.type !== "none"), cutPoint.i + 1);
  }
  function doRemove() {
    if (selected) {
      onLayer(null);
      onOverlays(items.filter((o) => o.id !== selected.id));
    } else if (picked !== null && edl.clips.length > 1) save(remove(edl.clips, picked), null);
  }
  function doDuplicate() {
    if (selected) {
      const o = duplicateLayer(selected, 0, sourceEnd);
      onOverlays([...items, o]);
      pick(o.id!);
    } else if (picked !== null) save(duplicate(edl.clips, picked), picked + 1);
  }
  const doMove = (i: number, to: number) => { if (to >= 0 && to < edl.clips.length && to !== i) save(move(edl.clips, i, to), to); };
  const zoomBy = (d: number) => setZoom((z) => Math.min(ZOOM_MAX, Math.max(1, z + d)));

  const keys = useRef({ doSplit, doRemove, doDuplicate, zoomBy });
  keys.current = { doSplit, doRemove, doDuplicate, zoomBy };
  useEffect(() => {
    const onKey = (e: globalThis.KeyboardEvent) => {
      const el = e.target as HTMLElement | null;
      if (el && (["INPUT", "TEXTAREA", "SELECT"].includes(el.tagName) || el.isContentEditable)) return;
      const mod = e.ctrlKey || e.metaKey;
      const k = e.key.toLowerCase();
      if (mod && !e.altKey && !e.shiftKey && k === "d") keys.current.doDuplicate();
      else if (mod || e.altKey) return;
      else if (k === "s") keys.current.doSplit();
      else if (k === "=" || k === "+" || k === "-") keys.current.zoomBy(k === "-" ? -1 : 1);
      else if ((e.key === "Delete" || e.key === "Backspace") && (!el || el === document.body || el.closest?.(".ed-tl"))) keys.current.doRemove();
      else return;
      e.preventDefault();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const outAt = (clientX: number) => Math.min(total, Math.max(0, (clientX - (content.current?.getBoundingClientRect().left ?? 0)) / pps));
  const hold = (e: PointerEvent<HTMLElement>) => {
    try {
      e.currentTarget.setPointerCapture?.(e.pointerId);
    } catch {
      /* synthetic events have no pointer id */
    }
  };
  const trimmed = (d: Extract<Drag, { kind: "in" | "out" }>, clientX: number) => {
    const q = saved[d.i];
    return trim(edl.clips, d.i, d.kind, (d.kind === "in" ? q.in : q.out) + ((clientX - d.x0) / pps) * q.speed, sourceEnd);
  };
  /** The place a piece dragged by `dx` pixels would take: after every other piece whose middle it has passed. */
  const target = (i: number, dx: number) => {
    const mid = x(saved[i].at + saved[i].length / 2) + dx;
    return saved.filter((q) => q.i !== i && x(q.at + q.length / 2) < mid).length;
  };

  function pressPiece(i: number, e: PointerEvent<HTMLElement>) {
    if (e.button !== 0) return;
    e.stopPropagation();
    hold(e);
    drag.current = { kind: "move", i, x0: e.clientX, on: false };
  }
  function pressEdge(kind: "in" | "out", i: number, e: PointerEvent<HTMLElement>) {
    if (e.button !== 0) return;
    e.stopPropagation();
    hold(e);
    drag.current = { kind, i, x0: e.clientX };
  }
  function onMove(e: PointerEvent<HTMLElement>) {
    const d = drag.current;
    if (!d) return;
    if (d.kind === "seek") return onSeek(outAt(e.clientX));
    if (d.kind !== "move") return setDraft(trimmed(d, e.clientX));
    const dx = e.clientX - d.x0;
    if (!d.on && Math.abs(dx) < GRAB) return;
    d.on = true;
    setDrop({ i: d.i, to: target(d.i, dx), dx });
  }
  function onUp(e: PointerEvent<HTMLElement>) {
    const d = drag.current;
    drag.current = null;
    setDraft(null);
    setDrop(null);
    if (!d || d.kind === "seek") return;
    if (d.kind === "move") {
      if (d.on) return doMove(d.i, target(d.i, e.clientX - d.x0));
      onLayer(null);
      onPiece(d.i);
      return onSeek(outAt(e.clientX));
    }
    if (e.clientX !== d.x0) save(trimmed(d, e.clientX), d.i);
  }
  function onCancel() {
    drag.current = null;
    setDraft(null);
    setDrop(null);
  }
  function pieceKey(i: number, e: KeyboardEvent<HTMLElement>) {
    const d = e.key === "ArrowLeft" ? -1 : e.key === "ArrowRight" ? 1 : 0;
    if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      onLayer(null);
      onPiece(i === picked ? null : i);
    } else if (d && e.altKey) {
      e.preventDefault();
      doMove(i, i + d);
    }
  }
  function edgeKey(kind: "in" | "out", i: number, e: KeyboardEvent<HTMLElement>) {
    const d = e.key === "ArrowLeft" ? -1 : e.key === "ArrowRight" ? 1 : 0;
    if (!d) return;
    e.preventDefault();
    e.stopPropagation();
    const q = saved[i];
    save(trim(edl.clips, i, kind, (kind === "in" ? q.in : q.out) + d * (e.shiftKey ? 1 : 0.1), sourceEnd), i);
  }

  const ph = Math.min(total, Math.max(0, playhead));
  const lanes = lanesFor(overlays);
  const rows = laneRows(lanes, "52px 28px");
  const canDelete = !!selected || (picked !== null && edl.clips.length > 1);
  return (
    <section className="ed-tl pieces" aria-label={t("edit.tl.label")}>
      <div className="tl-bar">
        <div className="tl-tools">
          <button type="button" className="icon" aria-label={t("edit.tl.undo")} title={t("edit.tl.undo.title")} disabled={!p.canUndo} onClick={p.onUndo}>
            <ToolIcon d="M9 14 4 9l5-5M4 9h10.5a5.5 5.5 0 0 1 0 11H11" />
          </button>
          <button type="button" className="icon" aria-label={t("edit.tl.redo")} title={t("edit.tl.redo.title")} disabled={!p.canRedo} onClick={p.onRedo}>
            <ToolIcon d="m15 14 5-5-5-5M20 9H9.5a5.5 5.5 0 0 0 0 11H13" />
          </button>
          <span className="divider" aria-hidden="true" />
          <button type="button" className="icon" aria-label={t("edit.tl.split")} title={t("edit.pl.split.title")} disabled={!cutPoint} onClick={doSplit}>
            <ToolIcon d="M8.6 7.6 20 18M8.6 16.4 20 6M9 6a3 3 0 1 1-6 0 3 3 0 0 1 6 0zM9 18a3 3 0 1 1-6 0 3 3 0 0 1 6 0z" />
          </button>
          <button type="button" className="icon" aria-label={t("edit.tl.duplicate")} title={t("edit.pl.duplicate.title")} disabled={!selected && picked === null} onClick={doDuplicate}>
            <ToolIcon d="M9 9h11v11H9zM5 15V4h11" />
          </button>
          <button type="button" className="icon" aria-label={t(selected ? "edit.tl.delete.layer" : "edit.pl.delete")} title={t(selected ? "edit.tl.delete.layer.title" : "edit.pl.delete.title")} disabled={!canDelete} onClick={doRemove}>
            <ToolIcon d="M4 7h16M9 7V4.5h6V7M6.5 7l1 13h9l1-13M10 11v5M14 11v5" />
          </button>
          <span className="tl-hint">{t(picked === null ? "edit.pl.hint" : "edit.pl.hint.picked")}</span>
        </div>
        <div className="tl-zoom">
          <button type="button" className="icon" aria-label={t("edit.tl.zoom.out")} title={t("edit.tl.zoom.out.title")} disabled={zoom <= 1} onClick={() => zoomBy(-1)}><ToolIcon d="M5 12h14" /></button>
          <input type="range" aria-label={t("edit.tl.zoom")} min={1} max={ZOOM_MAX} step={1} value={zoom} onChange={(e) => setZoom(Number(e.currentTarget.value))} />
          <button type="button" className="icon" aria-label={t("edit.tl.zoom.in")} title={t("edit.tl.zoom.in.title")} disabled={zoom >= ZOOM_MAX} onClick={() => zoomBy(1)}><ToolIcon d="M12 5v14M5 12h14" /></button>
        </div>
      </div>

      <div className="tl-body">
        <div className="tl-names" aria-hidden="true" style={rows}>
          <span />
          {lanes.map((k) => <span key={k}>{t(`edit.tl.lane.${k}`)}</span>)}
          <span className="video">{t("edit.tl.video")}</span>
          <span>{t("edit.tl.music")}</span>
        </div>
        <div className="tl-scroll" ref={scroller}>
          <div className="tl-content" ref={content} style={{ width: width + 24, ...rows }}
            onPointerDown={(e) => { if (e.button !== 0) return; hold(e); drag.current = { kind: "seek" }; onSeek(outAt(e.clientX)); }}
            onPointerMove={onMove} onPointerUp={onUp} onPointerCancel={onCancel}
          >
            <div className="tl-ruler mono" aria-hidden="true">
              {rulerTicks(total, pps).map((s) => <span key={s} style={{ left: x(s) }}>{clock(s)}</span>)}
            </div>
            {lanes.map((kind) => (
              <OverlayLane key={kind} kind={kind} overlays={shown} x={x} pps={pps} t0={0} t1={total} selected={layer} onSelect={pick} onChange={place} />
            ))}
            <div className="tl-lane tl-video" role="group" aria-label={t("edit.tl.video")}>
              {pieces.map((q) => <PieceBlock key={q.i} q={q} n={pieces.length} clip={clips[q.i]} film={film} left={x(q.at) + (drop?.i === q.i ? drop.dx : 0)}
                width={Math.max(6, x(q.length) - 2)} on={q.i === picked} lifted={drop?.i === q.i}
                onPress={(e) => pressPiece(q.i, e)} onEdge={(k, e) => pressEdge(k, q.i, e)} onKey={(e) => pieceKey(q.i, e)} onEdgeKey={(k, e) => edgeKey(k, q.i, e)} />)}
              {!draft && !drop && saved.slice(1).map((q) => {
                const cut = cutInto(edl, q.i);
                const name = t(`edit.tr.type.${cut?.type ?? "none"}`);
                return (
                  <button key={`c${q.i}`} type="button" className={`tl-cut${cut ? " on" : ""}`} style={{ left: x(q.at) - 1 }} title={t("edit.pl.cut", { n: q.i, name })}
                    aria-label={t("edit.pl.cut", { n: q.i, name })} onPointerDown={(e) => e.stopPropagation()} onClick={() => onCut(q.i)}>
                    <ToolIcon d="M4 6v12l8-6zM20 6v12l-8-6z" />
                  </button>
                );
              })}
              {drop && <span className="tl-drop" style={{ left: dropX(saved, drop.i, drop.to, x) }} />}
            </div>
            <div className="tl-lane tl-music" role="group" aria-label={t("edit.tl.music")}>
              {music ? <div className="tl-mus" style={{ left: 0, width: Math.max(2, width - 2) }}>{t("edit.tl.music.on", { name: baseName(music) })}</div>
                : <span className="tl-none">{t("edit.tl.music.none")}</span>}
            </div>
            <div className="tl-playhead" style={{ left: x(ph) }} role="slider" tabIndex={0} aria-label={t("edit.tl.playhead")} aria-valuemin={0}
              aria-valuemax={Math.round(total * 10) / 10} aria-valuenow={Math.round(ph * 10) / 10} aria-valuetext={clock(ph)}
              onKeyDown={(e) => {
                const d = e.key === "ArrowLeft" ? -1 : e.key === "ArrowRight" ? 1 : 0;
                if (!d) return;
                e.preventDefault();
                onSeek(Math.min(total, Math.max(0, playhead + d * (e.shiftKey ? 1 : 0.1))));
              }} />
          </div>
        </div>
      </div>
    </section>
  );
}

/** Where the line that marks a move goes: the cut the piece would land on. */
function dropX(pieces: readonly Piece[], i: number, to: number, x: (s: number) => number): number {
  const rest = pieces.filter((q) => q.i !== i);
  const next = rest[to];
  const last = rest[rest.length - 1];
  return next ? x(next.at) : last ? x(last.at + last.length) : 0;
}

function PieceBlock({ q, n, clip, film, left, width, on, lifted, onPress, onEdge, onKey, onEdgeKey }: {
  q: Piece; n: number; clip: EdlClip; film: FilmstripInfo | null; left: number; width: number; on: boolean; lifted: boolean;
  onPress(e: PointerEvent<HTMLElement>): void; onEdge(kind: "in" | "out", e: PointerEvent<HTMLElement>): void;
  onKey(e: KeyboardEvent<HTMLElement>): void; onEdgeKey(kind: "in" | "out", e: KeyboardEvent<HTMLElement>): void;
}) {
  const count = Math.min(60, Math.max(1, Math.ceil(width / THUMB)));
  return (
    <div className={`tl-pc${on ? " on" : ""}${lifted ? " lifted" : ""}`} style={{ left, width }} onPointerDown={onPress}>
      <span className="tl-pc-film" aria-hidden="true" style={clip.flip ? { transform: "scaleX(-1)" } : undefined}>
        {Array.from({ length: count }, (_, k) => <FilmFrame key={k} film={film} t={q.in + ((k + 0.5) / count) * (q.out - q.in)} width={THUMB} />)}
      </span>
      <button type="button" className="tl-pc-pick" aria-pressed={on} title={t("edit.pl.piece.title")} onKeyDown={onKey}
        aria-label={t("edit.pl.piece", { n: q.i + 1, of: n, s: q.length.toFixed(1) })} />
      <span className="tl-pc-tags" aria-hidden="true">
        <b>{q.length.toFixed(1)} s</b>
        {q.speed !== 1 && <b>{q.speed}×</b>}
        {(clip.mute === true || clip.volume === 0) && <b>{t("edit.pl.muted")}</b>}
      </span>
      {(["in", "out"] as const).map((k) => (
        <span key={k} className={`tl-pc-edge ${EDGE[k]}`} role="slider" tabIndex={on ? 0 : -1} aria-label={t(`edit.pl.edge.${EDGE[k]}`, { n: q.i + 1 })}
          aria-valuemin={0} aria-valuemax={Math.round(q.out * 10) / 10} aria-valuenow={Math.round((k === "in" ? q.in : q.out) * 10) / 10}
          onPointerDown={(e) => onEdge(k, e)} onKeyDown={(e) => onEdgeKey(k, e)} />
      ))}
    </div>
  );
}

export default memo(PieceTimeline);
