// Unit test of load-message.ts: while a file's opening waits on KiCad's message, only the message is used. (In the browser: e2e/ecad-load-message.e2e.ts.)
//   node --test --import tsx scripts/is1-ecad/web/load-message.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { buttonForEnter, initLoadMessage, keyPasses, loadWaits, pressPasses } from "./load-message.ts";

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

/** A focused button of KiCad's in a window with that title. */
type At = [number, number, number, number];
const MSG: At = [700, 400, 420, 180], CORNER = { left: 10, top: 54 };
/** A window on the page at KiCad's place `at`, with its focused button and `others`. */
function focused(at: At = MSG, o: { disabled?: boolean; others?: number } = {}) {
  let clicks = 0;
  const box = { getBoundingClientRect: () => ({ left: at[0] + CORNER.left, top: at[1] + CORNER.top, width: at[2], height: at[3] }), querySelectorAll: () => ({ length: 1 + (o.others ?? 0) }) };
  const b = { disabled: !!o.disabled, click: () => void clicks++, closest: (q: string) => (q.startsWith("button") ? b : box) as unknown };
  return { b, box, clicks: () => clicks };
}
const page = { getElementById: () => ({ getBoundingClientRect: () => CORNER }) };
/** KiCad's list, as the real one: it has no titles. */
const listed = (...w: [string, At, boolean?][]) => ({ document: page, wxElementRegistry: { elements: new Map(w.map(([typeName, [screenX, screenY, width, height], visible = true], i) => [String(i), { typeName, label: "", visible, screenX, screenY, width, height }])) } }) as never;
const MAIN: [string, At] = ["wxFrame", [0, 0, 1600, 900]], LOADS: [string, At] = ["wxDialog", [760, 420, 300, 120]];
const enter = (target: unknown, m = {}) => ({ key: "Enter", ctrlKey: false, metaKey: false, altKey: false, shiftKey: false, isComposing: false, repeat: false, target, ...m }) as never;

test("Enter presses the focused button of a message box, and of nothing else", () => {
  const { b } = focused(), list = listed(MAIN, LOADS, ["wxGenericMessageDialog", MSG]);
  assert.equal(buttonForEnter(enter(b), list), b, "as with an old board: its loading window behind it, no titles in the list");
  assert.equal(buttonForEnter(enter(focused(LOADS[1]).b), list), null, "another dialog, also while a message is open: Set Hotkey takes Enter as a key");
  assert.equal(buttonForEnter(enter(b), listed(MAIN, ["wxDialog", MSG], ["wxMessageDialog", MSG])), null, "two at the same place: not known which");
  assert.equal(buttonForEnter(enter(b), listed(["wxMessageDialog", MSG, false])), null, "one that is gone");
  assert.equal(buttonForEnter(enter(focused(MSG, { disabled: true }).b), list), null);
  for (const m of [{ shiftKey: true }, { ctrlKey: true }, { isComposing: true }, { key: " " }]) assert.equal(buttonForEnter(enter(b, m), list), null, JSON.stringify(m));
  for (const t of [null, { closest: () => null }, {}]) assert.equal(buttonForEnter(enter(t), list), null);
  assert.equal(buttonForEnter(enter(b), { document: page } as never), null);
});
test("a question with more than one answer: Enter only takes the one the user went to", () => {
  const { b, box } = focused(MSG, { others: 1 }), list = listed(["wxGenericRichMessageDialog", MSG]);
  assert.equal(buttonForEnter(enter(b), list), null);
  assert.equal(buttonForEnter(enter(b), list, (w) => (w as unknown) === box), b);
});

/** The page's listeners, and a way to press keys at a button. */
function pressing(win: object) {
  const on: [string, (e: unknown) => void][] = [], went: string[] = [];
  const G = globalThis as Record<string, unknown>; // the window's listeners for keys use the browser's classes
  for (const c of ["Element", "HTMLTextAreaElement", "HTMLInputElement"]) G[c] ??= class {};
  initLoadMessage({ ...win, innerWidth: 1, innerHeight: 1, document: { ...page, querySelectorAll: () => [], body: {}, documentElement: {} }, addEventListener: (t: string, f: (e: unknown) => void) => void on.push([t, f]) } as never);
  const key = (b: unknown, type: string, m = {}) => {
    let stopped = false;
    const e = { ...(enter(b, m) as object), type, preventDefault() {}, stopImmediatePropagation: () => (stopped = true) };
    for (const [t, f] of on) if (t === type && !stopped) f(e);
    if (!stopped) went.push(type);
  };
  return { key, went };
}
test("Tab to an answer, then Enter: that one; the next question asks for it anew", () => {
  const one = focused(MSG, { others: 1 }), next = focused(MSG, { others: 1 }), { key } = pressing(listed(["wxMessageDialog", MSG]) as object);
  key(one.b, "keydown"); key(one.b, "keyup");
  assert.equal(one.clicks(), 0);
  key(one.b, "keydown", { key: "Tab" }); key(one.b, "keyup", { key: "Tab" });
  key(one.b, "keydown"); key(next.b, "keydown", { repeat: true }); key(next.b, "keyup");
  key(next.b, "keydown"); key(next.b, "keyup");
  assert.deepEqual([one.clicks(), next.clicks()], [1, 0]);
});

test("one press answers one message: a key held down doesn't answer the next one, and KiCad gets nothing of it", () => {
  const { b, clicks } = focused(), { key: at, went } = pressing(listed(["wxMessageDialog", MSG]) as object), key = (type: string, m = {}) => at(b, type, m);
  key("keydown"); key("keydown", { repeat: true }); key("keydown", { repeat: true }); key("keyup");
  assert.deepEqual([clicks(), went], [1, []]);
  key("keydown", { repeat: true }); key("keyup");
  assert.deepEqual([clicks(), went], [1, []], "held since before the message came");
  key("keydown"); key("keyup");
  assert.equal(clicks(), 2, "pressed anew");
  key("keydown", { key: " " }); key("keyup", { key: " " });
  assert.deepEqual([clicks(), went], [2, ["keydown", "keyup"]], "Space goes on as it did");
});
