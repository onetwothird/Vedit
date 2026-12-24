// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { EngineError, type Job, type Project } from "../engine/types";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const project: Project = {
  id: "p1", type: "clip", source: "C:/v/talk.mp4", language: "en", platform: "reels", created: "2026-11-22T00:00:00Z",
  clips: [{ highlight: { id: "h01", start: 0, end: 30, w0: 0, w1: 1, score: 90, title: "Clip one", features: {} }, kept: true, edl_file: "x" }],
  settings: {}, last_job: null,
};
const exportJob = (id: string, state: Job["state"]): Job => ({
  id, project_id: "p1", kind: "export", state, stage: "render 1/1", pct: 0, message: "", error: null, result: null,
});

const fake = vi.hoisted(() => ({ getProject: vi.fn(), activeJobs: vi.fn(), cancelJob: vi.fn(), exportClips: vi.fn(), getJob: vi.fn(), projectExports: vi.fn(),
  clip: vi.fn(), transcript: vi.fn(), patchClip: vi.fn() }));
vi.mock("../engine/client", () => ({
  engine: fake, isTauri: () => false, isMock: () => true, fetchEngineInfo: vi.fn(), onJobResult: () => () => undefined,
}));

import { jobStore } from "../engine/events";
import Export from "./Export";
import { useClipStore } from "../edit/edlStore";

let host: HTMLElement;
let root: Root;
const flush = () => act(async () => { await new Promise((r) => setTimeout(r, 0)); });
const button = (re: RegExp) => [...host.querySelectorAll("button")].find((b) => re.test(b.textContent ?? ""))!;

beforeEach(async () => {
  Object.values(fake).forEach((f) => f.mockReset());
  fake.getProject.mockResolvedValue(project);
  fake.cancelJob.mockResolvedValue({});
  fake.activeJobs.mockResolvedValue([]);
  fake.projectExports.mockResolvedValue([]);
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  await act(async () => {
    root.render(
      <MemoryRouter initialEntries={["/p/p1/export"]}>
        <Routes><Route path="/p/:id/export" element={<Export />} /></Routes>
      </MemoryRouter>,
    );
  });
  await flush();
});
afterEach(() => {
  for (const j of jobStore.getJobs().values()) jobStore.upsert({ ...j, state: "cancelled" }); // the store outlives a test
  act(() => root.unmount());
  host.remove();
});

describe("Export after a reload", () => {
  it("waits for queued jobs the live events never delivered, and Cancel stops all of them", async () => {
    // the job store is empty (fresh page); the engine still has two exports of this project queued
    fake.activeJobs.mockResolvedValue([exportJob("a", "running"), exportJob("b", "queued")]);
    // remount to run the load effect with the engine now reporting the jobs
    act(() => root.unmount());
    root = createRoot(host);
    await act(async () => {
      root.render(
        <MemoryRouter initialEntries={["/p/p1/export"]}>
          <Routes><Route path="/p/:id/export" element={<Export />} /></Routes>
        </MemoryRouter>,
      );
    });
    await flush();
    expect(host.textContent).toContain("An export of this video is still running.");
    expect((button(/^Export \d+ clips?$/) as HTMLButtonElement).disabled).toBe(true);

    await act(async () => { button(/Cancel export/).click(); });
    await flush();
    expect(fake.cancelJob.mock.calls.map((c) => c[0]).sort()).toEqual(["a", "b"]);
  });

  it("cancels a job that only the engine knew about when Cancel is pressed", async () => {
    fake.activeJobs.mockResolvedValueOnce([exportJob("c", "running")]); // what the load saw
    act(() => root.unmount());
    root = createRoot(host);
    await act(async () => {
      root.render(
        <MemoryRouter initialEntries={["/p/p1/export"]}>
          <Routes><Route path="/p/:id/export" element={<Export />} /></Routes>
        </MemoryRouter>,
      );
    });
    await flush();
    fake.activeJobs.mockResolvedValue([exportJob("c", "running"), exportJob("late", "queued")]); // queued since
    await act(async () => { button(/Cancel export/).click(); });
    await flush();
    expect(fake.cancelJob.mock.calls.map((c) => c[0]).sort()).toEqual(["c", "late"]);
  });
});

describe("Export actions", () => {
  it("shows the server's own reason when an export is refused", async () => {
    fake.exportClips.mockRejectedValue(new EngineError(400, "bad_request", "You have 0 min left this month"));
    await act(async () => { button(/^Export 1 clip$/).click(); });
    await flush();
    expect(host.querySelector("[role=alert]")?.textContent).toBe("You have 0 min left this month");
    expect(host.textContent).toContain("0 exported, 1 failed");
  });

  it("a press on Cancel that lands after the last clip finished keeps the results on screen", async () => {
    fake.exportClips.mockResolvedValue(exportJob("only", "running"));
    await act(async () => { button(/^Export 1 clip$/).click(); });
    await flush();
    const cancel = button(/^Cancel export$/);
    await act(async () => { jobStore.upsert({ ...exportJob("only", "done"), result: { renders: [], files: [] } }); });
    await act(async () => { cancel.click(); }); // the button the person was pressing
    await flush();
    expect(host.textContent).toContain("1 clip exported");
  });
});

describe("Export right after an edit", () => {
  const edit = async (answer: Promise<unknown>) => {
    fake.clip.mockResolvedValue({ edl: { clips: [{ src: "main", words: [0, 9] }] }, kept_ranges: [], captions: { events: [] } });
    fake.transcript.mockResolvedValue(null);
    fake.patchClip.mockReturnValue(answer);
    await act(async () => { await useClipStore.getState().load("p1", `h${Math.random()}`); });
    await act(async () => { useClipStore.getState().apply({ op: "cut", w0: 0, w1: 1 }); });
  };

  it("waits until the edit is saved, so the file has it", async () => {
    let saved!: (v: unknown) => void;
    await edit(new Promise((r) => (saved = r)));
    fake.exportClips.mockResolvedValue(exportJob("after", "running"));
    await act(async () => { button(/^Export 1 clip$/).click(); });
    await flush();
    expect(fake.exportClips).not.toHaveBeenCalled();
    await act(async () => { saved({ edl: { clips: [{ src: "main", words: [2, 9] }] }, kept_ranges: [], captions: { events: [] } }); });
    await flush();
    expect(fake.exportClips).toHaveBeenCalledTimes(1);
  });

  it("does not export when the edit could not be saved, and says so", async () => {
    let refuse!: (e: Error) => void;
    await edit(new Promise((_, j) => (refuse = j)));
    fake.exportClips.mockResolvedValue(exportJob("without", "running"));
    await act(async () => { button(/^Export 1 clip$/).click(); });
    await act(async () => { refuse(new Error("no connection")); });
    await flush();
    expect(fake.exportClips).not.toHaveBeenCalled();
    expect(host.textContent).toContain("Your last changes to a clip were not saved: no connection");
    await act(async () => { button(/^Export 1 clip$/).click(); }); // told once: the person's choice now
    await flush();
    expect(fake.exportClips).toHaveBeenCalledTimes(1);
    act(() => useClipStore.getState().dismissLost());
  });
});

describe("Finished exports on the website", () => {
  const file = (sig: number) => ({ name: "01 Clip one.mp4", url: `https://files.test/01.mp4?sig=${sig}` });
  const open = async () => {
    vi.stubEnv("VITE_FLAVOR", "web");
    act(() => root.unmount());
    root = createRoot(host);
    await act(async () => {
      root.render(
        <MemoryRouter initialEntries={["/p/p1/export"]}>
          <Routes><Route path="/p/:id/export" element={<Export />} /></Routes>
        </MemoryRouter>,
      );
    });
    await flush();
  };
  afterEach(() => vi.unstubAllEnvs());

  it("lists what is still stored when Export is opened again, and reads it afresh when a job ends", async () => {
    fake.projectExports.mockResolvedValueOnce([file(1)]).mockResolvedValue([file(2)]);
    fake.activeJobs.mockResolvedValue([exportJob("old", "running")]);
    await open();
    const link = () => host.querySelector<HTMLAnchorElement>("a[download]")!;
    expect(host.textContent).toContain("Finished exports");
    expect(host.textContent).toContain("7 days");
    expect(link().href).toContain("sig=1");
    await act(async () => { jobStore.upsert(exportJob("old", "done")); });
    await flush();
    expect(link().href).toContain("sig=2");
  });

  it("says so when the list cannot be read, and Try again reads it", async () => {
    fake.projectExports.mockRejectedValueOnce(new Error("offline")).mockResolvedValue([file(1)]);
    await open();
    expect(host.textContent).toContain("Could not load your finished exports.");
    await act(async () => { button(/^Try again$/).click(); });
    await flush();
    expect(host.querySelector("a[download]")).not.toBeNull();
  });
});
