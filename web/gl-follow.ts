// iS1 ECAD Editor: a window's drawing area moves with the window (CHANGES-IS1-ECAD.md 73), and lies in its window's layer (96). Copied to
// web/standalone/src/lib/is1-gl-follow.ts by scripts/is1-ecad/rebrand.py; started from main.tsx.
//
// Each drawing area of KiCad is a <canvas class="gl-canvas"> of its own beside the windows' boxes, not in them. The wx port places it when wx
// gives it a size (wxGLCanvas::DoSetSize → setGLCanvasRect). A window that is only moved gives its drawing panel the place and size it had, so
// the canvas in that panel heard nothing and stayed where the window had been: Symbol and Footprint Editor, the library browsers, previews in
// dialogs. (The 3D viewer's canvas is in the frame's own layout, which places it each time.)
// wx tells where every one of its windows is (window.wxElementRegistry, the whole subtree on a move): the canvas is put there.
//
// And every canvas but the first gets the highest layer number a browser has (wx.js, createGLCanvas). No window can be raised above that: a newer
// window's drawing showed through an older one in front of it. Here the windows get small numbers in the order they have, and each canvas the one
// right above its window's: below the next window. Menus aren't among them (they lie in the page's body, above all this).

/** What wx says of a window (build/wasm/wx.js, wxElementRegister). */
export interface WxElement {
  typeName: string;
  screenX: number;
  screenY: number;
  width: number;
  height: number;
  /** The frame or dialog it is in, by its key in the registry. */
  topLevelId?: string | null;
  label?: string;
}
/** `wxAt`: where wx.js placed it last, in wx's coordinates; it puts it there again when the page's layout moves (wxReanchor). */
export type GlCanvas = Pick<HTMLElement, "style"> & { wxAt?: [number, number] };

/**
 * Puts each canvas where its wxGLCanvas is; → how many were moved. Both lists are in the order the canvases were made, and each canvas is made and
 * taken away together with its window. If they don't fit together, nothing is touched.
 */
export function followWindows(canvases: GlCanvas[], elements: Iterable<WxElement>): number {
  const wins = [...elements].filter((e) => e.typeName === "wxGLCanvas");
  if (wins.length !== canvases.length) return 0;
  let moved = 0;
  canvases.forEach((c, i) => {
    const w = wins[i]!;
    // No place yet, or a size that is just changing: wx places it itself.
    if (!c.wxAt || parseFloat(c.style.width) !== w.width || parseFloat(c.style.height) !== w.height) return;
    const dx = w.screenX - c.wxAt[0], dy = w.screenY - c.wxAt[1];
    if (!dx && !dy) return;
    c.style.left = `${parseFloat(c.style.left) + dx}px`;
    c.style.top = `${parseFloat(c.style.top) + dy}px`;
    c.wxAt = [w.screenX, w.screenY];
    moved++;
  });
  return moved;
}

/** The main window's drawing areas: below every other window, as wx.js has it for the first one. */
const MAIN_Z = 100;
const FIRST_Z = 1000, STEP = 10;
const px = (v: string) => parseFloat(v) || 0;
type Box = Pick<HTMLElement, "style">;

/**
 * The window each canvas is in: "main", one of `boxes`, or undefined where it can't be told. wx's registry doesn't have the box of a window, so it is
 * found by its place and size. Of several with the same ones (Footprint Editor and 3D viewer both open at 0, 0 with 1280 x 720): the page and the registry
 * both have them in the order they were made. The title decides only while the two lists don't fit together; the registry has none of a frame's (is1.42).
 * The main window is the first that wx made. A canvas never changes its window: what was found stays (`known`), but not while the lists don't fit: a new
 * window's box can still be on its way to the place where an older one lies.
 */
export function windowsOf<B extends Box, C extends GlCanvas>(canvases: C[], boxes: B[], elements: Map<string, WxElement>, known: WeakMap<C, B | "main">, titleOf: (b: B) => string): (B | "main" | undefined)[] {
  const wins = [...elements.values()].filter((e) => e.typeName === "wxGLCanvas");
  const main = [...elements].find(([key, e]) => e.topLevelId === key)?.[1];
  const tops = [...elements].filter(([key, e]) => e.topLevelId === key && e !== main).map(([, e]) => e);
  const near = (a: string, b: number) => Math.abs(px(a) - b) < 1;
  return canvases.map((c, i) => {
    const had = known.get(c);
    if (had) return had;
    const top = wins.length === canvases.length ? elements.get(wins[i]!.topLevelId ?? "") : undefined;
    if (!top || !c.wxAt) return undefined;
    // Where wx's 0, 0 is within the page: the same for the canvas and the boxes.
    const x = px(c.style.left) - c.wxAt[0], y = px(c.style.top) - c.wxAt[1];
    const at = boxes.filter((b) => near(b.style.left, top.screenX + x) && near(b.style.top, top.screenY + y) && near(b.style.width, top.width) && near(b.style.height, top.height));
    const alike = tops.filter((t) => t.screenX === top.screenX && t.screenY === top.screenY && t.width === top.width && t.height === top.height);
    const fit = at.length === alike.length, named = at.filter((b) => titleOf(b) === top.label);
    const found = top === main ? ("main" as const) : fit ? at[alike.indexOf(top)] : at.length === 1 ? at[0] : named.length === 1 ? named[0] : undefined;
    if (found && (fit || found === "main")) known.set(c, found);
    return found;
  });
}

/**
 * Windows in their order (`boxes`: as they lie in the page, which decides between two with the same number), each canvas right above its own; → how many
 * numbers changed. None is while a canvas is shown whose window can't be told: it keeps wx.js's highest number, and a message with a small one would lie behind it.
 */
export function layerWindows<B extends Box, C extends GlCanvas>(boxes: B[], canvases: C[], owners: (B | "main" | undefined)[]): number {
  if (canvases.some((c, i) => !owners[i] && c.style.display !== "none")) return 0;
  let changed = 0;
  const put = (e: Box | GlCanvas, z: number) => {
    if (e.style.zIndex !== String(z)) (e.style.zIndex = String(z)), changed++;
  };
  // One that was never raised, or was put behind everything, stays there.
  const raised = boxes.filter((b) => px(b.style.zIndex) > MAIN_Z).sort((a, b) => px(a.style.zIndex) - px(b.style.zIndex));
  raised.forEach((b, i) => put(b, FIRST_Z + i * STEP));
  canvases.forEach((c, i) => {
    const w = owners[i];
    if (w === "main") put(c, MAIN_Z);
    else if (w) put(c, (px(w.style.zIndex) || 0) + 1);
  });
  return changed;
}

/** Follows from now on: every move of a window before the browser paints it, and a panel that is moved within its window in the next frame. */
export function initGlFollow(): void {
  const doc = document;
  const wx = () => (window as unknown as { wxElementRegistry?: { elements: Map<string, WxElement>; version: number } }).wxElementRegistry;
  const start = (box: Element) => {
    const known = new WeakMap<HTMLCanvasElement, HTMLElement | "main">();
    const follow = () => {
      const canvases = [...box.querySelectorAll<HTMLCanvasElement>(":scope > canvas.gl-canvas")], elements = wx()?.elements ?? new Map<string, WxElement>();
      followWindows(canvases, elements.values());
      const boxes = [...box.querySelectorAll<HTMLElement>(":scope > .window")];
      layerWindows(boxes, canvases, windowsOf(canvases, boxes, elements, known, (b) => b.querySelector(".window-titlebar-text")?.textContent ?? ""));
    };
    const moves = new MutationObserver(follow);
    const watch = (n: Node) => {
      if (n instanceof HTMLElement && n.classList.contains("window")) moves.observe(n, { attributes: true, attributeFilter: ["style"] });
    };
    box.childNodes.forEach(watch);
    // A dialog that opens again gets its old size, and its panels move (Choose Symbol). wx counts every change of its list.
    let seen = 0;
    const look = () => {
      const now = wx()?.version ?? 0;
      if (now !== seen) (seen = now), follow();
      requestAnimationFrame(look);
    };
    look();
    new MutationObserver((all) => (all.forEach((m) => m.addedNodes.forEach(watch)), follow())).observe(box, { childList: true });
  };
  const there = doc.getElementById("window-container");
  if (there) return start(there);
  // The editor's page makes it when a tool opens.
  const look = new MutationObserver(() => {
    const box = doc.getElementById("window-container");
    if (box) look.disconnect(), start(box);
  });
  look.observe(doc.documentElement, { childList: true, subtree: true });
}
