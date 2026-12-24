// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import TourCoach, { placeCard, resolveSteps } from "./TourCoach";
import { START_TOUR } from "../lib/tour";
import { setTours } from "../lib/prefs";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let host: HTMLElement;
let root: Root;
beforeEach(() => {
  vi.useFakeTimers();
  localStorage.clear();
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  // a pick screen: the parts the tour points at, made "visible" for jsdom
  for (const c of ["pick-side", "pick-preview", "pick-info", "pick-foot"]) {
    const el = document.createElement("div");
    el.className = c;
    el.getClientRects = () => [{}] as unknown as DOMRectList;
    document.body.appendChild(el);
  }
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  document.body.querySelectorAll(".pick-side,.pick-preview,.pick-info,.pick-foot").forEach((e) => e.remove());
  vi.useRealTimers();
});
const btn = (n: string) => [...document.querySelectorAll("button")].find((b) => b.textContent === n)!;
async function mount(path = "/", guide: "game" | "clip" = "game") {
  await act(async () => root.render(<MemoryRouter initialEntries={[path]}><TourCoach screen="pick" guide={guide} /></MemoryRouter>));
}
const wait = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
const dlg = () => document.querySelector("[role=dialog]");

describe("TourCoach", () => {
  it("gives the keyboard back to where it was when it ends", async () => {
    setTours(true);
    const field = document.createElement("input");
    host.before(field);
    field.focus();
    await mount();
    await wait(1300);
    expect(document.activeElement).toBe(btn("Next"));
    await act(async () => btn("Skip").click());
    expect(document.activeElement).toBe(field);
    field.remove();
  });

  it("never covers the sign-in form by itself, but can still be asked for", async () => {
    setTours(true);
    const form = document.createElement("form");
    form.className = "signin-form";
    form.getClientRects = () => [{}] as unknown as DOMRectList;
    document.body.appendChild(form);
    const signin = (path: string) => act(async () => root.render(<MemoryRouter key={path} initialEntries={[path]}><TourCoach screen="signin" /></MemoryRouter>));
    await signin("/signin");
    await wait(3000);
    expect(dlg()).toBeNull();
    await signin("/signin?tour=1");
    await wait(600);
    expect(dlg()).not.toBeNull();
    form.remove();
  });

  it("waits while the pointer moves, and ends when the person uses the page", async () => {
    setTours(true);
    await mount();
    await wait(1300);
    const first = dlg()!.textContent;
    for (let n = 0; n < 12; n++) {
      await act(async () => void window.dispatchEvent(new Event("pointermove")));
      await wait(1000);
    }
    expect(dlg()!.textContent).toBe(first); // 12 s, and the card has not changed under the pointer
    await wait(1600);
    await wait(6100);
    expect(dlg()!.textContent).not.toBe(first); // the pointer rests: it goes on
    await act(async () => void dlg()!.dispatchEvent(new Event("pointerdown", { bubbles: true })));
    expect(dlg()).not.toBeNull();
    await act(async () => void document.querySelector(".pick-foot")!.dispatchEvent(new Event("pointerdown", { bubbles: true })));
    expect(dlg()).toBeNull();
  });

  it("plays by itself the first time, then never again until replayed", async () => {
    setTours(true);
    await mount();
    expect(dlg()).toBeNull();
    await wait(1300);
    expect(dlg()!.textContent).toContain("1 of 4");
    expect(dlg()!.textContent).toContain("loud bursts, fast motion and scene cuts"); // the Game words
    expect(localStorage.getItem("vedit.tour.pick.game")).toBe("1");
    await act(async () => btn("Skip").click());
    expect(dlg()).toBeNull();
    await act(async () => root.unmount());
    root = createRoot(host);
    await mount();
    await wait(1500);
    expect(dlg()).toBeNull();
  });

  it("does not play on its own when tours are off, but the Tour button still starts it", async () => {
    setTours(false);
    await mount();
    await wait(2000);
    expect(dlg()).toBeNull();
    await act(async () => { window.dispatchEvent(new Event(START_TOUR)); });
    expect(dlg()).not.toBeNull();
  });

  it("moves on by itself, can be held with Pause, goes Back and ends with Done", async () => {
    await mount("/?tour=1");
    await wait(600);
    expect(dlg()!.textContent).toContain("1 of 4");
    await wait(300); // the cursor arrives
    await wait(7000);
    expect(dlg()!.textContent).toContain("2 of 4");
    await act(async () => btn("❚❚").click());
    await wait(20000);
    expect(dlg()!.textContent).toContain("2 of 4"); // held
    await act(async () => btn("Back").click());
    expect(dlg()!.textContent).toContain("1 of 4");
    for (let i = 0; i < 3; i++) await act(async () => btn("Next").click());
    expect(dlg()!.textContent).toContain("4 of 4");
    await wait(20000);
    expect(dlg()!.textContent).toContain("4 of 4"); // the last step waits for Done
    await act(async () => btn("Done").click());
    expect(dlg()).toBeNull();
  });

  it("Escape ends it, and a clip guide uses the shared words", async () => {
    await mount("/?tour=1", "clip");
    await wait(600);
    expect(dlg()!.textContent).toContain("Every moment Vedit found");
    await act(async () => { window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" })); });
    expect(dlg()).toBeNull();
  });
});

describe("resolveSteps and placeCard", () => {
  it("skips steps whose target is not on this screen", () => {
    expect(resolveSteps("pick", "clip")).toHaveLength(4);
    document.querySelector(".pick-info")!.remove();
    expect(resolveSteps("pick", "clip")).toHaveLength(3);
  });
  it("the card goes under the target, else over it, stays inside the window and docks low on phones", () => {
    expect(placeCard({ x: 50, y: 100, w: 200, h: 100 }, 1000, 800).y).toBe(216);
    expect(placeCard({ x: 50, y: 600, w: 200, h: 150 }, 1000, 800).y).toBeLessThan(600);
    expect(placeCard({ x: 900, y: 100, w: 100, h: 50 }, 1000, 800).x).toBeLessThanOrEqual(1000 - 300 - 16);
    expect(placeCard({ x: 50, y: 100, w: 200, h: 100 }, 400, 800)).toEqual({ x: 16, y: 800 - 170 - 16 });
  });
});
