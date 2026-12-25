// iS1 ECAD Editor: a window's drawing area moves with the window (CHANGES-IS1-ECAD.md 73). Copied to
// web/standalone/src/lib/is1-gl-follow.ts by scripts/is1-ecad/rebrand.py; started from main.tsx.
//
// Each drawing area of KiCad is a <canvas class="gl-canvas"> of its own beside the windows' boxes, not in them. The wx port places it when wx
// gives it a size (wxGLCanvas::DoSetSize → setGLCanvasRect). A window that is only moved gives its drawing panel the place and size it had, so
// the canvas in that panel heard nothing and stayed where the window had been: Symbol and Footprint Editor, the library browsers, previews in
// dialogs. (The 3D viewer's canvas is in the frame's own layout, which places it each time.)
// wx tells where every one of its windows is (window.wxElementRegistry, the whole subtree on a move): the canvas is put there.

/** What wx says of a window (build/wasm/wx.js, wxElementRegister). */
export interface WxElement {
  typeName: string;
  screenX: number;
  screenY: number;
  width: number;
  height: number;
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

/** Follows from now on: every move of a window before the browser paints it, and a panel that is moved within its window in the next frame. */
export function initGlFollow(): void {
  const doc = document;
  const wx = () => (window as unknown as { wxElementRegistry?: { elements: Map<string, WxElement>; version: number } }).wxElementRegistry;
  const start = (box: Element) => {
    const follow = () => void followWindows([...box.querySelectorAll<HTMLCanvasElement>(":scope > canvas.gl-canvas")], wx()?.elements.values() ?? []);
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
    new MutationObserver((all) => all.forEach((m) => m.addedNodes.forEach(watch))).observe(box, { childList: true });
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
