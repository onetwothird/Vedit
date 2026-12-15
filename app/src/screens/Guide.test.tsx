// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { GUIDE_KEYS, guidePath, startFor } from "../lib/guides";
import Guide from "./Guide";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let host: HTMLElement;
let root: Root;
function Loc() {
  return <output data-testid="loc">{useLocation().pathname}</output>;
}
async function mount(path: string) {
  await act(async () => root.render(
    <MemoryRouter initialEntries={[path]}>
      <Routes><Route path="/guide/:key" element={<Guide />} /><Route path="*" element={<div />} /></Routes>
      <Loc />
    </MemoryRouter>,
  ));
}
beforeEach(() => { host = document.createElement("div"); document.body.appendChild(host); root = createRoot(host); });
afterEach(() => { act(() => root.unmount()); host.remove(); });
const text = () => host.textContent ?? "";
const tab = (n: number) => host.querySelectorAll<HTMLButtonElement>("[role=tab]")[n - 1];
const btn = (name: string) => [...host.querySelectorAll("button")].find((b) => b.textContent?.trim() === name)!;

describe("guides", () => {
  it("has one for each of the nine home cards, each starting where its card used to go", () => {
    expect(GUIDE_KEYS).toHaveLength(9);
    expect(guidePath("game")).toBe("/guide/game");
    expect(startFor("clip")).toBe("/p/new/import");
    expect(startFor("game")).toBe("/p/new/import?category=game");
    expect(startFor("vlog")).toBe("/p/new/import?type=vlog");
    expect(startFor("photos")).toBe("/s/new");
    expect(startFor("batch")).toBe("/batch");
  });
});

describe("Guide screen", () => {
  it("names the category, says what it does, and starts it", async () => {
    await mount("/guide/game");
    expect(host.querySelector("h1")!.textContent).toBe("Game highlights");
    expect(text()).toContain("loud bursts");
    const go = host.querySelector<HTMLAnchorElement>("a.primary")!;
    expect(go.getAttribute("href")).toBe("/p/new/import?category=game");
  });

  it("walks through three steps, one at a time, with Back and Next", async () => {
    await mount("/guide/game");
    expect(host.querySelectorAll("[role=tab]")).toHaveLength(3);
    expect(tab(1).getAttribute("aria-selected")).toBe("true");
    const first = host.querySelector("[role=tabpanel]")!.textContent;
    await act(async () => btn("Next").click());
    expect(tab(2).getAttribute("aria-selected")).toBe("true");
    expect(host.querySelector("[role=tabpanel]")!.textContent).not.toBe(first);
    await act(async () => btn("Back").click());
    expect(tab(1).getAttribute("aria-selected")).toBe("true");
    await act(async () => tab(3).click());
    expect(tab(3).getAttribute("aria-selected")).toBe("true");
    expect(btn("Back")).toBeTruthy();
    expect(host.querySelector("[role=tabpanel] a")!.getAttribute("href")).toBe("/p/new/import?category=game"); // the last step offers Start
  });

  it("shows three sample works, each marked as an example", async () => {
    await mount("/guide/event");
    const cards = host.querySelectorAll("[data-sample]");
    expect(cards).toHaveLength(3);
    for (const c of cards) expect(c.textContent).toContain("Example");
  });

  it("every guide has its own copy", async () => {
    for (const k of GUIDE_KEYS) {
      await mount(`/guide/${k}`);
      expect(host.querySelectorAll("[role=tab]")).toHaveLength(3);
      expect(host.querySelectorAll("[data-sample]")).toHaveLength(3);
      expect(text()).not.toMatch(/guide\.\w+\./); // no missing translation key shown
    }
  });

  it("an unknown guide goes home", async () => {
    await mount("/guide/nope");
    expect(host.querySelector("[data-testid=loc]")!.textContent).toBe("/");
  });
});
