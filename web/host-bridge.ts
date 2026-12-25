// iS1 ECAD Editor: messages between the editor and the iS1 PDM page that shows it in an iframe
// (same origin). Plain postMessage, nothing else. Copied to web/standalone/src/lib/host-bridge.ts
// by scripts/is1-ecad/rebrand.py; started from main.tsx. docs/is1-ecad.md lists the messages.
//
// To the parent (targetOrigin = location.origin), all with source: "is1-ecad":
//   { type: "ready", app }                         the editor can be used (load trace ui:ready)
//   { type: "dirty", dirty, app, file? }           the open document's modified state changed
//   { type: "saved", files: [paths], at, dirty }   files were written to the PDM (PUT committed); dirty:
//                                                  still unsaved (another file's save was refused)
//   { type: "save-failed", file, message }         a save the PDM did not take (413, 403, no answer, a
//                                                  conflict): "Not saved: …"; the document stays unsaved
//                                                  (dirty: true, `error` in the dirty message) until
//                                                  that file is saved again
//   { type: "error", message }                     the wasm instance died (terminal error)
//   { type: "downloaded", files: [names] }         "download" done (or files: [] and error)
//   save-failed and dirty carry blocked: [paths]   files the editor will not save again this session
//                                                  (a newer version on the server): offer "download"
// From the parent (event.origin === location.origin, event.source === window.parent):
//   { target: "is1-ecad", type: "save" }           what Ctrl+S does (KiCad's common.Control.save)
//   { type: "query" } (target optional)            answered with a "dirty" message
//   { target: "is1-ecad", type: "download" }       the blocked files as the editor holds them now
//                                                  (KiCad saves into its own memory first), downloaded
//                                                  by the browser: nothing is lost
//   { target: "is1-ecad", type: "tools" }          answered { type: "tools", tools: [{ name,
//                                                  description, input_schema, effect, actions }] }
//                                                  (group tools: args { action, args }; ecad_help)
//   { target: "is1-ecad", type: "call", id, tool, args }
//                                                  answered { type: "result", id, ok, result?, error?,
//                                                  files?: [{ name, mime, base64 }] (exports, for the page) }
//
// The modified state is KiCad's own: its frames put "*" in front of their title while the
// content is modified (UpdateTitle / IsContentModified), and the wx port shows the top frame's
// title as the page's title. Saving clears it again, before the save reaches the PDM: the document
// stays unsaved here while its upload is under way (uploading) and becomes saved when the PDM
// confirms it, with the "saved" message at once (no delay); a save the PDM refused keeps it unsaved
// (failedSaves) until the file is saved again.

import { currentRoute } from "./error-reporting";
import { notSavedMessage, type SaveOutcomeLike } from "./is1-save-failure";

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
const failedSaves = new Map<string, string>();
/** Of those, the ones the editor won't save again this session (a conflict: someone else's version). */
const blockedSaves = new Set<string>();
/** Where KiCad keeps a project file in its memory file system (set by ToolPage). */
let locateFile: ((relPath: string) => string) | null = null;
export function setHostFileLocator(fn: (relPath: string) => string): void {
  locateFile = fn;
}
let savedFiles: string[] = [];
/** Uploads of a save under way, by file (one KiCad save can write several: a schematic's sheets). */
const uploading = new Map<string, number>();

const embedded = () => typeof window !== "undefined" && window.parent && window.parent !== window;

function post(message: Record<string, unknown>): void {
  if (!embedded()) return;
  try {
    window.parent.postMessage({ source: SOURCE, ...message }, location.origin);
  } catch {
    /* a closed or foreign parent: nothing to tell */
  }
}

function dirtyMessage(): Record<string, unknown> {
  const failed = [...failedSaves.keys()];
  const file = currentRoute().file ?? failed[0];
  const error = [...failedSaves.values()].pop();
  const blocked = [...blockedSaves];
  return { type: "dirty", dirty, app: currentRoute().app ?? null, ...(file ? { file } : {}), ...(error ? { error, failed } : {}), ...(blocked.length ? { blocked } : {}) };
}

function update(): void {
  const now = titleDirty || failedSaves.size > 0 || uploading.size > 0;
  if (now === dirty) return;
  dirty = now;
  post(dirtyMessage());
}

function readTitle(): void {
  titleDirty = /^\s*\*/.test(document.title);
  update();
}

/** A short notice over the editor (left out of problem-report screenshots), for what the user must know. */
export function showNotice(text: string, kind: "error" | "info" = "info", ms = 12_000): void {
  if (typeof document === "undefined" || !document.body) return;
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
}

/** The save sink starts uploading a file KiCad saved. */
export function hostSaveStarted(path: string): void {
  uploading.set(path, (uploading.get(path) ?? 0) + 1);
  update();
}
function uploadEnded(path: string): void {
  const n = (uploading.get(path) ?? 1) - 1;
  if (n > 0) uploading.set(path, n);
  else uploading.delete(path);
}

/** A file reached the PDM (the save sink's PUT was committed). "saved" goes out as soon as the
 *  last upload of the save is confirmed: one save of KiCad can write several files (a schematic's
 *  sheets, the project file), uploaded side by side, and is said once, with all of them. */
export function hostSaved(path: string): void {
  uploadEnded(path);
  failedSaves.delete(path);
  blockedSaves.delete(path);
  if (!savedFiles.includes(path)) savedFiles.push(path);
  if (uploading.size > 0) return;
  const files = savedFiles;
  savedFiles = [];
  const was = dirty;
  dirty = titleDirty || failedSaves.size > 0;
  post({ type: "saved", files, at: Date.now(), dirty });
  if (was !== dirty) post(dirtyMessage());
}

/** An upload the save sink gave up itself (a newer save of the same file replaced it). */
export function hostSaveAborted(path: string): void {
  uploadEnded(path);
  update();
}

/** A save the PDM did not take (the outcome PCBJam's project source gave, or a thrown error): the
 *  document stays unsaved, and the user is told "Not saved: …" (by the PDM page around the editor,
 *  or over the editor when it is open on its own). */
export function hostSaveFailed(path: string, outcome: SaveOutcomeLike | unknown): void {
  const o: SaveOutcomeLike =
    outcome && typeof outcome === "object" && typeof (outcome as SaveOutcomeLike).kind === "string"
      ? (outcome as SaveOutcomeLike)
      : { kind: "error", message: outcome instanceof Error ? outcome.message : String(outcome) };
  const message = notSavedMessage(path, o);
  uploadEnded(path);
  failedSaves.set(path, message);
  if (o.kind === "conflict" || o.kind === "unknown") blockedSaves.add(path);
  else blockedSaves.delete(path);
  dirty = true;
  if (embedded()) {
    post({ type: "save-failed", file: path, message, kind: o.kind, ...(blockedSaves.size ? { blocked: [...blockedSaves] } : {}) });
    post(dirtyMessage());
  } else showNotice(message, "error", 30_000);
}

/** The wasm instance died: the host should offer a reload, not a save. */
export function hostError(message: string): void {
  post({ type: "error", message: message.slice(0, 500) });
}

function save(): void {
  const mod = (window as unknown as { Module?: { kicadTestRunAction?: (name: string) => boolean } }).Module;
  let ok = false;
  try {
    ok = !!mod?.kicadTestRunAction?.(SAVE_ACTION);
  } catch {
    ok = false;
  }
  if (!ok) post({ type: "error", message: "The editor cannot save now (not ready)." });
}

/** The blocked files (or, with none, the open one) as the editor holds them now, as browser downloads. */
async function download(): Promise<void> {
  const FS = (window as unknown as { FS?: { readFile(p: string): Uint8Array } }).FS;
  const files = blockedSaves.size ? [...blockedSaves] : [currentRoute().file].filter((f): f is string => !!f);
  if (!FS || !locateFile || !files.length) {
    post({ type: "downloaded", files: [], error: "The editor can't hand out its files now." });
    return;
  }
  // KiCad writes its current state into its memory file system (a blocked file isn't uploaded).
  const mod = (window as unknown as { Module?: { kicadTestRunAction?: (name: string) => boolean } }).Module;
  try {
    mod?.kicadTestRunAction?.(SAVE_ACTION);
  } catch {
    /* what it saved last */
  }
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

export function initHostBridge(): void {
  // Notices from modules that don't import this one (the company library source).
  if (!noticesOn && typeof window !== "undefined") {
    noticesOn = true;
    window.addEventListener("is1-ecad:notice", (e) => {
      const d = (e as CustomEvent<{ text?: unknown; kind?: unknown }>).detail;
      if (d && typeof d.text === "string") showNotice(d.text, d.kind === "error" ? "error" : "info");
    });
  }
  if (started || !embedded()) return;
  started = true;

  window.addEventListener("message", (event: MessageEvent) => {
    if (event.origin !== location.origin || event.source !== window.parent) return;
    const data = event.data as { target?: unknown; type?: unknown; id?: unknown; tool?: unknown; args?: unknown } | null;
    // "query" may come without a target; everything else must name the editor.
    if (!data || typeof data !== "object" || (data.target !== undefined && data.target !== SOURCE)) return;
    if (data.type === "query") {
      readTitle();
      post(dirtyMessage());
      return;
    }
    if (data.target !== SOURCE) return;
    if (data.type === "save") save();
    else if (data.type === "download") void download();
    else if (data.type === "tools") {
      void agentTools().then(
        (tools) => post({ type: "tools", tools: tools.toolSpecs() }),
        () => post({ type: "tools", tools: [], error: "The agent tools could not be loaded" }),
      );
    } else if (data.type === "call") {
      const id = typeof data.id === "string" || typeof data.id === "number" ? data.id : null;
      const answer = (reply: Record<string, unknown>) => post({ type: "result", id, ...reply });
      if (typeof data.tool !== "string") { answer({ ok: false, error: "A call names its tool" }); return; }
      const tool = data.tool;
      void agentTools()
        .then((tools) => tools.callTool(tool, data.args))
        .then(
          (out) => answer({ ok: true, result: out.result, ...(out.files ? { files: out.files } : {}) }),
          (error) => answer({ ok: false, error: error instanceof Error ? error.message : String(error) }),
        );
    }
  });

  // The title: the <title> element's text, or a new <title> element.
  const watch = new MutationObserver(readTitle);
  watch.observe(document.head, { childList: true, subtree: true, characterData: true });
  readTitle();

  const sendReady = () => post({ type: "ready", app: currentRoute().app ?? null });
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
