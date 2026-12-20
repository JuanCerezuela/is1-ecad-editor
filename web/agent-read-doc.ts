// iS1 ECAD Editor: which document the agent's reads use (agent-tools.ts). Copied to
// web/standalone/src/lib/agent-read-doc.ts by scripts/is1-ecad/rebrand.py. No imports: the
// document type and the file access come from the caller (unit test: agent-read-doc.test.ts).
//
// The reads go through the shared document of the board or of the sheet on screen. A writer's
// session fills it from KiCad; a read-only view (Open read-only, a reader, mode=view) leaves it
// empty, while KiCad shows the file it loaded. There the file stands in: the same items, ids and
// layout (PCBJam's fileToDoc and docToY build it), so find_components, component, nets,
// read_items, select and highlight answer in a view as they do while editing. Nothing changes in a
// read-only view, so the file is what KiCad shows; a new file (another sheet, a reload) is read again.

export interface ReadDocDeps<D> {
  /** A read-only session (window.__is1EcadReadOnly, set by WasmTool): only there the file stands in. */
  readOnly: boolean;
  /** The shared document (window.__pcbjamCollabDoc), or null. */
  shared: D | null;
  /** Items in a document. */
  items(doc: D): number;
  /** The editor file system's path of what is on screen (the board, or the sheet shown), or null. */
  shownFile(): string | null;
  /** A file's text and a stamp that changes with it (time, size), or null when it can't be read. */
  readFile(path: string): { text: string; stamp: string } | null;
  /** A document built from a file's text. */
  build(text: string): D;
}

export interface ReadDoc<D> {
  doc: D;
  /** Where the items come from: "shared" (the live document), "file" (KiCad's file of what is on screen). */
  from: "shared" | "file";
  file?: string;
}

/** A chooser with its own cache of the last file's document. */
export function readDocChooser<D>(): (deps: ReadDocDeps<D>) => ReadDoc<D> | null {
  let cache: { key: string; doc: D } | null = null;
  return (deps) => {
    const shared = deps.shared;
    // Editing: always the shared document (a sheet still loading, or an empty one, is not read-only).
    if (!deps.readOnly) return shared ? { doc: shared, from: "shared" } : null;
    if (shared && deps.items(shared) > 0) return { doc: shared, from: "shared" };
    const path = deps.shownFile();
    const f = path ? deps.readFile(path) : null;
    if (!path || !f) return shared ? { doc: shared, from: "shared" } : null;
    const key = `${path}\u0000${f.stamp}\u0000${f.text.length}`;
    if (cache?.key !== key) cache = { key, doc: deps.build(f.text) };
    return { doc: cache.doc, from: "file", file: path };
  };
}

/**
 * Why the agent may not change the design here, or null when it may: a read-only session (Open
 * read-only, a reader, mode=view, someone else's check-out) changes nothing, whichever document its
 * reads come from. Its shared document is empty there (or, while the file can't be read yet, the
 * only document there is): a change made into it would show in the editor and could never be saved.
 */
export function changeRefusal(readOnly: boolean): string | null {
  return readOnly ? "This is a read-only view: nothing can be changed here. Open the design to edit it (check it out) and ask again" : null;
}

/**
 * Whether a call waits for the shared document before it runs (agent-tools.ts editorSettled: at
 * most 30 s, for a call that comes while the editor is still loading). Import non-KiCad project
 * runs in an editor booted WITHOUT a file: it makes the design, there is no document to wait for,
 * and none ever comes there, so every import began with half a minute of nothing.
 */
export function waitsForDocument(tool: string): boolean {
  return tool !== "ecad_import_project" && tool !== "ecad_import_altium";
}
