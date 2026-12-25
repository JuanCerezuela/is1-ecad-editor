// iS1 ECAD Editor: while a file's opening waits on a message of KiCad's, only the message is used (CHANGES-IS1-ECAD.md 98). Copied to
// web/standalone/src/lib/is1-load-message.ts by scripts/is1-ecad/rebrand.py; started from main.tsx, before KiCad listens.
//
// On a desktop KiCad's message boxes hold the whole program until they are answered. In the browser the rest of the editor went on: menus, tools
// and keys worked on a file that was read by half, and Place Symbol then ended the engine in older browsers (B-066). Here presses and keys that are
// for the rest of the editor go nowhere until the message is answered. What isn't KiCad's (the page's own panels) isn't touched.

// And Enter answers a message (B-176): the focused button of a KiCad message box is pressed. The engine cancels the browser's own Enter there
// (wxwidgets src/wasm/app.cpp KeyCallback: every key that isn't a plain character), and its button only listens for clicks (src/wasm/button.cpp). Space
// is a plain character, so the browser presses the button itself. Only KiCad's message boxes: in "Set Hotkey" Enter is a key like any other. And only
// where nothing can be chosen wrongly: the message has one button, or the user went to the button with Tab or an arrow.

export interface Rect { left: number; top: number; right: number; bottom: number }

/** A press at x, y on KiCad's main window: it is for the message (or a menu, or a list above it) if one lies there. KiCad finds out itself which. */
export const pressPasses = (x: number, y: number, above: Rect[]): boolean => above.some((r) => x >= r.left && x <= r.right && y >= r.top && y <= r.bottom);

const ANSWERS = new Set(["Enter", "NumpadEnter", " ", "Escape", "Tab", "Shift", "ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"]);
/** A key while the message is up: it answers it, copies its text, or is typed into a field. */
export const keyPasses = (e: Pick<KeyboardEvent, "key" | "ctrlKey" | "metaKey" | "altKey">, inField: boolean): boolean =>
  inField || (ANSWERS.has(e.key) && !e.ctrlKey && !e.metaKey && !e.altKey) || ((e.ctrlKey || e.metaKey) && /^c$/i.test(e.key));

interface El { typeName: string; visible: boolean; screenX: number; screenY: number; width: number; height: number }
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

/** KiCad's entry for a window on the page: the same place and size (KiCad's own, from the main canvas' corner). Its list has no titles, and more than one dialog can be open. */
function entryOf(w: Element, win: Pick<Win, "wxElementRegistry" | "document">): El | undefined {
  const base = win.document.getElementById("canvas")?.getBoundingClientRect(), r = w.getBoundingClientRect();
  if (!base || !r.width) return undefined;
  const near = (a: number, b: number) => Math.abs(a - b) <= 2;
  const same = [...(win.wxElementRegistry?.elements.values() ?? [])].filter((x) => x.visible && /Dialog|Frame/i.test(x.typeName) && near(x.screenX, r.left - base.left) && near(x.screenY, r.top - base.top) && near(x.width, r.width) && near(x.height, r.height));
  return same.length === 1 ? same[0] : undefined;
}
/** The button that Enter presses: focused, in a message box of KiCad's; the only one there, or one the user went to (`went`). */
export function buttonForEnter(e: Pick<KeyboardEvent, "key" | "ctrlKey" | "metaKey" | "altKey" | "shiftKey" | "isComposing" | "target">, win: Pick<Win, "wxElementRegistry" | "document">, went: (w: Element) => boolean = () => false): HTMLButtonElement | null {
  if (e.key !== "Enter" || e.ctrlKey || e.metaKey || e.altKey || e.shiftKey || e.isComposing) return null;
  const b = (e.target as Partial<Element> | null)?.closest?.("button.wx-dom-control") as HTMLButtonElement | null | undefined;
  const w = b?.closest(".window.toplevel");
  if (!b || b.disabled || !w || !/MessageDialog/.test(entryOf(w, win)?.typeName ?? "")) return null;
  return w.querySelectorAll("button.wx-dom-control").length === 1 || went(w) ? b : null;
}

export function initLoadMessage(win: Win = window as Win): void {
  const doc = win.document;
  const waits = () => loadWaits(win, () => inSight(doc, win.innerWidth, win.innerHeight));
  const stop = (e: Event) => (e.preventDefault(), e.stopImmediatePropagation());
  // Its release belongs to it, and not to whatever has the keyboard once the message is gone. A key held down answers one message, not the next one, too.
  let pressed = false;
  const went = new WeakSet<Element>();
  win.addEventListener("keydown", (e) => {
    if (/^(Tab|Arrow)/.test(e.key)) {
      const w = (e.target as Partial<Element> | null)?.closest?.(".window.toplevel");
      if (w) went.add(w);
    }
    if (e.key !== "Enter") return;
    if (pressed && e.repeat) return stop(e);
    pressed = false;
    const b = buttonForEnter(e, win, (w) => went.has(w));
    if (!b) return;
    stop(e);
    pressed = true;
    if (!e.repeat) b.click();
  }, { capture: true });
  win.addEventListener("keyup", (e) => {
    if (e.key === "Enter" && pressed) stop(e), (pressed = false);
  }, { capture: true });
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
