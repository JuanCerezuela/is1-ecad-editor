// iS1 ECAD Editor: messages between the editor and the iS1 PDM page that shows it in an iframe
// (same origin). Plain postMessage, nothing else. Copied to web/standalone/src/lib/host-bridge.ts
// by scripts/is1-ecad/rebrand.py; started from main.tsx. docs/is1-ecad.md lists the messages.
//
// To the parent (targetOrigin = location.origin), all with source: "is1-ecad":
//   { type: "ready", app }                         the editor can be used (load trace ui:ready)
//   { type: "document", state, error? }            the board's shared document, which comes after "ready" (is1-late-document.ts):
//                                                  "none" (a big board: when something needs it), "building", "ready", "failed"
//   { type: "dirty", dirty, app, file? }           the open document's modified state changed
//   { type: "not-opened", app, file }              KiCad has not opened the file (Cancel in its question, or it can't read it) and shows
//                                                  an empty one: nothing of it is saved or sent, no tool runs; load the editor again
//   { type: "settings", why, file, project, rule? } what became of the project's settings, where the user must know (SETTINGS below)
//   { type: "notice", why, uuid?, one?, other? }   what else the user must know (NOTICES below)
//   { type: "revision", revision, at }              the open design changed, by whoever and however (undo too), last at
//                                                  that time; at most 4 a second, the number only grows
//   { type: "check", run, state, started, phase?, phase_index?, phase_count?, percent?, cancelling? }
//                                                  a design rules check in the background: "running", at most 4 a
//                                                  second, then "ended" once (agent-drc.ts CheckEvent)
//   { type: "saved", app, files: [paths], at, dirty }  files were written to the PDM (PUT committed); app: the editor that
//                                                  says it (a hidden one speaks for itself, not for the shown). Each "save" the page
//                                                  asks for ends with one, never with the settings' alone (files: [] when nothing
//                                                  was written), or with "save-failed". dirty:
//                                                  still unsaved (another file's save was refused)
//   { type: "save-failed", file, message, why, status } a save the PDM did not take (413, 403, no answer, a
//                                                  conflict): "Not saved: …"; the document stays unsaved
//                                                  (dirty: true, `error` in the dirty message) until
//                                                  that file is saved again
//                                                  code: TOO_LARGE, BUSY, UNREADABLE or NO_MEMORY when the
//                                                  editor itself could not send it (nothing reached the PDM)
//   { type: "saving", file }                       KiCad wrote a file (the project file too, which has no
//                                                  mark of its own) and its upload starts; "saved" or
//                                                  "save-failed" follows, and until then dirty is true
//   { type: "error", message, dead, memory, megabytes, uploading }  the wasm instance died (terminal error): out of
//                                                  memory or not, its size, a save still on its way; the page loads it again
//   { type: "nothing-on-its-way" }                 after that: every file KiCad had written has arrived or was refused
//   { type: "downloaded", files: [names] }         "download" done (or files: [] and error)
//   { type: "stalled", seconds, on, dirty }        KiCad has been stuck that long (the watchdog below):
//                                                  the page offers to save and reload
//   { type: "stall-over" }                         it moves again
//   { type: "settled", after, id?, ms, dialog? }   the engine has come to rest (is1-engine-settled.ts):
//                                                  after "boot" (once, after "ready"), after "call"
//                                                  (after each "result", with the call's id) or
//                                                  after "ask" (the answer to "settle" below); ms
//                                                  since then; dialog: true: KiCad waits in a dialog
//   save-failed and dirty carry blocked: [paths]   files the editor will not save again this session
//                                                  (a newer version on the server): offer "download"
// From the parent (event.origin === location.origin, event.source === window.parent):
//   { target: "is1-ecad", type: "show-sheet", file }   goes to that sheet of the open schematic; answered with { type: "sheet", file, ok }
//   { target: "is1-ecad", type: "save" }           what Ctrl+S does (KiCad's common.Control.save)
//   { type: "query" } (target optional)            answered with a "dirty" message; in each of these, working: "command" (one of
//                                                  KiCad's or the agent's runs), "check" (only a rules check) or "input" (used in the last INPUT_MS):
//                                                  what comes of it may not be marked as changed yet ("settle" says when)
//   { target: "is1-ecad", type: "download" }       the blocked files as the editor holds them now
//                                                  (KiCad saves into its own memory first), downloaded
//                                                  by the browser: nothing is lost
//   { target: "is1-ecad", type: "tools" }          answered { type: "tools", tools: [{ name,
//                                                  description, input_schema, effect, actions }],
//                                                  checks: { background, cancel, progress } }
//                                                  (group tools: args { action, args }; ecad_help)
//   { target: "is1-ecad", type: "call", id, tool, args, agreed?, own? }
//                                                  agreed: the user's yes in the page's panel to this very
//                                                  call (true), or to these changes of an Update PCB
//                                                  (strings): the editor doesn't ask for it again
//                                                  own: the page asks by itself (true), for the guide
//                                                  answered { type: "result", id, ok, result?, error?,
//                                                  files?: [{ name, mime, base64 }] (exports, for the page) }
//   { target: "is1-ecad", type: "settle", id? }    answered { type: "settled", after: "ask", id? } once
//                                                  the engine is at rest (nothing if it never is)
//   { target: "is1-ecad", type: "spacemouse", d: [9 numbers] }
//                                                  one display frame of the page's 3D mouse (WebHID, iS1 PDM
//                                                  Web's ecadSpaceMouse.ts): KiCad moves the view of its
//                                                  focused window (is1SpaceMouseMove, patches/kicad/)
//   In iS1 PDM's demo jail (window.is1Policy.exports === false, is1-demo-lock.ts): "download" is
//   refused ("downloaded" with files: [] and the notice), "tools" leaves out the tools that return a
//   file's content or make files, "call" refuses them and a result carries no files.
//   { target: "is1-ecad", type: "spacemouse-button", n }
//                                                  a button of the 3D mouse went down (1 left, 2 right)
//
// The modified state is KiCad's own: its frames put "*" in front of their title while the
// content is modified (UpdateTitle / IsContentModified), and the wx port shows the top frame's
// title as the page's title. Saving clears it again, before the save reaches the PDM: the document
// stays unsaved here while its upload is under way (uploading) and becomes saved when the PDM
// confirms it, with the "saved" message at once (no delay); a save the PDM refused keeps it unsaved
// (failedSaves) until the file is saved again.

import { currentRoute } from "./error-reporting";
import { notSavedMessage, SaveLedger, whyNotSaved, type NotSaved, type SaveOutcomeLike } from "./is1-save-failure";
import { startProjectFileSync } from "./is1-project-file-sync";
import { agreedOf } from "./agent-safety";
import { DEMO_NOTICE, demoLocked, demoRefusal, demoToolSpecs } from "./is1-demo-lock";
import { createSettleWatch, quietNow, type SettleDump } from "./is1-engine-settled";

/** The agent tools (lib/agent-tools.ts), loaded the first time the page asks for them. */
let toolsModule: Promise<typeof import("./agent-tools")> | null = null;
const agentTools = () => (toolsModule ??= import("./agent-tools"));

const SOURCE = "is1-ecad";
const READY_MARK = "lt:ui:ready";
const SAVE_ACTION = "common.Control.save";

let started = false;
let noticesOn = false;
/** KiCad's own modified mark (the title's "*"). */
let titleDirty = false;
let dirty = false;
/** Files whose last save the PDM did not take, with the message for the user. */
const failedSaves = new Map<string, NotSaved & { message: string }>();
/** Of those, the ones the editor won't save again this session (a conflict: someone else's version). */
const blockedSaves = new Set<string>();
/** Where KiCad keeps a project file in its memory file system (set by ToolPage). */
let locateFile: ((relPath: string) => string) | null = null;
export function setHostFileLocator(fn: (relPath: string) => string): void {
  locateFile = fn;
}
let savedFiles: string[] = [];
/** Files KiCad has written that nobody has sent yet, each with the timer that gives up waiting for it. */
const unsent = new Map<string, ReturnType<typeof setTimeout>>();
/** The save's own way to the server starts at once, or right after the one before it. */
const UNSENT_MS = 5_000;
const ledger = new SaveLedger((path) => {
  const FS = (window as unknown as { FS?: { stat(p: string): { mtime: Date | number; size: number } } }).FS;
  if (!FS || !locateFile) return null;
  try {
    const s = FS.stat(locateFile(path));
    return `${new Date(s.mtime).getTime()} ${s.size}`;
  } catch {
    return null;
  }
});
/** The files the open editor writes on Ctrl+S: the board, or the schematic's sheets. (The project's and the libraries'
 *  files have no modified mark: their failed saves are told as they come.) */
function ownFiles(): string[] {
  const { app, file } = currentRoute();
  if (!file || hostIsUnopened()) return [];
  if (app === "pcbnew") return [file];
  const FS = (window as unknown as { FS?: { readdir(p: string): string[]; stat(p: string): { mode: number }; isDir(m: number): boolean } }).FS;
  if (!FS || !locateFile || app !== "eeschema") return [file];
  const out = new Set([file]);
  const walk = (dir: string, depth: number) => {
    let names: string[] = [];
    try { names = FS.readdir(locateFile!(dir)); } catch { return; }
    for (const n of names) {
      if (/^[._~]/.test(n)) continue;
      if (/\.kicad_sch$/i.test(n)) out.add(dir + n);
      else if (depth > 0 && !n.includes(".") && !/-backups$/.test(n)) walk(`${dir}${n}/`, depth - 1);
    }
  };
  walk(file.slice(0, file.lastIndexOf("/") + 1), 2);
  return [...out];
}
/** KiCad has written it and it isn't on its way: still unsaved, and said when nothing comes of it. */
function owe(path: string): void {
  // The editor doesn't send this file any more (a conflict, an unconfirmed save), and has said why.
  if (blockedSaves.has(path)) return;
  clearTimeout(unsent.get(path));
  unsent.set(path, setTimeout(() => {
    if (unsent.has(path) && !uploading.has(path)) hostSaveFailed(path, { kind: "not-sent" });
  }, UNSENT_MS));
}
function sent(path: string): void {
  clearTimeout(unsent.get(path));
  unsent.delete(path);
}
/** Uploads of a save under way, by file (one KiCad save can write several: a schematic's sheets). */
const uploading = new Map<string, number>();

/** Of those, the uploads older than a save of the same file that was refused here: their arrival saves an older state. */
const outdatedUploads = new Map<string, number>();

/** The agent's tool calls that have not answered yet (Verify and Export of the page are such calls, too). */
let callsRunning = 0;
/** A design rules check runs in the background. */
let checkRuns = false;
/** The editor was last used then (a key, a press or its end, something pasted or dropped). */
let inputAt = -Infinity;
export const INPUT_MS = 5000;
/**
 * KiCad marks the design as changed only when a command is done (filling the zones of a large board takes seconds, and the page goes on meanwhile):
 * whether one runs, or may just have been started. An answer "nothing unsaved" isn't the last word then.
 */
function working(): "command" | "check" | "input" | null {
  if (died) return null;
  let dump: SettleDump | undefined;
  try {
    dump = (globalThis as { __wxScheduler?: { dump(): SettleDump } }).__wxScheduler?.dump();
  } catch {
    /* not up yet, or gone */
  }
  if (callsRunning > 0 || (dump && !dump.dead && !quietNow(dump).quiet)) return "command";
  if (checkRuns) return "check";
  return Date.now() - inputAt < INPUT_MS ? "input" : null;
}
function noteInput(): void {
  const now = () => void (inputAt = Date.now());
  for (const type of ["keydown", "pointerdown", "pointerup", "paste", "drop"]) window.addEventListener(type, now, { capture: true, passive: true });
}
/** Of them the page's question for the selection, asked again and again (cross-probing without the engine's own): nothing works then. */
let askingSelection = 0;
export const callRunning = (): boolean => callsRunning > askingSelection;
/** The editor can be used: its file is open. */
let usable = false;
export const editorUsable = (): boolean => usable;

/** The new interface's bars are up, or can't be (new-look.ts): then the page goes back to KiCad's own, for good when this build `lacks` something. */
export const lookNews = (ok: boolean, why = "", lacks = false): void => post({ type: "look", ok, why, lacks });

const embedded = () => typeof window !== "undefined" && window.parent && window.parent !== window;

function post(message: Record<string, unknown>): void {
  if (!embedded()) return;
  try {
    window.parent.postMessage({ source: SOURCE, ...message }, location.origin);
  } catch {
    /* a closed or foreign parent: nothing to tell */
  }
}

/** How a check in the background goes (agent-drc.ts CheckEvent). */
export function hostCheck(event: object): void {
  checkRuns = (event as { state?: unknown }).state === "running";
  post({ type: "check", ...event });
}

/** The design's shared document (the editor's Y.Doc; a read-only view has none of its own). */
type SharedDoc = { on?(event: "update", fn: () => void): void };
const sharedDoc = () => (window as unknown as { __pcbjamCollabDoc?: SharedDoc | null }).__pcbjamCollabDoc ?? null;
/** A board's document that comes after the board (is1-late-start.ts); null: the document comes with the opening. */
interface Later { state(): "none" | "building" | "ready" | "failed"; why(): string | null; onDemand: boolean; need(): Promise<unknown> }
let later: Later | null = null;
let preparing: { remove(): void } | null = null;
/** Told by WasmTool when the board is open, and whenever its document's state changes. */
export function hostDocument(now: Later | null): void {
  later = now;
  const state = now?.state() ?? null;
  // Said over a big board only: a small one's is there in a moment.
  if (state === "building" && now!.onDemand) preparing ??= hostNotice("preparing", {}, 10 * 60_000);
  else {
    preparing?.remove();
    preparing = null;
  }
  if (now) post({ type: "document", state, ...(now.why() ? { error: now.why() } : {}) });
}
/** KiCad changed the board while there is no document to say so. */
export function hostBoardTouched(): void {
  docChanges++;
  tellRevision();
}
/** The document is there, or can't be; `ms`: how long to wait at most. Has it made when nothing did yet. */
export async function documentNeeded(ms: number): Promise<void> {
  if (!later) return;
  // There already, perhaps only for another window: asked for all the same, or it could go with that window in the middle of the Agent's work.
  if (later.state() === "ready") return void later.need().catch(() => undefined);
  const late = later;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const slow = new Promise<never>((_, no) => {
    timer = setTimeout(() => no(new Error("The board is still being prepared for the agent (it is a large one); try again in a minute")), ms);
  });
  try {
    await Promise.race([
      late.need().catch((e: unknown) => {
        throw new Error(`The board couldn't be prepared for the agent: ${e instanceof Error ? e.message : String(e)}. Drawing and saving go on${(e as { lasting?: boolean } | null)?.lasting ? "" : "; reopening the board may help"}`);
      }),
      slow,
    ]);
  } finally {
    clearTimeout(timer);
  }
}
/** Another window has a document of its own of the same file (is1-room-windows.ts `APART`): said once in a while, not for each file. */
let apartSaid = -Infinity;
globalThis.addEventListener?.("is1-room-apart", () => {
  if (Date.now() - apartSaid < 60_000) return;
  apartSaid = Date.now();
  hostNotice("apart");
});
let docSeen: SharedDoc | null = null;
let docChanges = 0;
let settingsSeen: string | null = null;
/** Counts the shared document's changes: the editor fills it from KiCad after a file opens and after
 *  every change, a moment after KiCad itself is done. A new document counts as a change. */
function docMark(): number {
  const d = sharedDoc();
  if (!d) docSeen = null; // it went (late-release.ts): not to be held here
  if (d && d !== docSeen) {
    docSeen = d;
    docChanges++;
    try {
      d.on?.("update", () => {
        docChanges++;
        tellRevision();
      });
    } catch {
      /* a document that can't be listened to: its arrival alone counts */
    }
  }
  // Board Setup's values are in the project, not in the document (engines from is1PcbSettingsState on).
  const settings = (window as unknown as { Module?: { is1PcbSettingsState?(): string } }).Module?.is1PcbSettingsState?.() ?? null;
  if (settings !== settingsSeen) {
    const first = settingsSeen === null;
    settingsSeen = settings;
    if (!first) {
      docChanges++;
      tellRevision();
    }
  }
  return docChanges;
}
/** ms, when the open design last changed, its settings too (looked at now). */
export function designChangedAt(): number {
  docMark();
  return revisionAt;
}
let revisionAt = 0;
let revisionTimer: ReturnType<typeof setTimeout> | null = null;
let revisionTold = 0;
/** Said at once, before anything else holds the thread (a check); what comes right after it, once, a moment later. */
function tellRevision(): void {
  revisionAt = Date.now();
  if (revisionTimer) return;
  const say = () => {
    revisionTold = docChanges;
    post({ type: "revision", revision: docChanges, at: revisionAt });
    revisionTimer = setTimeout(() => {
      revisionTimer = null;
      if (revisionTold !== docChanges) say();
    }, 250);
  };
  say();
}
/** A file is open (or opening) and its shared document is not there yet: at most this long after "ready"
 *  (an editor that never gets one, a tool without a design, is not waited for longer). */
const DOC_DUE_MS = 15_000;
let readyAt = 0;
function docDue(): boolean {
  if (sharedDoc() || (window as unknown as { __is1EcadReadOnly?: boolean }).__is1EcadReadOnly === true) return false;
  // A big board has none until something asks; one that failed doesn't come.
  if (later && (later.state() === "failed" || (later.onDemand && later.state() === "none"))) return false;
  return !!currentRoute().file && Date.now() - readyAt < DOC_DUE_MS;
}

/** "settled": the engine at rest after boot, after a tool call, or when the page asks (is1-engine-settled.ts). */
const settle = createSettleWatch({
  dump: () => (globalThis as { __wxScheduler?: { dump(): SettleDump } }).__wxScheduler?.dump(),
  now: () => Date.now(),
  busy: () => uploading.size > 0 || callsRunning > 0 || docDue(),
  mark: docMark,
  visible: () => document.visibilityState === "visible",
  post: (message) => (message.id === ASKED ? askedOver() : post({ ...message })),
  every: (fn, ms) => setInterval(fn, ms),
  stop: (handle) => clearInterval(handle as ReturnType<typeof setInterval>),
});

function dirtyMessage(): Record<string, unknown> {
  const failed = [...failedSaves.keys()];
  const file = currentRoute().file ?? failed[0];
  const last = [...failedSaves].pop();
  const blocked = [...blockedSaves], works = working();
  return { type: "dirty", dirty, ...(works ? { working: works } : {}), app: currentRoute().app ?? null, ...(file ? { file } : {}), ...(last ? { error: last[1].message, failure: { file: last[0], why: last[1].why, status: last[1].status }, failed } : {}), ...(blocked.length ? { blocked } : {}) };
}

/** Asked by the page as KiCad's own window closes (EcadEditor.tsx quitFrom), in this very moment: does a file KiCad has written still wait to
 *  get to the server, or was its save refused? Otherwise what is unsaved was thrown away in KiCad's own question. */
export function hostStillWaits(): boolean {
  readTitle();
  return uploading.size > 0 || unsent.size > 0 || failedSaves.size > 0 || ownFiles().some((f) => ledger.written(f));
}

/**
 * The document that is open here is what the server has: nothing edited, and nothing of its own file (a schematic's sheets) written and still on its way,
 * not sent, or refused. KiCad's "*" goes as soon as it has written the file, long before a large board has reached the server. Only a look: it tells nobody.
 */
export function hostUnchanged(): boolean {
  if (/^\s*\*/.test(document.title)) return false;
  return !ownFiles().some((f) => uploading.has(f) || unsent.has(f) || failedSaves.has(f) || ledger.written(f));
}

function update(): void {
  const now = titleDirty || failedSaves.size > 0 || uploading.size > 0 || unsent.size > 0;
  if (now === dirty) return;
  dirty = now;
  post(dirtyMessage());
}

function readTitle(): void {
  const was = titleDirty;
  titleDirty = /^\s*\*/.test(document.title);
  if (titleDirty && !was) ledger.mark(ownFiles());
  // Without a document nothing else says that the board changed: what was checked before counts no more.
  if (titleDirty && !was && later && !sharedDoc()) {
    docChanges++;
    tellRevision();
  }
  // The mark is gone: by a save, whose file is on its way by now, or it was never sent.
  if (was && !titleDirty) for (const f of ownFiles()) if (ledger.written(f) && !uploading.has(f)) owe(f);
  update();
}

/** A short notice over the editor (left out of problem-report screenshots), for what the user must know. */
export function showNotice(text: string, kind: "error" | "info" = "info", ms = 12_000): { remove(): void } {
  if (typeof document === "undefined" || !document.body) return { remove: () => undefined };
  let box = document.getElementById("is1-notices");
  if (!box) {
    box = document.createElement("div");
    box.id = "is1-notices";
    box.setAttribute("data-screenshot-exclude", "");
    box.setAttribute("role", "status");
    box.style.cssText = "position:fixed;left:50%;top:8px;transform:translateX(-50%);z-index:2147483646;display:flex;flex-direction:column;gap:6px;max-width:min(640px,94vw);font:13px/1.4 system-ui,sans-serif";
    document.body.appendChild(box);
  }
  const n = document.createElement("div");
  n.textContent = text;
  n.style.cssText = `padding:8px 12px;border-radius:6px;box-shadow:0 2px 8px rgba(0,0,0,.3);color:#fff;background:${kind === "error" ? "#b42318" : "#1d4f91"};cursor:pointer`;
  n.title = "Click to close";
  n.onclick = () => n.remove();
  box.appendChild(n);
  setTimeout(() => n.remove(), ms);
  return n;
}

/**
 * A save the page asked for ("save"): what is owed of the project's settings goes first, and is answered before KiCad has written the board or a
 * sheet. That answer isn't the save's. It ends once: with the word of the editor's own files when one of them was sent for it, or, when KiCad has
 * nothing to write, as soon as it is at rest (engine-settled.ts). Until then no "saved" is said. KiCad only takes note of the request and
 * runs it later: before it has run (`queued`), neither its rest nor a file's arrival is that end. Never run: no "saved" at all.
 */
let asked: { at: number; own: boolean; limit: ReturnType<typeof setTimeout> } | null = null;
/** The settle watch's answer for it. */
const ASKED = "is1-asked-save";
/** An engine that never comes to rest (a menu is open): a little less than the page waits for a save. */
const ASKED_MS = 110_000;
function saveAsked(): void {
  clearTimeout(asked?.limit);
  asked = { at: Date.now(), own: false, limit: setTimeout(askedTooLong, ASKED_MS) };
}
/** Saves KiCad has taken note of and not run yet (the page's own, and a download's). */
let queued = 0;
/** KiCad is asked to save. False: it can't now. */
function runSave(): boolean {
  const mod = (window as unknown as { Module?: { kicadTestRunAction?: (name: string) => boolean } }).Module;
  try {
    if (!mod?.kicadTestRunAction?.(SAVE_ACTION)) return false;
  } catch {
    return false;
  }
  queued++;
  return true;
}
/** KiCad has run an action it was asked for (wasm/bindings/kicad_editor_embind.cpp). */
function saveRan(e: Event): void {
  if ((e as CustomEvent<{ name?: string }>).detail?.name !== SAVE_ACTION || queued === 0) return;
  if (--queued > 0 || !asked) return;
  if (asked.own) tellSaved();
  else settle.watch("ask", ASKED);
}
/** KiCad's word that it has run can get lost (it broke off in the action): the next save starts from nothing, or none would ever end. */
function askedTooLong(): void {
  queued = 0;
  askedInVain();
}
/** Not run in time, or KiCad can't save now: nothing is known of the board, so its save has no "saved". What else arrived is told. */
function askedInVain(): void {
  askedEnds();
  tellSaved();
}
function askedEnds(): void {
  clearTimeout(asked?.limit);
  asked = null;
}
/** KiCad has run it and is at rest: what was asked for is written by now, or there was nothing to write. */
function askedOver(): void {
  if (!asked || queued > 0) return; // (at rest before it began: said again once it has run)
  const { at } = asked;
  askedEnds();
  // Written since then, and nobody sent it. (Only since then: another window's change is written into this memory, too.)
  for (const f of ownFiles()) if (ledger.written(f) && writtenAt(f) >= at && !uploading.has(f) && !unsent.has(f) && !failedSaves.has(f)) owe(f);
  if (unsent.size > 0) update();
  tellSaved(true);
}
/** ms; -1: not there. */
function writtenAt(path: string): number {
  const FS = (window as unknown as { FS?: { stat(p: string): { mtime: Date | number } } }).FS;
  try {
    return FS && locateFile ? new Date(FS.stat(locateFile(path)).mtime).getTime() : -1;
  } catch {
    return -1;
  }
}

/** The save sink starts uploading a file KiCad saved. */
export function hostSaveStarted(path: string): void {
  if (asked && /\.kicad_(pcb|sch)$/i.test(path)) asked.own = true;
  ledger.sending(path);
  sent(path);
  uploading.set(path, (uploading.get(path) ?? 0) + 1);
  post({ type: "saving", file: path });
  update();
}
/** True: it was older than a refused save of this file. */
function uploadEnded(path: string): boolean {
  const n = (uploading.get(path) ?? 1) - 1;
  if (n > 0) uploading.set(path, n);
  else uploading.delete(path);
  const old = outdatedUploads.get(path) ?? 0;
  if (old > 1) outdatedUploads.set(path, old - 1);
  else outdatedUploads.delete(path);
  return old > 0;
}

/** A file reached the PDM (the save sink's PUT was committed). "saved" goes out as soon as the
 *  last upload of the save is confirmed: one save of KiCad can write several files (a schematic's
 *  sheets, the project file), uploaded side by side, and is said once, with all of them. */
export function hostSaved(path: string): void {
  // Saved again meanwhile: the server has the one before. "Saved" is said of the last one.
  if (uploadEnded(path) || ledger.written(path)) {
    // Refused here, and said why; or it waits behind this one.
    if (!failedSaves.has(path)) owe(path);
  } else {
    failedSaves.delete(path);
    blockedSaves.delete(path);
    if (!savedFiles.includes(path)) savedFiles.push(path);
  }
  tellSaved();
}
/**
 * The server has what is in this file now, whenever KiCad wrote it. For the project's settings (settings-save.ts), which are compared by what is
 * in them: KiCad writes them several times in one save, with nothing new in them, and nothing is sent then. By its time alone such a file
 * counted as never sent: "Not saved" after 5 s, and no "saved" of the files beside it.
 */
export function hostUpToDate(path: string): void {
  ledger.sending(path);
  sent(path);
  failedSaves.delete(path);
  blockedSaves.delete(path);
  if (!uploading.has(path)) tellSaved();
}
/** "Saved", once nothing is on its way any more. `end`: of a save the page asked for, which always has one, also when nothing was written. */
function tellSaved(end = false): void {
  if (uploading.size > 0 || unsent.size > 0) return;
  if (asked && (!asked.own || queued > 0)) return update(); // the settings' answer, or an earlier save's: the board's is still to come
  if (asked) (askedEnds(), (end = true));
  if (!savedFiles.length && !end) return update();
  const files = savedFiles;
  savedFiles = [];
  const was = dirty;
  dirty = titleDirty || failedSaves.size > 0;
  post({ type: "saved", app: currentRoute().app ?? null, files, at: Date.now(), dirty });
  if (was !== dirty) post(dirtyMessage());
}

/** An upload the save sink gave up itself: a newer save of the same file takes its place, or nothing does and it is unsaved. */
export function hostSaveAborted(path: string): void {
  uploadEnded(path);
  if (!uploading.has(path)) owe(path);
  update();
}

/** A save the PDM did not take (the outcome PCBJam's project source gave, or a thrown error): the
 *  document stays unsaved, and the user is told "Not saved: …" (by the PDM page around the editor,
 *  or over the editor when it is open on its own). */
export function hostSaveFailed(path: string, outcome: SaveOutcomeLike | unknown): void {
  uploadEnded(path);
  refused(path, outcome);
}

/** A save KiCad made that this editor could not even start to send (save-flow.ts onNotSaved): no upload of it
 *  runs, and one of an earlier state that still does must not pass for it. */
export function hostNotSaved(path: string, reason: string, code: string): void {
  const older = uploading.get(path) ?? 0;
  if (older) outdatedUploads.set(path, older);
  refused(path, { kind: "error", message: reason, code });
}

/** What the editor itself shows of such a save: nothing where the page says it (`save-failed`), else the same plain words. */
export const saveFailureWords = (path: string, outcome: SaveOutcomeLike): string => (embedded() ? "" : notSavedMessage(path, outcome));

function refused(path: string, outcome: SaveOutcomeLike | unknown): void {
  const o: SaveOutcomeLike =
    outcome && typeof outcome === "object" && typeof (outcome as SaveOutcomeLike).kind === "string"
      ? (outcome as SaveOutcomeLike)
      : { kind: "error", message: outcome instanceof Error ? outcome.message : String(outcome) };
  const message = notSavedMessage(path, o), because = whyNotSaved(o);
  sent(path);
  // What the editor didn't send never hides that a newer version is on the server, or that a save wasn't confirmed.
  if (blockedSaves.has(path) && ["not-sent", "still-saving", "too-large-here", "unreadable", "no-memory"].includes(because.why)) return update();
  failedSaves.set(path, { ...because, message });
  if (asked?.own) askedEnds(); // refused is an end, too ("save-failed")
  if (o.kind === "conflict" || o.kind === "unknown") blockedSaves.add(path);
  else blockedSaves.delete(path);
  dirty = true;
  if (embedded()) {
    post({ type: "save-failed", file: path, message, kind: o.kind, ...because, ...(o.code ? { code: o.code } : {}), ...(blockedSaves.size ? { blocked: [...blockedSaves] } : {}) });
    post(dirtyMessage());
  } else showNotice(message, "error", 30_000);
}

/**
 * What became of the project's settings (settings-save.ts), where the user must know: the page says it in their language, an editor on its
 * own in English. `project`: the project's own settings file.
 */
const SETTINGS = {
  "same-setting": (f: string) => `The same setting was changed in another window or on another computer. ${f} now has the value saved here.`,
  "first-kept": (f: string) => `${f} was saved in another window or on another computer first. Its values stay where this project had none before: look at your settings, and change them again if they differ.`,
  "put-back": (f: string) => `A setting changed in another window has its earlier value again, saved from here (${f}). Change it once more if you want the other one.`,
  "own-project": (f: string, p: string) => `Settings not saved: KiCad keeps them in a project file named like the opened file (${f}), and this project's is ${p}. Open the schematic or board of that name to change the project's settings.`,
  "same-rule": (f: string, _p: string, r: string) => `The design rule ${r || "file"} was changed in another window or on another computer, too, so your rules weren't saved (${f}). Open Board Setup > Custom Rules and copy yours, reload the page, and change the rule again there.`,
};
export function hostSettings(why: keyof typeof SETTINGS, path: string, project = "", rule = ""): void {
  const name = (p: string) => p.split("/").pop() ?? p;
  if (embedded()) post({ type: "settings", why, file: name(path), project: name(project), ...(rule ? { rule } : {}) });
  else showNotice(SETTINGS[why](name(path), name(project), rule), why === "own-project" || why === "same-rule" ? "error" : "info", 30_000);
}

/** What else the user must know: the page says it in their language, an editor on its own in English. */
const NOTICES = {
  preparing: () => "Preparing the board for the agent and other windows. You can go on working.",
  apart: () => "Another window has this file open, with changes that aren't shown here and may not be saved. If you have changed nothing here, reload this page to get them. Otherwise look at that window before you close it.",
  "old-state": () => "This window shows an old state of the design. Reload the page to see the current one.",
  "save-board": () => "You changed a setting of the project. Save the board now (Ctrl+S): until then, a change made in the schematic's window can replace it.",
  "same-number": (p: NoticeOf) => `Two different items of this board have the same number (${p.uuid}). The agent sees only the last of them, and other windows don't get your changes before you save.`,
  "mixed-up": (p: NoticeOf) => `The agent can't work on this board: two different items have the same number (${p.uuid}: ${p.one} and ${p.other}), so a change could hit the wrong one. Delete one of the two and draw it again. You can go on drawing and saving.`,
  "not-deleted": (p: NoticeOf) => `${p.one} wasn't deleted: there is a newer version of it in the project, from another window or another person. It is back when you reload the page.`,
  "chain-unchecked": (p: NoticeOf) => `These signal chains could not be checked: ${p.one}. Finding no error doesn't mean that they are right.`,
  "not-shared": () => "The board is open in another window too, and the two can't show each other's changes. Close one of them.",
};
export type NoticeWhy = keyof typeof NOTICES;
export interface NoticeOf { uuid?: string; one?: string; other?: string }
export function hostNotice(why: NoticeWhy, of: NoticeOf = {}, ms = 30_000): { remove(): void } {
  if (!embedded()) return showNotice(NOTICES[why](of), why === "old-state" ? "error" : "info", ms);
  post({ type: "notice", why, ...of });
  return { remove: () => undefined };
}

/** Shows a sheet of the open schematic. False: it has none in that file. */
function showSheet(path: string): boolean {
  const mod = (window as unknown as { Module?: { kicadSheetsGetTree?(): unknown; kicadSheetsEnter?(path: string): unknown } }).Module;
  try {
    const raw = mod?.kicadSheetsGetTree?.();
    const tree = (typeof raw === "string" ? JSON.parse(raw) : raw) as { sheets?: { path?: unknown; file?: unknown }[] } | null | undefined;
    const sheet = tree?.sheets?.find((s) => typeof s.path === "string" && s.file === locateFile?.(path));
    if (!sheet) return false;
    mod!.kicadSheetsEnter?.(sheet.path as string);
    return true;
  } catch {
    return false;
  }
}

/** Told when the page wants everything saved (settings-save.ts). */
const beforeSave = new Set<() => void>();
export const onHostSave = (fn: () => void): void => void beforeSave.add(fn);

/** The engine's own lines: that it gets no more memory is said there, just before it aborts for a reason that no longer says so. */
let memoryRefusedAt = -Infinity;
export function hostEngineSaid(line: string): void {
  if (/Cannot enlarge memory|Failed to grow the heap/.test(line)) memoryRefusedAt = Date.now();
}
/** Its memory now. (Not `wasmMemory`: this build doesn't export it, and asking for it aborts the engine.) */
function megabytes(): number | undefined {
  const bytes = (globalThis as { Module?: { HEAPU8?: Uint8Array } }).Module?.HEAPU8?.buffer?.byteLength;
  return bytes ? Math.round(bytes / 1048576) : undefined;
}

let died = false;
/** The scheduler's own latch: `terminal` after an abort or a trap in the engine (jspi-scheduler.js; its `dead` is an orderly end). */
const engineDead = (): boolean => (globalThis as { __wxScheduler?: { terminal?: boolean } }).__wxScheduler?.terminal === true;
/**
 * An error that looks like the engine's end (error-reporting.ts). Only the engine's own word makes it one, a moment later at the most: a fault
 * of a part beside it (a simulation, the 3D service) mustn't load the editor again, and what it holds may still be saved.
 */
export function hostError(message: string): void {
  if (died) return;
  if (engineDead()) return hostDied(message);
  post({ type: "error", message: message.slice(0, 500) });
  setTimeout(() => engineDead() && hostDied(message), 500);
}
/** The wasm instance died, told once: the page loads the editor again, once a save still on its way has arrived. */
function hostDied(message: string): void {
  if (died) return;
  died = true;
  askedEnds();
  post({ type: "error", message: message.slice(0, 500), dead: true, memory: Date.now() - memoryRefusedAt < 60_000, megabytes: megabytes(), uploading: uploading.size > 0 });
  // The page takes this frame away then, and with it what is still being sent. (A file just written is handed over a moment later.)
  const over = setInterval(() => {
    if (uploading.size > 0 || unsent.size > 0) return;
    clearInterval(over);
    post({ type: "nothing-on-its-way" });
  }, 300);
}
/**
 * What PCBJam's own watch (recovery/oom-watch.ts) would answer by leaving this page through its airlock: in the PDM's page it's the page's to
 * answer, which knows the draft and tells the user. True: taken. A mere error of a script (a RangeError anywhere) leaves the engine as it is: no reason to load anything again.
 */
export function hostStopped(reason: string, what = ""): boolean {
  if (!embedded()) return false;
  if (reason === "onabort") hostDied(`Aborted(${what})`);
  else if (/Aborted\(|memory access out of bounds/i.test(what)) hostError(what);
  return true;
}

/**
 * KiCad has not opened the file (open-flow.ts `onNotOpened`): its question was answered with Cancel, or it can't read the file. An empty board or sheet
 * stands there, without a name. Nothing of it is saved, sent or shared (save-flow.ts, late-document.ts), and nobody works on it: the page covers this
 * editor and offers to load it again.
 */
let unopened: string | null = null;
export const hostIsUnopened = (): boolean => unopened !== null;
const UNOPENED = "KiCad hasn't opened this file, so the editor shows an empty one. Nothing was changed. Load the page again.";
export function hostNotOpened(path: string): void {
  if (unopened !== null || died) return;
  unopened = path;
  titleDirty = false;
  askedEnds(); // a save asked for meanwhile has this for an answer
  if (embedded()) sayUnopened();
  else showNotice(UNOPENED, "error", 24 * 3600_000);
}
const sayUnopened = () => post({ type: "not-opened", app: currentRoute().app ?? null, file: unopened });

function save(): void {
  if (died) return; // nothing is asked of an engine that stopped
  if (hostIsUnopened()) return sayUnopened();
  saveAsked();
  for (const fn of beforeSave) fn();
  if (runSave()) return; // saveRan goes on
  post({ type: "error", message: "The editor cannot save now (not ready)." });
  askedInVain();
}

/** The 3D mouse's motion and buttons, into KiCad (common/spacenav/web_spacemouse.cpp); nothing before it is up. */
interface SpaceMouseModule {
  is1SpaceMouseMove?: (...d: number[]) => void;
  is1SpaceMouseButton?: (n: number) => void;
}
function spaceMouse(data: { type?: unknown; d?: unknown; n?: unknown }): void {
  const mod = (window as unknown as { Module?: SpaceMouseModule }).Module;
  try {
    if (data.type === "spacemouse") {
      const d = data.d;
      if (Array.isArray(d) && d.length === 9 && d.every((v) => typeof v === "number" && Number.isFinite(v))) mod?.is1SpaceMouseMove?.(...(d as number[]));
    } else if (typeof data.n === "number" && Number.isInteger(data.n)) mod?.is1SpaceMouseButton?.(data.n);
  } catch {
    /* the editor is starting or stopped: the motion is dropped */
  }
}

/** The files the server doesn't have (or, with none, the open one) as the editor holds them now, as browser downloads. */
async function download(): Promise<void> {
  if (demoLocked()) {
    showNotice(DEMO_NOTICE);
    post({ type: "downloaded", files: [], error: DEMO_NOTICE });
    return;
  }
  if (hostIsUnopened()) return post({ type: "downloaded", files: [], error: UNOPENED });
  const FS = (window as unknown as { FS?: { readFile(p: string): Uint8Array } }).FS;
  const refused = [...new Set([...blockedSaves, ...failedSaves.keys()])];
  const files = refused.length ? refused : [currentRoute().file].filter((f): f is string => !!f);
  if (!FS || !locateFile || !files.length) {
    post({ type: "downloaded", files: [], error: "The editor can't hand out its files now." });
    return;
  }
  // KiCad writes its current state into its memory file system (a blocked file isn't uploaded).
  if (!died) runSave(); // (it can't: what it saved last)
  await new Promise((r) => setTimeout(r, 300));
  const done: string[] = [];
  for (const f of files) {
    try {
      const bytes = FS.readFile(locateFile(f));
      const a = document.createElement("a");
      a.href = URL.createObjectURL(new Blob([bytes as BlobPart], { type: "application/octet-stream" }));
      a.download = f.split("/").pop() || f;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(a.href), 60_000);
      done.push(f);
    } catch {
      /* not in memory */
    }
  }
  post({ type: "downloaded", files: done, ...(done.length ? {} : { error: "The file isn't in the editor's memory." }) });
}

/** For the unit tests (host-bridge-save.test.ts): the title changed. */
export const _hostTitle = readTitle;
/** For the unit tests (demo-lock.test.ts). */
export const _hostDownload = download;

// ---------------------------------------------------------------- the stall watchdog
//
// KiCad dispatches nothing while one of its handlers is parked on a wait (wxwidgets/src/wasm/
// evtloop.cpp). Most parks are short or are the user's own: a dialog open (a "modal"/"nested"
// wait), a library loading (waits resolving one after another), the paste/duplicate move, whose
// loop sleeps and drains the input on every turn (a "sleep" wait coming and going). A handler that
// has been parked STALL_MS with none of those, and no wait resolved meanwhile, is a stuck editor:
// the page is told ("stalled"), and offers to save and reload instead of a silent freeze. It
// resumes by itself sometimes: "stall-over".

interface SchedulerDump {
  dead?: boolean;
  waitsResolved?: number;
  suspendedActivations?: Array<{ id: number | string; kind: string; waitKind: string | null; suspendedMs: number }>;
}
/** A park this long, with nothing moving, is a stuck editor (a test may lower it: window.__is1StallMs). */
export const STALL_MS = 20_000;

/** What the dump says, for the watchdog: the longest park that counts, or null when KiCad is moving. */
export function stuckFor(dump: SchedulerDump | undefined, quietMs: number): { ms: number; on: string } | null {
  const acts = dump?.suspendedActivations ?? [];
  // A dialog open, or a loop that keeps turning (its sleeps come and go): the user's or KiCad's own work.
  if (acts.some((a) => a.waitKind === "modal" || a.waitKind === "nested" || a.waitKind === "sleep")) return null;
  // The library context's coroutine lives parked by design, and the main loop parks on every frame.
  const parked = acts.filter((a) => !(a.kind === "libctx" && a.waitKind === "libctx") && a.waitKind !== "frame");
  if (!parked.length) return null;
  const worst = parked.reduce((x, y) => (y.suspendedMs > x.suspendedMs ? y : x));
  // Waits resolving (a library loading, files arriving) is progress even with a long park.
  const ms = Math.min(worst.suspendedMs, quietMs);
  return { ms, on: `${worst.kind}/${worst.waitKind ?? "?"}` };
}

function startStallWatchdog(): void {
  let lastResolved = -1;
  let quietSince = Date.now();
  let told = false;
  setInterval(() => {
    const S = (globalThis as { __wxScheduler?: { dump(): SchedulerDump } }).__wxScheduler;
    if (!S || document.visibilityState !== "visible") return; // a hidden tab gets no frames: not a stall
    let dump: SchedulerDump | undefined;
    try {
      dump = S.dump();
    } catch {
      return;
    }
    if (dump?.dead) return; // the instance died: "error" says so
    const now = Date.now();
    if (dump?.waitsResolved !== lastResolved) {
      lastResolved = dump?.waitsResolved ?? -1;
      quietSince = now;
    }
    const limit = Number((window as unknown as { __is1StallMs?: number }).__is1StallMs) || STALL_MS;
    const stuck = stuckFor(dump, now - quietSince);
    if (stuck && stuck.ms >= limit) {
      if (!told) {
        told = true;
        post({ type: "stalled", seconds: Math.round(stuck.ms / 1000), on: stuck.on, dirty });
      }
    } else if (told) {
      told = false;
      post({ type: "stall-over" });
    }
  }, 1000);
}

// ---------------------------------------------------------------- the keyboard comes back with a click
//
// wx's mouse handlers on the editor's canvases cancel every mousedown (preventDefault: KiCad owns
// the button, no text selection or drag image), and that is also what would move the browser's
// focus back into this frame. Once the focus left it (a click on the iS1 PDM page around it, or
// on another window), clicks on KiCad's canvas still reached KiCad but every key went to the page:
// no hotkey, no Escape, a paste or a tool that could not be left; and wx, still thinking its canvas
// had the focus, never asked for it again. A press anywhere in the editor takes the focus back
// first (capture phase, before wx sees the press): the schematic and board canvases, the 3D
// viewer, the calculator, KiCad's dialogs.
export function takeFocusBack(doc: { hasFocus(): boolean }, win: { focus(): void }): boolean {
  if (doc.hasFocus()) return false;
  win.focus();
  return true;
}

function returnFocusOnPress(): void {
  const onPress = () => {
    takeFocusBack(document, window);
  };
  window.addEventListener("pointerdown", onPress, true);
  window.addEventListener("touchstart", onPress, { capture: true, passive: true });
}

// ---------------------------------------------------------------- right click belongs to KiCad
//
// wx's DOM widgets suppress the browser's context menu themselves (wx-dom.js), but everything wx
// draws on its own canvases (the hierarchy navigator, the layer manager, the properties panel,
// grids, toolbars, the drawing canvas) let the browser's menu (Back, Reload, Save as, Inspect…)
// open over KiCad's. The browser's menu is kept only in text fields (copy, paste). Only the
// contextmenu event is cancelled: the right button's mousedown/mouseup, which KiCad's menus come
// from, go on to wx untouched.
export function keepsBrowserMenu(target: unknown): boolean {
  const el = target as { tagName?: string; isContentEditable?: boolean; type?: string; readOnly?: boolean } | null;
  if (!el || typeof el.tagName !== "string") return false;
  if (el.isContentEditable) return true;
  if (el.tagName === "TEXTAREA") return true;
  if (el.tagName !== "INPUT") return false;
  return !/^(button|checkbox|radio|range|color|file|image|submit|reset|hidden)$/i.test(el.type ?? "text");
}

function suppressBrowserMenu(): void {
  window.addEventListener(
    "contextmenu",
    (ev) => {
      if (!keepsBrowserMenu(ev.target)) ev.preventDefault();
    },
    true,
  );
}

// ---------------------------------------------------------------- entries that freeze a tool
//
// PCB Calculator > Help > List Hotkeys... (and its Ctrl+F1) froze the calculator's tab for good,
// then the browser killed it: KiCad's hotkey list asks the schematic and PCB KiFACEs for their
// actions without a null check, and the calculator's program has neither. Until the C++ checks
// them (next wasm build), the calculator's menu doesn't show it and the key doesn't reach KiCad. The
// schematic, PCB, symbol and footprint editors show the list (they have the editors' actions).
export function toolOfPath(pathname: string): string {
  const m = /\/-\/([a-z_]+)\/?$/.exec(pathname);
  return m ? m[1]! : "";
}

export function hiddenMenuEntry(tool: string, rowText: string): boolean {
  if (tool !== "calculator") return false;
  return /^(\u2713 )?\s*List Hotkeys\b/.test(rowText.trimStart());
}

export function hiddenKey(tool: string, ev: { key: string; ctrlKey: boolean; metaKey: boolean }): boolean {
  return tool === "calculator" && ev.key === "F1" && (ev.ctrlKey || ev.metaKey);
}

function hideFreezingEntries(): void {
  const tool = toolOfPath(location.pathname);
  if (tool !== "calculator" || typeof MutationObserver === "undefined") return;
  const sweep = (pop: Element) => {
    for (const row of Array.from(pop.children) as HTMLElement[]) {
      if (hiddenMenuEntry(tool, row.textContent ?? "")) row.style.display = "none";
    }
  };
  new MutationObserver((records) => {
    for (const r of records) {
      for (const n of Array.from(r.addedNodes)) {
        if (n instanceof HTMLElement && n.classList.contains("wx-menu-popup")) sweep(n);
      }
    }
  }).observe(document.body, { childList: true });
  window.addEventListener(
    "keydown",
    (ev) => {
      if (!hiddenKey(tool, ev)) return;
      ev.preventDefault();
      ev.stopImmediatePropagation();
    },
    true,
  );
}

export function initHostBridge(): void {
  // Notices from modules that don't import this one (the company library source).
  if (!noticesOn && typeof window !== "undefined") {
    noticesOn = true;
    suppressBrowserMenu();
    if (document.body) hideFreezingEntries();
    else document.addEventListener("DOMContentLoaded", hideFreezingEntries, { once: true });
    // The library editors' files (libraries, lib tables, rules) saved like documents.
    startProjectFileSync();
    window.addEventListener("is1-ecad:notice", (e) => {
      const d = (e as CustomEvent<{ text?: unknown; kind?: unknown; why?: unknown }>).detail;
      if (d && typeof d.why === "string" && Object.hasOwn(NOTICES, d.why)) hostNotice(d.why as NoticeWhy);
      else if (d && typeof d.text === "string") showNotice(d.text, d.kind === "error" ? "error" : "info");
    });
  }
  if (started || !embedded()) return;
  started = true;
  (window as unknown as { __is1StillWaits?: () => boolean }).__is1StillWaits = hostStillWaits;

  window.addEventListener("message", (event: MessageEvent) => {
    if (event.origin !== location.origin || event.source !== window.parent) return;
    const data = event.data as { target?: unknown; type?: unknown; id?: unknown; tool?: unknown; args?: unknown; agreed?: unknown; own?: unknown; d?: unknown; n?: unknown; file?: unknown } | null;
    // "query" may come without a target; everything else must name the editor.
    if (!data || typeof data !== "object" || (data.target !== undefined && data.target !== SOURCE)) return;
    if (data.type === "query") {
      readTitle();
      post(dirtyMessage());
      return;
    }
    if (data.target !== SOURCE) return;
    if (data.type === "spacemouse" || data.type === "spacemouse-button") spaceMouse(data);
    else if (data.type === "save") save();
    else if (data.type === "show-sheet" && typeof data.file === "string") post({ type: "sheet", file: data.file, ok: showSheet(data.file) });
    else if (data.type === "download") void download();
    else if (data.type === "settle") settle.watch("ask", typeof data.id === "string" || typeof data.id === "number" ? data.id : undefined);
    else if (data.type === "tools") {
      void agentTools().then(
        async (tools) => {
          // What its check can do goes along: the page waits, or draws a bar and goes on (agent-drc.ts Abilities).
          const checks = await tools.checkAbilities();
          post({ type: "tools", tools: demoLocked() ? demoToolSpecs(tools.toolSpecs()) : tools.toolSpecs(), checks });
        },
        () => post({ type: "tools", tools: [], error: "The agent tools could not be loaded" }),
      );
    } else if (data.type === "call") {
      const id = typeof data.id === "string" || typeof data.id === "number" ? data.id : null;
      const answer = (reply: Record<string, unknown>) => post({ type: "result", id, ...reply });
      if (typeof data.tool !== "string") { answer({ ok: false, error: "A call names its tool" }); return; }
      const tool = data.tool;
      const refused = hostIsUnopened() ? UNOPENED : demoLocked() ? demoRefusal(tool, data.args) : null;
      if (refused) { answer({ ok: false, error: refused }); return; }
      const asksSelection = tool === "ecad_inspect" && (data.args as { action?: unknown } | undefined)?.action === "selection" ? 1 : 0;
      // After the answer: "settled" with the call's id, once what the call set off has come to rest.
      const done = (reply: Record<string, unknown>) => {
        callsRunning--;
        askingSelection -= asksSelection;
        answer(reply);
        settle.watch("call", id ?? undefined);
      };
      callsRunning++;
      askingSelection += asksSelection;
      void agentTools()
        .then((tools) => tools.callTool(tool, data.args, agreedOf(data.agreed), data.own === true))
        .then(
          (out) => done({ ok: true, result: out.result, ...(out.files && !demoLocked() ? { files: out.files } : {}) }),
          (error) => done({ ok: false, error: error instanceof Error ? error.message : String(error) }),
        );
    }
  });

  startStallWatchdog();
  // The shared document comes after "ready", and another one with another file: listened to as soon as it is there.
  setInterval(docMark, 1000);
  returnFocusOnPress();
  noteInput();
  window.addEventListener("pcbjam:test-action-done", saveRan);

  // The title: the <title> element's text, or a new <title> element.
  const watch = new MutationObserver(readTitle);
  watch.observe(document.head, { childList: true, subtree: true, characterData: true });
  readTitle();

  const sendReady = () => {
    usable = true;
    post({ type: "ready", app: currentRoute().app ?? null });
    readyAt = Date.now();
    settle.watch("boot");
  };
  if (performance.getEntriesByName(READY_MARK, "mark").length) sendReady();
  else {
    try {
      const observer = new PerformanceObserver(() => {
        if (performance.getEntriesByName(READY_MARK, "mark").length) {
          observer.disconnect();
          sendReady();
        }
      });
      observer.observe({ type: "mark", buffered: true });
    } catch {
      /* no PerformanceObserver: no ready message */
    }
  }
}
