// Exact inverses for undo. cut/restore/trim are inverted from the kept-word sets before and after the op, so the round
// trip restores the kept word set (and so kept_ranges) however much of the range was already cut.

import type { ClipPiece, Edl } from "../engine/types";
import { applyOp, FIT_KEYS, type Op } from "./timeline";

export interface HistoryEntry {
  op: Op;
  inverse: Op[];
}

export function keptWords(edl: Edl): Set<number> {
  const s = new Set<number>();
  for (const c of edl.clips) if (c.words) for (let i = c.words[0]; i <= c.words[1]; i++) s.add(i);
  return s;
}

function runs(words: Iterable<number>): [number, number][] {
  const out: [number, number][] = [];
  for (const w of [...words].sort((a, b) => a - b)) {
    const last = out[out.length - 1];
    if (last && w === last[1] + 1) last[1] = w;
    else out.push([w, w]);
  }
  return out;
}

/** The pieces of the edit that start inside words w0..w1 or right after them: where a restore of those words would join
    what was apart. */
function piecesAt(edl: Edl, w0: number, w1: number): ClipPiece[] {
  const pieces = edl.clips
    .filter((c) => c.words && c.words[0] >= w0 && c.words[0] <= w1 + 1)
    .map((c) => ({
      w: c.words![0],
      ...(typeof c.zoom === "number" ? { zoom: c.zoom } : {}),
      ...(typeof c.punchin === "boolean" ? { punchin: c.punchin } : {}),
    }));
  const alone = pieces.length === 1 && pieces[0].w === w0 && !keptWords(edl).has(w0 - 1) && Object.keys(pieces[0]).length === 1;
  return alone ? [] : pieces; // a plain piece with nothing beside it comes back by itself
}

function previous(edl: Edl, op: Extract<Op, { op: "patch" }>): Record<string, unknown> {
  const prev: Record<string, unknown> = {};
  for (const k of Object.keys(op.patch)) {
    let v: unknown;
    if (op.section === "overlays") v = edl.overlays;
    else if (op.section === "clips") v = edl.clips;
    else if (op.section === "framing") v = FIT_KEYS.includes(k) ? edl[k] : (edl.clips[0] as Record<string, unknown> | undefined)?.[k];
    else v = ((edl[op.section] ?? {}) as Record<string, unknown>)[k];
    prev[k] = v === undefined ? null : v; // null = the key was absent; the server drops it
  }
  return prev;
}

/** The op as stored in history (prev filled in) and the ops that undo it, computed against `edl` (the state before). */
export function withInverse(edl: Edl, op: Op): HistoryEntry {
  switch (op.op) {
    case "fix_word": {
      const old = (edl.captions as { replace?: Record<string, string> } | undefined)?.replace?.[op.wrong];
      const prev = op.prev ?? old;
      return {
        op: { ...op, ...(prev !== undefined ? { prev } : {}) },
        inverse: [{ op: "fix_word", wrong: op.wrong, right: prev ?? op.wrong }],
      };
    }
    case "patch": {
      const prev = op.prev ?? previous(edl, op);
      return { op: { ...op, prev }, inverse: [{ op: "patch", section: op.section, patch: prev }] };
    }
    default: {
      const before = keptWords(edl);
      const after = keptWords(applyOp(edl, op));
      // a restore joins what it touches; `pieces` keeps apart the pieces that were apart, so a pause between them that
      // was already cut stays cut
      const restore = runs([...before].filter((w) => !after.has(w))).map(([w0, w1]): Op => {
        const pieces = piecesAt(edl, w0, w1);
        return { op: "restore", w0, w1, ...(pieces.length ? { pieces } : {}) };
      });
      const cut = runs([...after].filter((w) => !before.has(w))).map(([w0, w1]): Op => ({ op: "cut", w0, w1 }));
      return { op, inverse: [...restore, ...cut] };
    }
  }
}
