// iS1 ECAD Editor: the tools an agent (iS1 Agent's Copilot, or the PDM's own models) uses on
// the open KiCad design, through the PDM page (lib/host-bridge.ts: "tools" and "call"). Copied
// to web/standalone/src/lib/agent-tools.ts by scripts/is1-ecad/rebrand.py, loaded on demand.
//
// Everything goes through what PCBJam already has for its plugins, nothing of KiCad is
// reimplemented here:
//   reading   the shared document of the board / the shown sheet (window.__pcbjamCollabDoc,
//             the Y.Doc WasmTool binds), items rendered back to KiCad's text (renderItem)
//   viewing   plugins/selection.ts, highlight.ts, frame.ts (KiCad's selection, highlight, view)
//   changing  plugins/edits.ts: one native KiCad commit per change (undo with Ctrl+Z, marks the
//             document modified, reaches collaborators), plugins/update-pcb.ts for Update PCB
// docs/is1-ecad.md lists the tools.

import * as Y from "yjs";
import {
  args,
  docToY,
  fileToDoc,
  field,
  fields,
  kicadItemsMap,
  parseSexpr,
  printSexpr,
  projectPath,
  renderItem,
  unquoteAtom,
  yToItemUnchecked,
  Y_KDOC_LAYOUT,
  type KicadItem,
  type SNode,
  type Slot,
} from "@pcbjam/shared";
import { applyEdit, editError, editModule, validateEdit, type EditRequest } from "@/plugins/edits";
import { selectItems } from "@/plugins/selection";
import { highlight } from "@/plugins/highlight";
import { frameView, hierarchyRefs } from "@/plugins/frame";
import { updatePcb } from "@/plugins/update-pcb";
import { getLocalSelection } from "@/wasm/collab/local-selection";
import { parseSheetsState } from "@/components/SheetPanel";
import { markDeliberateNavigation } from "@/components/wasm-tool/quit-hook";
import { documentNeeded } from "./host-bridge";
import { ENGINE_TOOLS, engine as engineOp, checkAbilities, designChanged, docState, drcRuns, inBackground, lastDrc, lastErc, noSchematic, pendingDrc, runDrc, runErc, startDrc } from "./agent-engine-tools";
import * as R from "./agent-reports";
import { BoardFile, changeRefusal, idsOfRefs, netMembers, netPads, partName, partOf, partsOf, pinsOf, readDocChooser, unitName, waitsForDocument, type DocItems, type Node, type Part, type Pin } from "./agent-read-doc";
import { checkArgs } from "./agent-args";
import { comparison, changeDuringCheck, drcChoice, NOT_CHECKED, resultWithin, withoutSchematic } from "./agent-drc";
import { memfsProjectDir } from "@/wasm/constants";
import { createDocumentAPI } from "@/plugins/document-api";
import { editSize } from "@/plugins/edits";
import { placeClipboard } from "@/plugins/placement";
import { browserExportsAvailable, runBrowserExports, type BrowserExportRun } from "@/plugins/browser-exports";
import { subscribeLocalSelection } from "@/wasm/collab/local-selection";
import { EDIT_LIMITS, type ExportOptions } from "@pcbjam/plugin-platform/api";
import { currentRoute } from "./error-reporting";
import { withBase } from "./base-path";
import { updateQuestion } from "./is1-update-lines";
import { agentWords, agreedList, saidYes, setAgreed, withoutFileBytes, type Agreed } from "./agent-safety";

export type Effect = "read" | "view" | "change";
export interface ToolSpec { name: string; description: string; input_schema: object; effect: Effect }
type Args = Record<string, unknown>;

const MAX_RESULT_CHARS = 24_000;

// ------------------------------------------------------------------------- where we are

const route = currentRoute;

function editor(): "pcbnew" | "eeschema" {
  const app = route().app;
  if (app === "pcbnew" || app === "eeschema") return app;
  throw new Error(`The open editor (${app ?? "none"}) has no agent tools: open a schematic or a board`);
}

function doc(): Y.Doc {
  const d = (window as unknown as { __pcbjamCollabDoc?: Y.Doc | null }).__pcbjamCollabDoc;
  if (!d && noDocument !== null) throw new Error(noDocument);
  if (!d) throw new Error("The editor is still loading the document (or this session has no shared document); try again in a moment");
  return d;
}

type EngineModule = { kicadSheetsGetTree?(): string; kicadOpenFileBusy?(): boolean };
const engine = () => (window as unknown as { Module?: EngineModule }).Module;

/**
 * The document the reads use (agent-read-doc.ts): the shared document; in a read-only view, where it
 * stays empty, KiCad's file of the board or of the sheet on screen, as a document of its own. Changes
 * always go to the shared document (doc()).
 */
const chooseReadDoc = readDocChooser<Y.Doc>();
/** What the reads read: a document, or a big board's file (a read-only view). */
type Design = Y.Doc | BoardFile;
function readDocInfo(): { doc: Design; from: "shared" | "file" } {
  const shared = (window as unknown as { __pcbjamCollabDoc?: Y.Doc | null }).__pcbjamCollabDoc ?? null;
  // A document of a big board's file would be a second whole board in memory.
  if ((window as unknown as { __is1EcadReadOnly?: boolean }).__is1EcadReadOnly === true && !(shared && kicadItemsMap(shared).size)) {
    const path = shownFile(), big = path ? bigFile(path) : null;
    if (big) return { doc: big, from: "file" };
  }
  const got = chooseReadDoc({
    readOnly: (window as unknown as { __is1EcadReadOnly?: boolean }).__is1EcadReadOnly === true,
    shared,
    items: (d) => kicadItemsMap(d).size,
    shownFile,
    readFile: (path) => {
      const fs = memfs();
      if (!fs) return null;
      try {
        const text = fs.readFile(path, { encoding: "utf8" });
        let stamp = "";
        try { stamp = String(new Date(fs.stat(path).mtime).getTime()); } catch { /* no time */ }
        return { text, stamp };
      } catch {
        return null;
      }
    },
    build: (text) => {
      const y = new Y.Doc();
      docToY(fileToDoc(text), y);
      return y;
    },
  });
  if (!got) return { doc: doc(), from: "shared" as const };
  return got;
}
const readDoc = (): Design => readDocInfo().doc;
/** A board file of this many bytes isn't read whole (as web/src/pages/ecadFrames.ts BIG_DESIGN_CHARS). */
const BIG_FILE = 10_000_000;
let bigFileKept: { key: string; file: BoardFile } | null = null;
/** A board's file in the editor's memory, read item by item, when it is a big one. */
function bigFile(path: string): BoardFile | null {
  const fs = memfs();
  if (!fs?.open || !fs.read || !fs.close || !/\.kicad_pcb$/i.test(path)) return null;
  let size = 0, key = "";
  try {
    const s = fs.stat(path);
    size = s.size ?? 0;
    key = `${path}\u0000${size}\u0000${new Date(s.mtime).getTime()}`;
  } catch { return null; }
  if (size <= BIG_FILE) return null;
  if (bigFileKept?.key !== key) {
    bigFileKept = null;
    const read = (at: number, length: number): Uint8Array => {
      const out = new Uint8Array(Math.max(0, Math.min(length, size - at))), stream = fs.open!(path, "r");
      try { return out.subarray(0, fs.read!(stream, out, 0, out.length, at)); } finally { fs.close!(stream); }
    };
    bigFileKept = { key, file: new BoardFile({ size, read }, (text) => parseSexpr(text)[0] as Node[]) };
  }
  return bigFileKept.file;
}
/** The shared document for a change; in a read-only view (its items come from the file) a sentence why not. */
function editDoc(): Y.Doc {
  // A read-only session, whichever document its reads use (agent-read-doc.ts changeRefusal).
  const refusal = changeRefusal((window as unknown as { __is1EcadReadOnly?: boolean }).__is1EcadReadOnly === true);
  if (refusal || readDocInfo().from === "file") throw new Error(refusal ?? "This is a read-only view: nothing can be changed here. Open the design to edit it (check it out) and ask again");
  return doc();
}
/** The editor file system's path of the board, or of the sheet on screen. */
function shownFile(): string | null {
  const r = route();
  if (!r.project) return null;
  const dir = memfsProjectDir(r.project);
  if (editor() === "eeschema") {
    const state = parseSheetsState(engine()?.kicadSheetsGetTree?.() || "null");
    const shown = state?.sheets.find((s) => s.path === state.current)?.file;
    if (shown) return shown.startsWith("/") ? shown : `${dir}/${shown}`;
  }
  return r.file ? `${dir}/${r.file}` : null;
}

// ------------------------------------------------------------------------- KiCad text

const unq = (atom: SNode | undefined): string => (typeof atom === "string" ? unquoteAtom(atom) : "");
const quote = (text: string): string => `"${text.replace(/\\/g, "\\\\").replace(/"/g, '\\"').replace(/\n/g, "\\n")}"`;
const isList = (n: SNode | undefined): n is SNode[] => Array.isArray(n);
const child = (node: SNode[], head: string): SNode[] | undefined => node.find((c): c is SNode[] => isList(c) && c[0] === head);
const children = (node: SNode[], head: string): SNode[][] => node.filter((c): c is SNode[] => isList(c) && c[0] === head);
const num = (atom: SNode | undefined): number => { const v = Number(atom); return Number.isFinite(v) ? v : 0; };
const fmt = (v: number): string => String(Math.round(v * 1e6) / 1e6);

/**
 * More items than this in a document: what a read of the whole of it parsed isn't kept, and each item is let go before
 * the next (KiCad's Jetson demo board has 376,771: all of them parsed fill hundreds of MB beside the document itself,
 * and the tab ran out of memory). PCBJam's plugin API gives up at the same number; the page starts no second
 * editor by itself above it (web/src/pages/ecadFrames.ts BIG_DESIGN_ITEMS).
 */
const KEEP_ITEMS = 50_000;
/** Asked once for each read, not for each item: Yjs counts them every time. */
const keepsItems = (d: Design): boolean => !(d instanceof BoardFile) && kicadItemsMap(d).size <= KEEP_ITEMS;

/** An item of the shared document as KiCad's text (with its child items), parsed; `keep`: for the next question too. */
let cache: { doc: Y.Doc; nodes: Map<string, SNode[] | null> } | null = null;
function itemNode(d: Design, id: string, keep = true): SNode[] | null {
  if (d instanceof BoardFile) return d.node(id);
  if (!cache || cache.doc !== d) {
    const fresh = { doc: d, nodes: new Map<string, SNode[] | null>() };
    d.on("update", () => {
      fresh.nodes.clear();
      boardCache = null; // of the board as it was
    });
    cache = fresh;
  }
  const known = cache.nodes.get(id);
  if (known !== undefined) return known;
  const stored = kicadItemsMap(d);
  const items: Record<string, KicadItem> = {};
  const take = (key: string): void => {
    const y = stored.get(key);
    if (!y || items[key]) return;
    const item = yToItemUnchecked(y);
    items[key] = item;
    walk(item.body);
  };
  const walk = (slots: Slot[]): void => {
    for (const slot of slots) {
      if ("item" in slot) take(slot.item);
      else if ("v" in slot) walk(slot.v);
    }
  };
  take(id);
  let node: SNode[] | null = null;
  if (items[id]) {
    // A name whose item is gone (edits that crossed) is left out, as the board shows it: is1-gone-items.test.ts.
    const forms = parseSexpr(renderItem({ items }, id, { onMissingItem: (gone) => console.warn(`[agent] ${id} names an item that is gone: ${gone}`) }));
    node = forms.length === 1 && isList(forms[0]) ? forms[0] : null;
  }
  if (keep) cache.nodes.set(id, node);
  return node;
}
/** Every item of these types, one after the other: on a big board only one is in memory at a time. */
function* nodesOfType(d: Design, types: string[]): Generator<SNode[]> {
  const keep = keepsItems(d);
  for (const id of idsOfType(d, types)) {
    const node = itemNode(d, id, keep);
    if (node) yield node;
  }
}

/** The top-level items of these types (none given: all), sorted by id. */
function topItems(d: Design, types: string[]): { id: string; type: string }[] {
  if (d instanceof BoardFile) return d.top(types);
  const top: { id: string; type: string }[] = [];
  kicadItemsMap(d).forEach((item, id) => {
    const type = String(item.get("type"));
    if (!item.get("parent") && (!types.length || types.includes(type))) top.push({ id, type });
  });
  return top.sort((x, y) => (x.id < y.id ? -1 : 1));
}

function idsOfType(d: Design, types: string[]): string[] {
  if (d instanceof BoardFile) return d.ids(types);
  const out: string[] = [];
  kicadItemsMap(d).forEach((item, id) => { if (types.includes(String(item.get("type")))) out.push(id); });
  return out.sort();
}

/** The document's own fields. */
const layoutOf = (d: Design): Slot[] => (d instanceof BoardFile ? (d.layout as Slot[]) : d.getArray<Slot>(Y_KDOC_LAYOUT).toArray());

/** The board's net table (older files number their nets: (net 3 "GND")). */
function netTable(d: Design): Map<string, string> {
  const names = new Map<string, string>();
  for (const slot of fields(layoutOf(d), "net")) {
    const a = args(slot);
    names.set(unquoteAtom(a[0] ?? ""), unquoteAtom(a[1] ?? a[0] ?? ""));
  }
  return names;
}
// ------------------------------------------------------------------------- components

type Component = Part & { pins: Pin[] };
/** The document's items for the reads that go field by field (agent-read-doc.ts). */
function itemsOf(d: Design): DocItems {
  if (d instanceof BoardFile) return d;
  const stored = kicadItemsMap(d);
  return {
    ids: (types) => idsOfType(d, types),
    each: (type) => idsOfType(d, [type]),
    type: (id) => stored.get(id)?.get("type") as string | undefined,
    parent: (id) => (stored.get(id)?.get("parent") as string | null | undefined) ?? null,
    body: (id) => { const y = stored.get(id); return y ? yToItemUnchecked(y).body : []; },
  };
}
/** The board's net table; a schematic has none. */
const table = (d: Design): Map<string, string> => (editor() === "pcbnew" ? netTable(d) : new Map());

function byRef(d: Design, ref: string): Component[] {
  const items = itemsOf(d), nets = table(d);
  // A name with its unit ("U40A") means the part here: its fields and its footprint are those of all its units.
  const whole = unitName(ref)?.ref, own = idsOfRefs(items, [ref]).ids, part = whole && own.length && partOf(items, own[0]!)!.ref === whole ? idsOfRefs(items, [whole]).ids : own;
  const found = part.map((id): Component => ({ ...partOf(items, id)!, pins: pinsOf(items, id, nets) }));
  if (found.length) return found;
  if (editor() === "eeschema") {
    const elsewhere = (hierarchyRefs() ?? []).find((r) => r.ref === ref || r.ref === whole);
    if (elsewhere) throw new Error(`${ref} is on another sheet (${elsewhere.file.split("/").pop()}): show it with ecad_zoom_to {"refs":["${ref}"]} first`);
  }
  throw new Error(`No component ${ref} in the open ${editor() === "pcbnew" ? "board" : "sheet"}; ecad_find_components lists them`);
}

const glob = (pattern: string): RegExp =>
  new RegExp("^" + pattern.replace(/[.+^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*").replace(/\?/g, ".") + "$", "i");

function brief(c: Part) {
  return { ref: c.ref, value: c.value, footprint: c.footprint, x: c.x, y: c.y, rotation: c.rotation, ...(c.layer ? { layer: c.layer } : {}), ...(c.unit && c.unit > 1 ? { unit: c.unit } : {}) };
}

// ------------------------------------------------------------------------- nets (board)

/** The board and its nets, for a question about them. */
function boardNets(): { items: DocItems; nets: Map<string, string> } {
  if (editor() !== "pcbnew")
    throw new Error("Nets come from KiCad's connectivity, which only the board's document carries; in the schematic use ecad_highlight with net names, or switch to the board (ecad_switch_editor)");
  const d = readDoc();
  return { items: itemsOf(d), nets: netTable(d) };
}

// ------------------------------------------------------------------------- changes

/** The convenience tools' changes: whole items through the same path as ecad_edit_items. */
function edit(label: string, nodes: SNode[][]) {
  return editItems(label, nodes.map((n) => printSexpr(n)), []);
}

const isHidden = (f: SNode[]) => f.some((c) => c === "hide" || (isList(c) && (c[0] === "hide" ? c[1] !== "no" : c[0] === "effects" && c.some((e) => e === "hide" || (isList(e) && e[0] === "hide" && e[1] !== "no")))));

/** Set (or add, hidden, like the item's other hidden fields) one property of a symbol or footprint. */
function setProperty(node: SNode[], name: string, value: string): void {
  const props = children(node, "property");
  const has = props.find((p) => unq(p[1]) === name);
  if (has) { has[2] = quote(value); return; }
  const like = [...props].reverse().find(isHidden) ?? props[props.length - 1];
  if (!like) throw new Error("The item has no fields to model a new one on");
  const made: SNode[] = ["property", quote(name), quote(value), ...like.slice(3).filter((c) => !(isList(c) && c[0] === "id"))
    .map((c) => (isList(c) && c[0] === "uuid" ? ["uuid", quote(crypto.randomUUID())] : c))];
  if (!isHidden(made)) made.push(["hide", "yes"]);
  node.splice(node.indexOf(props[props.length - 1]!) + 1, 0, made);
}

/** A symbol's reference also lives in its sheet instances: rename it there too. */
function renameInstances(node: SNode[], from: string, to: string): void {
  const walk = (n: SNode[]): void => {
    for (const c of n) if (isList(c)) {
      if (c[0] === "reference" && unq(c[1]) === from) c[1] = quote(to);
      else walk(c);
    }
  };
  const instances = child(node, "instances");
  if (instances) walk(instances);
}

// ------------------------------------------------------------------------- results

function capped(value: unknown, hint: string): unknown {
  const text = JSON.stringify(value);
  if (text.length <= MAX_RESULT_CHARS) return value;
  if (Array.isArray(value)) {
    let n = value.length;
    while (n > 1 && JSON.stringify(value.slice(0, n)).length > MAX_RESULT_CHARS) n = Math.floor(n * 0.7);
    return { items: value.slice(0, n), truncated: true, total: value.length, note: `truncated to ${n} of ${value.length}; narrow with ${hint}` };
  }
  return { truncated: true, note: `result too large (${text.length} characters); narrow with ${hint}`, preview: text.slice(0, 2000) };
}

const S = {
  str: (description: string) => ({ type: "string", description }),
  num: (description: string) => ({ type: "number", description }),
  bool: (description: string) => ({ type: "boolean", description }),
  refs: { type: "array", items: { type: "string" }, description: "References, e.g. [\"R1\", \"U3\"]" },
};
const obj = (properties: Record<string, object>, required: string[] = []) => ({ type: "object", properties, required, additionalProperties: false });

// ------------------------------------------------------------------------- generic access

/** PCBJam's plugin document API on the bound document (one per document: it counts revisions). */
let docApi: { doc: Y.Doc; api: ReturnType<typeof createDocumentAPI> } | null = null;
function documentApi(d: Y.Doc = doc()): ReturnType<typeof createDocumentAPI> {
  if (docApi?.doc === d) return docApi.api;
  const r = route();
  const api = createDocumentAPI({ maxItems: 2_000_000,
    doc: d,
    project: { id: r.project ?? "", scope: r.scope ?? "", name: r.project ?? "" },
    fileName: r.file ?? "",
    files: () => [],
    selection: () => getLocalSelection().uuids,
    subscribeSelection: subscribeLocalSelection,
    signal: new AbortController().signal,
  });
  docApi = { doc: d, api };
  return api;
}

/** The document's revision for an answer. PCBJam's API has none above 50,000 items; the items can still be read. */
function revisionOf(d: Design): { revision?: number; revision_note?: string } {
  if (d instanceof BoardFile) return { revision_note: "none: read from the board's file" };
  try { return { revision: documentApi(d).revision() }; } catch { return { revision_note: "none: more than 50,000 items" }; }
}

function itemText(d: Design, id: string, keep = true): string | null {
  const node = itemNode(d, id, keep);
  return node ? printSexpr(node) : null;
}

/** Edit codes the engine answers, with what to do about them (plugins/edits.ts words them). */
function editFailure(error: unknown): Error {
  const e = error as Error & { code?: string };
  const hint: Record<string, string> = {
    HELD: " Ask the collaborator, or leave these items.",
    MISSING: " Read the items again (ecad_read_items): ids come from the document.",
    INVALID: " Check the s-expression: one top-level item per entry, of a kind this editor takes.",
    UNKNOWN_NET: " Use a net the board has (ecad_list_nets), by name: (net \"GND\").",
    BUSY: " Try again in a moment.",
    TOOL_ACTIVE: " Ask the user to finish or cancel the current tool (Esc).",
    EDIT_PENDING: " Wait for the previous edit, then try again.",
    READ_ONLY: " The user cannot change this project.",
    TOO_LARGE: " Split it into several edits.",
  };
  return new Error((e?.message || "The edit failed") + (e?.code ? hint[e.code] ?? "" : ""));
}

/** One edit request: KiCad applies it as one commit (one undo step). */
async function editItems(label: string, upsert: string[], remove: string[], libSymbols?: string[]) {
  const mod = editModule();
  if (!mod) throw editError("NO_EDITOR");
  const request: EditRequest = { label: label.slice(0, 120) || "Agent edit", upsert: upsert.map((sexpr) => ({ sexpr })), remove, ...(libSymbols?.length ? { libSymbols } : {}) };
  try {
    validateEdit(request, editor());
    // The label is the agent's own text: quoted and marked as such, never as the dialog's words.
    if (editSize(request) > EDIT_LIMITS.confirmAbove
        && !saidYes() && !window.confirm(`The agent asks to change ${editSize(request)} items in one step.\n\nThe agent describes it as (its own words): ${agentWords(request.label)}\n\nAllow it?`))
      return { status: "declined", note: "The user declined the edit" };
    const outcome = await applyEdit(mod, request, AbortSignal.timeout(35_000));
    return { status: outcome.status, added: outcome.added, changed: outcome.changed, removed: outcome.removed, revision: documentApi().revision() };
  } catch (error) {
    throw editFailure(error);
  }
}

/** Files a result hands to the page beside the model's answer (exports), as base64. */
export class WithFiles {
  constructor(readonly result: unknown, readonly files: { name: string; mime: string; base64: string }[]) {}
}
const MAX_ATTACHED_BYTES = 16 * 1024 * 1024;
const exportStore = new Map<string, BrowserExportRun[]>();
const MIME: [RegExp, string][] = [[/\.(gbr|g[a-z0-9]{1,3})$/i, "application/vnd.gerber"], [/\.gbrjob$/i, "application/json"], [/\.(drl|xln)$/i, "application/x-excellon"], [/\.json$/i, "application/json"], [/\.(ipc|d356)$/i, "text/plain"]];
const mimeOf = (name: string) => MIME.find(([re]) => re.test(name))?.[1] ?? "application/octet-stream";
function base64(bytes: Uint8Array): string {
  let text = "";
  for (let i = 0; i < bytes.length; i += 0x8000) text += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(text);
}

// ------------------------------------------------------------------------- the tools

type Impl = (a: Args) => Promise<unknown> | unknown;
const TOOLS: (ToolSpec & { run: Impl })[] = [
  {
    name: "ecad_summary", effect: "read",
    description: "What is open: the editor (schematic or PCB), the file, the schematic's sheets, counts of components, nets and layers, and the board's size from its Edge.Cuts outline.",
    input_schema: obj({}),
    run: () => {
      const info = readDocInfo(), d = info.doc, r = route(), tool = editor();
      const items = itemsOf(d), layers = new Set<string>();
      let count = 0;
      for (const p of partsOf(items)) { count++; if (p.layer) layers.add(p.layer); }
      const out: Record<string, unknown> = { editor: tool === "pcbnew" ? "pcb" : "schematic", app: tool, project: r.project, file: r.file, components: count };
      if (info.from === "file") out.read_only_view = "Read-only view: reads use KiCad's file of what is on screen; nothing can be changed here.";
      if (tool === "eeschema") {
        const state = parseSheetsState(engine()?.kicadSheetsGetTree?.() || "null");
        if (state) out.sheets = state.sheets.map((s) => ({ name: s.name, file: s.file.split("/").pop(), page: s.page, current: s.path === state.current }));
        const all = hierarchyRefs();
        if (all) out.components_in_hierarchy = new Set(all.map((row) => row.ref)).size;
        out.note = "Reads see the sheet on screen; ecad_zoom_to a reference shows its sheet.";
      } else {
        let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
        for (const id of idsOfType(d, ["segment", "arc", "via", "zone", "gr_line", "gr_arc", "gr_circle", "gr_rect", "gr_poly", "gr_curve"])) {
          // The layer alone first: a zone's fill can be megabytes of text, and only the outline is measured.
          const layer = unquoteAtom(args(field(items.body(id) as Slot[], "layer") ?? [])[0] ?? "");
          if (layer) layers.add(layer);
          const node = layer === "Edge.Cuts" ? itemNode(d, id, false) : null;
          if (!node) continue;
          const points: SNode[][] = ["start", "end", "mid", "center"].map((k) => child(node, k)).filter((p): p is SNode[] => !!p);
          const pts = child(node, "pts");
          if (pts) points.push(...children(pts, "xy"));
          for (const p of points) { const x = num(p[1]), y = num(p[2]); minX = Math.min(minX, x); minY = Math.min(minY, y); maxX = Math.max(maxX, x); maxY = Math.max(maxY, y); }
        }
        out.nets = netPads(items, netTable(d)).size;
        out.layers_used = [...layers].sort();
        if (Number.isFinite(minX)) out.board_mm = { width: +(maxX - minX).toFixed(3), height: +(maxY - minY).toFixed(3), x: minX, y: minY };
        else out.board_mm = null;
      }
      return out;
    },
  },
  {
    name: "ecad_selection", effect: "read",
    description: "The items selected in the editor now (components by reference; other items by type).",
    input_schema: obj({}),
    run: () => {
      const d = readDoc(), ids = getLocalSelection().uuids;
      const items = itemsOf(d);
      const out = ids.slice(0, 500).map((id) => {
        const c = partOf(items, id);
        if (c) return brief(c);
        return { id, type: items.type(id) ?? "unknown" };
      });
      return capped({ count: ids.length, items: out }, "a smaller selection");
    },
  },
  {
    name: "ecad_find_components", effect: "read",
    description: "Find components by reference, value, footprint or a field, with * and ? wildcards (case-insensitive). 'query' matches any of reference, value and footprint.",
    input_schema: obj({ query: S.str("Matches reference, value or footprint, e.g. \"C*\" or \"*0603*\""), reference: S.str("e.g. \"R1?\""), value: S.str("e.g. \"10k\""), footprint: S.str("e.g. \"*SOIC-8*\""), field: S.str("A field name, with field_value"), field_value: S.str("Value of that field, wildcards allowed") }),
    run: (a) => {
      const d = readDoc();
      const test = (pattern: unknown, text: string) => typeof pattern !== "string" || glob(pattern).test(text);
      const here = new Set<string>(), found: ReturnType<typeof brief>[] = [];
      const wanted = (c: Part) =>
        (typeof a.query !== "string" || [c.ref, c.value, c.footprint].some((t) => glob(a.query as string).test(t))) &&
        test(a.reference, c.ref) && test(a.value, c.value) && test(a.footprint, c.footprint) &&
        (typeof a.field !== "string" || test(a.field_value ?? "*", c.fields[a.field] ?? "\u0000"));
      for (const c of partsOf(itemsOf(d))) { here.add(c.ref); if (wanted(c)) found.push(brief(c)); }
      const result: Record<string, unknown> = { count: found.length, components: capped(found, "a narrower pattern") };
      if (editor() === "eeschema") {
        const elsewhere = (hierarchyRefs() ?? []).filter((r) => !here.has(r.ref) && (typeof a.reference !== "string" || glob(a.reference).test(r.ref)) && (typeof a.query !== "string" || glob(a.query).test(r.ref)));
        if (elsewhere.length) result.on_other_sheets = capped(elsewhere.map((r) => ({ ref: r.ref, sheet: r.file.split("/").pop() })), "a narrower reference pattern");
      }
      return result;
    },
  },
  {
    name: "ecad_component", effect: "read",
    description: "One component: all its fields, value, footprint, library id, position (mm) and rotation, layer, and its pins (on the board with their nets).",
    input_schema: obj({ ref: S.str("Reference, e.g. \"U1\"") }, ["ref"]),
    run: (a) => {
      const units = byRef(readDoc(), String(a.ref));
      const first = units[0]!;
      return capped({ ...first, id: undefined, ...(units.length > 1 ? { units: units.map((u) => ({ unit: u.unit, x: u.x, y: u.y, pins: u.pins.map((p) => p.number) })) } : {}) }, "ecad_net for the nets");
    },
  },
  {
    name: "ecad_net", effect: "read",
    description: "The pads on one net of the board (REF.PAD and pin function); ecad_net_report gives the whole net (pad types, tracks, vias, zones, connectivity) in one call.",
    input_schema: obj({ name: S.str("Net name, e.g. \"GND\" or \"/MCU/SDA\"") }, ["name"]),
    run: (a) => {
      const { items, nets } = boardNets(), name = String(a.name);
      const members = netMembers(items, nets, name);
      const all = members.length ? null : netPads(items, nets);
      if (all && !all.has(name)) {
        const like = [...all.keys()].filter((n) => n.toLowerCase().includes(name.toLowerCase())).slice(0, 20);
        throw new Error(`No net "${name}" on the board${like.length ? `; similar: ${like.join(", ")}` : ""}`);
      }
      return { name, count: members.length, members: capped(members, "ecad_component for one part") };
    },
  },
  {
    name: "ecad_list_nets", effect: "read",
    description: "The board's nets with how many pads each has; 'pattern' filters names (wildcards).",
    input_schema: obj({ pattern: S.str("e.g. \"*SDA*\"") }),
    run: (a) => {
      const b = boardNets();
      const nets = [...netPads(b.items, b.nets)]
        .filter(([n]) => typeof a.pattern !== "string" || glob(a.pattern).test(n))
        .map(([name, pads]) => ({ name, pads }))
        .sort((x, y) => x.name.localeCompare(y.name));
      return { count: nets.length, nets: capped(nets, "a pattern") };
    },
  },
  {
    name: "ecad_read_items", effect: "read",
    description: "Items of the open document (the board, or the sheet on screen) as KiCad s-expressions with their ids, a page at a time (top-level items with their children inside; next_cursor for the next page). Filter by types, e.g. [\"footprint\"], [\"segment\",\"via\"], [\"symbol\",\"wire\",\"label\"]. Also the document revision.",
    input_schema: obj({ types: { type: "array", items: { type: "string" }, description: "Item types; empty: all" }, cursor: S.num("From next_cursor; 0 to start"), limit: S.num("Items per page, at most 200 (default 50)") }),
    run: (a) => {
      const d = readDoc();
      const types = Array.isArray(a.types) ? (a.types as unknown[]).filter((t): t is string => typeof t === "string") : [];
      const limit = Math.min(Math.max(Number(a.limit) || 50, 1), 200);
      const cursor = Math.max(Math.floor(Number(a.cursor) || 0), 0);
      const out: { id: string; type: string; sexpr: string }[] = [];
      let chars = 0, next: number | null = null;
      // Top-level items only: a footprint's pads and a symbol's pins are inside its text.
      // Pages of our own: PCBJam's API refuses a document of more than 50,000 items, and sorts all of them for each page.
      const top = topItems(d, types);
      if (cursor > top.length) throw new Error(`There is no item ${cursor}: ${top.length} items of these types. Start again with cursor 0`);
      const keep = keepsItems(d);
      for (let i = cursor; i < top.length; i++) {
        if (out.length >= limit) { next = i; break; }
        const it = top[i]!, text = itemText(d, it.id, keep) ?? "";
        if (out.length && chars + text.length > MAX_RESULT_CHARS) { next = i; break; }
        out.push({ ...it, sexpr: text.length > MAX_RESULT_CHARS ? text.slice(0, MAX_RESULT_CHARS) + " …(truncated: read it alone with ecad_get_items)" : text });
        chars += text.length;
      }
      return { ...revisionOf(d), items: out, next_cursor: next };
    },
  },
  {
    name: "ecad_get_items", effect: "read",
    description: "Items by id as KiCad s-expressions (with their children), and the document revision.",
    input_schema: obj({ ids: { type: "array", items: { type: "string" }, description: "Item ids (uuids), at most 100" } }, ["ids"]),
    run: (a) => {
      const d = readDoc(), stored = itemsOf(d);
      const ids = (Array.isArray(a.ids) ? a.ids : []).filter((id): id is string => typeof id === "string").slice(0, 100);
      const items = ids.map((id) => {
        const type = stored.type(id);
        if (type === undefined) return { id, error: "not in the open document" };
        const text = itemText(d, id) ?? "";
        return { id, type, sexpr: text.length > MAX_RESULT_CHARS ? text.slice(0, MAX_RESULT_CHARS) + " …(truncated)" : text };
      });
      return capped({ ...revisionOf(d), items }, "fewer ids");
    },
  },
  {
    name: "ecad_edit_items", effect: "change",
    description: "Create, change and delete items of the open document as ONE KiCad commit (one undo step, the document becomes modified). upsert: s-expressions; remove: ids. Format: KiCad file s-expressions, one top-level item per entry; units mm, angles degrees. To change an item send its whole text with the same (uuid \"…\"); a new item needs a new random (uuid \"…\"); nets go by name, (net \"GND\"). Board kinds: segment, arc, via, zone, footprint, gr_line, gr_arc, gr_circle, gr_rect, gr_poly, gr_curve, gr_text, gr_text_box, dimension. Schematic kinds: symbol, wire, bus, bus_entry, junction, no_connect, label, global_label, hierarchical_label, netclass_flag, text, text_box, polyline, rectangle, circle, arc, bezier (a symbol whose library symbol the sheet lacks needs it in lib_symbols). Large edits are confirmed by the user first.",
    input_schema: obj({ label: S.str("What the edit does, shown in KiCad's undo history"), upsert: { type: "array", items: { type: "string" }, description: "Whole items as s-expressions" }, remove: { type: "array", items: { type: "string" }, description: "Ids of items to delete" }, lib_symbols: { type: "array", items: { type: "string" }, description: "Schematic only: library symbol definitions the new symbols use" } }, ["label"]),
    run: (a) => {
      const strings = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : []);
      const upsert = strings(a.upsert), remove = strings(a.remove);
      if (!upsert.length && !remove.length) throw new Error("Nothing to do: give upsert and/or remove");
      return editItems(String(a.label ?? ""), upsert, remove, strings(a.lib_symbols));
    },
  },
  {
    name: "ecad_place", effect: "change",
    description: "Hand the user a part to place: it hangs on the cursor until the user clicks where it goes (or presses Esc). Board: one (footprint …). Schematic: (lib_symbols (symbol \"LIB:NAME\" …)) followed by one (symbol (lib_id \"LIB:NAME\") (uuid \"…\") …). The text is checked and cleaned first (no 3D models, embedded files or file fields). Waits up to about 2 minutes.",
    input_schema: obj({ sexpr: S.str("The part as described") }, ["sexpr"]),
    run: async (a) => {
      try {
        const r = await placeClipboard(String(a.sexpr ?? ""), editor(), AbortSignal.timeout(115_000));
        return { status: r.status, ...(r.status === "placed" ? { note: "Placed as one undo step; ecad_selection or ecad_find_components shows it" } : { note: "The user cancelled" }) };
      } catch (error) {
        throw new Error(`Placement failed: ${error instanceof Error ? error.message : String(error)}`);
      }
    },
  },
  {
    name: "ecad_export", effect: "read",
    description: "Board: fabrication files written by the editor's own KiCad (kinds: gerbers, drill, ipc356, fab-components), with options. Returns the file names, sizes and types (never their contents); the files themselves go to the PDM page, and ecad_export_file downloads one to the user's browser.",
    input_schema: obj({
      kinds: { type: "array", items: { type: "string", enum: ["gerbers", "drill", "ipc356", "fab-components"] } },
      options: { type: "object", description: "Optional", properties: {
        gerbers: { type: "object", properties: { layers: { type: "array", items: { type: "string" } }, canonicalNames: { type: "boolean" }, protelExtensions: { type: "boolean" }, jobFile: { type: "boolean" }, zeroMaskExpansion: { type: "boolean" }, zeroMaskMinWidth: { type: "boolean" }, precision: { type: "number", enum: [5, 6] } } },
        drill: { type: "object", properties: { separatePlated: { type: "boolean" }, minimalHeader: { type: "boolean" }, routeOvalHoles: { type: "boolean" }, map: { type: "string", enum: ["pdf", "svg", "dxf", "gerber"], description: "Also the drill map, in this format (newer builds)" } } },
      } },
    }, ["kinds"]),
    run: async (a) => {
      if (editor() !== "pcbnew") throw new Error("Exports run in the board editor: switch to the board first (ecad_switch_editor)");
      if (!browserExportsAvailable()) throw new Error("This editor build cannot export");
      const kinds = (Array.isArray(a.kinds) ? a.kinds : []).filter((k): k is string => ["gerbers", "drill", "ipc356", "fab-components"].includes(String(k)));
      if (!kinds.length) throw new Error("Give kinds: gerbers, drill, ipc356 and/or fab-components");
      const runs = await runBrowserExports(kinds, AbortSignal.timeout(300_000), (a.options ?? undefined) as ExportOptions | undefined);
      const id = crypto.randomUUID().slice(0, 8);
      exportStore.set(id, runs);
      while (exportStore.size > 3) exportStore.delete(exportStore.keys().next().value!);
      const list = runs.flatMap((r) => r.files.map((f) => ({ kind: r.kind, name: f.name, size: f.bytes.length, mime: mimeOf(f.name) })));
      const total = list.reduce((n, f) => n + f.size, 0);
      const result = { export_id: id, files: list, total_bytes: total, attached: total <= MAX_ATTACHED_BYTES };
      if (total > MAX_ATTACHED_BYTES) return result;
      return new WithFiles(result, runs.flatMap((r) => r.files.map((f) => ({ name: kinds.length > 1 ? `${r.kind}/${f.name}` : f.name, mime: mimeOf(f.name), base64: base64(f.bytes) }))));
    },
  },
  {
    name: "ecad_export_file", effect: "read",
    description: "Download one file of a recent ecad_export to the user's browser (their downloads folder). Returns its name, size and type; the agent never gets the file's contents.",
    input_schema: obj({ export_id: S.str("From ecad_export"), name: S.str("File name from its list") }, ["export_id", "name"]),
    run: (a) => {
      const runs = exportStore.get(String(a.export_id));
      if (!runs) throw new Error("No such export (only the last three are kept): run ecad_export again");
      const file = runs.flatMap((r) => r.files).find((f) => f.name === a.name);
      if (!file) throw new Error(`No file ${String(a.name)} in that export`);
      // To the user, not into the model's context (design data must not leave through the agent).
      const link = document.createElement("a");
      link.href = URL.createObjectURL(new Blob([file.bytes as BlobPart], { type: mimeOf(file.name) }));
      link.download = file.name.split("/").pop() || "export";
      document.body.appendChild(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(link.href), 60_000);
      return { name: file.name, size: file.bytes.length, mime: mimeOf(file.name), downloaded: true, note: "The file went to the user's downloads; its contents are not returned to the agent" };
    },
  },
  {
    name: "ecad_open_drc", effect: "view",
    description: "Open KiCad's DRC dialog on the board for the user (Inspect > Design Rules Checker). Its results are shown to the user there; this bridge cannot read them.",
    input_schema: obj({}),
    run: () => runAction("pcbnew", "pcbnew.DRCTool.runDRC", "DRC"),
  },
  {
    name: "ecad_open_erc", effect: "view",
    description: "Open KiCad's ERC dialog on the schematic for the user (Inspect > Electrical Rules Checker). Its results are shown to the user there; this bridge cannot read them.",
    input_schema: obj({}),
    run: () => runAction("eeschema", "eeschema.InspectionTool.runERC", "ERC"),
  },
  {
    name: "ecad_select", effect: "view",
    description: "Select components in the editor by reference (replaces the selection).",
    input_schema: obj({ refs: S.refs }, ["refs"]),
    run: async (a) => {
      const d = readDoc(), refs = (a.refs as string[]) ?? [];
      const { ids, missing } = idsOfRefs(itemsOf(d), refs);
      const result = await selectItems(ids);
      return { selected: result.selected.length, ...(missing.length ? { missing, note: "not on the open board/sheet" } : {}), ...(result.held.length ? { held_by_collaborators: result.held.length } : {}) };
    },
  },
  {
    name: "ecad_highlight", effect: "view",
    description: "Highlight components (by reference) and/or nets (by name) in KiCad for a while; an empty call clears it.",
    input_schema: obj({ refs: S.refs, nets: { type: "array", items: { type: "string" }, description: "Net names" }, seconds: S.num("How long, default 15") }),
    run: (a) => {
      const d = readDoc(), refs = (a.refs as string[]) ?? [], nets = (a.nets as string[]) ?? [];
      const { ids, missing } = idsOfRefs(itemsOf(d), refs);
      const seconds = typeof a.seconds === "number" ? Math.min(Math.max(a.seconds, 1), 300) : 15;
      const r = highlight({ ids, nets, durationMs: seconds * 1000 });
      return { highlighted: r.highlighted.length, nets: r.nets, ...(missing.length ? { missing } : {}), ...(r.missingNets.length ? { missing_nets: r.missingNets } : {}) };
    },
  },
  {
    name: "ecad_zoom_to", effect: "view",
    description: "Move the view to components (by reference; in a schematic it goes to their sheet) or to an area in mm (x, y = centre, width, height).",
    input_schema: obj({ refs: S.refs, x: S.num("Centre x, mm"), y: S.num("Centre y, mm"), width: S.num("mm"), height: S.num("mm") }),
    run: async (a) => {
      const refs = a.refs as string[] | undefined;
      const request = refs?.length ? { refs } : { x: Number(a.x), y: Number(a.y), halfW: Number(a.width) / 2, halfH: Number(a.height) / 2 };
      if (!refs?.length && ![request.x, request.y, request.halfW, request.halfH].every((v) => Number.isFinite(v))) throw new Error("Give refs, or x, y, width and height in mm");
      const r = await frameView(request, editor());
      return { framed: r.framed, ...(r.missing.length ? { missing: r.missing } : {}), ...(r.sheet ? { sheet_changed: true } : {}) };
    },
  },
  {
    name: "ecad_switch_editor", effect: "view",
    description: "Open the project's schematic or board (same name as the open file) in this frame. Refused while there are unsaved changes: save first. To only read the other editor's data no switch is needed: ecad_schematic_read, ecad_net_report and ecad_component_report read it from the project files.",
    input_schema: obj({ editor: { type: "string", enum: ["schematic", "pcb"] } }, ["editor"]),
    run: (a) => {
      const r = route(), want = a.editor === "pcb" ? "pcbnew" : "eeschema";
      if (r.app === want) return { switched: false, note: "already open" };
      if (/^\s*\*/.test(document.title)) throw new Error("There are unsaved changes: ask the user to save (or save, if allowed) before switching");
      if (!r.file || !r.project) throw new Error("No file is open");
      const stem = r.file.replace(/\.kicad_(sch|pcb)$/, "");
      const target = `${stem}.${want === "pcbnew" ? "kicad_pcb" : "kicad_sch"}`;
      if (!r.scope) throw new Error("No project is open");
      const search = new URLSearchParams(location.search);
      search.delete("tool");
      const url = withBase(projectPath(r.scope, r.project, target)) + (search.size ? `?${search}` : "");
      markDeliberateNavigation();
      setTimeout(() => location.assign(url), 50);
      return { switched: true, file: target, note: "The editor reloads; call ecad_summary again once it reports ready" };
    },
  },
  {
    name: "ecad_set_field", effect: "change",
    description: "Set a field of a component (Value, Footprint, Datasheet, MPN or any other; a missing field is added hidden). One undo step. On the schematic, Reference renames the symbol in its sheet instances too.",
    input_schema: obj({ ref: S.str("Reference"), field: S.str("Field name, e.g. \"Value\""), value: S.str("New text") }, ["ref", "field", "value"]),
    run: async (a) => {
      const d = editDoc(), ref = String(a.ref), name = String(a.field), value = String(a.value);
      const units = byRef(d, ref);
      const nodes = units.map((u) => {
        const node = structuredClone(itemNode(d, u.id)!);
        setProperty(node, name, value);
        if (name === "Reference" && node[0] === "symbol") renameInstances(node, ref, value);
        return node;
      });
      const r = await edit(`${ref}: ${name} = ${value}`, nodes);
      return { ...r, ...(name === "Footprint" && editor() === "pcbnew" ? { note: "This changes the text only; to change the footprint itself set it in the schematic and update the PCB" } : {}) };
    },
  },
  {
    name: "ecad_set_footprint", effect: "change",
    description: "Schematic: set a symbol's footprint (LIBRARY:FOOTPRINT, e.g. \"Resistor_SMD:R_0603_1608Metric\"). Then ecad_update_pcb on the board applies it.",
    input_schema: obj({ ref: S.str("Reference"), footprint: S.str("LIBRARY:FOOTPRINT") }, ["ref", "footprint"]),
    run: async (a) => {
      if (editor() !== "eeschema") throw new Error("Footprints are chosen in the schematic: switch to it (ecad_switch_editor), set it there, then update the PCB from the schematic");
      const fp = String(a.footprint);
      if (!/^[^:\s]+:[^:]+$/.test(fp)) throw new Error("Give the footprint as LIBRARY:FOOTPRINT");
      const d = editDoc(), ref = String(a.ref);
      const nodes = byRef(d, ref).map((u) => { const node = structuredClone(itemNode(d, u.id)!); setProperty(node, "Footprint", fp); return node; });
      return { ok: true, ...(await edit(`${ref}: footprint ${fp}`, nodes)) };
    },
  },
  {
    name: "ecad_move_footprint", effect: "change",
    description: "Board: move a footprint to x, y (mm, KiCad's page coordinates) and/or set its rotation (degrees). One undo step. Flipping to the other side is not available here.",
    input_schema: obj({ ref: S.str("Reference"), x: S.num("mm"), y: S.num("mm"), rotation: S.num("degrees"), side: { type: "string", enum: ["top", "bottom"], description: "Only checked: flipping is not available" } }, ["ref"]),
    run: async (a) => {
      if (editor() !== "pcbnew") throw new Error("Footprints are moved on the board: switch to it first (ecad_switch_editor)");
      const d = editDoc(), ref = String(a.ref);
      const [c] = byRef(d, ref);
      const side = c!.layer === "B.Cu" ? "bottom" : "top";
      if (a.side !== undefined && a.side !== side) throw new Error(`${ref} is on the ${side}; flipping sides is not available over this bridge: ask the user to flip it (F in KiCad)`);
      const node = structuredClone(itemNode(d, c!.id)!);
      const at = child(node, "at");
      if (!at) throw new Error(`${ref} has no position`);
      if (a.x !== undefined) at[1] = fmt(Number(a.x));
      if (a.y !== undefined) at[2] = fmt(Number(a.y));
      if (a.rotation !== undefined) {
        const delta = Number(a.rotation) - num(at[3]);
        const norm = (v: number) => { let r = ((v % 360) + 360) % 360; if (r > 180) r -= 360; return r; };
        const turn = (place: SNode[] | undefined) => { if (place) { const angle = norm(num(place[3]) + delta); if (place.length > 3) place[3] = fmt(angle); else if (angle) place.push(fmt(angle)); } };
        turn(at);
        // KiCad writes the orientation of a footprint's pads and texts including the footprint's
        // own: they turn with it. Their positions are relative to the footprint and stay.
        for (const c2 of node) if (isList(c2) && (c2[0] === "pad" || c2[0] === "property" || c2[0] === "fp_text")) turn(child(c2, "at"));
      }
      if (![a.x, a.y, a.rotation].some((v) => v !== undefined)) throw new Error("Give x and y (mm) and/or rotation (degrees)");
      return { ok: true, ...(await edit(`Move ${ref}`, [node])) };
    },
  },
  {
    name: "ecad_update_pcb", effect: "change",
    description: "Board: KiCad's Update PCB from Schematic. dry_run (default true) lists the changes; a real run that removes or rewires anything asks the user in the editor first. One undo step.",
    input_schema: obj({ dry_run: S.bool("Only list the changes (default true)"), delete_unused: S.bool("Remove footprints no longer in the schematic (default false)") }),
    run: async (a) => {
      if (editor() !== "pcbnew") throw new Error("Update PCB runs in the board editor: switch to the board first (ecad_switch_editor)");
      const dryRun = a.dry_run !== false;
      const confirm = async (changes: string[]) =>
        saidYes(changes) || window.confirm(updateQuestion(changes, agreedList()));
      const r = await updatePcb({ dryRun, deleteUnused: a.delete_unused === true }, AbortSignal.timeout(600_000), confirm);
      if (r && typeof r === "object" && "error" in r) throw new Error(String((r as { error: unknown }).error));
      return capped(r, "dry_run first and read the report");
    },
  },
];

// ------------------------------------------------------------------------- reports (one call per question)
// agent-reports.ts computes; here the inputs: the open board's document (live, unsaved changes
// included), KiCad's engine (DRC, Net Inspector, zone fills, the schematic's connectivity), and the
// other editor's file from the project in this editor's file system (the version last saved to the
// working copy: never blocked by unsaved changes, never switching the editor).

interface MemFsRead { readFile(path: string, opts: { encoding: "utf8" }): string; stat(path: string): { mtime: Date | number; size?: number };
  open?(path: string, flags: string): object; read?(stream: object, buffer: Uint8Array, offset: number, length: number, position: number): number; close?(stream: object): void }
const memfs = () => (window as unknown as { FS?: MemFsRead }).FS;

/** The project file `rel` (project-relative) from the editor's file system, or null. */
function projectFile(rel: string): { text: string; saved: string } | null {
  const fs = memfs(), slug = route().project;
  if (!fs || !slug) return null;
  const path = `${memfsProjectDir(slug)}/${rel}`;
  try {
    const text = fs.readFile(path, { encoding: "utf8" });
    let saved = "";
    try { const m = fs.stat(path).mtime; saved = new Date(m).toISOString(); } catch { /* no time */ }
    return { text, saved };
  } catch {
    return null;
  }
}
/** The open file's sibling of the other kind (board ↔ schematic), project-relative. */
function sibling(ext: "kicad_sch" | "kicad_pcb"): string {
  const file = route().file ?? "";
  if (!file) throw new Error("No file is open");
  return file.replace(/\.kicad_(sch|pcb|pro)$/, "") + "." + ext;
}

const boardOf = (d: Design, layers: string[]): R.Board =>
  R.boardOf(nodesOfType(d, ["footprint", "module", "segment", "arc", "via", "zone"]) as Iterable<R.SNode[]>, netTable(d), layers);
/** The open board as report data (cached while the document is unchanged). */
let boardCache: { state: string | null; board: R.Board } | null = null;
async function liveBoard(): Promise<R.Board> {
  const d = readDoc(), state = docState();
  if (boardCache && boardCache.state === state && state !== null) return boardCache.board;
  const layers = await copperLayers(d);
  // Read and taken in item by item: the text of a big board is never there as a whole.
  const board = boardOf(d, layers);
  boardCache = { state, board };
  return board;
}
/** The copper layers of the layer table in the document: (layers (0 "F.Cu" signal) ...). */
const copperOf = (d: Design): string[] =>
  (field(layoutOf(d), "layers") ?? []).flatMap((s) => ("k" in s ? [unquoteAtom(args(s.v)[0] ?? "")] : [])).filter((name) => /\.Cu$/.test(name));
let layersCache: { state: string | null; layers: string[] } | null = null;
async function copperLayers(d: Design): Promise<string[]> {
  const state = docState();
  if (layersCache && layersCache.state === state) return layersCache.layers;
  const out = copperOf(d);
  if (!out.length) {
    try {
      const r = await engineOp("pcbnew", "board_setup", {});
      for (const l of (r.layers as { name?: string }[] | undefined) ?? []) if (l.name && /\.Cu$/.test(l.name)) out.push(l.name);
    } catch { /* tracks and pads say which layers are used */ }
  }
  layersCache = { state, layers: out };
  return out;
}

/** The board for a report: live in the board editor, else the saved board file. */
async function reportBoard(): Promise<{ board: R.Board; source: string; live: boolean }> {
  if (editor() === "pcbnew") return { board: await liveBoard(), source: "board editor, live (unsaved changes included)", live: true };
  const rel = sibling("kicad_pcb");
  const slug = route().project, big = slug ? bigFile(`${memfsProjectDir(slug)}/${rel}`) : null;
  const saved = (at: string) => `board file ${rel} as last saved${at ? ` (${at})` : ""}; open edits in a board tab are not in it`;
  if (big) return { board: boardOf(big, copperOf(big)), source: saved(""), live: false };
  const f = projectFile(rel);
  if (!f) throw new Error(`The project has no board ${rel} in this editor's files`);
  return { board: R.boardFromText(f.text), source: saved(f.saved), live: false };
}

/** The schematic: live from KiCad's engine in the schematic editor, else from its saved files. */
interface ReportSchematic { sch: R.Schematic; source: string; live: boolean; nets?: { net: string; nodes: { ref: string; pin: string; name: string; type: string }[]; sheets?: string[] }[] }
async function reportSchematic(): Promise<ReportSchematic> {
  const rel = sibling("kicad_sch");
  const fromFiles = (): R.Schematic => R.schematicFromFiles((p) => projectFile(p)?.text ?? null, rel);
  if (editor() === "eeschema") {
    const r = await engineOp("eeschema", "symbols", { pins: true });
    const files = fromFiles();
    // Each unit by itself (one can be on a marked sheet, the other not), else the part.
    const flags = new Map(files.symbols.flatMap((x) => [[`${x.ref}\n${x.unit}`, x], [x.ref, x]] as const));
    const known = new Set([...files.symbols.map((x) => x.ref), ...(hierarchyRefs() ?? []).map((x) => x.ref)]);
    const symbols: R.SchSymbol[] = ((r.symbols as Record<string, unknown>[] | undefined) ?? []).filter((x) => !String(x.ref).startsWith("#")).map((x) => {
      // KiCad's engine says "U40A" for unit 1 of U40, the files say U40.
      const unit = Number(x.unit ?? 1), ref = partName(String(x.ref), unit, known), f = flags.get(`${ref}\n${unit}`) ?? flags.get(ref);
      const at = (x.at ?? {}) as { x?: number; y?: number };
      return {
        ref, value: String(x.value ?? ""), lib_id: String(x.lib_id ?? ""), footprint: String(x.footprint ?? ""), unit,
        fields: (x.fields ?? {}) as Record<string, string>, dnp: f?.dnp ?? false, in_bom: f?.in_bom ?? true, on_board: f?.on_board ?? true, exclude_from_sim: f?.exclude_from_sim ?? false,
        sheet: String(x.sheet ?? "/"), file: f?.file ?? "", x: Number(at.x ?? 0), y: Number(at.y ?? 0),
        pins: ((x.pins as { number: string; name: string; type: string; net?: string }[] | undefined) ?? []).map((p) => ({ number: p.number, name: p.name, type: p.type, unit: 0, ...(p.net ? { net: p.net } : {}) })),
      };
    });
    return { sch: { sheets: files.sheets, symbols, labels: files.labels, missing: files.missing }, source: "schematic editor, live (KiCad's connection graph; DNP/BOM flags from the saved files)", live: true };
  }
  const f = projectFile(rel);
  if (!f) throw new Error(`The project has no schematic ${rel} in this editor's files`);
  return { sch: fromFiles(), source: `schematic files as last saved (${rel}${f.saved ? `, ${f.saved}` : ""}); edits not yet saved in a schematic tab are not in them`, live: false };
}

/**
 * How long a report waits for KiCad's DRC: under the page's wait for one call (120 s). A DRC that takes
 * longer (a big board) goes on in the editor; the report says so and the next one uses its result.
 */
const DRC_WAIT_MS = 80_000;
class DrcRunning extends Error {}
/**
 * The DRC result to use: the last one if the board is unchanged since, else a new run (drc: "run" always,
 * "last" only the last one, "skip" none). Without the schematic comparison unless asked: on a big board KiCad's parity check takes
 * many minutes (cm5_minima: 5 s without, over 10 min with), and connectivity doesn't need it.
 */
async function drcFor(mode: unknown, parity = false): Promise<{ report: R.DrcReport; source: string; /** when the check began: later changes aren't in it */ from: string; /** and there were some */ outdated?: boolean; /** why it wasn't compared with the schematic, when it was to be */ parity?: Record<string, unknown> } | null> {
  const problem = parity ? noSchematic() : null;
  if (problem) return drcFor(mode).then((d) => d && { ...d, parity: withoutSchematic({}, problem) });
  if (editor() !== "pcbnew") return null;
  const last = lastDrc.value;
  const fresh = !!last && last.state !== null && last.state === docState() && (!parity || comparison(last.r).compared);
  const use = drcChoice(mode, fresh);
  if (use === "none") return null;
  // By what the answer says, not by what was asked: the schematic may not have been readable.
  const told = (r: Record<string, unknown>) => { const c = comparison(r); return { kind: c.text, ...(parity && !c.compared ? { parity: { parity_checked: false, ...(c.problem ? { parity_problem: c.problem } : {}) } } : {}) }; };
  if (use === "last") { const { kind, ...more } = told(last!.r); return { report: last!.r.report as R.DrcReport, source: `KiCad DRC of ${last!.at}, ${kind}, board unchanged since`, from: last!.from, ...more }; }
  const run = runDrc(parity);
  const started = pendingDrc.value?.started ?? new Date().toISOString();
  const r = await resultWithin(run, DRC_WAIT_MS);
  if (!r) throw new DrcRunning(`KiCad's DRC is still running in the editor (started ${started}, a big board takes minutes). Ask again in a minute: the next report uses its result.`);
  const { kind, ...more } = told(r);
  return { ...more, report: r.report as R.DrcReport, source: `KiCad DRC run now, ${kind}, board as it is (unsaved changes included)`, from: typeof r.checked_from === "string" ? r.checked_from : started, ...(r.outdated === true ? { outdated: true } : {}) };
}

/**
 * The check in the background for the page (never in the list the model sees): "start" gives its run at once; "result"
 * says how it went, "cancel" ends it. Apart from the other calls: they go on meanwhile.
 */
async function drcRunTool(a: Args): Promise<unknown> {
  if (a.action === "start") {
    if (editor() !== "pcbnew") throw new Error("DRC runs in the board editor: switch to the board (ecad_view switch_editor)");
    await editorSettled(true);
    if (!(await checkAbilities()).background) return { status: "not_here" };
    const run = await startDrc(a.parity === true && !noSchematic(), undefined, true);
    return { status: "running", run: run.id, started: run.started };
  }
  const run = drcRuns.get(String(a.run ?? ""));
  if (!run) return { status: "failed", code: "LOST", error: "This check isn't known here any more: the editor was loaded again" };
  if (a.action === "cancel") { drcRuns.cancel(run.id); return { status: (await run.end).status }; }
  const e = run.ended;
  if (!e) return { status: "running", run: run.id };
  if (e.status !== "done") return e;
  const s = R.drcSummary(e.r.report as R.DrcReport, R.itemIndex(await liveBoard()), { maxPerType: clampN(a.max_per_type, 1, 50, 5), net: typeof a.net === "string" ? a.net : undefined });
  return R.shrink({ status: "done", outdated: e.outdated, checked_from: new Date(e.from).toISOString(), at: new Date(e.at).toISOString(), ...(run.parity && e.r.parity_checked === false ? { parity_checked: false, parity_problem: e.r.parity_problem } : {}), ...withoutSchematic({}, noSchematic()), ...s }, MAX_REPORT_CHARS);
}
export { checkAbilities };

const MAX_REPORT_CHARS = 22_000;
const strList = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : typeof v === "string" ? [v] : []);
const clampN = (v: unknown, lo: number, hi: number, d: number) => (typeof v === "number" && Number.isFinite(v) ? Math.min(hi, Math.max(lo, Math.round(v))) : d);

async function netReports(a: Args) {
  const wanted = [...strList(a.net), ...strList(a.nets)];
  if (!wanted.length) throw new Error('Give net (a name, e.g. "GND" or "/MCU/SDA"; wildcards allowed) or nets');
  const { board, source, live } = await reportBoard();
  const names: string[] = [], notFound: { net: string; similar: string[] }[] = [];
  for (const w of wanted) {
    const m = R.matchNets(board.nets, w);
    if (m.matches.length) names.push(...m.matches.filter((n) => !names.includes(n)));
    else notFound.push({ net: w, similar: m.similar });
  }
  if (!names.length) throw new Error(`No net ${wanted.join(", ")} on the board${notFound[0]?.similar.length ? `; similar: ${notFound[0].similar.join(", ")}` : ""}`);
  const list = names.slice(0, 8);
  // KiCad's own numbers: Net Inspector lengths, zone fills, DRC (connectivity).
  let lengths: R.KicadNetLength[] = [], zones: R.EngineZone[] | null = null, fillsDirty: boolean | null = null;
  const notes: string[] = [];
  if (live) {
    try { lengths = ((await engineOp("pcbnew", "net_lengths", { nets: list.map((n) => n.replace(/[*?]/g, "?")) })).nets as R.KicadNetLength[]) ?? []; } catch (e) { notes.push(`Net Inspector lengths not available: ${(e as Error).message}`); }
    try { const z = await engineOp("pcbnew", "zones", {}); zones = (z.zones as R.EngineZone[]) ?? null; fillsDirty = !!z.fills_dirty; } catch (e) { notes.push(`zone fills not available: ${(e as Error).message}`); }
  }
  let drc: Awaited<ReturnType<typeof drcFor>> = null;
  try {
    drc = await drcFor(a.drc);
    if (!drc && a.drc === "last" && live) notes.push(NOT_CHECKED);
  } catch (e) { notes.push(e instanceof DrcRunning ? e.message : `DRC could not run: ${(e as Error).message}`); }
  let pins: ReturnType<typeof R.schematicPinMap> | null = null, schSource = "";
  if (a.schematic !== false) {
    try { const s = await reportSchematic(); pins = R.schematicPinMap(s.sch); schSource = s.source; } catch (e) { notes.push(`schematic not read: ${(e as Error).message}`); }
  }
  const reports = list.map((net) => R.netReport({
    board, net, source, drc, kicadLengths: lengths.find((l) => l.net === net) ?? null, engineZones: zones, fillsDirty,
    schematicPins: pins, schematicSource: schSource,
    max: { pads: clampN(a.max_pads, 5, 300, 60), vias: clampN(a.max_vias, 0, 300, 40) },
  }));
  const extra = { ...(names.length > list.length ? { more_nets: R.capList(names.slice(list.length), 20), note: "at most 8 nets per call" } : {}), ...(notFound.length ? { not_found: notFound } : {}), ...(notes.length ? { notes } : {}) };
  if (reports.length === 1) return R.shrink({ ...reports[0], ...extra }, MAX_REPORT_CHARS);
  return R.shrink({ count: reports.length, nets: reports.map((r) => R.shrink(r, Math.floor(MAX_REPORT_CHARS / reports.length) - 200)), ...extra }, MAX_REPORT_CHARS);
}

/** All units of the part of this name, "U40" or "U40A" (then U40, if it has that unit). */
function unitsNamed(symbols: R.SchSymbol[], ref: string): { ref: string; units: R.SchSymbol[] } {
  const own = symbols.filter((x) => x.ref === ref), u = own.length ? null : unitName(ref);
  const part = u ? symbols.filter((x) => x.ref === u.ref) : [];
  return u && part.some((x) => x.unit === u.unit) ? { ref: u.ref, units: part } : { ref, units: own };
}

async function componentReports(a: Args) {
  const one = typeof a.ref === "string" ? a.ref : "";
  const patterns = strList(a.refs);
  const missing = strList(a.missing_fields);
  let board: { board: R.Board; source: string } | null = null, sch: ReportSchematic | null = null;
  const notes: string[] = [];
  try { board = await reportBoard(); } catch (e) { notes.push(`board not read: ${(e as Error).message}`); }
  try { sch = await reportSchematic(); } catch (e) { notes.push(`schematic not read: ${(e as Error).message}`); }
  if (missing.length || (!one && patterns.length)) {
    // Many parts: which lack the given fields (or a short list of the matching ones).
    const pats = (patterns.length ? patterns : ["*"]).map(glob);
    const parts = sch?.sch.symbols.length
      ? sch.sch.symbols
      : (board?.board.footprints ?? []).map((f) => ({ ref: f.ref, value: f.value, footprint: f.lib, fields: f.fields, dnp: f.attrs.includes("dnp"), in_bom: !f.attrs.includes("exclude_from_bom") }));
    const picked = parts.filter((p) => pats.some((re) => re.test(p.ref)));
    const source = sch?.sch.symbols.length ? sch.source : board?.source ?? "";
    if (missing.length) return R.shrink({ source, ...R.partsMissing(picked, missing, { includeDnp: a.include_dnp === true }), ...(notes.length ? { notes } : {}) }, MAX_REPORT_CHARS);
    const seen = new Set<string>();
    const rows = picked.filter((p) => !seen.has(p.ref) && seen.add(p.ref)).sort((x, y) => R.naturalCmp(x.ref, y.ref)).map((p) => ({ ref: p.ref, value: p.value, footprint: p.footprint }));
    return R.shrink({ source, count: rows.length, parts: R.capList(rows, 200), note: "give ref for one part in full, or missing_fields to find parts without e.g. MPN" }, MAX_REPORT_CHARS);
  }
  if (!one) throw new Error('Give ref (e.g. "U3"), or refs patterns with missing_fields (e.g. {"refs":["*"], "missing_fields":["MPN"]})');
  const { units, ref: name } = unitsNamed(sch?.sch.symbols ?? [], one);
  const fp = board?.board.footprints.find((f) => f.ref === one) ?? board?.board.footprints.find((f) => f.ref === name || f.ref === unitName(one)?.ref) ?? null;
  const schNets = new Map<string, string>();
  for (const u of units) for (const p of u.pins as (R.SchPin & { net?: string })[]) if (p.net) schNets.set(p.number, p.net);
  const out = R.componentReport({ ref: fp?.ref ?? name, footprint: fp, symbols: units, boardSource: board?.source, schematicSource: sch ? sch.source : "none", schematicNets: schNets.size ? schNets : null });
  return R.shrink({ ...out, ...(notes.length ? { notes } : {}) }, MAX_REPORT_CHARS);
}

async function schematicRead(a: Args) {
  const s = await reportSchematic();
  const out: Record<string, unknown> = { source: s.source };
  const net = typeof a.net === "string" ? a.net : "";
  const ref = typeof a.ref === "string" ? a.ref : "";
  if (a.sheets !== false && !net && !ref) out.sheets = s.sch.sheets;
  if (s.sch.missing.length) out.missing_files = s.sch.missing;
  if (net) {
    if (s.live) {
      const r = await engineOp("eeschema", "nets", { pattern: net });
      out.net = R.shrink(r.nets, 12_000);
    } else {
      // Pins on the net as the board has them (its nets come from the schematic by Update PCB),
      // with the schematic's pin names and types; labels of that name on the sheets.
      let board: R.Board | null = null;
      try { board = (await reportBoard()).board; } catch { /* no board */ }
      const pins = R.schematicPinMap(s.sch);
      const m = board ? R.matchNets(board.nets, net) : { matches: [net], similar: [] };
      const name = m.matches[0] ?? net;
      const short = name.replace(/^.*\//, "");
      out.net = {
        net: name,
        pins: R.capList((board?.footprints ?? []).flatMap((f) => f.pads.filter((p) => p.net === name).map((p) => {
          const sp = pins.get(p.ref)?.get(p.number);
          const sym = s.sch.symbols.find((x) => x.ref === p.ref);
          return { ref: p.ref, pin: p.number, ...(sp ? { name: sp.name, type: sp.type } : p.pin ? { name: p.pin } : {}), ...(sym ? { sheet: sym.sheet, value: sym.value } : {}) };
        })), 150),
        labels: R.capList(s.sch.labels.filter((l) => l.text === short || l.text === name).map((l) => ({ kind: l.kind, sheet: l.sheet, x_mm: l.x, y_mm: l.y })), 40),
        note: "pins as the board connects them (nets come from the schematic by Update PCB); for the schematic's own connection graph open the schematic editor",
        ...(m.matches.length ? {} : { similar: m.similar }),
      };
    }
  }
  if (ref) {
    const { units } = unitsNamed(s.sch.symbols, ref);
    if (!units.length) throw new Error(`No symbol ${ref} in the schematic`);
    out.symbol = R.shrink({ ...units[0], units: units.map((u) => ({ unit: u.unit, sheet: u.sheet, x_mm: u.x, y_mm: u.y })), pins: units.flatMap((u) => u.pins) }, 12_000);
  }
  if (a.symbols === true) out.symbols = R.capList(s.sch.symbols.map((x) => ({ ref: x.ref, value: x.value, sheet: x.sheet, footprint: x.footprint })), 300);
  return R.shrink(out, MAX_REPORT_CHARS);
}

async function drcSummaryTool(a: Args) {
  if (editor() !== "pcbnew") throw new Error("DRC runs in the board editor: switch to the board (ecad_view switch_editor); ecad_erc_summary checks the schematic");
  let d: Awaited<ReturnType<typeof drcFor>>;
  try { d = await drcFor(a.fresh === true ? "run" : "auto", a.parity === true); } catch (e) {
    if (e instanceof DrcRunning) return { status: "running", note: e.message };
    throw e;
  }
  const board = await liveBoard();
  const s = R.drcSummary(d!.report, R.itemIndex(board), { maxPerType: clampN(a.max_per_type, 1, 50, 5), net: typeof a.net === "string" ? a.net : undefined });
  return R.shrink({ source: d!.source, ...d!.parity, checked_from: d!.from, ...(d!.outdated ? { outdated: true } : {}), ...s }, MAX_REPORT_CHARS);
}

async function ercSummaryTool(a: Args) {
  if (editor() !== "eeschema") throw new Error("ERC runs in the schematic editor: switch to it (ecad_view switch_editor); ecad_drc_summary checks the board");
  const last = lastErc.value;
  const fresh = a.fresh !== true && last && last.state !== null && last.state === docState();
  const r = fresh ? last!.r : await runErc();
  const s = R.ercSummary(r.report as R.ErcReport, { maxPerType: clampN(a.max_per_type, 1, 50, 5), sheet: typeof a.sheet === "string" ? a.sheet : undefined });
  return R.shrink({ source: fresh ? `KiCad ERC of ${last!.at} (sheet unchanged since)` : "KiCad ERC run now (every sheet, unsaved changes included)", ...s }, MAX_REPORT_CHARS);
}

const MAX_QUERY_CALLS = 12;
async function queryTool(a: Args) {
  const calls = Array.isArray(a.calls) ? (a.calls as unknown[]) : [];
  if (!calls.length) throw new Error('Give calls: [{"tool":"ecad_inspect","action":"component","args":{"ref":"U1"}}, ...]');
  if (calls.length > MAX_QUERY_CALLS) throw new Error(`At most ${MAX_QUERY_CALLS} calls per query (${calls.length} given)`);
  const entries: R.BatchEntry[] = [];
  for (const [k, c] of calls.entries()) {
    const o = (c && typeof c === "object" ? c : {}) as Args;
    const tool = typeof o.tool === "string" ? o.tool : "";
    const action = typeof o.action === "string" ? o.action : undefined;
    const label = `${k + 1}. ${tool}${action ? `.${action}` : ""}`;
    try {
      if (tool === "ecad_query") throw new Error("a query cannot hold another query");
      const g = GROUPS.find((x) => x.name === tool);
      let flatName = tool, input: unknown = o.args ?? {};
      if (g) {
        const entry = action ? g.actions[action] : undefined;
        if (!entry || !flat(entry[0])) throw new Error(`${tool} has no action "${action ?? ""}"; valid: ${validActions(g)}`);
        if (entry[1] && route().app !== entry[1]) throw new Error(`${tool}.${action} works in the ${entry[1] === "pcbnew" ? "board" : "schematic"} editor`);
        flatName = entry[0];
      }
      const t = allTools().find((x) => x.name === flatName);
      if (!t) throw new Error(`no tool ${tool}`);
      if (t.effect !== "read") throw new Error(`${label.slice(3)} is not a read; queries only read (call it on its own)`);
      if (flatName === "ecad_export" || flatName === "ecad_export_file") throw new Error("exports are not run in a query");
      const checked = checkArgs(t.input_schema, input && typeof input === "object" && !Array.isArray(input) ? (input as Args) : {}, g ? { tool, action: action ?? "", outside: [] } : undefined);
      if (checked instanceof Error) throw checked;
      const value = await t.run(checked);
      entries.push({ call: label, ok: true, result: withoutFileBytes(value instanceof WithFiles ? value.result : value) });
    } catch (e) {
      entries.push({ call: label, ok: false, error: (e as Error).message });
    }
  }
  return R.bundle(entries, MAX_REPORT_CHARS);
}

const REPORT_TOOLS: (ToolSpec & { run: Impl })[] = [
  {
    name: "ecad_net_report", effect: "read",
    description: "Everything about a net in one call (board): pads (ref, pad number, SMD/THT/NPTH, layers, position mm, pin name and type from the schematic), the components on it with the nets of their other pins (for return paths), tracks per layer (segments, length, widths), vias (position, layers, drill), zones (layers, filled area mm², island removal, fill islands), KiCad's Net Inspector lengths, connectivity from KiCad's DRC (unconnected items, copper groups, unrouted positions) and the DRC items touching the net, with what is verified, unverified or missing. Works from the schematic editor too (board file as saved, without connectivity). Example: {\"net\":\"Gate SC\"}. Several: {\"nets\":[\"/USB/D*\"]}. Use it first for any question about a net.",
    input_schema: obj({ net: S.str("Net name, e.g. \"GND\" or \"/MCU/SDA\", * and ? allowed"), nets: { type: "array", items: { type: "string" }, description: "Several nets (at most 8)" }, drc: { type: "string", enum: ["auto", "last", "run", "skip"], description: "auto (default): the last DRC if the board is unchanged, else run it (minutes on a big board), last: only the last one, never a new run, run: always, skip: no connectivity" }, schematic: S.bool("Read pin names from the schematic (default true)"), max_pads: S.num("Pads listed, default 60"), max_vias: S.num("Vias listed, default 40") }),
    run: netReports,
  },
  {
    name: "ecad_component_report", effect: "read",
    description: "One component in full: footprint (library id, side, position, rotation, SMD/THT, DNP and BOM attributes, 3D models), pads with nets and pin functions, the schematic symbol (library id, sheet, units, pins with name and type), fields (MPN, value, ...), BOM flags, and differences between schematic and board. Example: {\"ref\":\"U3\"}. Many parts: {\"refs\":[\"*\"],\"missing_fields\":[\"MPN\"]} lists parts lacking a field, grouped by value and footprint (DNP and not-in-BOM parts left out unless include_dnp).",
    input_schema: obj({ ref: S.str("Reference, e.g. \"U3\""), refs: { type: "array", items: { type: "string" }, description: "Reference patterns, e.g. [\"U*\", \"R1?\"]" }, missing_fields: { type: "array", items: { type: "string" }, description: "Fields to check, e.g. [\"MPN\", \"Manufacturer\"]" }, include_dnp: S.bool("Also DNP and not-in-BOM parts (default false)") }),
    run: componentReports,
  },
  {
    name: "ecad_schematic_read", effect: "read",
    description: "Read the schematic from either editor, without switching and whatever is unsaved: the sheet hierarchy (path, name, file, page, symbol count), a net's pins (ref, pin, name, type, sheet) and labels, a symbol's fields, flags and pins, or all symbols. In the schematic editor it is live (KiCad's connection graph), from the board it reads the schematic files as last saved and says so. Example: {\"net\":\"Gate SC\"} or {\"ref\":\"U5\"} or {} for the sheets.",
    input_schema: obj({ net: S.str("Net name"), ref: S.str("Reference"), symbols: S.bool("List every symbol (ref, value, sheet, footprint)"), sheets: S.bool("The hierarchy (default true when nothing else is asked)") }),
    run: schematicRead,
  },
  {
    name: "ecad_drc_summary", effect: "read",
    description: "KiCad's DRC on the open board, grouped: counts by severity, violations by type with the nets they touch and their first positions, unconnected items by net. Reuses the last DRC while the board is unchanged (fresh: true runs it again). The schematic comparison only with parity: true (minutes on a big board). Example: {} or {\"net\":\"GND\",\"max_per_type\":10}.",
    input_schema: obj({ net: S.str("Only what touches this net"), max_per_type: S.num("Positions listed per type, default 5"), fresh: S.bool("Run DRC again (default false)"), parity: S.bool("Also compare with the schematic (default false, slow on big boards)") }),
    run: drcSummaryTool,
  },
  {
    name: "ecad_erc_summary", effect: "read",
    description: "KiCad's ERC on the whole schematic, grouped: counts by severity and sheet, violations by type with sheets and first positions. Reuses the last ERC while the sheet is unchanged (fresh: true runs it again). Example: {} or {\"sheet\":\"/Power/\"}.",
    input_schema: obj({ sheet: S.str("Only this sheet path"), max_per_type: S.num("Positions listed per type, default 5"), fresh: S.bool("Run ERC again (default false)") }),
    run: ercSummaryTool,
  },
  {
    name: "ecad_query", effect: "read",
    description: "Several reads in one call (at most 12), results bundled and cut to fit with a summary. Each call names a tool, its action for group tools, and args. Only reads are allowed. Example: {\"calls\":[{\"tool\":\"ecad_component_report\",\"args\":{\"ref\":\"U1\"}},{\"tool\":\"ecad_inspect\",\"action\":\"zones\"},{\"tool\":\"ecad_net_report\",\"args\":{\"net\":\"GND\",\"drc\":\"skip\"}}]}.",
    input_schema: obj({ calls: { type: "array", items: { type: "object", properties: { tool: { type: "string" }, action: { type: "string" }, args: { type: "object" } }, required: ["tool"] }, description: "The reads to run, in order" } }, ["calls"]),
    run: queryTool,
  },
];

function runAction(tool: string, action: string, what: string) {
  if (editor() !== tool) throw new Error(`${what} runs in the ${tool === "pcbnew" ? "board" : "schematic"} editor: switch first (ecad_switch_editor)`);
  const mod = (window as unknown as { Module?: { kicadTestRunAction?: (name: string) => boolean } }).Module;
  if (!mod?.kicadTestRunAction?.(action)) throw new Error(`The editor could not open ${what} now`);
  return { opened: true, note: `KiCad's ${what} dialog is open for the user; ask them what it reports (this bridge cannot read the results)` };
}

/** The bridge's tools and the engine's (DRC, ERC, nets, outputs…: the engine patch), one list. */
const allTools = () => [...REPORT_TOOLS, ...TOOLS, ...ENGINE_TOOLS];

/** Every tool as its own flat spec (ecad_help describes them; the old names stay callable). */
export function flatToolSpecs(): ToolSpec[] {
  return allTools().map(({ name, description, input_schema, effect }) => ({ name, description, input_schema, effect }));
}

// ------------------------------------------------------------------------- groups
// The bridge publishes ~10 group tools instead of ~50 flat ones: { action, args } picks a flat
// tool, which runs unchanged. Each action: [flat tool, editor it needs or null].

export interface GroupSpec {
  name: string;
  description: string;
  input_schema: object;
  effect: "mixed" | Effect;
  actions: Record<string, Effect>;
}
type Editor = "eeschema" | "pcbnew";
interface Group { name: string; intro: string; actions: Record<string, [flat: string, editor: Editor | null]> }

const GROUPS: Group[] = [
  {
    name: "ecad_inspect", intro: "Read the open design (nothing changes).",
    actions: {
      summary: ["ecad_summary", null], selection: ["ecad_selection", null],
      find_components: ["ecad_find_components", null], component: ["ecad_component", null],
      net: ["ecad_net", null], list_nets: ["ecad_list_nets", null],
      read_items: ["ecad_read_items", null], get_items: ["ecad_get_items", null],
      schematic_sheets: ["ecad_schematic_sheets", null], sheet_items: ["ecad_sheet_items", null],
      schematic_symbols: ["ecad_schematic_symbols", null], schematic_nets: ["ecad_schematic_nets", null],
      zones: ["ecad_zones", null], board_setup: ["ecad_board_setup", null],
      board_stackup: ["ecad_board_stackup", "pcbnew"],
    },
  },
  {
    name: "ecad_view", intro: "Show things to the user: selection, highlight, view, editors, KiCad's dialogs (the design does not change).",
    actions: {
      select: ["ecad_select", null], highlight: ["ecad_highlight", null], zoom_to: ["ecad_zoom_to", null],
      switch_editor: ["ecad_switch_editor", null], open_drc: ["ecad_open_drc", null],
      open_erc: ["ecad_open_erc", null], open_calculator: ["ecad_open_calculator", null],
    },
  },
  {
    name: "ecad_schematic", intro: "Change the schematic (the schematic editor must be open; one undo step per call).",
    actions: {
      set_field: ["ecad_set_field", "eeschema"], set_footprint: ["ecad_set_footprint", "eeschema"],
      add_symbol: ["ecad_add_symbol", "eeschema"], annotate: ["ecad_annotate", "eeschema"],
      edit_items: ["ecad_edit_items", "eeschema"],
      new_sheet: ["ecad_new_sheet", "eeschema"], add_sheet_pins: ["ecad_add_sheet_pins", "eeschema"],
      relink_symbols: ["ecad_relink_symbols", "eeschema"],
    },
  },
  {
    name: "ecad_board", intro: "Change the board (the board editor must be open; one undo step per call, except Board Setup changes: board_setup_change, set_layer_count, set_stackup have none and the user confirms them; autoroute is run by the PDM page).",
    actions: {
      move_footprint: ["ecad_move_footprint", "pcbnew"], flip_footprint: ["ecad_flip_footprint", "pcbnew"],
      change_footprint: ["ecad_change_footprint", "pcbnew"], add_footprint: ["ecad_add_footprint", "pcbnew"],
      fill_zones: ["ecad_fill_zones", "pcbnew"], edit_items: ["ecad_edit_items", "pcbnew"],
      place: ["ecad_place", null], update_pcb: ["ecad_update_pcb", null],
      board_setup_change: ["ecad_board_setup_change", "pcbnew"],
      set_layer_count: ["ecad_set_layer_count", "pcbnew"], set_stackup: ["ecad_set_stackup", "pcbnew"],
      export_dsn: ["ecad_export_dsn", "pcbnew"], import_ses: ["ecad_import_ses", "pcbnew"], autoroute: ["ecad_autoroute", "pcbnew"],
    },
  },
  {
    name: "ecad_high_speed", intro: "High-speed design on the board: impedance profiles (the field solver sizes tracks for a target impedance on the stackup, with copper roughness) and signal chains (one signal through series parts and mated connectors, with length/delay limits). Profile and chain changes have no undo step; the user confirms them.",
    actions: {
      impedance_profiles: ["ecad_impedance_profiles", "pcbnew"], impedance_profile_set: ["ecad_impedance_profile_set", "pcbnew"],
      impedance_profile_delete: ["ecad_impedance_profile_delete", "pcbnew"], signal_chains: ["ecad_signal_chains", "pcbnew"],
      signal_chain_create: ["ecad_signal_chain_create", "pcbnew"], signal_chain_set: ["ecad_signal_chain_set", "pcbnew"],
      signal_chain_delete: ["ecad_signal_chain_delete", "pcbnew"],
    },
  },
  {
    name: "ecad_checks", intro: "Check the design in the editor (unsaved changes included).",
    actions: { erc: ["ecad_erc", null], drc: ["ecad_drc", null], board_stats: ["ecad_board_stats", null], net_lengths: ["ecad_net_lengths", null] },
  },
  {
    name: "ecad_outputs", intro: "Make output files with the editor's own KiCad (the files go to the PDM page as attachments).",
    actions: {
      export: ["ecad_export", null], export_file: ["ecad_export_file", null], export_plot: ["ecad_export_plot", null],
      export_positions: ["ecad_export_positions", null], export_fabrication: ["ecad_export_fabrication", null],
      export_step: ["ecad_export_step", null], netlist: ["ecad_netlist", null], bom: ["ecad_bom", null],
    },
  },
  { name: "ecad_simulate", intro: "Simulate the schematic with ngspice: several analyses per call; without analyses, the schematic's own simulation directives.", actions: { run: ["ecad_simulate", null] } },
  {
    name: "ecad_library", intro: "Look up the KiCad symbol and footprint libraries (KiCad's official ones and the company ECAD library, Company_*); create and change the project's own libraries (symbols from the schematic editor, footprints from the board editor).",
    actions: {
      search_library: ["ecad_search_library", null], library_symbol: ["ecad_library_symbol", null], library_footprint: ["ecad_library_footprint", null],
      project_libraries: ["ecad_project_libraries", null], library_item: ["ecad_library_item", null],
      library_create: ["ecad_library_create", null], library_save: ["ecad_library_save", null],
    },
  },
];
const HELP = "ecad_help";

const flat = (name: string) => allTools().find((t) => t.name === name);
const firstSentence = (text: string): string => {
  const m = /^(.*?[.!?])(\s|$)/.exec(text.replace(/\s+/g, " "));
  return (m ? m[1]! : text).slice(0, 160);
};
const validActions = (g: Group) => Object.keys(g.actions).join(", ");

function groupSpec(g: Group): GroupSpec {
  // An action whose flat tool is not in this build (an older engine) is left out.
  const present = Object.entries(g.actions).filter(([, [name]]) => flat(name));
  const actions: Record<string, Effect> = {};
  const lines: string[] = [];
  for (const [action, [name]] of present) {
    const tool = flat(name)!;
    actions[action] = tool.effect;
    lines.push(`- ${action} (${tool.effect}): ${firstSentence(tool.description)}`);
  }
  const effects = new Set(Object.values(actions));
  return {
    name: g.name,
    description: `${g.intro}\n${lines.join("\n")}\nCall ${HELP} {action:"describe", args:{tool:"${g.name}", action:"<action>"}} for the exact parameters of an action.`,
    input_schema: {
      type: "object",
      properties: {
        action: { type: "string", enum: Object.keys(actions) },
        args: { type: "object", description: "The action's parameters (ecad_help describes them)" },
      },
      required: ["action"],
      additionalProperties: false,
    },
    effect: effects.size === 1 ? [...effects][0]! : "mixed",
    actions,
  };
}

function helpSpec(): GroupSpec {
  return {
    name: HELP,
    description: `The exact description and JSON schema of one action of a group tool: {action:"describe", args:{tool:"ecad_board", action:"move_footprint"}}. Without args.action: the group's actions with their effects.`,
    input_schema: {
      type: "object",
      properties: {
        action: { type: "string", enum: ["describe"] },
        args: { type: "object", properties: { tool: { type: "string", enum: GROUPS.map((g) => g.name) }, action: { type: "string" } }, required: ["tool"] },
      },
      required: ["action"],
      additionalProperties: false,
    },
    effect: "read",
    actions: { describe: "read" },
  };
}

/** What the bridge's "tools" message publishes: the report tools (one call per question), the group tools and ecad_help. */
export function toolSpecs(): GroupSpec[] {
  const reports = REPORT_TOOLS.map(({ name, description, input_schema, effect }) => ({ name, description, input_schema, effect, actions: {} }));
  return [...reports, ...GROUPS.map(groupSpec), helpSpec()];
}

function describe(a: Args): unknown {
  const g = GROUPS.find((x) => x.name === a.tool);
  if (!g) throw new Error(`No group tool ${String(a.tool)}; the groups are ${GROUPS.map((x) => x.name).join(", ")}`);
  const spec = groupSpec(g);
  if (a.action === undefined) return { tool: g.name, actions: spec.actions };
  const entry = g.actions[String(a.action)];
  const tool = entry && flat(entry[0]);
  if (!entry || !tool) throw new Error(`${g.name} has no action ${String(a.action)}; its actions are ${Object.keys(spec.actions).join(", ")}`);
  return {
    tool: g.name, action: String(a.action), effect: tool.effect,
    ...(entry[1] ? { needs_editor: entry[1] === "pcbnew" ? "board" : "schematic" } : {}),
    description: tool.description,
    args_schema: tool.input_schema,
    call: { tool: g.name, args: { action: String(a.action), args: "{...per args_schema}" } },
  };
}

/** A group call → the flat tool's name and its own arguments (or an error sentence). */
function resolveGroup(name: string, input: Args): { flat: string; args: unknown } | { help: Args } | null {
  if (name === HELP) {
    if (input.action !== "describe") throw new Error(`${HELP} has one action: describe`);
    return { help: input.args && typeof input.args === "object" ? (input.args as Args) : {} };
  }
  const g = GROUPS.find((x) => x.name === name);
  if (!g) return null;
  const action = typeof input.action === "string" ? input.action : "";
  const entry = g.actions[action];
  if (!entry || !flat(entry[0])) throw new Error(`${g.name} has no action "${action}"; valid actions: ${validActions(g)}`);
  const [target, needs] = entry;
  if (needs) {
    const app = route().app;
    if (app !== needs) throw new Error(`${g.name}.${action} works in the ${needs === "pcbnew" ? "board" : "schematic"} editor; the open one is ${app ?? "none"}: ${view_switch_hint(needs)}`);
  }
  return { flat: target, args: input.args ?? {} };
}
const view_switch_hint = (needs: Editor) => `switch with ecad_view {action:"switch_editor", args:{editor:"${needs === "pcbnew" ? "pcb" : "schematic"}"}}`;

let queue: Promise<unknown> = Promise.resolve();

/**
 * A call that comes while the editor is still loading (a turn started as the page opened; slower behind
 * a proxy) or opening a file (the other editor warming up in the background, a sheet or board being
 * opened) waits until it is ready instead of failing at once (failed calls in a row end a turn): for
 * the shared document at most DOC_WAIT_MS, for KiCad's file opening until SETTLE_MS in all, under the
 * page's 120 s per call.
 */
const DOC_WAIT_MS = 30_000;
const LATE_WAIT_MS = 90_000;
const SETTLE_MS = 60_000;
const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));
/** Why this board has no document, for the tools that need it; null: it has one, or it is on its way. KiCad's own work goes on without. */
let noDocument: string | null = null;
async function editorSettled(forDocument = true): Promise<void> {
  const t0 = Date.now();
  // A read-only session reads the file on screen when it has no document (agent-read-doc.ts): no wait.
  const has = () => {
    const w = window as unknown as { __pcbjamCollabDoc?: Y.Doc | null; __is1EcadReadOnly?: boolean };
    return !!w.__pcbjamCollabDoc || w.__is1EcadReadOnly === true;
  };
  // A board whose document comes when it is asked for (late-document.ts): asked for now, and waited for until it is whole.
  if (forDocument) noDocument = await documentNeeded(LATE_WAIT_MS).then(() => null, (e: unknown) => (e instanceof Error ? e.message : String(e)));
  // (Not for Import non-KiCad project: its editor has no file and never gets a document.)
  while (forDocument && noDocument === null && !has() && Date.now() - t0 < DOC_WAIT_MS) await pause(250);
  // A read-only view reads the file KiCad shows (agent-read-doc.ts), not an opening in progress.
  if ((window as unknown as { __is1EcadReadOnly?: boolean }).__is1EcadReadOnly === true) return;
  let dialogSince = 0;
  while (engine()?.kicadOpenFileBusy?.()) {
    // The open waits on one of KiCad's message boxes ("An error was found when loading the schematic
    // that has been automatically fixed", a format question): nothing goes on until the user answers
    // it, so say that instead of waiting out the minute and blaming a slow open.
    const dialog = openDialog();
    dialogSince = dialog === null ? 0 : dialogSince || Date.now();
    if (dialog !== null && Date.now() - dialogSince > DIALOG_WAIT_MS)
      throw new Error(`KiCad is showing a message${dialog ? ` ("${dialog}")` : ""} in the editor while it opens the file, and waits for the user to answer it: ask the user to answer it (for example OK), then try again`);
    if (Date.now() - t0 > SETTLE_MS) throw new Error(`The editor has been opening a file for over ${Math.round(SETTLE_MS / 1000)} s; try again when it shows the design`);
    await pause(250);
  }
}
/** How long a KiCad dialog may hold up an open before a call says so. */
const DIALOG_WAIT_MS = 8_000;
/** The title of a KiCad dialog waiting for the user ("" when it has none), or null when none is up. */
function openDialog(): string | null {
  type Info = { typeName: string; label: string };
  const reg = (window as unknown as { wxElementRegistry?: { findAll(f: { visible: boolean }): Info[] } }).wxElementRegistry;
  const up = (reg?.findAll({ visible: true }) ?? []).filter((e) => /Dialog/.test(e.typeName) && !/Progress/i.test(e.typeName));
  return up.length ? (up.find((e) => e.label)?.label ?? "").slice(0, 80) : null;
}

/** Runs one tool; calls run one after the other. Errors are plain sentences the model can act on.
 *  `files`: what an export hands to the page beside the answer. `agreed`: the user's yes from the page's panel (agent-safety.ts).
 *  `own`: the page asks by itself (agent-read-doc.ts `waitsForDocument`). */
export function callTool(name: string, input: unknown, agreed?: Agreed, own = false): Promise<{ result: unknown; files?: WithFiles["files"] }> {
  if (name === "ecad_drc_run") return drcRunTool((input && typeof input === "object" ? input : {}) as Args).then((result) => ({ result }));
  const run = async () => {
    const given = input && typeof input === "object" && !Array.isArray(input) ? (input as Args) : {};
    const routed = resolveGroup(name, given);
    if (routed && "help" in routed) return { result: describe(routed.help) };
    // A group call: which group and action, and what was sent beside args (the hint when it's needed).
    const via = routed ? { tool: name, action: String(given.action), outside: Object.keys(given).filter((k) => k !== "action" && k !== "args") } : undefined;
    if (routed) { name = routed.flat; input = routed.args; }
    const tool = allTools().find((t) => t.name === name);
    if (!tool) throw new Error(`No tool ${name}; the tools are ${GROUPS.map((g) => g.name).join(", ")} and ${HELP}`);
    // Its arguments as its schema says (agent-args.ts): never "undefined" in a field or a move to 0 for null.
    const a = checkArgs(tool.input_schema, input && typeof input === "object" && !Array.isArray(input) ? (input as Args) : {}, via);
    if (a instanceof Error) throw a;
    await editorSettled(waitsForDocument(tool.name, own));
    const checking = tool.effect === "change" ? changeDuringCheck(pendingDrc.value, Date.now()) : null;
    if (checking) throw new Error(checking);
    // After a change, also one that failed (it may have been made): no check from before it counts.
    const value = await (async () => { try { setAgreed(tool.effect === "change" ? agreed : undefined); return await tool.run(a); } finally { setAgreed(undefined); if (tool.effect === "change") designChanged(); } })();
    // The model gets no file contents, whichever tool made them: files go to the page only.
    return value instanceof WithFiles ? { result: withoutFileBytes(value.result), files: value.files } : { result: withoutFileBytes(value) };
  };
  // The Verify dialog's check in the background: nobody waits for it.
  if (inBackground() && (name === "ecad_drc" || (name === "ecad_checks" && (input as { action?: unknown } | null)?.action === "drc"))) return run();
  const next = queue.then(run, run);
  queue = next.catch(() => undefined);
  return next;
}
