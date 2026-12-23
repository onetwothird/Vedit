// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { EngineError, type ExportBody, type Job } from "../engine/types";

const fake = vi.hoisted(() => ({ exportClips: vi.fn(), cancelJob: vi.fn(), getJob: vi.fn() }));
vi.mock("../engine/client", () => ({
  engine: fake, isTauri: () => false, isMock: () => true, fetchEngineInfo: vi.fn(), onJobResult: () => () => undefined,
}));

import { jobStore } from "../engine/events";
import { SLOT_RETRY_MS, clearExports, dropWaiting, retryExport, rowState, startExports, useExportQueue } from "./exportQueue";

let n = 0;
const made: Job[] = [];
const job = (state: Job["state"] = "queued"): Job =>
  ({ id: `j${++n}`, project_id: "p", kind: "export", state, stage: "", pct: 0, message: "", error: null, result: null });
const finish = (j: Job, state: Job["state"] = "done") => jobStore.upsert({ ...j, state });
const clips = (count: number) => Array.from({ length: count }, (_, i) => ({
  hid: `h${i + 1}`, title: `Clip ${i + 1}`, number: i + 1, body: { clips: [`h${i + 1}`], formats: ["9:16"] } as unknown as ExportBody,
}));
const states = () => (useExportQueue.getState().queues.p ?? []).map((r) => rowState(r, jobStore.getJob(r.jobId)));
const settle = () => new Promise((r) => setTimeout(r, 0));
const asked = () => !window.dispatchEvent(new Event("beforeunload", { cancelable: true }));

beforeEach(() => {
  made.length = 0;
  fake.cancelJob.mockReset().mockResolvedValue({});
  fake.exportClips.mockReset().mockImplementation(async () => {
    const j = job();
    made.push(j);
    return j;
  });
});
afterEach(() => {
  dropWaiting("p");
  clearExports("p");
  made.forEach((j) => finish(j, "cancelled"));
  vi.useRealTimers();
});

describe("export queue", () => {
  it("keeps at most two clips with the cloud and sends the next when one finishes", async () => {
    startExports("p", clips(4), 2);
    await settle();
    expect(fake.exportClips).toHaveBeenCalledTimes(2);
    finish(made[0]);
    await settle();
    expect(fake.exportClips).toHaveBeenCalledTimes(3);
    finish(made[1], "failed"); // a failed clip frees its place too
    await settle();
    expect(fake.exportClips.mock.calls.map((c) => c[1].clips[0])).toEqual(["h1", "h2", "h3", "h4"]);
  });

  it("hands the desktop engine every clip at once", async () => {
    startExports("p", clips(5));
    await settle();
    expect(fake.exportClips).toHaveBeenCalledTimes(5);
  });

  it("waits when other work holds the slots, then tries again by itself", async () => {
    vi.useFakeTimers();
    fake.exportClips.mockRejectedValueOnce(new EngineError(409, "bad_request", "You already have 2 jobs running; wait for one to finish"));
    startExports("p", clips(1), 2);
    await vi.advanceTimersByTimeAsync(0);
    expect(states()).toEqual(["queued"]);
    await vi.advanceTimersByTimeAsync(SLOT_RETRY_MS);
    expect(fake.exportClips).toHaveBeenCalledTimes(2);
    expect(useExportQueue.getState().queues.p[0].jobId).toBe(made[0].id);
  });

  it("keeps the server's reason for a clip it refuses, and still sends the others", async () => {
    fake.exportClips.mockRejectedValueOnce(new EngineError(400, "bad_request", "You have 1 min left this month"));
    startExports("p", clips(2), 2);
    await settle();
    expect(states()).toEqual(["failed", "queued"]);
    expect(useExportQueue.getState().queues.p[0].error).toBe("You have 1 min left this month");
  });

  it("Cancel stops the clips not sent yet, and the one on its way", async () => {
    let answer!: (j: Job) => void;
    fake.exportClips.mockImplementationOnce(() => new Promise<Job>((r) => (answer = r)));
    startExports("p", clips(3), 2);
    dropWaiting("p");
    const j = job();
    made.push(j);
    answer(j);
    await settle();
    expect(fake.exportClips).toHaveBeenCalledTimes(1);
    expect(fake.cancelJob).toHaveBeenCalledWith(j.id);
    expect(states().slice(1)).toEqual(["cancelled", "cancelled"]);
  });

  it("a retry runs only that clip, once, with its own number", async () => {
    startExports("p", clips(2), 2);
    await settle();
    finish(made[0], "failed");
    finish(made[1]);
    retryExport("p", "h1");
    retryExport("p", "h1");
    await settle();
    expect(fake.exportClips).toHaveBeenCalledTimes(3);
    expect(fake.exportClips.mock.calls[2][1].clips).toEqual(["h1"]);
  });

  it("the browser asks before leaving only while clips are still waiting to be sent", async () => {
    startExports("p", clips(3), 2);
    await settle();
    expect(asked()).toBe(true);
    finish(made[0]);
    await settle();
    expect(asked()).toBe(false);
  });
});
