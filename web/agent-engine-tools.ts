// iS1 ECAD Editor: the agent tools that need KiCad's engine itself (DRC, ERC, connectivity,
// other sheets, flipping, footprint exchange, annotation, zone fills, board setup, library adds,
// outputs, simulation). Copied to web/standalone/src/lib/agent-engine-tools.ts by
// scripts/is1-ecad/rebrand.py; merged into the tool list of lib/agent-tools.ts:
//
//   import { ENGINE_TOOLS } from "./agent-engine-tools";   // then: TOOLS.push(...ENGINE_TOOLS)
//
// The engine side is our patch to PCBJam's bindings (scripts/is1-ecad/patches/pcbjam/,
// wasm/bindings/is1_agent_*.h): Module.is1PcbAgentCall / is1SchAgentCall take {op, ...} and
// answer a receipt, Module.is1PcbAgentStatus / is1SchAgentStatus give the result when KiCad has
// run it on its own thread (reads on the main stack as KiCad's dialogs do, changes as one KiCad
// commit each: one undo step). Library search, simulation and the calculator need no engine
// patch: they use the published library index, PCBJam's ngspice service and the calculator app.
//
// Every report-like result (checks, statistics, outputs, simulation) carries `report`:
// {kind, generator, kicad_version, project, files, doc_state, at, summary?} for the PDM to
// store it (Verify menu). docs/is1-ecad.md lists the tools.

import * as Y from "yjs";
import { projectToolPath } from "@pcbjam/shared";
import { API_BASE_URL, CDN_LIBS_MANIFEST_URL } from "@/lib/config";
import { saidYes } from "./agent-safety";
import { WithFiles, type Effect, type ToolSpec } from "./agent-tools";
import { currentRoute } from "./error-reporting";
import { withBase } from "./base-path";
import { fetchFileBytes, uploadFileBytes } from "@/lib/api";
import { projectSource } from "@/lib/project-source";
import { designChangedAt, hostCheck, hostSaved, hostSaveFailed, hostSaveStarted } from "./host-bridge";
import { memfsProjectDir } from "@/wasm/constants";
import { indexedItemNames } from "@/wasm/libs/is1-lazy-libs";
import { highSpeedTools } from "./agent-high-speed-tools";
import { fitCheckReport } from "./check-report-fit";
import { quietNow, type SettleDump } from "./is1-engine-settled";
import { chainsOfEngine, OTHER_BOARDS, ownNets, uncheckedChains, withoutOwnName, withoutWorker, withUnchecked } from "./is1-drc-boards";
import { holdsSchematic, NOT_READ, reportOf } from "./is1-easyeda-source";
import { fetchOtherBoards, otherBoard } from "@/wasm/is1-drc-worker";
import { docFingerprints, routesRefused, withProjectFiles } from "./agent-doc-state";
import { abilitiesOf, BackgroundRuns, CHECK_HOLDS_MS, NO_ABILITIES, type Abilities, type Run, schematicProblem, withoutSchematic, type SchematicProblem } from "./agent-drc";

type Args = Record<string, unknown>;
type Json = Record<string, unknown>;

interface EngineModule {
  is1PcbAgentCall?(json: string): string;
  is1PcbAgentStatus?(id: number): string;
  is1SchAgentCall?(json: string): string;
  is1SchAgentStatus?(id: number): string;
  kicadSimNetlist?(): string;
  /** Another string when a setting of the project that a check reads is another one, saved or not. */
  is1PcbSettingsState?(): string;
}
interface MemFs { readFile(path: string): Uint8Array; readFile(path: string, opts: { encoding: "utf8" }): string; unlink?(path: string): void }

const win = () => window as unknown as { Module?: EngineModule; FS?: MemFs; __pcbjamCollabDoc?: Y.Doc | null };
const MAX_RESULT_CHARS = 24_000;
const MAX_ATTACHED_BYTES = 16 * 1024 * 1024;

// ------------------------------------------------------------------------- where we are

type App = "pcbnew" | "eeschema";
function editor(): App {
  const app = currentRoute().app;
  if (app === "pcbnew" || app === "eeschema") return app;
  throw new Error(`The open editor (${app ?? "none"}) has no agent tools: open a schematic or a board`);
}
function need(app: App, what: string): void {
  if (editor() !== app) throw new Error(`${what} runs in the ${app === "pcbnew" ? "board" : "schematic"} editor: switch first (ecad_switch_editor)`);
}

const fingerprint = docFingerprints<Y.Doc>({ snapshot: Y.snapshot, encodeSnapshot: Y.encodeSnapshot });
/** A short fingerprint of the open board or sheet alone: another one after everything added, deleted or undone. */
export const docRevision = (): string | null => fingerprint(win().__pcbjamCollabDoc);
/** The same with the project's settings and design rules as they are in the files, and in memory where the engine tells: what a check depends on. */
export function docState(): string | null {
  const doc = docRevision();
  const { project, file } = currentRoute();
  const base = `${project ? memfsProjectDir(project) : ""}/${(file ?? "").replace(/\.kicad_(sch|pcb|pro)$/, "")}`;
  const text = (ext: string) => { try { return win().FS!.readFile(`${base}.${ext}`, { encoding: "utf8" }); } catch { return null; } };
  return withProjectFiles(doc, [text("kicad_pro"), text("kicad_dru"), win().Module?.is1PcbSettingsState?.() ?? null]);
}

/** The envelope every report-like result carries, for the PDM to store. */
function report(kind: string, r: Json, summary?: unknown): Json {
  const route = currentRoute();
  return {
    kind,
    generator: `iS1 ECAD Editor ${import.meta.env.VITE_APP_TAG ?? ""}`.trim(),
    kicad_version: r.kicad_version ?? null,
    project: route.project ?? null,
    files: route.file ? [route.file] : [],
    doc_state: docState(),
    at: new Date().toISOString(),
    ...(summary !== undefined ? { summary } : {}),
  };
}

// ------------------------------------------------------------------------- the engine

const HINT: Record<string, string> = {
  BUSY: " Try again in a moment.",
  TOOL_ACTIVE: " Ask the user to finish or cancel the current tool (Esc).",
  READ_ONLY: " The user cannot change this project.",
  HELD: " Ask the collaborator, or leave these items.",
  MISSING: " Check the references (ecad_find_components).",
  NOT_FOUND: " Find the right name with ecad_search_library.",
  LOCKED: " Locked items stay where they are unless the user agrees (force).",
  NO_EDITOR: " Open the right editor (ecad_switch_editor).",
};

const BUSY_WAIT_MS = 60_000;
/**
 * A coroutine of KiCad's that aborted (a trap, "RuntimeError: unreachable": an uncaught C++
 * exception or abort) never finishes the operation it ran; libcontext only says so on the console
 * ("[libctx-jspi] coroutine N entry REJECTED: …"). Seen here, an operation still queued after it
 * fails at once instead of waiting out its time.
 */
let coroutineAbort: { at: number; text: string } | null = null;
function watchCoroutineAborts() {
  const c = console as Console & { __is1AbortWatch?: boolean };
  if (c.__is1AbortWatch) return;
  c.__is1AbortWatch = true;
  const warn = c.warn.bind(c);
  c.warn = (...a: unknown[]) => {
    const text = a.map(String).join(" ");
    if (/\[libctx-jspi\] coroutine \d+ entry REJECTED/.test(text)) coroutineAbort = { at: Date.now(), text: text.slice(0, 300) };
    warn(...a);
  };
}
const ABORT_GRACE_MS = 3000;

/** One engine operation: queued in KiCad, polled until it is done (agent-tools.ts's reports use it too). */
export async function engine(app: App, op: string, args: Json, timeoutMs = 120_000): Promise<Json> {
  watchCoroutineAborts();
  const started = Date.now();
  const mod = win().Module;
  const call = app === "pcbnew" ? mod?.is1PcbAgentCall : mod?.is1SchAgentCall;
  const status = app === "pcbnew" ? mod?.is1PcbAgentStatus : mod?.is1SchAgentStatus;
  if (!call || !status) throw new Error("This editor build has no engine operations (it predates iS1's engine patch); ask for an update of iS1 ECAD Editor");
  // KiCad busy (opening a file: the other editor warming up, a sheet being opened): asked again, at
  // most BUSY_WAIT_MS, instead of failing at once.
  type Receipt = { ok: boolean; operation?: number; code?: string; error?: string };
  const ask = () => JSON.parse(call.call(mod, JSON.stringify({ ...args, op }))) as Receipt;
  const busyUntil = Date.now() + BUSY_WAIT_MS;
  let receipt = ask();
  while (!receipt.ok && receipt.code === "BUSY" && Date.now() < busyUntil) {
    await new Promise((r) => setTimeout(r, 250));
    receipt = ask();
  }
  if (!receipt.ok || !receipt.operation) throw new Error((receipt.error || "The editor refused the request") + (HINT[receipt.code ?? ""] ?? ""));
  const until = Date.now() + timeoutMs;
  for (;;) {
    await new Promise((r) => setTimeout(r, 60));
    const r = JSON.parse(status.call(mod, receipt.operation)) as Json & { status: string; code?: string; error?: string };
    if (r.status === "queued") {
      const ab = coroutineAbort;
      if (ab && ab.at >= started && Date.now() - ab.at > ABORT_GRACE_MS)
        throw new Error(`KiCad stopped while running ${op} (${/unreachable/.test(ab.text) ? "RuntimeError: unreachable" : "a crash"}): nothing more will come of it. Reload the editor before trying again.`);
      if (Date.now() > until) throw new Error(`KiCad did not finish ${op} within ${Math.round(timeoutMs / 1000)} s; it may still finish: check before repeating a change`);
      continue;
    }
    // "Stayed busy": KiCad ran nothing (it waited 30 s for a file opening): asked again within the budget.
    if (r.status === "error" && r.code === "BUSY" && Date.now() < busyUntil && /stayed busy/.test(r.error ?? "")) {
      receipt = ask();
      if (receipt.ok && receipt.operation) continue;
    }
    if (r.status === "error") throw new Error((r.error || `${op} failed`) + (HINT[r.code ?? ""] ?? ""));
    if (r.status !== "done") throw new Error(`The result of ${op} was lost; run it again`);
    return r;
  }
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

function base64(bytes: Uint8Array): string {
  let text = "";
  for (let i = 0; i < bytes.length; i += 0x8000) text += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(text);
}
const MIME: [RegExp, string][] = [[/\.pdf$/i, "application/pdf"], [/\.svg$/i, "image/svg+xml"], [/\.csv$/i, "text/csv"], [/\.json$/i, "application/json"], [/\.xml$/i, "application/xml"], [/\.(net|pos|txt|cir)$/i, "text/plain"], [/\.step$/i, "model/step"], [/\.glb$/i, "model/gltf-binary"], [/\.stl$/i, "model/stl"], [/\.dxf$/i, "image/vnd.dxf"]];
const mimeOf = (name: string) => MIME.find(([re]) => re.test(name))?.[1] ?? "application/octet-stream";

interface EngineFile { name: string; path: string; size: number }
/** The files an engine export wrote in MEMFS, read back for the page (and removed there). */
function takeFiles(list: unknown): { name: string; mime: string; base64: string }[] {
  const fs = win().FS;
  if (!fs || !Array.isArray(list)) return [];
  const files = list as EngineFile[];
  if (files.reduce((n, f) => n + f.size, 0) > MAX_ATTACHED_BYTES) return [];
  return files.map((f) => {
    const bytes = fs.readFile(f.path);
    try { fs.unlink?.(f.path); } catch { /* left for the next export to clear */ }
    return { name: f.name, mime: mimeOf(f.name), base64: base64(bytes) };
  });
}
function withFiles(result: Json, list: unknown): WithFiles | Json {
  const files = takeFiles(list);
  const listed = Array.isArray(list) ? (list as EngineFile[]).map((f) => ({ name: f.name, size: f.size, mime: mimeOf(f.name) })) : [];
  const total = listed.reduce((n, f) => n + f.size, 0);
  const out = { ...result, files: listed, attached: files.length > 0, ...(total > MAX_ATTACHED_BYTES ? { note: "Too large to attach (16 MB); narrow the export" } : {}) };
  return files.length ? new WithFiles(out, files) : out;
}

// ------------------------------------------------------------------------- schemas

const S = {
  str: (description: string) => ({ type: "string", description }),
  num: (description: string) => ({ type: "number", description }),
  bool: (description: string) => ({ type: "boolean", description }),
  strs: (description: string) => ({ type: "array", items: { type: "string" }, description }),
  refs: { type: "array", items: { type: "string" }, description: "References, e.g. [\"R1\", \"U3\"]" },
};
const obj = (properties: Record<string, object>, required: string[] = []) => ({ type: "object", properties, required, additionalProperties: false });
const str = (v: unknown) => (typeof v === "string" ? v : undefined);
const bool = (v: unknown) => (typeof v === "boolean" ? v : undefined);
const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : undefined);
const strs = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : undefined);
/** Only the arguments given (undefined ones left out of the request). */
const given = (o: Json): Json => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined));

// ------------------------------------------------------------------------- library search (no engine patch)

interface LibEntry { id: string; name: string; kind: "symbol" | "footprint" | string; itemCount: number }
let libs: Promise<{ base: string; libs: LibEntry[] }> | null = null;
let fpIndex: Promise<Record<string, [string, number][]>> | null = null;
const symbolNames = new Map<string, Promise<string[]>>();

function libraryIndex() {
  if (!CDN_LIBS_MANIFEST_URL) throw new Error("This editor has no published KiCad libraries to search; the project's own libraries are not searchable here");
  const url = withBase(CDN_LIBS_MANIFEST_URL);
  const base = url.replace(/\/manifest\.json$/, "");
  libs ??= fetch(url).then(async (r) => {
    if (!r.ok) throw new Error(`The library index could not be read (${r.status})`);
    return { base, libs: ((await r.json()) as { libs: LibEntry[] }).libs };
  });
  libs.catch(() => { libs = null; });
  return libs;
}
async function footprintIndex(base: string) {
  fpIndex ??= fetch(`${base}/fp-index.json`).then(async (r) => {
    if (!r.ok) throw new Error(`The footprint index could not be read (${r.status})`);
    return ((await r.json()) as { libs: Record<string, [string, number][]> }).libs;
  });
  fpIndex.catch(() => { fpIndex = null; });
  return fpIndex;
}
function symbolsOf(base: string, lib: LibEntry): Promise<string[]> {
  let p = symbolNames.get(lib.id);
  if (!p) {
    // The editor's combined index (one request for every library, is1-lazy-libs.ts); without it
    // one manifest per library.
    p = indexedItemNames(lib.id).then((names) => names ?? fetch(`${base}/${lib.id}/manifest`).then(async (r) => {
      if (!r.ok) throw new Error(`Library ${lib.name} could not be read (${r.status})`);
      const entries = ((await r.json()) as { entries: Record<string, unknown> }).entries;
      return Object.keys(entries).map((k) => k.slice(k.indexOf("/") + 1));
    }));
    p.catch(() => symbolNames.delete(lib.id));
    symbolNames.set(lib.id, p);
  }
  return p;
}
// The company ECAD library (iS1 PDM's vault; wasm/libs/is1-company-source.ts puts it in the tables).
interface CompanyLib { id: string; name: string; kind: string; writable?: boolean }
let companyLibs: Promise<CompanyLib[]> | null = null;
function companyLibraries(): Promise<CompanyLib[]> {
  companyLibs ??= fetch(`${API_BASE_URL}/api/company-libs`, { credentials: "same-origin" })
    .then(async (r) => (r.ok ? ((await r.json()) as { libs: CompanyLib[] }).libs : []))
    .catch(() => { companyLibs = null; return []; });
  return companyLibs;
}
async function companyItems(lib: CompanyLib): Promise<string[]> {
  const r = await fetch(`${API_BASE_URL}/api/company-libs/${encodeURIComponent(lib.id)}/items`, { credentials: "same-origin" });
  return r.ok ? ((await r.json()) as { name: string }[]).map((i) => i.name) : [];
}
async function companyFootprints(): Promise<Record<string, [string, number][]>> {
  const r = await fetch(`${API_BASE_URL}/api/company-libs/fp-index`, { credentials: "same-origin" }).catch(() => null);
  return r?.ok ? ((await r.json()) as { libs: Record<string, [string, number][]> }).libs : {};
}

const glob = (pattern: string): RegExp =>
  new RegExp("^" + pattern.replace(/[.+^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*").replace(/\?/g, ".") + "$", "i");

async function searchLibrary(a: Args) {
  const kind = a.kind === "footprint" ? "footprint" : "symbol";
  const query = str(a.query) ?? "";
  if (!query.trim()) throw new Error("Give a query, e.g. \"*LM317*\", \"R_0603*\" or words like \"usb c receptacle\"");
  const library = str(a.library);
  const pads = num(a.pads);
  const limit = Math.min(Math.max(num(a.limit) ?? 50, 1), 200);
  const [official, company] = await Promise.all([CDN_LIBS_MANIFEST_URL ? libraryIndex() : Promise.resolve({ base: "", libs: [] as LibEntry[] }), companyLibraries()]);
  const { base, libs: all } = official;
  if (!all.length && !company.length) throw new Error("This editor has no KiCad or company libraries to search; the project's own libraries are not searchable here");
  const pick = all.filter((l) => l.kind === kind && (!library || glob(library).test(l.name)));
  const pickCompany = company.filter((l) => l.kind === kind && (!library || glob(library).test(l.name)));
  // Wildcards: a name pattern; plain words: every word in "LIBRARY:NAME", any order.
  const words = /[*?]/.test(query) ? null : query.toLowerCase().split(/\s+/).filter(Boolean);
  const re = words ? null : glob(query);
  const test = (lib: string, name: string) => (re ? re.test(name) || re.test(`${lib}:${name}`) : words!.every((w) => `${lib}:${name}`.toLowerCase().includes(w)));
  const hits: Json[] = [];
  if (kind === "footprint") {
    const index: Record<string, [string, number][]> = pick.length ? await footprintIndex(base) : {};
    for (const lib of pick) for (const [name, count] of index[lib.id] ?? []) {
      if ((pads === undefined || count === pads) && test(lib.name, name)) hits.push({ lib_id: `${lib.name}:${name}`, pads: count });
    }
    const co = pickCompany.length ? await companyFootprints() : {};
    for (const lib of pickCompany) for (const [name, count] of co[lib.id] ?? []) {
      if ((pads === undefined || count === pads) && test(lib.name, name)) hits.unshift({ lib_id: `${lib.name}:${name}`, pads: count, company: true });
    }
  } else {
    const lists = await Promise.all(pick.map(async (lib) => [lib, await symbolsOf(base, lib).catch(() => [] as string[])] as const));
    for (const [lib, names] of lists) for (const name of names) if (test(lib.name, name)) hits.push({ lib_id: `${lib.name}:${name}` });
    const coLists = await Promise.all(pickCompany.map(async (lib) => [lib, await companyItems(lib).catch(() => [] as string[])] as const));
    // The company's own parts first: they are the ones the company has approved.
    const coHits = coLists.flatMap(([lib, names]) => names.filter((name) => test(lib.name, name)).map((name) => ({ lib_id: `${lib.name}:${name}`, company: true })));
    hits.unshift(...coHits);
  }
  return {
    kind, count: hits.length, results: hits.slice(0, limit), ...(hits.length > limit ? { truncated: true } : {}),
    note: (kind === "symbol" ? "ecad_library_symbol shows a symbol's pins and fields; the project's own libraries are not in this index" : "ecad_library_footprint shows a footprint's pads; pads counts unique electrical pads") + (company.length ? "; company: true marks the company ECAD library (iS1 PDM), listed first" : ""),
  };
}

// ------------------------------------------------------------------------- simulation (no engine patch)

interface NgspiceResponse { ret?: number; name?: string; names?: string[]; running?: boolean; length?: number; real?: Float64Array | null; comp?: Float64Array | null; error?: string }
type NgspiceRequest =
  | { kind: "init" } | { kind: "circ"; lines: string[]; files?: { path: string; text: string }[] } | { kind: "command"; cmd: string }
  | { kind: "get_vec_info"; name: string } | { kind: "cur_plot" } | { kind: "all_vecs"; plot: string } | { kind: "running" };
const spice = () => (globalThis as unknown as { ngspiceService?: { request(req: NgspiceRequest): Promise<NgspiceResponse> } }).ngspiceService;
const ANALYSIS = /^\.(op|tran|ac|dc|noise|pz|sp|tf|sens|disto)\b/i;

async function spiceDo(req: NgspiceRequest): Promise<NgspiceResponse> {
  const svc = spice();
  if (!svc) throw new Error("This editor build has no simulator (the ngspice service is off)");
  const r = await svc.request(req);
  if (r.error) throw new Error(`ngspice: ${r.error}`);
  return r;
}

function downsample(values: Float64Array, points: number): number[] {
  if (values.length <= points) return Array.from(values, (v) => +v.toPrecision(6));
  const out: number[] = [];
  const step = (values.length - 1) / (points - 1);
  for (let i = 0; i < points; i++) out.push(+values[Math.round(i * step)]!.toPrecision(6));
  return out;
}

async function readPlot(plot: string, points: number, wanted: string[] | undefined) {
  const names = (await spiceDo({ kind: "all_vecs", plot })).names ?? [];
  const vectors: Json[] = [];
  const csvCols: { name: string; values: number[] }[] = [];
  for (const name of names) {
    if (wanted?.length && !wanted.some((w) => w.toLowerCase() === name.toLowerCase()) && !/^(time|frequency|v-sweep|i-sweep|temp-sweep)$/i.test(name)) continue;
    const v = await spiceDo({ kind: "get_vec_info", name: `${plot}.${name}` });
    if (v.real && v.real.length) {
      vectors.push({ name, length: v.real.length, values: downsample(v.real, points) });
      csvCols.push({ name, values: Array.from(v.real) });
    } else if (v.comp && v.comp.length) {
      const n = v.comp.length / 2, mag = new Float64Array(n), ph = new Float64Array(n);
      for (let i = 0; i < n; i++) { const re = v.comp[2 * i]!, im = v.comp[2 * i + 1]!; mag[i] = 20 * Math.log10(Math.hypot(re, im) || 1e-300); ph[i] = (Math.atan2(im, re) * 180) / Math.PI; }
      vectors.push({ name, length: n, magnitude_db: downsample(mag, points), phase_deg: downsample(ph, points) });
      csvCols.push({ name: `${name} dB`, values: Array.from(mag) }, { name: `${name} deg`, values: Array.from(ph) });
    }
  }
  return { plot, vectors, csvCols };
}

/** One analysis: a SPICE line (".tran 1u 10m") or {type, ...} (types: op, tran, ac, dc, noise, pz, sp, tf). */
type AnalysisSpec = string | Json;
const val = (v: unknown, what: string): string => {
  if (typeof v === "number" && Number.isFinite(v)) return String(v);
  if (typeof v === "string" && /^[-+]?[0-9.]+(e[-+]?\d+)?[a-z]*$/i.test(v.trim())) return v.trim();
  throw new Error(`${what}: a number, or a number with a SPICE suffix (1u, 10m, 1meg)`);
};
const word = (v: unknown, what: string): string => {
  if (typeof v === "string" && /^[A-Za-z0-9_.()+\-/,: ]{1,80}$/.test(v.trim())) return v.trim();
  throw new Error(`${what}: a node, source or vector name`);
};
function analysisLine(spec: AnalysisSpec): string {
  if (typeof spec === "string") {
    const line = spec.trim();
    if (!ANALYSIS.test(line) || /[\n;]/.test(line)) throw new Error(`"${line.slice(0, 60)}" is not one SPICE analysis line (.op, .tran, .ac, .dc, .noise, .pz, .sp, .tf)`);
    return line;
  }
  const t = String(spec.type ?? "").toLowerCase();
  const sweep = () => { const s = String(spec.sweep ?? "dec").toLowerCase(); if (!["dec", "oct", "lin"].includes(s)) throw new Error("sweep: dec, oct or lin"); return s; };
  switch (t) {
    case "op": return ".op";
    case "tran": return `.tran ${val(spec.step, "tran.step")} ${val(spec.stop, "tran.stop")}${spec.start !== undefined ? ` ${val(spec.start, "tran.start")}` : ""}${spec.max_step !== undefined ? `${spec.start === undefined ? " 0" : ""} ${val(spec.max_step, "tran.max_step")}` : ""}`;
    case "ac": return `.ac ${sweep()} ${val(spec.points ?? 20, "ac.points")} ${val(spec.start, "ac.start")} ${val(spec.stop, "ac.stop")}`;
    case "sp": return `.sp ${sweep()} ${val(spec.points ?? 20, "sp.points")} ${val(spec.start, "sp.start")} ${val(spec.stop, "sp.stop")}`;
    case "dc": return `.dc ${word(spec.source, "dc.source")} ${val(spec.start, "dc.start")} ${val(spec.stop, "dc.stop")} ${val(spec.step, "dc.step")}`;
    case "noise": return `.noise ${word(spec.output, "noise.output (e.g. v(out))")} ${word(spec.source, "noise.source")} ${sweep()} ${val(spec.points ?? 10, "noise.points")} ${val(spec.start, "noise.start")} ${val(spec.stop, "noise.stop")}`;
    case "tf": return `.tf ${word(spec.output, "tf.output (e.g. v(out))")} ${word(spec.source, "tf.source")}`;
    case "pz": return `.pz ${word(spec.in_pos, "pz.in_pos")} ${word(spec.in_neg, "pz.in_neg")} ${word(spec.out_pos, "pz.out_pos")} ${word(spec.out_neg, "pz.out_neg")} ${spec.transfer === "cur" ? "cur" : "vol"} ${["pol", "zer"].includes(String(spec.find)) ? spec.find : "pz"}`;
    default: throw new Error(`Analysis type "${t}": op, tran, ac, dc, noise, pz, sp or tf (or a SPICE line)`);
  }
}
const MAX_ANALYSES = 8;
const NON_ANALYSIS_SKIP = /^\.(end|endc|control|title)\b/i;

async function simulate(a: Args) {
  need("eeschema", "Simulation");
  const mod = win().Module;
  if (!mod?.kicadSimNetlist) throw new Error("This editor build cannot write the SPICE netlist");
  if (!spice()) throw new Error("This editor build has no simulator (the ngspice service is off)");
  // KiCad's Simulator window drives the same ngspice worker: never load over a running analysis.
  if ((await spiceDo({ kind: "running" })).running) throw new Error("KiCad's Simulator is running a simulation in this editor: wait until it ends (or stop it), then run again");
  const net = JSON.parse(mod.kicadSimNetlist()) as { lines?: { text: string }[]; messages?: { severity: string; text: string }[]; ok?: boolean; error?: string };
  if (net.error || !net.lines) throw new Error(`KiCad could not write the SPICE netlist: ${net.error ?? "no lines"}`);
  // The directives drawn on the schematic: the other dot lines (.param, .model, .include, .options,
  // .temp, .ic, ...) always go into the deck; its analyses run when none are given.
  const drawn = ((await engine("eeschema", "sim_directives", {})).directives as { text: string }[] | undefined ?? []).map((x) => x.text.trim());
  const asked: AnalysisSpec[] = Array.isArray(a.analyses) ? (a.analyses as AnalysisSpec[]) : str(a.analysis) ? [str(a.analysis)!] : [];
  const fromSchematic = asked.length === 0;
  const specs: AnalysisSpec[] = fromSchematic ? drawn.filter((t) => ANALYSIS.test(t)) : asked;
  if (!specs.length) throw new Error("The schematic has no simulation directive: add a simulation directive (e.g. a text \".tran 1u 10m\" on the sheet, or Simulator › Simulation Command), or pass analyses, e.g. [{\"type\":\"op\"}, {\"type\":\"tran\",\"step\":\"1u\",\"stop\":\"10m\"}]");
  if (specs.length > MAX_ANALYSES) throw new Error(`At most ${MAX_ANALYSES} analyses per call (${specs.length} given)`);
  const extra = drawn.filter((t) => t.startsWith(".") && !ANALYSIS.test(t) && !NON_ANALYSIS_SKIP.test(t));
  const body = [...net.lines.flatMap((l) => l.text.split("\n")).filter((t) => !/^\s*\.end\s*$/i.test(t)), ...extra];
  // Model files the netlist includes, read from the editor's file system (KiCad resolved them).
  const fs = win().FS, files: { path: string; text: string }[] = [];
  for (const l of body) {
    const m = /^\s*\.(?:include|inc|lib)\s+"?([^"\s]+)"?/i.exec(l);
    if (m && fs) { try { files.push({ path: m[1]!, text: fs.readFile(m[1]!, { encoding: "utf8" }) }); } catch { /* ngspice reports a missing file */ } }
  }
  const points = Math.min(Math.max(num(a.max_points) ?? 200, 10), 2000);
  const perRunChars = Math.floor(MAX_RESULT_CHARS / specs.length) - 200;
  const vectorsWanted = strs(a.vectors);
  const topFft = strs(a.fft);
  const runs: Json[] = [];
  const csvFiles: { name: string; mime: string; base64: string }[] = [];
  let csvBytes = 0;
  let firstTranDone = false;
  // One deck per analysis, run one after the other (the netlist is the same; each run makes its
  // own plot). The service's bg_run path: each run can time out and be halted on its own.
  for (const [i, spec] of specs.entries()) {
    let line = "";
    try {
      line = analysisLine(spec);
      await spiceDo({ kind: "init" });
      const loaded = await spiceDo({ kind: "circ", lines: [...body, line, ".end"], files });
      if (loaded.ret) throw new Error("ngspice did not accept the circuit (check the models and the netlist problems)");
      const before = (await spiceDo({ kind: "cur_plot" })).name ?? "";
      await spiceDo({ kind: "command", cmd: "bg_run" });
      // bg_run returns at once; the background thread may not report running yet.
      const started = Date.now(), until = started + 600_000;
      for (;;) {
        await new Promise((r) => setTimeout(r, 100));
        if ((await spiceDo({ kind: "running" })).running) {
          if (Date.now() > until) { await spiceDo({ kind: "command", cmd: "bg_halt" }).catch(() => undefined); throw new Error("ran over 10 minutes and was stopped"); }
          continue;
        }
        if ((await spiceDo({ kind: "cur_plot" })).name !== before || Date.now() - started > 1500) break;
      }
      const plotName = (await spiceDo({ kind: "cur_plot" })).name ?? "";
      if (!plotName || plotName === before || /^const$/i.test(plotName)) throw new Error("ngspice produced no result for this analysis (check the analysis line, the sources it names and the models)");
      const plots = [await readPlot(plotName, points, vectorsWanted)];
      const fftExprs = typeof spec === "object" && spec && Array.isArray((spec as Json).fft) ? strs((spec as Json).fft) : /^\.tran/i.test(line) && !firstTranDone ? topFft : undefined;
      if (/^\.tran/i.test(line)) firstTranDone = true;
      for (const expr of fftExprs ?? []) {
        try {
          await spiceDo({ kind: "command", cmd: `fft ${word(expr, "fft")}` });
          plots.push(await readPlot((await spiceDo({ kind: "cur_plot" })).name ?? "", points, [expr]));
        } catch (e) { plots.push({ plot: `fft ${expr}`, vectors: [{ error: (e as Error).message }], csvCols: [] }); }
      }
      for (const p of plots) {
        if (!p.csvCols.length || csvBytes > MAX_ATTACHED_BYTES) continue;
        const rows = Math.max(...p.csvCols.map((c) => c.values.length));
        let csv = p.csvCols.map((c) => `"${c.name}"`).join(",") + "\n";
        for (let r = 0; r < rows; r++) csv += p.csvCols.map((c) => c.values[r] ?? "").join(",") + "\n";
        csvBytes += csv.length;
        if (csvBytes <= MAX_ATTACHED_BYTES) csvFiles.push({ name: `simulation-${i + 1}-${p.plot.replace(/[^A-Za-z0-9_-]+/g, "_")}.csv`, mime: "text/csv", base64: base64(new TextEncoder().encode(csv)) });
      }
      const result = plots.map(({ plot, vectors }) => ({ plot, vectors }));
      runs.push({ analysis: spec, line, ok: true, plots: JSON.stringify(result).length <= perRunChars ? result : capPlots(result, perRunChars) });
    } catch (e) {
      runs.push({ analysis: spec, ...(line ? { line } : {}), ok: false, error: (e as Error).message });
    }
  }
  const problems = (net.messages ?? []).filter((m) => m.severity !== "info").map((m) => m.text);
  const failed = runs.filter((r) => !r.ok).length;
  const result = {
    report: report("simulation", { kicad_version: null }, { errors: failed + problems.length, warnings: 0, pass: failed === 0 && problems.length === 0 }),
    source: fromSchematic ? "schematic directives" : "given analyses",
    netlist_problems: problems,
    runs,
  };
  return csvFiles.length ? new WithFiles(result, csvFiles) : result;
}

/** Fewer points per vector until a run's plots fit its share of the result. */
function capPlots(plots: { plot: string; vectors: Json[] }[], limit: number): unknown {
  for (let keep = 100; keep >= 10; keep = Math.floor(keep / 2)) {
    const thin = plots.map((p) => ({ plot: p.plot, vectors: p.vectors.map((v) => Object.fromEntries(Object.entries(v).map(([k, x]) => [k, Array.isArray(x) ? downsample(Float64Array.from(x as number[]), keep) : x]))) }));
    if (JSON.stringify(thin).length <= limit) return { plots: thin, note: `downsampled to ${keep} points to fit; the CSV attachments have every point` };
  }
  return { truncated: true, vectors: plots.flatMap((p) => p.vectors.map((v) => `${p.plot}.${String(v.name)}`)).slice(0, 200), note: "too many vectors: ask for fewer (vectors), the CSV attachments have them all" };
}

// ------------------------------------------------------------------------- files to the PDM (no engine patch)

/** Files a library change wrote in the engine's file system, uploaded into the user's PDM draft
 *  as KiCad's own saves are (the project source's CAS PUT). */
async function uploadProjectFiles(list: unknown): Promise<{ path: string; saved: boolean; message?: string }[]> {
  const fs = win().FS, slug = currentRoute().project;
  if (!Array.isArray(list) || !fs || !slug) return [];
  const root = memfsProjectDir(slug) + "/";
  const out: { path: string; saved: boolean; message?: string }[] = [];
  for (const abs of list.filter((x): x is string => typeof x === "string")) {
    if (!abs.startsWith(root)) { out.push({ path: abs, saved: false, message: "outside the project folder" }); continue; }
    const rel = abs.slice(root.length);
    try {
      const bytes = fs.readFile(abs);
      hostSaveStarted(rel);
      const outcome = await uploadFileBytes(slug, rel, bytes, undefined, { editorSave: true });
      out.push({ path: rel, saved: outcome.kind === "committed", ...(outcome.kind !== "committed" ? { message: (outcome as { message?: string }).message ?? outcome.kind } : {}) });
      // The PDM page hears of it as of KiCad's own saves (a refused one keeps the project unsaved).
      if (outcome.kind === "committed") hostSaved(rel);
      else hostSaveFailed(rel, outcome);
    } catch (e) {
      out.push({ path: rel, saved: false, message: (e as Error).message });
      hostSaveFailed(rel, e);
    }
  }
  return out;
}

/** A rectangular symbol in KiCad's .kicad_sym text: pins on the sides, 2.54 mm apart. */
function boxSymbol(box: Json): string {
  const q = (s: unknown) => JSON.stringify(String(s ?? ""));
  const name = String(box.name ?? "");
  if (!/^[A-Za-z0-9_.+-]{1,80}$/.test(name)) throw new Error("box.name: letters, digits, _ . + -");
  const pins = (Array.isArray(box.pins) ? box.pins : []) as Json[];
  if (!pins.length || pins.length > 400) throw new Error("box.pins: 1 to 400 pins");
  const sides: Record<string, Json[]> = { left: [], right: [], top: [], bottom: [] };
  for (const p of pins) {
    const type = String(p.type ?? "passive");
    const side = String(p.side ?? (/^(output|power_out|open_collector|open_emitter)$/.test(type) ? "right" : "left"));
    (sides[side] ?? sides.left!).push(p);
  }
  const P = 2.54, len = 2.54;
  const rows = Math.max(sides.left!.length, sides.right!.length, 1);
  const cols = Math.max(sides.top!.length, sides.bottom!.length, 0);
  const w = Math.max(10.16, (cols + 1) * P, Math.ceil((Math.max(...pins.map((p) => String(p.name ?? "").length)) * 1.27 * 2 + 2.54) / P) * P);
  const h = (rows + 1) * P;
  const x0 = -Math.round(w / 2 / P) * P, y0 = Math.round(h / 2 / P) * P, x1 = x0 + Math.ceil(w / P) * P, y1 = y0 - h;
  const f = (n: number) => +n.toFixed(4);
  const pinText = (p: Json, x: number, y: number, rot: number) =>
    `\t\t\t(pin ${String(p.type ?? "passive")} line (at ${f(x)} ${f(y)} ${rot}) (length ${len})\n\t\t\t\t(name ${q(p.name ?? "~")} (effects (font (size 1.27 1.27))))\n\t\t\t\t(number ${q(p.number)} (effects (font (size 1.27 1.27))))\n\t\t\t)`;
  const out: string[] = [];
  sides.left!.forEach((p, i) => out.push(pinText(p, x0 - len, y0 - (i + 1) * P, 0)));
  sides.right!.forEach((p, i) => out.push(pinText(p, x1 + len, y0 - (i + 1) * P, 180)));
  sides.top!.forEach((p, i) => out.push(pinText(p, x0 + (i + 1) * P, y0 + len, 270)));
  sides.bottom!.forEach((p, i) => out.push(pinText(p, x0 + (i + 1) * P, y1 - len, 90)));
  const prop = (k: string, v: unknown, y: number, hide: boolean) =>
    `\t\t(property ${q(k)} ${q(v)} (at 0 ${f(y)} 0) (effects (font (size 1.27 1.27))${hide ? " (hide yes)" : ""}))`;
  return [
    `(symbol ${q(name)} (pin_names (offset 1.016)) (exclude_from_sim no) (in_bom yes) (on_board yes)`,
    prop("Reference", box.reference ?? "U", y0 + 3.81, false),
    prop("Value", box.value ?? name, y1 - 3.81, false),
    prop("Footprint", box.footprint ?? "", y1 - 6.35, true),
    prop("Datasheet", "~", y1 - 8.89, true),
    prop("Description", box.description ?? "", y1 - 11.43, true),
    `\t\t(symbol ${q(name + "_0_1")}\n\t\t\t(rectangle (start ${f(x0)} ${f(y0)}) (end ${f(x1)} ${f(y1)}) (stroke (width 0.254) (type default)) (fill (type background)))\n\t\t)`,
    `\t\t(symbol ${q(name + "_1_1")}\n${out.join("\n")}\n\t\t)`,
    `)`,
  ].join("\n");
}

// ------------------------------------------------------------------------- the tools

type Impl = (a: Args) => Promise<unknown> | unknown;
/** The last DRC of this session, with the document state it saw (net reports reuse it while the board is unchanged). */
export const lastDrc: { value: { state: string | null; /** when it began */ from: string; at: string; parity: boolean; r: Json } | null } = { value: null };
/** The DRC running now, if any: a second request for the same board waits for it instead of starting another. */
export const pendingDrc: { value: { key: string; started: string; done: Promise<Json> } | null } = { value: null };
/** The agent's changes so far. Some (Board Setup) leave the document as it was. */
let changes = 0;
/** The agent changed the design, or may have: the last results are of another one. */
export function designChanged(): void { changes++; lastDrc.value = null; lastErc.value = null; }
/** `whole`: the engine measures a chain with every net, also one with the board's own name before it (from is1.43). */
let abilities: { of: EngineModule; is: Abilities; whole: boolean } | null = null;
/** What the open editor's check can do. Asked once; not while the engine isn't there or is busy. */
export async function checkAbilities(): Promise<Abilities> {
  const mod = win().Module;
  if (!mod?.is1PcbAgentCall || currentRoute().app !== "pcbnew") return NO_ABILITIES;
  if (abilities?.of !== mod) {
    const answer = await engine("pcbnew", "capabilities", {}, 5_000).catch((e: Error) => (/unknown op/i.test(e.message) ? null : undefined));
    if (answer === undefined) return NO_ABILITIES;
    abilities = { of: mod, is: abilitiesOf(answer), whole: (answer as { chains_whole?: unknown } | null)?.chains_whole === true };
  }
  return abilities.is;
}
/** As far as it is known now. */
export const inBackground = (): boolean => !!abilities && abilities.of === win().Module && abilities.is.background;
export const drcRuns = new BackgroundRuns({
  call: (request) => JSON.parse(win().Module!.is1PcbAgentCall!(JSON.stringify(request))) as Json,
  status: (operation) => JSON.parse(win().Module!.is1PcbAgentStatus!(operation)) as Json,
  changedAt: designChangedAt,
  tell: hostCheck,
  dialog: () => quietNow((globalThis as { __wxScheduler?: { dump(): SettleDump } }).__wxScheduler?.dump()).dialog,
  // A signal chain goes on to another board of the project, which the worker doesn't have (drc-boards.ts).
  here: { declined: OTHER_BOARDS, call: (request) => withoutWorker(() => JSON.parse(win().Module!.is1PcbAgentCall!(JSON.stringify(request))) as Json) },
  finish: withChains,
});
/** The open board's signal chains, with what the engine measures of them on other boards. */
async function chainsNow() {
  const { project, file } = currentRoute();
  let rules = "";
  try { rules = win().FS!.readFile(`${memfsProjectDir(project!)}/${file!.replace(/\.kicad_pcb$/, ".kicad_dru")}`, { encoding: "utf8" }); } catch { /* none */ }
  return chainsOfEngine((await engine("pcbnew", "signal_chains", {})).chains, rules);
}
/** A limited chain that can't be measured whole is an error of the check, not 0 mm. */
async function withChains(r: Json): Promise<Json> {
  await checkAbilities(); // (a check without the worker may not have asked yet)
  const whole = abilities?.of === win().Module && abilities?.whole === true;
  const own = (currentRoute().file ?? "").split("/").pop() ?? "", listed = await chainsNow(), chains = whole ? withoutOwnName(listed, own) : listed, nets = ownNets(chains, own);
  // Each net with a pad or a track; the names are patterns there, so only those that are the same count.
  const there = nets.length ? new Set(((await engine("pcbnew", "net_lengths", { nets })).nets as { net: string }[]).map((n) => n.net)) : null;
  return withUnchecked(r, uncheckedChains(chains, own, otherBoard, there ? (net) => there.has(net) : undefined));
}
/** The run the panel began: a newer one of its own takes its place. */
let panels: Run | null = null;
/**
 * KiCad's DRC in the background, from its start. One of this board is joined. One of an older board that the panel began
 * is ended when the panel asks again; any other (the Verify dialog's, the check before a check-in) is waited for.
 */
export async function startDrc(parity: boolean, allTrackErrors?: boolean, panel = false): Promise<Run> {
  for (let old = drcRuns.current; old; old = drcRuns.current) {
    if (old.parity === parity && designChangedAt() <= old.started) return old;
    if (panel && old === panels) drcRuns.cancel(old.id);
    await old.end;
  }
  // What came just before is seen now, not a second later as a change of the running check's.
  designChangedAt();
  const before = changes;
  const run = drcRuns.start(given({ parity, all_track_errors: allTrackErrors }) as { parity: boolean });
  if (panel) panels = run;
  void run.end.then((e) => {
    if (e.status === "done" && !e.outdated && before === changes) lastDrc.value = { state: docState(), from: new Date(e.from).toISOString(), at: new Date(e.at).toISOString(), parity, r: e.r };
  });
  return run;
}
/** The user cancelled it. */
export class DrcCancelled extends Error {}
/** Why the board can't be compared with its schematic (agent-drc.ts); null: it can, or that isn't known. */
export function noSchematic(): SchematicProblem | null {
  const { project, file } = currentRoute();
  const fs = win().FS;
  if (!fs || !project || !file) return null;
  const base = `${memfsProjectDir(project)}/${file.replace(/\.kicad_(sch|pcb|pro)$/, "")}`;
  for (const ext of ["kicad_sch", "sch"]) try { return schematicProblem(fs.readFile(`${base}.${ext}`, { encoding: "utf8" })); } catch { /* not this one */ }
  return schematicProblem(null);
}
/** KiCad's DRC now, kept as the last one. Without a schematic to compare with, the result says so. */
export async function runDrc(parity = true, allTrackErrors?: boolean): Promise<Json> {
  const problem = parity ? noSchematic() : null;
  return withoutSchematic(await runDrcNow(parity && !problem, allTrackErrors), problem);
}
async function runDrcNow(parity: boolean, allTrackErrors?: boolean): Promise<Json> {
  if (!(await checkAbilities()).background) return runDrcHere(parity, allTrackErrors);
  const e = await (await startDrc(parity, allTrackErrors)).end;
  if (e.status === "cancelled") throw new DrcCancelled("The design rules check was cancelled: there is no result");
  if (e.status === "failed") throw new Error(e.error);
  return { ...e.r, ...(e.outdated ? { outdated: true } : {}), checked_from: new Date(e.from).toISOString() };
}
/** On the page's own thread, which stands still meanwhile. */
function runDrcHere(parity: boolean, allTrackErrors?: boolean): Promise<Json> {
  const state = docState();
  const key = `${state}|${parity}|${!!allTrackErrors}`;
  const p = pendingDrc.value;
  // One that has said nothing for so long is lost: not waited for, a new one is started.
  if (p && p.key === key && Date.now() - Date.parse(p.started) < CHECK_HOLDS_MS) return p.done;
  const before = changes;
  const from = new Date().toISOString();
  const done = chainsNow().then(fetchOtherBoards).then(() => engine("pcbnew", "drc", given({ parity, all_track_errors: allTrackErrors }), 1_800_000)).then(withChains).then((r) => {
    if (before === changes) lastDrc.value = { state, from, at: new Date().toISOString(), parity, r };
    return r;
  }).finally(() => { if (pendingDrc.value?.done === done) pendingDrc.value = null; });
  pendingDrc.value = { key, started: from, done };
  return done;
}

/** The last ERC of this session, as lastDrc. */
export const lastErc: { value: { state: string | null; at: string; r: Json } | null } = { value: null };
export async function runErc(): Promise<Json> {
  const state = docState();
  const r = await engine("eeschema", "erc", {}, 600_000);
  lastErc.value = { state, at: new Date().toISOString(), r };
  return r;
}

/** An ERC / DRC answer. KiCad's report capped for the agent's context; `full` (iS1 PDM Web's Verify
 *  dialog, never in the schema the model sees): the whole report, cut only past PAGE_RESULT_CHARS
 *  (check-report-fit.ts). */
const check = (kind: string, r: Json, extra: Json, hint: string, full?: boolean) => ({ report: report(kind, r, r.summary), ...extra, ...(r.report ? { details: full ? fitCheckReport(r.report) : capped(r.report, hint) } : {}) });

/** The kinds of Import non-KiCad project (ecad_import_project). */
const IMPORT_KINDS = ["altium", "eagle", "cadstar", "easyeda", "easyedapro"] as const;
type ImportKind = (typeof IMPORT_KINDS)[number];

export const ENGINE_TOOLS: (ToolSpec & { run: Impl })[] = [
  // ----- checks (the PDM stores these as reports)
  {
    name: "ecad_drc", effect: "read",
    description: "Run KiCad's Design Rules Checker on the open board (unsaved changes included), with schematic parity (footprints vs symbols, nets) unless parity is false. Markers appear on the board as with Inspect > DRC. Returns summary {errors, warnings, excluded, pass}, counts, and KiCad's JSON report (violations, unconnected_items, schematic_parity: type, severity, description, items with uuid, description and position in mm).",
    input_schema: obj({ parity: S.bool("Compare with the schematic (default true)"), all_track_errors: S.bool("Report every track error, not one per track (default false)") }),
    run: async (a) => {
      need("pcbnew", "DRC");
      const r = await runDrc(bool(a.parity) ?? true, bool(a.all_track_errors)).catch((e: unknown) => {
        // For the page (Verify, before a check-in), which asks then; the model gets the sentence.
        if (a.full === true && e instanceof DrcCancelled) return null;
        throw e;
      });
      if (!r) return { cancelled: true };
      return check("drc", r, { counts: r.counts, parity_checked: r.parity_checked, ...(r.parity_problem ? { parity_problem: r.parity_problem } : {}), ...(r.parity_code ? { parity_code: r.parity_code } : {}), ...(r.outdated ? { outdated: true, checked_from: r.checked_from } : {}) }, "fixing the first violations and running again", a.full === true);
    },
  },
  {
    name: "ecad_erc", effect: "read",
    description: "Run KiCad's Electrical Rules Checker on the whole schematic (every sheet, unsaved changes included), as Inspect > ERC: annotation check, pin conflicts, unconnected pins, labels, power. Markers appear on the sheets. Returns summary {errors, warnings, excluded, pass} and KiCad's JSON report by sheet (violations: type, severity, description, items with uuid, description, position in mm).",
    input_schema: obj({}),
    run: async (a) => {
      need("eeschema", "ERC");
      const r = await runErc();
      return check("erc", r, { violations: r.violations, unannotated_symbols: r.unannotated_symbols }, "fixing the first violations and running again", a.full === true);
    },
  },
  {
    name: "ecad_board_stats", effect: "read",
    description: "KiCad's Board Statistics: board size and area, components by type (SMD, THT, ...) front/back, pads by type, vias by type, drill holes (sizes, plated, count), copper and courtyard areas, minimum track width / clearance / drill.",
    input_schema: obj({ exclude_footprints_without_pads: S.bool("default false"), subtract_holes_from_board_area: S.bool("default false"), subtract_holes_from_copper_areas: S.bool("default false") }),
    run: async (a) => {
      need("pcbnew", "Board statistics");
      const r = await engine("pcbnew", "board_stats", given({ exclude_footprints_without_pads: bool(a.exclude_footprints_without_pads), subtract_holes_from_board_area: bool(a.subtract_holes_from_board_area), subtract_holes_from_copper_areas: bool(a.subtract_holes_from_copper_areas) }));
      return { report: report("board_stats", r), stats: capped(r.stats, "nothing: ask for one part") };
    },
  },
  {
    name: "ecad_net_lengths", effect: "read",
    description: "Routed length per net as KiCad's Net Inspector computes it (track + via + pad-to-die, per layer, mm; pad and via counts), and differential pairs (nets ending in +/-, P/N) with their skew. 'nets' filters by name patterns.",
    input_schema: obj({ nets: S.strs("Net name patterns, e.g. [\"USB_D*\", \"/DDR/*\"]; empty: all") }),
    run: async (a) => {
      need("pcbnew", "Net lengths");
      const r = await engine("pcbnew", "net_lengths", given({ nets: strs(a.nets) }));
      return { report: report("net_lengths", r), count: r.count, diff_pairs: r.diff_pairs, nets: capped(r.nets, "nets patterns") };
    },
  },
  // ----- schematic reads across the hierarchy
  {
    name: "ecad_schematic_sheets", effect: "read",
    description: "Every sheet of the schematic hierarchy: path, name, file, page number, symbol count, which one is on screen.",
    input_schema: obj({}),
    run: async () => { need("eeschema", "Sheets"); return (await engine("eeschema", "sheets", {})).sheets; },
  },
  {
    name: "ecad_sheet_items", effect: "read",
    description: "Items of ANY sheet (not only the one on screen): symbols with fields and pins (number, name, type, net, position mm), wires and buses with their net, labels with net, texts, sheets. 'sheet' by path (\"/power/\"), name, file or page; empty: the sheet on screen. sexpr: also the KiCad text of the listed items (give ids, at most 100). Changes to another sheet: show it first (ecad_zoom_to), then ecad_edit_items.",
    input_schema: obj({ sheet: S.str("Path, name, file or page"), types: S.strs("symbol, wire, bus, label, global_label, hierarchical_label, junction, no_connect, text, text_box, sheet, bus_entry, netclass_flag, shape"), ids: S.strs("Item ids"), sexpr: S.bool("Include KiCad text (default false)"), cursor: S.num("From next_cursor"), limit: S.num("At most 1000, default 200") }),
    run: async (a) => {
      need("eeschema", "Sheet items");
      const r = await engine("eeschema", "sheet_items", given({ sheet: str(a.sheet), types: strs(a.types), ids: strs(a.ids), sexpr: bool(a.sexpr), cursor: num(a.cursor), limit: num(a.limit) }));
      return { sheet: r.sheet, total: r.total, next_cursor: r.next_cursor, items: capped(r.items, "types, ids or a smaller limit"), ...(r.sexpr ? { sexpr: String(r.sexpr).slice(0, MAX_RESULT_CHARS) } : {}) };
    },
  },
  {
    name: "ecad_schematic_symbols", effect: "read",
    description: "Every symbol of every sheet: reference, value, footprint, library id, unit, sheet, position, fields, and (pins: true, default) its pins with their nets.",
    input_schema: obj({ pattern: S.str("Reference pattern, e.g. \"U*\""), pins: S.bool("Include pins and nets (default true)") }),
    run: async (a) => {
      need("eeschema", "Symbols");
      const r = await engine("eeschema", "symbols", given({ pattern: str(a.pattern), pins: bool(a.pins) }));
      return { count: r.count, symbols: capped(r.symbols, "a reference pattern, or pins: false") };
    },
  },
  {
    name: "ecad_schematic_nets", effect: "read",
    description: "The schematic's connectivity (KiCad's connection graph, all sheets): each net with its class, nodes {ref, pin, name, type}, sheets and no-connect flag. 'pattern' filters net names.",
    input_schema: obj({ pattern: S.str("Net name pattern, e.g. \"/MCU/*\" or \"GND\""), include_single_pin: S.bool("Nets with one pin too (default true)") }),
    run: async (a) => {
      need("eeschema", "Schematic nets");
      const r = await engine("eeschema", "nets", given({ pattern: str(a.pattern), include_single_pin: bool(a.include_single_pin) }));
      return { count: r.count, nets: capped(r.nets, "a net pattern") };
    },
  },
  // ----- libraries
  {
    name: "ecad_search_library", effect: "read",
    description: "Search the KiCad symbol or footprint libraries (KiCad's official ones and the company ECAD library, Company_*, marked company: true) by name: wildcards (\"*LM317*\", \"R_0603*\") or words matched in LIBRARY:NAME (\"usb c receptacle\"). Footprints can be filtered by pad count. Returns lib ids for ecad_add_symbol, ecad_add_footprint, ecad_change_footprint, ecad_set_footprint.",
    input_schema: obj({ kind: { type: "string", enum: ["symbol", "footprint"] }, query: S.str("Pattern or words"), library: S.str("Library name pattern, e.g. \"Connector*\""), pads: S.num("Footprints: unique pad count"), limit: S.num("At most 200, default 50") }, ["kind", "query"]),
    run: searchLibrary,
  },
  {
    name: "ecad_library_symbol", effect: "read",
    description: "Schematic: a library symbol by lib id: description, keywords, units, power, fields, footprint filters, pins (number, name, type, unit).",
    input_schema: obj({ lib_id: S.str("LIBRARY:SYMBOL, e.g. \"Regulator_Linear:AMS1117-3.3\"") }, ["lib_id"]),
    run: async (a) => { need("eeschema", "Library symbols"); const r = await engine("eeschema", "symbol_info", { lib_id: str(a.lib_id) ?? "" }); delete r.status; return r; },
  },
  {
    name: "ecad_library_footprint", effect: "read",
    description: "Board: a library footprint by lib id: description, keywords, SMD/THT, pad count, pads (number, position mm relative to the anchor).",
    input_schema: obj({ footprint: S.str("LIBRARY:FOOTPRINT") }, ["footprint"]),
    run: async (a) => { need("pcbnew", "Library footprints"); const r = await engine("pcbnew", "footprint_info", { footprint: str(a.footprint) ?? "" }); delete r.status; return r; },
  },
  // ----- changes (one KiCad commit each: one undo step)
  {
    name: "ecad_flip_footprint", effect: "change",
    description: "Board: move footprints to the other side (KiCad's Flip, around each footprint's anchor, with the board's flip direction). Locked footprints only with force. One undo step.",
    input_schema: obj({ refs: S.refs, force: S.bool("Also locked footprints (only when the user agreed)") }, ["refs"]),
    run: async (a) => { need("pcbnew", "Flipping"); const r = await engine("pcbnew", "flip", given({ refs: strs(a.refs), force: bool(a.force) })); return { flipped: r.footprints }; },
  },
  {
    name: "ecad_change_footprint", effect: "change",
    description: "Board: replace footprints by another library footprint (KiCad's Change Footprint), keeping position, orientation, side, reference, value and nets; without 'footprint' it updates them from their own library footprint (Update Footprint from Library). Texts and attributes are reset to the library's by default. One undo step. To keep the schematic in step also set the symbol's footprint (ecad_set_footprint).",
    input_schema: obj({ refs: S.refs, footprint: S.str("LIBRARY:FOOTPRINT; empty: update from the library"), remove_extra_texts: S.bool("default true"), reset_text_positions: S.bool("default true"), reset_text_layers: S.bool("default true"), reset_text_effects: S.bool("default true"), reset_text_content: S.bool("default true"), reset_fabrication_attrs: S.bool("default true"), reset_clearance_overrides: S.bool("default true"), reset_3d_models: S.bool("default true") }, ["refs"]),
    run: async (a) => {
      need("pcbnew", "Changing footprints");
      const opts: Json = {};
      for (const k of ["remove_extra_texts", "reset_text_positions", "reset_text_layers", "reset_text_effects", "reset_text_content", "reset_fabrication_attrs", "reset_clearance_overrides", "reset_3d_models"]) opts[k] = bool(a[k]);
      const r = await engine("pcbnew", "change_footprint", given({ refs: strs(a.refs), footprint: str(a.footprint), ...opts }));
      delete r.status; return r;
    },
  },
  {
    name: "ecad_add_footprint", effect: "change",
    description: "Board: add a library footprint at x, y (mm) with reference, value, rotation, side and fields. Its pads have no nets until a symbol with that reference exists and Update PCB runs: prefer adding the symbol in the schematic and ecad_update_pcb; use this for mechanical parts (holes, logos, fiducials). One undo step.",
    input_schema: obj({ footprint: S.str("LIBRARY:FOOTPRINT"), ref: S.str("Reference, e.g. \"H1\""), value: S.str("Value"), x: S.num("mm"), y: S.num("mm"), rotation: S.num("degrees"), side: { type: "string", enum: ["top", "bottom"] }, fields: { type: "object", additionalProperties: { type: "string" }, description: "Other fields" } }, ["footprint", "x", "y"]),
    run: async (a) => {
      need("pcbnew", "Adding footprints");
      const r = await engine("pcbnew", "add_footprint", given({ footprint: str(a.footprint), ref: str(a.ref), value: str(a.value), x: num(a.x), y: num(a.y), rotation: num(a.rotation), side: str(a.side), fields: a.fields && typeof a.fields === "object" ? a.fields : undefined }));
      delete r.status; return r;
    },
  },
  {
    name: "ecad_fill_zones", effect: "change",
    description: "Board: fill all copper zones (KiCad's Fill All Zones, B) or unfill them; returns the zones with net, layers, filled state and area. One undo step.",
    input_schema: obj({ unfill: S.bool("Unfill instead (default false)") }),
    run: async (a) => { need("pcbnew", "Zone fills"); const r = await engine("pcbnew", "fill_zones", given({ unfill: bool(a.unfill) }), 600_000); return { zones: capped(r.zones, "nothing") }; },
  },
  {
    name: "ecad_zones", effect: "read",
    description: "Board: the zones (name, net, layers, rule area, priority, filled, outline and filled area mm²) and whether fills are out of date.",
    input_schema: obj({}),
    run: async () => { need("pcbnew", "Zones"); const r = await engine("pcbnew", "zones", {}); return { fills_dirty: r.fills_dirty, zones: capped(r.zones, "nothing") }; },
  },
  {
    name: "ecad_board_setup", effect: "read",
    description: "Board Setup: design rule minimums (mm), predefined track widths, via sizes and differential pairs, net classes (clearance, widths, via sizes, diff pair) and their net patterns, copper layers, board thickness, layers, stackup.",
    input_schema: obj({}),
    run: async () => { need("pcbnew", "Board setup"); const r = await engine("pcbnew", "board_setup", {}); delete r.status; return r; },
  },
  {
    name: "ecad_board_setup_change", effect: "change",
    description: "Change Board Setup: rules {min_clearance, min_track_width, min_via_diameter, min_through_hole, copper_edge_clearance, hole_clearance, hole_to_hole, silk_clearance, solder_mask_expansion, ... mm}; track_widths [mm] and vias [{diameter, drill}] and diff_pairs [{width, gap, via_gap}] (whole lists); netclasses {NAME: {clearance, track_width, via_diameter, via_drill, uvia_diameter, uvia_drill, dp_width, dp_gap, dp_via_gap (mm; null clears), description}} (new names are created); netclass_patterns [{pattern, netclass}] (whole list); remove_netclasses; board_thickness. Like Board Setup this has NO undo step: read ecad_board_setup first and tell the user what changes. The layer count and stackup stay with the user.",
    input_schema: obj({ rules: { type: "object", additionalProperties: { type: "number" } }, track_widths: { type: "array", items: { type: "number" } }, vias: { type: "array", items: obj({ diameter: S.num("mm"), drill: S.num("mm") }, ["diameter", "drill"]) }, diff_pairs: { type: "array", items: obj({ width: S.num("mm"), gap: S.num("mm"), via_gap: S.num("mm") }, ["width", "gap"]) }, netclasses: { type: "object", additionalProperties: { type: "object" } }, netclass_patterns: { type: "array", items: obj({ pattern: S.str("e.g. \"/USB/*\""), netclass: S.str("Class name") }, ["pattern", "netclass"]) }, remove_netclasses: S.strs("Class names"), board_thickness: S.num("mm") }),
    run: async (a) => {
      need("pcbnew", "Board setup");
      if (!saidYes() && !window.confirm("The agent asks to change Board Setup (design rules / net classes). This cannot be undone with Ctrl+Z. Allow it?")) return { status: "declined", note: "The user declined the change" };
      const r = await engine("pcbnew", "board_setup_set", given({ rules: a.rules, track_widths: a.track_widths, vias: a.vias, diff_pairs: a.diff_pairs, netclasses: a.netclasses, netclass_patterns: a.netclass_patterns, remove_netclasses: strs(a.remove_netclasses), board_thickness: num(a.board_thickness) }));
      delete r.status; return r;
    },
  },
  {
    name: "ecad_annotate", effect: "change",
    description: "Schematic: KiCad's Annotate (reference numbers for symbols with '?'; reset: renumber all). scope all (default) or sheet; order x (default) or y; algorithm incremental (default), sheet_x100, sheet_x1000; start number. One undo step.",
    input_schema: obj({ scope: { type: "string", enum: ["all", "sheet"] }, order: { type: "string", enum: ["x", "y"] }, algorithm: { type: "string", enum: ["incremental", "sheet_x100", "sheet_x1000"] }, start: S.num("First number (default 0 = 1)"), reset: S.bool("Renumber existing references too (default false)"), regroup_units: S.bool("With reset: regroup units") }),
    run: async (a) => { need("eeschema", "Annotation"); const r = await engine("eeschema", "annotate", given({ scope: str(a.scope), order: str(a.order), algorithm: str(a.algorithm), start: num(a.start), reset: bool(a.reset), regroup_units: bool(a.regroup_units) }), 300_000); return { report: capped(r.report, "nothing") }; },
  },
  {
    name: "ecad_add_symbol", effect: "change",
    description: "Schematic: add a library symbol on the sheet on screen at x, y (mm, keep to the 1.27 mm grid) with unit, rotation (0/90/180/270), mirror (x/y), value, footprint and fields; the reference is numbered automatically unless given. Returns its pins with positions to wire them (ecad_edit_items wires end exactly on pin positions). One undo step.",
    input_schema: obj({ lib_id: S.str("LIBRARY:SYMBOL, e.g. \"Device:R\""), x: S.num("mm"), y: S.num("mm"), unit: S.num("Unit, default 1"), rotation: S.num("0, 90, 180, 270"), mirror: { type: "string", enum: ["x", "y"] }, ref: S.str("Reference, e.g. \"R12\"; default: next free"), value: S.str("Value"), footprint: S.str("LIBRARY:FOOTPRINT"), fields: { type: "object", additionalProperties: { type: "string" }, description: "Other fields, e.g. {\"MPN\": \"...\"}" } }, ["lib_id", "x", "y"]),
    run: async (a) => {
      need("eeschema", "Adding symbols");
      const r = await engine("eeschema", "add_symbol", given({ lib_id: str(a.lib_id), x: num(a.x), y: num(a.y), unit: num(a.unit), rotation: num(a.rotation), mirror: str(a.mirror), ref: str(a.ref), value: str(a.value), footprint: str(a.footprint), fields: a.fields && typeof a.fields === "object" ? a.fields : undefined }));
      delete r.status; return r;
    },
  },
  // ----- outputs (files go to the page as attachments, as ecad_export's)
  {
    name: "ecad_netlist", effect: "read",
    description: "Schematic: the netlist written by KiCad (format kicad: .net s-expression, or xml), as an attachment.",
    input_schema: obj({ format: { type: "string", enum: ["kicad", "xml"] } }),
    run: async (a) => { need("eeschema", "The netlist"); const r = await engine("eeschema", "netlist", given({ format: str(a.format) })); return withFiles({ report: report("netlist", r), format: r.format, messages: r.messages }, r.files); },
  },
  {
    name: "ecad_bom", effect: "read",
    description: "Schematic: bill of materials from every sheet, grouped by value, footprint and library id (plus the given fields, default MPN and Manufacturer); symbols excluded from BOM left out, DNP left out unless include_dnp. Lines in the result and a CSV attachment.",
    input_schema: obj({ fields: S.strs("Extra columns, default [\"MPN\", \"Manufacturer\"]"), include_dnp: S.bool("default false") }),
    run: async (a) => { need("eeschema", "The BOM"); const r = await engine("eeschema", "bom", given({ fields: strs(a.fields), include_dnp: bool(a.include_dnp) })); return withFiles({ report: report("bom", r), line_count: r.line_count, dnp: r.dnp, excluded_from_bom: r.excluded_from_bom, lines: capped(r.lines, "the CSV attachment") }, r.files); },
  },
  {
    name: "ecad_export_plot", effect: "read",
    description: "PDF or SVG plot written by KiCad, as an attachment. Schematic: every sheet (all, default) or the one on screen. Board: the given layers (default F.Cu, B.Cu, silkscreen, mask, Edge.Cuts) in one file, also as DXF (kind dxf, board only); options black_and_white, mirror, drawing_sheet, page_per_layer (PDF), fit_page_to_board (SVG).",
    input_schema: obj({ kind: { type: "string", enum: ["pdf", "svg", "dxf"] }, all: S.bool("Schematic: all sheets (default true)"), layers: S.strs("Board layers, e.g. [\"F.Cu\", \"Edge.Cuts\"]"), black_and_white: S.bool("default false"), mirror: S.bool("Board, default false"), drawing_sheet: S.bool("Frame and title block"), page_per_layer: S.bool("Board PDF: one page per layer") }, ["kind"]),
    run: async (a) => {
      const app = editor(), kind = str(a.kind) ?? "pdf";
      if (kind === "dxf" && app === "eeschema") throw new Error("DXF plots are of the board: switch to the board first (ecad_switch_editor)");
      const r = app === "eeschema"
        ? await engine(app, "export", given({ kind, all: bool(a.all), black_and_white: bool(a.black_and_white), drawing_sheet: bool(a.drawing_sheet) }), 300_000)
        : await engine(app, "export", { kind, layers: strs(a.layers) ?? [], options: given({ black_and_white: bool(a.black_and_white), mirror: bool(a.mirror), drawing_sheet: bool(a.drawing_sheet), page_per_layer: bool(a.page_per_layer), fit_page_to_board: true }) }, 300_000);
      return withFiles({ report: report(`plot_${kind}`, r), messages: r.messages }, r.files);
    },
  },
  {
    name: "ecad_export_positions", effect: "read",
    description: "Board: pick-and-place positions written by KiCad (Footprint Position File), CSV by default, mm; side top/bottom/both; smd_only; exclude_dnp (default true). As an attachment.",
    input_schema: obj({ side: { type: "string", enum: ["top", "bottom", "both"] }, format: { type: "string", enum: ["csv", "ascii"] }, smd_only: S.bool("default false"), exclude_dnp: S.bool("default true"), use_aux_origin: S.bool("Drill/place origin as 0,0 (default false)") }),
    run: async (a) => { need("pcbnew", "Position files"); const r = await engine("pcbnew", "export", { kind: "positions", options: given({ side: str(a.side), format: str(a.format), smd_only: bool(a.smd_only), exclude_dnp: bool(a.exclude_dnp), use_aux_origin: bool(a.use_aux_origin) }) }); return withFiles({ report: report("positions", r) }, r.files); },
  },
  {
    name: "ecad_export_fabrication", effect: "read",
    description: "Board: IPC-2581 (one XML, version C by default) or ODB++ (a folder of files, uncompressed) written by KiCad, as attachments.",
    input_schema: obj({ format: { type: "string", enum: ["ipc2581", "odbpp"] }, units: { type: "string", enum: ["mm", "inch"] }, version: { type: "string", enum: ["B", "C"], description: "IPC-2581 only" } }, ["format"]),
    run: async (a) => {
      need("pcbnew", "Fabrication exports");
      const kind = a.format === "odbpp" ? "odbpp" : "ipc2581";
      const r = await engine("pcbnew", "export", { kind, options: given({ units: str(a.units), version: str(a.version) }) }, 300_000);
      return withFiles({ report: report(kind, r), messages: r.messages }, r.files);
    },
  },
  {
    name: "ecad_export_step", effect: "read",
    description: "Board: a 3D model made by KiCad's 3D exporter in the editor's OpenCASCADE worker: format step (default), glb or stl. deliver download (default): the file is DOWNLOADED to the user's browser (not returned); deliver page: the file comes back as an attachment (the PDM page keeps it). Options: tracks, zones (copper in the model), include_dnp.",
    input_schema: obj({ format: { type: "string", enum: ["step", "glb", "stl"] }, deliver: { type: "string", enum: ["download", "page"] }, tracks: S.bool("default false"), zones: S.bool("default false"), include_dnp: S.bool("default true") }),
    run: async (a) => {
      need("pcbnew", "3D export");
      const occ = (globalThis as unknown as { occService?: { request(req: { kind: "export"; board: Uint8Array; jobJson: string; fileName: string; deliver?: "download" | "return" }): Promise<{ ok: boolean; report?: string; fileName?: string; bytes?: Uint8Array }> } }).occService;
      if (!occ) throw new Error("This editor build has no 3D export service (occ_service is not part of the build)");
      const format = a.format === "glb" || a.format === "stl" ? a.format : "step";
      const page = a.deliver === "page";
      const r = await engine("pcbnew", "export", { kind: "step_board", options: given({ format, tracks: bool(a.tracks), zones: bool(a.zones), include_dnp: bool(a.include_dnp) }) });
      const fs = win().FS;
      if (!fs) throw new Error("The editor's file system is not reachable");
      const board = fs.readFile(String(r.board_path));
      try { fs.unlink?.(String(r.board_path)); } catch { /* cleared by the next export */ }
      // An engine older than the format option writes STEP whatever was asked.
      if (format !== "step" && r.format !== format) throw new Error(`This editor build exports STEP only, not ${format.toUpperCase()}`);
      const name = String(r.file_name);
      const out = await occ.request({ kind: "export", board, jobJson: String(r.job_json), fileName: name, ...(page ? { deliver: "return" as const } : {}) });
      if (!out.ok) throw new Error(`The ${format.toUpperCase()} export failed: ${out.report ?? "no report"}`);
      if (page && out.bytes?.length) {
        const file = { name, mime: mimeOf(name), base64: base64(out.bytes) };
        return new WithFiles({ report: report(format, r), files: [{ name, size: out.bytes.length, mime: file.mime }], attached: true, messages: out.report ?? "" }, [file]);
      }
      return { report: report(format, r), downloaded: name, messages: out.report ?? "", note: `The ${format.toUpperCase()} file went to the user's downloads` };
    },
  },
  // ----- simulation and tools
  {
    name: "ecad_simulate", effect: "read",
    description: "Schematic: run ngspice simulations of the whole schematic with KiCad's SPICE netlist (models as set in the symbols; the .param/.model/.include/.options lines drawn on the sheets included). Without analyses: every simulation directive drawn on the schematic, one after the other. analyses: a list, each a SPICE line (\".tran 1u 10m\") or {type: op | tran {step, stop, start?, max_step?, fft?: [\"v(out)\"]} | ac {sweep: dec|oct|lin, points, start, stop} | dc {source, start, stop, step} | noise {output, source, sweep, points, start, stop} | tf {output, source} | pz {in_pos, in_neg, out_pos, out_neg, transfer: vol|cur} | sp {sweep, points, start, stop}} (at most 8). Returns runs: one per analysis {analysis, line, ok, plots | error} (a failed analysis does not lose the others); vectors downsampled to max_points (op: the values; AC: magnitude dB and phase), every point as CSV attachments. Refused while KiCad's Simulator window is running a simulation.",
    input_schema: obj({ analyses: { type: "array", items: { anyOf: [{ type: "string" }, { type: "object" }] }, description: "Empty: the schematic's own directives" }, analysis: S.str("One SPICE analysis line (older form of analyses)"), vectors: S.strs("e.g. [\"v(out)\", \"i(V1)\"]; default all"), fft: S.strs("Expressions to FFT after the first .tran"), max_points: S.num("Points per vector, 10..2000, default 200") }),
    run: simulate,
  },
  {
    name: "ecad_open_calculator", effect: "view",
    description: "Open KiCad's PCB Calculator (track width, via, impedance, regulators, E-series, ...) in a new browser tab for the user (only builds that include it).",
    input_schema: obj({}),
    run: async () => {
      const r = currentRoute();
      if (!r.scope || !r.project) throw new Error("No project is open");
      // Only builds with ECAD_APPS=kicad_editor,calculator serve its bundle; without it the tab
      // says the tool is not available.
      window.open(withBase(projectToolPath(r.scope, r.project, "calculator")), "_blank", "noopener");
      return { opened: true, note: "The calculator opens in a new tab; the user reads the results there. Builds without the calculator show that it is not available" };
    },
  },
  // ----- second engine patch: sheets, libraries, layers and stackup, Specctra
  {
    name: "ecad_new_sheet", effect: "change",
    description: "Schematic: add a hierarchical sheet with a NEW sheet file (.kicad_sch) on the sheet on screen at x, y (mm, top-left), with sheet pins (inputs on the left, outputs on the right, or side) and the matching hierarchical labels inside the new sheet. file: default from the name. One undo step; the new file goes to the PDM like the other files (Save to PDM).",
    input_schema: obj({ name: S.str("Sheet name, e.g. \"Power supply\""), file: S.str("e.g. \"power.kicad_sch\" (default from the name)"), x: S.num("mm"), y: S.num("mm"), width: S.num("mm, default 50.8"), height: S.num("mm, default 25.4 (grows with the pins)"), pins: { type: "array", items: obj({ name: S.str("Pin / label name"), shape: { type: "string", enum: ["input", "output", "bidirectional", "tristate", "passive"] }, side: { type: "string", enum: ["left", "right"] } }, ["name"]) }, labels: S.bool("Also the hierarchical labels in the new sheet (default true)") }, ["name", "x", "y"]),
    run: async (a) => { need("eeschema", "New sheets"); const r = await engine("eeschema", "new_sheet", given({ name: str(a.name), file: str(a.file), x: num(a.x), y: num(a.y), width: num(a.width), height: num(a.height), pins: Array.isArray(a.pins) ? a.pins : undefined, labels: bool(a.labels) })); delete r.status; return r; },
  },
  {
    name: "ecad_add_sheet_pins", effect: "change",
    description: "Schematic: add pins to a hierarchical sheet of the sheet on screen (by name, id or file), and the matching hierarchical labels inside that sheet (labels: false: only the pins). One undo step.",
    input_schema: obj({ sheet: S.str("Sheet name, id or file"), pins: { type: "array", items: obj({ name: S.str("Pin name"), shape: { type: "string", enum: ["input", "output", "bidirectional", "tristate", "passive"] }, side: { type: "string", enum: ["left", "right"] } }, ["name"]) }, labels: S.bool("default true") }, ["sheet", "pins"]),
    run: async (a) => { need("eeschema", "Sheet pins"); const r = await engine("eeschema", "add_sheet_pins", given({ sheet: str(a.sheet), pins: Array.isArray(a.pins) ? a.pins : undefined, labels: bool(a.labels) })); delete r.status; return r; },
  },
  {
    name: "ecad_relink_symbols", effect: "change",
    description: "Schematic: switch the library link of placed symbols (refs: every unit on every sheet) to another library symbol (lib_id), as KiCad's Change Symbol with its default options: the symbol's graphics, pins and library id come from the new one; references, values, field texts, positions and attributes stay; fields only the new symbol has are added. A symbol whose unit the new one lacks is skipped (said in skipped). A reference not annotated yet ('R?', which every unannotated resistor has) is refused: annotate first. Use it after saving a modified copy of a symbol (library_save, or the user's Save Symbol As) so the schematic uses that copy. One undo step; then ecad_update_pcb if footprints or pins changed.",
    input_schema: obj({ refs: S.strs("References to relink, e.g. [\"U1\", \"U2\"]"), lib_id: S.str("The new link, LIBRARY:SYMBOL, e.g. \"MyProject:LM358_alt\"") }, ["refs", "lib_id"]),
    run: async (a) => {
      need("eeschema", "Relinking symbols");
      const r = await engine("eeschema", "relink_symbols", given({ refs: strs(a.refs), lib_id: str(a.lib_id) }));
      delete r.status; return r;
    },
  },
  {
    name: "ecad_project_libraries", effect: "read",
    description: "The project's own symbol (schematic editor) or footprint (board editor) libraries: the project library table's rows, which are writable (files in the project folder). KiCad's bundled libraries are searched with search_library.",
    input_schema: obj({ kind: { type: "string", enum: ["symbol", "footprint"] } }, ["kind"]),
    run: async (a) => { const fp = a.kind === "footprint"; need(fp ? "pcbnew" : "eeschema", fp ? "Footprint libraries" : "Symbol libraries"); const r = await engine(fp ? "pcbnew" : "eeschema", fp ? "fp_libraries" : "sym_libraries", {}); delete r.status; return r; },
  },
  {
    name: "ecad_library_create", effect: "change",
    description: "Create a project library: symbol (<name>.kicad_sym, from the schematic editor) or footprint (<name>.pretty, from the board editor), added to the project's sym-lib-table / fp-lib-table. The files are uploaded to the PDM draft at once (checked in with Save to PDM).",
    input_schema: obj({ kind: { type: "string", enum: ["symbol", "footprint"] }, name: S.str("Library name, e.g. \"MyBoard\""), description: S.str("Optional") }, ["kind", "name"]),
    run: async (a) => {
      const fp = a.kind === "footprint"; need(fp ? "pcbnew" : "eeschema", "Creating libraries");
      const r = await engine(fp ? "pcbnew" : "eeschema", fp ? "fp_lib_create" : "sym_lib_create", given({ name: str(a.name), description: str(a.description) }));
      return { library: r.library, uploaded: await uploadProjectFiles(r.files), note: r.note };
    },
  },
  {
    name: "ecad_library_item", effect: "read",
    description: "A symbol (schematic editor) or footprint (board editor) of any library as KiCad text (s-expression), to copy or edit and save with library_save; writable says whether it is a project library.",
    input_schema: obj({ kind: { type: "string", enum: ["symbol", "footprint"] }, lib: S.str("Library name"), name: S.str("Symbol or footprint name") }, ["kind", "lib", "name"]),
    run: async (a) => {
      const fp = a.kind === "footprint"; need(fp ? "pcbnew" : "eeschema", "Library items");
      const r = await engine(fp ? "pcbnew" : "eeschema", fp ? "footprint_get" : "symbol_get", { lib: str(a.lib) ?? "", name: str(a.name) ?? "" });
      return { lib: r.lib, name: r.name, writable: r.writable, sexpr: String(r.sexpr ?? "").slice(0, MAX_RESULT_CHARS) };
    },
  },
  {
    name: "ecad_library_save", effect: "change",
    description: "Save into a PROJECT library (project_libraries; library_create makes one): kind symbol: sexpr with (symbol \"NAME\" ...) as in a .kicad_sym (several allowed), or box: {name, reference, value, footprint, description, pins: [{number, name, type, side}]} to draw a rectangular symbol; kind footprint: sexpr with one (footprint \"NAME\" ...) (name overrides its name). overwrite replaces an item of the same name. The library file is uploaded to the PDM draft at once. Placed symbols keep their old copy until updated from the library.",
    input_schema: obj({ kind: { type: "string", enum: ["symbol", "footprint"] }, lib: S.str("Project library name"), sexpr: S.str("KiCad text"), name: S.str("Footprint: its name in the library"), box: obj({ name: S.str("Symbol name"), reference: S.str("Prefix, default U"), value: S.str("Default: the name"), footprint: S.str("LIB:FOOTPRINT"), description: S.str(""), pins: { type: "array", items: obj({ number: S.str("e.g. \"1\""), name: S.str("e.g. \"VCC\""), type: { type: "string", enum: ["input", "output", "bidirectional", "tri_state", "passive", "power_in", "power_out", "open_collector", "open_emitter", "unspecified", "no_connect", "free"] }, side: { type: "string", enum: ["left", "right", "top", "bottom"] } }, ["number"]) } }, ["name", "pins"]), overwrite: S.bool("default false") }, ["kind", "lib"]),
    run: async (a) => {
      const fp = a.kind === "footprint"; need(fp ? "pcbnew" : "eeschema", "Saving library items");
      let sexpr = str(a.sexpr);
      if (!fp && !sexpr && a.box && typeof a.box === "object") sexpr = boxSymbol(a.box as Json);
      if (!sexpr) throw new Error(fp ? "Give sexpr: (footprint \"NAME\" ...)" : "Give sexpr: (symbol \"NAME\" ...), or box: {name, pins}");
      const r = await engine(fp ? "pcbnew" : "eeschema", fp ? "footprint_save" : "symbol_save", given({ lib: str(a.lib), sexpr, name: str(a.name), overwrite: bool(a.overwrite) }));
      return { saved: r.saved ?? r.lib_id, ...(r.pads !== undefined ? { pads: r.pads } : {}), ...(r.skipped ? { skipped: r.skipped } : {}), uploaded: await uploadProjectFiles(r.files), note: r.note };
    },
  },
  {
    name: "ecad_board_stackup", effect: "read",
    description: "Board: the physical stackup (index, type, layer, thickness mm, material, epsilon_r, loss tangent, color, per sublayer, which are editable), copper layer count, board thickness, finish, impedance control, edge plating and edge connector.",
    input_schema: obj({}),
    run: async () => { need("pcbnew", "The stackup"); const r = await engine("pcbnew", "stackup", {}); delete r.status; return r; },
  },
  {
    name: "ecad_set_layer_count", effect: "change",
    description: "Board: change the number of copper layers (2..32, even), the stackup following (new inner layers with default dielectrics). Like Board Setup this has NO undo step; the user confirms. Items on layers that would go are listed and refused unless delete_items (only when the user agreed: they are removed in one undoable commit first).",
    input_schema: obj({ count: S.num("2, 4, 6, ..."), delete_items: S.bool("Remove items on removed layers (default false)") }, ["count"]),
    run: async (a) => {
      need("pcbnew", "The layer count");
      if (!saidYes() && !window.confirm(`The agent asks to change the board to ${num(a.count)} copper layers${a.delete_items ? ", deleting items on removed layers" : ""}. Board Setup changes cannot be undone with Ctrl+Z. Allow it?`)) return { status: "declined", note: "The user declined the change" };
      const r = await engine("pcbnew", "set_layer_count", given({ count: num(a.count), delete_items: bool(a.delete_items) }));
      delete r.status; return r;
    },
  },
  {
    name: "ecad_set_stackup", effect: "change",
    description: "Board: change the physical stackup: layers [{index (from board_stackup), sublayer?, thickness (mm), material, epsilon_r, loss_tangent, color}], finish (e.g. \"ENIG\", \"HAL SnPb\", \"None\"), impedance_controlled, edge_plating, edge_connector (none, in_use, bevelled). The board thickness follows. NO undo step (as Board Setup); the user confirms. The layer count: set_layer_count.",
    input_schema: obj({ layers: { type: "array", items: obj({ index: S.num("Stackup item index"), sublayer: S.num("Dielectric sublayer, default 0"), thickness: S.num("mm"), material: S.str("e.g. \"FR4\""), epsilon_r: S.num(""), loss_tangent: S.num(""), color: S.str("") }, ["index"]) }, finish: S.str(""), impedance_controlled: S.bool(""), edge_plating: S.bool(""), edge_connector: { type: "string", enum: ["none", "in_use", "bevelled"] } }),
    run: async (a) => {
      need("pcbnew", "The stackup");
      if (!saidYes() && !window.confirm("The agent asks to change the board stackup (thickness, materials, finish). Board Setup changes cannot be undone with Ctrl+Z. Allow it?")) return { status: "declined", note: "The user declined the change" };
      const r = await engine("pcbnew", "set_stackup", given({ layers: Array.isArray(a.layers) ? a.layers : undefined, finish: str(a.finish), impedance_controlled: bool(a.impedance_controlled), edge_plating: bool(a.edge_plating), edge_connector: str(a.edge_connector) }));
      delete r.status; return r;
    },
  },
  {
    name: "ecad_export_dsn", effect: "read",
    description: "Board: the Specctra DSN (KiCad's File › Export › Specctra DSN) for an autorouter, with board_revision (give it back to import_ses).",
    input_schema: obj({}),
    run: async () => {
      need("pcbnew", "Specctra export");
      const r = await engine("pcbnew", "export_dsn", {});
      return { dsn: r.dsn, board_revision: docRevision(), unrouted: r.unrouted, tracks: r.tracks };
    },
  },
  {
    name: "ecad_import_ses", effect: "change",
    description: "Board: apply a routed Specctra session (.ses text from the autorouter) as ONE undo step: unlocked tracks and vias are replaced by the session's, locked ones kept, parts the router moved are moved. Refused when the board changed since export_dsn (board_revision) unless force. Reports tracks and vias added and what stays unrouted.",
    input_schema: obj({ ses: S.str("The session text"), board_revision: S.str("From export_dsn"), force: S.bool("Apply although the board changed (default false)") }, ["ses"]),
    run: async (a) => {
      need("pcbnew", "Specctra import");
      const refused = routesRefused(str(a.board_revision), docRevision(), !!bool(a.force));
      if (refused) throw new Error(refused);
      const r = await engine("pcbnew", "import_ses", { ses: str(a.ses) ?? "" }, 300_000);
      delete r.status; return { ...r, board_revision: docRevision() };
    },
  },
  {
    name: "ecad_autoroute", effect: "change",
    description: "Board: route the board with Freerouting on the user's PC (through iS1 Agent): export_dsn, route, import_ses as one undo step. Run by the PDM page.",
    input_schema: obj({ passes: S.num("Optimisation passes (the PDM page passes it on)") }),
    run: () => { throw new Error("autoroute runs through the PDM page (it reaches iS1 Agent on the user's PC); this editor alone cannot run it: use export_dsn and import_ses with a router you have"); },
  },
  // ----- Import non-KiCad project (fifth patch; the PDM page runs it, the agent's groups don't list it)
  {
    name: "ecad_import_project", effect: "change",
    description: "Import a project of another EDA tool in this project folder into a NEW KiCad project, with KiCad's own importers (as desktop KiCad's Import Non-KiCad Project): kind altium (.PrjPcb with its .SchDoc, .PcbDoc, .SchLib, .PcbLib), eagle (.sch and .brd of one name), cadstar (.csa and .cpa of one name), easyeda (EasyEDA Std backup .zip or .json), easyedapro (.epro or .zip); kind left out: from the source's extension. Writes <name>.kicad_pro, .kicad_sch sheets, .kicad_pcb, the footprint and symbol libraries and their tables, and a report <name>-<kind>-import.txt. The source files are only read. deliver draft (default): the new files go into the user's PDM draft, beside the sources. deliver return: nothing is saved; the files come back as attachments (names relative to the KiCad project's folder) for the page to store where it wants (a migration). EasyEDA Pro projects with several boards: sch_id/pcb_id choose one, else the first (the report names the others). Run in the board editor booted without a file.",
    input_schema: obj({ source: S.str("The source's path in the project (.PrjPcb, .sch/.brd, .csa/.cpa, .zip, .json, .epro)"), kind: { type: "string", enum: [...IMPORT_KINDS] }, name: S.str("The KiCad project's name (default: the source's)"), deliver: { type: "string", enum: ["draft", "return"] }, sch_id: S.str("EasyEDA Pro: the schematic to import"), pcb_id: S.str("EasyEDA Pro: the board to import") }, ["source"]),
    run: async (a) => importProject(a),
  },
  {
    name: "ecad_import_altium", effect: "change",
    description: "Import an Altium project (.PrjPcb with its .SchDoc, .PcbDoc, .SchLib, .PcbLib) of this project folder into a NEW KiCad project, with KiCad's own importers (as desktop KiCad's Import Non-KiCad Project): <name>.kicad_pro, .kicad_sch sheets, .kicad_pcb, the footprint library and library tables, and a report <name>-altium-import.txt. The Altium files are only read. deliver draft (default): the new files go into the user's PDM draft, beside the Altium files. deliver return: nothing is saved; the files come back as attachments (names relative to the KiCad project's folder) for the page to store where it wants (a migration). Run in the board editor booted without a file.",
    input_schema: obj({ source: S.str("The .PrjPcb's path in the project"), name: S.str("The KiCad project's name (default: the .PrjPcb's)"), deliver: { type: "string", enum: ["draft", "return"] } }, ["source"]),
    run: async (a) => importProject({ ...a, kind: "altium" }),
  },
];

/** The kind of a source by its extension (the engine settles .zip: project.json inside is Pro). */
function importKindOf(path: string): ImportKind | undefined {
  const ext = path.toLowerCase().split(".").pop();
  if (ext === "prjpcb") return "altium";
  if (ext === "sch" || ext === "brd") return "eagle";
  if (ext === "csa" || ext === "cpa") return "cadstar";
  if (ext === "epro") return "easyedapro";
  if (ext === "json") return "easyeda";
  return undefined;
}

/** The files an import reads, beside the source: the whole Altium project; the other half of an
 *  EAGLE or CADSTAR pair; the archive alone. */
function importReads(kind: ImportKind | undefined, source: string, path: string): boolean {
  if (path === source) return true;
  const dir = source.includes("/") ? source.slice(0, source.lastIndexOf("/") + 1) : "";
  if (!path.startsWith(dir)) return false;
  if (kind === "altium") return ALTIUM_FILE.test(path);   // its documents may be in subfolders
  if (path.slice(dir.length).includes("/")) return false;
  const stem = (p: string) => p.slice(dir.length).replace(/\.[^.]*$/, "").toLowerCase();
  if (kind === "eagle") return /\.(sch|brd)$/i.test(path) && stem(path) === stem(source);
  if (kind === "cadstar") return /\.(csa|cpa)$/i.test(path) && stem(path) === stem(source);
  return false;
}

const ALTIUM_FILE = /\.(prjpcb|schdoc|pcbdoc|schlib|pcblib|cspcbdoc|cmpcbdoc|swpcbdoc|harness)$/i;
const IMPORT_SOURCE = /\.(prjpcb|sch|brd|csa|cpa|zip|json|epro)$/i;

/** The source's files in the engine's file system (fetched when the boot didn't stage them), the
 *  engine's import_project, then the new files uploaded into the user's draft or returned. */
async function importProject(a: Args): Promise<unknown> {
  need("pcbnew", "The import");
  const fs = win().FS as (MemFs & { writeFile(path: string, data: Uint8Array): void; mkdirTree?(path: string): void; analyzePath?(path: string): { exists: boolean } }) | undefined;
  const slug = currentRoute().project;
  if (!fs || !slug) throw new Error("The editor's file system is not reachable");
  const source = str(a.source)?.replace(/^\/+/, "") ?? "";
  const kind = str(a.kind) as ImportKind | undefined;
  if (kind !== undefined && !IMPORT_KINDS.includes(kind)) throw new Error(`kind: one of ${IMPORT_KINDS.join(", ")}`);
  if (kind === "altium" && !/\.prjpcb$/i.test(source)) throw new Error("source: the path of an Altium project (.PrjPcb) in this project");
  if (!IMPORT_SOURCE.test(source) || source.split("/").some((s) => !s || s === "..")) throw new Error("source: the path of a .PrjPcb, .sch/.brd, .csa/.cpa, .zip, .json or .epro in this project");
  const name = str(a.name);
  if (name !== undefined && !/^[^/\\]{1,120}$/.test(name)) throw new Error("name: a file name without folders");
  const root = memfsProjectDir(slug) + "/";
  const dir = source.includes("/") ? source.slice(0, source.lastIndexOf("/") + 1) : "";
  const { files } = await projectSource().getProject(slug);
  if (!files.some((f) => f.path === source)) throw new Error(`${source} is not in this project`);
  const exists = (p: string) => { try { return !!fs.analyzePath?.(p).exists; } catch { return false; } };
  let fetched = 0;
  const readKind = kind ?? importKindOf(source);
  // EasyEDA's sheets become files named by their titles: the engine has to see the sheets that are in the folder already, or a new one would
  // replace another design's in the draft (kicad/0054 chooses a free name).
  const sheetsThere = (path: string) => (readKind === "easyeda" || (!readKind && /\.zip$/i.test(source))) && path.startsWith(dir) && /^[^/]+\.kicad_sch$/i.test(path.slice(dir.length));
  for (const f of files.filter((x) => importReads(readKind, source, x.path) || sheetsThere(x.path))) {
    const abs = root + f.path;
    if (exists(abs)) continue;
    const bytes = await fetchFileBytes(slug, f.path, f);
    fs.mkdirTree?.(abs.slice(0, abs.lastIndexOf("/")));
    fs.writeFile(abs, bytes);
    fetched++;
  }
  /** KiCad found no schematic: whether an EasyEDA file has one all the same, which KiCad can't read. */
  const unread = async () => {
    if (!/\.(zip|json|epro)$/i.test(source)) return false;
    try { return await holdsSchematic(source, fs.readFile(root + source) as unknown as Uint8Array); } catch { return false; }
  };
  const r = await engine("pcbnew", "import_project", given({ source: root + source, kind, name, sch_id: str(a.sch_id), pcb_id: str(a.pcb_id) }), 20 * 60_000).catch(async (e: Error) => {
    if (/holds neither a schematic nor a board/.test(e.message) && (await unread())) throw new Error(`Nothing was imported. ${NOT_READ}`);
    throw e;
  });
  const schematicUnread = (r.schematic_result as { status?: unknown } | null)?.status === "absent" && (await unread());
  const rel = (p: unknown) => (typeof p === "string" && p.startsWith(root) ? p.slice(root.length) : null);
  const written = (Array.isArray(r.files) ? r.files : []).filter((p): p is string => typeof p === "string");
  let reportText = "";
  try { reportText = fs.readFile(String(r.report_file), { encoding: "utf8" }); } catch { /* listed in files */ }
  if (schematicUnread) {
    r.schematic_result = { status: "error", code: "UNREADABLE", error: NOT_READ };
    if (reportText) {
      reportText = reportOf(reportText);
      fs.writeFile(String(r.report_file), new TextEncoder().encode(reportText));
    }
  }
  const answer = {
    kind: r.kind, project: rel(r.project), name: r.name, schematic: rel(r.schematic), board: rel(r.board),
    report_file: rel(r.report_file), report_text: reportText,
    summary: r.summary, missing: r.missing, notes: r.notes, fetched,
    schematic_result: r.schematic_result, board_result: r.board_result, ...(schematicUnread ? { schematic_unread: true } : {}),
    sym_libraries: r.sym_libraries, fp_libraries: r.fp_libraries,
    messages: r.messages,
  };
  if (a.deliver === "return") {
    // A migration: the files to the page (relative to the KiCad project's folder), nothing saved;
    // the copies in memory go, so the session holds only what it had.
    const folder = root + dir;
    const files = written.map((p) => {
      const bytes = fs.readFile(p);
      const name = p.startsWith(folder) ? p.slice(folder.length) : p.split("/").pop()!;
      return { name, mime: mimeOf(name), base64: base64(bytes) };
    });
    for (const p of written) { try { fs.unlink?.(p); } catch { /* gone with the session */ } }
    return new WithFiles({ ...answer, delivered: "return", files: files.map((f) => f.name) }, files);
  }
  // The project file and the libraries first, the sheets and the board last (they refer to them).
  const order = (p: string) => (/\.kicad_pro$/i.test(p) ? 0 : /(\.kicad_sym|\.kicad_mod|lib-table|\.kicad_wks)$/i.test(p) ? 1 : /\.kicad_sch$/i.test(p) ? 2 : /\.kicad_pcb$/i.test(p) ? 3 : 4);
  const uploaded = await uploadProjectFiles([...written].sort((x, y) => order(x) - order(y)));
  return { ...answer, uploaded };
}

// High-speed design (patch 0012): impedance profiles and signal chains (agent-high-speed-tools.ts).
ENGINE_TOOLS.push(...highSpeedTools({ engine, need, confirm: (message) => saidYes() || window.confirm(message) }));

export function engineToolSpecs(): ToolSpec[] {
  return ENGINE_TOOLS.map(({ name, description, input_schema, effect }) => ({ name, description, input_schema, effect: effect as Effect }));
}
