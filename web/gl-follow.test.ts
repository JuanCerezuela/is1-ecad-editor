// Unit test of gl-follow.ts: a window's drawing area moves with the window.
//   node --test --import tsx scripts/is1-ecad/web/gl-follow.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { followWindows, layerWindows, windowsOf, type GlCanvas, type WxElement } from "./gl-follow.ts";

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

const TOP = 2147483647;
/** As much of the page as wx.js keeps: windows, canvases and how it raises one (above all numbers there are, where the browser's highest ends it). */
class Page {
  boxes: { style: CSSStyleDeclaration; name: string }[] = [];
  canvases: (GlCanvas & { in: string })[] = [];
  elements = new Map<string, WxElement>();
  known = new WeakMap<GlCanvas, { style: CSSStyleDeclaration; name: string } | "main">();
  constructor() { this.top("main", 0, 40, 1500, 900); }
  private top(name: string, x: number, y: number, w: number, h: number) { this.elements.set(name, { typeName: "wxFrame", screenX: x, screenY: y, width: w, height: h, label: name, topLevelId: name }); }
  /** The canvas' place in the page is 7, 3 off wx's own numbers, as with a docked panel. */
  area(win: string) {
    const c = { style: { left: "27px", top: "33px", width: "50px", height: "50px", zIndex: String(this.canvases.length ? TOP : 100) } as CSSStyleDeclaration, wxAt: [20, 30] as [number, number], in: win };
    this.canvases.push(c);
    this.elements.set(`gl${this.canvases.length}`, { typeName: "wxGLCanvas", screenX: 20, screenY: 30, width: 50, height: 50, topLevelId: win });
    return c;
  }
  window(name: string, areas: number, [x, y, w, h] = [100 + this.boxes.length, 100, 600, 400]) {
    const b = { style: { left: `${x! + 7}px`, top: `${y! + 3}px`, width: `${w}px`, height: `${h}px`, zIndex: "" } as CSSStyleDeclaration, name };
    this.boxes.push(b);
    this.top(name, x!, y!, w!, h!);
    for (let i = 0; i < areas; i++) this.area(name);
    this.raise(name);
  }
  raise(name: string) {
    const others = [...this.boxes.filter((b) => b.name !== name), ...this.canvases].map((e) => Number(e.style.zIndex) || 10);
    this.boxes.find((b) => b.name === name)!.style.zIndex = String(Math.min(TOP, Math.max(0, ...others) + 1));
    this.settle();
  }
  settle() { return layerWindows(this.boxes, this.canvases, windowsOf(this.canvases, this.boxes, this.elements, this.known, (b) => b.name)); }
  /** What lies in the page from the bottom up. */
  get order() {
    const all = [...this.boxes.map((b) => ({ n: b.name, z: Number(b.style.zIndex) })), ...this.canvases.map((c) => ({ n: `(${c.in})`, z: Number(c.style.zIndex) }))];
    return all.sort((a, b) => a.z - b.z).map((e) => e.n).filter((n, i, l) => n !== l[i - 1]).join(" ");
  }
}

test("windows raised in turn: each lies with its drawing areas above the ones before, a dialog and a dropdown above all", () => {
  const p = new Page();
  p.area("main");
  p.window("symbols", 1);
  p.window("3d", 1);
  p.window("chooser", 2);
  assert.equal(p.order, "(main) symbols (symbols) 3d (3d) chooser (chooser)");
  for (let round = 0; round < 50; round++) for (const n of ["symbols", "3d", "chooser"]) p.raise(n);
  p.raise("symbols");
  assert.equal(p.order, "(main) 3d (3d) chooser (chooser) symbols (symbols)", "the oldest in front, whole");
  p.window("dialog", 0);
  p.window("dropdown", 0, [300, 200, 90, 120]);
  assert.equal(p.order, "(main) 3d (3d) chooser (chooser) symbols (symbols) dialog dropdown");
  assert.ok(Number(p.boxes.at(-1)!.style.zIndex) < 2000, "the numbers don't grow");
  assert.equal(p.settle(), 0, "nothing is written when all is in order");
  p.area("main");
  p.settle();
  assert.equal(p.order, "(main) 3d (3d) chooser (chooser) symbols (symbols) dialog dropdown", "a main drawing made anew (Fallback Graphics) is below, too");
});

test("two windows at the same place are told by their titles; a window that moved keeps its drawing area", () => {
  const p = new Page(), at = [50, 60, 300, 200];
  p.area("main");
  p.window("a", 1, at);
  p.window("b", 1, at);
  assert.equal(p.order, "(main) a (a) b (b)");
  p.boxes[0]!.style.left = "900px";
  p.raise("a");
  assert.equal(p.order, "(main) b (b) a (a)");
});

test("two windows open at the same place, and wx has no titles of them (Footprint Editor and 3D viewer, is1.42): told by the order they were made in", () => {
  const p = new Page(), at = [0, 0, 1280, 720], bare = () => p.elements.forEach((e) => (e.label = ""));
  const settle = p.settle.bind(p);
  p.settle = () => (bare(), settle());
  p.area("main");
  p.window("footprints", 1, at);
  p.window("3d", 1, at);
  assert.equal(p.order, "(main) footprints (footprints) 3d (3d)");
  p.raise("footprints");
  assert.equal(p.order, "(main) 3d (3d) footprints (footprints)");
  p.raise("3d");
  assert.equal(p.order, "(main) footprints (footprints) 3d (3d)");
  p.window("symbols", 1, at);
  p.raise("footprints");
  assert.equal(p.order, "(main) 3d (3d) symbols (symbols) footprints (footprints)");
});

test("a new window whose box isn't at its place yet, where an older one lies: the older one isn't taken for its window for good", () => {
  const p = new Page(), at = [50, 60, 300, 200];
  p.area("main");
  p.window("a", 1, at);
  p.window("b", 0, at);
  const b = p.boxes[1]!, left = b.style.left;
  b.style.left = "0px";
  p.area("b");
  p.settle();
  b.style.left = left;
  p.raise("b");
  assert.equal(p.order, "(main) a (a) b (b)");
  p.raise("a");
  assert.equal(p.order, "(main) b (b) a (a)");
});

test("a drawing area is shown whose window can't be told: no number is changed, so a message raised then lies above it as wx.js has it", () => {
  const p = new Page();
  p.area("main");
  p.window("a", 1);
  const lost = p.area("nowhere"), numbers = () => [...p.boxes, ...p.canvases].map((e) => e.style.zIndex);
  const was = numbers();
  assert.equal(p.settle(), 0);
  assert.deepEqual(numbers(), was);
  p.window("message", 0);
  assert.equal(p.boxes.at(-1)!.style.zIndex, String(TOP), "the highest there is, not one below the drawing");
  lost.style.display = "none";
  p.settle();
  assert.equal(p.order.replace(" (nowhere)", ""), "(main) a (a) message", "hidden, it is in nobody's way");
  lost.style.display = "block";
  lost.style.zIndex = String(TOP);
  p.known.set(lost, p.boxes[0]!);
  p.settle();
  assert.equal(lost.style.zIndex, String(Number(p.boxes[0]!.style.zIndex) + 1), "told at last: in its window's layer");
});

test("a window that was never raised or was put behind, and what was found before: left as they are", () => {
  const p = new Page();
  p.area("main");
  p.window("a", 1);
  p.boxes.push({ name: "hidden", style: { left: "1px", top: "1px", width: "5px", height: "5px", zIndex: "" } as CSSStyleDeclaration }, { name: "behind", style: { left: "1px", top: "1px", width: "6px", height: "5px", zIndex: "-1" } as CSSStyleDeclaration });
  p.settle();
  assert.deepEqual([p.boxes.at(-2)!.style.zIndex, p.boxes.at(-1)!.style.zIndex], ["", "-1"]);
  p.elements.set("one more than the page has", { typeName: "wxGLCanvas", screenX: 0, screenY: 0, width: 1, height: 1 });
  p.raise("a");
  assert.equal(p.canvases[1]!.style.zIndex, String(Number(p.boxes[0]!.style.zIndex) + 1));
});
