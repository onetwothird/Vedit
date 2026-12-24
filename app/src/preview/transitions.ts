// How the preview plays a cut: a still of the outgoing picture leaves over the incoming one. The export blends the two
// moving pictures (ffmpeg xfade); the shapes, directions and lengths are the same.
const FULL = "inset(0 0 0 0)";
const wipe = (to: string): Keyframe[] => [{ clipPath: FULL }, { clipPath: to }];
const slide = (x: number, y: number): Keyframe[] => [{ transform: "none" }, { transform: `translate(${x}%, ${y}%)` }];
const enter = (x: number, y: number): Keyframe[] => [{ transform: `translate(${x}%, ${y}%)` }, { transform: "none" }];
const fade = (extra: Keyframe = {}): Keyframe[] => [{ opacity: 1 }, { opacity: 0, ...extra }];

export interface CutMotion {
  /** The outgoing still. */
  out: Keyframe[];
  /** The incoming picture. */
  in?: Keyframe[];
  /** Drawn over both. */
  veil?: { color: string; frames: Keyframe[] };
}

// a dip is fully dark (or white) a fifth of the way in, then the incoming picture comes up slowly
const VEIL: Keyframe[] = [{ opacity: 0 }, { opacity: 1, offset: 0.2 }, { opacity: 0.85, offset: 0.45 }, { opacity: 0 }];
const HALF: Keyframe[] = [{ opacity: 1 }, { opacity: 1, offset: 0.25 }, { opacity: 0, offset: 0.251 }, { opacity: 0 }];

const smooth = (a: number, b: number, v: number) => {
  const x = Math.min(1, Math.max(0, (v - a) / (b - a)));
  return x * x * (3 - 2 * x);
};
const STEPS = 12;
const steps = (frame: (p: number) => string): Keyframe[] => Array.from({ length: STEPS + 1 }, (_, i) => ({ offset: i / STEPS, clipPath: frame(i / STEPS) }));

/** What is left of the outgoing picture as a hand sweeps clockwise from the top. */
const clock = steps((p) => {
  const at = (turn: number) => `${(50 + 100 * Math.sin(turn * 2 * Math.PI)).toFixed(1)}% ${(50 - 100 * Math.cos(turn * 2 * Math.PI)).toFixed(1)}%`;
  return `polygon(50% 50%, ${Array.from({ length: 17 }, (_, i) => at(p + ((1 - p) * i) / 16)).join(", ")})`;
});
/** Ten upright slats that close from the right, each from its own left edge. */
const slats = steps((p) => `polygon(${Array.from({ length: 10 }, (_, i) => {
  const from = (i + (p ? smooth(-0.5, 0, (i + 0.5) / 10 - (1 - p) * 1.5) : 0)) * 10, to = (i + 1) * 10;
  return `${from.toFixed(1)}% 0, ${from.toFixed(1)}% 100%, ${to}% 100%, ${to}% 0`;
}).join(", ")})`);

export const CUTS: Record<string, CutMotion> = {
  crossfade: { out: fade() },
  whip: { out: slide(-100, 0).map((k, i) => ({ ...k, filter: `blur(${i ? 8 : 4}px)` })), in: enter(100, 0).map((k, i) => ({ ...k, filter: `blur(${i ? 0 : 8}px)` })) },
  dissolve: { out: [{ opacity: 1, filter: "contrast(1)" }, { opacity: 0.5, filter: "contrast(1.6)" }, { opacity: 0, filter: "contrast(1)" }] },
  black: { out: HALF, veil: { color: "#000", frames: VEIL } },
  white: { out: HALF, veil: { color: "#fff", frames: VEIL } },
  zoom: { out: [{ transform: "none", opacity: 1 }, { transform: "scale(4)", opacity: 1, offset: 0.4 }, { transform: "scale(14)", opacity: 1, offset: 0.5 }, { transform: "scale(14)", opacity: 0 }] },
  blur: { out: [{ opacity: 1, filter: "blur(0px)" }, { opacity: 0, filter: "blur(18px)" }], in: [{ filter: "blur(18px)" }, { filter: "blur(0px)" }] },
  pixel: { out: [{ opacity: 1, filter: "blur(0px) contrast(1)" }, { opacity: 0.5, filter: "blur(7px) contrast(1.3)", offset: 0.5 }, { opacity: 0, filter: "blur(0px) contrast(1)" }], in: [{ filter: "blur(0px)" }, { filter: "blur(7px)", offset: 0.5 }, { filter: "blur(0px)" }] },
  slide_left: { out: slide(-100, 0), in: enter(100, 0) },
  slide_right: { out: slide(100, 0), in: enter(-100, 0) },
  slide_up: { out: slide(0, -100), in: enter(0, 100) },
  slide_down: { out: slide(0, 100), in: enter(0, -100) },
  wipe_left: { out: wipe("inset(0 100% 0 0)") },
  wipe_right: { out: wipe("inset(0 0 0 100%)") },
  wipe_up: { out: wipe("inset(0 0 100% 0)") },
  wipe_down: { out: wipe("inset(100% 0 0 0)") },
  soft_left: { out: [{ clipPath: FULL, opacity: 1 }, { clipPath: "inset(0 100% 0 0)", opacity: 0.4 }] },
  soft_up: { out: [{ clipPath: FULL, opacity: 1 }, { clipPath: "inset(0 0 100% 0)", opacity: 0.4 }] },
  cover: { out: fade().map(() => ({ opacity: 1 })), in: enter(100, 0) },
  reveal: { out: slide(-100, 0) },
  circle_open: { out: [{ opacity: 1 }, { opacity: 1 }], in: [{ clipPath: "circle(0% at 50% 50%)" }, { clipPath: "circle(75% at 50% 50%)" }] },
  circle_close: { out: [{ clipPath: "circle(75% at 50% 50%)" }, { clipPath: "circle(0% at 50% 50%)" }] },
  clock: { out: clock },
  diagonal: { out: [{ clipPath: "polygon(0% 0%, 200% 0%, 0% 200%)" }, { clipPath: "polygon(0% 0%, 0% 0%, 0% 0%)" }] },
  doors: { out: [{ opacity: 1 }, { opacity: 1 }], in: [{ clipPath: "inset(0 50% 0 50%)" }, { clipPath: FULL }] },
  blinds: { out: slats },
  squeeze: { out: [{ transform: "none" }, { transform: "scaleX(0)" }] },
};
/** These bring the incoming picture in on top of the still, not under it. */
export const ON_TOP = new Set(["cover", "circle_open", "doors"]);

type CutClip = Record<string, unknown>;
/** The transition into piece `idx`: its own, else the edit's. Null for a plain cut. */
export function cutInto(edl: { clips: CutClip[]; transition?: unknown }, idx: number): { type: string; duration: number } | null {
  const tr = (edl.clips[idx]?.transition ?? edl.transition) as { type?: string; duration?: number } | string | undefined;
  const type = typeof tr === "string" ? tr : tr?.type;
  if (idx < 1 || !type || !(type in CUTS)) return null;
  return { type, duration: (typeof tr === "object" && tr.duration) || 0.4 };
}
