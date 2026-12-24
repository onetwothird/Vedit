// @vitest-environment node
import { mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import { build } from "vite";
import { afterAll, describe, expect, it } from "vitest";

// Real builds, listed. public/mock and screens/home/*-local.* can hold footage that is only on one person's computer
// and must never be published.

const root = join(__dirname, "..");
const scratch = mkdtempSync(join(tmpdir(), "vedit-build-"));
afterAll(() => rmSync(scratch, { recursive: true, force: true }));

async function builtFiles(mode: string): Promise<string[]> {
  const outDir = join(scratch, mode);
  // the test runner's NODE_ENV and an empty env folder: the files do not depend on anybody's .env
  await build({ root, configFile: join(root, "vite.config.ts"), mode, envDir: mode === "mock" ? root : scratch, logLevel: "error", build: { outDir, emptyOutDir: true, minify: false } });
  return readdirSync(outDir, { recursive: true, withFileTypes: true })
    .filter((f) => f.isFile())
    .map((f) => relative(outDir, join(f.parentPath, f.name)).replaceAll("\\", "/"));
}

describe("what a build publishes", () => {
  it.each([["the website", "web"], ["the desktop app", "production"]])("%s has no mock or local-only media", async (_name, mode) => {
    const files = await builtFiles(mode);
    expect(files).toEqual(expect.arrayContaining(["index.html", "favicon.svg", "theme-init.js"]));
    expect(files.filter((f) => /(^|\/)mock\//.test(f) || /-local[.-]/.test(f))).toEqual([]);
  }, 120_000);

  it("the mock build keeps its sample media", async () => {
    expect(await builtFiles("mock")).toEqual(expect.arrayContaining(["mock/filmstrip.jpg", "mock/sample.mp4", "theme-init.js"]));
  }, 120_000);
});
