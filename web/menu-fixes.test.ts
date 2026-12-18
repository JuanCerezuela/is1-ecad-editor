// Unit tests of the browser layer's menu fixes (menu-fixes.ts) and KiCad's translations
// (languages.ts): which rows are ours in any language, the docs addresses, PDM paths, the catalogs.
//   node --test --import tsx scripts/is1-ecad/web/menu-fixes.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { copyFileSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const dir = mkdtempSync(path.join(tmpdir(), "is1-menu-fixes-"));
// Their names in the editor (rebrand.py).
copyFileSync(path.join(here, "menu-fixes.ts"), path.join(dir, "is1-menu-fixes.ts"));
copyFileSync(path.join(here, "languages.ts"), path.join(dir, "is1-languages.ts"));
writeFileSync(path.join(dir, "host-bridge.ts"), "export const notices: string[] = [];\nexport function showNotice(t: string) { notices.push(t); }\n");
const L = await import(pathToFileURL(path.join(dir, "is1-languages.ts")).href);
const M = await import(pathToFileURL(path.join(dir, "is1-menu-fixes.ts")).href);

/** A little-endian .mo of msgid -> msgstr (as msgfmt writes, without the hash table). */
function mo(cat: Record<string, string>): Uint8Array {
  const items = Object.entries({ "": "Content-Type: text/plain; charset=UTF-8\n", ...cat }).sort(([a], [b]) => (Buffer.from(a) < Buffer.from(b) ? -1 : 1));
  const n = items.length;
  const ids = items.map(([k]) => Buffer.from(k)), strs = items.map(([, v]) => Buffer.from(v));
  let off = 28 + n * 16;
  const head = Buffer.alloc(28 + n * 16);
  head.writeUInt32LE(0x950412de, 0); head.writeUInt32LE(n, 8); head.writeUInt32LE(28, 12); head.writeUInt32LE(28 + n * 8, 16);
  const blobs: Buffer[] = [];
  [ids, strs].forEach((list, t) => list.forEach((b, i) => {
    head.writeUInt32LE(b.length, 28 + t * n * 8 + i * 8); head.writeUInt32LE(off, 28 + t * n * 8 + i * 8 + 4);
    blobs.push(b, Buffer.from([0])); off += b.length + 1;
  }));
  return new Uint8Array(Buffer.concat([head, ...blobs]));
}

test(".mo catalogs read back, only the wanted texts when asked; junk reads as nothing", () => {
  const data = mo({ Help: "&Hilfe", "Open Recent": "Zuletzt geöffnet", "%d file\u0000%d files": "%d Datei\u0000%d Dateien" });
  const all = L.parseMo(data);
  assert.equal(all.get("Help"), "&Hilfe");
  assert.equal(all.get("Open Recent"), "Zuletzt geöffnet");
  assert.equal(all.get("%d file"), "%d Datei", "plural: the singular, first form");
  assert.deepEqual([...L.parseMo(data, new Set(["Help"])).keys()], ["Help"]);
  assert.equal(L.parseMo(new Uint8Array([1, 2, 3])).size, 0);
  assert.equal(L.parseMo(new Uint8Array(40)).size, 0);
});

test("KiCad's 43 languages besides English, each with its catalog; docs where docs.kicad.org has them", () => {
  assert.equal(L.LANGUAGES.length, 43);
  assert.equal(new Set(L.LANGUAGES.map((l: { code: string }) => l.code)).size, 43);
  const de = L.LANGUAGES.find((l: { label: string }) => l.label === "Deutsch");
  assert.deepEqual(de, { label: "Deutsch", code: "de", docs: "de" });
  assert.equal(L.docsLanguage("zh_TW"), "zh");
  assert.equal(L.docsLanguage("pt_BR"), "en");
  assert.equal(L.docsLanguage("hu"), "en");
  assert.deepEqual(L.localeFolders("no"), ["no", "nb"]);
  assert.equal(L.catalogUrl("/is1-ecad", "pt_BR"), "/is1-ecad/locale/pt_BR/kicad.mo");
});

test("Default follows the page's language; a stored choice wins; English needs no catalog", () => {
  assert.equal(L.langOfPage("en"), null);
  assert.equal(L.langOfPage("en-GB"), null);
  assert.equal(L.langOfPage("de")?.code, "de");
  assert.equal(L.langOfPage("pt-BR")?.code, "pt_BR");
  assert.equal(L.langOfPage("zh-Hant")?.code, "zh_TW");
  assert.equal(L.langOfPage("nb")?.code, "no");
  assert.equal(L.langOfPage("xx"), null);
  assert.equal(L.langEnv("en"), "en_US.UTF-8");
  assert.equal(L.langEnv("de"), "de_DE.UTF-8");
  assert.equal(L.langEnv("pt-BR"), "pt_BR.UTF-8");
  assert.equal(L.bootCatalog(null, "en"), null);
  assert.equal(L.bootCatalog(null, "fr")?.code, "fr");
  assert.equal(L.bootCatalog("ja", "fr")?.code, "ja");
  assert.equal(L.bootCatalog("en", "fr"), null);
  const m = new Map<string, string>();
  const s = { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k) };
  assert.equal(L.storedLanguage(s), null);
  L.storeLanguage(s, "de");
  assert.equal(L.storedLanguage(s), "de");
  L.storeLanguage(s, null);
  assert.equal(L.storedLanguage(s), null);
  m.set(L.STORAGE_KEY, "klingon");
  assert.equal(L.storedLanguage(s), null);
  assert.equal(L.pageLanguage({ document: { documentElement: { lang: "de" } } as unknown as Document }), "de");
  assert.equal(L.pageLanguage({ document: undefined }), "en");
});

test("the start catalog goes where KiCad looks, with the choice in kicad_common.json", async () => {
  const files = new Map<string, string | Uint8Array>();
  const fs = {
    mkdirTree: () => undefined,
    writeFile: (p: string, d: string | Uint8Array) => void files.set(p, d),
    readFile: (p: string) => String(files.get(p)),
    analyzePath: (p: string) => ({ exists: files.has(p) }),
  };
  files.set("/cfg/kicad_common.json", JSON.stringify({ auto_backup: { enabled: false } }));
  const bytes = mo({ Help: "Aide" });
  const store = new Map([[L.STORAGE_KEY, "fr"]]);
  Object.assign(globalThis, {
    localStorage: { getItem: (k: string) => store.get(k) ?? null, setItem: () => undefined, removeItem: () => undefined },
    fetch: async (u: string) => ({ ok: u === "/locale/fr/kicad.mo", status: 404, arrayBuffer: async () => bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) }),
  });
  await L.is1LanguageReady(1000);
  L.is1LanguagePreRun(fs, "/cfg");
  assert.ok(files.get(`${L.LOCALE_DIR}/fr/LC_MESSAGES/kicad.mo`) instanceof Uint8Array);
  assert.deepEqual(JSON.parse(String(files.get("/cfg/kicad_common.json"))), { auto_backup: { enabled: false }, system: { language: "Français" } });
  assert.equal(L.currentLanguage(), "fr");
  assert.equal(L.translated("Help"), "Aide");
});

const none = () => null;
const de = (m: string) => ({ "Set Language": "Sprache einstellen", Default: "Standard", Help: "&Hilfe", "Open Recent": "Zuletzt geöffnete Dateien", "Clear Recent Files": "Liste leeren", "Getting Started with KiCad": "Erste Schritte mit iS1 ECAD Editor", "Refresh Plugins": "Plugins aktualisieren" } as Record<string, string>)[m] ?? null;

test("rows are told by their text in the language shown, check marks and arrows aside", () => {
  assert.equal(M.labelKey("✓ Deutsch"), "deutsch");
  assert.equal(M.labelKey("   Open Recent  ▸"), "open recent");
  assert.equal(M.labelKey("&Hilfe"), "hilfe");
  assert.equal(M.labelKey("Save &As...\tCtrl+Shift+S"), "save as");
  assert.equal(M.labelKey("ヘルプ(H)"), "ヘルプ");
  assert.equal(M.labelKey("Fish && Chips"), "fish & chips");

  assert.deepEqual(M.rowAction("   Deutsch", "   Set Language  ▸", "pcbnew", none), { k: "language", lang: { label: "Deutsch", code: "de", docs: "de" } });
  assert.deepEqual(M.rowAction("✓ English", "Set Language", "pcbnew", none), { k: "english" });
  assert.deepEqual(M.rowAction("   Default", "Set Language", "pcbnew", none), { k: "default" });
  assert.deepEqual(M.rowAction("   Standard", "   Sprache einstellen  ▸", "pcbnew", de), { k: "default" });
  assert.deepEqual(M.rowAction("   日本語", "   Sprache einstellen  ▸", "eeschema", de)?.k, "language");
  assert.equal(M.rowAction("   Deutsch", "Some other menu", "pcbnew", none), null, "a language name elsewhere is KiCad's");

  assert.deepEqual(M.rowAction("   Help", "", "pcbnew", none), { k: "help" });
  assert.deepEqual(M.rowAction("   Hilfe", "", "pcbnew", de), { k: "help" });
  assert.deepEqual(M.rowAction("   Getting Started", "", "pcbnew", none), { k: "start" });
  assert.deepEqual(M.rowAction("   Erste Schritte mit iS1 ECAD Editor", "", "pcbnew", de), { k: "start" });
  assert.deepEqual(M.rowAction("   Open Plugin Directory", "External Plugins", "pcbnew", none), { k: "plugins" });
  assert.deepEqual(M.rowAction("   Plugins aktualisieren", "", "eeschema", de), { k: "plugins" });
  assert.deepEqual(M.rowAction("   Rescue", "", "pcbnew", none), { k: "rescue" });
  assert.equal(M.rowAction("   Rescue", "", "eeschema", none), null);
  assert.deepEqual(M.rowAction("   Symbol Library Browser", "", "eeschema", none), { k: "symbol-browser" });
  assert.deepEqual(M.rowAction("   Clear Recent Files", "Open Recent", "pcbnew", none), { k: "clear-recent" });
  assert.deepEqual(M.rowAction("   Liste leeren", "Zuletzt geöffnete Dateien  ▸", "pcbnew", de), { k: "clear-recent" });
  assert.equal(M.rowAction("   1 probe.kicad_pcb", "Open Recent", "pcbnew", none), null);
  assert.equal(M.rowAction("   Save", "", "pcbnew", none), null);
  assert.equal(M.rowAction("   Help", "Set Language", "pcbnew", none), null);
});

test("KiCad's documentation of this version, per editor, in the UI's language where it exists", () => {
  assert.equal(M.docsUrl("pcbnew", "help", null), "https://docs.kicad.org/10.0/en/pcbnew/pcbnew.html");
  assert.equal(M.docsUrl("footprint_editor", "help", "de"), "https://docs.kicad.org/10.0/de/pcbnew/pcbnew.html");
  assert.equal(M.docsUrl("eeschema", "help", "zh_CN"), "https://docs.kicad.org/10.0/zh/eeschema/eeschema.html");
  assert.equal(M.docsUrl("symbol_editor", "help", "hu"), "https://docs.kicad.org/10.0/en/eeschema/eeschema.html");
  assert.equal(M.docsUrl("calculator", "help", "fr"), "https://docs.kicad.org/10.0/fr/pcb_calculator/pcb_calculator.html");
  assert.equal(M.docsUrl("eeschema", "start", "ja"), "https://docs.kicad.org/10.0/ja/getting_started_in_kicad/getting_started_in_kicad.html");
  assert.equal(M.toolOfPage("/is1-ecad/projects/1-abc/-/calculator"), "calculator");
  assert.equal(M.toolOfPage("/is1-ecad/projects/1-abc/sub%20dir/b.kicad_pcb"), "pcbnew");
  assert.equal(M.toolOfPage("/is1-ecad/projects/1-abc/s.kicad_sch"), "eeschema");
  assert.equal(M.toolOfPage("/is1-ecad/"), "");
});

test("KiCad's in-memory project paths read as the PDM's", () => {
  const t = "Revert '/home/kicad/documents/kicad/10.0/projects/1-9898b531f58f/probe.kicad_pcb' to last version saved?";
  assert.equal(M.pdmPaths(t, "Projects/PC-40/ECAD Project/PC-40-100"), "Revert 'Projects/PC-40/ECAD Project/PC-40-100/probe.kicad_pcb' to last version saved?");
  assert.equal(M.pdmPaths(t, null), "Revert 'probe.kicad_pcb' to last version saved?");
  assert.equal(M.pdmPaths("/home/kicad/documents/kicad/10.0/projects/1-a/x/y.kicad_sch and /home/kicad/documents/kicad/10.0/projects/1-a/z", "F/"), "F/x/y.kicad_sch and F/z");
  assert.equal(M.pdmPaths("nothing here", "F"), "nothing here");
});

test("Open Recent shows the PDM's designs, numbered as KiCad does", () => {
  assert.deepEqual(M.recentRows([]), [{ text: "   (no recent designs)", path: null }]);
  assert.deepEqual(M.recentRows([{ path: "P/a.kicad_pcb", label: "a.kicad_pcb" }, { path: "Q/a.kicad_pcb", label: "a.kicad_pcb (Q)" }]), [
    { text: "   1 a.kicad_pcb", path: "P/a.kicad_pcb" },
    { text: "   2 a.kicad_pcb (Q)", path: "Q/a.kicad_pcb" },
  ]);
  assert.equal(M.recentRows(Array.from({ length: 12 }, (_, i) => ({ path: `p${i}`, label: `l${i}` }))).length, 9);
});

test("rewriteText writes a text only when it changes: a folder path the pattern leaves alone is no new mutation (file choosers froze the page)", () => {
  const g = globalThis as unknown as { Node?: unknown };
  const had = "Node" in g;
  const saved = g.Node;
  g.Node = { TEXT_NODE: 3 };
  try {
    const node = (text: string) => {
      let value = text;
      const n = { nodeType: 3, writes: 0, get nodeValue() { return value; }, set nodeValue(v: string) { n.writes++; value = v; } };
      return n;
    };
    // A file chooser's folder: KiCad's documents folder, no project in it. Before: written back as is,
    // a characterData mutation again, rewritten again… (MutationObserver loop, the page hung).
    const chooser = node("/home/kicad/documents/");
    M.rewriteText(chooser);
    assert.equal(chooser.writes, 0, "the same text is not written");
    const plain = node("Revert to last saved");
    M.rewriteText(plain);
    assert.equal(plain.writes, 0);
    // A project path: rewritten once, and the result is left alone the next time.
    const project = node("/home/kicad/documents/kicad/10.0/projects/abc/probe.kicad_sch");
    M.rewriteText(project);
    assert.equal(project.writes, 1);
    assert.equal(project.nodeValue, "probe.kicad_sch");
    M.rewriteText(project);
    assert.equal(project.writes, 1, "already the PDM's path: not written again");
  } finally {
    if (had) g.Node = saved;
    else delete g.Node;
  }
});
