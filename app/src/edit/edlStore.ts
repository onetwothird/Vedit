// Clip edit store: optimistic local edits over the engine's EDL, with exact undo/redo.
//
// Ops are applied to the local view at once (timeline.ts) and sent to the engine one at a time; the rest wait in a queue.
// Each server reply reconciles `view`. A failed op rolls the view and history back to the last server-confirmed state,
// drops the failed entry and everything queued behind it, and sets `error`. undo/redo ride the same queue.
//
// Every clip has a line of its own. Opening another clip leaves the old line running until its edits are sent; the new
// clip loads meanwhile. An edit that fails when nobody is looking at its clip any more is reported in `lost`.

import { create, type StoreApi, type UseBoundStore } from "zustand";
import { engine as defaultEngine } from "../engine/client";
import { isWeb } from "../engine/flavor";
import type { ClipOp, ClipView, Engine, Transcript } from "../engine/types";
import { holdPage } from "../lib/unload";
import { withInverse, type HistoryEntry } from "./inverse";
import { applyLocal, type Op } from "./timeline";

export type { HistoryEntry } from "./inverse";
export type { Op } from "./timeline";

export interface ClipState {
  pid: string | null;
  hid: string | null;
  view: ClipView | null;
  /** Applied edits, oldest first; each carries the ops that undo it. */
  past: HistoryEntry[];
  future: HistoryEntry[];
  saving: boolean;
  error?: string;
  /** Edits that could not be saved after their clip was left (or the editor was), until dismissed. */
  lost: LostEdits | null;
  /** `fresh` starts the clip over, without its undo history (its words are other words now). */
  load: (pid: string, hid: string, fresh?: boolean) => Promise<void>;
  apply: (op: Op) => void;
  undo: () => void;
  redo: () => void;
  /** The editor is on screen, so a failed edit is shown there. */
  setWatched: (on: boolean) => void;
  /** Resolves when every edit made so far has been saved or has failed. */
  settled: () => Promise<void>;
  dismissLost: () => void;
}

export interface LostEdits {
  pid: string;
  hid: string;
  message: string;
}

type ClipEngine = Pick<Engine, "clip" | "patchClip" | "transcript">;

type Job =
  | { kind: "ops"; ops: Op[]; past: HistoryEntry[]; future: HistoryEntry[] } // past/future: history once confirmed
  | { kind: "load" };

/** One clip's work with the engine (ops, loads), run one at a time in order. */
interface Line {
  pid: string;
  hid: string;
  queue: Job[];
  running: Promise<void> | null;
}

/** The wire form of an op: the store's own `prev` bookkeeping stays local. */
function wire(op: Op): ClipOp {
  if (op.op === "fix_word") return { op: "fix_word", wrong: op.wrong, right: op.right };
  if (op.op === "patch") return { op: "patch", section: op.section, patch: op.patch };
  return op;
}

const message = (e: unknown): string => (e instanceof Error ? e.message : String(e));

export function createClipStore(eng: ClipEngine): UseBoundStore<StoreApi<ClipState>> {
  let line: Line | null = null; // the clip on screen
  const leaving = new Map<string, Promise<void>>(); // clips left while their edits were still being sent
  let transcript: Transcript | null = null;
  let rollingBack = false;
  let deferred: (() => void)[] = []; // edits made during a rollback wait for it
  let confirmed: { view: ClipView; past: HistoryEntry[]; future: HistoryEntry[] } | null = null;
  let watched = false;
  let release: (() => void) | null = null; // the website: the browser asks before a reload would drop an edit

  const keyOf = (l: { pid: string; hid: string }): string => `${l.pid}/${l.hid}`;
  const hasOps = (l: Line | null): boolean => !!l && l.queue.some((j) => j.kind === "ops");

  return create<ClipState>()((set, get) => {
    const sync = () => set({ saving: hasOps(line) || rollingBack });
    const report = (l: Line, e: unknown) => set({ lost: { pid: l.pid, hid: l.hid, message: message(e) } });

    function hold(): void {
      const busy = hasOps(line) || leaving.size > 0;
      if (busy && !release && isWeb()) release = holdPage();
      else if (!busy && release) {
        release();
        release = null;
      }
    }

    async function runLoad(l: Line): Promise<void> {
      try {
        await leaving.get(keyOf(l)); // back on a clip whose last edits are still being sent: load it with them in
        const [view, tr] = await Promise.all([eng.clip(l.pid, l.hid), eng.transcript(l.pid).catch(() => null)]);
        if (l !== line) return;
        transcript = tr;
        confirmed = { view, past: confirmed?.past ?? [], future: confirmed?.future ?? [] };
        set({ view, error: undefined }); // a load that works clears an earlier load failure
      } catch (e) {
        if (l === line) set({ error: message(e) });
      }
    }

    async function runOps(l: Line, job: Extract<Job, { kind: "ops" }>): Promise<void> {
      let sent = 0;
      try {
        let reply: ClipView | undefined;
        for (const op of job.ops) {
          reply = await eng.patchClip(l.pid, l.hid, wire(op));
          sent++;
        }
        l.queue.shift();
        if (l !== line) return; // saved, and another clip is on screen
        confirmed = { view: reply!, past: job.past, future: job.future };
        // while ops are still queued the optimistic view is ahead of this reply, so keep it
        set((s) => ({ view: hasOps(l) ? s.view : reply! }));
      } catch (e) {
        l.queue = []; // the failed op and everything queued behind it
        if (l !== line) return report(l, e);
        rollingBack = true;
        set({ saving: true });
        let { view, past, future } = confirmed!;
        if (sent > 0) {
          // a half-sent multi-op undo: show what the server really has, and start the history over
          view = await eng.clip(l.pid, l.hid).catch(() => view);
          past = [];
          future = [];
        }
        if (l !== line) return report(l, e); // another clip was opened meanwhile
        confirmed = { view, past, future };
        rollingBack = false;
        set({ view, past, future, saving: false, error: message(e) });
        if (!watched) report(l, e);
        const waiting = deferred;
        deferred = [];
        waiting.forEach((fn) => fn());
      }
    }

    async function drain(l: Line): Promise<void> {
      try {
        while (l.queue.length) {
          const job = l.queue[0];
          if (job.kind === "ops") await runOps(l, job);
          else {
            if (l === line) await runLoad(l);
            if (l.queue[0] === job) l.queue.shift();
          }
        }
      } finally {
        l.running = null;
        if (l === line && !rollingBack) sync();
        hold();
      }
    }
    const pump = (l: Line): void => {
      if (!l.running) l.running = drain(l);
    };

    function enqueue(ops: Op[], past: HistoryEntry[], future: HistoryEntry[]): void {
      const { view } = get();
      if (!view || !line) return;
      let next: ClipView;
      try {
        next = applyLocal(view, ops, transcript);
      } catch (e) {
        set({ error: message(e) });
        return;
      }
      line.queue.push({ kind: "ops", ops, past, future });
      set({ view: next, past, future, saving: true, error: undefined });
      hold();
      pump(line);
    }

    const whenSettled = (fn: () => void): void => {
      if (rollingBack) deferred.push(fn);
      else fn();
    };

    return {
      pid: null, hid: null, view: null, past: [], future: [], saving: false, error: undefined, lost: null,

      load(pid, hid, fresh = false) {
        const job: Job = { kind: "load" };
        if (!fresh && line && line.pid === pid && line.hid === hid) {
          line.queue.push(job); // a refresh behind this clip's pending edits
        } else {
          const old = line;
          if (old?.running && (hasOps(old) || rollingBack)) {
            // the old clip's edits go on being sent, to the old clip
            const key = keyOf(old);
            const done: Promise<void> = old.running.finally(() => {
              if (leaving.get(key) === done) leaving.delete(key);
              hold();
            });
            leaving.set(key, done);
          }
          line = { pid, hid, queue: [job], running: null };
          deferred = [];
          rollingBack = false;
          transcript = null;
          confirmed = null;
          set({ pid, hid, view: null, past: [], future: [], saving: false, error: undefined });
        }
        const l = line;
        const done = new Promise<void>((resolve) => {
          const poll = () => (l.queue.includes(job) ? setTimeout(poll, 0) : resolve());
          poll();
        });
        pump(l);
        return done;
      },

      apply(op) {
        whenSettled(() => {
          const { view, past } = get();
          if (!view) return;
          let entry: HistoryEntry;
          try {
            entry = withInverse(view.edl, op);
            applyLocal(view, [op], null); // reject a bad op before it touches history
          } catch (e) {
            set({ error: message(e) });
            return;
          }
          enqueue([entry.op], [...past, entry], []);
        });
      },

      undo() {
        whenSettled(() => {
          const { past, future } = get();
          const entry = past[past.length - 1];
          if (entry) enqueue(entry.inverse, past.slice(0, -1), [entry, ...future]);
        });
      },

      redo() {
        whenSettled(() => {
          const { past, future } = get();
          const [entry, ...rest] = future;
          if (entry) enqueue([entry.op], [...past, entry], rest);
        });
      },

      setWatched(on) {
        watched = on;
      },

      async settled() {
        while (line?.running || leaving.size) await Promise.all([line?.running, ...leaving.values()]);
      },

      dismissLost: () => set({ lost: null }),
    };
  });
}

export const useClipStore = createClipStore(defaultEngine);
