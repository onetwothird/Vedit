// Local port of scripts/edl_ops.py (cut/restore/trim/fix_word/patch, kept_ranges) and the helpers it leans on in
// scripts/edl.py (word_range, clip_span) and scripts/common.py (parse_time). The edit screen applies ops here first so
// the timeline answers instantly; the server stays the authority. tests/fixtures/edl_ops_cases.json (written by the
// Python tests) pins this port to the Python output.

import type { ClipPiece, ClipView, Edl, EdlClip, EditSection, Transcript } from "../engine/types";
import { parseAspect, RESOLUTIONS } from "../lib/frame";
import { EFFECTS, FILTERS, SOUNDS, TRANSITIONS } from "./looks";

export { TRANSITIONS, type Transition } from "./looks";

export type Op =
  | { op: "cut"; w0: number; w1: number }
  | { op: "restore"; w0: number; w1: number; pieces?: ClipPiece[] }
  | { op: "trim"; w_first: number; w_last: number }
  | { op: "fix_word"; wrong: string; right: string; prev?: string }
  | { op: "patch"; section: EditSection; patch: Record<string, unknown>; prev?: Record<string, unknown> };

/** The shapes offered as buttons; an "output" patch may set any shape within 1:3 to 3:1 (lib/frame.ts parseAspect). */
export const OUTPUT_ASPECTS = ["9:16", "4:5", "1:1", "16:9"] as const;
export const TRANSITION_RANGE = [0.1, 3] as const; // seconds, as edl.py checks it
export const TRANSITION_DURATION = 0.4; // when a type is set without one
export const MAX_FADE = 10; // seconds from and to black
export const SPEED_RANGE = [0.1, 16] as const; // times as fast
export const MAX_ZOOM = 10;
export const MIN_PIECE = 0.05; // seconds of source, as edl_ops.py checks it

export const DEFAULT_PAD: [number, number] = [0.1, 0.18];

const copy = <T>(x: T): T => JSON.parse(JSON.stringify(x)) as T;

/** Python's round(): halves go to the even neighbour (Math.round sends them up). */
export function pyRound(x: number): number {
  const f = Math.floor(x);
  const d = x - f;
  if (d < 0.5) return f;
  if (d > 0.5) return f + 1;
  return f % 2 === 0 ? f : f + 1;
}

/** common.parse_time: 12.5, "12.5", "1:02.5", "01:02:03.25". */
export function parseTime(v: unknown): number {
  if (typeof v === "number") return v;
  let total = 0;
  for (const p of String(v).trim().split(":")) total = total * 60 + Number(p);
  return total;
}

// ---- kept ranges ---------------------------------------------------------------------------------------------

export function wordRange(
  W: Transcript["words"] | undefined, a: number, b: number, pad: [number, number], alias = "main",
): [number, number] {
  if (!W || !W.length) throw new Error(`clip uses 'words' but no transcript for '${alias}'`);
  if (!(a >= 0 && a <= b && b < W.length)) throw new Error(`word range [${a},${b}] out of bounds for '${alias}' (0..${W.length - 1})`);
  let start = W[a].start - pad[0];
  if (a > 0) start = Math.max(start, (W[a - 1].end + W[a].start) / 2);
  let end = W[b].end + pad[1];
  if (b + 1 < W.length) end = Math.min(end, (W[b].end + W[b + 1].start) / 2);
  return [Math.max(0, start), end];
}

/** edl.clip_span: [output duration, source end] once the clip length is snapped to whole output frames. */
export function clipSpan(tin: number, tout: number, speed: number, fps: number): [number, number] {
  if (tout <= tin) throw new Error(`out (${tout}) <= in (${tin})`);
  const frames = Math.max(1, pyRound(((tout - tin) / speed) * fps));
  const dur = frames / fps;
  return [dur, tin + dur * speed];
}

export function keptRanges(edl: Edl, transcript: Transcript): [number, number][] {
  const fps = Number((edl.output as { fps?: number } | undefined)?.fps ?? 30);
  const out: [number, number][] = [];
  for (const c of edl.clips ?? []) {
    let tin: number;
    let tout: number;
    if (c.words) {
      const pad = (c.pad as [number, number] | undefined) ?? (edl.pad as [number, number] | undefined) ?? DEFAULT_PAD;
      [tin, tout] = wordRange(transcript.words, Math.trunc(c.words[0]), Math.trunc(c.words[1]), [pad[0], pad[1]], c.src ?? "main");
    } else {
      tin = parseTime(c.in ?? 0);
      tout = c.out !== undefined ? parseTime(c.out) : Number(transcript.duration ?? tin);
    }
    out.push([tin, clipSpan(tin, tout, Number(c.speed ?? 1), fps)[1]]);
  }
  return out;
}

// ---- word ops ------------------------------------------------------------------------------------------------

function checkRange(w0: number, w1: number): void {
  if (w0 < 0 || w1 < 0 || w0 > w1) throw new Error(`invalid word range [${w0},${w1}]`);
}

export function cutWords(edl: Edl, w0: number, w1: number): Edl {
  checkRange(w0, w1);
  const e = copy(edl);
  const out: EdlClip[] = [];
  for (const c of e.clips) {
    if (!c.words) { out.push(c); continue; }
    const [a, b] = c.words;
    if (b < w0 || a > w1) { out.push(c); continue; }
    if (a < w0) out.push({ ...c, words: [a, w0 - 1] });
    if (b > w1) out.push({ ...c, words: [w1 + 1, b] });
  }
  e.clips = out;
  return e;
}

const CLIP_WIDE = ["crop_x", "crop_y", "speed"] as const; // set on every clip by the framing patch, so a restored piece takes them too

/** edl_ops._pieces: `clip` split again where the edit had separate pieces. */
function splitPieces(clip: EdlClip, pieces: ClipPiece[] | undefined): EdlClip[] {
  if (!pieces?.length) return [clip];
  const [lo, hi] = clip.words!;
  const at = new Map(pieces.filter((p) => p.w >= lo && p.w <= hi).map((p) => [p.w, p]));
  const starts = [...new Set([lo, ...at.keys()])].sort((a, b) => a - b);
  return starts.map((a, i) => {
    const piece: EdlClip = { ...clip, words: [a, i + 1 < starts.length ? starts[i + 1] - 1 : hi] };
    const p = at.get(a);
    if (p) {
      delete piece.zoom;
      delete piece.punchin;
      if (p.zoom !== undefined) piece.zoom = p.zoom;
      if (p.punchin !== undefined) piece.punchin = p.punchin;
    }
    return piece;
  });
}

export function restoreWords(edl: Edl, w0: number, w1: number, pieces?: ClipPiece[]): Edl {
  checkRange(w0, w1);
  const e = copy(edl);
  const clips = e.clips;
  const words = clips.map((c, i) => [i, c] as const).filter(([, c]) => c.words);
  if (clips.length && !words.length) throw new Error("this clip is cut by time, not by words"); // a game or event clip
  const src = words.length ? words[0][1].src ?? "main" : "main";
  const same = words.filter(([, c]) => (c.src ?? "main") === src);
  const touching = same.filter(([, c]) => c.words![1] + 1 >= w0 && c.words![0] - 1 <= w1);
  let node: EdlClip;
  let drop = new Set<number>();
  let pos: number;
  if (touching.length) {
    const lo = Math.min(w0, ...touching.map(([, c]) => c.words![0]));
    const hi = Math.max(w1, ...touching.map(([, c]) => c.words![1]));
    node = { ...touching[0][1], words: [lo, hi] };
    drop = new Set(touching.map(([i]) => i));
    pos = touching[0][0];
  } else {
    node = { src, words: [w0, w1] };
    // a clip-wide setting (framing, speed) carries over from the clip's other pieces
    for (const k of CLIP_WIDE) if (same.length && k in same[0][1]) node[k] = copy(same[0][1][k]);
    const after = same.filter(([, c]) => c.words![0] > w1).map(([i]) => i);
    pos = after.length ? after[0] : same.length ? same[same.length - 1][0] + 1 : clips.length;
  }
  e.clips = [
    ...clips.slice(0, pos).filter((_, i) => !drop.has(i)),
    ...splitPieces(node, pieces),
    ...clips.slice(pos).filter((_, i) => !drop.has(i + pos)),
  ];
  return e;
}

export function trimWords(edl: Edl, wFirst: number, wLast: number): Edl {
  checkRange(wFirst, wLast);
  const e = copy(edl);
  e.clips = e.clips
    .filter((c) => !c.words || (c.words[1] >= wFirst && c.words[0] <= wLast))
    .map((c) => (c.words ? { ...c, words: [Math.max(c.words[0], wFirst), Math.min(c.words[1], wLast)] as [number, number] } : c));
  return e;
}

/** edl_ops._clip_items: the pieces a timeline edit leaves, checked like the engine checks them. */
function checkPieces(items: unknown): EdlClip[] {
  if (!Array.isArray(items) || !items.length) throw new Error("an edit needs at least one piece");
  return items.map((it: EdlClip, i) => {
    const c = Object.fromEntries(Object.entries(copy(it)).filter(([, v]) => v !== null && v !== undefined)) as EdlClip;
    if (c.words) {
      if (c.words[0] > c.words[1]) throw new Error(`piece ${i + 1} ends before it starts`);
    } else if (c.in === undefined || c.out === undefined) throw new Error(`piece ${i + 1} needs a start and an end`);
    else if (parseTime(c.out) - parseTime(c.in) < MIN_PIECE) throw new Error(`piece ${i + 1} is too short`);
    if (c.speed !== undefined && !(c.speed >= SPEED_RANGE[0] && c.speed <= SPEED_RANGE[1])) throw new Error(`speed must be a number from ${SPEED_RANGE[0]} to ${SPEED_RANGE[1]}`);
    return c;
  });
}

// ---- caption fixes and section patches -----------------------------------------------------------------------

export function fixWord(edl: Edl, wrong: string, right: string): Edl {
  const e = copy(edl);
  const captions = (e.captions ??= {}) as { replace?: Record<string, string> };
  const rep = (captions.replace ??= {});
  if (right === wrong) delete rep[wrong];
  else rep[wrong] = right;
  return e;
}

/** How the whole picture sits in the frame: settings of the edit, not of each clip (edl_ops.FIT_KEYS). */
export const FIT_KEYS: readonly string[] = ["fit", "fit_size", "fit_x", "fit_y"];

export function patchSection(edl: Edl, section: EditSection, patch: Record<string, unknown>): Edl {
  const e = copy(edl);
  if (section === "clips") {
    e.clips = checkPieces(patch.items);
  } else if (section === "captions" || section === "audio" || section === "color") {
    if (section === "color" && patch.filter != null && !(String(patch.filter) in FILTERS)) throw new Error(`unknown filter: ${String(patch.filter)}`);
    const sec = (e[section] ??= {}) as Record<string, unknown>;
    for (const [k, v] of Object.entries(patch)) {
      if (v === null) delete sec[k];
      else sec[k] = copy(v);
    }
  } else if (section === "framing") {
    const bad = Object.keys(patch).filter((k) => !["crop_x", "crop_y", "zoom", "speed", ...FIT_KEYS].includes(k));
    if (bad.length) throw new Error(`unknown framing keys: ${bad.sort().join(", ")}`);
    for (const k of ["crop_x", "crop_y", ...FIT_KEYS.slice(1)]) {
      const v = patch[k];
      if (v !== undefined && v !== null && !(v === "auto" && k === "crop_x") && !(typeof v === "number" && v >= 0 && v <= 1)) {
        throw new Error(`${k} must be a number from 0 to 1`);
      }
    }
    if (typeof patch.zoom === "number" && (patch.zoom < 1 || patch.zoom > MAX_ZOOM)) throw new Error(`zoom must be from 1 to ${MAX_ZOOM}`);
    for (const k of FIT_KEYS) {
      if (!(k in patch)) continue;
      if (patch[k] === null) delete e[k];
      else e[k] = patch[k];
    }
    for (const c of e.clips) {
      for (const [k, v] of Object.entries(patch)) {
        if (FIT_KEYS.includes(k)) continue;
        if (v === null) delete c[k];
        else c[k] = v;
      }
      if ("zoom" in patch) c.punchin = false; // a chosen zoom is kept as it is (edl_ops does the same)
    }
  } else if (section === "overlays") {
    const bad = Object.keys(patch).filter((k) => k !== "items");
    if (bad.length) throw new Error(`unknown overlays keys: ${bad.sort().join(", ")}`);
    const items = patch.items;
    if (items === null || items === undefined) delete e.overlays;
    else if (Array.isArray(items)) {
      for (const o of items as Record<string, unknown>[]) {
        if (o.type === "effect" && !(EFFECTS as readonly unknown[]).includes(o.effect)) throw new Error(`unknown effect: ${String(o.effect)}`);
        if (o.type === "sound" && !(String(o.sound) in SOUNDS)) throw new Error(`unknown sound: ${String(o.sound)}`);
      }
      e.overlays = copy(items);
    }
    else throw new Error("overlays items must be a list");
  } else if (section === "output") {
    const bad = Object.keys(patch).filter((k) => k !== "aspect" && k !== "resolution");
    if (bad.length) throw new Error(`unknown output keys: ${bad.sort().join(", ")}`);
    const out = (e.output ??= {}) as Record<string, unknown>;
    if ("resolution" in patch) {
      const r = patch.resolution;
      if (r === null) delete out.resolution;
      else if (typeof r === "string" && (RESOLUTIONS as readonly string[]).includes(r)) out.resolution = r;
      else throw new Error(`resolution must be one of ${RESOLUTIONS.join(", ")}`);
    }
    if ("aspect" in patch) {
      const a = patch.aspect;
      if (a === null) delete out.aspect;
      else if (parseAspect(a)) out.aspect = a;
      else throw new Error("aspect must be W:H, a shape from 1:3 to 3:1");
    }
  } else if (section === "transition") {
    const bad = Object.keys(patch).filter((k) => !["type", "duration", "fade_in", "fade_out"].includes(k));
    if (bad.length) throw new Error(`unknown transition keys: ${bad.sort().join(", ")}`);
    const tr = { ...((e.transition ?? {}) as Record<string, unknown>) };
    for (const [k, v] of Object.entries(patch)) {
      if (v === null) delete tr[k];
      else tr[k] = v;
    }
    if ("type" in tr && !(TRANSITIONS as readonly unknown[]).includes(tr.type)) {
      throw new Error(`transition type must be one of ${TRANSITIONS.join(", ")}`);
    }
    const d = tr.duration;
    if (d !== undefined && (typeof d !== "number" || d < TRANSITION_RANGE[0] || d > TRANSITION_RANGE[1])) {
      throw new Error(`transition duration must be a number from ${TRANSITION_RANGE[0]} to ${TRANSITION_RANGE[1]}`);
    }
    for (const k of ["fade_in", "fade_out"]) {
      const v = tr[k];
      if (v !== undefined && !(typeof v === "number" && v >= 0 && v <= MAX_FADE)) throw new Error(`${k} must be a number of seconds from 0 to ${MAX_FADE}`);
    }
    if (Object.keys(tr).length) e.transition = tr;
    else delete e.transition;
  } else {
    throw new Error(`unknown section '${String(section)}'`);
  }
  return e;
}

export function applyOp(edl: Edl, op: Op): Edl {
  switch (op.op) {
    case "cut": return cutWords(edl, op.w0, op.w1);
    case "restore": return restoreWords(edl, op.w0, op.w1, op.pieces);
    case "trim": return trimWords(edl, op.w_first, op.w_last);
    case "fix_word": return fixWord(edl, op.wrong, op.right);
    case "patch": return patchSection(edl, op.section, op.patch);
  }
}

/** The view after `ops`: the edl through the local port, kept_ranges recomputed when a transcript is at hand. */
export function applyLocal(view: ClipView, ops: Op[], transcript: Transcript | null): ClipView {
  const edl = ops.reduce((e, o) => applyOp(e, o), view.edl);
  return { ...view, edl, kept_ranges: transcript ? keptRanges(edl, transcript) : view.kept_ranges };
}
