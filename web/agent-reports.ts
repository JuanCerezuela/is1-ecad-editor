// iS1 ECAD Editor: the agent's report tools as plain functions (no editor, no KiCad, no DOM), so
// that a question an engineer asks takes one call: a net's pads, tracks, vias, zones, connectivity
// and DRC items; a component with its symbol; DRC/ERC grouped; the schematic read from its files.
// agent-tools.ts gathers the inputs (the shared document, KiCad's engine, the project files in the
// editor's file system) and calls these. Copied to web/standalone/src/lib/agent-reports.ts by
// scripts/is1-ecad/rebrand.py. Unit tests: node --test --import tsx scripts/is1-ecad/web/agent-reports.test.ts
//
// Output conventions: compact JSON, units in the key (x_mm, length_mm, area_mm2, rotation_deg),
// lists capped with a last entry "truncated, N more", and a `source` saying where data came from.

export type SNode = string | SNode[];
type Json = Record<string, unknown>;

// ------------------------------------------------------------------------- s-expressions

/** KiCad's s-expression text → nodes; quoted strings keep their quotes (as @pcbjam/shared's parseSexpr). */
export function parseSexpr(src: string): SNode[] {
  let i = 0;
  const n = src.length;
  const out: SNode[] = [];
  const stack: SNode[][] = [];
  while (i < n) {
    const c = src.charCodeAt(i);
    if (c === 40 /* ( */) {
      const list: SNode[] = [];
      (stack.length ? stack[stack.length - 1]! : out).push(list);
      stack.push(list);
      i++;
    } else if (c === 41 /* ) */) {
      if (!stack.length) throw new Error("parseSexpr: unbalanced ')'");
      stack.pop();
      i++;
    } else if (c === 32 || c === 9 || c === 10 || c === 13 || c === 12) {
      i++;
    } else if (c === 34 /* " */) {
      const start = i++;
      while (i < n && src.charCodeAt(i) !== 34) i += src.charCodeAt(i) === 92 ? 2 : 1;
      if (i >= n) throw new Error("parseSexpr: unterminated string");
      i++;
      (stack.length ? stack[stack.length - 1]! : out).push(src.slice(start, i));
    } else {
      const start = i;
      while (i < n) {
        const d = src.charCodeAt(i);
        if (d === 40 || d === 41 || d === 34 || d === 32 || d === 9 || d === 10 || d === 13 || d === 12) break;
        i++;
      }
      (stack.length ? stack[stack.length - 1]! : out).push(src.slice(start, i));
    }
  }
  if (stack.length) throw new Error("parseSexpr: unbalanced '(' at end of text");
  return out;
}

/** An atom's text: quotes and escapes removed. */
export function unq(atom: SNode | undefined): string {
  if (typeof atom !== "string") return "";
  if (atom.length < 2 || atom[0] !== '"') return atom;
  return atom.slice(1, -1).replace(/\\(.)/g, (_, c: string) => (c === "n" ? "\n" : c === "t" ? "\t" : c));
}
export const isList = (n: SNode | undefined): n is SNode[] => Array.isArray(n);
export const child = (node: SNode[], head: string): SNode[] | undefined => node.find((c): c is SNode[] => isList(c) && c[0] === head);
export const children = (node: SNode[], head: string): SNode[][] => node.filter((c): c is SNode[] => isList(c) && c[0] === head);
const num = (atom: SNode | undefined): number => { const v = Number(atom); return Number.isFinite(v) ? v : 0; };
/** mm rounded to µm (positions), or to 0.01 (lengths, areas). */
export const r3 = (v: number): number => Math.round(v * 1000) / 1000;
export const r2 = (v: number): number => Math.round(v * 100) / 100;
/** (yes/no) flags: (dnp yes), (dnp), (in_bom no). */
const flag = (node: SNode[], head: string, dflt: boolean): boolean => {
  const f = child(node, head);
  if (!f) return node.includes(head) ? true : dflt;
  return f.length < 2 ? true : f[1] !== "no" && f[1] !== "false";
};

// ------------------------------------------------------------------------- caps

/** A list, at most `max` entries; then "truncated, N more". */
export function capList<T>(list: T[], max: number): (T | string)[] {
  if (list.length <= max) return list;
  return [...list.slice(0, Math.max(0, max)), `truncated, ${list.length - max} more`];
}

/**
 * A value made to fit `maxChars` of JSON: the longest arrays are cut first (with their "truncated,
 * N more" marker), then long strings. Never throws; the shape stays (objects keep their keys).
 */
export function shrink(value: unknown, maxChars: number): unknown {
  const v = structuredCloneJson(value);
  for (let round = 0; round < 40 && JSON.stringify(v).length > maxChars; round++) {
    const longest = findLongest(v);
    if (!longest) break;
    const { holder, key, arr } = longest;
    const real = arr.filter((x) => !(typeof x === "string" && /^truncated, \d+ more$/.test(x)));
    const already = arr.length - real.length ? Number(/(\d+)/.exec(String(arr[arr.length - 1]))?.[1] ?? 0) : 0;
    const keep = Math.max(0, Math.floor(real.length * 0.5));
    const cut = real.length - keep + already;
    (holder as Record<string | number, unknown>)[key] = keep || cut ? [...real.slice(0, keep), `truncated, ${cut} more`] : [];
    if (real.length <= 1 && round > 30) break;
  }
  const text = JSON.stringify(v);
  if (text.length > maxChars) {
    // Still too big (one huge string or object): a preview.
    return { truncated: true, chars: text.length, preview: text.slice(0, Math.max(200, maxChars - 200)) };
  }
  return v;
}
function structuredCloneJson(v: unknown): unknown { return v === undefined ? null : JSON.parse(JSON.stringify(v)); }
function findLongest(root: unknown): { holder: unknown; key: string | number; arr: unknown[] } | null {
  let best: { holder: unknown; key: string | number; arr: unknown[]; size: number } | null = null;
  const walk = (node: unknown, holder: unknown, key: string | number | null): void => {
    if (Array.isArray(node)) {
      const real = node.filter((x) => !(typeof x === "string" && /^truncated, \d+ more$/.test(x))).length;
      if (holder !== null && key !== null && real > 1) {
        const size = JSON.stringify(node).length;
        if (!best || size > best.size) best = { holder, key, arr: node, size };
      }
      node.forEach((x, i) => walk(x, node, i));
    } else if (node && typeof node === "object") {
      for (const [k, x] of Object.entries(node as Json)) walk(x, node, k);
    }
  };
  walk(root, null, null);
  return best;
}

// ------------------------------------------------------------------------- the board

export type PadType = "SMD" | "THT" | "NPTH" | "edge connector";
export interface Pad {
  ref: string; number: string; type: PadType; shape: string; layers: string[];
  x: number; y: number; net: string; pin?: string; pin_type?: string; drill?: number; uuid?: string;
}
export interface Footprint {
  ref: string; value: string; lib: string; layer: string; x: number; y: number; rotation: number;
  attrs: string[]; fields: Record<string, string>; models: { path: string; hidden: boolean }[];
  pads: Pad[]; uuid?: string; path?: string; sheetfile?: string;
}
export interface Track { kind: "segment" | "arc"; layer: string; width: number; net: string; length: number; x: number; y: number; uuid?: string }
export interface Via { x: number; y: number; size: number; drill: number; layers: string[]; type: "through" | "blind" | "buried" | "micro"; net: string; uuid?: string }
export interface ZoneFill { layer: string; islands: number; area_mm2: number }
export interface Zone {
  uuid?: string; name: string; net: string; layers: string[]; priority: number; rule_area: boolean;
  island_removal: string; island_area_min_mm2?: number; pad_connection: string; fills: ZoneFill[]; has_fill_data: boolean;
}
export interface Board {
  footprints: Footprint[]; tracks: Track[]; vias: Via[]; zones: Zone[];
  nets: string[]; copperLayers: string[];
}

/** The board's net table: (net 3 "GND") → "3" → "GND" (files before KiCad 10 number their nets). */
export function netTableOf(top: SNode[]): Map<string, string> {
  const t = new Map<string, string>();
  for (const n of top) if (isList(n) && n[0] === "net" && n.length >= 3) t.set(unq(n[1]), unq(n[2]));
  return t;
}
function netOf(node: SNode[], table: Map<string, string>): string {
  const named = child(node, "net_name");
  if (named) return unq(named[1]);
  const net = child(node, "net");
  if (!net) return "";
  if (net.length >= 3) return unq(net[2]);
  const one = unq(net[1]);
  return table.get(one) ?? one;
}

/** KiCad's rotation of a footprint-local point (y down, angle counter-clockwise on screen). */
function rotate(x: number, y: number, deg: number): [number, number] {
  if (!deg) return [x, y];
  const a = (deg * Math.PI) / 180, c = Math.cos(a), s = Math.sin(a);
  return [x * c + y * s, -x * s + y * c];
}
const PAD_TYPES: Record<string, PadType> = { smd: "SMD", thru_hole: "THT", np_thru_hole: "NPTH", connect: "edge connector" };
const layersOf = (node: SNode[]): string[] => (child(node, "layers") ?? []).slice(1).map(unq);

export function footprintOf(node: SNode[], table: Map<string, string>): Footprint {
  const fields: Record<string, string> = {};
  for (const p of children(node, "property")) fields[unq(p[1])] = unq(p[2]);
  // KiCad 5/6 files: fp_text reference / value.
  for (const t of children(node, "fp_text")) {
    if (t[1] === "reference" && !fields.Reference) fields.Reference = unq(t[2]);
    if (t[1] === "value" && !fields.Value) fields.Value = unq(t[2]);
  }
  const at = child(node, "at") ?? [];
  const fx = num(at[1]), fy = num(at[2]), rot = num(at[3]);
  const ref = fields.Reference ?? "";
  const attr = child(node, "attr");
  const pads: Pad[] = children(node, "pad").map((p) => {
    const pat = child(p, "at") ?? [];
    const [dx, dy] = rotate(num(pat[1]), num(pat[2]), rot);
    const drill = child(p, "drill");
    const fn = unq(child(p, "pinfunction")?.[1]);
    const pt = unq(child(p, "pintype")?.[1]);
    const dval = drill ? drill.slice(1).find((x) => typeof x === "string" && /^[0-9.]+$/.test(x)) : undefined;
    return {
      ref, number: unq(p[1]), type: PAD_TYPES[String(p[2])] ?? (String(p[2]) as PadType), shape: String(p[3] ?? ""),
      layers: layersOf(p), x: r3(fx + dx), y: r3(fy + dy), net: netOf(p, table),
      ...(fn ? { pin: fn } : {}), ...(pt ? { pin_type: pt } : {}), ...(dval ? { drill: num(dval) } : {}),
      ...(child(p, "uuid") ? { uuid: unq(child(p, "uuid")![1]) } : child(p, "tstamp") ? { uuid: unq(child(p, "tstamp")![1]) } : {}),
    };
  });
  return {
    ref, value: fields.Value ?? "", lib: unq(node[1]), layer: unq(child(node, "layer")?.[1]),
    x: r3(fx), y: r3(fy), rotation: rot,
    attrs: attr ? attr.slice(1).filter((x): x is string => typeof x === "string") : [],
    fields,
    models: children(node, "model").map((m) => ({ path: unq(m[1]), hidden: m.includes("hide") || flag(m, "hide", false) })),
    pads,
    ...(child(node, "uuid") ? { uuid: unq(child(node, "uuid")![1]) } : {}),
    ...(child(node, "path") ? { path: unq(child(node, "path")![1]) } : {}),
    ...(child(node, "sheetfile") ? { sheetfile: unq(child(node, "sheetfile")![1]) } : {}),
  };
}

const xy = (node: SNode[], head: string): [number, number] => { const p = child(node, head) ?? []; return [num(p[1]), num(p[2])]; };
function arcLength(s: [number, number], m: [number, number], e: [number, number]): number {
  const [ax, ay] = s, [bx, by] = m, [cx, cy] = e;
  const d = 2 * (ax * (by - cy) + bx * (cy - ay) + cx * (ay - by));
  if (Math.abs(d) < 1e-12) return Math.hypot(cx - ax, cy - ay);
  const ux = ((ax * ax + ay * ay) * (by - cy) + (bx * bx + by * by) * (cy - ay) + (cx * cx + cy * cy) * (ay - by)) / d;
  const uy = ((ax * ax + ay * ay) * (cx - bx) + (bx * bx + by * by) * (ax - cx) + (cx * cx + cy * cy) * (bx - ax)) / d;
  const rad = Math.hypot(ax - ux, ay - uy);
  const ang = (x: number, y: number) => Math.atan2(y - uy, x - ux);
  const a0 = ang(ax, ay), a1 = ang(bx, by), a2 = ang(cx, cy);
  const norm = (v: number) => ((v % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI);
  // The sweep from start to end that passes through mid.
  const ccw = norm(a2 - a0), viaMid = norm(a1 - a0);
  const sweep = viaMid <= ccw ? ccw : 2 * Math.PI - ccw;
  return rad * sweep;
}
/** Shoelace area of a (fractured) KiCad polygon: holes are slits, so the sum is the net area. */
function polygonArea(pts: SNode[]): number {
  const p = children(pts, "xy").map((q) => [num(q[1]), num(q[2])] as const);
  let a = 0;
  for (let i = 0; i < p.length; i++) { const [x1, y1] = p[i]!, [x2, y2] = p[(i + 1) % p.length]!; a += x1 * y2 - x2 * y1; }
  return Math.abs(a) / 2;
}
const ISLAND_MODES = ["remove all isolated islands", "keep all islands", "remove islands below island_area_min"];

export function zoneOf(node: SNode[], table: Map<string, string>): Zone {
  const fill = child(node, "fill");
  const mode = fill ? child(fill, "island_removal_mode") : undefined;
  const minArea = fill ? child(fill, "island_area_min") : undefined;
  const layers = child(node, "layers") ? layersOf(node) : [unq(child(node, "layer")?.[1])].filter(Boolean);
  const cp = child(node, "connect_pads");
  const fills = new Map<string, ZoneFill>();
  const polys = children(node, "filled_polygon");
  for (const fp of polys) {
    const layer = unq(child(fp, "layer")?.[1]) || layers[0] || "";
    const f = fills.get(layer) ?? { layer, islands: 0, area_mm2: 0 };
    f.islands++;
    const pts = child(fp, "pts");
    if (pts) f.area_mm2 = r2(f.area_mm2 + polygonArea(pts));
    fills.set(layer, f);
  }
  const keepout = child(node, "keepout");
  return {
    ...(child(node, "uuid") ? { uuid: unq(child(node, "uuid")![1]) } : {}),
    name: unq(child(node, "name")?.[1]),
    net: netOf(node, table), layers,
    priority: num(child(node, "priority")?.[1]),
    rule_area: !!keepout || flag(node, "rule_area", false),
    island_removal: ISLAND_MODES[num(mode?.[1])] ?? "remove all isolated islands",
    ...(minArea ? { island_area_min_mm2: num(minArea[1]) } : {}),
    pad_connection: cp && typeof cp[1] === "string" ? cp[1] : "thermal reliefs",
    fills: [...fills.values()],
    has_fill_data: polys.length > 0,
  };
}

/** The board from its top-level items (the shared document's, one at a time, or a .kicad_pcb file's). */
export function boardOf(top: Iterable<SNode[]>, table: Map<string, string>, copperLayers: string[] = []): Board {
  const b: Board = { footprints: [], tracks: [], vias: [], zones: [], nets: [], copperLayers };
  const nets = new Set<string>(table.values());
  for (const n of top) {
    const head = n[0];
    if (head === "footprint" || head === "module") b.footprints.push(footprintOf(n, table));
    else if (head === "segment" || head === "arc") {
      const s = xy(n, "start"), e = xy(n, "end");
      const length = head === "arc" ? arcLength(s, xy(n, "mid"), e) : Math.hypot(e[0] - s[0], e[1] - s[1]);
      b.tracks.push({ kind: head, layer: unq(child(n, "layer")?.[1]), width: num(child(n, "width")?.[1]), net: netOf(n, table), length, x: s[0], y: s[1], ...(child(n, "uuid") ? { uuid: unq(child(n, "uuid")![1]) } : {}) });
    } else if (head === "via") {
      const at = child(n, "at") ?? [];
      const type = n.includes("micro") ? "micro" : n.includes("blind") ? "blind" : n.includes("buried") ? "buried" : "through";
      b.vias.push({ x: num(at[1]), y: num(at[2]), size: num(child(n, "size")?.[1]), drill: num(child(n, "drill")?.[1]), layers: layersOf(n), type, net: netOf(n, table), ...(child(n, "uuid") ? { uuid: unq(child(n, "uuid")![1]) } : {}) });
    } else if (head === "zone") b.zones.push(zoneOf(n, table));
  }
  for (const f of b.footprints) for (const p of f.pads) if (p.net) nets.add(p.net);
  for (const t of b.tracks) if (t.net) nets.add(t.net);
  nets.delete("");
  b.nets = [...nets].sort();
  return b;
}

/** Copper layers of a board's (layers ...) table, in stack order. */
export function copperLayersOf(top: SNode[]): string[] {
  const layers = top.find((n): n is SNode[] => isList(n) && n[0] === "layers");
  if (!layers) return [];
  return layers.slice(1).filter(isList).map((l) => unq(l[1])).filter((name) => /\.Cu$/.test(name));
}

/** A .kicad_pcb file's text → the board. */
export function boardFromText(text: string): Board {
  const root = parseSexpr(text)[0];
  if (!isList(root) || root[0] !== "kicad_pcb") throw new Error("Not a KiCad board file");
  const top = root.filter(isList);
  return boardOf(top, netTableOf(root), copperLayersOf(root));
}

// ------------------------------------------------------------------------- DRC / ERC

export interface CheckItem { uuid?: string; description?: string; pos?: { x?: number; y?: number } }
export interface CheckViolation { type?: string; severity?: string; description?: string; excluded?: boolean; items?: CheckItem[] }
export interface DrcReport { violations?: CheckViolation[]; unconnected_items?: CheckViolation[]; schematic_parity?: CheckViolation[]; kicad_version?: string }
export interface ErcReport { sheets?: { path?: string; uuid_path?: string; violations?: CheckViolation[] }[]; kicad_version?: string }

export interface ItemInfo { kind: string; net: string; ref?: string; pad?: string; layer?: string }
/** uuid → what the item is (for DRC items: which net, which pad). */
export function itemIndex(b: Board): Map<string, ItemInfo> {
  const m = new Map<string, ItemInfo>();
  for (const f of b.footprints) {
    if (f.uuid) m.set(f.uuid, { kind: "footprint", net: "", ref: f.ref });
    for (const p of f.pads) if (p.uuid) m.set(p.uuid, { kind: "pad", net: p.net, ref: p.ref, pad: p.number });
  }
  for (const t of b.tracks) if (t.uuid) m.set(t.uuid, { kind: t.kind === "arc" ? "arc track" : "track", net: t.net, layer: t.layer });
  for (const v of b.vias) if (v.uuid) m.set(v.uuid, { kind: "via", net: v.net });
  for (const z of b.zones) if (z.uuid) m.set(z.uuid, { kind: z.rule_area ? "rule area" : "zone", net: z.net, layer: z.layers.join(",") });
  return m;
}
/** The nets a check item touches: by uuid, else the [net] KiCad writes in item descriptions. */
export function netsOfViolation(v: CheckViolation, index: Map<string, ItemInfo>): string[] {
  const out = new Set<string>();
  for (const it of v.items ?? []) {
    const known = it.uuid ? index.get(it.uuid) : undefined;
    if (known?.net) out.add(known.net);
    else if (!known) for (const m of String(it.description ?? "").matchAll(/\[([^\]]+)\]/g)) out.add(m[1]!);
  }
  return [...out];
}
const at = (v: CheckViolation) => {
  const it = v.items?.find((x) => x.pos) ?? v.items?.[0];
  return { ...(it?.pos ? { x_mm: r3(Number(it.pos.x ?? 0)), y_mm: r3(Number(it.pos.y ?? 0)) } : {}), what: (v.items ?? []).map((x) => x.description ?? "").filter(Boolean).join(" | ").slice(0, 240) || v.description || "" };
};

/** Violations grouped by type: count, severity, nets touched, first positions. */
export function groupViolations(list: CheckViolation[], index: Map<string, ItemInfo> | null, maxPerType: number, extra?: (v: CheckViolation) => Json) {
  const groups = new Map<string, { type: string; severity: string; description: string; count: number; excluded: number; nets: Map<string, number>; at: Json[] }>();
  for (const v of list) {
    const key = `${v.type ?? "unknown"}|${v.severity ?? ""}`;
    let g = groups.get(key);
    if (!g) groups.set(key, (g = { type: v.type ?? "unknown", severity: v.severity ?? "", description: v.description ?? "", count: 0, excluded: 0, nets: new Map(), at: [] }));
    if (v.excluded) { g.excluded++; continue; }
    g.count++;
    if (index) for (const n of netsOfViolation(v, index)) g.nets.set(n, (g.nets.get(n) ?? 0) + 1);
    if (g.at.length < maxPerType) g.at.push({ ...at(v), ...(extra ? extra(v) : {}) });
  }
  return [...groups.values()]
    .sort((a, b) => (a.severity === b.severity ? b.count - a.count : a.severity === "error" ? -1 : 1))
    .map((g) => ({
      type: g.type, severity: g.severity, description: g.description, count: g.count,
      ...(g.excluded ? { excluded: g.excluded } : {}),
      ...(g.nets.size ? { nets: Object.fromEntries(capList([...g.nets.entries()].sort((a, b) => b[1] - a[1]), 10).map((e) => (typeof e === "string" ? ["…", e] : e))) } : {}),
      at: g.count > g.at.length ? [...g.at, `truncated, ${g.count - g.at.length} more`] : g.at,
    }));
}

const sevCount = (list: CheckViolation[]) => {
  let errors = 0, warnings = 0, excluded = 0;
  for (const v of list) { if (v.excluded) excluded++; else if (v.severity === "error") errors++; else if (v.severity === "warning") warnings++; }
  return { errors, warnings, excluded };
};

/** DRC grouped by type and net, with positions; `net` keeps only what touches that net. */
export function drcSummary(report: DrcReport, index: Map<string, ItemInfo> | null, o: { maxPerType?: number; net?: string } = {}) {
  const max = Math.min(Math.max(o.maxPerType ?? 5, 1), 50);
  const keep = (v: CheckViolation) => !o.net || (index ? netsOfViolation(v, index).includes(o.net) : JSON.stringify(v).includes(`[${o.net}]`));
  const violations = (report.violations ?? []).filter(keep);
  const unconnected = (report.unconnected_items ?? []).filter(keep);
  const parity = (report.schematic_parity ?? []).filter(keep);
  const all = [...violations, ...unconnected, ...parity];
  const byNet = new Map<string, number>();
  if (index) for (const v of unconnected) if (!v.excluded) for (const n of netsOfViolation(v, index)) byNet.set(n, (byNet.get(n) ?? 0) + 1);
  const c = sevCount(all);
  return {
    summary: { ...c, pass: c.errors === 0, violations: violations.length, unconnected: unconnected.filter((v) => !v.excluded).length, parity: parity.length },
    violations: groupViolations(violations, index, max),
    unconnected: {
      count: unconnected.filter((v) => !v.excluded).length,
      ...(byNet.size ? { by_net: Object.fromEntries(capList([...byNet.entries()].sort((a, b) => b[1] - a[1]), 25).map((e) => (typeof e === "string" ? ["…", e] : e))) } : {}),
      at: capList(unconnected.filter((v) => !v.excluded).map(at), max * 2),
    },
    schematic_parity: groupViolations(parity, index, max),
  };
}

/** ERC grouped by type, with sheets and positions. */
export function ercSummary(report: ErcReport, o: { maxPerType?: number; sheet?: string } = {}) {
  const max = Math.min(Math.max(o.maxPerType ?? 5, 1), 50);
  const list: (CheckViolation & { sheet: string })[] = [];
  for (const s of report.sheets ?? []) {
    if (o.sheet && s.path !== o.sheet && !String(s.path).includes(o.sheet)) continue;
    for (const v of s.violations ?? []) list.push({ ...v, sheet: s.path ?? "/" });
  }
  const bySheet = new Map<string, number>();
  for (const v of list) if (!v.excluded) bySheet.set(v.sheet, (bySheet.get(v.sheet) ?? 0) + 1);
  const c = sevCount(list);
  return {
    summary: { ...c, pass: c.errors === 0, total: list.length },
    by_sheet: Object.fromEntries(bySheet),
    violations: groupViolations(list, null, max, (v) => ({ sheet: (v as { sheet: string }).sheet })),
  };
}

// ------------------------------------------------------------------------- one net

export interface KicadNetLength { net: string; pads?: number; vias?: number; track_mm?: number; via_mm?: number; total_mm?: number; layers_mm?: Record<string, number>; netclass?: string }
export interface EngineZone { uuid?: string; name?: string; net?: string; filled?: boolean; filled_area_mm2?: number; outline_area_mm2?: number }
export interface NetReportInput {
  board: Board;
  net: string;
  /** Where the board came from, said in the result. */
  source: string;
  drc?: { report: DrcReport; source: string } | null;
  kicadLengths?: KicadNetLength | null;
  engineZones?: EngineZone[] | null;
  fillsDirty?: boolean | null;
  /** Pin names and types of the schematic symbols (ref → pin number → {name, type}), when read. */
  schematicPins?: Map<string, Map<string, { name: string; type: string }>> | null;
  schematicSource?: string;
  max?: { pads?: number; vias?: number; components?: number; drc?: number };
}

/** Everything about one net in one result. */
export function netReport(i: NetReportInput): Json {
  const { board: b, net } = i;
  const maxPads = i.max?.pads ?? 60, maxVias = i.max?.vias ?? 40, maxComps = i.max?.components ?? 16, maxDrc = i.max?.drc ?? 5;
  const pads = b.footprints.flatMap((f) => f.pads.filter((p) => p.net === net));
  const tracks = b.tracks.filter((t) => t.net === net);
  const vias = b.vias.filter((v) => v.net === net);
  const zones = b.zones.filter((z) => z.net === net && !z.rule_area);
  const allCu = b.copperLayers.length ? b.copperLayers : [...new Set([...b.tracks.map((t) => t.layer), "F.Cu", "B.Cu"])];
  const expand = (layers: string[]) => [...new Set(layers.flatMap((l) => (l === "*.Cu" ? allCu : l === "F&B.Cu" ? ["F.Cu", "B.Cu"] : /\.Cu$/.test(l) ? [l] : [])))];
  const viaLayers = (v: Via) => {
    if (v.type === "through" || v.layers.length < 2) return allCu.length ? allCu : v.layers;
    const a = allCu.indexOf(v.layers[0]!), z = allCu.indexOf(v.layers[v.layers.length - 1]!);
    return a >= 0 && z >= 0 ? allCu.slice(Math.min(a, z), Math.max(a, z) + 1) : v.layers;
  };
  const schPin = (ref: string, n: string) => i.schematicPins?.get(ref)?.get(n);

  const padRows = pads.map((p) => {
    const s = schPin(p.ref, p.number);
    return {
      ref: p.ref, pad: p.number || "(no number)", type: p.type, layers: expand(p.layers), x_mm: p.x, y_mm: p.y,
      ...(p.pin ? { pin: p.pin } : s?.name ? { pin: s.name } : {}),
      ...(p.pin_type ? { pin_type: p.pin_type } : s?.type ? { pin_type: s.type } : {}),
      ...(p.drill ? { drill_mm: p.drill } : {}),
    };
  });
  const byType: Record<string, number> = {};
  for (const p of pads) byType[p.type] = (byType[p.type] ?? 0) + 1;

  // Tracks per layer.
  const perLayer = new Map<string, { segments: number; arcs: number; length: number; widths: Set<number> }>();
  for (const t of tracks) {
    const l = perLayer.get(t.layer) ?? { segments: 0, arcs: 0, length: 0, widths: new Set() };
    if (t.kind === "arc") l.arcs++; else l.segments++;
    l.length += t.length;
    l.widths.add(t.width);
    perLayer.set(t.layer, l);
  }
  const order = (l: string) => { const k = allCu.indexOf(l); return k < 0 ? 999 : k; };
  const trackRows = Object.fromEntries([...perLayer.entries()].sort((a, c) => order(a[0]) - order(c[0])).map(([layer, l]) => [layer, { segments: l.segments, ...(l.arcs ? { arcs: l.arcs } : {}), length_mm: r2(l.length), widths_mm: [...l.widths].sort((a, c) => a - c) }]));

  // Components on the net, with their other pins (for return paths: a driver's GND/source pins).
  const comps = new Map<string, Footprint>();
  for (const p of pads) { const f = b.footprints.find((x) => x.ref === p.ref && x.pads.includes(p)); if (f) comps.set(f.ref, f); }
  const compRows = [...comps.values()].map((f) => {
    const others = new Map<string, string[]>();
    for (const p of f.pads) if (p.net !== net) {
      const key = p.net || "(no net)";
      others.set(key, [...(others.get(key) ?? []), p.number + (p.pin && p.pin !== p.number ? ` ${p.pin}` : "")]);
    }
    return {
      ref: f.ref, value: f.value, footprint: f.lib, side: f.layer === "B.Cu" ? "bottom" : "top",
      pads_on_net: f.pads.filter((p) => p.net === net).map((p) => p.number || "(no number)"),
      other_nets: Object.fromEntries(capList([...others.entries()].map(([n, ps]) => [n, capList(ps, 6)] as [string, (string)[]]), 12).map((e) => (typeof e === "string" ? ["…", e] : e))),
    };
  });

  // Zones: the document's settings, KiCad's filled area.
  const zoneRows = zones.map((z) => {
    const e = i.engineZones?.find((x) => (z.uuid && x.uuid === z.uuid));
    return {
      ...(z.name ? { name: z.name } : {}), layers: z.layers, priority: z.priority, pad_connection: z.pad_connection,
      island_removal: z.island_removal, ...(z.island_area_min_mm2 !== undefined ? { island_area_min_mm2: z.island_area_min_mm2 } : {}),
      ...(e ? { filled: !!e.filled, filled_area_mm2: r2(Number(e.filled_area_mm2 ?? 0)), outline_area_mm2: r2(Number(e.outline_area_mm2 ?? 0)) } : z.has_fill_data ? { filled: true, filled_area_mm2: r2(z.fills.reduce((s, f) => s + f.area_mm2, 0)) } : { filled: false }),
      ...(z.has_fill_data ? { fill_islands: Object.fromEntries(z.fills.map((f) => [f.layer, f.islands])) } : {}),
    };
  });

  // Layers that carry the net, and what joins them.
  const copperUsed = new Set<string>([...tracks.map((t) => t.layer), ...zones.flatMap((z) => z.layers.flatMap((l) => expand([l])))]);
  for (const p of pads) for (const l of expand(p.layers)) copperUsed.add(l);
  const tht = pads.filter((p) => p.type === "THT");

  const out: Json = {
    net,
    source: i.source,
    summary: {
      pads: pads.length, pads_by_type: byType, components: comps.size,
      track_segments: tracks.length, track_length_mm: r2(tracks.reduce((s, t) => s + t.length, 0)),
      copper_layers: [...copperUsed].sort((a, c) => order(a) - order(c)),
      vias: vias.length, zones: zones.length,
    },
    pads: capList(padRows, maxPads),
    components: capList(compRows, maxComps),
    tracks: trackRows,
    vias: capList(vias.map((v) => ({ x_mm: v.x, y_mm: v.y, type: v.type, layers: v.layers, spans: viaLayers(v).length, drill_mm: v.drill, size_mm: v.size })), maxVias),
    layer_changes: {
      vias: vias.length, tht_pads: tht.length,
      ...(tht.length ? { tht: capList(tht.map((p) => `${p.ref}.${p.number}`), 20) } : {}),
      ...(!vias.length && !tht.length && perLayer.size > 1 ? { note: "tracks on several layers but no via or through-hole pad on this net: the layers are not joined by this net's own copper" } : {}),
    },
    zones: zoneRows,
  };
  if (i.kicadLengths) {
    const k = i.kicadLengths;
    out.kicad_net_inspector = { pads: k.pads, vias: k.vias, track_mm: k.track_mm, via_mm: k.via_mm, total_mm: k.total_mm, ...(k.layers_mm ? { layers_mm: k.layers_mm } : {}), ...(k.netclass ? { netclass: k.netclass } : {}) };
  }
  const status: { verified: string[]; unverified: string[]; missing: string[] } = { verified: [`pads, tracks, vias and zones of the net (${i.source})`], unverified: [], missing: [] };
  if (i.kicadLengths) status.verified.push("lengths and pad/via counts from KiCad's Net Inspector");
  if (i.drc) {
    const index = itemIndex(b);
    const touches = (v: CheckViolation) => netsOfViolation(v, index).includes(net);
    const un = (i.drc.report.unconnected_items ?? []).filter((v) => !v.excluded && touches(v));
    const viol = (i.drc.report.violations ?? []).filter(touches);
    const parity = (i.drc.report.schematic_parity ?? []).filter(touches);
    const padsUnconnected = new Set<string>();
    for (const v of un) for (const it of v.items ?? []) { const k = it.uuid ? index.get(it.uuid) : undefined; if (k?.kind === "pad") padsUnconnected.add(`${k.ref}.${k.pad}`); }
    out.connectivity = {
      source: i.drc.source,
      connected: un.length === 0,
      unconnected: un.length,
      // The ratsnest joins the net's separate copper groups: N missing connections, N+1 groups.
      copper_groups: un.length ? un.length + 1 : pads.length || tracks.length ? 1 : 0,
      unconnected_pads: capList([...padsUnconnected], 30),
      unrouted: capList(un.map(at), 20),
    };
    out.drc = { total: viol.length + parity.length, violations: groupViolations(viol, index, maxDrc), ...(parity.length ? { schematic_parity: groupViolations(parity, index, maxDrc) } : {}) };
    status.verified.push(`connectivity from KiCad's connectivity engine (${i.drc.source})`);
  } else {
    status.unverified.push("connectivity: no DRC result for the board as it is now (net_report with drc:\"run\" runs it)");
  }
  if (zones.length) {
    if (i.fillsDirty) status.unverified.push("zone fills are out of date (KiCad says so): filled areas and islands may change after Fill All Zones");
    else if (i.engineZones) status.verified.push("zone fills from KiCad");
    else if (!zones.some((z) => z.has_fill_data)) status.missing.push("zone fill data (not in the document)");
  }
  if (i.schematicPins) status.verified.push(`pin names and types from the schematic (${i.schematicSource ?? "files"})`);
  else if (pads.some((p) => !p.pin)) status.missing.push("pin names for some pads (the board has none; schematic not read)");
  if (pads.some((p) => !p.number)) status.missing.push("some pads have no number in the footprint");
  out.status = status;
  return out;
}

/** Nets matching a name or pattern (wildcards * ?), or near names when none match. */
export function matchNets(all: string[], wanted: string): { matches: string[]; similar: string[] } {
  if (all.includes(wanted)) return { matches: [wanted], similar: [] };
  if (/[*?]/.test(wanted)) {
    const re = new RegExp("^" + wanted.replace(/[.+^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*").replace(/\?/g, ".") + "$", "i");
    return { matches: all.filter((n) => re.test(n)), similar: [] };
  }
  const low = wanted.toLowerCase().replace(/^\//, "");
  const exactish = all.filter((n) => n.toLowerCase() === low || n.toLowerCase().endsWith(`/${low}`));
  if (exactish.length) return { matches: exactish, similar: [] };
  return { matches: [], similar: all.filter((n) => n.toLowerCase().includes(low) || low.includes(n.toLowerCase().replace(/^.*\//, ""))).slice(0, 15) };
}

// ------------------------------------------------------------------------- the schematic from its files

export interface SchPin { number: string; name: string; type: string; unit: number }
export interface SchSymbol {
  ref: string; value: string; lib_id: string; footprint: string; unit: number;
  fields: Record<string, string>; dnp: boolean; in_bom: boolean; on_board: boolean; exclude_from_sim: boolean;
  sheet: string; file: string; x: number; y: number; pins: SchPin[];
}
export interface SchSheet { path: string; name: string; file: string; page: string; symbols: number }
export interface SchLabel { kind: string; text: string; sheet: string; x: number; y: number }
export interface Schematic { sheets: SchSheet[]; symbols: SchSymbol[]; labels: SchLabel[]; missing: string[] }

function libPins(lib: SNode[][]): Map<string, SchPin[]> {
  const out = new Map<string, SchPin[]>();
  const byName = new Map<string, SNode[]>();
  for (const s of lib) byName.set(unq(s[1]), s);
  const pinsOf = (s: SNode[], depth = 0): SchPin[] => {
    const own: SchPin[] = [];
    for (const sub of children(s, "symbol")) {
      const m = /_(\d+)_(\d+)$/.exec(unq(sub[1]));
      const unit = m ? Number(m[1]) : 0;
      for (const p of children(sub, "pin")) {
        own.push({ number: unq(child(p, "number")?.[1]), name: unq(child(p, "name")?.[1]), type: String(p[1] ?? ""), unit });
      }
    }
    const ext = child(s, "extends");
    if (!own.length && ext && depth < 4) {
      const name = unq(ext[1]);
      const lib = unq(s[1]).includes(":") ? unq(s[1]).split(":")[0] + ":" : "";
      const parent = byName.get(lib + name) ?? byName.get(name);
      if (parent) return pinsOf(parent, depth + 1);
    }
    return own;
  };
  for (const [name, s] of byName) out.set(name, pinsOf(s));
  return out;
}

/**
 * The schematic hierarchy from its .kicad_sch files: sheets, every placed symbol (reference per
 * sheet instance), its fields, its flags (a sheet's marks hold for all on it and below it) and pins (from the file's own lib_symbols), labels.
 * `read` returns a file's text by project-relative path, or null when it is not there.
 */
export function schematicFromFiles(read: (rel: string) => string | null, rootFile: string): Schematic {
  const out: Schematic = { sheets: [], symbols: [], labels: [], missing: [] };
  const parsed = new Map<string, SNode[] | null>();
  const load = (file: string): SNode[] | null => {
    if (!parsed.has(file)) {
      const text = read(file);
      let root: SNode[] | null = null;
      if (text !== null) { try { const r = parseSexpr(text)[0]; root = isList(r) && r[0] === "kicad_sch" ? r : null; } catch { root = null; } }
      if (!root) out.missing.push(file);
      parsed.set(file, root);
    }
    return parsed.get(file)!;
  };
  // A sheet's file is said from the folder of the sheet that uses it.
  const childFile = (from: string, file: string): string => {
    const parts = from.split("/").slice(0, -1);
    for (const p of file.replace(/\\/g, "/").split("/")) {
      if (p === ".." && parts.length && parts[parts.length - 1] !== "..") parts.pop();
      else if (p && p !== ".") parts.push(p);
    }
    return (from.startsWith("/") ? "/" : "") + parts.filter(Boolean).join("/");
  };
  const marksOf = (n: SNode[], above: { dnp: boolean; in_bom: boolean; on_board: boolean; exclude_from_sim: boolean }) => ({
    dnp: above.dnp || flag(n, "dnp", false), in_bom: above.in_bom && flag(n, "in_bom", true), on_board: above.on_board && flag(n, "on_board", true), exclude_from_sim: above.exclude_from_sim || flag(n, "exclude_from_sim", false),
  });
  const visit = (file: string, uuidPath: string, namePath: string, page: string, depth: number, above = { dnp: false, in_bom: true, on_board: true, exclude_from_sim: false }): void => {
    const root = load(file);
    if (!root || depth > 12) return;
    const pins = libPins(children(child(root, "lib_symbols") ?? [], "symbol"));
    const sheet: SchSheet = { path: namePath, name: namePath === "/" ? "(root)" : namePath.split("/").filter(Boolean).pop() ?? "", file, page, symbols: 0 };
    out.sheets.push(sheet);
    for (const s of children(root, "symbol")) {
      const fields: Record<string, string> = {};
      for (const p of children(s, "property")) fields[unq(p[1])] = unq(p[2]);
      let ref = fields.Reference ?? "", unit = num(child(s, "unit")?.[1]) || 1;
      // The reference of this sheet instance (a sheet used twice numbers its symbols twice).
      const inst = child(s, "instances");
      if (inst) for (const proj of children(inst, "project")) for (const p of children(proj, "path")) {
        if (unq(p[1]) === uuidPath) { ref = unq(child(p, "reference")?.[1]) || ref; unit = num(child(p, "unit")?.[1]) || unit; }
      }
      if (ref.startsWith("#")) continue; // power symbols and flags
      const lib = unq(child(s, "lib_name")?.[1]) || unq(child(s, "lib_id")?.[1]);
      const all = pins.get(lib) ?? [];
      const atN = child(s, "at") ?? [];
      out.symbols.push({
        ref, value: fields.Value ?? "", lib_id: unq(child(s, "lib_id")?.[1]), footprint: fields.Footprint ?? "", unit, fields,
        ...marksOf(s, above),
        sheet: namePath, file, x: num(atN[1]), y: num(atN[2]),
        pins: all.filter((p) => p.unit === 0 || p.unit === unit),
      });
      sheet.symbols++;
    }
    for (const kind of ["label", "global_label", "hierarchical_label"]) for (const l of children(root, kind)) {
      const a = child(l, "at") ?? [];
      out.labels.push({ kind, text: unq(l[1]), sheet: namePath, x: num(a[1]), y: num(a[2]) });
    }
    for (const sh of children(root, "sheet")) {
      const props: Record<string, string> = {};
      for (const p of children(sh, "property")) props[unq(p[1])] = unq(p[2]);
      const name = props.Sheetname ?? unq(child(sh, "sheetname")?.[1]) ?? "";
      const f = props.Sheetfile ?? unq(child(sh, "sheetfile")?.[1]) ?? "";
      const id = unq(child(sh, "uuid")?.[1]);
      const sub = `${uuidPath}/${id}`;
      let pg = "";
      const inst = child(sh, "instances");
      if (inst) for (const proj of children(inst, "project")) for (const p of children(proj, "path")) if (unq(p[1]) === uuidPath) pg = unq(child(p, "page")?.[1]);
      if (f) visit(childFile(file, f), sub, `${namePath}${name}/`, pg, depth + 1, marksOf(sh, above));
    }
  };
  const root = load(rootFile);
  if (!root) return out;
  const rootId = unq(child(root, "uuid")?.[1]);
  let page = "1";
  const si = child(root, "sheet_instances");
  if (si) for (const p of children(si, "path")) if (unq(p[1]) === "/") page = unq(child(p, "page")?.[1]) || page;
  visit(rootFile, `/${rootId}`, "/", page, 0);
  return out;
}

/** ref → pin number → {name, type}, for the net report. */
export function schematicPinMap(s: Schematic): Map<string, Map<string, { name: string; type: string }>> {
  const m = new Map<string, Map<string, { name: string; type: string }>>();
  for (const sym of s.symbols) {
    const pins = m.get(sym.ref) ?? new Map();
    for (const p of sym.pins) pins.set(p.number, { name: p.name, type: p.type });
    m.set(sym.ref, pins);
  }
  return m;
}

// ------------------------------------------------------------------------- components

const yes = (b: boolean | undefined) => !!b;

export interface ComponentInput {
  ref: string;
  footprint?: Footprint | null;
  /** The symbol's units (several for a multi-unit part). */
  symbols?: SchSymbol[] | null;
  boardSource?: string;
  schematicSource?: string;
  /** Pin → net from the schematic's connectivity, when the schematic editor gave it. */
  schematicNets?: Map<string, string> | null;
}

/** One component: footprint, pads with nets, symbol pins and functions, fields, BOM flags, 3D models. */
export function componentReport(i: ComponentInput): Json {
  const f = i.footprint ?? null, units = i.symbols ?? [];
  const s = units[0];
  if (!f && !s) throw new Error(`No component ${i.ref} on the board or in the schematic`);
  const fields = { ...(f?.fields ?? {}), ...(s?.fields ?? {}) };
  delete fields.Reference;
  const symbolPins = new Map<string, SchPin>();
  for (const u of units) for (const p of u.pins) symbolPins.set(p.number, p);
  const out: Json = { ref: i.ref, value: s?.value ?? f?.value ?? "", fields };
  if (f) {
    const types = new Set(f.pads.map((p) => p.type));
    const model = f.models.filter((m) => !m.hidden);
    out.footprint = {
      source: i.boardSource ?? "board",
      lib_id: f.lib, side: f.layer === "B.Cu" ? "bottom" : "top", x_mm: f.x, y_mm: f.y, rotation_deg: f.rotation,
      mount: f.attrs.includes("smd") ? "SMD" : f.attrs.includes("through_hole") ? "THT" : types.has("THT") ? "THT" : types.has("SMD") ? "SMD" : "other",
      attributes: { dnp: f.attrs.includes("dnp"), exclude_from_bom: f.attrs.includes("exclude_from_bom"), exclude_from_pos_files: f.attrs.includes("exclude_from_pos_files"), board_only: f.attrs.includes("board_only") },
      models_3d: f.models.map((m) => ({ path: m.path, ...(m.hidden ? { hidden: true } : {}) })),
      has_3d_model: model.length > 0,
    };
    out.pads = capList(f.pads.map((p) => {
      const sp = symbolPins.get(p.number);
      return { pad: p.number || "(no number)", type: p.type, net: p.net || "(no net)", ...(p.pin || sp?.name ? { pin: p.pin || sp?.name } : {}), ...(p.pin_type || sp?.type ? { pin_type: p.pin_type || sp?.type } : {}), ...(i.schematicNets?.get(p.number) && i.schematicNets.get(p.number) !== p.net ? { schematic_net: i.schematicNets.get(p.number) } : {}) };
    }), 120);
  }
  if (s) {
    out.symbol = {
      source: i.schematicSource ?? "schematic",
      lib_id: s.lib_id, sheet: s.sheet, file: s.file, units: units.map((u) => u.unit),
      bom: { dnp: yes(units.some((u) => u.dnp)), in_bom: units.every((u) => u.in_bom), on_board: units.every((u) => u.on_board), exclude_from_sim: units.some((u) => u.exclude_from_sim) },
      pins: capList([...symbolPins.values()].map((p) => ({ number: p.number, name: p.name, type: p.type, ...(i.schematicNets?.get(p.number) ? { net: i.schematicNets.get(p.number) } : {}) })), 120),
    };
  }
  const problems: string[] = [];
  if (f && s) {
    if (f.value !== s.value) problems.push(`value differs: schematic "${s.value}", board "${f.value}"`);
    const fpName = (x: string) => x.replace(/^.*:/, "");
    if (s.footprint && fpName(s.footprint) !== fpName(f.lib)) problems.push(`footprint differs: schematic "${s.footprint}", board "${f.lib}"`);
    const padNums = new Set(f.pads.map((p) => p.number));
    const noPad = [...symbolPins.keys()].filter((n) => !padNums.has(n));
    if (noPad.length) problems.push(`symbol pins without a pad: ${capList(noPad, 12).join(", ")}`);
    const dnpS = units.some((u) => u.dnp), dnpF = f.attrs.includes("dnp");
    if (dnpS !== dnpF) problems.push(`DNP differs: schematic ${dnpS ? "yes" : "no"}, board ${dnpF ? "yes" : "no"}`);
  }
  if (!f) problems.push("not on the board");
  if (!s && i.schematicSource !== "none") problems.push("not found in the schematic");
  if (problems.length) out.problems = problems;
  return out;
}

/** Parts missing fields (e.g. MPN), grouped by value and footprint. DNP / not-in-BOM parts left out unless asked. */
export function partsMissing(symbols: { ref: string; value: string; footprint: string; fields: Record<string, string>; dnp?: boolean; in_bom?: boolean }[], wanted: string[], o: { includeDnp?: boolean; maxRefs?: number } = {}) {
  const max = o.maxRefs ?? 150;
  const refs = new Map<string, (typeof symbols)[number]>();
  // A part of several units: not fitted or not in the BOM when one of them is marked so, as in the report on it.
  for (const s of symbols) {
    const p = refs.get(s.ref);
    refs.set(s.ref, p ? { ...p, dnp: p.dnp || s.dnp, in_bom: p.in_bom !== false && s.in_bom !== false } : s);
  }
  const parts = [...refs.values()].filter((s) => o.includeDnp || (!s.dnp && s.in_bom !== false));
  const result: Json[] = [];
  for (const field of wanted) {
    const names = fieldAliases(field);
    const aliasHits = new Map<string, number>();
    const lacking = parts.filter((s) => {
      for (const name of names) {
        const key = Object.keys(s.fields).find((k) => k.toLowerCase().replace(/[\s_-]+/g, "") === name);
        const v = key ? s.fields[key]!.trim() : "";
        if (v && v !== "~" && v !== "-") { if (name !== names[0]) aliasHits.set(key!, (aliasHits.get(key!) ?? 0) + 1); return false; }
      }
      return true;
    });
    const groups = new Map<string, string[]>();
    for (const s of lacking) { const k = `${s.value} | ${s.footprint}`; groups.set(k, [...(groups.get(k) ?? []), s.ref]); }
    result.push({
      field, missing: lacking.length, ...(aliasHits.size ? { found_under: Object.fromEntries(aliasHits) } : {}),
      groups: capList([...groups.entries()].sort((a, b) => b[1].length - a[1].length).map(([k, r]) => ({ value: k.split(" | ")[0], footprint: k.split(" | ")[1], refs: capList(r.sort(naturalCmp), 40) })), Math.max(10, Math.floor(max / 3))),
    });
  }
  return { checked: parts.length, left_out: refs.size - parts.length, fields: result };
}
/** A field and the names it commonly goes by (MPN in Manufacturer_Part_Number, ...), normalised. */
const ALIASES: Record<string, string[]> = {
  mpn: ["mpn", "manufacturerpartnumber", "mfrpartnumber", "mfrpn", "mfgpn", "partnumber", "manfpartnumber", "manufacturerpn"],
  manufacturer: ["manufacturer", "manufacturername", "mfr", "mfg", "manf"],
};
function fieldAliases(field: string): string[] {
  const k = field.toLowerCase().replace(/[\s_-]+/g, "");
  return ALIASES[k] ? [k, ...ALIASES[k]!.filter((x) => x !== k)] : [k];
}
export const naturalCmp = (a: string, b: string) => a.localeCompare(b, undefined, { numeric: true });

// ------------------------------------------------------------------------- batches

export interface BatchEntry { call: string; ok: boolean; result?: unknown; error?: string }
/** Several results in one, within `budget` characters: each gets its share; big ones are shrunk. */
export function bundle(entries: BatchEntry[], budget: number): Json {
  const sizes = entries.map((e) => JSON.stringify(e.ok ? e.result ?? null : e.error ?? "").length);
  const total = sizes.reduce((a, b) => a + b, 0);
  const results: Json[] = [];
  let truncated = 0;
  if (total <= budget) {
    for (const e of entries) results.push(e.ok ? { call: e.call, ok: true, result: e.result ?? null } : { call: e.call, ok: false, error: e.error });
  } else {
    // Small results whole; the budget left is split between the big ones.
    const fair = budget / Math.max(1, entries.length);
    const small = sizes.filter((s) => s <= fair).reduce((a, b) => a + b, 0);
    const big = sizes.filter((s) => s > fair).length;
    const share = Math.max(600, Math.floor((budget - small) / Math.max(1, big)) - 80);
    entries.forEach((e, k) => {
      if (!e.ok) return results.push({ call: e.call, ok: false, error: String(e.error).slice(0, 600) });
      if (sizes[k]! <= fair) return results.push({ call: e.call, ok: true, result: e.result ?? null });
      truncated++;
      results.push({ call: e.call, ok: true, truncated: true, chars: sizes[k], result: shrink(e.result, share) });
    });
  }
  return {
    summary: { calls: entries.length, ok: entries.filter((e) => e.ok).length, failed: entries.filter((e) => !e.ok).map((e) => e.call), ...(truncated ? { truncated: `${truncated} result(s) cut to fit; ask for them alone for everything` } : {}) },
    results,
  };
}
