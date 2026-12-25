import { describe, expect, it } from "vitest";
import type { Edl, EdlClip } from "../engine/types";
import { withInverse } from "./inverse";
import { change, duplicate, isTimed, move, pieceAt, piecesOf, remove, split, splitPoint, totalOf, trim } from "./pieces";
import { applyOp, keptRanges, patchSection } from "./timeline";

const edl = (clips: EdlClip[], more: object = {}): Edl => ({ clips, output: { aspect: "9:16", fps: 30 }, ...more }) as unknown as Edl;
const GAME = edl([{ src: "main", in: 5, out: 11 }, { src: "main", in: 16, out: 20, speed: 0.5 }]);

describe("pieces of a clip cut by time", () => {
  it("knows a time-cut clip from a speech clip", () => {
    expect(isTimed(GAME)).toBe(true);
    expect(isTimed(edl([{ words: [0, 4] }]))).toBe(false);
    expect(isTimed(edl([{ words: [0, 4] }, { in: 1, out: 2 }]))).toBe(false);
    expect(isTimed(edl([]))).toBe(false);
    expect(isTimed(undefined)).toBe(false);
  });

  it("lays them end to end in the time they play", () => {
    const p = piecesOf(GAME);
    expect(p.map((q) => [q.at, q.length])).toEqual([[0, 6], [6, 8]]);
    expect(totalOf(p)).toBe(14);
    expect(pieceAt(p, 8)).toMatchObject({ src: 17, p: { i: 1 } }); // two seconds in, at half speed
    expect(pieceAt(p, 99)).toMatchObject({ src: 20, p: { i: 1 } });
  });

  it("splits at the playhead, but not on an edge", () => {
    const p = piecesOf(GAME);
    expect(splitPoint(p, 2)).toEqual({ i: 0, src: 7 });
    expect(splitPoint(p, 0.05)).toBeNull();
    expect(splitPoint(p, 6)).toBeNull();
    const cut = split(GAME.clips, 0, 7, false);
    expect(cut.map((c) => [c.in, c.out])).toEqual([[5, 7], [7, 11], [16, 20]]);
    expect(cut[1].transition).toBeUndefined();
  });

  it("keeps a split plain when the clip's other cuts have a transition, and the first half keeps its own", () => {
    const cut = split([{ in: 0, out: 4 }, { in: 4, out: 9, transition: { type: "zoom" } }], 1, 6, true);
    expect(cut.map((c) => c.transition)).toEqual([undefined, { type: "zoom" }, { type: "none" }]);
  });

  it("trims in, and back out as far as the video goes", () => {
    expect(trim(GAME.clips, 0, "in", 7.5, 30)[0]).toMatchObject({ in: 7.5, out: 11 });
    expect(trim(GAME.clips, 0, "in", -4, 30)[0].in).toBe(0);
    expect(trim(GAME.clips, 0, "in", 50, 30)[0].in).toBe(10.9);
    expect(trim(GAME.clips, 1, "out", 99, 30)[1].out).toBe(30);
    expect(trim(GAME.clips, 1, "out", 1, 30)[1].out).toBe(16.1);
  });

  it("moves, copies and removes, and never leaves the clip empty", () => {
    const ins = (c: EdlClip[]) => c.map((x) => x.in);
    expect(ins(move(GAME.clips, 1, 0))).toEqual([16, 5]);
    expect(ins(move(GAME.clips, 0, 9))).toEqual([16, 5]);
    expect(ins(duplicate(GAME.clips, 0))).toEqual([5, 5, 16]);
    expect(ins(remove(GAME.clips, 0))).toEqual([16]);
    expect(remove([GAME.clips[0]], 0)).toHaveLength(1);
  });

  it("changes one piece or all of them, and null takes a setting off", () => {
    expect(change(GAME.clips, 0, { speed: 2 }).map((c) => c.speed)).toEqual([2, 0.5]);
    expect(change(GAME.clips, null, { speed: null }).some((c) => "speed" in c)).toBe(false);
  });

  it("goes through the clips patch and comes back with undo", () => {
    const op = { op: "patch" as const, section: "clips" as const, patch: { items: move(GAME.clips, 1, 0) } };
    const { inverse } = withInverse(GAME, op);
    const after = applyOp(GAME, op);
    expect(keptRanges(after, { words: [] }).map((r) => r.slice(0, 2))).toEqual([[16, 20], [5, 11]]);
    expect(inverse.reduce(applyOp, after).clips).toEqual(GAME.clips);
  });

  it("refuses what the engine refuses", () => {
    const bad = (items: unknown) => () => patchSection(GAME, "clips", { items });
    expect(bad([])).toThrow(/at least one/);
    expect(bad([{ src: "main", in: 3 }])).toThrow(/start and an end/);
    expect(bad([{ src: "main", in: 3, out: 3.01 }])).toThrow(/too short/);
    expect(bad([{ src: "main", in: 3, out: 5, speed: 17 }])).toThrow(/speed/);
  });
});
