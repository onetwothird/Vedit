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

describe("the two colours that carry meaning", () => {
  it.each([["dark", dark], ["light", light]])("%s: words on the kept yellow are easy to read", (_name, tokens) => {
    expect(ratio(tokens["keep-ink"], tokens.keep)).toBeGreaterThanOrEqual(7);
  });
  it.each([["dark", dark], ["light", light]])("%s: the edge of a kept part stands out from the panel (3:1)", (_name, tokens) => {
    expect(ratio(tokens["keep-edge"], tokens.panel)).toBeGreaterThanOrEqual(3);
  });
  it.each([["dark", dark], ["light", light]])("%s: the cut red and error text stand out from the panel", (_name, tokens) => {
    expect(ratio(tokens.cut, tokens.panel)).toBeGreaterThanOrEqual(3);
    expect(ratio(tokens.danger, tokens.panel)).toBeGreaterThanOrEqual(4.5);
  });
  it.each([["dark", dark], ["light", light]])("%s: button text is readable on the button", (_name, tokens) => {
    expect(ratio(tokens["accent-ink"], tokens.accent)).toBeGreaterThanOrEqual(7);
  });
  it("keeps a visible focus ring", () => {
    expect(css).toMatch(/:focus-visible[^}]*outline:\s*2px solid var\(--accent\)/s);
  });
});

function files(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((d) =>
    d.isDirectory() ? files(`${dir}/${d.name}`) : /\.(css|tsx|ts)$/.test(d.name) && !/\.test\./.test(d.name) ? [`${dir}/${d.name}`] : []);
}

describe("retired looks stay retired", () => {
  it("no green accent and no pixel font anywhere", () => {
    const bad = files("src").filter((f) => /4ade80|Geist ?Pixel|--pixel/i.test(readFileSync(f, "utf8")));
    expect(bad).toEqual([]);
  });
});

describe("always-dark surfaces keep a light accent in the light theme", () => {
  it(".viewer uses the kept yellow, so its time, crop frame and focus rings stay visible on black", () => {
    expect(css).toMatch(/\.viewer\s*\{[^}]*--accent:\s*var\(--keep\)/);
    expect(ratio(light.keep, "#000000")).toBeGreaterThanOrEqual(7);
  });
  it("the installed-model glyph (on black) uses the light accent in both themes", () => {
    expect(readFileSync("src/settings.css", "utf8")).toMatch(/\.model-row\.installed \.model-glyph\s*\{[^}]*fill:\s*#f4f4f5/);
  });
});
