// Unit test of lazy-libs.ts (not copied into the editor's tree; the module imports only types).
//   node --test --import tsx scripts/is1-ecad/web/lazy-libs.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { indexedItemNames, lazyOfficialLibs, libsIndexUrl } from "./lazy-libs.ts";

const MANIFEST = "/is1-ecad/libs/kicad/10.0.5/manifest.json";
const INDEX = {
  format: "is1-libs-index/1",
  schema: 1,
  tag: "10.0.5",
  libs: {
    "symbol-Device": { kind: "symbol", token: "aa", rows: [{ n: "C" }, { n: "R", d: "Resistor" }] },
    "footprint-Resistor_SMD": { kind: "footprint", token: "bb", rows: [{ n: "R_0603", pc: 2, up: 2 }] },
  },
};

/** PCBJam's cdn source as far as these tests go: every call that would open a library's bundle is counted. */
function official() {
  const opened: string[] = [];
  const open = (id: string) => opened.push(id);
  return {
    opened,
    source: {
      listLibs: async (kind?: string) => [{ id: "symbol-Device", name: "Device", type: "origin" }, { id: "symbol-Other", name: "Other", type: "origin" }, { id: "footprint-Resistor_SMD", name: "Resistor_SMD", type: "origin" }].filter((l) => !kind || l.id.startsWith(kind)),
      listItems: async (id: string) => (open(id), [{ kind: "symbol", name: "X" }]),
      getItemBody: async (id: string, _k: string, n: string) => (open(id), `(body ${n})`),
      getAllItems: async (id: string) => (open(id), [{ kind: "symbol", name: "X", body: new Uint8Array([1]) }]),
      getLibIndex: async (id: string, kind: string) => (open(id), { kind, token: "bundle", rows: [{ n: "X" }] }) as never,
      peekLibIndex: (id: string) => (open(id), undefined),
      prepareLibIndexes: async () => {
        open("*every library*");
      },
      presync: async () => {
        open("*every bundle*");
      },
      syncState: async () => ({ total: 2, warm: 0, coldBytes: 10, sizesKnown: true }),
      getFpIndex: async () => "{}",
    },
  };
}
function fetcher(status = 200, body: unknown = INDEX) {
  const urls: string[] = [];
  const f = (async (input: RequestInfo | URL) => {
    urls.push(String(input));
    return new Response(JSON.stringify(body), { status });
  }) as typeof fetch;
  return { f, urls };
}
const quiet = () => {};

test("the index's address: the editor's base, the library tag from the manifest", () => {
  assert.equal(libsIndexUrl(MANIFEST, "/is1-ecad/"), "/is1-ecad/libs-index/10.0.5/index.json");
  assert.equal(libsIndexUrl(MANIFEST, "/is1-ecad"), "/is1-ecad/libs-index/10.0.5/index.json");
  assert.equal(libsIndexUrl("https://cdn.example/x.json", "/"), null);
});

test("opening the editor downloads no library: the warm-up and the choosers read the one index", async () => {
  const o = official();
  const { f, urls } = fetcher();
  const s = lazyOfficialLibs(o.source as never, MANIFEST, { base: "/is1-ecad/", fetchImpl: f, log: quiet })!;
  // What WasmTool does at boot: presync, then the index of every symbol library, then the warm-up's peeks.
  const progress: unknown[] = [];
  await s.presync!({ kind: "symbol", onProgress: (p) => progress.push(p) });
  await s.prepareLibIndexes!("symbol");
  await s.prepareLibIndexes!("footprint");
  const peek = s.peekLibIndex!("symbol-Device", "symbol");
  assert.deepEqual(peek, { kind: "symbol", token: "aa", rows: [{ n: "C" }, { n: "R", d: "Resistor" }] });
  assert.deepEqual(o.opened, [], "no bundle opened, no presync of every bundle");
  assert.deepEqual(urls, ["/is1-ecad/libs-index/10.0.5/index.json"], "one request: the index");
  assert.deepEqual(progress, [{ done: 0, total: 0, current: "" }]);
  // A chooser's batch and a library's listing: from the index.
  assert.equal((await s.getLibIndex!("footprint-Resistor_SMD", "footprint"))!.token, "bb");
  assert.deepEqual(await s.listItems("symbol-Device"), [{ kind: "symbol", name: "C" }, { kind: "symbol", name: "R" }]);
  assert.deepEqual(o.opened, []);
  assert.equal(urls.length, 1, "the index is asked for once");
  assert.equal((await s.listLibs()).length, 3, "the library list as before");
  assert.deepEqual(await s.syncState!("symbol"), { total: 2, warm: 0, coldBytes: 10, sizesKnown: true });
});

test("a library's bundle comes when one of its items is opened", async () => {
  const o = official();
  const s = lazyOfficialLibs(o.source as never, MANIFEST, { base: "/is1-ecad/", fetchImpl: fetcher().f, log: quiet })!;
  assert.equal(await s.getItemBody("symbol-Device", "symbol", "R"), "(body R)");
  assert.equal((await s.getAllItems!("footprint-Resistor_SMD")).length, 1);
  assert.deepEqual(o.opened, ["symbol-Device", "footprint-Resistor_SMD"]);
});

test("a library the index doesn't have, or a kind it doesn't hold, is indexed from its bundle when asked", async () => {
  const o = official();
  const s = lazyOfficialLibs(o.source as never, MANIFEST, { base: "/is1-ecad/", fetchImpl: fetcher().f, log: quiet })!;
  await s.prepareLibIndexes!("symbol");
  assert.equal((await s.getLibIndex!("symbol-Other", "symbol"))!.token, "bundle");
  assert.deepEqual(await s.listItems("symbol-Other"), [{ kind: "symbol", name: "X" }]);
  assert.equal((await s.getLibIndex!("symbol-Device", "footprint"))!.token, "bundle", "the right kind only");
  // The warm-up never opens one: no index for it means none (KiCad indexes it when a chooser opens it).
  assert.equal(s.peekLibIndex!("symbol-Other", "symbol"), null);
  assert.deepEqual(o.opened, ["symbol-Other", "symbol-Other", "symbol-Device"]);
});

test("without the index (missing, an error, another format) nothing is downloaded at boot either", async () => {
  for (const [status, body] of [[404, {}], [500, {}], [200, { format: "other", libs: {} }]] as const) {
    const o = official();
    const s = lazyOfficialLibs(o.source as never, MANIFEST, { base: "/is1-ecad/", fetchImpl: fetcher(status, body).f, log: quiet })!;
    assert.equal(s.peekLibIndex!("symbol-Device", "symbol"), undefined, "not known yet while the index loads");
    await s.presync!({ kind: "symbol" });
    await s.prepareLibIndexes!("symbol");
    assert.equal(s.peekLibIndex!("symbol-Device", "symbol"), null, `${status}: no index, no download`);
    assert.deepEqual(o.opened, []);
    // A chooser still works: its library from its bundle.
    assert.equal((await s.getLibIndex!("symbol-Device", "symbol"))!.token, "bundle");
  }
});

test("no official source: none", () => {
  assert.equal(lazyOfficialLibs(null, MANIFEST), null);
});

test("the agent tools' library search reads item names from the same index (one request, no manifests)", async () => {
  const o = official();
  const { f, urls } = fetcher();
  lazyOfficialLibs(o.source as never, MANIFEST, { base: "/is1-ecad/", fetchImpl: f, log: quiet });
  assert.deepEqual(await indexedItemNames("symbol-Device"), ["C", "R"]);
  assert.deepEqual(await indexedItemNames("footprint-Resistor_SMD"), ["R_0603"]);
  assert.equal(await indexedItemNames("symbol-Other"), null, "not in the index: the caller reads its manifest");
  assert.equal(urls.length, 1);
  assert.deepEqual(o.opened, []);
  // No index (an older build): null for every library.
  lazyOfficialLibs(official().source as never, MANIFEST, { base: "/is1-ecad/", fetchImpl: fetcher(404).f, log: quiet });
  assert.equal(await indexedItemNames("symbol-Device"), null);
});
