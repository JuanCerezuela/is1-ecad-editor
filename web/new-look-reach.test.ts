// Everything of KiCad's own interface can still be reached in the new one: each command of its menus, toolbars and right-click menus (kicad-reach.json,
// made from the KiCad source by kicad-reach.py) and each one with a key (ecadKicadActions.ts).
//   node --test --import tsx scripts/is1-ecad/web/new-look-reach.test.ts
// Of KiCad's own four ways the new interface only changes the toolbars; the menu bar, the right click and the keys stay KiCad's. So what somebody
// finds as a button today must be in the menu bar or on something of the new interface that can be seen; a key or a right click alone isn't enough.
import { registerHooks } from "node:module";
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { KICAD_ACTIONS } from "../../../web/src/pages/ecadKicadActions.ts";

registerHooks({ resolve: (s, c, next) => next(s.startsWith("./is1-") ? `./${s.slice(6)}.ts` : s, c) });
const { lookFiles } = await import("./new-look.ts");
const { BARS, VIEW } = await import("./new-look-tools.ts");
const { MORE, moreFor } = await import("./new-look-more.ts");

type Bar = { tools: string[]; controls: string[] };
type Editor = { menus: string[]; toolbars: Record<string, Bar>; rightClick: string[] };
const reach = JSON.parse(readFileSync(new URL("./kicad-reach.json", import.meta.url), "utf8")) as { source: string } & Record<"pcb" | "sch", Editor>;
const known = new Map(KICAD_ACTIONS.map((a) => [a.name, a]));
const KINDS = ["pcb", "sch"] as const;

/** Where a toolbar's control is now, when it isn't in the new toolbar. */
const INSTEAD: Record<string, string> = {
  "control.LayerSelector": "the layers' tabs below the drawing",
  "control.ZoomSelector": "Zoom In, Out, to Fit and to Selection in KiCad's View menu, the toolbar and the wheel",
  "control.IPCPlugin": "no plugins in the browser, in either interface: always empty",
};

/** What the new interface's KiCad toolbar has. */
const toolbar = (kind: "pcb" | "sch") => {
  const file = lookFiles(kind)[`toolbars/${kind === "pcb" ? "pcbnew" : "eeschema"}-toolbars.json`] as { toolbars: { contents: { type: string; name?: string }[] }[] };
  const all = file.toolbars.flatMap((b) => b.contents);
  return { tools: all.filter((x) => x.type === "TOOL").map((x) => x.name!), controls: all.filter((x) => x.type === "CONTROL").map((x) => x.name!) };
};
/** Commands that can be seen somewhere in the new interface. */
const seen = (kind: "pcb" | "sch") => new Set([...reach[kind].menus, ...toolbar(kind).tools, ...BARS[kind].flat().map((x) => x.action), ...MORE[kind].flatMap((s) => s.items.map((x) => x.action))]);
/** Buttons of KiCad's own toolbars that nothing of the new interface shows. */
const lost = (kind: "pcb" | "sch", have: ReadonlySet<string>) => Object.values(reach[kind].toolbars).flatMap((b) => b.tools).filter((x) => !have.has(x));

test("the list is of the same KiCad as the commands' table, and whole", () => {
  assert.ok(readFileSync(new URL("../../../web/src/pages/ecadKicadActions.ts", import.meta.url), "utf8").includes(`KiCad source: ${reach.source}`), "make both anew from the same source: kicad-actions.py, kicad-reach.py");
  for (const kind of KINDS) {
    const e = reach[kind];
    assert.ok(e.menus.length > 100 && e.rightClick.length > 80, kind);
    assert.deepEqual(Object.keys(e.toolbars).sort(), ["LEFT", "RIGHT", "TOP_AUX", "TOP_MAIN"]);
    assert.ok(e.toolbars.LEFT!.tools.length > 10 && e.toolbars.RIGHT!.tools.length > 20 && e.toolbars.TOP_MAIN!.tools.length > 25, kind);
  }
});

for (const kind of KINDS) {
  test(`${kind}: every button of KiCad's toolbars is in its menus or on the new interface`, () => {
    assert.deepEqual(lost(kind, seen(kind)), [], "reachable nowhere: new-look-more.ts, or a tool bar");
  });
  test(`${kind}: every list and tick box of KiCad's toolbars is there, or something in its place`, () => {
    const have = toolbar(kind).controls;
    assert.deepEqual(Object.values(reach[kind].toolbars).flatMap((b) => b.controls).filter((c) => !have.includes(c) && !INSTEAD[c]), []);
  });
}

test("the menu bar, the right click and the keys stay KiCad's: the new interface writes only toolbars and panels", () => {
  for (const kind of KINDS) {
    const files = lookFiles(kind) as Record<string, Record<string, unknown>>, name = kind === "pcb" ? "pcbnew" : "eeschema";
    assert.deepEqual(Object.keys(files).sort(), [`${name}.json`, `toolbars/${name}-toolbars.json`]);
    assert.deepEqual(Object.keys(files[`${name}.json`]!).sort(), ["appearance", "aui", "window"]);
    assert.deepEqual(files[`${name}.json`]!.appearance, { custom_toolbars: true });
    assert.deepEqual(Object.keys(files[`${name}.json`]!.window as object), ["perspective"]);
  }
});

test("the test finds a loss: without its entry, without the whole button, with a new button of KiCad's", () => {
  const without = (gone: (x: string) => boolean) => new Set([...seen("pcb")].filter((x) => !gone(x)));
  assert.deepEqual(lost("pcb", without((x) => x === "common.Control.toggleGrid")), ["common.Control.toggleGrid"]);
  const more = new Set(MORE.pcb.flatMap((s) => s.items.map((x) => x.action)));
  assert.equal(lost("pcb", without((x) => more.has(x))).length, more.size, "nothing is there twice, and each entry is needed");
  const kicads = reach.pcb.toolbars.LEFT!.tools;
  kicads.push("pcbnew.Control.somethingNew");
  assert.deepEqual(lost("pcb", seen("pcb")), ["pcbnew.Control.somethingNew"]);
  kicads.pop();
});

test("the button's entries: KiCad's commands by its own name and key, each once, in three languages; a read-only window changes nothing", () => {
  for (const kind of KINDS) {
    const items = MORE[kind].flatMap((s) => s.items), names = items.map((x) => x.action), others = new Set([...BARS[kind], ...VIEW].flat().map((x) => x.action));
    assert.equal(new Set(names).size, names.length);
    for (const x of items) {
      const k = known.get(x.action);
      assert.ok(k, x.action);
      assert.deepEqual([x.label, x.key ?? ""], [k.label, k.hotkey ?? ""], x.action);
      assert.ok(!others.has(x.action), `${x.action} is on the bar already`);
    }
    for (const s of [...MORE[kind].map((s) => s.title), ...items.flatMap((x) => (x.own ? [x.own] : []))]) assert.ok(s.en && s.de && s.es);
    // What people read must differ.
    for (const s of MORE[kind]) assert.equal(new Set(s.items.map((x) => x.own?.en ?? x.label)).size, s.items.length);
    const view = moreFor(kind, true).flatMap((s) => s.items.map((x) => x.action));
    assert.ok(view.length >= 11 && !view.some((x) => /Edit\.|group|lock|Router|PointEditor|\.lineMode|annotate|Width/i.test(x)), view.join());
  }
});
