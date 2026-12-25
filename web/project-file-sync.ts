// iS1 ECAD Editor: the project's library files reach iS1 PDM like its documents. Copied to
// web/standalone/src/lib/is1-project-file-sync.ts by scripts/is1-ecad/rebrand.py; started by the
// host bridge.
//
// Only KiCad's document saves (schematic sheets, board, .kicad_pro: kicadCollabOnSave in the
// fork's eeschema/files-io.cpp and pcbnew/files.cpp) were uploaded. What the Symbol and Footprint
// Editors write into the project (a library's .kicad_sym, a .pretty folder's .kicad_mod, the
// sym-lib-table / fp-lib-table rows of "New Library…" or "Manage Libraries") and the board's
// custom rules (.kicad_dru) stayed in the browser's memory: not in the draft, not checked in by
// Save to PDM, gone on reload. Each such file KiCad finishes writing in the project folder now goes
// to the same save sink (window.kicadCollab.onSave), so it is uploaded, reported to the PDM page
// and checked in like a document.
//
// "Finishes writing": KiCad writes to a sibling temp file and renames it over the target
// (SIBLING_TEMP_FILE, common/richio.cpp), so a rename onto a synced name counts; a plain write
// counts when its descriptor (opened for writing) is closed, never per write call. Files the page
// itself stages into memory (FS.writeFile / createDataFile: loading the project, a peer's change)
// are not KiCad's writes and are not reported. What KiCad deletes in a library (a footprint taken out of it, or renamed: written under
// the new name, then the old file deleted; a design block's folder) is told apart (`gone`): project-file-gone.ts deletes it in the draft.
// Documents keep their own hook (no double report).

/** The project files of the library editors and the board's rules, as iS1 PDM's draft takes them. */
const SYNCED = /(\.(kicad_sym|kicad_mod|kicad_dru)|(^|\/)(sym-lib-table|fp-lib-table|design-block-lib-table)|\.kicad_block\/[^/]+\.(kicad_sch|kicad_pcb|json))$/i;
/** Of those, what KiCad deletes when something is taken out of a library. (Not a table or the rules: KiCad may write them anew that way.) */
const DELETABLE = /(\.(kicad_sym|kicad_mod)|\.kicad_block\/[^/]+\.(kicad_sch|kicad_pcb|json))$/i;
/** A file inside a project's own folder (never KiCad's built-in libraries, never the projects home itself). */
const IN_PROJECT = /^\/home\/kicad\/documents\/kicad\/[^/]+\/projects\/[^/]+\/./;

export function isSyncedProjectFile(path: string): boolean {
  return IN_PROJECT.test(path) && SYNCED.test(path) && !/(^|\/)_autosave-|\.bak$|~$/.test(path);
}

interface FsStream {
  path?: string;
  flags?: number;
}
export interface SyncFs {
  close(stream: FsStream): unknown;
  rename(from: string, to: string): unknown;
  unlink?(path: string): unknown;
  writeFile?: (...a: unknown[]) => unknown;
  createDataFile?: (...a: unknown[]) => unknown;
  analyzePath?: (p: string) => { exists: boolean };
  __is1FileSync?: boolean;
}

/** O_WRONLY | O_RDWR: a descriptor that could write. */
const WRITE_MODES = 3;

/**
 * Wrap the file system so every library/table file KiCad finishes writing in the project folder is
 * reported (once per turn of the event loop and path) to `report`, and every one it deletes there to `gone`. Returns false when already done.
 */
export function wrapFsForProjectSync(fs: SyncFs, report: (absPath: string) => void, defer: (fn: () => void) => void = (fn) => setTimeout(fn, 0), gone: (absPath: string) => void = () => undefined): boolean {
  if (fs.__is1FileSync) return false;
  fs.__is1FileSync = true;
  let staging = 0;
  const pending = new Set<string>();
  (fs as { __is1Quiet?: <T>(what: () => T) => T }).__is1Quiet = (what) => {
    staging++;
    try {
      return what();
    } finally {
      staging--;
    }
  };
  const queue = (path: string) => {
    if (staging > 0 || !isSyncedProjectFile(path) || pending.has(path)) return;
    pending.add(path);
    defer(() => {
      pending.delete(path);
      // A temp file renamed away meanwhile is not there any more: only what stays is reported.
      if (fs.analyzePath && !fs.analyzePath(path).exists) return;
      report(path);
    });
  };
  const lost = new Set<string>();
  const queueGone = (path: string) => {
    if (staging > 0 || !isSyncedProjectFile(path) || !DELETABLE.test(path) || lost.has(path)) return;
    lost.add(path);
    defer(() => {
      lost.delete(path);
      // Deleted to be written anew: it is there again.
      if (!fs.analyzePath || fs.analyzePath(path).exists) return;
      gone(path);
    });
  };
  if (fs.unlink) {
    const unlink = fs.unlink.bind(fs);
    fs.unlink = (path: string) => {
      const r = unlink(path);
      queueGone(path);
      return r;
    };
  }
  const close = fs.close.bind(fs);
  fs.close = (stream: FsStream) => {
    const path = stream?.path;
    const wrote = typeof stream?.flags === "number" && (stream.flags & WRITE_MODES) !== 0;
    const r = close(stream);
    if (path && wrote) queue(path);
    return r;
  };
  const rename = fs.rename.bind(fs);
  fs.rename = (from: string, to: string) => {
    const r = rename(from, to);
    queue(to);
    queueGone(from);
    return r;
  };
  for (const name of ["writeFile", "createDataFile"] as const) {
    const real = fs[name];
    if (typeof real !== "function") continue;
    fs[name] = (...a: unknown[]) => {
      staging++;
      try {
        return real.apply(fs, a);
      } finally {
        staging--;
      }
    };
  }
  return true;
}

let whenGone: ((absPath: string) => void) | null = null;
/** KiCad has deleted a library's file of the project (ToolPage). */
export function onProjectFileGone(fn: ((absPath: string) => void) | null): void {
  whenGone = fn;
}
/** What the page itself takes out of the editor's memory (kicad-runner.ts unstageFile) is no deletion of the user's. */
export function withoutTelling<T>(fs: object, what: () => T): T {
  const f = fs as { __is1Quiet?: <U>(what: () => U) => U };
  return f.__is1Quiet ? f.__is1Quiet(what) : what();
}

/** Started once (the host bridge): waits for the editor's file system, then wraps it. */
export function startProjectFileSync(): void {
  if (typeof window === "undefined") return;
  const w = window as unknown as { FS?: SyncFs; kicadCollab?: { onSave?: (p: string) => void } };
  const report = (p: string) => {
    try {
      w.kicadCollab?.onSave?.(p);
    } catch (e) {
      console.warn(`[is1] library file not handed to the save: ${p}`, e);
    }
  };
  const gone = (p: string) => {
    if (whenGone) whenGone(p);
    else console.warn(`[is1] deleted in KiCad, and nobody takes it: ${p}`);
  };
  const tryWrap = () => {
    if (!w.FS || typeof w.FS.close !== "function" || typeof w.FS.rename !== "function") return false;
    wrapFsForProjectSync(w.FS, report, undefined, gone);
    return true;
  };
  if (tryWrap()) return;
  const t = setInterval(() => {
    if (tryWrap()) clearInterval(t);
  }, 250);
}
