// iS1 ECAD Editor: "the engine has settled", said to the iS1 PDM page (host-bridge.ts posts it).
// Copied to web/standalone/src/lib/is1-engine-settled.ts by scripts/is1-ecad/rebrand.py.
//
// "ready" says the editor can be used; KiCad then still works for a while (libraries arriving, the
// first frames, the connectivity of a board), and so it does after an agent's tool call has
// answered (the view follows, a save starts). A page or a test that must act on the settled editor
// had to guess a pause (3 s, 6 s). This says when:
//
//   { type: "settled", after: "boot" | "call" | "ask", id?, ms, dialog? }
//
// after "boot": once, after "ready"; after "call": after each "result", with the call's id; after
// "ask": the answer to { target: "is1-ecad", type: "settle", id? }. ms: how long it took from then.
// dialog: true when KiCad is waiting in a dialog of its own (settled, but on the user).
//
// Settled means, for QUIET_MS without a break (after boot BOOT_QUIET_MS: PCBJam's own start-up passes
// come on one-second timers, e.g. the format upgrade of an older file's shared document, which a
// quiet half second right after "ready" does not see coming):
//   - none of KiCad's handlers is parked on a wait (the wx scheduler's dump), but the ones that
//     live parked: the library context, the frame wait of the main loop; a dialog's wait counts as
//     settled (dialog: true), a sleeping loop (the paste move) does not;
//   - no wait was resolved meanwhile (waitsResolved: files or libraries still arriving);
//   - the page's main thread took its timer on time (KiCad computing on it delays the timer);
//   - the design's shared document did not change (mark: the host bridge counts its updates; the
//     editor fills it from KiCad after the file opens and after every change, a moment after KiCad
//     itself is done: a DRC "of the board as it is" taken before that is of an older state);
//   - no save is being uploaded, no tool call is running and the shared document of a file that
//     is opening is there (busy, from the host bridge).
// Not seen: work on KiCad's worker threads that leaves the main thread idle. Never said for an
// engine that died, or one that has not settled within GIVE_UP_MS (the stall watchdog's
// "stalled" speaks for that).

export interface SettleDump {
  dead?: boolean;
  waitsResolved?: number;
  suspendedActivations?: Array<{ kind: string; waitKind: string | null }>;
}

/** The scheduler is asked this often, and the quiet must last this long. */
export const POLL_MS = 100;
export const QUIET_MS = 500;
export const BOOT_QUIET_MS = 1500;
/** A timer this late means the main thread was busy (KiCad computing). */
export const LATE_MS = 150;
/** A wait for the quiet ends here, without a message. */
export const GIVE_UP_MS = 120_000;

/** What one dump says: not quiet, or quiet (with a dialog of KiCad's open or not). */
export function quietNow(dump: SettleDump | undefined): { quiet: boolean; dialog: boolean } {
  if (!dump || dump.dead) return { quiet: false, dialog: false };
  const acts = dump.suspendedActivations ?? [];
  // A loop that keeps turning (the paste move, a progress loop): KiCad is at work.
  if (acts.some((a) => a.waitKind === "sleep")) return { quiet: false, dialog: false };
  // A dialog open: the handler that opened it is parked until the user answers.
  if (acts.some((a) => a.waitKind === "modal" || a.waitKind === "nested")) return { quiet: true, dialog: true };
  const parked = acts.filter((a) => !(a.kind === "libctx" && a.waitKind === "libctx") && a.waitKind !== "frame");
  return { quiet: parked.length === 0, dialog: false };
}

export type SettledAfter = "boot" | "call" | "ask";
export interface SettledMessage {
  type: "settled";
  after: SettledAfter;
  id?: string | number;
  ms: number;
  dialog?: true;
}

export interface SettleDeps {
  dump(): SettleDump | undefined;
  now(): number;
  /** A save being uploaded, a tool call running, the shared document of the open file not there yet. */
  busy(): boolean;
  /** A value that changes whenever the design's shared document does. */
  mark(): unknown;
  /** Whether the tab gets its timers on time (a hidden tab's are slowed by the browser). */
  visible(): boolean;
  post(message: SettledMessage): void;
  every(fn: () => void, ms: number): unknown;
  stop(handle: unknown): void;
}

/** The watch: `watch()` asks for one "settled" message; the scheduler is polled only while one is owed. */
export function createSettleWatch(deps: SettleDeps): { watch(after: SettledAfter, id?: string | number): void; pending(): number } {
  let owed: Array<{ after: SettledAfter; id?: string | number; since: number }> = [];
  let timer: unknown = null;
  let quietSince = 0;
  let lastTick = 0;
  let lastResolved: number | undefined;
  let lastMark: unknown;

  const read = (): SettleDump | undefined => {
    try {
      return deps.dump();
    } catch {
      return undefined;
    }
  };
  const tick = () => {
    const t = deps.now();
    const late = deps.visible() && t - lastTick > POLL_MS + LATE_MS;
    lastTick = t;
    owed = owed.filter((o) => t - o.since < GIVE_UP_MS);
    const dump = read();
    const state = quietNow(dump);
    const mark = deps.mark();
    const moved = dump?.waitsResolved !== lastResolved || mark !== lastMark;
    lastResolved = dump?.waitsResolved;
    lastMark = mark;
    if (!state.quiet || moved || late || deps.busy()) quietSince = t;
    else {
      const due = (o: { after: SettledAfter }) => t - quietSince >= (o.after === "boot" ? BOOT_QUIET_MS : QUIET_MS);
      for (const o of owed.filter(due)) deps.post({ type: "settled", after: o.after, ...(o.id !== undefined ? { id: o.id } : {}), ms: t - o.since, ...(state.dialog ? { dialog: true as const } : {}) });
      owed = owed.filter((o) => !due(o));
    }
    if (!owed.length && timer !== null) {
      deps.stop(timer);
      timer = null;
    }
  };

  return {
    watch(after, id) {
      const t = deps.now();
      owed.push({ after, ...(id !== undefined ? { id } : {}), since: t });
      // The quiet counts from the request: what was quiet before a call says nothing about after it.
      quietSince = t;
      if (timer === null) {
        lastTick = t;
        lastResolved = read()?.waitsResolved;
        lastMark = deps.mark();
        timer = deps.every(tick, POLL_MS);
      }
    },
    pending: () => owed.length,
  };
}
