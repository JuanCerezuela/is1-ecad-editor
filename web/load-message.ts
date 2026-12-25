// iS1 ECAD Editor: while a file's opening waits on a message of KiCad's, only the message is used (CHANGES-IS1-ECAD.md 98). Copied to
// web/standalone/src/lib/is1-load-message.ts by scripts/is1-ecad/rebrand.py; started from main.tsx, before KiCad listens.
//
// On a desktop KiCad's message boxes hold the whole program until they are answered. In the browser the rest of the editor went on: menus, tools
// and keys worked on a file that was read by half, and Place Symbol then ended the engine in older browsers (B-066). Here presses and keys that are
// for the rest of the editor go nowhere until the message is answered. What isn't KiCad's (the page's own panels) isn't touched.

export interface Rect { left: number; top: number; right: number; bottom: number }

/** A press at x, y on KiCad's main window: it is for the message (or a menu, or a list above it) if one lies there. KiCad finds out itself which. */
export const pressPasses = (x: number, y: number, above: Rect[]): boolean => above.some((r) => x >= r.left && x <= r.right && y >= r.top && y <= r.bottom);

const ANSWERS = new Set(["Enter", "NumpadEnter", " ", "Escape", "Tab", "Shift", "ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"]);
/** A key while the message is up: it answers it, copies its text, or is typed into a field. */
export const keyPasses = (e: Pick<KeyboardEvent, "key" | "ctrlKey" | "metaKey" | "altKey">, inField: boolean): boolean =>
  inField || (ANSWERS.has(e.key) && !e.ctrlKey && !e.metaKey && !e.altKey) || ((e.ctrlKey || e.metaKey) && /^c$/i.test(e.key));

interface El { typeName: string; visible: boolean }
type Win = Window & { Module?: { kicadOpenFileBusy?: () => boolean }; wxElementRegistry?: { elements: Map<string, El> } };

/** A window of KiCad's that the user can see and reach. */
const inSight = (doc: Document, w: number, h: number) => [...doc.querySelectorAll<HTMLElement>("#window-container > .window.toplevel")].some((e) => {
  const r = e.getBoundingClientRect();
  return getComputedStyle(e).display !== "none" && r.width > 0 && r.height > 0 && r.right > 0 && r.bottom > 0 && r.left < w && r.top < h;
});

/** A file is being opened, and a dialog of KiCad's waits (a progress window doesn't). `shown`: one that is only in KiCad's list holds nothing back, for nobody could answer it. */
export function loadWaits(win: Pick<Win, "Module" | "wxElementRegistry">, shown: () => boolean): boolean {
  try {
    if (win.Module?.kicadOpenFileBusy?.() !== true) return false;
  } catch {
    return false;
  }
  return [...(win.wxElementRegistry?.elements.values() ?? [])].some((e) => e.visible && /Dialog/.test(e.typeName) && !/Progress/i.test(e.typeName)) && shown();
}

export function initLoadMessage(win: Win = window as Win): void {
  const doc = win.document;
  const waits = () => loadWaits(win, () => inSight(doc, win.innerWidth, win.innerHeight));
  const stop = (e: Event) => (e.preventDefault(), e.stopImmediatePropagation());
  const main = (t: EventTarget | null) => t instanceof Element && !!t.closest("#main-window");
  // A press' end always gets through: what began before the message came must end.
  for (const type of ["pointerdown", "mousedown", "touchstart", "wheel", "click", "dblclick", "contextmenu"])
    win.addEventListener(type, (e) => {
      if (!main(e.target) || !waits()) return;
      const at = (e as TouchEvent).touches?.[0] ?? (e as MouseEvent);
      const above = [...doc.querySelectorAll<HTMLElement>("#window-container > .window")].filter((w) => w.style.display !== "none").map((w) => w.getBoundingClientRect());
      if (!pressPasses(at.clientX, at.clientY, above)) stop(e);
    }, { capture: true, passive: false });
  for (const type of ["keydown", "keypress"])
    win.addEventListener(type, (e) => {
      const t = e.target, own = t === doc.body || t === doc.documentElement || main(t) || (t instanceof Element && !!t.closest("#window-container"));
      const field = t instanceof HTMLTextAreaElement || (t instanceof HTMLInputElement && !["button", "checkbox", "radio"].includes(t.type));
      if (own && waits() && !keyPasses(e as KeyboardEvent, field)) stop(e);
    }, { capture: true });
}
