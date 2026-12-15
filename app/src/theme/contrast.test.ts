import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const css = readFileSync("src/theme/tokens.css", "utf8");

function block(selector: RegExp): Record<string, string> {
  const m = css.match(selector);
  if (!m) throw new Error("block not found");
  const out: Record<string, string> = {};
  for (const d of m[1].matchAll(/--([\w-]+):\s*(#[0-9a-fA-F]{3,8})\s*;/g)) out[d[1]] = d[2];
  return out;
}

function rgb(hex: string): [number, number, number] {
  let h = hex.slice(1);
  if (h.length === 3) h = [...h].map((c) => c + c).join("");
  return [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16)) as [number, number, number];
}

function luminance(hex: string): number {
  const [r, g, b] = rgb(hex).map((v) => {
    const c = v / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function ratio(a: string, b: string): number {
  const [x, y] = [luminance(a), luminance(b)];
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
}

const dark = block(/:root\s*\{([^}]*)\}/);
const light = { ...dark, ...block(/html\.light\s*\{([^}]*)\}/) };

describe.each([
  ["dark", dark],
  ["light", light],
])("%s theme text contrast (WCAG AA)", (_name, tokens) => {
  for (const fg of ["ink", "body", "muted"]) {
    for (const bg of ["page", "panel", "bg"]) {
      it(`--${fg} on --${bg} is at least 4.5:1`, () => {
        expect(ratio(tokens[fg], tokens[bg])).toBeGreaterThanOrEqual(4.5);
      });
    }
  }
});

describe("Bryl dark tokens (no accent colour)", () => {
  it("uses the spec's dark palette", () => {
    expect(dark.bg.toLowerCase()).toBe("#0c0c0f");
    expect(dark.panel.toLowerCase()).toBe("#18181b");
    expect(dark.ink.toLowerCase()).toBe("#f4f4f5");
    expect(dark.body.toLowerCase()).toBe("#a0a0a8");
    expect(dark.muted.toLowerCase()).toBe("#8a8a92");
  });
  it("dark accent is ink and its text is readable on it", () => {
    expect(dark.accent.toLowerCase()).toBe("#f4f4f5");
    expect(ratio(dark["accent-ink"], dark.accent)).toBeGreaterThanOrEqual(7);
  });
  it("keeps a visible focus ring", () => {
    expect(css).toMatch(/:focus-visible[^}]*outline:\s*2px solid var\(--accent\)/s);
  });
});

/* The only places the old green may stay: the sample-caption art that shows how an exported
   caption looks (a highlighted word). Everything else is interface and follows the theme. */
const GREEN_OK = ["screens/home/home.css"];

function files(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((d) =>
    d.isDirectory() ? files(`${dir}/${d.name}`) : /\.(css|tsx|ts)$/.test(d.name) && !/\.test\./.test(d.name) ? [`${dir}/${d.name}`] : []);
}

describe("no leftover green in the interface", () => {
  it("only the caption art uses #4ade80", () => {
    const bad = files("src").filter((f) => !GREEN_OK.some((ok) => f.endsWith(ok)) && /4ade80/i.test(readFileSync(f, "utf8")));
    expect(bad).toEqual([]);
  });
});

describe("always-dark surfaces keep a light accent in the light theme", () => {
  it(".viewer pins the light accent so its timecode, marks and focus rings stay visible", () => {
    expect(css).toMatch(/\.viewer\s*\{[^}]*--accent:\s*#f4f4f5/);
    expect(css).toMatch(/\.viewer\s*\{[^}]*--accent-ink:\s*#0c0c0f/);
  });
  it("the installed-model glyph (on black) uses the light accent in both themes", () => {
    expect(readFileSync("src/settings.css", "utf8")).toMatch(/\.model-row\.installed \.model-glyph\s*\{[^}]*fill:\s*#f4f4f5/);
  });
});
