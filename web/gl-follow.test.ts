// Unit test of gl-follow.ts: a window's drawing area moves with the window.
//   node --test --import tsx scripts/is1-ecad/web/gl-follow.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { followWindows, type GlCanvas, type WxElement } from "./gl-follow.ts";

const canvas = (x: number, y: number, w: number, h: number, base = 40): GlCanvas => ({ style: { left: `${x}px`, top: `${y + base}px`, width: `${w}px`, height: `${h}px` } as CSSStyleDeclaration, wxAt: [x, y] });
const gl = (screenX: number, screenY: number, width: number, height: number): WxElement => ({ typeName: "wxGLCanvas", screenX, screenY, width, height });
const at = (c: GlCanvas) => [c.style.left, c.style.top, ...(c.wxAt ?? [])];

test("a moved window: its drawing area goes along, the others stay", () => {
  const main = canvas(300, 80, 1200, 800), symbols = canvas(956, 343, 863, 697);
  const wins = [gl(300, 80, 1200, 800), { ...gl(0, 0, 1500, 900), typeName: "wxFrame" }, gl(427, 110, 863, 697)];
  assert.equal(followWindows([main, symbols], wins), 1);
  assert.deepEqual(at(main), ["300px", "120px", 300, 80]);
  assert.deepEqual(at(symbols), ["427px", "150px", 427, 110], "the page's own offset stays, and wx's place is noted for the next one");
  assert.equal(followWindows([main, symbols], wins), 0);
});

test("two of the same size and place: each follows its own window", () => {
  const a = canvas(10, 10, 200, 100), b = canvas(10, 10, 200, 100);
  assert.equal(followWindows([a, b], [gl(10, 10, 200, 100), gl(60, 5, 200, 100)]), 1);
  assert.deepEqual([at(a), at(b)], [["10px", "50px", 10, 10], ["60px", "45px", 60, 5]]);
});

test("not placed yet, another size, or lists that don't fit together: untouched", () => {
  const early = { ...canvas(0, 0, 200, 100), wxAt: undefined }, sizing = canvas(0, 0, 200, 100), ok = canvas(0, 0, 50, 50);
  assert.equal(followWindows([early, sizing], [gl(9, 9, 200, 100), gl(9, 9, 220, 100)]), 0);
  assert.equal(followWindows([ok], [gl(9, 9, 50, 50), gl(9, 9, 50, 50)]), 0);
  assert.equal(followWindows([ok], []), 0);
  assert.deepEqual(at(ok), ["0px", "40px", 0, 0]);
});
