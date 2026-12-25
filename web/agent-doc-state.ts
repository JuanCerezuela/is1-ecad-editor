// iS1 ECAD Editor: a fingerprint of the open design, for what is only true while it hasn't changed: the last DRC and
// ERC, the board an autorouter was given. Copied to web/standalone/src/lib/agent-doc-state.ts by
// scripts/is1-ecad/rebrand.py. No imports (Yjs is handed in; unit test: agent-doc-state.test.ts).
//
// Yjs's state vector alone only grows with what is added: a deleted track, or an added one undone, left it as it was, and
// an old DRC counted as the board's. A snapshot has the deletions too. It reads the whole document, so it is made once
// for each change of the document, not at each question.

export interface YDoc { on(event: "update", fn: () => void): void }
export interface Snapshots<D> { snapshot(doc: D): unknown; encodeSnapshot(s: never): Uint8Array }

const START = 0x811c9dc5;
const mix = (h: number, n: number) => Math.imul(h ^ n, 0x01000193) >>> 0;
const hex = (h: number) => h.toString(16).padStart(8, "0");

/** The document's fingerprint: equal strings, nothing added or deleted between. */
export function docFingerprints<D extends YDoc>(Y: Snapshots<D>): (doc: D | null | undefined) => string | null {
  let of: D | null = null;
  let known: string | null = null;
  const watched = new WeakSet<object>();
  return (doc) => {
    if (!doc) return (of = known = null); // (not held once it is gone)
    if (!watched.has(doc)) {
      watched.add(doc);
      doc.on("update", () => { if (of === doc) known = null; });
    }
    if (of !== doc) { of = doc; known = null; }
    if (known === null) {
      let h = START;
      for (const b of Y.encodeSnapshot(Y.snapshot(doc) as never)) h = mix(h, b);
      known = hex(h);
    }
    return known;
  };
}

/** The document's fingerprint with the contents of files that decide with it what a check finds (the project's and its
 *  own design rules); null: that file isn't there. */
export function withProjectFiles(doc: string | null, files: (string | null)[]): string | null {
  if (doc === null) return null;
  let h = START;
  for (const f of files) {
    h = mix(h, f === null ? 1 : 2);
    for (let i = 0; i < (f?.length ?? 0); i++) h = mix(h, f!.charCodeAt(i));
  }
  return `${doc}-${hex(h)}`;
}

/** Why the routes can't be applied: the board isn't the one the router was given. Null: they can. */
export function routesRefused(exported: string | undefined, now: string | null, force: boolean): string | null {
  if (force || (exported ? exported === now : now)) return null;
  // Without the board's document nobody knows what it was, or what it is.
  if (!now) return "Whether the board changed since export_dsn can't be told, for the board has no document for the agent here: look at the board, and give force: true when the user accepts that its unlocked tracks are replaced";
  return "The board changed since export_dsn (board_revision differs): export and route again, or give force: true when the user accepts losing those changes to tracks";
}
