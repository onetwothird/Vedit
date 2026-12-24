// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import CategoryMenu from "./CategoryMenu";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let host: HTMLElement;
let root: Root;
beforeEach(async () => {
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => root.render(<MemoryRouter><CategoryMenu /></MemoryRouter>));
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

const cards = () => [...host.querySelectorAll<HTMLAnchorElement>("ul[aria-label] a[data-tile]")];
const card = (a: HTMLAnchorElement) => a.closest("li")!;
const nameOf = (a: HTMLAnchorElement) => document.getElementById(a.getAttribute("aria-labelledby")!.split(" ")[0])!.textContent;

describe("CategoryMenu", () => {
  it("shows the nine categories in order", () => {
    expect(cards().map(nameOf)).toEqual([
      "Clip a long video", "Game highlights", "Tutorial or screen recording", "Webinar, class, or sermon",
      "Event or sports recap", "Edit a vlog", "Quick Reel / Short", "Photos + script → Reel", "Batch & automate",
    ]);
  });

  it("marks only the four new categories", () => {
    const flagged = cards().filter((a) => card(a).querySelector(".cat-new")).map(nameOf);
    expect(flagged).toEqual(["Game highlights", "Tutorial or screen recording", "Webinar, class, or sermon", "Event or sports recap"]);
  });

  it("each card opens the right place", () => {
    expect(cards().map((a) => a.getAttribute("href"))).toEqual([
      "/p/new/import", "/p/new/import?category=game", "/p/new/import?category=tutorial", "/p/new/import?category=webinar",
      "/p/new/import?category=event", "/p/new/import?type=vlog", "/p/new/import?type=reel", "/s/new", "/batch",
    ]);
  });

  it("a card is named by its title and what its link says, and described by its text, and its art is hidden from screen readers", () => {
    for (const a of cards()) {
      expect(document.getElementById(a.getAttribute("aria-describedby")!)!.textContent!.length).toBeGreaterThan(10);
      expect(a.getAttribute("aria-labelledby")!.split(" ")[1]).toBe(a.id);
      expect(card(a).querySelector(".cat-art")!.getAttribute("aria-hidden")).toBe("true");
    }
  });

  it("Choose a video opens Import with no category so Vedit can suggest one", () => {
    const go = host.querySelector<HTMLAnchorElement>("a.primary")!;
    expect(go.textContent).toBe("Choose a video");
    expect(go.getAttribute("href")).toBe("/p/new/import");
    expect(host.textContent).toContain("Not sure? Choose a video and Vedit suggests the category for you.");
  });
});
