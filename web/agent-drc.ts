// iS1 ECAD Editor: when the agent's reports use, wait for or refuse beside KiCad's DRC
// (agent-tools.ts). Copied to web/standalone/src/lib/agent-drc.ts by scripts/is1-ecad/rebrand.py.
// No imports (unit test: agent-drc.test.ts).
//
// On a big board a DRC takes minutes and runs on the page's own thread: no timer fires meanwhile.
// A wait of 80 s then ends after the DRC, a moment before its result has been read: the report
// said "still running" of a check that was done. So the end of the wait looks once more.

/** After the wait: how long the result is looked for once more (the engine is asked every 60 ms). */
export const LAST_LOOK_MS = 1_000;
/** A check older than this may have been lost: it no longer keeps changes back. */
export const CHECK_HOLDS_MS = 10 * 60_000;

/** `run`'s result, or null when it isn't there after `waitMs` and one more look. */
export async function resultWithin<T>(run: Promise<T>, waitMs: number, lastLookMs = LAST_LOOK_MS): Promise<T | null> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const wait = (ms: number) => new Promise<null>((ok) => { timer = setTimeout(() => ok(null), ms); });
  try {
    return (await Promise.race([run, wait(waitMs)])) ?? (await Promise.race([run, wait(lastLookMs)]));
  } finally {
    clearTimeout(timer);
  }
}

/** Which DRC a report uses: the last one, a new one, or none (and why). */
export function drcChoice(mode: unknown, fresh: boolean): "last" | "run" | "none" {
  if (mode === "skip") return "none";
  if (mode === "run") return "run";
  if (fresh) return "last";
  return mode === "last" ? "none" : "run";
}

/** Said when only the last result was wanted and there is none for the design as it is. */
export const NOT_CHECKED = "Not checked: there is no DRC result for the board as it is now, so its connectivity and violations are unknown. That is not a pass. ecad_drc_summary runs the check";

/** Why a change can't be made now: a check runs. Null: it can. Said at once, not after KiCad has let 30 s pass. */
export function changeDuringCheck(pending: { started: string } | null, now: number): string | null {
  if (!pending) return null;
  const since = now - Date.parse(pending.started);
  if (!(since < CHECK_HOLDS_MS)) return null;
  return `CHECK_RUNNING: KiCad's DRC is running (for ${Math.max(0, Math.round(since / 1000))} s), so nothing was changed. Wait and try again when it has ended: ecad_drc_summary waits for it and gives its result`;
}

// ---------------------------------------------------------------- the check in the background
//
// An editor whose engine runs the DRC in a worker, on a copy of the board (docs/agent-spec-ecad-engine.md, 1): the page
// stays alive and the user and the agent go on working. One run at a time. Which one a caller means it says by its id.

type J = Record<string, unknown>;
export interface Abilities { background: boolean; cancel: boolean; progress: boolean }
export const NO_ABILITIES: Abilities = { background: false, cancel: false, progress: false };
/** What the engine says to {op: "capabilities"}; an older one refuses the op. */
export function abilitiesOf(answer: unknown): Abilities {
  const d = (answer as { drc?: J } | null)?.drc;
  return d?.background === true ? { background: true, cancel: d.cancel === true, progress: d.progress === true } : NO_ABILITIES;
}

/** Told to the page while a check runs, and once when it has ended. */
export interface CheckEvent {
  run: string;
  state: "running" | "ended";
  /** ms, when it was asked for. */
  started: number;
  /** KiCad's own words for what it does now, in English. */
  phase?: string;
  phase_index?: number;
  /** An estimate. */
  phase_count?: number;
  /** Of the phase; left out where KiCad doesn't tell. */
  percent?: number;
  /** Cancel was asked for, and the engine hasn't stopped yet. */
  cancelling?: true;
  /** The check stands still, and a window of KiCad's is open: it waits for an answer there. */
  dialog?: true;
  /** It runs on the page's own thread, which stands still until it is over: a signal chain goes on to another board (drc-boards.ts). */
  on_page?: true;
}
export type RunEnd =
  /** `from`: when the copy was taken: later changes aren't in it. `outdated`: there were some. */
  | { status: "done"; from: number; at: number; outdated: boolean; r: J }
  | { status: "cancelled" }
  /** `code`: NO_MEMORY, BUSY_EDITING (the board was changed again and again while it was copied), LOST, else FAILED. */
  | { status: "failed"; code: string; error: string };
export interface Run { id: string; started: number; parity: boolean; end: Promise<RunEnd>; ended: RunEnd | null }

export interface RunsDeps {
  /** The engine's receipt for {op: "drc", ...} or {op: "drc_cancel", run_id}. */
  call: (request: J) => J;
  status: (operation: number) => J;
  /** ms, when the design last changed, as the shared document and the settings say. */
  changedAt: () => number;
  tell: (e: CheckEvent) => void;
  /** KiCad waits in a window of its own. */
  dialog?: () => boolean;
  /** The same check on the page, not in the worker: asked when that has declined with `declined` in its error. */
  here?: { declined: string; call: (request: J) => J };
  /** What the engine's result doesn't say goes into it (drc-boards.ts: chains that couldn't be checked). */
  finish?: (r: J) => Promise<J>;
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
}
const LOOK_MS = 250;
/** The editor opens a file, or KiCad's own window checks: asked again for so long. */
const BUSY_MS = 60_000;
const KEEP = 4;
/** No step for so long, with a window of KiCad's open: said to the user. A window that comes and goes isn't. Once the copy
 *  is made the worker goes on whatever is open (the user's own Board Setup too), and one step may take a while. */
export const DIALOG_MS = 3_000;
export const DIALOG_LATER_MS = 30_000;

export class BackgroundRuns {
  private runs: Run[] = [];
  private seq = 0;
  private cancelled = new Set<string>();
  /** The engine's ids of our runs. */
  private engineIds = new Map<string, unknown>();
  private last: CheckEvent | null = null;
  constructor(private d: RunsDeps) {}
  private now = () => (this.d.now ?? Date.now)();
  private sleep = (ms: number) => (this.d.sleep ?? ((n: number) => new Promise<void>((r) => { setTimeout(r, n); })))(ms);

  /** The one that runs now. */
  get current(): Run | null { return this.runs.find((r) => !r.ended) ?? null; }
  get = (id: string): Run | null => this.runs.find((r) => r.id === id) ?? null;

  /** Starts a check. One that runs already is for another moment of the board: the caller cancels or joins it first. */
  start(args: { parity: boolean; all_track_errors?: boolean }): Run {
    if (this.current) throw new Error("A design rules check is running already");
    const started = this.now();
    let settle: (e: RunEnd) => void = () => {};
    const run: Run = { id: `check-${started}-${++this.seq}`, started, parity: args.parity, ended: null, end: new Promise<RunEnd>((ok) => { settle = ok; }) };
    this.runs = [...this.runs.slice(1 - KEEP), run];
    void this.follow(run, args).catch((e: unknown): RunEnd => ({ status: "failed", code: "FAILED", error: (e as Error).message })).then((e) => {
      run.ended = e;
      this.d.tell({ run: run.id, state: "ended", started });
      settle(e);
    });
    return run;
  }

  /** Ends the run. One that has ended already stays what it is. The engine may need a moment: its `end` tells. */
  cancel(id: string): boolean {
    const run = this.get(id);
    if (!run || run.ended) return false;
    if (this.cancelled.has(id)) return true;
    this.cancelled.add(id);
    const engine = this.engineIds.get(id);
    if (engine !== undefined) this.d.call({ op: "drc_cancel", run_id: engine });
    this.tell({ ...(this.last?.run === id ? this.last : { run: id, state: "running" as const, started: run.started }) });
    return true;
  }

  private tell(e: CheckEvent) {
    const now: CheckEvent = this.cancelled.has(e.run) ? { ...e, cancelling: true } : e;
    if (JSON.stringify(now) === JSON.stringify(this.last)) return;
    this.last = now;
    this.d.tell(now);
  }

  private async follow(run: Run, args: J): Promise<RunEnd> {
    this.tell({ run: run.id, state: "running", started: run.started });
    const begin = async (call: (request: J) => J): Promise<J | null> => {
      const since = this.now();
      for (;;) {
        const receipt = call({ op: "drc", ...args });
        if (receipt.ok === true || receipt.code !== "BUSY" || this.now() - since >= BUSY_MS) return receipt;
        await this.sleep(LOOK_MS);
        if (this.cancelled.has(run.id)) return null;
      }
    };
    let receipt = await begin((r) => this.d.call(r));
    if (!receipt) return { status: "cancelled" };
    let here: number | null = null;
    if (receipt.ok !== true || typeof receipt.operation !== "number") return { status: "failed", code: String(receipt.code ?? "FAILED"), error: String(receipt.error ?? "The editor refused the check") };
    this.engineIds.set(run.id, receipt.run_id);
    let copied: number | null = null;
    let was = "", since = this.now();
    for (;;) {
      await this.sleep(LOOK_MS);
      const s = this.d.status(receipt.operation as number);
      const now = JSON.stringify([s.status, s.phase, s.phase_index, s.percent]);
      if (now !== was || !this.d.dialog?.()) { was = now; since = this.now(); }
      const stuck = this.now() - since >= (copied === null ? DIALOG_MS : DIALOG_LATER_MS) ? { dialog: true as const } : {};
      if (typeof s.copied_at === "number") copied = s.copied_at;
      if (s.status === "queued") {
        if (stuck.dialog || this.last?.dialog) this.tell({ run: run.id, state: "running", started: run.started, ...(here === null ? {} : { on_page: true as const }), ...stuck });
        continue;
      }
      if (s.status === "running") {
        const step: Partial<CheckEvent> = {
          ...(typeof s.phase === "string" ? { phase: s.phase } : {}),
          ...(typeof s.phase_index === "number" ? { phase_index: s.phase_index } : {}),
          ...(typeof s.phase_count === "number" ? { phase_count: s.phase_count } : {}),
          ...(typeof s.percent === "number" ? { percent: s.percent } : {}),
        };
        this.tell({ run: run.id, state: "running", started: run.started, ...step, ...stuck });
        continue;
      }
      // It has stopped, however: what was cancelled is no result, even if it had just come to its end.
      if (s.status === "cancelled" || this.cancelled.has(run.id)) return { status: "cancelled" };
      if (s.status === "error" && here === null && this.d.here && String(s.error).includes(this.d.here.declined)) {
        // Said first, and drawn: then nothing moves on the page until the check is over.
        this.engineIds.delete(run.id);
        this.tell({ run: run.id, state: "running", started: run.started, on_page: true });
        await this.sleep(LOOK_MS);
        if (this.cancelled.has(run.id)) return { status: "cancelled" };
        here = this.now();
        receipt = await begin(this.d.here.call);
        if (!receipt) return { status: "cancelled" };
        if (receipt.ok !== true || typeof receipt.operation !== "number") return { status: "failed", code: String(receipt.code ?? "FAILED"), error: String(receipt.error ?? "The editor refused the check") };
        continue;
      }
      if (s.status === "error") return { status: "failed", code: String(s.code ?? "FAILED"), error: String(s.error ?? "KiCad's check failed") };
      if (s.status !== "done") return { status: "failed", code: "LOST", error: "The result of the check was lost; run it again" };
      // Without the moment of the copy nothing says what is in it: as from the start, and any change since then counts.
      const from = here ?? copied ?? run.started;
      const outdated = s.outdated === true || this.d.changedAt() > from;
      return { status: "done", from, at: this.now(), outdated, r: this.d.finish ? await this.d.finish(s) : s };
    }
  }
}

// ---------------------------------------------------------------- the comparison with the schematic
//
// KiCad reads the project's schematic for it. Without one, or with one it can't read, it opens a window that says so and
// waits for OK: a check behind the page's back then never ends, nor any after it. So the file is looked at first, and the
// check runs without the comparison, which its result says. Never as compared.

export type SchematicProblem = { code: "NO_SCHEMATIC" | "SCHEMATIC_UNREADABLE"; text: string };
/** `file`: the text of the root sheet, or null when the project has none. Null: KiCad can be asked. */
export function schematicProblem(file: string | null): SchematicProblem | null {
  if (file === null) return { code: "NO_SCHEMATIC", text: "The board was not compared with the schematic: this project has none" };
  // Whole as far as that can be told without reading it all: its beginning and its last bracket. (KiCad 5 and older: .sch.)
  const start = file.slice(0, 200).trimStart(), end = file.slice(-200).trimEnd();
  if (/^EESchema Schematic File/.test(start) || (/^\(kicad_sch[\s()]/.test(start) && end.endsWith(")"))) return null;
  return { code: "SCHEMATIC_UNREADABLE", text: "The board was not compared with the schematic: its file is empty or can't be read" };
}
/** A check's result that says why the comparison isn't in it. */
export const withoutSchematic = (r: J, p: SchematicProblem | null): J => (p ? { ...r, parity_checked: false, parity_problem: p.text, parity_code: p.code } : r);
/** Whether a result has the comparison, as the engine says it, whatever was asked for. */
export function comparison(r: J): { compared: boolean; text: string; problem?: string } {
  if (r.parity_checked === true) return { compared: true, text: "with the schematic comparison" };
  const problem = typeof r.parity_problem === "string" && r.parity_problem ? r.parity_problem : undefined;
  return { compared: false, text: problem ? `NOT compared with the schematic (${problem})` : "without the schematic comparison (parity: true to add it)", ...(problem ? { problem } : {}) };
}
