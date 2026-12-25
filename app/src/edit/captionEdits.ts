// Text typed over what was heard (edl.captions.edits, scripts/captions.py typed_over). The words themselves stay as they
// are, so correcting a caption never moves a cut.

import type { Edl, TranscriptWord } from "../engine/types";
import { joinWords } from "../lib/words";
import { spelledAs } from "./spelling";

export interface CaptionEdit {
  /** Which video's words (the main one's when left out). */
  src?: string;
  /** The first and last word it stands for. */
  words: [number, number];
  /** What the captions say instead; empty leaves the words out of them. */
  text: string;
}

type Words = readonly Pick<TranscriptWord, "text">[];
type Fixes = Record<string, string> | undefined;

export const editsOf = (edl: Edl): CaptionEdit[] => ((edl.captions as { edits?: CaptionEdit[] } | undefined)?.edits ?? []);

const mine = (e: CaptionEdit): boolean => e.src === undefined || e.src === "main";

export const editAt = (edits: readonly CaptionEdit[], w: number): CaptionEdit | undefined =>
  edits.find((e) => mine(e) && w >= e.words[0] && w <= e.words[1]);

const inside = (edits: readonly CaptionEdit[], lo: number, hi: number): CaptionEdit[] =>
  edits.filter((e) => mine(e) && e.words[0] <= hi && e.words[1] >= lo);

/** The range lo..hi, grown so it never splits a corrected phrase. */
export function widen(edits: readonly CaptionEdit[], lo: number, hi: number): [number, number] {
  const near = inside(edits, lo, hi);
  return [Math.min(lo, ...near.map((e) => e.words[0])), Math.max(hi, ...near.map((e) => e.words[1]))];
}

const heard = (words: Words, fixes: Fixes, lo: number, hi: number): string[] => words.slice(lo, hi + 1).map((w) => spelledAs(w.text, fixes));

/** What the captions say for words lo..hi. */
export function textOf(words: Words, edits: readonly CaptionEdit[], fixes: Fixes, lo: number, hi: number): string {
  const out: string[] = [];
  for (let i = lo; i <= hi; i++) {
    const e = editAt(edits, i);
    if (!e) out.push(...heard(words, fixes, i, i));
    else if (i === Math.max(lo, e.words[0])) out.push(e.text);
  }
  return joinWords(out.filter(Boolean));
}

/** The corrections without those of words lo..hi: what was heard shows again. */
export const cleared = (edits: readonly CaptionEdit[], lo: number, hi: number): CaptionEdit[] => {
  const gone = inside(edits, lo, hi);
  return edits.filter((e) => !gone.includes(e));
};

/** The corrections with `text` typed over words lo..hi. As many words as before are corrected one by one, so each keeps the
    moment it is said; a text that is what was heard needs no correction. */
export function typedOver(words: Words, edits: readonly CaptionEdit[], fixes: Fixes, lo: number, hi: number, text: string): CaptionEdit[] {
  const [a, b] = widen(edits, lo, hi);
  const typed = text.split(/\s+/).filter(Boolean);
  const before = heard(words, fixes, a, b);
  const line = typed.join(" ");
  const next: CaptionEdit[] = line === joinWords(before)
    ? []
    : typed.length === before.length
      ? typed.flatMap((x, i): CaptionEdit[] => (x === before[i] ? [] : [{ words: [a + i, a + i], text: x }]))
      : [{ words: [a, b], text: line }];
  return [...cleared(edits, a, b), ...next].sort((x, y) => x.words[0] - y.words[0]);
}

/** The word an arrow key lands on from `w`: a corrected phrase is one stop. */
export function wordBeside(edits: readonly CaptionEdit[], w: number, d: 1 | -1, lo: number, hi: number): number {
  const e = editAt(edits, w);
  const next = (e ? e.words[d === 1 ? 1 : 0] : w) + d;
  if (next < lo || next > hi) return e ? Math.max(lo, e.words[0]) : w;
  return Math.max(lo, editAt(edits, next)?.words[0] ?? next);
}
