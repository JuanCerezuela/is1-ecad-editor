// iS1 ECAD Editor: one combined index of KiCad's official libraries (every symbol and footprint
// library's rows, libs 0028), built from the published library bundles at build time and served
// with the editor at /is1-ecad/libs-index/<tag>/index.json (+ .br). With it the editor lists and
// searches every library without downloading them: a library's bundle is fetched the first time
// one of its items is opened (lazy-libs.ts). Without it the editor indexed each library in the
// browser from its bundle, so it fetched all of them (~380 requests) when it opened.
//
// Run by scripts/build-is1-ecad.sh (web step) in the node container, from the PCBJam tree (the
// rows come from PCBJam's own indexer, exactly what the browser would compute):
//   tsx web/standalone/scripts/is1-libs-index.ts --libs <ECAD_LIBRARY_DIR>/libs/kicad/<tag> --out <dir>
//
// Output: { format: "is1-libs-index/1", schema: <LIB_INDEX_SCHEMA>, tag, libs: { <libId>: { kind,
// token, rows } } }; rows as the browser's index store answers them (path order, symbols resolved
// against their parents), token its change token. A library whose bodies don't all index is left
// out (the editor then indexes that one from its bundle, as before).

import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { brotliCompressSync, brotliDecompressSync, constants as zlib } from "node:zlib";
import { decodeBundle } from "@pcbjam/shared";
import { indexFootprintItem, indexSymbolItem, LIB_INDEX_SCHEMA, resolveSymbolRows, type FootprintIndexRow, type SymbolIndexRow } from "@pcbjam/shared/lib-index";

const arg = (name: string) => {
  const i = process.argv.indexOf(name);
  return i > 0 ? process.argv[i + 1] : undefined;
};
const libsDir = arg("--libs");
const outDir = arg("--out");
if (!libsDir || !outDir) {
  console.error("usage: is1-libs-index.ts --libs <dir>/libs/kicad/<tag> --out <dir>");
  process.exit(2);
}

/** FNV-1a, 32 bit, hex: the change token lib-index-store.ts computes. */
function fnv(text: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(16).padStart(8, "0");
}

const manifest = JSON.parse(readFileSync(path.join(libsDir, "manifest.json"), "utf8")) as { tag: string; libs: { id: string; name: string; kind: "symbol" | "footprint" }[] };
const dec = new TextDecoder();
const libs: Record<string, { kind: "symbol" | "footprint"; token: string; rows: (SymbolIndexRow | FootprintIndexRow)[] }> = {};
const skipped: string[] = [];
let items = 0;
for (const lib of manifest.libs) {
  const file = path.join(libsDir, lib.id, "bundle");
  if (!existsSync(file)) {
    skipped.push(`${lib.id} (no bundle)`);
    continue;
  }
  const stored = readFileSync(file);
  // Stored brotli (publish-libs --compress br) or raw.
  let bundle: ReturnType<typeof decodeBundle>;
  try {
    bundle = decodeBundle(new Uint8Array(brotliDecompressSync(stored)));
  } catch {
    bundle = decodeBundle(new Uint8Array(stored));
  }
  const prefix = `${lib.kind}/`;
  const rows: { p: string; row: SymbolIndexRow | FootprintIndexRow }[] = [];
  let bad = false;
  for (const [p, body] of bundle.bodies) {
    if (!p.startsWith(prefix)) continue;
    const name = p.slice(prefix.length);
    const row = lib.kind === "symbol" ? indexSymbolItem(name, dec.decode(body)) : indexFootprintItem(name, dec.decode(body));
    if (!row) {
      bad = true;
      break;
    }
    rows.push({ p, row });
  }
  if (bad) {
    skipped.push(`${lib.id} (a body that won't index)`);
    continue;
  }
  rows.sort((a, b) => (a.p < b.p ? -1 : a.p > b.p ? 1 : 0));
  const ordered = rows.map((r) => r.row);
  const out = lib.kind === "symbol" ? resolveSymbolRows(ordered as SymbolIndexRow[]) : ordered;
  libs[lib.id] = { kind: lib.kind, token: fnv(JSON.stringify(out)), rows: out };
  items += out.length;
}
const text = JSON.stringify({ format: "is1-libs-index/1", schema: LIB_INDEX_SCHEMA, tag: manifest.tag, libs });
mkdirSync(outDir, { recursive: true });
writeFileSync(path.join(outDir, "index.json"), text);
const br = brotliCompressSync(Buffer.from(text), { params: { [zlib.BROTLI_PARAM_QUALITY]: 11, [zlib.BROTLI_PARAM_LGWIN]: 24, [zlib.BROTLI_PARAM_SIZE_HINT]: text.length } });
writeFileSync(path.join(outDir, "index.json.br"), br);
console.log(`  libs index ${manifest.tag}: ${Object.keys(libs).length} of ${manifest.libs.length} libraries, ${items} items, ${(text.length / 1e6).toFixed(1)} MB (${(br.length / 1e6).toFixed(2)} MB br)${skipped.length ? `; left out: ${skipped.join(", ")}` : ""}`);
