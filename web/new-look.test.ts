// Unit test of new-look.ts and new-look-tools.ts: when it's on, KiCad's settings files, the tools' names and keys, the layers' tabs.
//   node --test --import tsx scripts/is1-ecad/web/new-look.test.ts
import { registerHooks } from "node:module";
import { test } from "node:test";
import assert from "node:assert/strict";
import { KICAD_ACTIONS } from "../../../web/src/pages/ecadKicadActions.ts";

// The modules' names in the editor's tree (rebrand.py copies them there as is1-….ts).
registerHooks({ resolve: (s, c, next) => next(s.startsWith("./is1-") ? `./${s.slice(6)}.ts` : s, c) });
const { barAt, boardFacts, gateOf, layerTabs, missing, overlap, lookFiles, merged, newLookOn, newLookPreRun, STRIP, waitedFor, WORDS } = await import("./new-look.ts");
const { BARS, barFor, I, VIEW } = await import("./new-look-tools.ts");
const known = new Map(KICAD_ACTIONS.map((a) => [a.name, a]));

test("on only when asked for, and not on a phone or tablet", () => {
  assert.deepEqual(["", "?look=classic", "?look=new", "?look=new&mode=view", "?look=new&mobile=1", "?look=new&mobile=0"].map((s) => newLookOn(s)), [false, false, true, true, false, true]);
  assert.deepEqual([newLookOn("?look=new", true), newLookOn("?look=new&mobile=0", true)], [false, true]);
});

test("every tool is one of KiCad's, by its own name and default key", () => {
  for (const g of [...BARS.pcb, ...BARS.sch, ...VIEW]) for (const x of g) {
    const k = known.get(x.action);
    assert.ok(k, x.action);
    assert.deepEqual([x.label, x.key ?? ""], [k.label, k.hotkey ?? ""], x.action);
  }
  for (const [k, d] of Object.entries(I)) assert.match(d, /^M[-\d.\sA-Za-z]+$/, k);
  for (const kind of ["pcb", "sch"] as const) {
    const names = BARS[kind].flat().map((x) => x.action);
    assert.equal(new Set(names).size, names.length, "each once");
  }
});

test("a read-only window: only what shows something", () => {
  for (const kind of ["pcb", "sch"] as const) {
    const all = barFor(kind, true).flat();
    assert.ok(all.length >= 5 && all.every((x) => x.view), kind);
    assert.ok(!all.some((x) => /Drawing|Router|Move|Edit\.|place/i.test(x.action)), kind);
  }
});

test("KiCad's settings: known commands, no side bars, Properties at the right and the tallest, the strip below the drawing", () => {
  for (const kind of ["pcb", "sch"] as const) {
    const files = lookFiles(kind) as any, app = files[kind === "pcb" ? "pcbnew.json" : "eeschema.json"], bars = files[`toolbars/${kind === "pcb" ? "pcbnew" : "eeschema"}-toolbars.json`].toolbars;
    for (const b of bars) for (const x of b.contents) if (x.type === "TOOL") assert.ok(known.has(x.name), x.name);
    assert.deepEqual(bars.filter((b: any) => !b.contents.length).map((b: any) => b.name), ["LEFT", "RIGHT"]);
    assert.equal(app.appearance.custom_toolbars, true);
    const panes = new Map(app.window.perspective.split("|").filter((p: string) => p.startsWith("name=")).map((p: string) => { const o = Object.fromEntries(p.split(";").map((x) => x.split("="))); return [o.name, o]; })) as Map<string, any>;
    const right = [...panes.values()].filter((p) => p.dir === "2" && !(Number(p.state) & 2));
    assert.equal(right.sort((a, b) => b.prop - a.prop)[0].name, "PropertiesManager");
    assert.match(app.window.perspective, new RegExp(`dock_size\\(3,1,0\\)=${STRIP}\\|`));
    assert.ok(app.window.perspective.startsWith("layout2|") && panes.has("DrawFrame"));
    const below = [...panes.values()].filter((p) => p.dir === "3" && !(Number(p.state) & 2)).map((p) => p.name);
    assert.deepEqual(below, [kind === "pcb" ? "TopAuxToolbar" : "MsgPanel"]);
  }
});

test("the panels at the right by the window's height: Layers has six rows also in a small one, the picture everybody saw stays at 1080", () => {
  const of = (h?: number) => { const p = (lookFiles("pcb", h) as any)["pcbnew.json"].window.perspective as string; return ["PropertiesManager", "LayersManager"].map((n) => Number(new RegExp(`name=${n};.*?prop=(\\d+)`).exec(p)![1]) / 1000); };
  assert.deepEqual([of(716), of(), of(1400)], [[190, 270], [487, 270], [744, 400]]);
  assert.ok(of(300).every((x) => x >= 100));
});
test("the tool bar: in the middle, clear of the round button, in rows where the drawing is narrow", () => {
  const r = (left: number, right: number) => ({ left, right, top: 54, bottom: 700 }), fab = (right: number) => ({ left: right - 48, right: right - 12, top: 66, bottom: 102 });
  assert.deepEqual(barAt(r(11, 1306), 436, fab(1306)), { x: 659, y: 62, width: 436 });
  assert.deepEqual(barAt(r(11, 666), 436, fab(666)), { x: 339, y: 62, width: 436 });
  assert.deepEqual(barAt(r(11, 526), 436, fab(526)), { x: 245, y: 62, width: 436 }, "beside the button");
  const narrow = barAt(r(11, 386), 436, fab(386)), tiny = barAt(r(11, 146), 436, fab(146));
  assert.deepEqual([narrow.width, tiny], [315, { x: 79, y: 108, width: 123 }]);
  for (const [b, right] of [[narrow, 386 - 48], [tiny, 146]] as const) assert.ok(b.x - b.width / 2 >= 11 && b.x + b.width / 2 <= right);
});

test("before KiCad starts: laid into what is there, only when it's on", () => {
  const disk = new Map<string, string>([["/c/pcbnew.json", JSON.stringify({ appearance: { color_theme: "dark" }, aui: { x: 1 } })], ["/c/eeschema.json", "{broken"]]);
  const fs = { mkdirTree() {}, writeFile: (p: string, d: string) => void disk.set(p, d), readFile: (p: string) => disk.get(p), analyzePath: (p: string) => ({ exists: disk.has(p) }) };
  newLookPreRun(fs, "/c", "?mode=view", false);
  assert.equal(disk.size, 2);
  newLookPreRun(fs, "/c", "?look=new", false);
  assert.deepEqual([...disk.keys()].sort(), ["/c/eeschema.json", "/c/pcbnew.json", "/c/toolbars/eeschema-toolbars.json", "/c/toolbars/pcbnew-toolbars.json"]);
  const pcb = JSON.parse(disk.get("/c/pcbnew.json")!);
  assert.deepEqual([pcb.appearance, pcb.aui.x, pcb.aui.show_properties], [{ color_theme: "dark", custom_toolbars: true }, 1, true]);
  assert.equal(JSON.parse(disk.get("/c/eeschema.json")!).appearance.custom_toolbars, true);
  assert.deepEqual(merged({ a: [1, 2], b: { c: 1 } }, { a: [3], b: { d: 2 } }), { a: [3], b: { c: 1, d: 2 } });
});

test("the layers' tabs: copper first, then silkscreen and outline, the active one and those used before; the rest behind +n", () => {
  const l = (id: number, canonical: string, copper = false) => ({ id, name: canonical, canonical, copper, visible: true, color: "red" });
  const all = [l(0, "F.Cu", true), l(1, "F.Mask"), l(5, "F.Silkscreen"), l(25, "Edge.Cuts"), l(4, "In1.Cu", true), l(2, "B.Cu", true), l(40, "User.1"), l(41, "User.2")];
  const names = (x: { name: string }[]) => x.map((y) => y.name);
  let r = layerTabs(all, 0, new Set());
  assert.deepEqual([names(r.tabs), names(r.more)], [["F.Cu", "In1.Cu", "B.Cu", "F.Silkscreen", "Edge.Cuts"], ["F.Mask", "User.1", "User.2"]]);
  r = layerTabs(all, 41, new Set([1, 41]));
  assert.deepEqual([names(r.tabs), names(r.more)], [["F.Cu", "In1.Cu", "B.Cu", "F.Mask", "F.Silkscreen", "Edge.Cuts", "User.2"], ["User.1"]]);
});

test("nothing selected: the board's numbers, and none that KiCad didn't say", () => {
  assert.deepEqual(boardFacts({ outlineClosed: true, tracks: 370, vias: 6, unrouted: 0, footprints: [1, 2], zones: [1] }, 2), [["copperLayers", 2], ["parts", 2], ["tracks", 370], ["vias", 6], ["zones", 1], ["open", 0]]);
  assert.deepEqual([boardFacts(null, 2), boardFacts({}, 2)], [[], []]);
});

test("what a build lacks for the bars; and what lies over them", () => {
  const f = () => "", pcb = { kicadTestRunAction: f as never, kicadLayersGetState: f, kicadLayersSetActive: f, kicadLayersSetVisible: f };
  assert.deepEqual([missing(undefined, true), missing(pcb, true), missing(pcb, false), missing({ ...pcb, kicadLayersGetState: undefined }, true)], ["kicadTestRunAction", null, "kicadSheetsGetTree", "kicadLayersGetState"]);
  const box = (left: number, top: number, right: number, bottom: number) => ({ left, top, right, bottom });
  assert.deepEqual([overlap(box(0, 0, 10, 10), box(9, 9, 20, 20)), overlap(box(0, 0, 10, 10), box(10, 0, 20, 10)), overlap(box(0, 0, 10, 10), box(2, 2, 3, 3))], [true, false, true]);
});

test("our own words: in three languages, with the same places to fill", () => {
  for (const [k, w] of Object.entries(WORDS)) {
    assert.deepEqual(Object.keys(w), ["en", "de", "es"], k);
    const holes = Object.values(w).map((s) => (s.match(/\{\w+\}/g) ?? []).join());
    assert.equal(new Set(holes).size, 1, k);
  }
});

test("the wait for the bars: only while the editor is ready, looked at and not opening a file", () => {
  assert.deepEqual([waitedFor(400, true, true, false), waitedFor(400, false, true, false), waitedFor(400, true, false, false), waitedFor(400, true, true, true)], [600, 400, 400, 400]);
});

test("a press on a bar that can't be used stays there; one that belongs to the drawing goes through", () => {
  assert.deepEqual(gateOf(false, true, false), { through: false, off: false });
  assert.deepEqual(gateOf(false, false, false), { through: false, off: true }); // Verify, Export, an agent's call, a dialog beside it
  assert.deepEqual([gateOf(true, true, false).through, gateOf(false, true, true).through, gateOf(false, false, true).through], [true, true, true]);
});
