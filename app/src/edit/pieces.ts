// Editing a clip that is cut by time (gameplay, scenery: no words to cut at). Its pieces play one after another in the
// order they are listed, each a stretch of the source video with its own speed. Every function returns a new list, sent
// whole as a "clips" patch, so one gesture is one undo step.
import type { Edl, EdlClip } from "../engine/types";
import { clipSpan, parseTime } from "./timeline";

export const SHORTEST = 0.1; // seconds a piece keeps when its edge is dragged
export const SPEEDS = [0.1, 0.25, 0.5, 0.75, 1, 1.5, 2, 3, 4, 8, 16] as const;

const r3 = (n: number) => Math.round(n * 1000) / 1000;

/** True when every piece is cut by time; a clip with speech is edited by its words instead. */
export const isTimed = (edl: Edl | undefined): boolean => !!edl?.clips.length && edl.clips.every((c) => !c.words);

export interface Piece { i: number; in: number; out: number; speed: number; /** output second it starts at */ at: number; length: number }

export function piecesOf(edl: Edl): Piece[] {
  const fps = Number(edl.output?.fps ?? 30);
  let at = 0;
  return edl.clips.map((c, i) => {
    const a = parseTime(c.in ?? 0), b = parseTime(c.out ?? a), speed = Number(c.speed ?? 1);
    const [length, end] = clipSpan(a, Math.max(b, a + 0.001), speed, fps);
    const p = { i, in: a, out: end, speed, at, length };
    at += length;
    return p;
  });
}

export const totalOf = (pieces: readonly Piece[]): number => pieces.reduce((n, p) => Math.max(n, p.at + p.length), 0);

/** The piece on screen at output second `t`, and the source second it shows. */
export function pieceAt(pieces: readonly Piece[], t: number): { p: Piece; src: number } | null {
  const p = pieces.find((x) => t >= x.at && t < x.at + x.length) ?? (t >= totalOf(pieces) ? pieces[pieces.length - 1] : pieces[0]);
  return p ? { p, src: Math.min(p.out, p.in + Math.max(0, t - p.at) * p.speed) } : null;
}

/** Where a split at output second `t` would fall, or null too close to a piece's edge. */
export function splitPoint(pieces: readonly Piece[], t: number): { i: number; src: number } | null {
  const hit = pieceAt(pieces, t);
  if (!hit) return null;
  const { p, src } = hit;
  return src - p.in >= SHORTEST && p.out - src >= SHORTEST ? { i: p.i, src: r3(src) } : null;
}

/** Cut piece `i` in two at source second `src`. The new cut is a plain one, whatever the edit's other cuts do. */
export function split(clips: readonly EdlClip[], i: number, src: number, plain: boolean): EdlClip[] {
  const { transition: _t, ...rest } = clips[i];
  return [...clips.slice(0, i), { ...clips[i], out: src }, { ...rest, in: src, ...(plain ? { transition: { type: "none" } } : {}) }, ...clips.slice(i + 1)];
}

export const remove = (clips: readonly EdlClip[], i: number): EdlClip[] => (clips.length > 1 ? clips.filter((_, k) => k !== i) : [...clips]);

export const duplicate = (clips: readonly EdlClip[], i: number): EdlClip[] => [...clips.slice(0, i + 1), { ...clips[i] }, ...clips.slice(i + 1)];

/** Move piece `from` so it becomes number `to`. */
export function move(clips: readonly EdlClip[], from: number, to: number): EdlClip[] {
  const out = clips.filter((_, k) => k !== from);
  out.splice(Math.min(Math.max(0, to), out.length), 0, clips[from]);
  return out;
}

/** Drag an edge of piece `i` to source second `src`: in to shorten it, out to bring back what the video has there. */
export function trim(clips: readonly EdlClip[], i: number, edge: "in" | "out", src: number, duration: number): EdlClip[] {
  const a = parseTime(clips[i].in ?? 0), b = parseTime(clips[i].out ?? duration);
  const next = edge === "in" ? { in: r3(Math.min(Math.max(0, src), b - SHORTEST)) } : { out: r3(Math.max(Math.min(duration, src), a + SHORTEST)) };
  return clips.map((c, k) => (k === i ? { ...c, ...next } : c));
}

/** Change settings of piece `i` (null: of every piece); a null value removes the setting. */
export function change(clips: readonly EdlClip[], i: number | null, patch: Record<string, unknown>): EdlClip[] {
  return clips.map((c, k) => {
    if (i !== null && k !== i) return c;
    return Object.fromEntries(Object.entries({ ...c, ...patch }).filter(([, v]) => v !== null && v !== undefined)) as EdlClip;
  });
}
