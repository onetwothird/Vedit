import { describe, expect, it } from "vitest";
import type { Overlay } from "../engine/types";
import { activeOverlays, brollOpacity, dueInsert, insertsOf, overlayStart } from "./OverlayLayer";
import { previewColor } from "./Player";

const text = (id: string, t: number, duration = 2): Overlay => ({ id, type: "text", at: { src: "main", t }, duration, text: id, position: "top" });
const img = (id: string, t: number, duration = 2): Overlay => ({ id, type: "image", at: { src: "main", t }, duration, path: `${id}.png`, mode: "full" });

// kept source 10..14 then 20..25: output 0..4 then 4..9
const RANGES: [number, number][] = [[10, 14], [20, 25]];

describe("overlayStart", () => {
  it("maps source time to output time across a cut", () => {
    expect(overlayStart(RANGES, text("a", 11))).toBe(1);
    expect(overlayStart(RANGES, text("a", 21))).toBe(5);
  });
  it("is null when the overlay's moment was cut", () => {
    expect(overlayStart(RANGES, text("a", 16))).toBeNull();
  });
});

describe("activeOverlays", () => {
  it("shows what is on at the output time, with how long it has been showing", () => {
    const on = activeOverlays([text("a", 11), text("b", 21)], RANGES, 1.5);
    expect(on.map((x) => x.o.id)).toEqual(["a"]);
    expect(on[0].since).toBeCloseTo(0.5);
  });
  it("ends an overlay after its length", () => {
    expect(activeOverlays([text("a", 11)], RANGES, 3)).toEqual([]);
  });
  it("stacks b-roll under text, like the export", () => {
    const on = activeOverlays([text("t", 10), img("i", 10)], RANGES, 0.5);
    expect(on.map((x) => x.o.id)).toEqual(["i", "t"]);
  });
  it("skips an overlay whose moment was cut", () => {
    expect(activeOverlays([text("a", 16)], RANGES, 0)).toEqual([]);
  });
});

describe("matching the export", () => {
  it("fades b-roll in and out over 0.25 s like render.py", () => {
    expect(brollOpacity(0, 2)).toBe(0);
    expect(brollOpacity(0.125, 2)).toBeCloseTo(0.5);
    expect(brollOpacity(1, 2)).toBe(1);
    expect(brollOpacity(1.9, 2)).toBeCloseTo(0.4);
    expect(brollOpacity(0, 2, 0)).toBe(1);
  });

  it("reads the colour settings the export uses, with no filter at the defaults", () => {
    expect(previewColor(undefined)).toMatchObject({ filter: false, vignette: false });
    expect(previewColor({ saturation: 0, vignette: true })).toMatchObject({ filter: true, saturation: 0, contrast: 1, brightness: 0, vignette: true });
  });
});

const ins = (id: string, t: number, duration = 2): Overlay => ({ id, type: "video", at: { src: "main", t }, duration, path: `${id}.mp4`, mode: "insert" });

describe("inserts", () => {
  it("are not drawn over the main video: they replace it while they play", () => {
    expect(activeOverlays([ins("i", 11)], RANGES, 1.5)).toEqual([]);
  });
  it("insertsOf lists them in output order with where each pauses the main video", () => {
    const list = insertsOf([ins("b", 21), text("t", 11), ins("a", 11), img("pic", 12)], RANGES);
    expect(list.map((x) => [x.o.id, x.at])).toEqual([["a", 1], ["b", 5]]);
  });
  it("one whose moment was cut waits for the next kept moment, like the export", () => {
    expect(insertsOf([ins("gap", 16)], RANGES).map((x) => x.at)).toEqual([4]);
  });
  it("dueInsert is the first one the playhead just reached that has not played yet", () => {
    const list = insertsOf([ins("a", 11), ins("b", 21)], RANGES);
    expect(dueInsert(list, new Set(), 0.5)).toBeNull();
    expect(dueInsert(list, new Set(), 1.02)?.o.id).toBe("a");
    expect(dueInsert(list, new Set(["a"]), 1.1)).toBeNull();
    expect(dueInsert(list, new Set(), 3)).toBeNull(); // seeked past it: it does not fire late
    expect(dueInsert(list, new Set(["a"]), 5.1)?.o.id).toBe("b");
  });
});
