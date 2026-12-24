// What the timed effects do to the picture at one moment, with the formulas of scripts/looks.py effect_graph.
import { EFFECT_STRENGTH } from "../edit/looks";
import type { Overlay } from "../engine/types";
import { toOutputTime, type Range } from "./playback";

export interface EffectLook {
  zoom: number;
  /** Moves, as fractions of the frame. */
  dx: number; dy: number;
  /** Red one way and blue the other, green a third as far, as fractions of the frame's width. */
  split: number; green: number;
  light: number; saturation: number; negative: boolean;
  /** Blur radius and glow, as a fraction of the width and an opacity. */
  blur: number; glow: number;
  grain: number; lines: number; edges: number; bars: number;
}

export const NO_EFFECT: EffectLook = { zoom: 1, dx: 0, dy: 0, split: 0, green: 0, light: 0, saturation: 1, negative: false, blur: 0, glow: 0, grain: 0, lines: 0, edges: 0, bars: 0 };

/** Effect `name` at strength `s`, `u` seconds after it began, lasting `d` seconds, added to `k`. */
export function addEffect(k: EffectLook, name: string, s: number, u: number, d: number): EffectLook {
  switch (name) {
    case "punch": return { ...k, zoom: k.zoom * (1 + 0.35 * s * Math.exp(-5 * u)) };
    case "pulse": return { ...k, zoom: k.zoom * (1 + 0.18 * s * Math.exp(-6 * (u % 0.5))) };
    case "push": return { ...k, zoom: k.zoom * (1 + (0.4 * s * u) / Math.max(0.1, d)) };
    case "shake": return { ...k, zoom: k.zoom * (1 + 0.1 * s), dx: k.dx + 0.045 * s * Math.sin(47 * u), dy: k.dy + 0.045 * s * Math.sin(61 * u + 1) };
    case "glitch": {
      const beat = u % 0.6, w = 0.02 * (0.3 + s);
      return beat < 0.12 ? { ...k, split: k.split + w, green: k.green + w / 3 } : beat < 0.2 ? { ...k, split: k.split - w } : k;
    }
    case "rgb": return { ...k, split: k.split + 0.012 * s };
    case "vhs": return { ...k, split: k.split + 0.006 * s, saturation: k.saturation * (1 - 0.35 * s), grain: k.grain + 0.18 + 0.2 * s, lines: 0.3 * s };
    case "grain": return { ...k, grain: k.grain + 0.2 + 0.6 * s };
    case "flash": return { ...k, light: k.light + s * Math.exp(-7 * u) };
    case "strobe": return u % 0.4 < 0.07 ? { ...k, light: k.light + 0.7 * s } : k;
    case "blur": return { ...k, blur: k.blur + 0.014 * s };
    case "glow": return { ...k, glow: Math.min(1, k.glow + 0.75 * s) };
    case "edges": return { ...k, edges: Math.max(k.edges, 0.35 + 0.65 * s) };
    case "bars": return { ...k, bars: Math.max(k.bars, 0.15 * s) };
    case "negative": return { ...k, negative: !k.negative };
    default: return k;
  }
}

/** Every effect on the edit at output second `out`, together. */
export function effectsAt(overlays: readonly Overlay[], ranges: Range[], out: number): EffectLook {
  let k = NO_EFFECT;
  for (const o of overlays) {
    if (o.type !== "effect") continue;
    const at = toOutputTime(ranges, o.at.t);
    if (at === null || out < at || out > at + o.duration) continue;
    k = addEffect(k, o.effect, o.strength ?? EFFECT_STRENGTH, out - at, o.duration);
  }
  return k;
}

/** True when the picture needs an SVG filter (the rest is plain CSS). */
export const needsSvg = (k: EffectLook): boolean => k.split !== 0 || k.light !== 0 || k.saturation !== 1 || k.negative || k.glow > 0;

/** How dark the whole video is at `out`, fading from and to black. */
export function fadeAt(transition: unknown, out: number, total: number): number {
  const tr = (transition && typeof transition === "object" ? transition : {}) as { fade_in?: number; fade_out?: number };
  const a = tr.fade_in ? 1 - out / tr.fade_in : 0;
  const b = tr.fade_out ? 1 - (total - out) / tr.fade_out : 0;
  return Math.min(1, Math.max(0, a, b));
}
