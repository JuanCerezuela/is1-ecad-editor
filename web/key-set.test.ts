// Unit test of key-set.ts: every key does something and only one thing, none is one a browser keeps, no command loses its only way, KiCad's own keys
// stay the default and the user's own win.
//   node --test --import tsx scripts/is1-ecad/web/key-set.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { KICAD_ACTIONS } from "../../../web/src/pages/ecadKicadActions.ts";

registerHooks({ resolve: (s, c, next) => next(s === "../api" ? "data:text/javascript,export const api = () => undefined" : s, c) });
const { Drawing, hotkeysText, KEY_SET, keySetFor, keySetOn, keySetPreRun, keyShown, withoutClashes } = await import("./key-set.ts");
const { SECOND_KEYS } = await import("../../../web/src/pages/ecadKeySet.ts");
const known = new Map(KICAD_ACTIONS.map((a) => [a.name, a]));
const section = (name: string) => name.split(".")[0]!;
/** Every command's keys with the set on. */
const keys = new Map(KICAD_ACTIONS.map((a) => [a.name, (Object.hasOwn(KEY_SET, a.name) ? KEY_SET[a.name]! : [a.hotkey ?? "", ""]).filter(Boolean)]));
/** Two commands that one editor has both. */
const meet = (a: string, b: string) => section(a) === section(b) || section(a) === "common" || section(b) === "common";

test("every line is a command of KiCad's, with keys as KiCad writes them, and changes something", () => {
  // common/hotkeys_basic.cpp: Ctrl, Alt, Shift in this order, then a character or a name of its list.
  const written = /^(Ctrl\+)?(Alt\+)?(Shift\+)?([!-`{-~]|F\d{1,2}|Esc|Del|Tab|Back|Ins|Home|End|PgUp|PgDn|Up|Down|Left|Right|Return|Space)$/;
  for (const [name, [first, second]] of Object.entries(KEY_SET)) {
    const k = known.get(name);
    assert.ok(k?.hotkey, `${name}: a command with a key of KiCad's`);
    assert.match(first, written, name);
    if (second) assert.match(second, written, name);
    assert.notEqual(first, k.hotkey, name);
    assert.ok(!second || second === k.hotkey, `${name}: the second key is KiCad's own`);
  }
});

test("none doubled: a key of the set belongs to one command of the board and one of the schematic, but for the router's while it runs", () => {
  const doubled: string[] = [], overRunning: string[] = [];
  for (const [name, own] of Object.entries(KEY_SET)) for (const key of own.filter(Boolean)) for (const [other, theirs] of keys) {
    if (other === name || !meet(name, other) || !theirs.includes(key)) continue;
    // KiCad had these two on one key before.
    if (key === known.get(name)!.hotkey && key === known.get(other)!.hotkey) continue;
    if (!!known.get(name)!.context !== !!known.get(other)!.context) overRunning.push([name, other].sort().map((x) => x.split(".").slice(1).join(".")).join(" + ") + ` (${key})`);
    else doubled.push(`${key}: ${name}, ${other}`);
  }
  assert.deepEqual(doubled, []);
  assert.deepEqual([...new Set(overRunning)].sort(), ["InteractiveEdit.rotateCcw + InteractiveRouter.SwitchPosture (Space)", "InteractiveRouter.PlaceVia + lengthTuner.SpacingDecrease (2)"]);
});

test("no command loses its only way: who had a key has one; KiCad's own key stays wherever nobody else needs it", () => {
  for (const a of KICAD_ACTIONS) if (a.hotkey) assert.ok(keys.get(a.name)!.length, a.name);
  for (const name of Object.keys(KEY_SET)) {
    const was = known.get(name)!.hotkey!;
    if (!keys.get(name)!.includes(was)) assert.ok(Object.keys(KEY_SET).some((o) => o !== name && meet(name, o) && KEY_SET[o]!.includes(was)), `${name} gives up ${was} for nobody`);
  }
});

test("no key a browser keeps for itself or this page has", () => {
  for (const [name, own] of Object.entries(KEY_SET)) for (const k of own) assert.doesNotMatch(k, /^Ctrl\+(Shift\+)?([WTNRK]|Tab|\d|PgUp|PgDn|Q)$|^Alt\+(\d|D|F4|Left|Right|Home|Space)$|^F(5|11|12)$/, name);
});

test("KiCad's own keys are the default: nothing is written without the choice", () => {
  const files = new Map<string, string>(), fs = { mkdirTree() {}, writeFile: (p: string, d: string) => void files.set(p, d) };
  for (const q of ["", "?look=new", "?keys=kicad", "?keys="]) keySetPreRun(fs, "/c", {}, q);
  assert.equal(files.size, 0);
  assert.equal(keyShown("pcbnew.InteractiveEdit.rotateCcw", "R"), "R");
  assert.deepEqual([keySetOn("?look=new&keys=second"), keySetOn("?keys=other")], [true, false]);
  keySetPreRun(fs, "/c", {}, "?keys=second");
  assert.deepEqual([...files], [["/c/user.hotkeys", hotkeysText(KEY_SET)]]);
  assert.ok(files.get("/c/user.hotkeys")!.includes("pcbnew.InteractiveEdit.rotateCcw\tSpace\tR\n"));
  assert.deepEqual([keyShown("pcbnew.InteractiveEdit.rotateCcw", "R"), keyShown("pcbnew.InteractiveRouter.SingleTrack", "X")], ["Space", "X"]);
});

test("the user's own keys win: the set gives up a key they gave to something else, and doesn't fall back to KiCad's by itself", () => {
  const own = { "pcbnew.InteractiveRouter.SingleTrack": ["Space", ""], "pcbnew.ZoneFiller.zoneFillAll": ["Shift+C", "~"], "eeschema.InteractiveMove.drag": ["Q", ""] } as const;
  const set = withoutClashes(KEY_SET, own);
  assert.deepEqual(set["pcbnew.InteractiveEdit.rotateCcw"], ["R", ""], "its other key becomes the first");
  assert.deepEqual(set["pcbnew.InteractiveRouter.SwitchPosture"], ["/", ""]);
  assert.deepEqual(set["pcbnew.EditorControl.clearHighlight"], ["", ""], "an empty line, not none");
  assert.deepEqual(set["eeschema.InteractiveEdit.rotateCCW"], ["Space", "R"], "the board's keys aren't the schematic's");
  assert.deepEqual(set["common.Control.toggleUnits"], ["Ctrl+U", ""], "one of both editors gives way to either");
  assert.deepEqual(Object.keys(set), Object.keys(KEY_SET));
  assert.deepEqual(withoutClashes(KEY_SET, { "common.Control.toggleUnits": ["Q", ""] }), { ...KEY_SET }, "the same key for the same command is no clash");
});

test("the page's command palette shows the same keys", () => {
  assert.deepEqual(SECOND_KEYS, Object.fromEntries(Object.entries(KEY_SET).map(([k, [first]]) => [k, first])));
});

test("on a Mac the four keys with Option are left out: Option with a letter is another character there", () => {
  const mac = keySetFor(true), gone = Object.keys(KEY_SET).filter((k) => mac[k] !== KEY_SET[k]);
  assert.deepEqual(gone.map((k) => KEY_SET[k]![0]).sort(), ["Alt+C", "Alt+M", "Alt+R", "Alt+X"]);
  for (const k of gone) assert.deepEqual(mac[k], ["", ""], "an empty line: without one KiCad would give it its own key, which another command has");
  assert.equal(keySetFor(false), KEY_SET);
});

test("Space while something is drawn on the board: the line's corner, or nothing, never the part under the pointer", () => {
  const D = "pcbnew.InteractiveDrawing.", at = (...names: string[]) => { const d = new Drawing(); names.forEach((n) => d.action(n)); return d; };
  assert.equal(new Drawing().space(false), "turns");
  for (const x of ["line", "graphicPolygon", "zone", "ruleArea", "zoneCutout", "similarZone", "leader"]) assert.equal(at(D + x).space(false), "corner", x);
  for (const x of [`${D}rectangle`, `${D}arc`, `${D}orthogonalDimension`, `${D}via`, "common.Interactive.measureTool", "common.Interactive.deleteTool"]) assert.equal(at(x).space(false), "nothing", x);
  // What is chosen or being placed turns, as everywhere.
  for (const x of [`${D}text`, `${D}placeReferenceImage`, "pcbnew.InteractiveMove.move"]) assert.equal(at(D + "zone", x).space(false), "turns", x);
  assert.equal(at(D + "zone").space(true), "turns", "something is selected: no drawing tool runs");
  // The router has Space for its own command.
  assert.equal(at(D + "zone", "pcbnew.InteractiveRouter.SingleTrack").space(false), "turns");
  // Everything else that happens meanwhile leaves the tool as it is.
  assert.equal(at(D + "zone", "common.Control.zoomIn", "common.Control.gridNext", "pcbnew.EditorControl.lineModeNext", "pcbnew.InteractiveDrawing.deleteLastPoint", "pcbnew.InteractiveRouter.ShoveMode", "something.New").space(false), "corner");
});

test("Space after Escape: the first takes back what was begun, also the corner KiCad set by itself as the tool started; the next one ends the tool", () => {
  const ZONE = "pcbnew.InteractiveDrawing.zone", d = new Drawing();
  d.action(ZONE); // by its key, over a part: the first corner is there
  d.escape();
  assert.equal(d.space(false), "corner", "the tool goes on");
  for (const corner of [() => d.press(), () => d.action("common.Control.cursorClick")]) {
    corner();
    d.escape();
    assert.equal(d.space(false), "corner");
  }
  d.escape();
  assert.equal(d.space(false), "turns");
  d.action("pcbnew.InteractiveDrawing.line");
  d.action("common.InteractiveSelection.selectionTool");
  assert.equal(d.space(false), "turns");
});

test("what runs beside the drawing doesn't end it: the length tuner's 1 to 4, dragging over nothing, the router's dialogs", () => {
  for (const x of ["lengthTuner.SpacingDecrease", "lengthTuner.AmplIncrease", "InteractiveRouter.Drag45Degree", "InteractiveRouter.DragFreeAngle", "InteractiveRouter.SettingsDialog", "InteractiveRouter.DiffPairDialog"]) {
    assert.ok(known.has(`pcbnew.${x}`), x);
    const d = new Drawing();
    d.action("pcbnew.InteractiveDrawing.zone");
    d.action(`pcbnew.${x}`);
    assert.equal(d.space(false), "corner", x);
  }
  for (const x of ["InteractiveRouter.SingleTrack", "InteractiveRouter.DiffPair", "InteractiveRouter.RouteSelected", "InteractiveRouter.RouteSelectedFromEnd", "InteractiveRouter.Autoroute", "LengthTuner.TuneSingleTrack"]) {
    assert.ok(known.has(`pcbnew.${x}`), x);
    const d = new Drawing();
    d.action("pcbnew.InteractiveDrawing.zone");
    d.action(`pcbnew.${x}`);
    assert.equal(d.space(false), "turns", x);
  }
});

test("every name the drawing goes by is a command of KiCad's", () => {
  for (const x of ["line", "graphicPolygon", "zone", "ruleArea", "zoneCutout", "similarZone", "leader", "rectangle", "circle", "arc", "bezier", "textbox", "drawTable", "via", "placePoint", "alignedDimension"]) assert.ok(known.has(`pcbnew.InteractiveDrawing.${x}`), x);
  for (const x of ["common.Interactive.measureTool", "common.Interactive.deleteTool", "pcbnew.EditorControl.lineModeNext", "pcbnew.InteractiveRouter.SingleTrack"]) assert.ok(known.has(x), x);
});
