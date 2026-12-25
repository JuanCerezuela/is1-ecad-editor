// iS1 ECAD Editor: the second key set, beside KiCad's own (CHANGES-IS1-ECAD.md 119). Copied to web/standalone/src/lib/is1-key-set.ts by
// scripts/is1-ecad/rebrand.py; its file is written before KiCad starts (user-settings.ts). The page's command palette shows the same keys
// (web/src/pages/ecadKeySet.ts, compared by key-set.test.ts).
//
// On with ?keys=second in the editor's address (the PDM page adds it when the user chose it); without it nothing here does anything, and KiCad has
// its own keys. For people who know other editors: Space turns, L changes the side, Q the units, G the grid, 2 sets a via while routing.
// - A command that gets a new key keeps KiCad's own as its second one wherever that is still free, so both habits work.
// - A command whose key another one needs gets a key of its own again. No key is given to two commands of one editor, but as KiCad does it itself:
//   a key of a running tool (the router) goes before the same key of the editor.
// - None that a browser keeps for itself (Ctrl+W, Ctrl+T, Ctrl+N, F11 …).
// - On a Mac Option with a letter is another character: the commands that have such a key here have none there.
// - Space turns, but not while something is drawn on the board: there people expect the line's corner to change, and KiCad would turn the part that
//   happens to lie under the pointer (`Drawing`).
// KiCad keeps keys in user.hotkeys: a line per command with its name, its key and its second key. Commands that aren't in it have KiCad's keys.

/** Key and second key, as KiCad writes them ("": none). */
export type Keys = readonly [string, string];
const BOARD = "pcbnew.", SCH = "eeschema.";
/** Only what differs from KiCad's. */
export const KEY_SET: Readonly<Record<string, Keys>> = {
  // both editors
  "common.Control.toggleUnits": ["Q", "Ctrl+U"],
  "common.Control.gridNext": ["G", "N"],
  "common.Control.highContrastModeCycle": ["Shift+S", "H"],
  "common.Interactive.measureTool": ["Ctrl+M", "Ctrl+Shift+M"],
  "common.Interactive.findAndReplace": ["Ctrl+H", "Ctrl+Alt+F"],
  "common.Control.resetLocalCoords": ["Alt+R", ""],
  "common.Control.magneticSnapToggle": ["Shift+E", ""],
  // the board
  [`${BOARD}InteractiveEdit.rotateCcw`]: ["Space", "R"],
  [`${BOARD}InteractiveEdit.flip`]: ["L", "F"],
  [`${BOARD}EditorControl.toggleLock`]: ["Shift+L", ""],
  [`${BOARD}EditorControl.clearHighlight`]: ["Shift+C", "~"],
  [`${BOARD}InteractiveDrawing.zoneCutout`]: ["Alt+C", ""],
  [`${BOARD}Control.layerAlphaDec`]: ["[", "{"],
  [`${BOARD}Control.layerAlphaInc`]: ["]", "}"],
  [`${BOARD}InteractiveMove.moveIndividually`]: ["Alt+M", ""],
  [`${BOARD}InteractiveRouter.DragFreeAngle`]: ["Shift+G", ""],
  [`${BOARD}InteractiveRouter.RouteSelectedFromEnd`]: ["Alt+X", ""],
  // while routing
  [`${BOARD}InteractiveRouter.SwitchPosture`]: ["Space", "/"],
  [`${BOARD}InteractiveRouter.PlaceVia`]: ["2", "V"],
  [`${BOARD}InteractiveRouter.CustomTrackViaSize`]: ["Shift+Q", ""],
  // the schematic
  [`${SCH}InteractiveEdit.rotateCCW`]: ["Space", "R"],
  [`${SCH}InteractiveMove.drag`]: ["Shift+G", ""],
  [`${SCH}InteractiveDrawing.placeNoConnect`]: ["Shift+Q", ""],
  [`${SCH}EditorTool.showHierarchy`]: ["Ctrl+Shift+H", ""],
  [`${SCH}EditorControl.clearHighlight`]: ["Shift+C", "~"],
};

/** The set on this computer. */
export const keySetFor = (mac: boolean): Readonly<Record<string, Keys>> => (mac ? Object.fromEntries(Object.entries(KEY_SET).map(([k, v]) => [k, v[0].startsWith("Alt+") ? (["", ""] as const) : v])) : KEY_SET);
const onMac = () => typeof navigator !== "undefined" && /^(Mac|iP)/.test(navigator.platform ?? "");
/** The PDM page looks for it: an editor from before this has no second set, and then there is nothing to switch. */
(globalThis as { is1KeySet?: boolean }).is1KeySet = true;

export const keySetOn = (search: string): boolean => new URLSearchParams(search).get("keys") === "second";
const here = () => (typeof location === "undefined" ? "" : location.search);

/** Commands of the same editor, or of both, can't share a key. */
const meet = (a: string, b: string) => {
  const x = a.split(".")[0]!, y = b.split(".")[0]!;
  return x === y || x === "common" || y === "common";
};
/**
 * The set beside the user's own keys: theirs win. A key they gave to something else is taken from the set's command, which keeps its other one.
 * With none left its line stays, empty: without a line KiCad would give it its own key again.
 */
export function withoutClashes(set: Readonly<Record<string, Keys>>, own: Readonly<Record<string, Keys>>): Record<string, Keys> {
  const out: Record<string, Keys> = {};
  for (const [action, keys] of Object.entries(set)) {
    const free = keys.filter((k) => k && !Object.entries(own).some(([other, theirs]) => other !== action && meet(action, other) && theirs.includes(k)));
    out[action] = [free[0] ?? "", free[1] ?? ""];
  }
  return out;
}

export const hotkeysText = (keys: Readonly<Record<string, Keys>>): string => Object.entries(keys).map(([action, [a, b]]) => `${action}\t${a}\t${b}\n`).join("");

let shown: Readonly<Record<string, Keys>> = {};
/** The key to show for a command of the new interface's bars: the set's where it is on, else KiCad's. */
export const keyShown = (action: string, kicads: string | undefined): string | undefined => (Object.hasOwn(shown, action) ? shown[action]![0] || undefined : kicads);

type Fs = { mkdirTree(p: string): void; writeFile(p: string, d: string): void };
/** Before KiCad starts, and before the user's own keys go over it; `own`: those (name → key and second key). */
export function keySetPreRun(fs: Fs, dir: string, own: Readonly<Record<string, Keys>> = {}, search = here()): void {
  if (!keySetOn(search)) return;
  shown = withoutClashes(keySetFor(onMac()), own);
  fs.mkdirTree(dir);
  fs.writeFile(`${dir}/user.hotkeys`, hotkeysText(shown));
  spaceWhileDrawing();
}

// ---- Space while something is drawn on the board

const DRAWS = /^pcbnew\.InteractiveDrawing\.(line|graphicPolygon|zone|ruleArea|zoneCutout|similarZone|leader)$/;
/** Tools without a corner to change: Space does nothing then. */
const PUTS = /^(pcbnew\.InteractiveDrawing\.(rectangle|circle|arc|bezier|textbox|drawTable|via|placePoint|\w+Dimension)|common\.Interactive\.(measureTool|deleteTool))$/;
/**
 * What begins something else: only commands that really take over (AF_ACTIVATE in KiCad's source). Its dialogs, its dragging over nothing and the keys 1 to
 * 4 of the length tuner don't, and the drawing goes on. Anything not known leaves the tool as it is: a Space that does nothing is no harm, one that turns
 * a part is.
 */
const ENDS = /selectionTool|selectionActivate|^pcbnew\.(InteractiveRouter\.(SingleTrack|DiffPair|RouteSelected|RouteSelectedFromEnd|Autoroute|SelectLayerPair)$|LengthTuner\.Tune|InteractiveMove\.|InteractivePlacement|InteractiveDrawing\.(text|place\w+|barcode|setAnchor)$)|placeFootprint/;
/** Which drawing tool runs, by what KiCad says it does and what is pressed: it can't be asked. */
export class Drawing {
  private tool: "line" | "other" | null = null;
  private begun = false;
  action(name: string): void {
    const to = DRAWS.test(name) ? "line" : PUTS.test(name) ? "other" : ENDS.test(name) ? null : undefined;
    // Begun with it: started by a key or from our bar, KiCad takes the pointer's place as the first corner (PrimeTool), and the first Escape only takes
    // that back. From a menu it doesn't, and Space does nothing then until one Escape more.
    if (to !== undefined) (this.tool = to), (this.begun = !!to);
    if (/^common\.Control\.cursor(Dbl)?Click$/.test(name)) this.press(); // Enter sets a corner, too
  }
  /** A press in the drawing. */
  press(): void {
    this.begun = true;
  }
  /** Ends what was begun, or, when nothing was, the tool. */
  escape(): void {
    if (!this.begun) this.tool = null;
    this.begun = false;
  }
  /** `selected`: something is; then no drawing tool runs (they let go of everything first), or it is what is being placed. */
  space(selected: boolean): "turns" | "corner" | "nothing" {
    return !this.tool || selected ? "turns" : this.tool === "line" ? "corner" : "nothing";
  }
}
type Engine = { kicadTestRunAction?: (a: string) => unknown; kicadCollabGetSelectionFull?: () => string; kicadOpenFileBusy?: () => boolean };
function spaceWhileDrawing(): void {
  if (typeof document === "undefined" || typeof addEventListener !== "function") return;
  const d = new Drawing(), engine = () => (globalThis as { Module?: Engine }).Module;
  const selected = (): boolean => {
    try {
      const v = JSON.parse(engine()?.kicadCollabGetSelectionFull?.() || "[]") as unknown[] | { uuids?: unknown[] };
      return (Array.isArray(v) ? v : (v.uuids ?? [])).length > 0;
    } catch {
      return false;
    }
  };
  /** The key is somebody else's: a field, a button, a menu, a dialog. */
  const elsewhere = () =>
    !!document.activeElement?.closest("input,textarea,select,button,[contenteditable],[role=menu]") || !!document.querySelector(".wx-menu-popup") || [...document.querySelectorAll<HTMLElement>("div.window.toplevel")].some((w) => w.offsetWidth > 0);
  addEventListener("pcbjam:editor-event", (e) => {
    const x = (e as CustomEvent<{ type?: string; name?: string }>).detail;
    if (x?.type === "action" && x.name) d.action(x.name);
  });
  window.addEventListener("pointerdown", (e: PointerEvent) => { if (e.button === 0 && e.target instanceof HTMLCanvasElement) d.press(); }, true);
  // Before KiCad's own listeners, which come with the engine.
  window.addEventListener("keydown", (e: KeyboardEvent) => {
    if (e.key === "Escape") return elsewhere() ? undefined : d.escape();
    if (e.key !== " " || e.ctrlKey || e.metaKey || e.altKey || e.shiftKey || elsewhere()) return;
    const does = d.space(selected());
    if (does === "turns") return;
    e.preventDefault(); // and no character comes of it either
    e.stopImmediatePropagation();
    if (does === "corner" && !e.repeat && engine()?.kicadOpenFileBusy?.() !== true) engine()?.kicadTestRunAction?.("pcbnew.EditorControl.lineModeNext"); // KiCad's Shift+Space
  }, true);
}
