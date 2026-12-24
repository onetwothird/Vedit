import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { MODAL_WILDCARD, httpsOrigin, narrowDesktopCsp, vercelCspProblems } from "./csp.mjs";

const APP = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const read = (p) => JSON.parse(readFileSync(resolve(APP, p), "utf-8"));
const ENGINE = "https://ws--vedit-engine-api.modal.run";

describe("desktop CSP", () => {
  const csp = read("src-tauri/tauri.conf.json").app.security.csp;

  it("narrows the Modal wildcard to the one cloud API origin and changes nothing else", () => {
    const out = narrowDesktopCsp(csp, `${ENGINE}/`);
    expect(out).not.toContain(MODAL_WILDCARD);
    expect(out).toContain(`https://*.supabase.co ${ENGINE};`);
    expect(out.replace(ENGINE, MODAL_WILDCARD)).toBe(csp);
  });

  it.each(["http://ws.modal.run", `${ENGINE}/api`, `${ENGINE}?token=x`, "not a url", ""])("refuses %s", (url) => {
    expect(() => narrowDesktopCsp(csp, url)).toThrow(/VITE_CLOUD_URL/);
  });

  it("notices when the wildcard is gone from the base CSP", () => {
    expect(() => narrowDesktopCsp("default-src 'self'", ENGINE)).toThrow(/no longer lists/);
  });
});

describe("vercel.json CSP", () => {
  const vercel = read("vercel.json");
  const filled = JSON.parse(JSON.stringify(vercel).replaceAll("<engine-host>", new URL(ENGINE).host)
    .replaceAll("<r2-account-id>", "acct"));

  it("ships with placeholders, which a Vercel build refuses", () => {
    expect(vercelCspProblems(vercel, ENGINE)[0]).toMatch(/<engine-host>, <r2-account-id>/);
  });

  it("is ready once the placeholders are the engine host and R2 account", () => {
    expect(vercelCspProblems(filled, ENGINE)).toEqual([]);
  });

  it("names a different engine than VITE_ENGINE_URL", () => {
    expect(vercelCspProblems(filled, "https://other.modal.run")).toEqual([
      "connect-src must list https://other.modal.run",
      "connect-src must list wss://other.modal.run",
      "media-src must list https://other.modal.run",
    ]);
  });

  it("builds the SPA from app/ with build:web", () => {
    expect(vercel).toMatchObject({ framework: "vite", buildCommand: "npm run build:web", outputDirectory: "dist" });
    // a missing file in assets/ is a 404, never the page kept for a year under the file's name
    expect(vercel.rewrites).toEqual([{ source: "/((?!assets/).*)", destination: "/index.html" }]);
    expect(read("package.json").scripts["build:web"]).toBe("vite build --mode web");
  });

  it("lets browsers keep the built files, whose names change with their contents", () => {
    expect(vercel.headers[1]).toEqual({
      source: "/assets/(.*)",
      headers: [{ key: "Cache-Control", value: "public, max-age=31536000, immutable" }],
    });
  });

  it("allows Supabase and keeps everything else to the site itself", () => {
    const csp = vercel.headers[0].headers[0].value;
    expect(csp).toContain("https://*.supabase.co");
    expect(csp).toContain("default-src 'self'");
    expect(csp).toContain("frame-ancestors 'none'");
  });
});

describe("httpsOrigin", () => {
  it("keeps only the origin", () => expect(httpsOrigin(`${ENGINE}/`, "X")).toBe(ENGINE));
});
