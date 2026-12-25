import type { Overlay } from "../engine/types";
import { brollType } from "../lib/overlayMedia";
import { EFFECT_STRENGTH, SOUNDS } from "./looks";

/* Making text and b-roll layers. The timeline and the Text and B-roll tools both use these, so a layer added or
   copied from either place lands the same way. Times are source seconds on the main video; t0..t1 is the clip. */

export const MIN_LAYER = 0.3; // seconds
export const NEW_LAYER = 3; // seconds a new text or b-roll lasts

export type MediaOverlay = Extract<Overlay, { type: "image" | "video" }>;
export const isMedia = (o: Overlay): o is MediaOverlay => o.type === "image" || o.type === "video";

/** The timeline lane a layer sits on. */
export type Lane = "fx" | "sounds" | "text" | "broll";
export const laneOf = (o: Overlay): Lane => (o.type === "effect" ? "fx" : o.type === "sound" ? "sounds" : o.type === "text" ? "text" : "broll");
/** The lanes to show: effects and sounds take room only once there are some. */
export const lanesFor = (overlays: readonly Overlay[]): Lane[] =>
  (["fx", "sounds", "text", "broll"] as const).filter((k) => k === "text" || k === "broll" || overlays.some((o) => laneOf(o) === k));
/** The timeline's rows: the ruler, a row for each of those lanes, then the rest. */
export const laneRows = (lanes: readonly Lane[], rest: string) => ({ gridTemplateRows: `18px repeat(${lanes.length}, 26px) ${rest}` });

/** A layer that can be put anywhere in the frame: text, or a photo or video in a small window. */
export const isPlaceable = (o: Overlay): boolean => o.type === "text" || (isMedia(o) && o.mode === "pip");
export const PIP_WIDTH = 0.35; // of the frame, when no size is set

/** Where the middle of a layer is, as shares of the frame: where it was put, or about where its named position is. */
export function placeOf(o: Overlay): { x: number; y: number } {
  if (o.type === "text") return { x: o.x ?? 0.5, y: o.y ?? { top: 0.15, center: 0.5, bottom: 0.67 }[o.position] };
  if (!isMedia(o)) return { x: 0.5, y: 0.5 };
  const [row, col] = (o.position ?? "top-right").split("-");
  const half = (o.scale ?? PIP_WIDTH) / 2 + 0.04;
  return { x: o.x ?? (col === "left" ? half : col === "right" ? 1 - half : 0.5), y: o.y ?? (row === "top" ? 0.13 : row === "bottom" ? 0.87 : 0.5) };
}
export const putAt = (o: Overlay, x: number, y: number): Overlay =>
  ({ ...o, x: Math.round(Math.min(1, Math.max(0, x)) * 1000) / 1000, y: Math.round(Math.min(1, Math.max(0, y)) * 1000) / 1000 }) as Overlay;

export const newLayerId = () => `o${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;

const r2 = (n: number) => Math.round(n * 100) / 100;

/** Where a new layer starts: the playhead, held inside the clip with room for half a second. */
function startAt(playhead: number, t0: number, t1: number): number {
  return Math.min(Math.max(t0, playhead), Math.max(t0, t1 - 0.5));
}
const lengthAt = (at: number, t1: number) => Math.max(0.5, Math.min(NEW_LAYER, t1 - at));

export function newText(text: string, playhead: number, t0: number, t1: number): Overlay {
  const at = startAt(playhead, t0, t1);
  return { id: newLayerId(), type: "text", at: { src: "main", t: r2(at) }, duration: r2(lengthAt(at, t1)), text, position: "top" };
}

export function newBroll(path: string, playhead: number, t0: number, t1: number): Overlay {
  const at = startAt(playhead, t0, t1);
  return { id: newLayerId(), type: brollType(path), at: { src: "main", t: r2(at) }, duration: r2(lengthAt(at, t1)), path, mode: "pip", position: "top-right" };
}

/** An effect on the picture for a second and a half, or a sound for as long as it plays, from the playhead. */
export function newEffect(effect: string, playhead: number, t0: number, t1: number): Overlay {
  const at = startAt(playhead, t0, t1);
  return { id: newLayerId(), type: "effect", at: { src: "main", t: r2(at) }, duration: r2(Math.max(0.5, Math.min(1.5, t1 - at))), effect, strength: EFFECT_STRENGTH };
}

export function newSound(sound: string, playhead: number, t0: number, t1: number): Overlay {
  return { id: newLayerId(), type: "sound", at: { src: "main", t: r2(Math.min(Math.max(t0, playhead), t1)) }, duration: Math.max(MIN_LAYER, SOUNDS[sound]), sound, volume: 0.8 };
}

/** B-roll at a set moment (a suggestion the user accepted), held inside the clip t0..t1. */
export function brollAt(path: string, type: "image" | "video", at: number, duration: number, t0: number, t1: number): Overlay {
  const start = startAt(at, t0, t1);
  return {
    id: newLayerId(), type, at: { src: "main", t: r2(start) },
    duration: r2(Math.max(MIN_LAYER, Math.min(duration, t1 - start))), path, mode: "pip", position: "top-right",
  };
}

/** A copy that starts where the layer ends (as far as the clip allows), with the same settings. */
export function duplicateLayer(o: Overlay, t0: number, t1: number): Overlay {
  const at = Math.max(t0, Math.min(o.at.t + o.duration, t1 - MIN_LAYER));
  return { ...o, id: newLayerId(), at: { ...o.at, t: r2(at) }, duration: r2(Math.max(MIN_LAYER, Math.min(o.duration, t1 - at))) };
}

/** Layers without an id (written by hand or by an older build) get one, so they can be selected and dragged. */
export function withIds(overlays: readonly Overlay[]): Overlay[] {
  return overlays.map((o, i) => (o.id ? o : { ...o, id: `o-${i}` }));
}
