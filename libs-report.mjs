#!/usr/bin/env node
// The completeness report of KiCad's official libraries as published by build-is1-ecad.sh (step
// libs): what upstream has at the tag (the clones the step publishes from) against what the
// published manifests list, per kind. Written next to the tag's manifest as
// libs/kicad/<tag>/completeness.json; iS1 PDM Web's "ECAD libraries" page reads it (GET
// /api/v1/admin/ecad-libraries/status) instead of opening the libraries again.
//
//   node scripts/is1-ecad/libs-report.mjs --tag 10.0.5 --clone <dir with kicad-symbols,
//     kicad-footprints, kicad-packages3D at the tag> --libs <ECAD_LIBRARY_OUT> [--stdout]
//
// Plain Node (no packages): reads file names and the footprints' (model …) lines, never the
// published bundles (their names are in the manifests). Models resolve as the editor resolves them
// (models-bridge.ts): "<lib>.3dshapes/<name>.<ext>", a .wrl ref served by a .step body and back.

import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, renameSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";

export const REPORT_SCHEMA = 1;
const MODEL_EXTS = [".wrl", ".step", ".stp"];
const FALLBACK = { ".wrl": [".step", ".stp"], ".wrz": [".step", ".stp"], ".step": [".wrl", ".stp"], ".stp": [".step", ".wrl"] };
/** How many names a missing list keeps (the counts are always whole). */
const LIST_CAP = 10000;

function args(argv) {
  const a = { tag: null, clone: null, libs: null, stdout: false };
  for (let i = 0; i < argv.length; i++) {
    const v = argv[i];
    const next = () => argv[++i];
    if (v === "--tag") a.tag = next();
    else if (v === "--clone") a.clone = next();
    else if (v === "--libs") a.libs = next();
    else if (v === "--stdout") a.stdout = true;
    else throw new Error(`unknown argument ${v}`);
  }
  if (!a.tag || !a.clone || !a.libs) throw new Error("usage: --tag <tag> --clone <dir> --libs <dir> [--stdout]");
  return a;
}

const readJson = (f) => JSON.parse(readFileSync(f, "utf8"));
const dirs = (d, suffix) => (existsSync(d) ? readdirSync(d, { withFileTypes: true }).filter((e) => e.isDirectory() && e.name.endsWith(suffix)).map((e) => e.name).sort() : []);
const files = (d, test) => (existsSync(d) ? readdirSync(d).filter(test).sort() : []);
const stem = (f) => f.slice(0, f.length - path.extname(f).length);

function gitCommit(dir) {
  try {
    return execFileSync("git", ["-C", dir, "rev-parse", "HEAD"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
  } catch {
    return null;
  }
}

/** "${KICAD10_3DMODEL_DIR}/Lib.3dshapes/x.step" (any vintage) → "Lib.3dshapes/x.step"; other roots → null. */
export function normalizeModelRef(raw) {
  const m = /^(?:\$\{([^}]+)\}|\$\(([^)]+)\))\/(.*)$/.exec(raw.trim());
  if (!m) return raw.startsWith("/") || raw.includes("://") ? null : raw.trim();
  const v = m[1] ?? m[2];
  if (!v.includes("3DMODEL_DIR") && v !== "KISYS3DMOD") return null;
  return m[3].replace(/^[/\\]+/, "").replace(/\\/g, "/") || null;
}

function capped(list) {
  return { count: list.length, items: list.slice(0, LIST_CAP), truncated: list.length > LIST_CAP };
}

export function buildReport({ tag, clone, libs }) {
  const symRoot = path.join(clone, "kicad-symbols");
  const fpRoot = path.join(clone, "kicad-footprints");
  const modelRoot = path.join(clone, "kicad-packages3D");
  const pubRoot = path.join(libs, "libs", "kicad", tag);
  const modelsPub = path.join(libs, "libs", "kicad-models", tag);
  const top = readJson(path.join(pubRoot, "manifest.json"));
  const uploads = existsSync(path.join(libs, "_uploads.json")) ? readJson(path.join(libs, "_uploads.json")) : {};
  const sizes = existsSync(path.join(pubRoot, "sizes.json")) ? readJson(path.join(pubRoot, "sizes.json")).libs ?? {} : {};

  // ---- upstream
  const upSymLibs = new Map(); // lib → symbol names
  // one file per symbol; the symbol's name is the one inside (a file name can differ in case)
  for (const d of dirs(symRoot, ".kicad_symdir"))
    upSymLibs.set(
      stem(d),
      files(path.join(symRoot, d), (f) => f.endsWith(".kicad_sym")).map((f) => /\(symbol\s+"([^"]+)"/.exec(readFileSync(path.join(symRoot, d, f), "utf8"))?.[1] ?? stem(f)),
    );
  for (const f of files(symRoot, (f) => f.endsWith(".kicad_sym"))) {
    // single-file libraries (older layout): symbol names from the top-level (symbol "…") lines
    const names = [...readFileSync(path.join(symRoot, f), "utf8").matchAll(/^\t\(symbol "([^"]+)"/gm)].map((m) => m[1]);
    upSymLibs.set(stem(f), names);
  }
  const upFpLibs = new Map(); // lib → footprint names
  const refs = new Map(); // normalized model ref → first footprint "Lib:Name" using it
  let footprintsWithModel = 0;
  let modelRefs = 0;
  const footprintRefs = []; // per footprint with a model: its refs
  for (const d of dirs(fpRoot, ".pretty")) {
    const lib = stem(d);
    const names = [];
    for (const f of files(path.join(fpRoot, d), (f) => f.endsWith(".kicad_mod"))) {
      const name = stem(f);
      names.push(name);
      const text = readFileSync(path.join(fpRoot, d, f), "utf8");
      let any = false;
      const own = [];
      for (const m of text.matchAll(/\(model\s+"([^"]+)"/g)) {
        const ref = normalizeModelRef(m[1]);
        if (!ref) continue;
        any = true;
        modelRefs++;
        own.push(ref);
        if (!refs.has(ref)) refs.set(ref, `${lib}:${name}`);
      }
      if (any) {
        footprintsWithModel++;
        footprintRefs.push(own);
      }
    }
    upFpLibs.set(lib, names);
  }
  const upModels = new Map(); // "Lib.3dshapes" → file names
  for (const d of dirs(modelRoot, ".3dshapes")) upModels.set(stem(d), files(path.join(modelRoot, d), (f) => MODEL_EXTS.includes(path.extname(f).toLowerCase())));

  // ---- published
  const pubLibs = new Map(); // id → names
  for (const l of top.libs ?? []) {
    const f = path.join(pubRoot, l.id, "manifest");
    const names = existsSync(f) ? Object.keys(readJson(f).entries ?? {}).map((k) => k.slice(k.indexOf("/") + 1)) : null;
    pubLibs.set(l.id, { ...l, names, bytes: sizes[l.id] ?? uploads[`libs/kicad/${tag}/${l.id}/bundle`]?.bytes ?? null });
  }
  const pubModels = new Map(); // lib → Map(file → {hash,size})
  const modelsTop = path.join(modelsPub, "manifest.json");
  const blobsDir = path.join(libs, "libs", "kicad-models", "blobs", "sha256");
  let modelRawBytes = 0;
  let modelStoredBytes = 0;
  const blobsMissing = [];
  const seenHash = new Set();
  if (existsSync(modelsTop)) {
    for (const d of dirs(modelsPub, "")) {
      const f = path.join(modelsPub, d, "manifest");
      if (!existsSync(f)) continue;
      const m = new Map();
      for (const [k, e] of Object.entries(readJson(f).entries ?? {})) {
        m.set(k.replace(/^model3d\//, ""), e);
        if (seenHash.has(e.hash)) continue;
        seenHash.add(e.hash);
        modelRawBytes += e.size ?? 0;
        const key = `libs/kicad-models/blobs/sha256/${e.hash}`;
        const stored = uploads[key]?.bytes;
        if (stored != null) modelStoredBytes += stored;
        else {
          try {
            modelStoredBytes += statSync(path.join(blobsDir, e.hash)).size;
          } catch {
            blobsMissing.push(`${d}.3dshapes/${k.replace(/^model3d\//, "")}`);
          }
        }
      }
      pubModels.set(d, m);
    }
  }

  // ---- compare
  const missingLibs = (kind, up) => [...up.keys()].filter((lib) => !pubLibs.get(`${kind}-${lib}`)?.names).map((lib) => lib);
  const extraLibs = (kind, up) => [...pubLibs.values()].filter((l) => l.kind === kind && !up.has(l.name)).map((l) => l.name);
  const missingItems = (kind, up) => {
    const out = [];
    for (const [lib, names] of up) {
      const pub = pubLibs.get(`${kind}-${lib}`)?.names;
      const have = new Set(pub ?? []);
      for (const n of names) if (!have.has(n)) out.push(`${lib}:${n}`);
    }
    return out;
  };
  const countPub = (kind) => [...pubLibs.values()].filter((l) => l.kind === kind).reduce((s, l) => s + (l.names?.length ?? l.itemCount ?? 0), 0);
  const resolve = (ref, source) => {
    const i = ref.indexOf(".3dshapes/");
    if (i < 0) return false;
    const lib = ref.slice(0, i);
    const name = ref.slice(i + ".3dshapes/".length);
    const set = source.get(lib);
    if (!set) return false;
    const has = (n) => (set instanceof Map ? set.has(n) : set.includes(n));
    if (has(name)) return true;
    const ext = path.extname(name).toLowerCase();
    return (FALLBACK[ext] ?? []).some((e) => has(stem(name) + e));
  };
  const refList = [...refs.keys()].sort();
  const refsPublished = refList.filter((r) => resolve(r, pubModels));
  const refsMissing = refList.filter((r) => !resolve(r, pubModels));
  const refOk = new Set(refsPublished);
  const footprintsModelShown = footprintRefs.filter((own) => own.some((r) => refOk.has(r))).length;
  const notUpstream = refsMissing.filter((r) => !resolve(r, upModels));
  const upModelFiles = [];
  for (const [lib, fs] of upModels) for (const f of fs) upModelFiles.push(`${lib}.3dshapes/${f}`);
  const modelsNotPublished = upModelFiles.filter((r) => {
    const i = r.indexOf(".3dshapes/");
    return !pubModels.get(r.slice(0, i))?.has(r.slice(i + ".3dshapes/".length));
  });
  const pubModelCount = [...pubModels.values()].reduce((s, m) => s + m.size, 0);
  const bundleBytes = [...pubLibs.values()].reduce((s, l) => s + (l.bytes ?? 0), 0);

  return {
    schema: REPORT_SCHEMA,
    tag,
    generatedAt: new Date().toISOString(),
    publishedAt: (() => {
      try {
        return statSync(path.join(pubRoot, "manifest.json")).mtime.toISOString();
      } catch {
        return null;
      }
    })(),
    upstream: {
      symbols: { repo: "gitlab.com/kicad/libraries/kicad-symbols", commit: gitCommit(symRoot) },
      footprints: { repo: "gitlab.com/kicad/libraries/kicad-footprints", commit: gitCommit(fpRoot) },
      models: { repo: "gitlab.com/kicad/libraries/kicad-packages3D", commit: gitCommit(modelRoot) },
    },
    symbolLibraries: { expected: upSymLibs.size, published: [...pubLibs.values()].filter((l) => l.kind === "symbol").length, missing: missingLibs("symbol", upSymLibs), extra: extraLibs("symbol", upSymLibs) },
    footprintLibraries: { expected: upFpLibs.size, published: [...pubLibs.values()].filter((l) => l.kind === "footprint").length, missing: missingLibs("footprint", upFpLibs), extra: extraLibs("footprint", upFpLibs) },
    symbols: { expected: [...upSymLibs.values()].reduce((s, n) => s + n.length, 0), published: countPub("symbol"), missing: capped(missingItems("symbol", upSymLibs)) },
    footprints: { expected: [...upFpLibs.values()].reduce((s, n) => s + n.length, 0), published: countPub("footprint"), missing: capped(missingItems("footprint", upFpLibs)) },
    models: {
      modelsPublished: existsSync(modelsTop),
      libraries: { expected: upModels.size, published: pubModels.size },
      files: { expected: upModelFiles.length, published: pubModelCount, blobs: seenHash.size, missing: capped(modelsNotPublished), blobsMissing: capped(blobsMissing) },
      footprintsWithModel,
      footprintsModelShown,
      modelRefs,
      referenced: { distinct: refList.length, present: refsPublished.length, missing: capped(refsMissing.map((r) => `${r} (${refs.get(r)})`)), notInUpstream: notUpstream.length },
    },
    bytes: { bundles: bundleBytes, modelsRaw: modelRawBytes, modelsStored: modelStoredBytes },
  };
}

if (import.meta.url === `file://${process.argv[1]}` || process.argv[1]?.endsWith("libs-report.mjs")) {
  const a = args(process.argv.slice(2));
  const report = buildReport(a);
  const text = JSON.stringify(report, null, 2) + "\n";
  if (a.stdout) process.stdout.write(text);
  else {
    const out = path.join(a.libs, "libs", "kicad", a.tag, "completeness.json");
    writeFileSync(out + ".tmp", text);
    renameSync(out + ".tmp", out);
    const r = report;
    console.log(
      `libs report ${a.tag}: symbols ${r.symbols.published}/${r.symbols.expected}, footprints ${r.footprints.published}/${r.footprints.expected}, ` +
        `models ${r.models.files.published}/${r.models.files.expected} (referenced ${r.models.referenced.present}/${r.models.referenced.distinct}) → ${out}`,
    );
  }
}
