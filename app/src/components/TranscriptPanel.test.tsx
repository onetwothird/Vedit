// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import TranscriptPanel, { type TranscriptPanelProps } from "./TranscriptPanel";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const words = "I use cloud code and cloud daily".split(" ").map((text, i) => ({ text, start: i, end: i + 0.9 }));
let host: HTMLElement;
let root: Root;
beforeEach(() => {
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

function show(over: Partial<TranscriptPanelProps> = {}) {
  const p: TranscriptPanelProps = {
    words, w0: 0, w1: 6, kept: new Set([0, 1, 2, 3, 4, 5, 6]), ranges: [[0, 6.9]], replace: {}, edits: [], now: null, active: true,
    onCut: vi.fn(), onRestore: vi.fn(), onFix: vi.fn(), onText: vi.fn(), onPlayFrom: vi.fn(), onTogglePlay: vi.fn(), ...over,
  };
  act(() => root.render(<TranscriptPanel {...p} />));
  return p;
}
const word = (w: number) => host.querySelector<HTMLButtonElement>(`[data-w="${w}"]`)!;
const button = (name: string) => [...host.querySelectorAll("button")].find((b) => b.textContent!.startsWith(name));
const pick = (a: number, b = a) => {
  act(() => word(a).click());
  if (b !== a) act(() => void word(b).dispatchEvent(new MouseEvent("click", { bubbles: true, shiftKey: true })));
};
const type = (text: string) => {
  const field = host.querySelector("textarea")!;
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(field, text);
    field.dispatchEvent(new Event("input", { bubbles: true }));
  });
  return field;
};
const key = (el: Element, k: string) => act(() => void el.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true })));

describe("the words of a clip", () => {
  it("retypes several words as any number of words", () => {
    const p = show();
    pick(2, 3);
    act(() => button("Edit text")!.click());
    expect(host.querySelector("textarea")!.value).toBe("cloud code");
    key(type("Claude Code itself"), "Enter");
    expect(p.onText).toHaveBeenCalledWith([{ words: [2, 3], text: "Claude Code itself" }]);
    expect(p.onFix).not.toHaveBeenCalled();
  });

  it("corrects just this word, or every one like it", () => {
    let p = show();
    pick(2);
    act(() => button("Edit text")!.click());
    key(type("Claude"), "Enter");
    expect(p.onText).toHaveBeenCalledWith([{ words: [2, 2], text: "Claude" }]);

    p = show();
    pick(2);
    act(() => button("Edit text")!.click());
    expect(host.textContent).toContain("Change all 2 in this clip");
    act(() => host.querySelector<HTMLInputElement>("input[type=checkbox]")!.click());
    key(type("Claude"), "Enter");
    expect(p.onFix).toHaveBeenCalledWith("cloud", "Claude");
    expect(p.onText).not.toHaveBeenCalled();
  });

  it("hides words from the captions and shows them again", () => {
    let p = show();
    pick(4);
    act(() => button("Hide from captions")!.click());
    expect(p.onText).toHaveBeenCalledWith([{ words: [4, 4], text: "" }]);

    p = show({ edits: [{ words: [4, 4], text: "" }] });
    expect(word(4).classList.contains("off")).toBe(true);
    expect(word(4).textContent).toBe("and (hidden from captions)");
    pick(4);
    expect(button("Hide from captions")).toBeUndefined();
    act(() => button("Use what was heard")!.click());
    expect(p.onText).toHaveBeenCalledWith([]);
  });

  it("shows a retyped phrase as one, picks it whole and cuts all of it", () => {
    const p = show({ edits: [{ words: [2, 3], text: "Claude Code itself" }] });
    expect(word(2).textContent).toBe("Claude Code itself");
    expect(word(3)).toBeNull();
    key(word(1), "ArrowRight");
    pick(2);
    act(() => button("Cut 2 words")!.click());
    expect(p.onCut).toHaveBeenCalledWith(2, 3);
  });

  it("leaves everything as it was on Escape, and when nothing changed", () => {
    const p = show();
    pick(2);
    act(() => button("Edit text")!.click());
    key(type("Zzz"), "Escape");
    expect(host.querySelector("textarea")).toBeNull();
    pick(2);
    act(() => button("Edit text")!.click());
    key(host.querySelector("textarea")!, "Enter");
    expect(p.onText).not.toHaveBeenCalled();
  });

  it("does not take the Enter of a Japanese or Chinese keyboard for Save", () => {
    const p = show();
    pick(2);
    act(() => button("Edit text")!.click());
    const field = type("クラウド");
    act(() => void field.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, isComposing: true })));
    expect(p.onText).not.toHaveBeenCalled();
    expect(host.querySelector("textarea")).not.toBeNull();
  });

  it("only corrects the captions of a clip cut on its timeline", () => {
    const p = show({ textOnly: true, kept: new Set([0, 1, 4, 5]) });
    expect([...host.querySelectorAll("[data-w]")].map((e) => (e as HTMLElement).dataset.w)).toEqual(["0", "1", "4", "5"]);
    key(word(1), "ArrowRight");
    pick(1);
    expect(button("Cut word")).toBeUndefined();
    expect(button("Edit text")).toBeDefined();
    key(word(1), "Delete");
    expect(p.onCut).not.toHaveBeenCalled();
    expect(host.querySelector(".ed-foot")).toBeNull();
  });
});
