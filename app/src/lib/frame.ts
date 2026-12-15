/** The shape and sharpness of the finished video. Mirrors scripts/edl.py (parse_aspect, frame_size, RESOLUTIONS). */

export const RESOLUTIONS = ["480p", "720p", "1080p", "1440p", "2160p"] as const;
export type Resolution = (typeof RESOLUTIONS)[number];

const MAX_SHAPE = 3; // the longest side is at most this many times the shortest: 3:1 to 1:3

/** [w, h] of "W:H" (a preset or any whole-number shape within 1:3 to 3:1), else null. */
export function parseAspect(a: unknown): [number, number] | null {
  if (typeof a !== "string") return null;
  const parts = a.split(":");
  if (parts.length !== 2 || !parts.every((p) => /^\d{1,3}$/.test(p))) return null;
  const [w, h] = parts.map(Number);
  if (w < 1 || h < 1 || Math.max(w, h) / Math.min(w, h) > MAX_SHAPE) return null;
  return [w, h];
}

const even = (n: number): number => {
  const r = Math.round(n);
  return r - (r % 2);
};

/** Pixel size of the shape whose shorter side is `short`; both sides even. */
export function frameSize(aspect: string, short: number): [number, number] {
  const [w, h] = parseAspect(aspect) ?? [9, 16];
  return w >= h ? [even((short * w) / h), even(short)] : [even(short), even((short * h) / w)];
}

/** What a shape is called on a button. */
export const shapeLabel = (a: string): string => a;
