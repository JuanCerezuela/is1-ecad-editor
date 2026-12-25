// iS1 ECAD Editor: what KiCad deletes in the project's libraries is deleted in the user's draft, too. Copied to
// web/standalone/src/lib/is1-project-file-gone.ts by scripts/is1-ecad/rebrand.py; used by ToolPage. No imports (project-file-gone.test.ts).
//
// Before, a footprint taken out of a library was back when the project was opened again, and a renamed one was there under both names.
// - Over the revision this window has of the file: another window's or person's newer version is never deleted. That is said, and it stays.
// - The server is busy or gone: the document counts as unsaved, and it is tried again with the next save, and by itself.
// - Written again before the server heard of it: nothing is deleted.

export interface GoneDeps {
  /** DELETE over the revision this window has: "gone" (or it was never there), "newer": another version is there, else the outcome of a save. */
  remove(path: string): Promise<"gone" | "newer" | { kind: string; message?: string }>;
  /** It is in the editor's memory (again). */
  there(path: string): boolean;
  started(path: string): void;
  done(path: string): void;
  failed(path: string, outcome: { kind: string; message?: string }): void;
  /** Nothing became of it, and nothing is unsaved: written again, or a newer version stays. */
  dropped(path: string): void;
  newer(path: string): void;
  later(fn: () => void, ms: number): void;
}
/** Tried again by itself after this long, at most TRIES times; after that with the next save. */
const AGAIN_MS = 15_000, TRIES = 20;

export function goneFiles(d: GoneDeps): { gone(path: string): void; again(): void } {
  const owed = new Map<string, number>();
  const running = new Set<string>();
  const run = async (path: string): Promise<void> => {
    if (running.has(path)) return;
    running.add(path);
    d.started(path);
    try {
      if (d.there(path)) return void (owed.delete(path), d.dropped(path));
      const r = await d.remove(path).catch((e: unknown) => ({ kind: "unknown", message: String(e) }));
      if (r === "gone") return void (owed.delete(path), d.done(path));
      if (r === "newer") return void (owed.delete(path), d.dropped(path), d.newer(path));
      const n = (owed.get(path) ?? 0) + 1;
      owed.set(path, n);
      d.failed(path, r);
      if (n < TRIES) d.later(() => owed.has(path) && void run(path), AGAIN_MS);
    } finally {
      running.delete(path);
    }
  };
  return { gone: (path) => void run(path), again: () => [...owed.keys()].forEach((p) => void run(p)) };
}
