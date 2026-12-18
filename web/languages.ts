// iS1 ECAD Editor: KiCad's translations in the browser (Preferences › Set Language).
// Copied to web/standalone/src/lib/is1-languages.ts by scripts/is1-ecad/rebrand.py.
//
// The build compiles KiCad's catalogs (kicad/translation/pofiles/*.po, msgfmt) into the editor's web
// assets, /is1-ecad/locale/<code>/kicad.mo (build-is1-ecad.sh, brand_strings.py localize: the texts
// in which the program names itself say iS1 ECAD Editor, as in English). None is in the first load:
// - choosing a language in the menu fetches its catalog and writes it where KiCad looks for it
//   (<KICAD_DATA>/internat/<code>/kicad.mo in the in-memory filesystem) before KiCad gets the click;
// - the choice is kept in this browser (localStorage) and, at the next start, the catalog is fetched
//   beside the wasm and KiCad starts in that language (kicad_common.json system.language);
// - Default follows the iS1 PDM page's language (<html lang>; English today): the program's
//   environment says LANG=<that language>, which is what KiCad's "Default" reads.
// English is KiCad's own text with the iS1 brand catalog (patches/kicad/0003): no file.

export interface Lang {
  /** KiCad's label in Set Language (each language's own name, never translated). */
  label: string;
  /** KiCad's catalog name (translation/pofiles/<code>.po) and its folder in internat/. */
  code: string;
  /** The language of docs.kicad.org for it ("en" where the docs have none). */
  docs: string;
}

/** docs.kicad.org/10.0/ has these languages. */
const DOCS_LANGUAGES = new Set(["ca", "de", "en", "es", "fr", "id", "it", "ja", "pl", "ru", "zh"]);

/** KiCad 10's Set Language entries (common/pgm_base.cpp LanguagesList), English and Default aside. */
export const LANGUAGES: Lang[] = [
  ["العربية", "ar"], ["فارسی", "fa"], ["Bahasa Indonesia", "id"], ["Български", "bg"], ["Català", "ca"],
  ["Čeština", "cs"], ["Dansk", "da"], ["Deutsch", "de"], ["Ελληνικά", "el"], ["Eesti", "et"],
  ["Español", "es"], ["Español (Latinoamericano)", "es_MX"], ["Français", "fr"], ["עברית", "he"],
  ["हिन्दी", "hi"], ["Hrvatski", "hr"], ["한국어", "ko"], ["Italiano", "it"], ["Latviešu", "lv"],
  ["Lietuvių", "lt"], ["Magyar", "hu"], ["Nederlands", "nl"], ["Norsk Bokmål", "no"], ["日本語", "ja"],
  ["ქართული", "ka"], ["ภาษาไทย", "th"], ["Polski", "pl"], ["Português", "pt"], ["Português (Brasil)", "pt_BR"],
  ["Română", "ro"], ["Русский", "ru"], ["Српски", "sr"], ["Slovenčina", "sk"], ["Slovenščina", "sl"],
  ["Suomi", "fi"], ["Svenska", "sv"], ["Tiếng Việt", "vi"], ["தமிழ்", "ta"], ["తెలుగు", "te"],
  ["Türkçe", "tr"], ["Українська", "uk"], ["简体中文", "zh_CN"], ["繁體中文", "zh_TW"],
].map(([label, code]) => ({ label: label!, code: code!, docs: docsLanguage(code!) }));

export function docsLanguage(code: string): string {
  const base = code.split("_")[0]!.toLowerCase();
  return DOCS_LANGUAGES.has(base) ? base : "en";
}

/** Where KiCad's wasm looks for catalogs (KICAD_DATA/internat: PATHS::GetLocaleDataPath). */
export const LOCALE_DIR = "/workspace/build-wasm/sysroot/share/kicad/internat";
/** wxWidgets looks under the language's canonical name: KiCad's "no" catalog is Norwegian Bokmål, nb. */
export const localeFolders = (code: string): string[] => (code === "no" ? ["no", "nb"] : [code]);

export const STORAGE_KEY = "is1-ecad-language";
/** The chosen language: a code of LANGUAGES, "en", or null for Default. */
export function storedLanguage(store: Pick<Storage, "getItem"> | null): string | null {
  try {
    const v = store?.getItem(STORAGE_KEY) ?? null;
    return v === "en" || LANGUAGES.some((l) => l.code === v) ? v : null;
  } catch {
    return null;
  }
}
export function storeLanguage(store: Pick<Storage, "setItem" | "removeItem"> | null, code: string | null): void {
  try {
    if (code) store?.setItem(STORAGE_KEY, code);
    else store?.removeItem(STORAGE_KEY);
  } catch {
    /* not kept */
  }
}

/** The PDM page's language (<html lang> of the page around the editor, else the editor's own). */
export function pageLanguage(win: { document?: Document; parent?: unknown } = globalThis as { document?: Document; parent?: unknown }): string {
  const read = (d: unknown) => {
    try {
      return ((d as Document | undefined)?.documentElement?.lang ?? "").trim();
    } catch {
      return "";
    }
  };
  let lang = "";
  try {
    const p = win.parent as { document?: Document } | undefined;
    if (p && p !== win) lang = read(p.document);
  } catch {
    /* another origin */
  }
  return lang || read(win.document) || "en";
}

/** The catalog of a page language ("de", "pt-BR", "zh-Hant"), or null (English, or none of KiCad's). */
export function langOfPage(tag: string): Lang | null {
  const t = tag.replace("-", "_").toLowerCase();
  if (!t || t.startsWith("en")) return null;
  const alias: Record<string, string> = { nb: "no", nb_no: "no", zh: "zh_CN", zh_hans: "zh_CN", zh_hant: "zh_TW", zh_tw: "zh_TW", zh_hk: "zh_TW" };
  const code = (alias[t] ?? t).toLowerCase();
  return LANGUAGES.find((l) => l.code.toLowerCase() === code) ?? LANGUAGES.find((l) => l.code.toLowerCase() === code.split("_")[0]) ?? null;
}

/** LANG for KiCad's Default: the page's language (with a region wx knows), UTF-8. */
export function langEnv(tag: string): string {
  const l = langOfPage(tag);
  if (!l) return "en_US.UTF-8";
  const region: Record<string, string> = { ar: "ar_EG", fa: "fa_IR", id: "id_ID", bg: "bg_BG", ca: "ca_ES", cs: "cs_CZ", da: "da_DK", de: "de_DE", el: "el_GR", et: "et_EE", es: "es_ES", fr: "fr_FR", he: "he_IL", hi: "hi_IN", hr: "hr_HR", ko: "ko_KR", it: "it_IT", lv: "lv_LV", lt: "lt_LT", hu: "hu_HU", nl: "nl_NL", no: "nb_NO", ja: "ja_JP", ka: "ka_GE", th: "th_TH", pl: "pl_PL", pt: "pt_PT", ro: "ro_RO", ru: "ru_RU", sr: "sr_RS", sk: "sk_SK", sl: "sl_SI", fi: "fi_FI", sv: "sv_SE", vi: "vi_VN", ta: "ta_IN", te: "te_IN", tr: "tr_TR", uk: "uk_UA" };
  return `${l.code.includes("_") ? l.code : (region[l.code] ?? l.code)}.UTF-8`;
}

/** The catalog to have in place when KiCad starts: the stored choice, else the page's language. */
export function bootCatalog(stored: string | null, pageTag: string): Lang | null {
  if (stored === "en") return null;
  if (stored) return LANGUAGES.find((l) => l.code === stored) ?? null;
  return langOfPage(pageTag);
}

// ---------------------------------------------------------------- .mo catalogs

/** msgid -> msgstr of a GNU .mo file (either byte order); `want`: only these msgids. Plural
 *  entries are keyed by their singular msgid, with the first form. */
export function parseMo(data: Uint8Array, want?: Set<string>): Map<string, string> {
  const out = new Map<string, string>();
  if (data.length < 28) return out;
  const dv = new DataView(data.buffer, data.byteOffset, data.byteLength);
  const magic = dv.getUint32(0, true);
  const le = magic === 0x950412de ? true : magic === 0xde120495 ? false : null;
  if (le === null) return out;
  const n = dv.getUint32(8, le), oIds = dv.getUint32(12, le), oStrs = dv.getUint32(16, le);
  const dec = new TextDecoder("utf-8");
  const str = (tab: number, i: number) => {
    const len = dv.getUint32(tab + i * 8, le), off = dv.getUint32(tab + i * 8 + 4, le);
    if (off + len > data.length) return "";
    return dec.decode(data.subarray(off, off + len));
  };
  for (let i = 0; i < n && oIds + i * 8 + 8 <= data.length; i++) {
    const id = str(oIds, i).split("\0")[0]!;
    if (!id || (want && !want.has(id))) continue;
    out.set(id, str(oStrs, i).split("\0")[0]!);
  }
  return out;
}

// ---------------------------------------------------------------- in the editor

type Fs = {
  mkdirTree(p: string): void;
  writeFile(p: string, d: Uint8Array | string): void;
  readFile(p: string, o?: { encoding?: "binary" | "utf8" }): unknown;
  analyzePath(p: string): { exists: boolean };
};
const fsOf = (): Fs | undefined => (globalThis as { FS?: Fs }).FS;
const storage = (): Storage | null => {
  try {
    return globalThis.localStorage ?? null;
  } catch {
    return null;
  }
};
/** The editor's base (/is1-ecad/), from the page's address. */
const assetBase = (): string => {
  // import.meta.env as Vite writes it (replaced at build time; absent in the unit tests).
  return (import.meta.env?.BASE_URL || "/").replace(/\/+$/, "");
};
export const catalogUrl = (base: string, code: string) => `${base}/locale/${code}/kicad.mo`;

const installed = new Set<string>();
let current: { code: string | null; texts: Map<string, string> } = { code: null, texts: new Map() };
const listeners = new Set<() => void>();
/** The menu texts the browser layer looks for (is1-menu-fixes.ts registers them). */
export const WANTED = new Set<string>(["Set Language", "Default"]);

/** KiCad's text for an English msgid in the language KiCad shows now (the msgid itself in English). */
export function translated(msgid: string): string | null {
  return current.texts.get(msgid) ?? null;
}
export function currentLanguage(): string | null {
  return current.code;
}
export function onLanguageChange(f: () => void): void {
  listeners.add(f);
}

export async function fetchCatalog(code: string, f: typeof fetch = fetch): Promise<Uint8Array> {
  const r = await f(catalogUrl(assetBase(), code));
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  return new Uint8Array(await r.arrayBuffer());
}

export function installCatalog(fs: Fs, code: string, bytes: Uint8Array): void {
  for (const dir of localeFolders(code)) {
    fs.mkdirTree(`${LOCALE_DIR}/${dir}/LC_MESSAGES`);
    fs.writeFile(`${LOCALE_DIR}/${dir}/LC_MESSAGES/kicad.mo`, bytes);
  }
  installed.add(code);
}

function setCurrent(code: string | null, bytes: Uint8Array | null): void {
  current = { code, texts: bytes ? parseMo(bytes, WANTED) : new Map() };
  for (const f of listeners) f();
}

/** A language row of Set Language was clicked: true when KiCad may have the click now; false
 *  while its catalog is fetched (then `again` runs when it is in place). */
export function beforeLanguageClick(choice: Lang | "en" | "default", again: () => void, onError: (m: string) => void): boolean {
  if (choice === "default") {
    storeLanguage(storage(), null);
    const page = langOfPage(pageLanguage());
    if (page && !installed.has(page.code)) {
      void loadThen(page, again, onError, false);
      return false;
    }
    setCurrent(page?.code ?? null, page ? pending.get(page.code) ?? null : null);
    return true;
  }
  if (choice === "en") {
    storeLanguage(storage(), "en");
    setCurrent(null, null);
    return true;
  }
  if (installed.has(choice.code)) {
    storeLanguage(storage(), choice.code);
    setCurrent(choice.code, pending.get(choice.code) ?? null);
    return true;
  }
  void loadThen(choice, again, onError, true);
  return false;
}
const pending = new Map<string, Uint8Array>();
async function loadThen(l: Lang, again: () => void, onError: (m: string) => void, keep: boolean): Promise<void> {
  try {
    const bytes = await fetchCatalog(l.code);
    const fs = fsOf();
    if (!fs) throw new Error("no file system");
    installCatalog(fs, l.code, bytes);
    pending.set(l.code, bytes);
    if (keep) storeLanguage(storage(), l.code);
    setCurrent(l.code, bytes);
    again();
  } catch (e) {
    onError(`The ${l.label} texts couldn't be loaded (${e instanceof Error ? e.message : String(e)}). Try again.`);
  }
}

// ---- at the start (boot.ts, via rebrand.py): before KiCad reads its settings.
let bootFetch: Promise<{ lang: Lang; bytes: Uint8Array } | null> | null = null;
let bootResult: { lang: Lang; bytes: Uint8Array } | null = null;
/** Starts fetching the catalog KiCad must start with (beside the wasm). */
export function is1LanguageFetch(): void {
  if (bootFetch) return;
  const l = bootCatalog(storedLanguage(storage()), pageLanguage());
  bootFetch = l
    ? fetchCatalog(l.code).then(
        (bytes) => ({ lang: l, bytes }),
        () => null,
      )
    : Promise.resolve(null);
}
/** The environment of KiCad's process: Default is the page's language. */
export function is1LanguageEnv(): Record<string, string> {
  return { LANG: langEnv(pageLanguage()) };
}
/** Waits (at most `ms`) for the start catalog; KiCad starts in English without it. */
export async function is1LanguageReady(ms = 8000): Promise<void> {
  is1LanguageFetch();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<null>((r) => (timer = setTimeout(() => r(null), ms)));
  bootResult = await Promise.race([bootFetch!, timeout]);
  clearTimeout(timer);
}
/** preRun: the catalog in place, and an explicit choice (not Default) in kicad_common.json. */
export function is1LanguagePreRun(fs: Fs, configDir: string): void {
  const got = bootResult;
  const stored = storedLanguage(storage());
  if (got) {
    installCatalog(fs, got.lang.code, got.bytes);
    pending.set(got.lang.code, got.bytes);
    setCurrent(got.lang.code, got.bytes);
  }
  const label = stored === "en" ? "English" : stored && got?.lang.code === stored ? got.lang.label : null;
  if (!label) return;
  const file = `${configDir}/kicad_common.json`;
  let cfg: Record<string, unknown> = {};
  try {
    if (fs.analyzePath(file).exists) cfg = JSON.parse(String(fs.readFile(file, { encoding: "utf8" }))) as Record<string, unknown>;
  } catch {
    cfg = {};
  }
  cfg.system = { ...((cfg.system as Record<string, unknown> | undefined) ?? {}), language: label };
  fs.mkdirTree(configDir);
  fs.writeFile(file, JSON.stringify(cfg, null, 2));
}
