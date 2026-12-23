// The export queue: one job per clip, so each clip has its own progress, failure and retry.
//
// The desktop engine runs its jobs one after another, so every clip is handed over at once. The cloud lets an account
// have only a few jobs at a time and refuses more, so there the clips wait here until a slot is free. The queue lives
// outside the Export screen: on the website it keeps sending clips while the person is on another screen, and only a
// reload or closing the tab ends it (the browser asks first, see the beforeunload guard below).

import { create } from "zustand";
import { engine } from "../engine/client";
import { jobStore } from "../engine/events";
import { EngineError, type ExportBody, type Job } from "../engine/types";
import { holdPage } from "./unload";

/** How many jobs the cloud runs for one account at a time (MAX_ACTIVE_JOBS in scripts/cloud_projects.py). */
export const CLOUD_ACTIVE_JOBS = 2;
/** The cloud said the slots are taken by other work (another project, a batch): ask again after this long. */
export const SLOT_RETRY_MS = 5000;

export interface ExportRow {
  hid: string;
  title: string;
  number: number; // the "NN" of its file name, kept on a retry
  body: ExportBody;
  waiting: boolean; // not sent yet
  sending: boolean; // its request is on the way
  cancelled: boolean; // cancelled before it was sent
  jobId?: string;
  sentAt: number; // when the job was accepted: its download links are younger than this
  error?: string; // why it could not be started; "" when there is nothing to say
}

const ACTIVE: Job["state"][] = ["queued", "running"];

export const useExportQueue = create<{ queues: Readonly<Record<string, ExportRow[]>> }>(() => ({ queues: {} }));

const rowsOf = (pid: string): ExportRow[] => useExportQueue.getState().queues[pid] ?? [];
const limits = new Map<string, number>();
const pumping = new Set<string>();
const held = new Map<string, number>(); // refused for want of a slot: do not ask again before this time
let timer: ReturnType<typeof setTimeout> | undefined;
let unwatch: (() => void) | null = null;
let running = 0;
let release: (() => void) | null = null;

function setRows(pid: string, rows: ExportRow[] | null): void {
  useExportQueue.setState(({ queues }) => {
    const { [pid]: _, ...rest } = queues;
    return { queues: rows ? { ...rest, [pid]: rows } : rest };
  });
  watch();
}
const patch = (pid: string, hid: string, change: Partial<ExportRow>): void =>
  setRows(pid, rowsOf(pid).map((r) => (r.hid === hid ? { ...r, ...change } : r)));

/** What a row shows. A retry on its way keeps showing the failure it is retrying. */
export function rowState(row: ExportRow, job: Job | undefined): Job["state"] {
  if (row.waiting) return "queued";
  if (row.cancelled) return "cancelled";
  if (row.error !== undefined) return "failed";
  return row.jobId ? job?.state ?? "queued" : "queued";
}

const active = (r: ExportRow): boolean => r.sending || (!!r.jobId && ACTIVE.includes(rowState(r, jobStore.getJob(r.jobId))));
const allRows = (): ExportRow[] => Object.values(useExportQueue.getState().queues).flat();
const countRunning = (): number => [...jobStore.getJobs().values()].filter((j) => ACTIVE.includes(j.state)).length;

/** While clips wait: follow the jobs, so a finished one lets the next clip go, and warn before the tab closes. */
function watch(): void {
  const waiting = allRows().some((r) => r.waiting);
  if (waiting && !unwatch) {
    running = countRunning();
    unwatch = jobStore.subscribe(() => {
      const now = countRunning();
      const freed = now < running;
      running = now;
      if (!freed) return;
      held.clear();
      pumpAll();
    });
    if (Object.entries(useExportQueue.getState().queues).some(([pid, rows]) => limits.get(pid) !== Infinity && rows.some((r) => r.waiting))) {
      release = holdPage(); // the desktop engine takes every clip at once: nothing to lose there
    }
  } else if (!waiting && unwatch) {
    unwatch();
    unwatch = null;
    release?.();
    release = null;
    clearTimeout(timer);
    timer = undefined;
  }
}

const pumpAll = (): void => Object.keys(useExportQueue.getState().queues).forEach((pid) => void pump(pid));

const noSlot = (e: unknown): boolean => e instanceof EngineError && e.status === 409 && /jobs? running/i.test(e.message);
/** The server's own reason (no minutes left, paused); nothing when it could not be reached at all. */
const reason = (e: unknown): string => (e instanceof EngineError && e.status !== 0 ? e.message : "");

async function pump(pid: string): Promise<void> {
  if (pumping.has(pid)) return;
  pumping.add(pid);
  try {
    for (;;) {
      const row = rowsOf(pid).find((r) => r.waiting);
      if (!row || (held.get(pid) ?? 0) > Date.now()) return;
      if (allRows().filter(active).length >= (limits.get(pid) ?? Infinity)) return; // a finished job calls pump again
      patch(pid, row.hid, { waiting: false, sending: true });
      const mine = () => rowsOf(pid).find((r) => r.hid === row.hid && r.body === row.body);
      try {
        const job = await engine.exportClips(pid, row.body);
        jobStore.upsert(job, "http");
        const now = mine();
        if (!now || now.cancelled) void engine.cancelJob(job.id).catch(() => undefined); // cancelled or left while it was sent
        if (now) patch(pid, row.hid, { sending: false, cancelled: false, error: undefined, jobId: job.id, sentAt: Date.now() });
      } catch (e) {
        const now = mine();
        if (!now) continue;
        if (!now.cancelled && noSlot(e)) {
          held.set(pid, Date.now() + SLOT_RETRY_MS);
          patch(pid, row.hid, { sending: false, waiting: true, jobId: undefined, error: undefined });
          clearTimeout(timer);
          timer = setTimeout(() => { held.clear(); pumpAll(); }, SLOT_RETRY_MS);
          return;
        }
        patch(pid, row.hid, now.cancelled ? { sending: false } : { sending: false, jobId: undefined, error: reason(e) });
      }
    }
  } finally {
    pumping.delete(pid);
  }
}

/** Queue one export per clip; at most `limit` of them are with the engine at a time. */
export function startExports(pid: string, clips: Pick<ExportRow, "hid" | "title" | "number" | "body">[], limit = Infinity): void {
  limits.set(pid, limit);
  held.delete(pid);
  setRows(pid, clips.map((c) => ({ ...c, waiting: true, sending: false, cancelled: false, sentAt: Date.now() })));
  void pump(pid);
}

/** Run one failed or cancelled clip again. A second press while it is on its way does nothing. */
export function retryExport(pid: string, hid: string): void {
  const row = rowsOf(pid).find((r) => r.hid === hid);
  if (!row || row.waiting || !["failed", "cancelled"].includes(rowState(row, jobStore.getJob(row.jobId))) || row.sending) return;
  patch(pid, hid, { waiting: true, body: { ...row.body } });
  void pump(pid);
}

/** Clips not sent yet are not sent any more; a request on its way is cancelled as soon as it is answered. */
export function dropWaiting(pid: string): void {
  setRows(pid, rowsOf(pid).map((r) => (r.waiting || r.sending ? { ...r, waiting: false, cancelled: true } : r)));
}

/** Back to the options, or the screen is left on the desktop: the list goes, jobs already running go on. */
export const clearExports = (pid: string): void => setRows(pid, null);
