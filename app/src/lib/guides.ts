import { importFor, newImport } from "./projectKind";

/** The nine home cards, in menu order. Each has a short guide: a tour of the three steps and some sample works. */
export const GUIDE_KEYS = ["clip", "game", "tutorial", "webinar", "event", "vlog", "reel", "photos", "batch"] as const;
export type GuideKey = (typeof GUIDE_KEYS)[number];

export const isGuideKey = (v: string | undefined): v is GuideKey => GUIDE_KEYS.some((k) => k === v);

export const guidePath = (k: GuideKey): string => `/guide/${k}`;

/** Where "Start" goes: what the home card opened before it had a guide. */
export function startFor(k: GuideKey): string {
  switch (k) {
    case "clip": return importFor("talk");
    case "game": case "tutorial": case "webinar": case "event": return importFor(k);
    case "vlog": return newImport("vlog");
    case "reel": return newImport("reel");
    case "photos": return "/s/new";
    case "batch": return "/batch";
  }
}

/** A fixed pseudo-waveform: the same every render, so a card never flickers. */
export function waveBars(seed: number, hot: number[], n = 34): { h: number; on: boolean }[] {
  return Array.from({ length: n }, (_, i) => {
    const r = Math.abs(Math.sin(seed * 12.9898 + i * 78.233) * 43758.5453) % 1;
    const on = hot.some((h) => Math.abs(h - i) <= 1);
    return { h: on ? 34 + Math.round(r * 6) : 8 + Math.round(r * 14), on };
  });
}

/** What each sample card draws: the shape of the clip and where the moment peaks. */
export const SAMPLES: Record<GuideKey, { aspect: "9:16" | "16:9" | "1:1"; hot: number[]; score: number }[]> = {
  clip: [{ aspect: "9:16", hot: [6, 7], score: 91 }, { aspect: "9:16", hot: [17, 18], score: 84 }, { aspect: "9:16", hot: [27], score: 78 }],
  game: [{ aspect: "9:16", hot: [4, 5, 6], score: 96 }, { aspect: "9:16", hot: [15, 16], score: 88 }, { aspect: "9:16", hot: [28, 29], score: 83 }],
  tutorial: [{ aspect: "16:9", hot: [9], score: 80 }, { aspect: "16:9", hot: [22], score: 76 }, { aspect: "16:9", hot: [14], score: 74 }],
  webinar: [{ aspect: "9:16", hot: [8, 9], score: 90 }, { aspect: "9:16", hot: [19], score: 85 }, { aspect: "9:16", hot: [30], score: 79 }],
  event: [{ aspect: "9:16", hot: [3, 4], score: 94 }, { aspect: "1:1", hot: [12, 13], score: 87 }, { aspect: "9:16", hot: [24], score: 81 }],
  vlog: [{ aspect: "16:9", hot: [], score: 0 }, { aspect: "16:9", hot: [], score: 0 }, { aspect: "16:9", hot: [], score: 0 }],
  reel: [{ aspect: "9:16", hot: [10], score: 0 }, { aspect: "9:16", hot: [20], score: 0 }, { aspect: "9:16", hot: [5], score: 0 }],
  photos: [{ aspect: "9:16", hot: [], score: 0 }, { aspect: "9:16", hot: [], score: 0 }, { aspect: "9:16", hot: [], score: 0 }],
  batch: [{ aspect: "16:9", hot: [], score: 0 }, { aspect: "16:9", hot: [], score: 0 }, { aspect: "16:9", hot: [], score: 0 }],
};
