// iS1 ECAD Editor: a save that got no clear answer is settled by asking the server, so the next
// Ctrl+S (or the PDM page's "Save again") works. Copied to web/standalone/src/lib/is1-save-retry.ts
// by scripts/is1-ecad/rebrand.py and used by ToolPage's save sink; no imports (unit tested:
// save-retry.test.ts).
//
// PCBJam's project source answers a PUT that got no answer, or a 429/5xx, with outcome "unknown":
// the server may or may not have published it. Its save hook then blocks the file for the rest of
// the session ("reload or save a copy"): a busy server (Apache's 429 page) left the user unable to
// save at all. The PUT is a compare-and-swap on the revision the editor's model is based on, so
// the file's state on the server tells what happened:
//   - the server has exactly these bytes: it was published (or already was): committed, and that
//     revision becomes the model's base;
//   - the server is still at the base revision with other bytes: it was not published: "not
//     committed": the file stays unsaved, nothing is blocked, and the next save sends what the
//     editor holds then (with the edits made meanwhile) against the same base;
//   - no answer to the question: "not committed" too ("the server isn't answering"): the next
//     save is a compare-and-swap on the same base, so it can't overwrite anything; if the earlier
//     save was published after all, that save gets a 409, the server turns out to hold the bytes
//     sent before (kept here), their revision becomes the base and saving again goes through;
//   - another version on the server (someone else's): a conflict, blocked as PCBJam does, so a
//     stale base never overwrites it; the user can download their version (host-bridge.ts).

export interface SaveOutcomeLike {
  kind: string;
  message?: string;
}

export interface SettleDeps {
  /** The revision the PUT was sent against (the model's base), read before it was sent. */
  base: number | undefined;
  /** The file as the server has it now: its bytes and revision (null: no answer). */
  server(): Promise<{ bytes: Uint8Array; revision: number | undefined } | null>;
  /** Make `revision` the model's base (the save was published). */
  adoptBase(revision: number): void;
  log?(message: string): void;
}

const same = (a: Uint8Array, b: Uint8Array): boolean => {
  if (a.byteLength !== b.byteLength) return false;
  for (let i = 0; i < a.byteLength; i++) if (a[i] !== b[i]) return false;
  return true;
};

export function statusIn(message: string | undefined): number | null {
  const m = /\((\d{3})\)/.exec(message ?? "");
  return m ? Number(m[1]) : null;
}

/** Bytes of a save that got no answer, by file: maybe published after all (see above). */
const unsure = new Map<string, Uint8Array>();

export async function settleAmbiguousSave<O extends SaveOutcomeLike>(deps: SettleDeps, relPath: string, bytes: Uint8Array, upload: Promise<O>): Promise<O> {
  const outcome = await upload;
  if (outcome.kind === "committed") {
    unsure.delete(relPath);
    return outcome;
  }
  if (outcome.kind !== "unknown" && !(outcome.kind === "conflict" && unsure.has(relPath))) return outcome;
  let now: Awaited<ReturnType<SettleDeps["server"]>> = null;
  try {
    now = await deps.server();
  } catch {
    now = null;
  }
  if (outcome.kind === "conflict") {
    // The save that got no answer was published after all: its revision is ours.
    const earlier = unsure.get(relPath)!;
    if (now && now.revision !== undefined && same(now.bytes, earlier)) {
      unsure.delete(relPath);
      deps.adoptBase(now.revision);
      deps.log?.(`[is1-save] ${relPath}: the earlier save was published (revision ${now.revision}): save again`);
      return { kind: "not-committed", message: `Save failed (no answer): ${relPath}` } as O;
    }
    return outcome;
  }
  if (!now) {
    unsure.set(relPath, bytes);
    deps.log?.(`[is1-save] ${relPath}: the server isn't answering: not saved, can be saved again`);
    return { kind: "not-committed", message: `Save failed (no answer): ${relPath}` } as O;
  }
  if (same(now.bytes, bytes)) {
    unsure.delete(relPath);
    if (now.revision !== undefined) deps.adoptBase(now.revision);
    deps.log?.(`[is1-save] ${relPath}: the server has these bytes (revision ${now.revision}): saved`);
    return { kind: "committed" } as O;
  }
  if (deps.base !== undefined && now.revision === deps.base) {
    const status = statusIn(outcome.message);
    deps.log?.(`[is1-save] ${relPath}: still at revision ${deps.base}: not saved, can be saved again`);
    return { kind: "not-committed", message: status ? `Save failed (${status}): ${relPath}` : `Save failed (no answer): ${relPath}` } as O;
  }
  deps.log?.(`[is1-save] ${relPath}: server at revision ${now.revision}, base ${deps.base}, other bytes: a conflict`);
  return { kind: "conflict", message: `Save conflict: ${relPath} (local base ${deps.base}, server ${now.revision})` } as O;
}
