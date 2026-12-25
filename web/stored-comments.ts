// iS1 ECAD Editor: comments pinned to a board or sheet, kept in iS1 PDM as the design's review comments (server/src/ecadComments.ts).
// Copied to web/standalone/src/wasm/collab/is1-stored-comments.ts by scripts/is1-ecad/rebrand.py. No imports: the server, the browser's
// storage, KiCad's items and the clock are handed in (stored-comments-bind.ts; unit test: stored-comments.test.ts).
//
// - What the user writes is shown at once and lies in the browser's storage until the server has it, one entry for each action, under the
//   number the server stores it by. So nothing is lost when the line breaks, the page closes or the answer doesn't come, and nothing is
//   stored twice. What the server refuses for good stays, marked as not saved and with the reason, until its author changes or deletes it.
// - An action that was sent once may be stored although no answer came: a comment is never changed in place then; its correction or its end
//   follows as an action of its own (else the server, which knows the number already, would keep the first words, or a deleted comment).
// - Every action says for whom it is: on a shared computer the page of one user can be open while another one has signed in. The comments belong
//   to whoever the server named first; for anybody else they aren't there, and before that nobody sees, writes or keeps anything here.
// - The server says who may do what, for each comment (`can`); the editor only follows.
// - The board's shared document isn't needed: with it a pin follows its item, without it (a large board) it is where it was put.

export interface StoredMessage { id: string; author: string; body: string; createdAt: number; editedAt: number | null; deleted: boolean; can: { edit: boolean; remove: boolean } }
export interface StoredThread {
  id: string; file: string; number: number; version: number; at: [number, number] | null; item?: string; offset?: [number, number]; sheet?: string; side?: "front" | "back";
  author: string; createdAt: number; resolved: boolean; resolvedBy: string | null; can: { move: boolean; resolve: boolean }; messages: StoredMessage[];
}
export interface Answer { me: string; can: { comment: boolean }; threads: StoredThread[] }
export interface Place { at: [number, number]; item?: string; offset?: [number, number]; side?: "front" | "back" }
export type Op =
  | { op: "create"; client: string; file: string; place: Place; body: string }
  | { op: "reply"; client: string; thread: string; body: string }
  | { op: "edit"; thread: string; message: string; body: string }
  | { op: "move"; thread: string; place: Place }
  | { op: "remove"; thread: string; message: string }
  | { op: "resolve"; thread: string; resolved: boolean };
/** Thrown by `load` and `send`. `status` 0: no answer. */
export class CommentError extends Error {
  readonly status: number;
  /** The server's code; "other-user": somebody else is signed in now, nothing was stored. */
  readonly code: string;
  constructor(status: number, message: string, code = "") {
    super(message);
    this.status = status;
    this.code = code;
  }
}
interface Item {
  id: string;
  op: Op;
  at: number;
  /** Where the thread was, should it be gone when the text comes back unsaved. */
  was?: { file: string; at: [number, number] | null };
  /** The server's last word on it. */
  refused?: string;
  /** It was sent, and nobody knows whether it is stored. */
  sent?: boolean;
}

/** World positions are in the editor's units, places in mm. */
export interface Anchor { itemUuid?: string; pos: { x: number; y: number }; offset?: { x: number; y: number }; filePath?: string; sheetPath?: string }
/** What the comment layer draws (PCBJam's ResolvedThread). */
export interface ShownThread {
  id: string; anchor: Anchor; resolved: boolean; createdBy: string; authorName: string; createdAt: number; rootId: string;
  messages: { id: string; author: string; authorName: string; body: string; createdAt: number; editedAt?: number; mentions?: string[]; moderation?: "removed" }[];
  seen: Record<string, number>; world: { x: number; y: number }; detached: boolean; state: "anchored";
}
export interface Items {
  /** Where the item is, mm; null: not there (any more), or not known. */
  posOf(uuid: string): { x: number; y: number } | null;
  /** The nearest item within `max` mm. */
  nearest(at: { x: number; y: number }, max: number): { uuid: string; x: number; y: number; side?: "front" | "back" } | null;
}
export interface Words { notSaved: string; deleted: string; retry(why: string): string; refused(why: string): string; offline: string }
export interface Deps {
  load(): Promise<Answer>;
  /** `me`: whose it is; the server refuses it when somebody else is signed in. */
  send(op: Op, me: string): Promise<Answer>;
  /** null: this browser keeps nothing. */
  storage: Pick<Storage, "getItem" | "setItem" | "removeItem" | "key" | "length"> | null;
  /** The KiCad project's address, and the editor's own name for the user. */
  project: string;
  user: string;
  words: Words;
  iuPerMm: number;
  newId(): string;
  now(): number;
  after(fn: () => void, ms: number): () => void;
  /** The window is looked at: only then the server is asked again and again. */
  visible(): boolean;
  /** This browser's other windows of the project: something was stored. */
  tellOthers(): void;
  setPins(json: string): void;
  jump(x: number, y: number): void;
  colorOf(author: string): string;
  /** Said when it changes, and first with the server's first answer. Not for demo visitors, and not while somebody else is signed in. */
  available(yes: boolean): void;
}

export const POLL_MS = 30_000;
/** A pin that is being dragged is stored when it lies still. */
export const MOVE_MS = 600;
const RETRY_MS = [3_000, 6_000, 12_000, 25_000, 60_000];
/** Not marked before: storing takes a moment. */
export const MARK_MS = 2_000;
/** Left behind by a window that is gone: this one takes it over. */
export const ORPHAN_MS = 90_000;
/** Worth another try: no answer, signed out, too many at once, a server that is just being replaced. */
const passing = (status: number) => status === 0 || status === 401 || status === 408 || status === 425 || status === 429 || status >= 500;
const messageOf = (op: Op) => (op.op === "create" || op.op === "reply" ? op.client : op.op === "edit" || op.op === "remove" ? op.message : null);
const threadOf = (op: Op) => (op.op === "create" ? op.client : op.thread);

export function createStoredComments(d: Deps, first: { file: string; items: Items | null }) {
  let file = first.file, items = first.items;
  let answer: Answer | null = null;
  /** Whose comments this page writes and keeps: the user of the server's first answer. */
  let owner: string | null = null;
  let here = false, told = false;
  /** The request whose answer is shown was started then: an older one that comes later is dropped. */
  let shownFrom = -1, started = 0;
  let queue: Item[] = [];
  let sending: Item | null = null;
  let tries = 0, waitUntil = 0;
  let stopped = false, saidOffline = false;
  /** Entries this browser couldn't keep: they are lost with the page. */
  const unkept = new Set<string>();
  const prefix = () => `is1-ecad-comment:${d.project}:${owner}:`, seenKey = () => `is1-ecad-seen:${d.project}:${owner}`;
  const threadSubs = new Set<(t: ShownThread[]) => void>(), errorSubs = new Set<(message: string, status: number) => void>(), fileSubs = new Set<(f: { filePath: string }) => void>();
  let shown: ShownThread[] = [], pins = true;
  const say = (message: string, status = 0) => errorSubs.forEach((f) => f(message, status));

  // ---------------------------------------------------------------- the browser's storage
  const keep = (i: Item) => {
    try {
      if (!d.storage) throw new Error("none");
      d.storage.setItem(prefix() + i.id, JSON.stringify(i));
      unkept.delete(i.id);
    } catch {
      unkept.add(i.id);
    }
  };
  const forget = (i: Item) => {
    queue = queue.filter((x) => x !== i);
    unkept.delete(i.id);
    try {
      d.storage?.removeItem(prefix() + i.id);
    } catch {
      /* nothing kept */
    }
  };
  /** What an earlier page left, this one's at the start and another window's once it is old. */
  const takeOver = (minAge: number) => {
    const found: Item[] = [];
    try {
      for (let n = 0; n < (d.storage?.length ?? 0); n++) {
        const key = d.storage!.key(n);
        if (!key?.startsWith(prefix())) continue;
        const i = JSON.parse(d.storage!.getItem(key) ?? "null") as Item | null;
        if (i?.op && i.id && !queue.some((x) => x.id === i.id) && (minAge === 0 || d.now() - i.at >= minAge)) found.push({ ...i, refused: undefined });
      }
    } catch {
      /* not readable: left as it is */
    }
    if (found.length) queue = [...queue, ...found].sort((a, b) => a.at - b.at);
  };
  let seen: Record<string, number> = {};
  const readSeen = () => {
    try {
      seen = (JSON.parse(d.storage?.getItem(seenKey()) ?? "{}") as Record<string, number>) ?? {};
    } catch {
      /* nothing seen yet */
    }
  };

  // ---------------------------------------------------------------- what is shown: the server's threads with what is on its way
  /** Sent already, and perhaps stored: not to be changed in place. */
  const perhapsStored = (i: Item) => i === sending || (!!i.sent && (i.op.op === "create" || i.op.op === "reply"));
  /** The editor knows its user by a name of its own; everybody else by the server's. */
  const nameOf = (author: string) => (author === answer?.me ? d.user : author === d.user ? `${author} ` : author);
  function merged(): StoredThread[] {
    if (!here || !answer) return [];
    const list: StoredThread[] = answer.threads.map((t) => ({ ...t, messages: [...t.messages] }));
    const me = answer.me;
    const own = (id: string, body: string, at: number): StoredMessage => ({ id, author: me, body, createdAt: at, editedAt: null, deleted: false, can: { edit: true, remove: true } });
    for (const i of queue) {
      const op = i.op, t = list.find((x) => x.id === threadOf(op));
      if (op.op === "create") {
        if (!t) list.push({ id: op.client, file: op.file, number: 0, version: 0, ...op.place, author: me, createdAt: i.at, resolved: false, resolvedBy: null, can: { move: true, resolve: true }, messages: [own(op.client, op.body, i.at)] });
        continue;
      }
      const m = t?.messages.find((x) => x.id === messageOf(op));
      if (op.op === "reply" && t) {
        if (!m) t.messages.push(own(op.client, op.body, i.at));
      } else if (op.op === "edit" && t && m && !m.deleted) t.messages[t.messages.indexOf(m)] = { ...m, body: op.body, editedAt: i.at };
      else if (op.op === "reply" || op.op === "edit") {
        // Its thread is gone: the text stays with its author, at the thread's place.
        const at = i.was ?? { file, at: null };
        list.push({ id: i.id, file: at.file, number: 0, version: 0, at: at.at, author: me, createdAt: i.at, resolved: false, resolvedBy: null, can: { move: false, resolve: false }, messages: [own(i.id, op.body, i.at)] });
      } else if (op.op === "move" && t) Object.assign(t, { item: undefined, offset: undefined, side: undefined }, op.place);
      else if (op.op === "resolve" && t) t.resolved = op.resolved;
      else if (op.op === "remove" && t && m) {
        if (t.messages[0] === m && t.messages.length === 1) list.splice(list.indexOf(t), 1);
        else if (t.messages[0] === m) t.messages[0] = { ...m, body: "", deleted: true, can: { edit: false, remove: false } };
        else t.messages.splice(t.messages.indexOf(m), 1);
      }
    }
    return list;
  }
  const iu = d.iuPerMm;
  function show(t: StoredThread): ShownThread {
    const item = t.item && t.at ? items?.posOf(t.item) : null;
    const [x, y] = item ? [item.x + (t.offset?.[0] ?? 0), item.y + (t.offset?.[1] ?? 0)] : (t.at ?? [NaN, NaN]);
    const me = owner ?? d.user;
    return {
      id: t.id, resolved: t.resolved, createdBy: nameOf(t.author), authorName: t.author, createdAt: t.createdAt, rootId: t.messages[0]!.id,
      anchor: { pos: { x: x * iu, y: y * iu }, filePath: t.file, ...(t.sheet ? { sheetPath: t.sheet } : {}) },
      messages: t.messages.map((m) => ({
        id: m.id, author: nameOf(m.author), authorName: m.author, body: m.deleted ? d.words.deleted : m.body, createdAt: m.createdAt,
        ...(m.editedAt === null ? {} : { editedAt: m.editedAt }), ...(m.deleted ? { moderation: "removed" as const } : {}),
        ...(m.body.toLowerCase().includes(`@${me.toLowerCase()}`) ? { mentions: [d.user] } : {}),
      })),
      seen: { [d.user]: seen[t.id] ?? 0 }, world: { x: x * iu, y: y * iu }, detached: false, state: "anchored",
    };
  }
  const placed = (t: ShownThread) => Number.isFinite(t.world.x) && Number.isFinite(t.world.y);
  const unread = (t: ShownThread) => !t.resolved && t.messages.some((m) => m.author !== d.user && m.createdAt > (t.seen[d.user] ?? 0));
  const pushPins = () =>
    d.setPins(JSON.stringify({
      pins: !pins ? [] : shown.filter((t) => !t.resolved && placed(t)).map((t) => ({ id: t.id, name: t.createdBy, x: t.world.x, y: t.world.y, color: d.colorOf(t.createdBy), resolved: false, unread: unread(t) })),
    }));
  const refresh = () => {
    if (stopped || owner === null) return;
    shown = merged().filter((t) => t.file === file).sort((a, b) => a.createdAt - b.createdAt || (a.id < b.id ? -1 : 1)).map(show);
    pushPins();
    threadSubs.forEach((f) => f(shown));
  };

  // ---------------------------------------------------------------- the server
  /** False: a newer question was answered before; what this one says may be missing there. */
  const take = (a: Answer, from: number) => {
    if (from < shownFrom) return false;
    shownFrom = from;
    answer = a;
    if (owner === null && a.can.comment) {
      owner = a.me;
      readSeen();
      takeOver(0);
    }
    const now = a.can.comment && a.me === owner;
    if (now !== here || !told) d.available((here = now));
    told = true;
    // A demo visitor, or no right at all: nothing more is asked for.
    if (owner === null) controller.destroy();
    return true;
  };
  let loading = false;
  async function load() {
    if (stopped || loading) return;
    loading = true;
    const from = ++started;
    try {
      const a = await d.load();
      if (stopped) return;
      saidOffline = false;
      take(a, from);
      if (here) takeOver(ORPHAN_MS);
      refresh();
      void flush();
    } catch (e) {
      // Said once: the comments shown may be old, and what is written waits.
      if (!stopped && !saidOffline) (saidOffline = true), say(d.words.offline, e instanceof CommentError ? e.status : 0);
      // Nothing is sent before it is known who is signed in.
      if (!stopped && !answer) d.after(() => void load(), RETRY_MS[1]!);
    } finally {
      loading = false;
    }
  }
  /** The next action to be sent; what hangs on one that is refused or still lies here waits for it. */
  const next = (): Item | null => {
    const held = new Set<string>();
    for (const i of queue) {
      const thread = threadOf(i.op);
      if (!i.refused && !held.has(thread) && !(i.op.op === "move" && d.now() - i.at < MOVE_MS)) return i;
      if (!i.refused || i.op.op === "create") held.add(thread);
    }
    return null;
  };
  let stopWaiting: (() => void) | null = null;
  const later = (ms: number) => {
    stopWaiting?.();
    stopWaiting = d.after(() => {
      stopWaiting = null;
      void flush();
    }, ms);
  };
  async function flush(): Promise<void> {
    while (!stopped && !sending && here && owner !== null) {
      if (d.now() < waitUntil) return later(waitUntil - d.now());
      const i = next();
      if (!i) {
        if (queue.some((x) => x.op.op === "move" && !x.refused)) later(MOVE_MS);
        return;
      }
      if (!current(i)) {
        void load();
        continue;
      }
      sending = i;
      const before = !!i.sent; // an earlier try may have stored it, whatever the answer to this one is
      i.sent = true;
      keep(i);
      const from = ++started;
      try {
        const a = await d.send(i.op, owner);
        tries = 0;
        forget(i);
        if (!take(a, from)) void load();
        d.tellOthers();
      } catch (e) {
        const status = e instanceof CommentError ? e.status : 0, why = e instanceof Error ? e.message : String(e);
        if (e instanceof CommentError && e.code === "other-user") {
          // Another user has signed in meanwhile: theirs are shown, these wait for their author.
          i.sent = before;
          keep(i);
          waitUntil = d.now() + RETRY_MS[0]!;
          void load();
        } else if (passing(status)) {
          waitUntil = d.now() + RETRY_MS[Math.min(tries++, RETRY_MS.length - 1)]!;
          if (tries === 1) say(d.words.retry(why), status);
        } else if (i.op.op === "create" || i.op.op === "reply" || i.op.op === "edit") {
          i.refused = why;
          i.sent = before; // a clear no: this try stored nothing
          keep(i);
          say(d.words.refused(why), status);
        } else {
          // Only words are kept: the server's state of a pin or a tick is shown again.
          forget(i);
          if (!(i.op.op === "remove" && status === 404)) say(why, status);
          void load();
        }
      } finally {
        sending = null;
      }
      refresh();
    }
  }
  /** Another window may have taken an entry over, changed or finished it: what the storage has counts. False: it is done. */
  const current = (i: Item): boolean => {
    if (unkept.has(i.id)) return true;
    try {
      const text = d.storage?.getItem(prefix() + i.id);
      if (!text) {
        queue = queue.filter((x) => x !== i);
        return false;
      }
      Object.assign(i, { refused: undefined }, JSON.parse(text) as Item);
      return !i.refused;
    } catch {
      return true;
    }
  };
  /** Before an entry is changed in place: another window may have sent it meanwhile, or finished it. */
  const fresh = () => {
    for (const i of queue) {
      if (i === sending || unkept.has(i.id)) continue;
      try {
        const text = d.storage?.getItem(prefix() + i.id);
        if (text) Object.assign(i, JSON.parse(text) as Item);
        else i.sent = true;
      } catch {
        /* not readable: what this window knows */
      }
    }
  };
  const add = (op: Op, was?: Item["was"]) => {
    const i: Item = { id: d.newId(), op, at: Math.max(d.now(), (queue.at(-1)?.at ?? 0) + 1), ...(was ? { was } : {}) };
    queue.push(i);
    keep(i);
    refresh();
    void flush();
    // The mark "not saved yet" comes by itself when it takes long.
    d.after(() => queue.includes(i) && refresh(), MARK_MS + 50);
  };
  /** An action that still lies here, so that it can be changed instead of followed by another. */
  const waiting = (test: (op: Op) => boolean) => [...queue].reverse().find((i) => !perhapsStored(i) && test(i.op));
  const change = (i: Item, op: Op) => {
    i.op = op;
    i.refused = undefined;
    keep(i);
    refresh();
    void flush();
  };
  const thread = (id: string) => merged().find((t) => t.id === id);
  const whereOf = (t: StoredThread | undefined) => (t ? { file: t.file, at: t.at } : undefined);
  const sides = new WeakMap<Anchor, "front" | "back">();
  const placeOf = (a: Anchor): Place => ({
    at: [a.pos.x / iu, a.pos.y / iu],
    ...(a.itemUuid ? { item: a.itemUuid, ...(a.offset ? { offset: [a.offset.x / iu, a.offset.y / iu] as [number, number] } : {}) } : {}),
    ...(sides.has(a) ? { side: sides.get(a)! } : {}),
  });

  const controller = {
    /** iS1: kept in iS1 PDM. What it can't keep (reactions, reports) isn't offered. */
    stored: true as const,
    mode: () => "comment" as const,
    threads: () => shown,
    subscribe: (f: (t: ShownThread[]) => void) => (threadSubs.add(f), () => void threadSubs.delete(f)),
    subscribeErrors: (f: (message: string, status: number) => void) => (errorSubs.add(f), () => void errorSubs.delete(f)),
    canEditMessage: (t: { id: string }, id: string) => !!thread(t.id)?.messages.find((m) => m.id === id)?.can.edit,
    canRemoveMessage: (t: { id: string }, id: string) => !!thread(t.id)?.messages.find((m) => m.id === id)?.can.remove,
    canManageThread: (t: { id: string }) => !!thread(t.id)?.can.resolve,
    canMoveThread: (t: { id: string }) => !!thread(t.id)?.can.move,
    /** Why a message isn't stored yet; null: it is. */
    notSaved(id: string): string | null {
      const i = queue.find((x) => (messageOf(x.op) === id || x.id === id) && x.op.op !== "remove");
      if (!i) return null;
      if (i.refused) return `${d.words.notSaved}: ${i.refused}`;
      return tries > 0 || d.now() - i.at >= MARK_MS ? d.words.notSaved : null;
    },
    /** Words that would be lost with the page. */
    unkept: () => queue.some((i) => unkept.has(i.id) && i.op.op !== "move" && i.op.op !== "resolve"),
    anchorAt(world: { x: number; y: number }, maxIu: number): Anchor {
      const near = items?.nearest({ x: world.x / iu, y: world.y / iu }, maxIu / iu);
      const a: Anchor = { pos: { x: world.x, y: world.y }, filePath: file, ...(near ? { itemUuid: near.uuid, offset: { x: world.x - near.x * iu, y: world.y - near.y * iu } } : {}) };
      if (near?.side) sides.set(a, near.side);
      return a;
    },
    create(a: Anchor, body: string): string {
      if (!here) return "";
      const client = d.newId();
      add({ op: "create", client, file, place: placeOf(a), body });
      return client;
    },
    reply(id: string, body: string): void {
      const t = thread(id);
      if (t) add({ op: "reply", client: d.newId(), thread: id, body }, whereOf(t));
    },
    edit(id: string, message: string, body: string): boolean {
      fresh();
      if (!body.trim() || !thread(id)?.messages.find((m) => m.id === message)?.can.edit) return false;
      const i = waiting((op) => (op.op === "create" || op.op === "reply" || op.op === "edit") && messageOf(op) === message) ?? queue.find((x) => !perhapsStored(x) && x.id === message);
      if (i) change(i, { ...i.op, body } as Op);
      else add({ op: "edit", thread: id, message, body }, whereOf(thread(id)));
      return true;
    },
    remove(id: string, message: string): "removed" | "thread-deleted" | false {
      fresh();
      const t = thread(id);
      if (!t?.messages.find((m) => m.id === message)?.can.remove) return false;
      const root = t.messages[0]!.id === message, onServer = !!answer?.threads.some((x) => x.messages.some((m) => m.id === message));
      // Sent and not answered: it may be stored, so the server is told. Never sent: it goes, with what was to follow it.
      const onItsWay = queue.some((x) => perhapsStored(x) && messageOf(x.op) === message);
      for (const i of queue.filter((x) => x !== sending && (messageOf(x.op) === message || x.id === message || (root && !onServer && threadOf(x.op) === id)))) forget(i);
      if (onServer || onItsWay) add({ op: "remove", thread: id, message });
      else refresh();
      return root && (t.messages.length === 1 || !onServer) ? "thread-deleted" : "removed";
    },
    deleteThread(id: string): void {
      const t = thread(id);
      if (t) controller.remove(id, t.messages[0]!.id);
    },
    setResolved(id: string, resolved: boolean): void {
      if (!thread(id)?.can.resolve) return;
      const i = waiting((op) => op.op === "resolve" && op.thread === id);
      if (i) change(i, { op: "resolve", thread: id, resolved });
      else add({ op: "resolve", thread: id, resolved });
    },
    moveThread(id: string, a: Anchor): void {
      fresh();
      if (!thread(id)?.can.move) return;
      const place = placeOf(a), c = waiting((op) => op.op === "create" && op.client === id), i = waiting((op) => op.op === "move" && op.thread === id);
      if (c) return change(c, { ...(c.op as Op & { op: "create" }), place });
      if (!i) return add({ op: "move", thread: id, place });
      i.at = Math.max(d.now(), i.at + 1); // lies still from now on
      change(i, { op: "move", thread: id, place });
    },
    markSeen(id: string): void {
      const t = shown.find((x) => x.id === id);
      if (!t || !unread(t)) return;
      seen[id] = Math.max(...t.messages.map((m) => m.createdAt));
      try {
        d.storage?.setItem(seenKey(), JSON.stringify(seen));
      } catch {
        /* unread again at the next opening */
      }
      refresh();
    },
    toggleReaction: () => undefined,
    report: async () => false,
    setPinsVisible: (v: boolean) => ((pins = v), pushPins()),
    pinsVisible: () => pins,
    setDetachedPinsVisible: () => undefined,
    detachedPinsVisible: () => false,
    document: () => ({ filePath: file }),
    subscribeDocument: (f: (x: { filePath: string }) => void) => (fileSubs.add(f), () => void fileSubs.delete(f)),
    /** Another sheet is shown, or the board's document has come. */
    show(nextFile: string, nextItems: Items | null): void {
      const other = nextFile !== file;
      file = nextFile;
      items = nextItems;
      refresh();
      if (other) fileSubs.forEach((f) => f({ filePath: file }));
    },
    itemsMoved: () => refresh(),
    colorFor: (author: string) => d.colorOf(author),
    jumpTo(id: string): void {
      const t = shown.find((x) => x.id === id);
      if (t && placed(t)) d.jump(t.world.x, t.world.y);
    },
    /** Ask the server now: the window came to the front, another one stored something, the line is back. */
    look(): void {
      waitUntil = 0;
      void load();
      void flush();
    },
    destroy(): void {
      stopped = true;
      stopWaiting?.();
      stopPolling?.();
      threadSubs.clear();
      errorSubs.clear();
      fileSubs.clear();
      if (owner === null) return; // no pin was ever set
      try {
        d.setPins(JSON.stringify({ pins: [] }));
      } catch {
        /* the engine is gone already */
      }
    },
  };
  let stopPolling: (() => void) | null = null;
  const poll = () => {
    stopPolling = d.after(() => {
      if (d.visible()) void load();
      if (!stopped) poll();
    }, POLL_MS);
  };
  void load();
  poll();
  return controller;
}
export type StoredComments = ReturnType<typeof createStoredComments>;
