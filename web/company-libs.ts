// iS1 ECAD Editor: the company ECAD library next to KiCad's official libraries.
// Copied to web/standalone/src/wasm/libs/is1-company-source.ts by scripts/is1-ecad/rebrand.py,
// which wraps the official source with it in lib/config.ts:
//
//   cdnLibsSource(CDN_LIBS_MANIFEST_URL)  ->  withCompanyLibs(cdnLibsSource(...), API_BASE_URL)
//
// The official libraries (read-only, the published static set under /is1-ecad/libs/kicad/<tag>/)
// pass through untouched. The company's are the libraries of a vault folder of iS1 PDM
// (server: /api/v1/ecad/api/company-libs, the PDM's ecadLibraries.ts), one lib-table row each
// (`Company_<Lib>`, ids `co-sym-…` / `co-fp-…`): loaded whole on first use (one request per
// library), written by KiCad's symbol and footprint editors when the user may write the folder
// (each save is a check-in in the PDM), read-only otherwise. Not cached in the browser: the vault
// is the truth, and a library is small next to KiCad's.
//
// 3D models: a company footprint names its model `${IS1_COMPANY_DIR}/<Lib>.3dshapes/<file>`, the
// path below the company folder. One footprint library carries PCBJam's path variable for it (libs
// 0020: boot points IS1_COMPANY_DIR at a folder, the engine asks for `${…_DIR}/…` models), and the
// model comes from …/company-libs/models/<path> when the 3D view or a STEP export needs it.

import type { LibIndexResult } from "./lib-index-store";
import type { LibInfo, LibItemInfo, LibsSource } from "./source";

interface CompanyLibDto {
  id: string;
  name: string;
  kind: "symbol" | "footprint";
  itemCount?: number | null;
  writable?: boolean;
  description?: string | null;
}

/** The path variable of the company's 3D models (server: partZip.ts COMPANY_MODELS_VAR); it must end in _DIR. */
export const COMPANY_MODELS_VAR = "IS1_COMPANY_DIR";

/** Whether a library id is the company's. */
export const isCompanyLib = (id: string) => id.startsWith("co-");

/** Why the server refused a company library save, in words (never its HTML error page). */
export function saveRefusal(status: number, body: string): string {
  try {
    const m = (JSON.parse(body) as { message?: unknown }).message;
    if (typeof m === "string" && m.trim()) return `${m.trim().replace(/\.$/, "")}, HTTP ${status}`;
  } catch {
    /* not JSON */
  }
  if (status === 413) return "too large for this server, HTTP 413";
  return `the server refused the request, HTTP ${status}`;
}
/** The `message` of a refusal, "" without one. */
function messageOf(body: string): string {
  try {
    const m = (JSON.parse(body) as { message?: unknown }).message;
    return typeof m === "string" ? m.trim() : "";
  } catch {
    return "";
  }
}
/** A notice over the editor (lib/host-bridge.ts shows it). */
function notice(text: string) {
  try {
    if (typeof window !== "undefined" && typeof CustomEvent === "function") window.dispatchEvent(new CustomEvent("is1-ecad:notice", { detail: { text, kind: "error" } }));
  } catch {
    /* no window: nothing to show */
  }
}

export function withCompanyLibs(
  official: LibsSource | null,
  apiBase: string,
  // Test seam (production: the page's fetch).
  fetchImpl: typeof fetch = (input, init) => fetch(input, init),
): LibsSource {
  const base = `${apiBase}/api/company-libs`;
  const enc = encodeURIComponent;
  const get = (url: string) => fetchImpl(url, { credentials: "same-origin", cache: "no-store" });

  // The company's libraries, asked for once per session (KiCad's tables are built at boot).
  let listP: Promise<CompanyLibDto[]> | null = null;
  const writable = new Map<string, boolean>();
  const companyLibs = (): Promise<CompanyLibDto[]> =>
    (listP ??= (async () => {
      try {
        const r = await get(base);
        if (!r.ok) return []; // an older PDM, or none for this user: KiCad's libraries only
        const libs = ((await r.json()) as { libs?: CompanyLibDto[] }).libs ?? [];
        for (const l of libs) writable.set(l.id, !!l.writable);
        return libs;
      } catch {
        listP = null; // a network blip: ask again next time
        return [];
      }
    })());

  let fpIndexP: Promise<{ v: string; libs: Record<string, [string, number][]> } | null> | null = null;
  const companyFpIndex = () =>
    (fpIndexP ??= get(`${base}/fp-index`)
      .then(async (r) => (r.ok ? ((await r.json()) as { v: string; libs: Record<string, [string, number][]> }) : null))
      .catch(() => {
        fpIndexP = null;
        return null;
      }));

  // A derived symbol whose parent is gone (the PDM leaves it out, and says why): told once per session.
  const told = new Set<string>();
  const incomplete = (broken: { name: string; message: string }[]) => {
    const news = [...new Set(broken.map((b) => b.message))].filter((m) => m && !told.has(m));
    for (const m of news) told.add(m);
    if (news.length) notice(news.length > 3 ? `${news.slice(0, 3).join(" ")} (+${news.length - 3})` : news.join(" "));
  };

  const itemUrl = (libId: string, kind: string, name: string) => `${base}/${enc(libId)}/items/${enc(kind)}/${enc(name)}`;
  const toInfo = (l: CompanyLibDto): LibInfo => ({
    id: l.id,
    name: l.name,
    description: l.description ?? null,
    type: "company",
    ...(typeof l.itemCount === "number" ? { itemCount: l.itemCount } : {}),
  });

  return {
    async listLibs(kind?: string): Promise<LibInfo[]> {
      const [own, co] = await Promise.all([official ? official.listLibs(kind) : Promise.resolve([]), companyLibs()]);
      // The models are the folder's, not a library's: the first footprint library stands for them.
      const models = co.find((l) => l.kind === "footprint");
      return [...own, ...co.filter((l) => !kind || l.kind === kind).map((l) => (l === models ? { ...toInfo(l), paths: { pathVar: COMPANY_MODELS_VAR, modelsDir: "", docsDir: null } } : toInfo(l)))];
    },
    async listItems(libId: string): Promise<LibItemInfo[]> {
      if (!isCompanyLib(libId)) return official ? official.listItems(libId) : [];
      const r = await get(`${base}/${enc(libId)}/items`);
      if (!r.ok) return [];
      return ((await r.json()) as { kind: string; name: string }[]).map((i) => ({ kind: i.kind, name: i.name }));
    },
    async getItemBody(libId: string, kind: string, name: string): Promise<string | null> {
      if (!isCompanyLib(libId)) return official ? official.getItemBody(libId, kind, name) : null;
      const r = await get(itemUrl(libId, kind, name));
      if (r.status === 409) incomplete([{ name, message: messageOf(await r.text().catch(() => "")) }]);
      return r.ok ? await r.text() : null;
    },
    async getAllItems(libId: string) {
      if (!isCompanyLib(libId)) {
        if (official?.getAllItems) return official.getAllItems(libId);
        const items = official ? await official.listItems(libId) : [];
        const out: Array<{ kind: string; name: string; body: Uint8Array }> = [];
        for (const i of items) {
          const body = await official!.getItemBody(libId, i.kind, i.name);
          if (body != null) out.push({ kind: i.kind, name: i.name, body: new TextEncoder().encode(body) });
        }
        return out;
      }
      const r = await get(`${base}/${enc(libId)}/bodies`);
      if (!r.ok) throw new Error(`company library ${libId}: ${r.status}`);
      const te = new TextEncoder();
      const all = (await r.json()) as { items: { kind: string; name: string; body: string }[]; broken?: { name: string; message: string }[] };
      incomplete(all.broken ?? []);
      return all.items.map((i) => ({ kind: i.kind, name: i.name, body: te.encode(i.body) }));
    },
    async saveItemBody(libId: string, kind: string, name: string, body: string | Uint8Array): Promise<boolean> {
      if (!isCompanyLib(libId)) return official?.saveItemBody ? official.saveItemBody(libId, kind, name, body) : false;
      if (typeof body !== "string") return false; // 3D models and datasheets stay in the PDM's own pages
      const r = await fetchImpl(itemUrl(libId, kind, name), {
        method: "PUT",
        credentials: "same-origin",
        headers: { "Content-Type": "text/plain; charset=utf-8" },
        body,
      });
      if (r.ok && kind === "footprint") fpIndexP = null;
      if (!r.ok) {
        const text = await r.text().catch(() => "");
        console.warn(`[libs] company save ${libId}:${name}: ${r.status} ${text.slice(0, 200)}`);
        notice(`Not saved: ${name} in the company library (${saveRefusal(r.status, text)}).`);
      }
      return r.ok;
    },
    async deleteItemBody(libId: string, kind: string, name: string): Promise<boolean> {
      if (!isCompanyLib(libId)) return official?.deleteItemBody ? official.deleteItemBody(libId, kind, name) : false;
      const r = await fetchImpl(itemUrl(libId, kind, name), { method: "DELETE", credentials: "same-origin" });
      if (r.ok && kind === "footprint") fpIndexP = null;
      return r.ok;
    },
    isLibWritable(libId: string): boolean | undefined {
      if (!isCompanyLib(libId)) return official?.isLibWritable ? official.isLibWritable(libId) : official?.saveItemBody ? undefined : false;
      return writable.get(libId);
    },
    async getItemBytes(libId: string, kind: string, name: string): Promise<Uint8Array | null> {
      if (isCompanyLib(libId)) {
        if (kind !== "model3d") return null;
        const r = await get(`${base}/models/${name.split("/").map(enc).join("/")}`);
        return r.ok ? new Uint8Array(await r.arrayBuffer()) : null;
      }
      return official?.getItemBytes ? official.getItemBytes(libId, kind, name) : null;
    },
    // The footprint index (Add Symbol's footprint filter): the official one with the company's
    // footprints added, under a version made of both (an unchanged one is answered "=").
    async getFpIndex(arg?: string): Promise<string | null> {
      const co = await companyFpIndex();
      if (!co || !Object.keys(co.libs).length) return official?.getFpIndex ? official.getFpIndex(arg) : null;
      let asked: Record<string, unknown> = {};
      try {
        asked = arg ? (JSON.parse(arg) as Record<string, unknown>) : {};
      } catch {
        /* no version */
      }
      const { v: knownV, ...rest } = asked;
      const text = official?.getFpIndex ? await official.getFpIndex(JSON.stringify(rest)) : null;
      let merged: { v?: string; libs?: Record<string, unknown> } & Record<string, unknown> = { schema: 1, libs: {} };
      if (text && text !== "=") {
        try {
          merged = JSON.parse(text) as typeof merged;
        } catch {
          /* malformed: the company's alone */
        }
      }
      const v = `${merged.v ?? ""}+${co.v}`;
      if (knownV === v) return "=";
      return JSON.stringify({ ...merged, v, libs: { ...(merged.libs ?? {}), ...co.libs } });
    },
    // The library index (libs 0028): the official libraries have one; the company's take KiCad's parse path.
    async getLibIndex(libId: string, kind: "symbol" | "footprint"): Promise<LibIndexResult | null> {
      if (isCompanyLib(libId) || !official?.getLibIndex) return null;
      return official.getLibIndex(libId, kind);
    },
    peekLibIndex(libId: string, kind: "symbol" | "footprint"): LibIndexResult | null | undefined {
      if (isCompanyLib(libId) || !official?.peekLibIndex) return null;
      return official.peekLibIndex(libId, kind);
    },
    async prepareLibIndexes(kind, signal): Promise<void> {
      await official?.prepareLibIndexes?.(kind, signal);
    },
    async presync(opts): Promise<void> {
      await official?.presync?.(opts);
    },
    async syncState(kind) {
      return official?.syncState ? official.syncState(kind) : null;
    },
    // Only where KiCad's own libraries have it: whoever asks searches the whole board for library names first (WasmTool.tsx, before "ready"),
    // and with the libraries of our build (cdn-source.ts) nobody would hear of it.
    ...(official?.enableRealtime ? { enableRealtime: (libNames: string[]) => official.enableRealtime!(libNames) } : {}),
    dispose(): void {
      official?.dispose?.();
    },
    // No createLib / ensureProjectLib: new libraries are made in the vault (iS1 PDM Web), and the
    // project's own libraries stay the project's files (its sym-lib-table / fp-lib-table).
  };
}
