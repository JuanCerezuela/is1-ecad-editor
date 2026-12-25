// iS1 ECAD Editor: the comments kept in iS1 PDM (stored-comments.ts) in the editor's page: its server, the browser's storage, KiCad's items,
// pins and view. Copied to web/standalone/src/wasm/collab/is1-stored-comments-bind.ts by scripts/is1-ecad/rebrand.py.
import { args, colorForUser, field, kicadItemsMap, yToItemUnchecked } from "@pcbjam/shared";
import type * as Y from "yjs";
import { API_BASE_URL, commentAuthor, currentScope } from "@/lib/config";
import { pageLanguage } from "@/lib/is1-languages";
import { IU_PER_MM, type CommentPinsModule, type CommentsController } from "./comments";
import { type Answer, CommentError, createStoredComments, type Items, type Op, type Words } from "./is1-stored-comments";

const WORDS: Record<string, Words> = {
  en: { notSaved: "not saved yet", deleted: "(deleted)", retry: (why) => `Your comment isn't saved yet and will be sent again: ${why}`, refused: (why) => `Your comment isn't saved: ${why}`, offline: "The comments can't be loaded right now; what you write is kept in this browser until they can" },
  de: { notSaved: "noch nicht gespeichert", deleted: "(gelöscht)", retry: (why) => `Ihr Kommentar ist noch nicht gespeichert und wird erneut gesendet: ${why}`, refused: (why) => `Ihr Kommentar ist nicht gespeichert: ${why}`, offline: "Die Kommentare lassen sich gerade nicht laden; was Sie schreiben, bleibt so lange in diesem Browser" },
  es: { notSaved: "aún sin guardar", deleted: "(eliminado)", retry: (why) => `Tu comentario aún no está guardado y se volverá a enviar: ${why}`, refused: (why) => `Tu comentario no está guardado: ${why}`, offline: "Los comentarios no se pueden cargar ahora; lo que escribas se conserva en este navegador hasta entonces" },
};

/** Where KiCad's items are, from the shared document; a large board has none, and its pins stay where they were put. */
function itemsOf(doc: Y.Doc | undefined, tool: string): Items | null {
  if (!doc) return null;
  const map = kicadItemsMap(doc);
  const at = (ym: Y.Map<unknown>) => {
    const item = yToItemUnchecked(ym), [x, y] = args(field(item.body, "at") ?? []).map(Number);
    return Number.isFinite(x) && Number.isFinite(y) ? { x: x!, y: y!, item } : null;
  };
  return {
    posOf(uuid) {
      const ym = map.get(uuid);
      return ym ? at(ym) : null;
    },
    nearest(p, max) {
      let best: { uuid: string; x: number; y: number; side?: "front" | "back" } | null = null, far = max * max;
      for (const [uuid, ym] of map) {
        if (ym.get("parent")) continue; // a footprint's own drawings: their places are the footprint's
        const i = at(ym);
        if (!i) continue;
        const d = (i.x - p.x) ** 2 + (i.y - p.y) ** 2;
        if (d > far || (best && d === far)) continue;
        const layer = tool === "pcbnew" ? args(field(i.item.body, "layer") ?? [])[0] : undefined;
        far = d;
        best = { uuid, x: i.x, y: i.y, ...(layer?.startsWith("B.") ? { side: "back" as const } : layer?.startsWith("F.") ? { side: "front" as const } : {}) };
      }
      return best;
    },
  };
}

export interface BoundComments extends CommentsController {
  /** Another sheet is shown, or the board's document has come. */
  rebind(doc: Y.Doc | undefined, file: string): void;
}

export function bindStoredComments(o: { mod: CommentPinsModule; tool: string; project: string; file: string; doc: Y.Doc | undefined; available(yes: boolean): void }): BoundComments {
  const url = `${API_BASE_URL}/api/scopes/${encodeURIComponent(currentScope())}/projects/${encodeURIComponent(o.project)}/comments`;
  const ask = async (init: RequestInit): Promise<Answer> => {
    let r: Response;
    try {
      r = await fetch(url, { credentials: "include", cache: "no-store", signal: AbortSignal.timeout(30_000), ...init });
    } catch (e) {
      throw new CommentError(0, e instanceof Error ? e.message : String(e));
    }
    const body = (await r.json().catch(() => null)) as (Answer & { message?: string; code?: string }) | null;
    if (!r.ok || !Array.isArray(body?.threads)) throw new CommentError(r.ok ? 502 : r.status, body?.message ?? `HTTP ${r.status}`, body?.code);
    return body;
  };
  let storage: Storage | null = null;
  try {
    storage = window.localStorage;
  } catch {
    /* a browser that keeps nothing: said before the page goes */
  }
  const others = typeof BroadcastChannel === "function" ? new BroadcastChannel(`is1-ecad-comments:${o.project}`) : null;
  const words = WORDS[pageLanguage().slice(0, 2).toLowerCase()] ?? WORDS.en!;
  const inner = createStoredComments(
    {
      load: () => ask({}),
      // keepalive: a page closed right after the words were written still gets them through.
      send: (op: Op, me: string) => ask({ method: "POST", keepalive: true, headers: { "Content-Type": "application/json", "X-IWP": "1" }, body: JSON.stringify({ ...op, me }) }),
      storage, project: o.project, user: commentAuthor().id, words, iuPerMm: IU_PER_MM[o.tool] ?? 1e6,
      newId: () => crypto.randomUUID(), now: () => Date.now(),
      after: (fn, ms) => {
        const t = setTimeout(fn, ms);
        return () => clearTimeout(t);
      },
      visible: () => typeof document === "undefined" || document.visibilityState === "visible",
      tellOthers: () => others?.postMessage("stored"),
      setPins: (json) => o.mod.kicadCollabSetPins(json),
      jump: (x, y) => o.mod.kicadCollabSetViewport(x, y),
      colorOf: colorForUser,
      available: o.available,
    },
    { file: o.file, items: itemsOf(o.doc, o.tool) },
  );
  // A pin follows its item: looked at again when items change.
  let stopWatching: () => void = () => undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const watch = (doc: Y.Doc | undefined) => {
    stopWatching();
    stopWatching = () => undefined;
    if (!doc) return;
    const map = kicadItemsMap(doc), changed = () => (timer ??= setTimeout(() => ((timer = undefined), inner.itemsMoved()), 60));
    map.observeDeep(changed);
    stopWatching = () => map.unobserveDeep(changed);
  };
  watch(o.doc);
  o = { ...o, doc: undefined }; // what the functions here keep of `o` must not hold a document that goes
  const look = () => document.visibilityState === "visible" && inner.look();
  const leaving = (e: BeforeUnloadEvent) => {
    if (inner.unkept()) e.preventDefault();
  };
  if (others) others.onmessage = () => inner.look();
  document.addEventListener("visibilitychange", look);
  window.addEventListener("online", look);
  window.addEventListener("focus", look);
  window.addEventListener("beforeunload", leaving);
  return {
    ...(inner as unknown as CommentsController),
    // (PCBJam's own way to another sheet; ours is rebind.)
    setDocument: (doc, file) => (watch(doc), inner.show(file, itemsOf(doc, o.tool))),
    rebind: (doc, file) => (watch(doc), inner.show(file, itemsOf(doc, o.tool))),
    destroy() {
      stopWatching();
      clearTimeout(timer);
      others?.close();
      document.removeEventListener("visibilitychange", look);
      window.removeEventListener("online", look);
      window.removeEventListener("focus", look);
      window.removeEventListener("beforeunload", leaving);
      inner.destroy();
    },
  };
}
