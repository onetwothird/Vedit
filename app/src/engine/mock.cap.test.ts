import { afterEach, expect, it, vi } from "vitest";
import { createMockEngine } from "./mock";

afterEach(() => vi.unstubAllEnvs());
const body = (hid: string) => ({ clips: [hid], formats: ["9:16" as const] }) as Parameters<ReturnType<typeof createMockEngine>["exportClips"]>[1];

it("the mock cloud refuses a third job as the real one does; the desktop mock takes any number", async () => {
  vi.stubEnv("VITE_FLAVOR", "web");
  const web = createMockEngine({ tickMs: 10_000 });
  await web.exportClips("mock-1", body("h01"));
  const second = await web.exportClips("mock-1", body("h02"));
  await expect(web.exportClips("mock-1", body("h03"))).rejects.toMatchObject({ status: 409, message: "You already have 2 jobs running; wait for one to finish" });
  await web.cancelJob(second.id);
  await web.exportClips("mock-1", body("h03"));
  vi.stubEnv("VITE_FLAVOR", "");
  const desktop = createMockEngine({ tickMs: 10_000 });
  for (const h of ["h01", "h02", "h03", "h04"]) await desktop.exportClips("mock-1", body(h));
});
