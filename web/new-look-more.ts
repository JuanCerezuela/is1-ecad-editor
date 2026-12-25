// iS1 ECAD Editor: what the button at the right end of the new interface's tool bar opens (new-look.ts): the commands KiCad's own interface has only
// as buttons at the sides, which aren't there. Copied to web/standalone/src/lib/is1-new-look-more.ts by scripts/is1-ecad/rebrand.py.
// new-look-reach.test.ts fails when one of KiCad's menus' or toolbars' commands can be reached nowhere: it belongs into a menu, a bar or here.
// Which of them is switched on isn't known to the page, so no tick says so.
import type { Kind } from "./is1-new-look-tools";

type Said = Record<"en" | "de" | "es", string>;
/** `label`: KiCad's own name of it (its catalogs have it in every language). `own`: our words, where KiCad has the same name for several. `view`: also in a read-only window. */
export interface More { action: string; label: string; own?: Said; key?: string; view?: true }
export interface Section { title: Said; items: More[] }

const C = "common.Control.", I = "common.Interactive.", P = "pcbnew.", S = "eeschema.";
const see = (action: string, label: string, key?: string): More => ({ action, label, ...(key ? { key } : {}), view: true });
const lines = (editor: string, label: string): More[] => [
  { action: `${editor}EditorControl.lineModeFree`, label, own: { en: "At any angle", de: "In jedem Winkel", es: "En cualquier ángulo" } },
  { action: `${editor}EditorControl.lineModeOrthonal`, label, own: { en: "Horizontal and vertical only", de: "Nur waagrecht und senkrecht", es: "Solo horizontal y vertical" } },
  { action: `${editor}EditorControl.lineMode45`, label, own: { en: "Horizontal, vertical and 45°", de: "Waagrecht, senkrecht und 45°", es: "Horizontal, vertical y 45°" } },
];
const GRID: Section = { title: { en: "Grid", de: "Raster", es: "Rejilla" }, items: [see(`${C}toggleGrid`, "Show Grid"), see(`${C}toggleGridOverrides`, "Grid Overrides", "Ctrl+Shift+G"), see(`${C}editGrids`, "Edit Grids...")] };
const UNITS: Section = { title: { en: "Units", de: "Einheiten", es: "Unidades" }, items: [see(`${C}metricUnits`, "Millimeters"), see(`${C}imperialUnits`, "Inches"), see(`${C}mils`, "Mils")] };
const CROSS: Section = { title: { en: "Crosshairs", de: "Fadenkreuz", es: "Cursor en cruz" }, items: [see(`${C}cursorSmallCrosshairs`, "Small crosshairs"), see(`${C}cursorFullCrosshairs`, "Full-Window Crosshairs"), see(`${C}cursor45Crosshairs`, "45 Degree Crosshairs")] };
const SELECT: Section = { title: { en: "Select with", de: "Auswählen mit", es: "Seleccionar con" }, items: [see(`${I}selectSetRect`, "Rectangle"), see(`${I}selectSetLasso`, "Lasso")] };
const LINES: Said = { en: "Lines", de: "Linien", es: "Líneas" }, EDIT: Said = { en: "Edit", de: "Bearbeiten", es: "Editar" };
const GROUP: More[] = [{ action: `${I}group`, label: "Group Items" }, { action: `${I}ungroup`, label: "Ungroup Items" }];

export const MORE: Record<Kind, Section[]> = {
  pcb: [
    GRID, { ...UNITS, items: [...UNITS.items, see(`${C}togglePolarCoords`, "Polar Coordinates")] }, CROSS,
    { title: { en: "Connections", de: "Verbindungen", es: "Conexiones" }, items: [see(`${P}Control.showRatsnest`, "Show Ratsnest"), see(`${P}Control.ratsnestLineMode`, "Curved Ratsnest Lines"), see(`${P}Control.localRatsnestTool`, "Local Ratsnest"), see(`${P}EditorControl.toggleNetHighlight`, "Toggle Net Highlight", "Alt+`")] },
    SELECT,
    { title: LINES, items: lines(P, "Line Modes") },
    { title: { en: "Routing", de: "Routen", es: "Trazado" }, items: [{ action: `${P}InteractiveRouter.HighlightMode`, label: "Router Highlight Mode" }, { action: `${P}InteractiveRouter.ShoveMode`, label: "Router Shove Mode" }, { action: `${P}InteractiveRouter.WalkaroundMode`, label: "Router Walkaround Mode" }, { action: `${P}EditorControl.autoTrackWidth`, label: "Automatically select track width" }] },
    { title: { en: "Arcs", de: "Bögen", es: "Arcos" }, items: [{ action: `${P}PointEditor.arcKeepCenter`, label: "Keep Arc Center, Adjust Radius" }, { action: `${P}PointEditor.arcKeepEndpoint`, label: "Keep Arc Endpoints or Direction of Starting Point" }, { action: `${P}PointEditor.arcKeepRadius`, label: "Keep Arc Radius and Center, adjust angle" }] },
    { title: EDIT, items: [{ action: `${P}InteractiveEdit.mirrorHoriontally`, label: "Mirror Horizontally" }, { action: `${P}InteractiveEdit.mirrorVertically`, label: "Mirror Vertically" }, ...GROUP, { action: `${P}EditorControl.lock`, label: "Lock" }, { action: `${P}EditorControl.unlock`, label: "Unlock" }] },
  ],
  sch: [
    GRID, UNITS, CROSS, SELECT,
    { title: LINES, items: lines(S, "Line Mode for Wires and Buses") },
    { title: EDIT, items: [{ action: `${S}InteractiveEdit.rotateCW`, label: "Rotate Clockwise", key: "Shift+R" }, ...GROUP, { action: `${S}EditorControl.annotateAutomatically`, label: "Annotate Automatically" }, { action: `${C}showFootprintEditor`, label: "Footprint Editor" }] },
  ],
};
/** A read-only window's has only what shows something. */
export const moreFor = (kind: Kind, readOnly: boolean): Section[] => (readOnly ? MORE[kind].map((s) => ({ ...s, items: s.items.filter((x) => x.view) })).filter((s) => s.items.length) : MORE[kind]);
