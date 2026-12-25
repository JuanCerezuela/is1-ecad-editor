// iS1 ECAD Editor: KiCad's official libraries, loaded lazily. Copied to
// web/standalone/src/wasm/libs/is1-lazy-libs.ts by scripts/is1-ecad/rebrand.py, which wraps the
// official source with it in lib/config.ts:
//
//   cdnLibsSource(CDN_LIBS_MANIFEST_URL)  ->  lazyOfficialLibs(cdnLibsSource(...), CDN_LIBS_MANIFEST_URL)
//
// PCBJam's source downloads every library's bundle when the editor opens (its presync and the
// library-index warm-up: ~155 footprint or ~223 symbol bundles in a few seconds, more than a
// per-address rate limit in front of the PDM lets through). Here the editor starts with the list
// of libraries and one combined index of all their items (built with the editor,
// build-libs-index.ts, served at <base>libs-index/<tag>/index.json): the choosers list and search
// every library from it, and a library's bundle is fetched the first time one of its items is
// opened (getItemBody / getAllItems), then kept in the browser as before.
//
// Without the index file (an older build, a fetch error) the choosers index a library from its
// bundle when they ask for it, as PCBJam does; the boot-time warm-up still downloads nothing.

import type { LibIndexResult } from "./lib-index-store";
import type { LibItemInfo, LibsSource } from "./source";

interface IndexFile {
  format: string;
  tag?: string;
  libs: Record<string, { kind: "symbol" | "footprint"; token: string; rows: { n: string }[] }>;
}

/** Where the combined index of a library tag is: <base>libs-index/<tag>/index.json (the tag from the manifest's URL). */
export function libsIndexUrl(manifestUrl: string, base: string): string | null {
  const m = /\/libs\/kicad\/([^/]+)\/manifest\.json(\?.*)?$/.exec(manifestUrl);
  if (!m) return null;
  return `${base.replace(/\/*$/, "/")}libs-index/${m[1]}/index.json`;
}

// The combined index of the source made last (one per editor): the agent tools' library search
// reads the item names from it too, instead of one manifest per library.
let currentIndex: (() => Promise<IndexFile | null>) | null = null;

/** A library's item names from the combined index; null when there is no index (or no such library). */
export async function indexedItemNames(libId: string): Promise<string[] | null> {
  const f = currentIndex ? await currentIndex() : null;
  const e = f?.libs[libId];
  return e ? e.rows.map((r) => r.n) : null;
}

export function lazyOfficialLibs(
  official: LibsSource | null,
  manifestUrl: string,
  opts: { base?: string; fetchImpl?: typeof fetch; log?: (msg: string) => void } = {},
): LibsSource | null {
  if (!official) return null;
  const fetchImpl = opts.fetchImpl ?? ((input, init) => fetch(input, init));
  const log = opts.log ?? ((m: string) => console.info(m));
  const url = libsIndexUrl(manifestUrl, opts.base ?? ((import.meta as { env?: { BASE_URL?: string } }).env?.BASE_URL || "/"));

  // undefined: not asked yet; a promise while loading; null: none (the per-library path).
  let indexP: Promise<IndexFile | null> | null = null;
  let index: IndexFile | null | undefined;
  const loadIndex = (): Promise<IndexFile | null> =>
    (indexP ??= (async () => {
      if (!url) return null;
      try {
        const t0 = performance.now();
        // Immutable per tag (the editor's build pins it); the browser's cache keeps it.
        const r = await fetchImpl(url);
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        const f = (await r.json()) as IndexFile;
        if (f.format !== "is1-libs-index/1" || !f.libs || typeof f.libs !== "object") throw new Error(`unknown format ${String(f.format)}`);
        log(`[libs] combined index: ${Object.keys(f.libs).length} libraries in ${Math.round(performance.now() - t0)} ms`);
        return f;
      } catch (e) {
        log(`[libs] no combined index (${(e as Error).message}): libraries are indexed from their bundles when asked`);
        return null;
      }
    })().then((f) => (index = f)));
  currentIndex = loadIndex;
  const entry = (libId: string, kind?: string) => {
    const e = index?.libs[libId];
    return e && (!kind || e.kind === kind) ? e : undefined;
  };
  const result = (e: NonNullable<ReturnType<typeof entry>>): LibIndexResult => ({ kind: e.kind, token: e.token, rows: e.rows as LibIndexResult["rows"] });

  return {
    ...official,
    listLibs: (kind) => official.listLibs(kind),
    getItemBody: (libId, kind, name) => official.getItemBody(libId, kind, name),
    // The names from the index: listing a library doesn't download it.
    async listItems(libId: string): Promise<LibItemInfo[]> {
      await loadIndex();
      const e = entry(libId);
      if (e) return e.rows.map((r) => ({ kind: e.kind, name: r.n }));
      return official.listItems(libId);
    },
    async getLibIndex(libId, kind) {
      await loadIndex();
      const e = entry(libId, kind);
      if (e) return result(e);
      return official.getLibIndex ? official.getLibIndex(libId, kind) : null;
    },
    // The warm-up's question, never a download: the index's rows once it is in, "not yet" while it
    // loads, and without an index none (the editor then indexes a library when a chooser opens it).
    peekLibIndex(libId, kind) {
      if (index === undefined) {
        void loadIndex();
        return undefined;
      }
      const e = entry(libId, kind);
      return e ? result(e) : null;
    },
    async prepareLibIndexes(_kind, _signal) {
      await loadIndex();
    },
    // No boot-time download of every bundle: each library comes when it is first used.
    async presync(o) {
      await loadIndex();
      o?.onProgress?.({ done: 0, total: 0, current: "" });
    },
  };
}
