import { describe, expect, it } from "vitest";
import { CATEGORIES, parseCategory, typeForCategory } from "./projectKind";

describe("categories", () => {
  it("lists the five choices the engine knows", () => {
    expect([...CATEGORIES]).toEqual(["talk", "game", "tutorial", "webinar", "event"]);
  });
  it("parseCategory accepts known names and falls back to talk", () => {
    expect(parseCategory("game")).toBe("game");
    for (const v of ["nope", "", "GAME", null, undefined]) expect(parseCategory(v)).toBe("talk");
  });
  it("a tutorial is a whole-video (vlog) project, everything else finds clips", () => {
    expect(typeForCategory("tutorial")).toBe("vlog");
    for (const c of ["talk", "game", "webinar", "event"] as const) expect(typeForCategory(c)).toBe("clip");
  });
});

describe("importFor", () => {
  it("opens Import with the chosen category; the original talk choice keeps its plain link", async () => {
    const { importFor } = await import("./projectKind");
    expect(importFor("game")).toBe("/p/new/import?category=game");
    expect(importFor("tutorial")).toBe("/p/new/import?category=tutorial");
    expect(importFor("talk")).toBe("/p/new/import");
  });
});
