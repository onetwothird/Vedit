import { beforeEach, describe, expect, it } from "vitest";
import { getTours, resetTours, setTours } from "./prefs";
import { dueTour, markTourSeen, TOUR_SCREENS, tourKey, tourSteps } from "./tour";

beforeEach(() => localStorage.clear());

describe("tour steps", () => {
  it("knows which guide a project belongs to", () => {
    expect(tourKey({ category: "talk" })).toBe("clip");
    expect(tourKey({ category: "game" })).toBe("game");
    expect(tourKey({ type: "vlog" })).toBe("vlog");
    expect(tourKey({ type: "reel" })).toBe("reel");
    expect(tourKey({})).toBe("clip");
  });
  it("every screen of the app has a tour with at least three steps, each with words", async () => {
    const en = (await import("../i18n/en.json")).default as Record<string, string>;
    expect([...TOUR_SCREENS]).toEqual(["signin", "home", "import", "pick", "edit", "export", "settings", "batch", "story"]);
    for (const s of TOUR_SCREENS) {
      const steps = tourSteps(s, "clip");
      expect(steps.length, s).toBeGreaterThanOrEqual(3);
      for (const st of steps) {
        expect(st.targets.length).toBeGreaterThan(0);
        expect(en[st.titleKey], st.titleKey).toBeTruthy();
        expect(en[st.textKey], st.textKey).toBeTruthy();
      }
    }
  });
  it("the first step of Import, Pick and Edit is worded for the category when it has its own words", async () => {
    const en = (await import("../i18n/en.json")).default as Record<string, string>;
    expect(tourSteps("pick", "game")[0].textKey).toBe("tour.pick.1.game.text");
    expect(tourSteps("pick", "clip")[0].textKey).toBe("tour.pick.1.text");
    expect(tourSteps("import", "event")[0].textKey).toBe("tour.import.1.event.text");
    for (const key of ["game", "tutorial", "webinar", "event"] as const) expect(en[tourSteps("import", key)[0].textKey]).toBeTruthy();
    for (const key of ["game", "event"] as const) expect(en[tourSteps("pick", key)[0].textKey]).toBeTruthy();
    expect(en[tourSteps("edit", "tutorial")[0].textKey]).toBeTruthy();
  });
});

describe("when a tour plays", () => {
  it("is due once per screen and category, until seen", () => {
    expect(dueTour("import", "game")).toBe(true);
    markTourSeen("import", "game");
    expect(dueTour("import", "game")).toBe(false);
    expect(dueTour("import", "clip")).toBe(true);
    expect(dueTour("pick", "game")).toBe(true);
  });
  it("the setting turns tours on or off, and Replay makes every tour due again", () => {
    setTours(false);
    expect(getTours()).toBe(false);
    setTours(true);
    expect(getTours()).toBe(true);
    markTourSeen("home", "clip");
    markTourSeen("edit", "game");
    resetTours();
    expect(dueTour("home", "clip")).toBe(true);
    expect(dueTour("edit", "game")).toBe(true);
    expect(getTours()).toBe(true); // replaying does not touch the on/off choice
  });
});
