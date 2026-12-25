// Unit test of load-message.ts: while a file's opening waits on KiCad's message, only the message is used. (In the browser: e2e/ecad-load-message.e2e.ts.)
//   node --test --import tsx scripts/is1-ecad/web/load-message.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { keyPasses, loadWaits, pressPasses } from "./load-message.ts";

const win = (busy: (() => boolean) | undefined, ...types: string[]) => ({ Module: { kicadOpenFileBusy: busy }, wxElementRegistry: { elements: new Map(types.map((t, i) => [String(i), { typeName: t.replace("-", ""), visible: !t.startsWith("-") }])) } }) as never;

test("only an opening that waits on a dialog counts", () => {
  const yes = () => true, seen = yes;
  assert.equal(loadWaits(win(yes, "SCH_EDIT_FRAME", "wxMessageDialog"), seen), true);
  assert.equal(loadWaits(win(() => false, "SCH_EDIT_FRAME", "wxMessageDialog"), seen), false, "a dialog of the user's own, the file is open");
  assert.equal(loadWaits(win(yes, "SCH_EDIT_FRAME", "wxGenericProgressDialog", "-wxDialog"), seen), false);
  assert.equal(loadWaits(win(undefined, "wxMessageDialog"), seen), false);
  assert.equal(loadWaits(win(() => { throw new Error("stopped"); }, "wxMessageDialog"), seen), false);
  assert.equal(loadWaits({}, seen), false);
  assert.equal(loadWaits(win(yes, "SCH_EDIT_FRAME", "wxMessageDialog"), () => false), false, "only in KiCad's list, not on the page: nothing is held back");
});

test("presses within a window above go to KiCad, others nowhere", () => {
  const box = { left: 100, top: 100, right: 300, bottom: 200 };
  assert.deepEqual([[150, 150], [300, 200], [99, 150], [150, 201]].map(([x, y]) => pressPasses(x!, y!, [box])), [true, true, false, false]);
  assert.equal(pressPasses(1, 1, []), false);
});

test("keys: the ones that answer, copy, or are typed into a field; no hotkeys", () => {
  const k = (key: string, m = {}) => ({ key, ctrlKey: false, metaKey: false, altKey: false, ...m });
  for (const e of [k("Enter"), k("Escape"), k(" "), k("Tab"), k("ArrowLeft"), k("c", { ctrlKey: true }), k("C", { metaKey: true })]) assert.equal(keyPasses(e, false), true, JSON.stringify(e));
  for (const e of [k("a"), k("p"), k("Delete"), k("z", { ctrlKey: true }), k("s", { ctrlKey: true }), k("Enter", { altKey: true }), k("c")]) assert.equal(keyPasses(e, false), false, JSON.stringify(e));
  assert.equal(keyPasses(k("a"), true), true);
});
