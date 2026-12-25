// iS1 ECAD Editor: what the editor's page does when a board's shared document goes while the board stays open (late-release.ts). Copied to
// web/standalone/src/wasm/collab/is1-late-page.ts by scripts/is1-ecad/rebrand.py; patches/pcbjam/0058 has the calls in WasmTool.tsx. No imports.

export interface ViewPlace { cx: number; cy: number; scale: number; w: number; h: number }
interface EngineCalls { onViewport?: (cx: number, cy: number, scale: number, w: number, h: number) => void }

/** The page's own handle of the presence (for tests) holds its room, and that the whole document: it goes with the presence. */
export function forgetPresence(win: object): void {
  delete (win as { __pcbjamPresence?: unknown }).__pcbjamPresence;
}

/**
 * The comments' pins lie over the drawing and move with the view. KiCad tells the view's place at one point only: to the presence while there is one
 * (`presence`; it passes it on), and to nobody once it went with the document. Then to `seen`. Asked each time the document comes or goes.
 */
export function pinsFollowView(win: object, presence: boolean, seen: (vp: ViewPlace) => void): void {
  if (presence) return;
  const w = win as { kicadCollab?: EngineCalls };
  w.kicadCollab = { ...w.kicadCollab, onViewport: (cx, cy, scale, vw, vh) => seen({ cx, cy, scale, w: vw, h: vh }) };
}
