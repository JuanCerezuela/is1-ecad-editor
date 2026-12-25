// iS1 ECAD Editor: what the new interface's tool bar offers (new-look.ts). Copied to web/standalone/src/lib/is1-new-look-tools.ts by
// scripts/is1-ecad/rebrand.py. new-look.test.ts compares names and keys with KiCad's own list (web/src/pages/ecadKicadActions.ts).
export type Kind = "pcb" | "sch";
/** `label`: KiCad's own name of it (its catalogs have it in every language). `key`: KiCad's default key. `view`: also in a read-only window. `once`: done at once, never "the running tool". */
export interface Tool { action: string; label: string; key?: string; icon: string; view?: true; once?: true }
export type Group = Tool[];

/** Our own line icons, 18 x 18. */
export const I = {
  select: "M4 3l10 5.2-4.2 1.4L8 14z",
  net: "M4.5 13.5h3l4-9h2M3 13.5a1.5 1.5 0 1 0 3 0 1.5 1.5 0 1 0-3 0M12.5 4.5a1.5 1.5 0 1 0 3 0 1.5 1.5 0 1 0-3 0",
  measure: "M2.5 12L12 2.5 15.5 6 6 15.5zM6 8.5l1.6 1.6M8.6 6l1.6 1.6",
  move: "M9 2v14M2 9h14M9 2L7 4M9 2l2 2M9 16l-2-2M9 16l2-2M2 9l2-2M2 9l2 2M16 9l-2-2M16 9l-2 2",
  turn: "M14 9a5 5 0 1 1-2-4M12.5 1.8V5H9.3",
  turnBack: "M4 9a5 5 0 1 0 2-4M5.5 1.8V5h3.2",
  flip: "M9 2v14M7 5L2 13h5zM11 5l5 8h-5z",
  align: "M3 2v14M6 4h9v4H6zM6 10h6v4H6z",
  alignTop: "M2 3h14M4 6v9h4V6zM10 6v6h4V6z",
  spread: "M2 3v12M16 3v12M6 5h2v8H6zM10 5h2v8h-2z",
  part: "M5 4h8v10H5zM2 6.5h3M2 11.5h3M13 6.5h3M13 11.5h3",
  symbol: "M5 3l8 6-8 6zM1.5 6H5M1.5 12H5M13 9h3.5",
  power: "M9 15V7M4 7h10M6 4.5h6",
  track: "M4.5 14h2.6l5-5V4.5M2.5 14a1.7 1.7 0 1 0 3.4 0 1.7 1.7 0 1 0-3.4 0M10.4 3a1.7 1.7 0 1 0 3.4 0 1.7 1.7 0 1 0-3.4 0",
  pair: "M2 12h5l5-6V2M2 16h7l7-8V2",
  tune: "M2 9h2V4h3v10h3V4h3v5h3",
  via: "M3 9a6 6 0 1 0 12 0A6 6 0 1 0 3 9M6.6 9a2.4 2.4 0 1 0 4.8 0 2.4 2.4 0 1 0-4.8 0",
  zone: "M3 4l11-1.5L15.5 13 8 15.5 3.5 11zM5 10l5-6M7.5 13l6-8",
  cutout: "M3 3h12v12H3zM7 7h4v4H7z",
  keepout: "M3 9a6 6 0 1 0 12 0A6 6 0 1 0 3 9M5 13L13 5",
  text: "M4 4.5V3h10v1.5M9 3v12M7 15h4",
  textbox: "M2.5 3h13v12h-13zM6 6.5h6M9 6.5v5",
  line: "M3 15L15 3",
  arc: "M3 15A12 12 0 0 1 15 3",
  rect: "M3 5h12v8H3z",
  circle: "M3 9a6 6 0 1 0 12 0A6 6 0 1 0 3 9",
  polygon: "M9 2.5L15.5 7 13 15H5L2.5 7z",
  table: "M2.5 4h13v10h-13zM2.5 9h13M7 4v10M11.5 4v10",
  dimension: "M3 4v10M15 4v10M3 9h12M3 9l2-2M3 9l2 2M15 9l-2-2M15 9l-2 2",
  leader: "M3 15l6-8h6M3 15l.6-3M3 15l3-1",
  wire: "M2 13h6V5h8",
  bus: "M2 12h6V4h8M2 15h9V7h5",
  entry: "M4 2v14M4 12L13 5h3",
  label: "M2.5 6h9l4 3-4 3h-9z",
  sheet: "M3 3h12v12H3zM3 6h12M3 10h3M12 12h3",
  noconnect: "M4 4l10 10M14 4L4 14",
  junction: "M2 9h14M9 9v7M7.2 9a1.8 1.8 0 1 0 3.6 0 1.8 1.8 0 1 0-3.6 0",
  fit: "M2 6V2h4M12 2h4v4M16 12v4h-4M6 16H2v-4M6 6h6v6H6z",
  zoomin: "M2.5 7.5a5 5 0 1 0 10 0 5 5 0 1 0-10 0M11.2 11.2L16 16M5 7.5h5M7.5 5v5",
  zoomout: "M2.5 7.5a5 5 0 1 0 10 0 5 5 0 1 0-10 0M11.2 11.2L16 16M5 7.5h5",
} as const;

type Flag = "view" | "once";
const t = (action: string, label: string, icon: keyof typeof I, key = "", ...flags: Flag[]): Tool => ({
  action, label, icon: I[icon], ...(key ? { key } : {}), ...(flags.includes("view") ? { view: true as const } : {}), ...(flags.includes("once") ? { once: true as const } : {}),
});
const P = "pcbnew.", S = "eeschema.", D = `${P}InteractiveDrawing.`, SD = `${S}InteractiveDrawing.`, SW = `${S}InteractiveDrawingLineWireBus.`;

const SELECT: Group = [t("common.InteractiveSelection.selectionTool", "Select item(s)", "select", "", "view")];
/** Instead of placing, in a read-only window. */
export const VIEW: Group[] = [
  [t("common.Control.zoomFitScreen", "Zoom to Fit", "fit", "Home", "view", "once"), t("common.Control.zoomFitObjects", "Zoom to All Objects", "fit", "Ctrl+Home", "view", "once")],
  [t("common.Control.zoomInCenter", "Zoom In", "zoomin", "", "view", "once")],
  [t("common.Control.zoomOutCenter", "Zoom Out", "zoomout", "", "view", "once")],
];
export const BARS: Record<Kind, Group[]> = {
  pcb: [
    SELECT,
    [t(`${P}InteractiveMove.move`, "Move", "move", "M"), t(`${P}InteractiveEdit.rotateCcw`, "Rotate Counterclockwise", "turnBack", "R", "once"), t(`${P}InteractiveEdit.rotateCw`, "Rotate Clockwise", "turn", "Shift+R", "once"), t(`${P}InteractiveEdit.flip`, "Change Side / Flip", "flip", "F", "once")],
    [t(`${P}AlignAndDistribute.alignLeft`, "Align to Left", "align", "", "once"), t(`${P}AlignAndDistribute.alignRight`, "Align to Right", "align", "", "once"), t(`${P}AlignAndDistribute.alignTop`, "Align to Top", "alignTop", "", "once"), t(`${P}AlignAndDistribute.alignBottom`, "Align to Bottom", "alignTop", "", "once"), t(`${P}AlignAndDistribute.distributeHorizontallyGaps`, "Distribute Horizontally with Even Gaps", "spread", "", "once"), t(`${P}AlignAndDistribute.distributeVerticallyGaps`, "Distribute Vertically with Even Gaps", "spread", "", "once")],
    [t(`${P}EditorControl.placeFootprint`, "Place Footprints", "part", "A")],
    [t(`${P}InteractiveRouter.SingleTrack`, "Route Single Track", "track", "X"), t(`${P}InteractiveRouter.DiffPair`, "Route Differential Pair", "pair", "6")],
    [t(`${P}LengthTuner.TuneSingleTrack`, "Tune Length of a Single Track", "tune", "7"), t(`${P}LengthTuner.TuneDiffPair`, "Tune Length of a Differential Pair", "tune", "8"), t(`${P}LengthTuner.TuneDiffPairSkew`, "Tune Skew of a Differential Pair", "tune", "9")],
    [t(`${D}via`, "Place Vias", "via", "Ctrl+Shift+X")],
    [t(`${D}zone`, "Draw Filled Zones", "zone", "Ctrl+Shift+Z"), t(`${D}zoneCutout`, "Add a Zone Cutout", "cutout", "Shift+C"), t(`${D}ruleArea`, "Draw Rule Areas", "keepout", "Ctrl+Shift+K"), t(`${P}ZoneFiller.zoneFillAll`, "Fill All Zones", "zone", "B", "once")],
    [t(`${D}orthogonalDimension`, "Draw Orthogonal Dimensions", "dimension", "Ctrl+Shift+H"), t(`${D}alignedDimension`, "Draw Aligned Dimensions", "dimension"), t(`${D}radialDimension`, "Draw Radial Dimensions", "circle"), t(`${D}leader`, "Draw Leaders", "leader")],
    [t(`${D}text`, "Draw Text", "text", "Ctrl+Shift+T"), t(`${D}textbox`, "Draw Text Boxes", "textbox")],
    [t(`${D}line`, "Draw Lines", "line", "Ctrl+Shift+L"), t(`${D}arc`, "Draw Arcs", "arc", "Ctrl+Shift+A"), t(`${D}rectangle`, "Draw Rectangles", "rect"), t(`${D}circle`, "Draw Circles", "circle", "Ctrl+Shift+C"), t(`${D}graphicPolygon`, "Draw Polygons", "polygon", "Ctrl+Shift+P")],
    [t("common.Interactive.measureTool", "Measure Tool", "measure", "Ctrl+Shift+M", "view")],
  ],
  sch: [
    SELECT,
    [t(`${S}InteractiveMove.move`, "Move", "move", "M"), t(`${S}InteractiveMove.drag`, "Drag", "move", "G"), t(`${S}InteractiveEdit.rotateCCW`, "Rotate Counterclockwise", "turnBack", "R", "once"), t(`${S}InteractiveEdit.mirrorH`, "Mirror Horizontally", "flip", "X", "once"), t(`${S}InteractiveEdit.mirrorV`, "Mirror Vertically", "flip", "Y", "once")],
    [t(`${S}Align.alignLeft`, "Align to Left", "align", "", "once"), t(`${S}Align.alignRight`, "Align to Right", "align", "", "once"), t(`${S}Align.alignTop`, "Align to Top", "alignTop", "", "once"), t(`${S}Align.alignBottom`, "Align to Bottom", "alignTop", "", "once"), t(`${S}AlignToGrid`, "Align Items to Grid", "table", "", "once")],
    [t(`${SD}placeSymbol`, "Place Symbols", "symbol", "A")],
    [t(`${SD}placePowerSymbol`, "Place Power Symbols", "power", "P")],
    [t(`${SW}drawWires`, "Draw Wires", "wire", "W"), t(`${SW}drawBuses`, "Draw Buses", "bus", "B"), t(`${SD}placeBusWireEntry`, "Place Wire to Bus Entries", "entry", "Z"), t(`${SD}placeJunction`, "Place Junctions", "junction", "J")],
    [t(`${SD}placeLabel`, "Place Net Labels", "label", "L"), t(`${SD}placeGlobalLabel`, "Place Global Labels", "label", "Ctrl+L"), t(`${SD}placeHierarchicalLabel`, "Place Hierarchical Labels", "label", "H"), t(`${SD}placeClassLabel`, "Place Directive Labels", "label")],
    [t(`${SD}placeNoConnect`, "Place No Connect Flags", "noconnect", "Q")],
    [t(`${SD}drawSheet`, "Draw Hierarchical Sheets", "sheet", "S"), t(`${SD}placeSheetPin`, "Place Pins from Sheet", "sheet")],
    [t(`${SD}placeSchematicText`, "Draw Text", "text", "T"), t(`${SD}drawTextBox`, "Draw Text Boxes", "textbox"), t(`${SD}drawTable`, "Draw Tables", "table")],
    [t(`${SW}drawLines`, "Draw Lines", "line", "I"), t(`${SD}drawArc`, "Draw Arcs", "arc"), t(`${SD}drawRectangle`, "Draw Rectangles", "rect"), t(`${SD}drawCircle`, "Draw Circles", "circle")],
    [t(`${S}EditorControl.highlightNetTool`, "Highlight Nets", "net", "", "view")],
  ],
};
/** A read-only window's bar has only what shows something. */
export function barFor(kind: Kind, readOnly: boolean): Group[] {
  if (!readOnly) return BARS[kind];
  return [SELECT, ...VIEW, ...BARS[kind].slice(1).map((g) => g.filter((x) => x.view)).filter((g) => g.length)];
}
