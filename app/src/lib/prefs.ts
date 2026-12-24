// Defaults that the Settings screen writes to localStorage; Import only reads them.

import type { Language, Platform } from "../engine/types";
import { isLanguage, systemLanguage } from "./languages";

const PLATFORMS: Platform[] = ["reels", "shorts", "tiktok"];
export type AiProvider = "anthropic" | "openai";

function read(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

export function getLanguage(): Language {
  const v = read("vedit.language");
  return isLanguage(v) ? v : systemLanguage();
}

export function getPlatform(): Platform {
  const v = read("vedit.platform");
  return PLATFORMS.find((p) => p === v) ?? "reels";
}

export function getAiProvider(): AiProvider | null {
  const v = read("vedit.ai.provider");
  return v === "anthropic" || v === "openai" ? v : null;
}

/** The preview's safe-zone guide: off until the person turns it on. */
export function getSafeZone(): boolean {
  return read("vedit.safezone") === "1";
}

export function setSafeZone(on: boolean): void {
  try {
    localStorage.setItem("vedit.safezone", on ? "1" : "0");
  } catch {
    /* private mode: the toggle still works for this session */
  }
}

/** Guided tours: each screen plays a short tour the first time it is opened. On unless the person turned it off (and
    off under the test runner, which has no one to watch). */
export function getTours(): boolean {
  const v = read("vedit.tours");
  if (v === "on") return true;
  if (v === "off") return false;
  return !import.meta.env.VITEST;
}

export function setTours(on: boolean): void {
  write("vedit.tours", on ? "on" : "off");
}

/** Make every screen's tour play again the next time it is opened. */
export function resetTours(): void {
  try {
    for (const k of Object.keys(localStorage)) if (k.startsWith("vedit.tour.")) localStorage.removeItem(k);
  } catch {
    /* nothing stored we can reach */
  }
}

function write(key: string, value: string): void {
  try {
    localStorage.setItem(key, value);
  } catch {
    // storage unavailable: the choice lasts until the app closes
  }
}

export const setLanguage = (v: Language): void => write("vedit.language", v);

const RECENT = 5;

/** The languages the picker shows first: the ones picked lately, and until there are some, the ones Vedit began with. */
export function getRecentLanguages(): Language[] {
  let picked: unknown = [];
  try {
    picked = JSON.parse(read("vedit.languages.recent") ?? "[]");
  } catch {
    /* damaged: start over */
  }
  const list = (Array.isArray(picked) ? picked : []).filter(isLanguage);
  return [...new Set([...list, getLanguage(), "en", "tl", "taglish"])].slice(0, RECENT);
}

export function rememberLanguage(v: Language): void {
  write("vedit.languages.recent", JSON.stringify([v, ...getRecentLanguages().filter((l) => l !== v)].slice(0, RECENT)));
}
export const setPlatform = (v: Platform): void => write("vedit.platform", v);
export const setAiProvider = (v: AiProvider): void => write("vedit.ai.provider", v);

/** The rest of Settings, in localStorage["vedit.settings"]. The AI key is never here (Credential Manager). */
export interface Settings {
  outputMode: "next" | "folder";
  outputFolder: string;
}

const DEFAULT_SETTINGS: Settings = { outputMode: "next", outputFolder: "" };

export function getSettings(): Settings {
  try {
    const raw = JSON.parse(read("vedit.settings") ?? "{}") as Partial<Settings>;
    const folder = typeof raw.outputFolder === "string" ? raw.outputFolder : "";
    return { outputMode: raw.outputMode === "folder" && folder ? "folder" : "next", outputFolder: folder };
  } catch {
    return DEFAULT_SETTINGS;
  }
}

export function saveSettings(s: Settings): void {
  write("vedit.settings", JSON.stringify(s));
}
