import { describe, expect, it } from "vitest";
import en from "../i18n/en.json";
import { CUTS } from "../preview/transitions";
import { addEffect, NO_EFFECT } from "../preview/effects";
import { ANIMS, colorLook, EFFECTS, FILTERS, matrixValues, SOUNDS, TRANSITIONS } from "./looks";
import { patchSection } from "./timeline";
import type { Edl } from "../engine/types";

const words = en as Record<string, string>;

describe("filters, transitions, effects and sounds", () => {
  it("all have a name to show and something to draw", () => {
    for (const f of Object.keys(FILTERS)) expect(words[`edit.filter.${f}`], f).toBeTruthy();
    for (const tr of TRANSITIONS) {
      expect(words[`edit.tr.type.${tr}`], tr).toBeTruthy();
      if (tr !== "none") expect(CUTS[tr], tr).toBeTruthy();
    }
    for (const e of EFFECTS) {
      expect(words[`fx.${e}`], e).toBeTruthy();
      expect(addEffect(NO_EFFECT, e, 1, 0.05, 1), e).not.toEqual(NO_EFFECT);
    }
    for (const s of Object.keys(SOUNDS)) expect(words[`snd.${s}`], s).toBeTruthy();
    for (const a of ANIMS) expect(words[`edit.text.anim.${a}`], a).toBeTruthy();
    expect(Object.keys(CUTS)).toHaveLength(TRANSITIONS.length - 1);
  });

  it("mixes a filter by strength and does nothing without one", () => {
    expect(colorLook(undefined)).toBeNull();
    expect(colorLook("vivid", 0)).toBeNull();
    expect(colorLook("nope")).toBeNull();
    const half = colorLook("mono", 0.5)!, full = colorLook("mono", 1)!;
    expect(half.m[0][0]).toBeCloseTo((1 + full.m[0][0]) / 2, 5);
    expect(half.gain[0]).toBeCloseTo((1 + full.gain[0]) / 2, 5);
    expect(matrixValues(full).split(" ")).toHaveLength(20);
  });

  it("warms red and cools blue", () => {
    const warm = colorLook(undefined, 1, 1)!;
    expect(warm.m[0][0]).toBeCloseTo(1.16);
    expect(warm.m[2][2]).toBeCloseTo(0.84);
  });

  it("refuses names the engine does not have", () => {
    const e = { clips: [{ in: 0, out: 3 }] } as unknown as Edl;
    expect(() => patchSection(e, "color", { filter: "x" })).toThrow(/unknown filter/);
    expect(() => patchSection(e, "overlays", { items: [{ type: "effect", at: { src: "main", t: 0 }, duration: 1, effect: "x" }] })).toThrow(/unknown effect/);
    expect(() => patchSection(e, "overlays", { items: [{ type: "sound", at: { src: "main", t: 0 }, duration: 1, sound: "x" }] })).toThrow(/unknown sound/);
    expect(() => patchSection(e, "transition", { fade_in: 60 })).toThrow(/fade_in/);
    expect(patchSection(e, "transition", { fade_in: 1 }).transition).toEqual({ fade_in: 1 });
  });
});
