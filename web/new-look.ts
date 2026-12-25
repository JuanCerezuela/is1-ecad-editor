// iS1 ECAD Editor: the "new" interface beside KiCad's own (CHANGES-IS1-ECAD.md 116). Copied to web/standalone/src/lib/is1-new-look.ts by
// scripts/is1-ecad/rebrand.py; its settings are written in boot.ts before KiCad starts, its bars started from main.tsx.
//
// On with ?look=new in the editor's address (the PDM page adds it when the user chose it); without it nothing here does anything.
// - KiCad's own settings files, before it starts (lookFiles): one short toolbar, no bars at the sides, Properties at the right and tall, the layers
//   below it, short. KiCad's settings live in memory only and are new with each load, so this is all there is to undo.
// - A tool bar over the drawing (groups: hold, right click or arrow down) and, below the drawing, the board's layers or the schematic's sheets.
//   They run KiCad's actions by name, as a menu click does. KiCad says which action runs ("action" of pcbjam:editor-event), so the bar shows the tool.
// Nothing here reads the design: the layers and sheets are KiCad's own short lists, read when KiCad says that something happened.
import { translated, WANTED, currentLanguage, onLanguageChange } from "./is1-languages";
import { keyShown } from "./is1-key-set";
import { MORE, type More, moreFor } from "./is1-new-look-more";
import { BARS, barFor, I, type Kind, type Tool, VIEW } from "./is1-new-look-tools";

type FS = { mkdirTree(p: string): void; writeFile(p: string, d: string): void; readFile(p: string, o?: { encoding?: "binary" | "utf8" }): unknown; analyzePath(p: string): { exists: boolean } };

/** The user chose it, and it's no phone or tablet: those have a layout of their own. */
export function newLookOn(search: string, touchOnly = false): boolean {
  const q = new URLSearchParams(search), mobile = q.get("mobile");
  return q.get("look") === "new" && !(mobile === "1" || mobile === "true" || (mobile === null && touchOnly));
}
const touchOnly = () => typeof matchMedia === "function" && matchMedia("(pointer: coarse)").matches && !matchMedia("(any-pointer: fine)").matches;

// ------------------------------------------------------------------ KiCad's settings files

const T = (name: string) => ({ type: "TOOL", name }), SEP = { type: "SEPARATOR" }, C = (name: string) => ({ type: "CONTROL", name });
/** The strip below the drawing: KiCad keeps the room, the tabs are put over it. */
export const STRIP = 28;
/** wxAuiPaneInfo's flags: PANEL docks and floats anywhere, with a caption and a close button; + 2: hidden; BAR as KiCad's HToolbar() makes it. */
const PANEL = 2099196, HIDDEN = PANEL + 2, PLAIN = 768, BAR = 139568;
const pane = (name: string, caption: string, state: number, dir: number, layer: number, row: number, pos: number, prop: number, w: number, h: number, minh = 60) =>
  `name=${name};caption=${caption};state=${state};dir=${dir};layer=${layer};row=${row};pos=${pos};prop=${prop};bestw=${w};besth=${h};minw=${w > 0 ? 240 : -1};minh=${minh};maxw=-1;maxh=-1;floatx=-1;floaty=-1;floatw=-1;floath=-1`;
const RIGHT = 2, BOTTOM = 3, LEFT = 4, CENTER = 5, WIDTH = 330;

/** The panels at the right share this height: the filter as it is, Layers at least six rows, Properties the rest. `height` is the window's. */
function shares(height: number): [number, number, number] {
  const rest = Math.max(height, 480) - 76 - 180, layers = Math.min(Math.max(270, Math.round(rest * 0.35)), rest - 100);
  return [(rest - layers) * 1000, layers * 1000, 170_000];
}
export function lookFiles(kind: Kind, height = 1013): Record<string, unknown> {
  const pcb = kind === "pcb", [properties, layers, filter] = pcb ? shares(height) : [570_000, 310_000, 120_000];
  const perspective = ["layout2",
    pane("PropertiesManager", "Properties", PANEL, RIGHT, 4, 0, 0, properties, WIDTH, 560),
    pcb ? pane("LayersManager", "Appearance", PANEL, RIGHT, 4, 0, 1, layers, WIDTH, 280) : pane("SchematicHierarchy", "Schematic Hierarchy", HIDDEN, LEFT, 3, 0, 1, 100_000, 240, 300),
    pane("SelectionFilter", "Selection Filter", PANEL, RIGHT, 4, 0, 2, filter, WIDTH, 150, -1),
    // The room below the drawing. The schematic editor has no second toolbar: there KiCad's message row keeps it. The board's own row is left out:
    // its counters are in the summary (below), its track width and via size in the toolbar.
    ...(pcb ? [pane("TopAuxToolbar", "", BAR, BOTTOM, 1, 0, 0, 100_000, -1, STRIP, -1), pane("MsgPanel", "", PLAIN + 2, BOTTOM, 6, 0, 0, 100_000, -1, 38, -1)]
      : [pane("MsgPanel", "", 256, BOTTOM, 1, 0, 0, 100_000, -1, STRIP, STRIP)]),
    pane("DrawFrame", "", PLAIN, CENTER, 0, 0, 0, 100_000, -1, -1, -1),
    `dock_size(${RIGHT},4,0)=${WIDTH + 2}`, `dock_size(${BOTTOM},1,0)=${STRIP}`, "dock_size(5,0,0)=300", ""].join("|");
  const always = [T("common.Control.save"), SEP, T("common.Interactive.undo"), T("common.Interactive.redo"), SEP, T("common.Control.zoomFitScreen"), T("common.Control.zoomFitObjects"), T("common.Control.zoomTool"), SEP, T("common.Interactive.find"), SEP];
  const bars = {
    TOP_MAIN: pcb
      // Track width and via size stay in sight: while routing they are what is changed most.
      ? [...always, T("pcbnew.EditorControl.boardSetup"), T("common.Control.updatePcbFromSchematic"), T("pcbnew.DRCTool.runDRC"), T("common.Control.show3DViewer"), SEP, C("control.PCBTrackWidth"), C("control.PCBViaDia"), SEP, C("control.PCBCurrentVariant"), SEP, C("control.OverrideLocks"), SEP, T("common.Control.highContrastMode"), SEP,
        // Last, for a window of 1280 px has no room for all: the grid is also on the keys, in the status bar and in the right-click menu, those before it are nowhere else.
        C("control.GridSelector")]
      : [...always, T("eeschema.EditorControl.schematicSetup"), T("eeschema.EditorControl.annotate"), T("eeschema.InspectionTool.runERC"), T("eeschema.EditorControl.assignFootprints"), T("eeschema.EditorControl.editSymbolFields"), T("eeschema.EditorControl.generateBOM"), SEP, T("eeschema.NavigateTool.up"), SEP, C("control.currentVariant")],
    TOP_AUX: [{ type: "SPACER", size: STRIP - 6 }], LEFT: [], RIGHT: [],
  };
  return {
    [`toolbars/${pcb ? "pcbnew" : "eeschema"}-toolbars.json`]: { meta: { version: 1 }, toolbars: Object.entries(bars).map(([name, contents]) => ({ name, contents })) },
    [pcb ? "pcbnew.json" : "eeschema.json"]: {
      appearance: { custom_toolbars: true },
      aui: pcb ? { show_layer_manager: true, show_properties: true, properties_panel_width: WIDTH, right_panel_width: WIDTH } : { show_properties: true, properties_panel_width: WIDTH, show_schematic_hierarchy: false },
      window: { perspective },
    },
  };
}
const isObject = (x: unknown): x is Record<string, unknown> => !!x && typeof x === "object" && !Array.isArray(x);
/** `over` laid into `base`; lists are replaced. */
export function merged(base: unknown, over: unknown): unknown {
  if (!isObject(base) || !isObject(over)) return over;
  const out = { ...base };
  for (const [k, v] of Object.entries(over)) out[k] = merged(base[k], v);
  return out;
}
const here = () => (typeof location === "undefined" ? "" : location.search);
/** Whether this window has it. */
export const newLookHere = (): boolean => newLookOn(here(), touchOnly());
/** Before KiCad starts, after boot.ts wrote its own few settings (called by user-settings.ts, whose settings go over it): both editors' files (one page can show either). */
export function newLookPreRun(fs: Pick<FS, "mkdirTree" | "writeFile" | "analyzePath"> & { readFile(p: string, o: { encoding: "utf8" }): unknown }, dir: string, search = here(), touch = touchOnly()): void {
  if (!newLookOn(search, touch)) return;
  const height = typeof innerHeight === "number" && innerHeight > 300 ? innerHeight : undefined; // a hidden editor can be without one
  for (const [name, value] of Object.entries({ ...lookFiles("pcb", height), ...lookFiles("sch") })) {
    const file = `${dir}/${name}`;
    let there: unknown;
    try {
      if (fs.analyzePath(file).exists) there = JSON.parse(String(fs.readFile(file, { encoding: "utf8" })));
    } catch {
      /* not readable: written new */
    }
    fs.mkdirTree(file.slice(0, file.lastIndexOf("/")));
    fs.writeFile(file, JSON.stringify(merged(there, value), null, 2));
  }
}

// ------------------------------------------------------------------ the board's layers

export interface Layer { id: number; name: string; canonical?: string; copper: boolean; visible: boolean; color: string }
const FIRST = /^([FB]\.(Silkscreen|SilkS)|Edge\.Cuts)$/i;
/** The tabs that are always there (copper, both silkscreens, the outline, the active one, and `used`: made active before) and the rest. */
export function layerTabs(layers: Layer[], active: number, used: ReadonlySet<number>): { tabs: Layer[]; more: Layer[] } {
  const main = (l: Layer) => l.copper || FIRST.test(l.canonical ?? l.name) || l.id === active || used.has(l.id);
  return { tabs: [...layers.filter((l) => l.copper), ...layers.filter((l) => !l.copper && main(l))], more: layers.filter((l) => !main(l)) };
}

// ------------------------------------------------------------------ with nothing selected

/** kicadBoardStatus: KiCad's own counts; it has the open connections from its ratsnest, always up to date. */
export interface BoardStatus { outlineClosed?: boolean; tracks?: number; vias?: number; unrouted?: number; footprints?: unknown[]; zones?: unknown[] }
/** What the panel says of the board: word and number, in this order; nothing that isn't known. */
export function boardFacts(s: BoardStatus | null, copper: number): [keyof typeof WORDS, number][] {
  if (!s || s.tracks === undefined) return [];
  return [["copperLayers", copper], ["parts", s.footprints?.length ?? 0], ["tracks", s.tracks], ["vias", s.vias ?? 0], ["zones", s.zones?.length ?? 0], ["open", s.unrouted ?? 0]];
}

// ------------------------------------------------------------------ our own words

type Lang = "en" | "de" | "es";
export const WORDS = {
  tools: { en: "Tools", de: "Werkzeuge", es: "Herramientas" },
  more: { en: "More tools: hold the button, right-click it or press the down arrow", de: "Mehr Werkzeuge: Taste gedrückt halten, Rechtsklick oder Pfeil nach unten", es: "Más herramientas: mantén pulsado el botón, clic derecho o flecha abajo" },
  settings: { en: "Grid, units and more", de: "Raster, Einheiten und mehr", es: "Rejilla, unidades y más" },
  layers: { en: "Layers", de: "Lagen", es: "Capas" },
  sheets: { en: "Sheets", de: "Schaltplanseiten", es: "Hojas" },
  otherLayers: { en: "{n} more layers", de: "{n} weitere Lagen", es: "{n} capas más" },
  activeLayer: { en: "Active layer: {name}", de: "Aktive Lage: {name}", es: "Capa activa: {name}" },
  makeActive: { en: "Work on layer {name}", de: "Auf Lage {name} arbeiten", es: "Trabajar en la capa {name}" },
  hide: { en: "Hide layer {name}", de: "Lage {name} ausblenden", es: "Ocultar la capa {name}" },
  board: { en: "Board", de: "Leiterplatte", es: "Placa" },
  schematic: { en: "Schematic", de: "Schaltplan", es: "Esquema" },
  copperLayers: { en: "Copper layers", de: "Kupferlagen", es: "Capas de cobre" },
  parts: { en: "Parts", de: "Bauteile", es: "Componentes" },
  tracks: { en: "Track segments", de: "Leiterbahnsegmente", es: "Segmentos de pista" },
  vias: { en: "Vias", de: "Durchkontaktierungen", es: "Vías" },
  zones: { en: "Zones", de: "Kupferflächen", es: "Zonas" },
  open: { en: "Connections still open", de: "Noch offene Verbindungen", es: "Conexiones pendientes" },
  noOutline: { en: "The board's outline isn't closed yet.", de: "Der Umriss der Leiterplatte ist noch nicht geschlossen.", es: "El contorno de la placa aún no está cerrado." },
  pick: { en: "Click a part, a track or a text: its values appear here, and you can change them.", de: "Klicken Sie ein Bauteil, eine Leiterbahn oder einen Text an: Die Werte erscheinen hier und lassen sich ändern.", es: "Haz clic en un componente, una pista o un texto: sus valores aparecen aquí y puedes cambiarlos." },
  pickSch: { en: "Click a symbol, a wire or a text: its values appear here, and you can change them.", de: "Klicken Sie ein Symbol, eine Leitung oder einen Text an: Die Werte erscheinen hier und lassen sich ändern.", es: "Haz clic en un símbolo, un cable o un texto: sus valores aparecen aquí y puedes cambiarlos." },
  pickView: { en: "Click something in the drawing: its values appear here.", de: "Klicken Sie etwas in der Zeichnung an: Die Werte erscheinen hier.", es: "Haz clic en algo del dibujo: sus valores aparecen aquí." },
  show: { en: "Show layer {name}", de: "Lage {name} einblenden", es: "Mostrar la capa {name}" },
} as const satisfies Record<string, Record<Lang, string>>;
const lang = (): Lang => {
  const code = (currentLanguage() ?? document.documentElement.lang ?? "en").slice(0, 2);
  return code === "de" || code === "es" ? code : "en";
};
const say = (k: keyof typeof WORDS, v: Record<string, string | number> = {}) => WORDS[k][lang()].replace(/\{(\w+)\}/g, (_, n: string) => String(v[n] ?? ""));

// ------------------------------------------------------------------ the page's part

interface Engine {
  kicadTestRunAction?(name: string): boolean;
  kicadLayersGetState?(): string;
  kicadLayersSetActive?(id: number): unknown;
  kicadLayersSetVisible?(id: number, on: boolean): unknown;
  kicadOpenFileBusy?(): boolean;
  kicadBoardStatus?(): string;
  kicadCollabGetSelectionFull?(): string;
  kicadSheetsGetTree?(): string;
  kicadSheetsEnter?(path: string): unknown;
}
type Win = Window & { wxElementRegistry?: { elements: Map<string, { typeName: string; screenX: number; screenY: number; width: number; height: number; visible: boolean }> }; Module?: Engine; kicadCollab?: Record<string, unknown> };

const CSS = `
.is1-look{position:fixed;z-index:100;font:12px/1.3 "Segoe UI",system-ui,sans-serif;color:#1f2a30;--face:#f4f6f8;--raise:#fff;--edge:#b0bac2;--on:#0e6b63;--on-soft:#d8ece9;--hover:#e1e7eb}
.dark .is1-look{color:#eceef2;--face:#2d2d3e;--raise:#3a3a4d;--edge:#565669;--on:#6fd0c4;--on-soft:#24504f;--hover:#46465a}
.is1-look button{all:unset;box-sizing:border-box;cursor:pointer;display:inline-flex;align-items:center;justify-content:center}
.is1-look button:focus-visible{outline:2px solid var(--on);outline-offset:-2px}
.is1-look svg{width:18px;height:18px;fill:none;stroke:currentColor;stroke-width:1.5;stroke-linecap:round;stroke-linejoin:round}
.is1-tools{display:flex;flex-wrap:wrap;box-sizing:border-box;gap:1px;padding:3px;background:var(--face);border:1px solid var(--edge);border-radius:7px;box-shadow:0 3px 10px #0003;transform:translateX(-50%)}
.is1-tools button{position:relative;width:32px;height:30px;border-radius:4px}
.is1-tools button:hover,.is1-menu button:hover,.is1-menu button:focus-visible{background:var(--hover)}
.is1-tools button[aria-pressed=true]{background:var(--on-soft);box-shadow:inset 0 -3px 0 var(--on)}
.is1-tools button[aria-haspopup]::after{content:"";position:absolute;right:3px;bottom:4px;border:3px solid transparent;border-right-color:currentColor;border-bottom-color:currentColor;opacity:.55}
.is1-tools.is1-off button,.is1-strip.is1-off button{opacity:.45;cursor:default}.is1-tools.is1-off button:hover,.is1-strip.is1-off button:hover{background:none}
.is1-menu{display:flex;flex-direction:column;min-width:210px;padding:4px;background:var(--raise);border:1px solid var(--edge);border-radius:7px;box-shadow:0 6px 18px #0004;max-height:60vh;overflow:auto}
.is1-menu button{justify-content:flex-start;gap:9px;padding:5px 9px;border-radius:4px;white-space:nowrap}
.is1-menu h3{margin:6px 9px 2px;font-size:11px;font-weight:600;opacity:.7}.is1-more{display:block;width:min(920px,calc(100vw - 8px));max-height:none}.is1-more>div{columns:4 200px;column-gap:8px}.is1-more [role=group]{display:flex;flex-direction:column;break-inside:avoid;padding-bottom:6px}.is1-more button{white-space:normal;text-align:left}
.is1-menu i{width:11px;height:11px;border-radius:2px;border:1px solid #0005;flex:none}
.is1-menu kbd{margin-left:auto;padding-left:18px;font:inherit;opacity:.65}
.is1-strip{display:flex;align-items:stretch;box-sizing:border-box;background:var(--face);border-top:1px solid var(--edge);overflow-x:auto;scrollbar-width:none}
.is1-strip>span{display:inline-flex;align-items:stretch;border-right:1px solid var(--edge);flex:none}
.is1-strip button{gap:6px;padding:0 9px;white-space:nowrap}
.is1-strip button:hover{background:var(--hover)}
.is1-strip .eye{padding:0 6px 0 2px;opacity:.75}.is1-strip .eye svg{width:14px;height:14px}
.is1-strip i{width:11px;height:11px;border-radius:2px;border:1px solid #0005;flex:none}
.is1-strip span[data-on]{background:var(--raise);box-shadow:inset 0 3px 0 var(--on)}.is1-strip span[data-on]>button:first-child{font-weight:700}
.is1-strip span[data-hidden]>button:first-child{opacity:.5;text-decoration:line-through}
#main-window button.is1-wide{justify-content:flex-end!important}#main-window button.is1-wide:not(:hover):not(:focus-visible){background:transparent;border-color:transparent;box-shadow:none}
.is1-info{box-sizing:border-box;padding:14px 16px;background:var(--raise);overflow:auto;font-size:13px}
.is1-info h2{margin:0 0 10px;font-size:14px;font-weight:600}.is1-info dl{display:grid;grid-template-columns:1fr auto;gap:5px 12px;margin:0 0 14px}
.is1-info dd{margin:0;text-align:right;font-variant-numeric:tabular-nums;font-weight:600}.is1-info p{margin:0 0 8px;line-height:1.45}`;

const svg = (d: string) => `<svg viewBox="0 0 18 18" aria-hidden="true"><path d="${d}"/></svg>`;
const EYE = "M1.5 9S4.5 4 9 4s7.5 5 7.5 5-3 5-7.5 5S1.5 9 1.5 9zM9 7a2 2 0 1 0 .1 0", EYE_OFF = "M1.5 9S4.5 4 9 4s7.5 5 7.5 5-3 5-7.5 5S1.5 9 1.5 9zM3 15L15 3";
const SLIDERS = "M3 5h6M13 5h2M11 3.5v3M3 9h2M9 9h6M7 7.5v3M3 13h7M14 13h1M12 11.5v3";
const HOLD_MS = 350;
const SELECT = "common.InteractiveSelection.selectionTool";
/** KiCad's own ends of a tool: the arrow is the tool again. */
const BACK = /selectionTool|selectionActivate/i;

type Box = Pick<DOMRect, "left" | "right" | "top" | "bottom">;
/** Where the tool bar stands (its middle, its top) and how wide it is: `full` in one row, else as wide as the drawing `r` lets it; clear of the round button `fab`. */
export function barAt(r: Box, full: number, fab?: Box | null): { x: number; y: number; width: number } {
  const left = r.left + 6, middle = (r.left + r.right) / 2, near = !!fab && fab.left < r.right && fab.right > r.left && fab.top < r.top + 48 && fab.bottom > r.top;
  let right = r.right - 6, y = Math.round(r.top + 8);
  const fits = (to: number) => middle - full / 2 >= left && middle + full / 2 <= to;
  if (near && fab.left > middle && !fits(fab.left - 6)) {
    if (fab.left - 6 - left >= 200) right = fab.left - 6;
    else y = Math.round(fab.bottom + 6); // no room beside it
  }
  if (fits(right)) return { x: Math.round(middle), y, width: full };
  const width = Math.min(full, Math.max(right - left, 107));
  return { x: Math.round((left + right) / 2), y, width };
}
/** Two boxes with some area in common. */
export const overlap = (a: Pick<DOMRect, "left" | "right" | "top" | "bottom">, b: typeof a): boolean => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;

/** What the bars must know of the editor around them (main.tsx). */
export interface Around {
  /** This window can't change anything: the editor's lock, set after the start. */
  locked(): boolean;
  /** One of KiCad's dialogs that stops everything else is open. */
  modal(): boolean;
  /** A tool call of the page or the agent is running (Verify, Export, a change). */
  calling(): boolean;
  /** The editor's file is open, and it said "ready". However long that took: only from then on can the bars be missing. */
  usable(): boolean;
  /** The selection changed by whatever way. */
  onSelection(cb: () => void): void;
  /** The bars are up; or they can't be, and why. `lacks`: this build of the editor has no function they need, so it's the same the next time. */
  news(ok: boolean, why?: string, lacks?: boolean): void;
}
/** The editor is ready and looked at, and the bars still aren't there after this: they can't be. */
const GIVE_UP_MS = 8000, LOOK_MS = 200;
/** The waited time, one look later: only what somebody saw counts (a browser hardly lets a tab in the background work). */
export const waitedFor = (ms: number, usable: boolean, visible: boolean, opening: boolean): number => (usable && visible && !opening ? ms + LOOK_MS : ms);
/**
 * What a press on a bar does. `through`: it's the drawing's (something is dragged there, or one of KiCad's windows lies over the bar).
 * `off`: the bar keeps it and does nothing, as KiCad mustn't be told anything now; what lies under the bar isn't what the user meant.
 */
export const gateOf = (pressed: boolean, may: boolean, covered: boolean): { through: boolean; off: boolean } => ({ through: pressed || covered, off: !may });

/** Waits for KiCad's drawing area and puts the bars there. If that can't be done the page is told: KiCad's own bars at the sides are empty then. */
export function initNewLook(around: Around): void {
  if (!newLookOn(location.search, touchOnly())) return;
  for (const g of [...BARS.pcb, ...BARS.sch, ...VIEW, ...[...MORE.pcb, ...MORE.sch].map((s) => s.items)]) for (const x of g) WANTED.add(x.label);
  const win = window as unknown as Win;
  const areas = () => [...document.querySelectorAll<HTMLCanvasElement>("#window-container > canvas.gl-canvas")].filter((c) => c.style.display !== "none" && c.offsetWidth > 320 && c.offsetHeight > 200);
  let waited = 0;
  const look = setInterval(() => {
    const main = areas().sort((a, b) => b.offsetWidth * b.offsetHeight - a.offsetWidth * a.offsetHeight)[0], mod = win.Module;
    waited = waitedFor(waited, around.usable(), document.visibilityState === "visible", mod?.kicadOpenFileBusy?.() === true);
    const lacks = missing(mod);
    if ((!main || lacks) && waited < GIVE_UP_MS) return;
    clearInterval(look);
    try {
      if (!main || lacks) throw new Error(lacks ? `this build has no ${lacks}` : "no drawing area found");
      mount(main, mod!, win, around);
      around.news(true);
    } catch (e) {
      document.querySelectorAll(".is1-look").forEach((x) => x.remove());
      console.warn(`[new interface] not possible, KiCad's own instead: ${String(e)}`);
      around.news(false, String(e), !!lacks);
    }
  }, LOOK_MS);
}

const isBoard = () => /\.kicad_pcb$/.test(location.pathname);
/** The first of the engine's functions the bars need that this build doesn't have. */
export function missing(mod: Engine | undefined, board = isBoard()): string | null {
  const need = ["kicadTestRunAction", ...(board ? ["kicadLayersGetState", "kicadLayersSetActive", "kicadLayersSetVisible"] : ["kicadSheetsGetTree", "kicadSheetsEnter"])] as (keyof Engine)[];
  return need.find((n) => typeof mod?.[n] !== "function") ?? null;
}

const parsed = <T,>(json: string | undefined, list: string): T | null => {
  try {
    const s = JSON.parse(json || "null") as Record<string, unknown> | null;
    return s && Array.isArray(s[list]) && (s[list] as unknown[]).length ? (s as T) : null;
  } catch {
    return null;
  }
};

function mount(canvas: HTMLCanvasElement, mod: Engine, win: Win, around: Around): void {
  const layers = () => parsed<{ active: number; layers: Layer[] }>(mod.kicadLayersGetState?.(), "layers");
  const sheets = () => parsed<{ current: string; sheets: { path: string; name: string; page: string }[] }>(mod.kicadSheetsGetTree?.(), "sheets");
  const kind: Kind = isBoard() ? "pcb" : "sch";
  /** The server decides it too, for somebody who hasn't checked the design out; the address doesn't say so. */
  const locked = () => new URLSearchParams(location.search).get("mode") === "view" || around.locked();
  let readOnly = locked();
  const box = document.getElementById("window-container")!;
  const style = document.createElement("style");
  style.textContent = CSS;
  document.head.append(style);

  /** KiCad hears the keys when nothing of the page has the focus (its canvas can't take it). */
  const backToKicad = () => (document.activeElement as HTMLElement | null)?.blur?.();
  const name = (x: Pick<Tool, "label">) => translated(x.label) || x.label;
  /** Its key: KiCad's, or the second set's. */
  const keyOf = (x: Pick<Tool, "action" | "key">) => keyShown(x.action, x.key);
  const tip = (x: Tool) => (keyOf(x) ? `${name(x)} (${keyOf(x)})` : name(x));

  // ---------------------------------------------------- when they may be used
  const dialogs = new Set<string>();
  /** KiCad's code stands still in a dialog, while it opens a file and while a tool call runs: it mustn't be asked or told anything. */
  const paused = () => dialogs.size > 0 || around.modal() || mod.kicadOpenFileBusy?.() === true;
  const may = () => !paused() && !around.calling();
  let pressed = false;
  /**
   * The bars let everything through while something is dragged in the drawing and under KiCad's windows: a press on what KiCad paints itself
   * (a tree, a table, the 3D view) goes through the window to its canvas, and would meet them on the way. While they can't be used they keep it.
   */
  const gate = () => {
    const over = [...box.querySelectorAll<HTMLElement>(":scope > div.window.toplevel")].filter((w) => w.style.display !== "none" && w.offsetWidth > 0).map((w) => w.getBoundingClientRect());
    const can = may();
    for (const el of [bar, strip, info]) {
      const { through, off } = gateOf(pressed, can, over.some((w) => overlap(w, el.getBoundingClientRect())));
      el.inert = through;
      el.classList.toggle("is1-off", off);
      if (off) el.setAttribute("aria-disabled", "true");
      else el.removeAttribute("aria-disabled");
    }
    if ((pressed || !can) && menu) closeMenu();
    // A dialog's keys aren't the bars'.
    if (paused() && document.activeElement?.closest(".is1-look")) backToKicad();
  };

  // ---------------------------------------------------- one small menu at a time
  let menu: HTMLElement | null = null, closed: () => void = () => undefined;
  const closeMenu = (focus?: HTMLElement) => {
    menu?.remove();
    menu = null;
    closed();
    closed = () => undefined;
    focus?.focus();
  };
  /** `keys`: opened with the keyboard, which then stays there after Escape; else KiCad gets it back. */
  /** `sections`: the same items, under headings side by side. */
  const openMenu = (from: HTMLElement, items: HTMLButtonElement[], up: boolean, keys: boolean, onClose: () => void, sections?: HTMLElement[]) => {
    closeMenu();
    const m = (menu = document.createElement("div"));
    m.className = "is1-look is1-menu";
    m.setAttribute("role", "menu");
    m.append(...(sections ?? items));
    if (sections) m.classList.add("is1-more");
    box.append(m);
    const r = from.getBoundingClientRect();
    m.style.left = `${Math.max(4, Math.min(r.left, innerWidth - m.offsetWidth - 4))}px`;
    m.style.top = up ? `${Math.max(4, r.top - m.offsetHeight - 4)}px` : `${r.bottom + 4}px`;
    if (sections) m.style.maxHeight = `${Math.max(120, innerHeight - r.bottom - 10)}px`; // never below the window: it scrolls
    closed = onClose;
    m.onkeydown = (e) => {
      if (e.ctrlKey || e.metaKey) return; // Ctrl+S, Ctrl+Z …: KiCad's
      const at = items.indexOf(document.activeElement as HTMLButtonElement), to = { ArrowDown: at + 1, ArrowUp: at - 1, Home: 0, End: items.length - 1 }[e.key];
      if (to !== undefined) items[(to + items.length) % items.length]!.focus();
      else if (e.key === "Escape" || e.key === "Tab") closeMenu(keys ? from : undefined), keys || backToKicad();
      else if (e.key !== "Enter" && e.key !== " ") return e.stopPropagation();
      if (e.key !== "Enter" && e.key !== " ") e.preventDefault();
      e.stopPropagation();
    };
    for (const type of ["pointerdown", "mousedown", "mouseup", "wheel"]) m.addEventListener(type, (e) => e.stopPropagation());
    items[0]?.focus();
  };
  addEventListener("pointerdown", (e) => { if (menu && !menu.contains(e.target as Node)) closeMenu(); }, true);
  const item = (html: string, text: string, key: string | undefined, go: () => void) => {
    const b = document.createElement("button");
    b.type = "button";
    b.setAttribute("role", "menuitem");
    b.innerHTML = html;
    b.append(text);
    if (key) b.append(Object.assign(document.createElement("kbd"), { textContent: key }));
    b.onclick = () => { closeMenu(); if (may()) go(); };
    return b;
  };

  // ---------------------------------------------------- the tool bar over the drawing
  const bar = document.createElement("div");
  bar.className = "is1-look is1-tools";
  bar.setAttribute("role", "toolbar");
  interface Slot { g: Tool[]; now: Tool; el: HTMLButtonElement }
  let groups: Slot[] = [];
  let running = SELECT;
  const drawBar = () => {
    bar.setAttribute("aria-label", say("tools"));
    for (const s of groups) {
      const mine = s.g.find((x) => x.action === running);
      if (mine) s.now = mine;
      s.el.innerHTML = svg(s.now.icon);
      s.el.title = s.g.length > 1 ? `${tip(s.now)}\n${say("more")}` : tip(s.now);
      s.el.setAttribute("aria-label", tip(s.now));
      s.el.setAttribute("aria-pressed", String(!!mine));
      if (s.g.length > 1) s.el.setAttribute("aria-haspopup", "menu");
    }
  };
  const run = (x: Tool, slot: Slot) => {
    if (!may()) return;
    slot.now = x;
    mod.kicadTestRunAction!(x.action);
    drawBar();
    backToKicad();
  };
  const openGroup = (s: Slot, keys = false) => {
    if (!may()) return;
    s.el.setAttribute("aria-expanded", "true");
    openMenu(s.el, s.g.map((x) => item(svg(x.icon), name(x), keyOf(x), () => run(x, s))), false, keys, () => s.el.setAttribute("aria-expanded", "false"));
  };
  /** Grid, units, line and router modes, grouping …: what KiCad has as buttons at the sides only. Nothing says which is on: the engine doesn't tell. */
  const moreButton = () => {
    const b = document.createElement("button"), label = say("settings");
    b.type = "button";
    b.tabIndex = -1;
    b.title = label;
    b.innerHTML = svg(SLIDERS);
    b.setAttribute("aria-label", label);
    b.setAttribute("aria-haspopup", "menu");
    const text = (x: More) => (x.own ? x.own[lang()] : name(x));
    const open = (keys: boolean) => {
      if (!may()) return void backToKicad();
      const all: HTMLButtonElement[] = [];
      const sections = moreFor(kind, readOnly).map((s) => {
        const box = document.createElement("div"), title = s.title[lang()];
        box.setAttribute("role", "group");
        box.setAttribute("aria-label", title);
        const entries = s.items.map((x) => item("", text(x), keyOf(x), () => { mod.kicadTestRunAction!(x.action); backToKicad(); }));
        all.push(...entries);
        box.append(Object.assign(document.createElement("h3"), { textContent: title }), ...entries);
        return box;
      });
      const columns = document.createElement("div");
      columns.append(...sections);
      b.setAttribute("aria-expanded", "true");
      openMenu(b, all, false, keys, () => b.setAttribute("aria-expanded", "false"), [columns]);
    };
    b.onclick = (e) => open(!e.detail);
    b.onkeydown = (e) => {
      if (e.ctrlKey || e.metaKey) return; // Ctrl+S, Ctrl+Z …: KiCad's
      const all = [...groups.map((s) => s.el), b], to = { ArrowRight: 0, Home: 0, ArrowLeft: all.length - 2 }[e.key];
      if (to !== undefined) all[to]!.focus(), e.preventDefault();
      else if (e.key === "ArrowDown") open(true), e.preventDefault();
      else if (e.key === "Escape") backToKicad();
      e.stopPropagation();
    };
    return b;
  };
  const build = () => {
    groups = barFor(kind, readOnly).map((g) => ({ g, now: g[0]!, el: document.createElement("button") }));
    bar.replaceChildren(...groups.map((s) => s.el), moreButton());
    groups.forEach(listen);
    drawBar();
  };
  const listen = (s: Slot, i: number) => {
    let held = false, timer: ReturnType<typeof setTimeout> | undefined;
    s.el.type = "button";
    s.el.tabIndex = i ? -1 : 0;
    s.el.addEventListener("pointerdown", (e) => {
      held = false;
      if (e.button === 0 && s.g.length > 1) timer = setTimeout(() => { held = true; openGroup(s); }, HOLD_MS);
    });
    for (const type of ["pointerup", "pointerleave", "pointercancel"]) s.el.addEventListener(type, () => clearTimeout(timer));
    s.el.onclick = (e) => {
      if (!held) run(s.now, s);
      if (e.detail && !may()) backToKicad(); // clicked while off: the keys stay KiCad's
      held = false;
    };
    s.el.oncontextmenu = (e) => { e.preventDefault(); if (s.g.length > 1) openGroup(s); };
    s.el.onkeydown = (e) => {
      if (e.ctrlKey || e.metaKey) return; // Ctrl+S, Ctrl+Z …: KiCad's
      const all = [...bar.querySelectorAll("button")], to = { ArrowRight: i + 1, ArrowLeft: i - 1, Home: 0, End: all.length - 1 }[e.key];
      if (to !== undefined) {
        const next = all[(to + all.length) % all.length]!;
        all.forEach((x) => (x.tabIndex = x === next ? 0 : -1));
        next.focus();
        e.preventDefault();
      } else if (e.key === "ArrowDown" && s.g.length > 1) openGroup(s, true), e.preventDefault();
      else if (e.key === "Escape") backToKicad();
      e.stopPropagation(); // KiCad has a meaning of its own for every letter
    };
  };

  // ---------------------------------------------------- below the drawing: layers or sheets
  const strip = document.createElement("div");
  strip.className = "is1-look is1-strip";
  strip.setAttribute("role", "toolbar");
  const used = new Set<number>();
  const buttons = () => [...strip.querySelectorAll("button")];
  const button = (label: string, html: string, text: string, go: (keys: boolean) => void, stays = false) => {
    const b = document.createElement("button");
    b.type = "button";
    b.title = label;
    b.setAttribute("aria-label", label);
    b.innerHTML = html;
    b.append(text);
    // Clicked: the keys are KiCad's again. Pressed with the keyboard: that stays here.
    b.onclick = (e) => {
      if (!may()) return void (e.detail && backToKicad());
      go(!e.detail);
      if (e.detail && !stays) backToKicad();
    };
    b.onkeydown = (e) => {
      if (e.ctrlKey || e.metaKey) return; // Ctrl+S, Ctrl+Z …: KiCad's
      if (e.key === "ArrowRight" || e.key === "ArrowLeft") {
        const all = buttons();
        all[(all.indexOf(b) + (e.key === "ArrowRight" ? 1 : -1) + all.length) % all.length]!.focus();
        e.preventDefault();
      } else if (e.key === "Escape") backToKicad();
      e.stopPropagation();
    };
    return b;
  };
  const swatch = (l: Layer) => { const i = document.createElement("i"); i.style.background = l.color; return i.outerHTML; };
  const cellOf = (on: boolean, ...of: HTMLElement[]) => { const c = document.createElement("span"); if (on) c.dataset.on = ""; c.append(...of); return c; };
  let shown = "";
  /** Drawn anew only when something is different; the focus stays at its place. */
  const fill = (state: unknown, label: string, cells: () => HTMLElement[]) => {
    const now = JSON.stringify(state) + lang();
    if (now === shown) return;
    shown = now;
    const at = buttons().indexOf(document.activeElement as HTMLButtonElement), scrolled = strip.scrollLeft;
    strip.setAttribute("aria-label", label);
    strip.replaceChildren(...cells());
    strip.scrollLeft = scrolled;
    if (at >= 0) buttons()[at]?.focus();
    strip.querySelector("[data-on]")?.scrollIntoView({ block: "nearest", inline: "nearest" });
  };
  const work = (l: Layer) => void mod.kicadLayersSetActive!(l.id);
  const drawLayers = () => {
    const s = layers();
    if (!s) return;
    if (s.active >= 0) used.add(s.active);
    fill(s, say("layers"), () => {
      const { tabs, more } = layerTabs(s.layers, s.active, used);
      const cells = tabs.map((l) => {
        const on = l.id === s.active;
        const go = button(say(on ? "activeLayer" : "makeActive", { name: l.name }), swatch(l), l.name, () => work(l));
        go.setAttribute("aria-pressed", String(on));
        const eye = button(say(l.visible ? "hide" : "show", { name: l.name }), svg(l.visible ? EYE : EYE_OFF), "", () => mod.kicadLayersSetVisible!(l.id, !l.visible));
        eye.className = "eye";
        const cell = cellOf(on, go, eye);
        if (!l.visible) cell.dataset.hidden = "";
        return cell;
      });
      if (more.length) {
        const b = button(say("otherLayers", { n: more.length }), "", `+${more.length}`, (keys) => {
          b.setAttribute("aria-expanded", "true");
          openMenu(b, more.map((l) => item(swatch(l), l.name, undefined, () => { work(l); backToKicad(); })), true, keys, () => b.setAttribute("aria-expanded", "false"));
        }, true);
        b.setAttribute("aria-haspopup", "menu");
        cells.push(cellOf(false, b));
      }
      return cells;
    });
  };
  const drawSheets = () => {
    const s = sheets();
    if (!s) return;
    fill(s, say("sheets"), () => s.sheets.map((x) => {
      const on = x.path === s.current, label = x.page ? `${x.page}  ${x.name || "/"}` : x.name || "/";
      const b = button(label, svg(I.sheet), label, () => void mod.kicadSheetsEnter!(x.path));
      b.setAttribute("aria-pressed", String(on));
      return cellOf(on, b);
    }));
  };
  const drawStrip = kind === "pcb" ? drawLayers : drawSheets;

  // ---------------------------------------------------- Properties with nothing selected: the board in short, not an empty panel
  const info = document.createElement("section");
  info.className = "is1-look is1-info";
  let said = "";
  const status = (): BoardStatus | null => { try { return JSON.parse(mod.kicadBoardStatus?.() || "null") as BoardStatus | null; } catch { return null; } };
  const drawInfo = () => {
    const wx = win.wxElementRegistry?.elements;
    const grid = [...(wx?.values() ?? [])].find((e) => e.typeName === "wxPropertyGrid" && e.visible && e.width > 100);
    const selected = parsed<{ uuids: string[] }>(mod.kicadCollabGetSelectionFull?.(), "uuids");
    const base = document.getElementById("canvas")!.getBoundingClientRect();
    info.style.display = grid && !selected ? "" : "none";
    if (!grid || selected) return;
    Object.assign(info.style, { left: `${base.left + grid.screenX}px`, top: `${base.top + grid.screenY}px`, width: `${grid.width}px`, height: `${grid.height}px` });
    const s = kind === "pcb" ? status() : null;
    const facts = kind === "pcb" ? boardFacts(s, layers()?.layers.filter((l) => l.copper).length ?? 0) : ([["sheets", sheets()?.sheets.length ?? 1]] as [keyof typeof WORDS, number][]);
    const now = JSON.stringify([facts, s?.outlineClosed, lang()]);
    if (now === said) return;
    said = now;
    const el = (tag: string, text: string) => Object.assign(document.createElement(tag), { textContent: text }), list = document.createElement("dl");
    for (const [k, n] of facts) list.append(el("dt", say(k)), el("dd", n.toLocaleString(lang())));
    info.setAttribute("aria-label", say(kind === "pcb" ? "board" : "schematic"));
    info.replaceChildren(el("h2", say(kind === "pcb" ? "board" : "schematic")), list, ...(kind === "pcb" && s?.outlineClosed === false ? [el("p", say("noOutline"))] : []), el("p", say(readOnly ? "pickView" : kind === "pcb" ? "pick" : "pickSch")));
  };

  // KiCad pushes the layers after a change from here; a change by key or in its own panel is only an action or a click.
  const key = kind === "pcb" ? "onLayersState" : "onSheetsState", had = win.kicadCollab?.[key] as ((j: string) => void) | undefined;
  win.kicadCollab = { ...win.kicadCollab, [key]: (j: string) => { had?.(j); drawStrip(); } };
  around.onSelection(() => again());
  let soon: ReturnType<typeof setTimeout> | undefined;
  const again = () => {
    clearTimeout(soon);
    soon = setTimeout(() => {
      if (paused()) return again();
      gate();
      noticeBar();
      stand(); // the round button comes later, and can be dragged
      if (locked() !== readOnly) (readOnly = !readOnly), build();
      drawStrip();
      drawInfo();
    }, 120);
  };
  addEventListener("pcbjam:editor-event", (e) => {
    const d = (e as CustomEvent<{ type?: string; name?: string; ptr?: string; modal?: boolean }>).detail;
    if (d?.type === "dialogShown" && d.ptr && d.modal !== false) dialogs.add(d.ptr), gate();
    if (d?.type === "dialogClosed" && d.ptr && dialogs.delete(d.ptr)) gate(), again();
    if (d?.type !== "action" || !d.name) return;
    again();
    const next = groups.some((s) => s.g.some((x) => x.action === d.name && !x.once)) ? d.name : BACK.test(d.name) ? SELECT : running;
    if (next !== running) (running = next), (begun = false), drawBar();
  });
  // Escape isn't an action of KiCad's: it ends what was begun with a click, or, when nothing was, the tool.
  let begun = false;
  window.addEventListener("pointerdown", (e: PointerEvent) => { if (e.button === 0 && !(e.target as Element | null)?.closest?.(".is1-look")) (begun = pressed = true), gate(); }, true);
  // Let go over a bar, the drag still ends in the drawing: the bar isn't there for it. KiCad hears the end first.
  const letGo = () => { if (pressed) setTimeout(() => { pressed = false; gate(); }, 0); };
  for (const type of ["pointerup", "pointercancel"]) window.addEventListener(type, letGo, true);
  // The window's own only: a field of Properties loses the focus right after the press that begins a drag.
  window.addEventListener("blur", (e) => { if (e.target === window) letGo(); });
  // An end nobody heard (let go outside the window): the next move has no button down.
  window.addEventListener("pointermove", (e: PointerEvent) => { if (!e.buttons) letGo(); }, true);
  window.addEventListener("keydown", (e: KeyboardEvent) => {
    if (e.key !== "Escape" || dialogs.size || menu) return;
    if (!begun && running !== SELECT) (running = SELECT), drawBar();
    begun = false;
  }, true);
  addEventListener("pointerup", again, true);
  addEventListener("keyup", again, true);
  onLanguageChange(() => { drawBar(); drawStrip(); drawInfo(); });

  /** KiCad gives the notice bar's close button all the room that is left, a white box half the bar wide: only the sign, at the end. */
  const noticeBar = () => {
    for (const b of document.querySelectorAll<HTMLElement>("#main-window button.wx-dom-control[data-wx-icon-only]")) b.classList.toggle("is1-wide", b.offsetWidth > 100);
  };

  // ---------------------------------------------------- both stay at the drawing
  const stand = () => {
    const r = canvas.getBoundingClientRect();
    if (!r.width || bar.style.display === "none") return;
    // Its own width: over several rows where the drawing is narrower, and not under the session menu's button.
    const full = [...bar.children].reduce((w, b) => w + (b as HTMLElement).offsetWidth + 1, 7), at = barAt(r, full, document.querySelector('[data-testid="overlay-menu-fab"]')?.getBoundingClientRect());
    Object.assign(bar.style, { left: `${at.x}px`, top: `${at.y}px`, width: `${at.width}px` });
  };
  const place = () => {
    const r = canvas.getBoundingClientRect(), there = canvas.style.display !== "none" && r.width > 0;
    bar.style.display = there ? "" : "none";
    // A read-only window has no room below the drawing (and its own list of layers): out of sight is out of the keyboard's way, too.
    strip.style.display = there && r.bottom + STRIP <= innerHeight + 1 ? "" : "none";
    if (!there) return;
    stand();
    gate();
    again(); // the panel beside it can have moved, too
    Object.assign(strip.style, { left: `${r.left}px`, top: `${r.bottom}px`, width: `${r.width}px`, height: `${kind === "pcb" ? STRIP : STRIP + 5}px` }); // KiCad gives its message row a little more
  };
  const windows = new MutationObserver(gate);
  const watch = (n: Node) => { if (n instanceof HTMLElement && n.classList.contains("window")) windows.observe(n, { attributes: true, attributeFilter: ["style"] }); };
  box.childNodes.forEach(watch);
  new MutationObserver((all) => { all.forEach((m) => m.addedNodes.forEach(watch)); gate(); }).observe(box, { childList: true });
  // What nobody announces: a tool call or a file being opened.
  let was = true;
  setInterval(() => { const now = may(); if (now !== was) (was = now), gate(), now && again(); }, 250);
  new MutationObserver(place).observe(canvas, { attributes: true, attributeFilter: ["style"] });
  addEventListener("resize", () => requestAnimationFrame(place));
  // A press on them isn't KiCad's.
  for (const el of [bar, strip, info]) for (const type of ["pointerdown", "mousedown", "mouseup", "dblclick", "wheel"]) el.addEventListener(type, (e) => e.stopPropagation());
  box.append(bar, strip, info);
  build();
  place(); // and asks for the rest
}
