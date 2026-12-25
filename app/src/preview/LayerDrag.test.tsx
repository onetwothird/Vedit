// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { placeOf, putAt } from "../edit/overlays";
import type { Overlay } from "../engine/types";
import OverlayLayer from "./OverlayLayer";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const text: Overlay = { id: "t1", type: "text", at: { src: "main", t: 0 }, duration: 5, text: "Hello", position: "top" };
const cover: Overlay = { id: "b1", type: "image", at: { src: "main", t: 0 }, duration: 5, path: "a.png", mode: "full" };
const pip: Overlay = { ...cover, id: "p1", mode: "pip", position: "top-right" } as Overlay;

let host: HTMLElement;
let root: Root;
const box = (left: number, top: number, width: number, height: number) => ({ left, top, width, height, right: left + width, bottom: top + height }) as DOMRect;
beforeEach(() => {
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  // a frame of 200 by 400, with every layer 40 by 20 in its middle column near the top
  vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (this: Element) {
    return this.classList.contains("pv-ov") ? box(0, 0, 200, 400) : box(80, 50, 40, 20);
  });
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.restoreAllMocks();
});
const drag = () => ({ layer: null, onLayer: vi.fn(), onPlace: vi.fn() });
const show = (overlays: Overlay[], d?: ReturnType<typeof drag>) =>
  act(() => root.render(<OverlayLayer overlays={overlays} ranges={[[0, 10]]} out={1} frameWidth={200} frameHeight={400} playing={false} drag={d} />));
const at = (type: string, x: number, y: number) =>
  act(() => void host.querySelector("[data-layer]")!.dispatchEvent(new MouseEvent(type, { bubbles: true, clientX: x, clientY: y, button: 0 })));

describe("moving a layer on the video", () => {
  it("follows the pointer and is placed where it is let go", () => {
    const d = drag();
    show([text], d);
    at("pointerdown", 100, 60);
    expect(d.onLayer).toHaveBeenCalledWith("t1");
    at("pointermove", 150, 260);
    const el = host.querySelector<HTMLElement>("[data-layer]")!;
    expect([el.style.left, el.style.top]).toEqual(["75%", "65%"]);
    at("pointerup", 150, 260);
    expect(d.onPlace).toHaveBeenCalledWith("t1", 0.75, 0.65);
  });

  it("only picks it on a click, and snaps to the middle", () => {
    const d = drag();
    show([text], d);
    at("pointerdown", 100, 60);
    at("pointerup", 101, 60);
    expect(d.onPlace).not.toHaveBeenCalled();
    at("pointerdown", 100, 60);
    at("pointermove", 103, 201);
    expect(host.querySelectorAll(".pv-ov-mid")).toHaveLength(2);
    at("pointerup", 103, 201);
    expect(d.onPlace).toHaveBeenCalledWith("t1", 0.5, 0.5);
  });

  it("stays inside the frame", () => {
    const d = drag();
    show([pip], d);
    at("pointerdown", 100, 60);
    at("pointermove", -500, 4000);
    at("pointerup", -500, 4000);
    expect(d.onPlace).toHaveBeenCalledWith("p1", 0, 1);
  });

  it("cannot move a layer that covers the frame, nor any layer outside the editor", () => {
    show([cover], drag());
    expect(host.querySelector("[data-layer]")).toBeNull();
    show([text, pip]);
    expect(host.querySelector("[data-layer], .grab")).toBeNull();
  });
});

describe("where a layer is", () => {
  it("starts from its named place and is kept inside the frame", () => {
    expect(placeOf(text)).toEqual({ x: 0.5, y: 0.15 });
    expect(placeOf(pip).x).toBeGreaterThan(0.7);
    expect(placeOf(putAt(text, 0.12345, 2))).toEqual({ x: 0.123, y: 1 });
  });
});
