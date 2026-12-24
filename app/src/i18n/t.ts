import { isWeb } from "../engine/flavor";
import en from "./en.json";

const strings: Record<string, string> = en;

export function t(key: string, vars?: Record<string, string | number>): string {
  const raw = strings[key];
  if (raw === undefined) {
    if (import.meta.env.DEV) console.warn(`[i18n] missing key: ${key}`);
    return key;
  }
  if (!vars) return raw;
  return raw.replace(/\{(\w+)\}/g, (m, name: string) =>
    name in vars ? String(vars[name]) : m,
  );
}

/** The website's own words where a text has them (`key.web`), else the shared ones. */
export function tw(key: string, vars?: Record<string, string | number>): string {
  return t(isWeb() && `${key}.web` in strings ? `${key}.web` : key, vars);
}
