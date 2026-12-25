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

import type * as Y from "yjs";
import {
  args,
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
import { ENGINE_TOOLS } from "./agent-engine-tools";
import { createDocumentAPI } from "@/plugins/document-api";
import { editSize } from "@/plugins/edits";
import { placeClipboard } from "@/plugins/placement";
import { browserExportsAvailable, runBrowserExports, type BrowserExportRun } from "@/plugins/browser-exports";
import { subscribeLocalSelection } from "@/wasm/collab/local-selection";
import { EDIT_LIMITS, type ExportOptions } from "@pcbjam/plugin-platform/api";
import { currentRoute } from "./error-reporting";
import { withBase } from "./base-path";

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
  if (!d) throw new Error("The editor is still loading the document (or this session has no shared document); try again in a moment");
  return d;
}

type EngineModule = { kicadSheetsGetTree?(): string; kicadOpenFileBusy?(): boolean };
const engine = () => (window as unknown as { Module?: EngineModule }).Module;

// ------------------------------------------------------------------------- KiCad text

const unq = (atom: SNode | undefined): string => (typeof atom === "string" ? unquoteAtom(atom) : "");
const quote = (text: string): string => `"${text.replace(/\\/g, "\\\\").replace(/"/g, '\\"').replace(/\n/g, "\\n")}"`;
const isList = (n: SNode | undefined): n is SNode[] => Array.isArray(n);
const child = (node: SNode[], head: string): SNode[] | undefined => node.find((c): c is SNode[] => isList(c) && c[0] === head);
const children = (node: SNode[], head: string): SNode[][] => node.filter((c): c is SNode[] => isList(c) && c[0] === head);
const num = (atom: SNode | undefined): number => { const v = Number(atom); return Number.isFinite(v) ? v : 0; };
const fmt = (v: number): string => String(Math.round(v * 1e6) / 1e6);

/** An item of the shared document as KiCad's text (with its child items), parsed. */
let cache: { doc: Y.Doc; nodes: Map<string, SNode[] | null> } | null = null;
function itemNode(d: Y.Doc, id: string): SNode[] | null {
  if (!cache || cache.doc !== d) {
    const fresh = { doc: d, nodes: new Map<string, SNode[] | null>() };
    d.on("update", () => fresh.nodes.clear());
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
    const forms = parseSexpr(renderItem({ items }, id));
    node = forms.length === 1 && isList(forms[0]) ? forms[0] : null;
  }
  cache.nodes.set(id, node);
  return node;
}

function idsOfType(d: Y.Doc, types: string[]): string[] {
  const out: string[] = [];
  kicadItemsMap(d).forEach((item, id) => { if (types.includes(String(item.get("type")))) out.push(id); });
  return out.sort();
}

/** The board's net table (older files number their nets: (net 3 "GND")). */
function netTable(d: Y.Doc): Map<string, string> {
  const names = new Map<string, string>();
  for (const slot of fields(d.getArray<Slot>(Y_KDOC_LAYOUT).toArray(), "net")) {
    const a = args(slot);
    names.set(unquoteAtom(a[0] ?? ""), unquoteAtom(a[1] ?? a[0] ?? ""));
  }
  return names;
}
function netName(net: SNode[] | undefined, table: Map<string, string>): string {
  if (!net) return "";
  if (net.length >= 3) return unq(net[2]);
  const one = unq(net[1]);
  return table.get(one) ?? one;
}

// ------------------------------------------------------------------------- components

interface Pin { number: string; name?: string; net?: string }
interface Component {
  id: string; ref: string; value: string; footprint: string; lib: string;
  fields: Record<string, string>; x: number; y: number; rotation: number;
  layer?: string; unit?: number; pins: Pin[];
}

function component(d: Y.Doc, id: string, table: Map<string, string> | null): Component | null {
  const node = itemNode(d, id);
  if (!node || (node[0] !== "symbol" && node[0] !== "footprint")) return null;
  const props: Record<string, string> = {};
  for (const p of children(node, "property")) props[unq(p[1])] = unq(p[2]);
  const at = child(node, "at") ?? [];
  const isFp = node[0] === "footprint";
  const pins: Pin[] = isFp
    ? children(node, "pad").map((pad) => {
        const fn = unq(child(pad, "pinfunction")?.[1]);
        const net = table ? netName(child(pad, "net"), table) : "";
        return { number: unq(pad[1]), ...(fn ? { name: fn } : {}), ...(net ? { net } : {}) };
      })
    : children(node, "pin").map((pin) => ({ number: unq(pin[1]) }));
  const unit = child(node, "unit");
  return {
    id,
    ref: props.Reference ?? "",
    value: props.Value ?? "",
    footprint: isFp ? unq(node[1]) : props.Footprint ?? "",
    lib: isFp ? unq(node[1]) : unq(child(node, "lib_id")?.[1]),
    fields: props,
    x: num(at[1]), y: num(at[2]), rotation: num(at[3]),
    ...(isFp ? { layer: unq(child(node, "layer")?.[1]) } : {}),
    ...(unit ? { unit: num(unit[1]) } : {}),
    pins,
  };
}

function components(d: Y.Doc): Component[] {
  const table = editor() === "pcbnew" ? netTable(d) : null;
  return idsOfType(d, ["symbol", "footprint", "module"])
    .map((id) => component(d, id, table))
    .filter((c): c is Component => !!c && !!c.ref && !c.ref.startsWith("#"));
}

function byRef(d: Y.Doc, ref: string): Component[] {
  const found = components(d).filter((c) => c.ref === ref);
  if (found.length) return found;
  if (editor() === "eeschema") {
    const elsewhere = (hierarchyRefs() ?? []).find((r) => r.ref === ref);
    if (elsewhere) throw new Error(`${ref} is on another sheet (${elsewhere.file.split("/").pop()}): show it with ecad_zoom_to {"refs":["${ref}"]} first`);
  }
  throw new Error(`No component ${ref} in the open ${editor() === "pcbnew" ? "board" : "sheet"}; ecad_find_components lists them`);
}

const glob = (pattern: string): RegExp =>
  new RegExp("^" + pattern.replace(/[.+^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*").replace(/\?/g, ".") + "$", "i");

function brief(c: Component) {
  return { ref: c.ref, value: c.value, footprint: c.footprint, x: c.x, y: c.y, rotation: c.rotation, ...(c.layer ? { layer: c.layer } : {}), ...(c.unit && c.unit > 1 ? { unit: c.unit } : {}) };
}

// ------------------------------------------------------------------------- nets (board)

function pcbNets(d: Y.Doc): Map<string, string[]> {
  if (editor() !== "pcbnew")
    throw new Error("Nets come from KiCad's connectivity, which only the board's document carries; in the schematic use ecad_highlight with net names, or switch to the board (ecad_switch_editor)");
  const nets = new Map<string, string[]>();
  for (const c of components(d)) for (const p of c.pins) {
    if (!p.net) continue;
    const list = nets.get(p.net) ?? [];
    list.push(`${c.ref}.${p.number}${p.name ? ` (${p.name})` : ""}`);
    nets.set(p.net, list);
  }
  for (const name of netTable(d).values()) if (name && !nets.has(name)) nets.set(name, []);
  return nets;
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
function documentApi(): ReturnType<typeof createDocumentAPI> {
  const d = doc();
  if (docApi?.doc === d) return docApi.api;
  const r = route();
  const api = createDocumentAPI({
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

function itemText(d: Y.Doc, id: string): string | null {
  const node = itemNode(d, id);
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
    if (editSize(request) > EDIT_LIMITS.confirmAbove
        && !window.confirm(`The agent asks to change ${editSize(request)} items in one step ("${request.label}"). Allow it?`))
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
      const d = doc(), r = route(), tool = editor();
      const comps = components(d);
      const out: Record<string, unknown> = { editor: tool === "pcbnew" ? "pcb" : "schematic", app: tool, project: r.project, file: r.file, components: comps.length };
      if (tool === "eeschema") {
        const state = parseSheetsState(engine()?.kicadSheetsGetTree?.() || "null");
        if (state) out.sheets = state.sheets.map((s) => ({ name: s.name, file: s.file.split("/").pop(), page: s.page, current: s.path === state.current }));
        const all = hierarchyRefs();
        if (all) out.components_in_hierarchy = new Set(all.map((row) => row.ref)).size;
        out.note = "Reads see the sheet on screen; ecad_zoom_to a reference shows its sheet.";
      } else {
        const layers = new Set<string>();
        let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
        for (const id of idsOfType(d, ["segment", "arc", "via", "zone", "gr_line", "gr_arc", "gr_circle", "gr_rect", "gr_poly", "gr_curve"])) {
          const node = itemNode(d, id);
          if (!node) continue;
          const layer = unq(child(node, "layer")?.[1]);
          if (layer) layers.add(layer);
          if (layer !== "Edge.Cuts") continue;
          const points: SNode[][] = ["start", "end", "mid", "center"].map((k) => child(node, k)).filter((p): p is SNode[] => !!p);
          const pts = child(node, "pts");
          if (pts) points.push(...children(pts, "xy"));
          for (const p of points) { const x = num(p[1]), y = num(p[2]); minX = Math.min(minX, x); minY = Math.min(minY, y); maxX = Math.max(maxX, x); maxY = Math.max(maxY, y); }
        }
        for (const c of comps) if (c.layer) layers.add(c.layer);
        out.nets = pcbNets(d).size;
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
      const d = doc(), ids = getLocalSelection().uuids;
      const table = editor() === "pcbnew" ? netTable(d) : null;
      const out = ids.slice(0, 500).map((id) => {
        const c = component(d, id, table);
        if (c) return brief(c);
        return { id, type: String(kicadItemsMap(d).get(id)?.get("type") ?? "unknown") };
      });
      return capped({ count: ids.length, items: out }, "a smaller selection");
    },
  },
  {
    name: "ecad_find_components", effect: "read",
    description: "Find components by reference, value, footprint or a field, with * and ? wildcards (case-insensitive). 'query' matches any of reference, value and footprint.",
    input_schema: obj({ query: S.str("Matches reference, value or footprint, e.g. \"C*\" or \"*0603*\""), reference: S.str("e.g. \"R1?\""), value: S.str("e.g. \"10k\""), footprint: S.str("e.g. \"*SOIC-8*\""), field: S.str("A field name, with field_value"), field_value: S.str("Value of that field, wildcards allowed") }),
    run: (a) => {
      const d = doc();
      const test = (pattern: unknown, text: string) => typeof pattern !== "string" || glob(pattern).test(text);
      const found = components(d).filter((c) =>
        (typeof a.query !== "string" || [c.ref, c.value, c.footprint].some((t) => glob(a.query as string).test(t))) &&
        test(a.reference, c.ref) && test(a.value, c.value) && test(a.footprint, c.footprint) &&
        (typeof a.field !== "string" || test(a.field_value ?? "*", c.fields[a.field] ?? "\u0000")));
      const result: Record<string, unknown> = { count: found.length, components: capped(found.map(brief), "a narrower pattern") };
      if (editor() === "eeschema") {
        const here = new Set(components(d).map((c) => c.ref));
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
      const units = byRef(doc(), String(a.ref));
      const first = units[0]!;
      return capped({ ...first, id: undefined, ...(units.length > 1 ? { units: units.map((u) => ({ unit: u.unit, x: u.x, y: u.y, pins: u.pins.map((p) => p.number) })) } : {}) }, "ecad_net for the nets");
    },
  },
  {
    name: "ecad_net", effect: "read",
    description: "The pads on one net of the board (REF.PAD and pin function).",
    input_schema: obj({ name: S.str("Net name, e.g. \"GND\" or \"/MCU/SDA\"") }, ["name"]),
    run: (a) => {
      const nets = pcbNets(doc()), name = String(a.name);
      const members = nets.get(name);
      if (!members) {
        const like = [...nets.keys()].filter((n) => n.toLowerCase().includes(name.toLowerCase())).slice(0, 20);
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
      const nets = [...pcbNets(doc()).entries()]
        .filter(([n]) => typeof a.pattern !== "string" || glob(a.pattern).test(n))
        .map(([name, m]) => ({ name, pads: m.length }))
        .sort((x, y) => x.name.localeCompare(y.name));
      return { count: nets.length, nets: capped(nets, "a pattern") };
    },
  },
  {
    name: "ecad_read_items", effect: "read",
    description: "Items of the open document (the board, or the sheet on screen) as KiCad s-expressions with their ids, a page at a time (top-level items with their children inside; next_cursor for the next page). Filter by types, e.g. [\"footprint\"], [\"segment\",\"via\"], [\"symbol\",\"wire\",\"label\"]. Also the document revision.",
    input_schema: obj({ types: { type: "array", items: { type: "string" }, description: "Item types; empty: all" }, cursor: S.num("From next_cursor; 0 to start"), limit: S.num("Items per page, at most 200 (default 50)") }),
    run: (a) => {
      const api = documentApi(), d = doc();
      const types = Array.isArray(a.types) ? (a.types as unknown[]).filter((t): t is string => typeof t === "string") : [];
      const limit = Math.min(Math.max(Number(a.limit) || 50, 1), 200);
      let cursor = Math.max(Number(a.cursor) || 0, 0);
      const out: { id: string; type: string; sexpr: string }[] = [];
      let chars = 0, next: number | null = null;
      // Top-level items only: a footprint's pads and a symbol's pins are inside its text.
      for (;;) {
        const page = api.items(cursor, 200, types);
        let i = 0;
        for (; i < page.items.length && out.length < limit; i++) {
          const it = page.items[i] as { id: string; type: string; parent: string | null };
          if (it.parent) continue;
          const text = itemText(d, it.id) ?? "";
          if (out.length && chars + text.length > MAX_RESULT_CHARS) break;
          out.push({ id: it.id, type: it.type, sexpr: text.length > MAX_RESULT_CHARS ? text.slice(0, MAX_RESULT_CHARS) + " …(truncated: read it alone with ecad_get_items)" : text });
          chars += text.length;
        }
        if (i < page.items.length) { next = cursor + i; break; }
        if (page.nextCursor === null) break;
        cursor = page.nextCursor;
      }
      return { revision: api.revision(), items: out, next_cursor: next };
    },
  },
  {
    name: "ecad_get_items", effect: "read",
    description: "Items by id as KiCad s-expressions (with their children), and the document revision.",
    input_schema: obj({ ids: { type: "array", items: { type: "string" }, description: "Item ids (uuids), at most 100" } }, ["ids"]),
    run: (a) => {
      const api = documentApi(), d = doc();
      const ids = (Array.isArray(a.ids) ? a.ids : []).filter((id): id is string => typeof id === "string").slice(0, 100);
      const items = ids.map((id) => {
        const type = kicadItemsMap(d).get(id)?.get("type");
        if (type === undefined) return { id, error: "not in the open document" };
        const text = itemText(d, id) ?? "";
        return { id, type: String(type), sexpr: text.length > MAX_RESULT_CHARS ? text.slice(0, MAX_RESULT_CHARS) + " …(truncated)" : text };
      });
      return capped({ revision: api.revision(), items }, "fewer ids");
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
    description: "Board: fabrication files written by the editor's own KiCad (kinds: gerbers, drill, ipc356, fab-components), with options. Returns the file names and sizes; the files themselves go to the PDM page (to attach), and ecad_export_file returns one as base64.",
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
    description: "One file of a recent ecad_export, as base64 (at most 4 MB; larger files go to the page only).",
    input_schema: obj({ export_id: S.str("From ecad_export"), name: S.str("File name from its list") }, ["export_id", "name"]),
    run: (a) => {
      const runs = exportStore.get(String(a.export_id));
      if (!runs) throw new Error("No such export (only the last three are kept): run ecad_export again");
      const file = runs.flatMap((r) => r.files).find((f) => f.name === a.name);
      if (!file) throw new Error(`No file ${String(a.name)} in that export`);
      if (file.bytes.length > 4 * 1024 * 1024) throw new Error(`${file.name} is ${file.bytes.length} bytes: too large to return; the page has it`);
      return new WithFiles({ name: file.name, size: file.bytes.length, mime: mimeOf(file.name), base64: base64(file.bytes) }, [{ name: file.name, mime: mimeOf(file.name), base64: base64(file.bytes) }]);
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
      const d = doc(), refs = (a.refs as string[]) ?? [];
      const comps = components(d), ids: string[] = [], missing: string[] = [];
      for (const ref of refs) { const hit = comps.filter((c) => c.ref === ref); if (hit.length) ids.push(...hit.map((c) => c.id)); else missing.push(ref); }
      const result = await selectItems(ids);
      return { selected: result.selected.length, ...(missing.length ? { missing, note: "not on the open board/sheet" } : {}), ...(result.held.length ? { held_by_collaborators: result.held.length } : {}) };
    },
  },
  {
    name: "ecad_highlight", effect: "view",
    description: "Highlight components (by reference) and/or nets (by name) in KiCad for a while; an empty call clears it.",
    input_schema: obj({ refs: S.refs, nets: { type: "array", items: { type: "string" }, description: "Net names" }, seconds: S.num("How long, default 15") }),
    run: (a) => {
      const d = doc(), refs = (a.refs as string[]) ?? [], nets = (a.nets as string[]) ?? [];
      const comps = components(d), ids: string[] = [], missing: string[] = [];
      for (const ref of refs) { const hit = comps.filter((c) => c.ref === ref); if (hit.length) ids.push(...hit.map((c) => c.id)); else missing.push(ref); }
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
    description: "Open the project's schematic or board (same name as the open file) in this frame. Refused while there are unsaved changes: save first.",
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
      const d = doc(), ref = String(a.ref), name = String(a.field), value = String(a.value);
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
      const d = doc(), ref = String(a.ref);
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
      const d = doc(), ref = String(a.ref);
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
        window.confirm(`The agent asks to update the PCB from the schematic. These changes need your approval:\n\n${changes.slice(0, 30).join("\n")}${changes.length > 30 ? `\n… and ${changes.length - 30} more` : ""}\n\nApply them?`);
      const r = await updatePcb({ dryRun, deleteUnused: a.delete_unused === true }, AbortSignal.timeout(600_000), confirm);
      if (r && typeof r === "object" && "error" in r) throw new Error(String((r as { error: unknown }).error));
      return capped(r, "dry_run first and read the report");
    },
  },
];

function runAction(tool: string, action: string, what: string) {
  if (editor() !== tool) throw new Error(`${what} runs in the ${tool === "pcbnew" ? "board" : "schematic"} editor: switch first (ecad_switch_editor)`);
  const mod = (window as unknown as { Module?: { kicadTestRunAction?: (name: string) => boolean } }).Module;
  if (!mod?.kicadTestRunAction?.(action)) throw new Error(`The editor could not open ${what} now`);
  return { opened: true, note: `KiCad's ${what} dialog is open for the user; ask them what it reports (this bridge cannot read the results)` };
}

/** The bridge's tools and the engine's (DRC, ERC, nets, outputs…: the engine patch), one list. */
const allTools = () => [...TOOLS, ...ENGINE_TOOLS];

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

/** What the bridge's "tools" message publishes: the group tools and ecad_help. */
export function toolSpecs(): GroupSpec[] {
  return [...GROUPS.map(groupSpec), helpSpec()];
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

/** Runs one tool; calls run one after the other. Errors are plain sentences the model can act on.
 *  `files`: what an export hands to the page beside the answer. */
export function callTool(name: string, input: unknown): Promise<{ result: unknown; files?: WithFiles["files"] }> {
  const run = async () => {
    const routed = resolveGroup(name, input && typeof input === "object" && !Array.isArray(input) ? (input as Args) : {});
    if (routed && "help" in routed) return { result: describe(routed.help) };
    if (routed) { name = routed.flat; input = routed.args; }
    const tool = allTools().find((t) => t.name === name);
    if (!tool) throw new Error(`No tool ${name}; the tools are ${GROUPS.map((g) => g.name).join(", ")} and ${HELP}`);
    if (engine()?.kicadOpenFileBusy?.()) throw new Error("The editor is opening a file; try again in a moment");
    const a = input && typeof input === "object" && !Array.isArray(input) ? (input as Args) : {};
    const value = await tool.run(a);
    return value instanceof WithFiles ? { result: value.result, files: value.files } : { result: value };
  };
  const next = queue.then(run, run);
  queue = next.catch(() => undefined);
  return next;
}
