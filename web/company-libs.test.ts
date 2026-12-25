// Unit test of company-libs.ts (not copied into the editor's tree; the module imports only types).
//   node --test --import tsx scripts/is1-ecad/web/company-libs.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { withCompanyLibs } from "./company-libs.ts";

type Call = { url: string; method: string; body?: unknown };
function fakeFetch(routes: Record<string, (c: Call) => { status?: number; json?: unknown; text?: string }>) {
  const calls: Call[] = [];
  const f = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const c = { url: String(input), method: init?.method ?? "GET", body: init?.body };
    calls.push(c);
    const h = routes[`${c.method} ${c.url}`];
    if (!h) return new Response("no", { status: 404 });
    const r = h(c);
    return new Response(r.json !== undefined ? JSON.stringify(r.json) : (r.text ?? ""), { status: r.status ?? 200 });
  }) as typeof fetch;
  return { f, calls };
}

// The official source as the editor's cdn source behaves: read-only, a footprint index, library indexes.
const official = {
  listLibs: async (kind?: string) => [{ id: "symbol-Device", name: "Device", type: "origin" }, { id: "footprint-R", name: "R", type: "origin" }].filter((l) => !kind || l.id.startsWith(kind)),
  listItems: async () => [{ kind: "symbol", name: "R" }],
  getItemBody: async (_l: string, _k: string, n: string) => `(official ${n})`,
  getAllItems: async () => [{ kind: "symbol", name: "R", body: new Uint8Array([1]) }],
  getFpIndex: async (arg?: string) => {
    const v = arg ? (JSON.parse(arg) as { v?: string }).v : undefined;
    return v === "cdn:10.0.9" ? "=" : JSON.stringify({ schema: 2, tag: "10.0.9", v: "cdn:10.0.9", libs: { "footprint-R": [["R_0603", 2]] } });
  },
  getLibIndex: async () => ({ kind: "symbol", token: "t", rows: [] }) as never,
  peekLibIndex: () => undefined,
};

const B = "/api/v1/ecad/api/company-libs";
const list = { libs: [{ id: "co-sym-Company_Reg", name: "Company_Reg", kind: "symbol", itemCount: 2, writable: true }, { id: "co-fp-Company_P", name: "Company_P", kind: "footprint", itemCount: 1, writable: false }] };

test("lists KiCad's libraries and the company's; routes reads and writes by library", async () => {
  const { f, calls } = fakeFetch({
    [`GET ${B}`]: () => ({ json: list }),
    [`GET ${B}/co-sym-Company_Reg/items`]: () => ({ json: [{ kind: "symbol", name: "LM317", version: 3 }] }),
    [`GET ${B}/co-sym-Company_Reg/items/symbol/LM317`]: () => ({ text: "(kicad_symbol_lib (symbol \"LM317\"))" }),
    [`GET ${B}/co-sym-Company_Reg/bodies`]: () => ({ json: { items: [{ kind: "symbol", name: "LM317", body: "abc" }] } }),
    [`PUT ${B}/co-sym-Company_Reg/items/symbol/LM317`]: () => ({ json: { ok: true } }),
    [`PUT ${B}/co-fp-Company_P/items/footprint/P1`]: () => ({ status: 403, json: { message: "read-only" } }),
    [`DELETE ${B}/co-sym-Company_Reg/items/symbol/Old`]: () => ({ json: { ok: true } }),
  });
  const s = withCompanyLibs(official, "/api/v1/ecad", f);
  assert.deepEqual((await s.listLibs("symbol")).map((l) => [l.id, l.name, l.type]), [["symbol-Device", "Device", "origin"], ["co-sym-Company_Reg", "Company_Reg", "company"]]);
  assert.deepEqual((await s.listLibs()).length, 4);
  assert.equal(calls.filter((c) => c.url === B).length, 1, "the company list is asked for once");
  assert.equal(s.isLibWritable!("co-sym-Company_Reg"), true);
  assert.equal(s.isLibWritable!("co-fp-Company_P"), false);
  assert.equal(s.isLibWritable!("symbol-Device"), false, "KiCad's libraries stay read-only");
  assert.deepEqual(await s.listItems("co-sym-Company_Reg"), [{ kind: "symbol", name: "LM317" }]);
  assert.equal(await s.getItemBody("symbol-Device", "symbol", "R"), "(official R)");
  assert.match((await s.getItemBody("co-sym-Company_Reg", "symbol", "LM317"))!, /LM317/);
  assert.equal(new TextDecoder().decode((await s.getAllItems!("co-sym-Company_Reg"))[0]!.body), "abc");
  assert.deepEqual((await s.getAllItems!("symbol-Device"))[0]!.body, new Uint8Array([1]));
  assert.equal(await s.saveItemBody!("co-sym-Company_Reg", "symbol", "LM317", "(kicad_symbol_lib)"), true);
  assert.equal(calls.at(-1)!.body, "(kicad_symbol_lib)");
  assert.equal(await s.saveItemBody!("co-fp-Company_P", "footprint", "P1", "(footprint \"P1\")"), false);
  assert.equal(await s.saveItemBody!("symbol-Device", "symbol", "R", "x"), false);
  assert.equal(await s.deleteItemBody!("co-sym-Company_Reg", "symbol", "Old"), true);
  assert.equal(await s.getLibIndex!("co-sym-Company_Reg", "symbol"), null, "the company's take KiCad's parse path");
  assert.notEqual(await s.getLibIndex!("symbol-Device", "symbol"), null);
  assert.equal(s.peekLibIndex!("co-fp-Company_P", "footprint"), null);
  assert.equal(s.peekLibIndex!("footprint-R", "footprint"), undefined);
  assert.equal(s.createLib, undefined);
  assert.equal(s.ensureProjectLib, undefined);
});

test("the footprint index: the official one with the company's footprints, one version for both", async () => {
  const { f } = fakeFetch({ [`GET ${B}`]: () => ({ json: list }), [`GET ${B}/fp-index`]: () => ({ json: { schema: 1, v: "co:abc", libs: { "co-fp-Company_P": [["P1", 3]] } } }) });
  const s = withCompanyLibs(official, "/api/v1/ecad", f);
  const idx = JSON.parse((await s.getFpIndex!(JSON.stringify({ projectLibs: [] })))!) as { v: string; tag: string; libs: Record<string, unknown> };
  assert.equal(idx.v, "cdn:10.0.9+co:abc");
  assert.equal(idx.tag, "10.0.9");
  assert.deepEqual(Object.keys(idx.libs).sort(), ["co-fp-Company_P", "footprint-R"]);
  assert.equal(await s.getFpIndex!(JSON.stringify({ v: idx.v })), "=");
  // No company footprints: the official answer as it is.
  const { f: f2 } = fakeFetch({ [`GET ${B}/fp-index`]: () => ({ json: { v: "co:0", libs: {} } }) });
  const s2 = withCompanyLibs(official, "/api/v1/ecad", f2);
  assert.equal(await s2.getFpIndex!(JSON.stringify({ v: "cdn:10.0.9" })), "=");
});

test("an older PDM without the company library: KiCad's libraries only", async () => {
  const { f } = fakeFetch({});
  const s = withCompanyLibs(official, "/api/v1/ecad", f);
  assert.deepEqual((await s.listLibs()).map((l) => l.id), ["symbol-Device", "footprint-R"]);
  const noOfficial = withCompanyLibs(null, "/api/v1/ecad", fakeFetch({ [`GET ${B}`]: () => ({ json: list }) }).f);
  assert.deepEqual((await noOfficial.listLibs("footprint")).map((l) => l.id), ["co-fp-Company_P"]);
});

test("the company's 3D models: one footprint library carries their variable; a model by its path", async () => {
  const { f, calls } = fakeFetch({
    [`GET ${B}`]: () => ({ json: { libs: [...list.libs, { id: "co-fp-Company_Q", name: "Company_Q", kind: "footprint" }] } }),
    [`GET ${B}/models/Sub%20A/P.3dshapes/a%2B1.step`]: () => ({ text: "ISO" }),
  });
  const s = withCompanyLibs(official, "/api/v1/ecad", f);
  const libs = await s.listLibs("footprint");
  assert.deepEqual(libs.filter((l) => l.paths).map((l) => [l.id, l.paths]), [["co-fp-Company_P", { pathVar: "IS1_COMPANY_DIR", modelsDir: "", docsDir: null }]]);
  assert.equal((await s.listLibs("symbol")).some((l) => l.paths), false);
  assert.equal(new TextDecoder().decode((await s.getItemBytes!("co-fp-Company_P", "model3d", "Sub A/P.3dshapes/a+1.step"))!), "ISO");
  assert.equal(await s.getItemBytes!("co-fp-Company_P", "model3d", "none.step"), null);
  assert.equal(await s.getItemBytes!("co-fp-Company_P", "doc", "x.pdf"), null);
  assert.equal(calls.filter((c) => c.url.includes("/models/")).length, 2);
});

test("a symbol whose parent is gone: the others load, and the PDM's reason is shown once", async () => {
  const seen: string[] = [];
  const g = globalThis as { window?: unknown };
  const had = g.window;
  g.window = { dispatchEvent: (e: CustomEvent) => seen.push((e.detail as { text: string }).text) };
  try {
    const why = "The symbol LO is incomplete: it derives from GONE.";
    const { f } = fakeFetch({
      [`GET ${B}`]: () => ({ json: list }),
      [`GET ${B}/co-sym-Company_Reg/bodies`]: () => ({ json: { items: [{ kind: "symbol", name: "OK", body: "abc" }], broken: [{ name: "LO", message: why }] } }),
      [`GET ${B}/co-sym-Company_Reg/items/symbol/LO`]: () => ({ status: 409, json: { code: "symbol-incomplete", message: why } }),
    });
    const s = withCompanyLibs(official, "/api/v1/ecad", f);
    assert.deepEqual((await s.getAllItems!("co-sym-Company_Reg")).map((i) => i.name), ["OK"]);
    assert.equal(await s.getItemBody("co-sym-Company_Reg", "symbol", "LO"), null);
    assert.deepEqual(seen, [why]);
  } finally {
    if (had === undefined) delete g.window;
    else g.window = had;
  }
});

test("live updates only where KiCad's own libraries have them: without, the editor doesn't search the board for library names", async () => {
  const { f } = fakeFetch({});
  assert.equal("enableRealtime" in withCompanyLibs(official as never, "/api/v1/ecad", f), false);
  const asked: string[][] = [];
  const live = withCompanyLibs({ ...official, enableRealtime: async (names: string[]) => void asked.push(names) } as never, "/api/v1/ecad", f);
  await live.enableRealtime!(["Device"]);
  assert.deepEqual(asked, [["Device"]]);
});
