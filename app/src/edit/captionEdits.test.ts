import { describe, expect, it } from "vitest";
import { cleared, editAt, textOf, typedOver, widen, wordBeside, type CaptionEdit } from "./captionEdits";

const words = "so I use cloud code and cloud every day".split(" ").map((text) => ({ text }));
const type = (lo: number, hi: number, text: string, edits: CaptionEdit[] = [], fixes?: Record<string, string>) => typedOver(words, edits, fixes, lo, hi, text);

describe("typing over what was heard", () => {
  it("corrects one word where it was typed", () => {
    expect(type(3, 3, "Claude")).toEqual([{ words: [3, 3], text: "Claude" }]);
    expect(textOf(words, type(3, 3, "Claude"), undefined, 2, 6)).toBe("use Claude code and cloud");
  });

  it("keeps each word on its own moment when as many are typed, and only the changed ones are corrections", () => {
    expect(type(2, 4, "use Claude Code")).toEqual([{ words: [3, 3], text: "Claude" }, { words: [4, 4], text: "Code" }]);
  });

  it("makes one phrase of more or fewer words", () => {
    expect(type(3, 4, " Claude   Code\nitself ")).toEqual([{ words: [3, 4], text: "Claude Code itself" }]);
    expect(type(3, 4, "Claude")).toEqual([{ words: [3, 4], text: "Claude" }]);
  });

  it("hides the words when nothing is typed", () => {
    expect(type(3, 4, "  ")).toEqual([{ words: [3, 4], text: "" }]);
    expect(textOf(words, type(3, 4, ""), undefined, 2, 5)).toBe("use and");
  });

  it("needs no correction for what was heard, or for a spelling fixed everywhere", () => {
    const edits = type(3, 4, "Claude Code itself");
    expect(type(3, 4, "cloud code", edits)).toEqual([]);
    expect(type(3, 4, "Claude code", [], { cloud: "Claude" })).toEqual([]);
  });

  it("takes in the whole of a phrase it touches", () => {
    const edits = type(3, 5, "Claude Code itself and also");
    expect(widen(edits, 5, 6)).toEqual([3, 6]);
    expect(type(5, 6, "Claude everywhere", edits)).toEqual([{ words: [3, 6], text: "Claude everywhere" }]);
    expect(cleared(edits, 4, 4)).toEqual([]);
  });

  it("keeps the corrections in order and leaves other videos' alone", () => {
    const other: CaptionEdit = { src: "cam2", words: [3, 3], text: "x" };
    const edits = typedOver(words, [other], undefined, 6, 6, "Claude");
    expect(typedOver(words, edits, undefined, 0, 0, "Then").map((e) => e.words[0])).toEqual([0, 3, 6]);
    expect(editAt([other], 3)).toBeUndefined();
  });

  it("reads writing without spaces as one line", () => {
    const ja = ["これは", "新しい", "電話"].map((text) => ({ text }));
    expect(typedOver(ja, [], undefined, 1, 2, "新しい電話")).toEqual([]);
    expect(textOf(ja, typedOver(ja, [], undefined, 2, 2, "携帯"), undefined, 0, 2)).toBe("これは新しい携帯");
  });

  it("steps over a phrase as one word", () => {
    const edits = type(3, 5, "Claude Code itself and also");
    expect(wordBeside(edits, 2, 1, 0, 8)).toBe(3);
    expect(wordBeside(edits, 3, 1, 0, 8)).toBe(6);
    expect(wordBeside(edits, 6, -1, 0, 8)).toBe(3);
    expect(wordBeside(edits, 8, 1, 0, 8)).toBe(8);
    expect(wordBeside(edits, 0, -1, 0, 8)).toBe(0);
  });
});
