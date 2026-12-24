// The editor's filters, transitions, effects and sounds. looks.json is written by scripts/looks.py, which the export
// draws from, so what you see here is what gets exported (tests/test_looks.py fails if the two drift apart).
import data from "./looks.json";

export interface Look { m: number[][]; gain: number[]; power: number[]; lift: number[] }

export const FILTERS = data.filters as Record<string, Look>;
export const TRANSITIONS: readonly string[] = ["none", ...data.transitions];
export type Transition = string;
export const EFFECTS: readonly string[] = data.effects;
export const EFFECT_STRENGTH = 0.6;
export const SOUNDS = data.sounds as Record<string, number>;
export const ANIMS: readonly string[] = data.anims;
export const ANIM_TIME = 0.3; // seconds

const IDENTITY: Look = { m: [[1, 0, 0], [0, 1, 0], [0, 0, 1]], gain: [1, 1, 1], power: [1, 1, 1], lift: [0, 0, 0] };
const mix = (a: number, b: number, s: number) => a + (b - a) * s;
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

/** looks.color_look: the filter at `strength` (0..1) after a warmth shift (-1 cool .. 1 warm), or null for no change. */
export function colorLook(name: string | undefined, strength = 1, warmth = 0): Look | null {
  const f = name ? FILTERS[name] : undefined;
  const s = f ? clamp(strength, 0, 1) : 0;
  const w = clamp(warmth, -1, 1);
  if (!s && !w) return null;
  const from = f ?? IDENTITY;
  const heat = [1 + 0.16 * w, 1, 1 - 0.16 * w];
  return {
    m: from.m.map((row, r) => row.map((v, c) => mix(r === c ? 1 : 0, v, s) * heat[c])),
    gain: from.gain.map((v) => mix(1, v, s)), power: from.power.map((v) => mix(1, v, s)), lift: from.lift.map((v) => mix(0, v, s)),
  };
}

/** feColorMatrix's 20 numbers for a look. */
export const matrixValues = (look: Look): string => [...look.m.map((row) => [...row, 0, 0]), [0, 0, 0, 1, 0]].flat().map((v) => +v.toFixed(5)).join(" ");
