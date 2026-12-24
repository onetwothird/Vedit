import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { AUTO, findLanguages, isLanguage, LANGUAGES, languageName, systemLanguage } from "./languages";
import { joinWords, wordGap } from "./words";

const python = readFileSync("../scripts/languages.py", "utf8"); // vitest runs in app/

describe("words on one line", () => {
  // the same pairs as tests/test_languages.py
  it.each([
    ["Hello", "world", " "], ["東京に", "行きます", ""], ["你好，", "世界", ""], ["สวัสดี", "ครับ", ""], ["안녕", "하세요", " "],
    ["2026", "年", ""], ["第", "3", ""], ["iPhone", "を", " "], ["مرحبا", "بكم", " "], ["नमस्ते", "दुनिया", " "], ["", "a", ""],
  ])("%s + %s", (a, b, gap) => {
    expect(wordGap(a, b)).toBe(gap);
  });

  it("puts spaces only where the writing has them", () => {
    expect(joinWords(["今日は", "東京に", "行きます。"])).toBe("今日は東京に行きます。");
    expect(joinWords(["Hola", "a", "todos"])).toBe("Hola a todos");
    expect(joinWords([])).toBe("");
  });
});

describe("the language list", () => {
  it("is the engine's list, plus Taglish and detection", () => {
    const codes = python.split('CODES = frozenset("""')[1].split('"""')[0].trim().split(/\s+/);
    expect(LANGUAGES.map((l) => l.code).sort()).toEqual([...codes, "taglish", AUTO].sort());
    expect(LANGUAGES.every((l) => l.name && l.name !== l.code)).toBe(true);
  });

  it("is found by its English name, its own name or without accents", () => {
    expect(findLanguages("span")[0].code).toBe("es");
    expect(findLanguages("espanol")[0].code).toBe("es");
    expect(findLanguages("日本")[0].code).toBe("ja");
    expect(findLanguages("tagalog").map((l) => l.code)).toEqual(expect.arrayContaining(["tl", "taglish"]));
    expect(findLanguages("klingon")).toEqual([]);
    expect(findLanguages(" ")).toBe(LANGUAGES);
  });

  it("starts from this computer's language when Vedit knows it", () => {
    expect(systemLanguage("fil-PH")).toBe("tl");
    expect(systemLanguage("nb-NO")).toBe("no");
    expect(systemLanguage("pt-BR")).toBe("pt");
    expect(systemLanguage("zu-ZA")).toBe("en");
    expect(systemLanguage(undefined)).toBe("en");
    expect(isLanguage("xx")).toBe(false);
    expect(languageName("tl")).toBe("Filipino");
  });
});
