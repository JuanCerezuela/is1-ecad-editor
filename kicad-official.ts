/**
 * Adds a KiCad version to server/data/kicad-official.json (server/src/kicadOfficial.ts): the hashes by which the public parts library knows
 * KiCad's own files. Every published symbol and footprint is first compared with KiCad's file of that name (only white space, the
 * format's version, the generator and the flags embedded_fonts and in_pos_files may differ), every 3D model byte for byte; KiCad's files
 * themselves are the ones scripts/is1-ecad/kicad-libs/<tag>.json pins (compared with KiCad's repositories by git blob ids). Anything
 * else: nothing is written.
 *
 *   node --import tsx scripts/is1-ecad/kicad-official.ts <tag> <published libraries> <folder with kicad-symbols, kicad-footprints, kicad-packages3D>
 */
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { brotliDecompressSync } from "node:zlib";
import { bundleHash, isContent, modelsHash, OFFICIAL_FILE, type Official } from "../../server/src/kicadOfficial.js";
import { parseSymbolLib } from "../../server/src/kicadLib.js";
import { bundleItems } from "../../server/src/publicLibraryBuild.js";

const [tag, libs, clone] = process.argv.slice(2);
if (!tag || !libs || !clone) throw new Error("usage: kicad-official.ts <tag> <published libraries> <KiCad's files>");
const json = <T>(f: string) => JSON.parse(readFileSync(f, "utf8")) as T;
const uploads = json<Record<string, { contentEncoding?: string | null }>>(path.join(libs, "_uploads.json"));
const raw = (rel: string) => {
  const b = readFileSync(path.join(libs, rel));
  return uploads[rel]?.contentEncoding === "br" ? brotliDecompressSync(b) : b;
};
/** An s-expression's words, without what publishing changes. */
const words = (t: string) =>
  (t.match(/"(?:[^"\\]|\\.)*"|[()]|[^\s()"]+/g) ?? [])
    .join(" ")
    .replace(/\( (?:embedded_fonts|in_pos_files) (?:yes|no) \) ?/g, "")
    .replace(/\( version \d+ \) /, "")
    .replace(/\( generator(?:_version)? "[^"]*" \) /g, "");
const out: Official = { libs: {}, models: {} };
const wrong: string[] = [];
let items = 0, models = 0;
for (const { id } of json<{ libs: { id: string }[] }>(path.join(libs, "libs/kicad", tag, "manifest.json")).libs) {
  const lib = id.replace(/^(symbol|footprint)-/, "");
  const bytes = raw(`libs/kicad/${tag}/${id}/bundle`);
  for (const it of bundleItems(bytes)) {
    items++;
    const symbol = id.startsWith("symbol-");
    const file = symbol ? path.join(clone, "kicad-symbols", `${lib}.kicad_symdir`, `${it.name.replaceAll("/", "{slash}")}.kicad_sym`) : path.join(clone, "kicad-footprints", `${lib}.pretty`, `${it.name}.kicad_mod`);
    const own = (t: string) => words(symbol ? (parseSymbolLib(t)?.symbols.find((s) => s.name === it.name)?.block ?? "") : t);
    const here = own(it.body.toString("utf8"));
    if (!here || !existsSync(file) || here !== own(readFileSync(file, "utf8"))) wrong.push(`${id}/${it.name}`);
  }
  out.libs[id] = bundleHash(bytes);
}
for (const { id } of json<{ libs: { id: string }[] }>(path.join(libs, "libs/kicad-models", tag, "manifest.json")).libs) {
  const entries = json<{ entries: Record<string, { hash: string }> }>(path.join(libs, "libs/kicad-models", tag, id, "manifest")).entries;
  for (const [name, e] of Object.entries(entries)) {
    models++;
    const file = path.join(clone, "kicad-packages3D", `${id}.3dshapes`, name.replace(/^model3d\//, ""));
    if (!existsSync(file) || !isContent(readFileSync(file), e.hash)) wrong.push(`${id}.3dshapes/${name}`);
  }
  out.models[id] = modelsHash(entries);
}
if (wrong.length) throw new Error(`${wrong.length} published files aren't KiCad's (${wrong.slice(0, 10).join(", ")}): nothing written`);
const all = existsSync(OFFICIAL_FILE) ? json<Record<string, Official>>(OFFICIAL_FILE) : {};
writeFileSync(OFFICIAL_FILE, `${JSON.stringify({ ...all, [tag]: out }, null, 1)}\n`);
console.log(`KiCad ${tag}: ${Object.keys(out.libs).length} libraries (${items} symbols and footprints), ${Object.keys(out.models).length} folders of 3D models (${models}), all compared with KiCad's files`);
