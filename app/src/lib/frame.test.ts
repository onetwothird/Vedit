import { describe, expect, it } from "vitest";
import { frameSize, parseAspect, RESOLUTIONS, shapeLabel } from "./frame";

describe("shapes", () => {
  it("accepts presets and custom whole-number shapes from 1:3 to 3:1, like the engine", () => {
    expect(parseAspect("9:16")).toEqual([9, 16]);
    expect(parseAspect("21:9")).toEqual([21, 9]);
    for (const bad of ["5:1", "1:5", "0:9", "9x16", "", "9:16:1", 3, null]) expect(parseAspect(bad)).toBeNull();
  });
  it("sizes a shape by its short side, with even sides", () => {
    expect(frameSize("9:16", 1080)).toEqual([1080, 1920]);
    expect(frameSize("16:9", 720)).toEqual([1280, 720]);
    expect(frameSize("21:9", 1080)).toEqual([2520, 1080]);
    expect(frameSize("3:4", 1000)).toEqual([1000, 1332]);
  });
  it("lists the resolutions by short side", () => {
    expect(RESOLUTIONS).toEqual(["480p", "720p", "1080p", "1440p", "2160p"]);
  });
  it("names the shapes people know", () => {
    expect(shapeLabel("9:16")).toBe("9:16");
    expect(shapeLabel("21:9")).toBe("21:9");
  });
});
