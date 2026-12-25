// Unit test of drc-boards.ts: signal chains that go on to another board, and the design rules check.
//   node --test --import tsx scripts/is1-ecad/web/drc-boards.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { boardsNeeded, chainsOfEngine, chainsOfProject, freshBoards, netsOfBoard, notFetched, onOtherBoard, ownNets, uncheckedChains, withoutOwnName, withoutWorker, withUnchecked } from "./drc-boards.ts";

const bytes = (t: string) => new TextEncoder().encode(t);
const project = (...chains: object[]) => JSON.stringify({ board: { design_settings: { is1_signal_chains: chains } } });
const TX = { name: "TX", nets: ["TX_A", "TX_B", "daughter.kicad_pcb:RX"], parts: [], max: 60 };
const read = (files: Record<string, string>) => (f: string) => (files[f] === undefined ? null : bytes(files[f]!));
/** Boards of KiCad 10, 9 and 5, whose net RX has a pad and a track. */
const V10 = '(kicad_pcb (version 20260101)\n (footprint "J"\n  (pad "1" smd rect (at 0 0) (net "RX") (pinfunction "RX")))\n (segment\n  (start 0 0)\n  (end 20 0)\n  (layer "F.Cu")\n  (net "RX")\n  (uuid "u"))\n)\n';
const V9 = '(kicad_pcb (version 20241229)\n (net 0 "")\n (net 1 "RX")\n (net 2 "GND")\n (footprint "J"\n  (pad "1" smd rect (at 0 0) (net 1 "RX")))\n (segment (start 0 0) (end 20 0) (layer "F.Cu") (net 1) (uuid "u"))\n (via (at 1 1) (net 2))\n)';
const V5 = '(kicad_pcb (version 20171130)\n (net 0 "")\n (net 1 RX)\n (module J (pad 1 smd rect (at 0 0) (net 1 RX)))\n (segment (start 0 0) (end 20 0) (layer F.Cu) (net 1) (tstamp 0))\n)';
const why = (c: object | object[], files: Record<string, string>, rules = "") => uncheckedChains(chainsOfProject(project(...[c].flat()), rules), "main.kicad_pcb", read(files)).map((u) => u.why);

test("which chains leave the open board", () => {
  assert.deepEqual(onOtherBoard("daughter.kicad_pcb:RX"), { file: "daughter.kicad_pcb", net: "RX" });
  assert.deepEqual(onOtherBoard("daughter.kicad_pcb:/USB/D+"), { file: "daughter.kicad_pcb", net: "/USB/D+" });
  for (const n of ["TX_A", "/sheet/NET", "a:b", ".kicad_pcb:RX", "daughter.kicad_pcb:"]) assert.equal(onOtherBoard(n), null, n);
  assert.equal(onOtherBoard("main.kicad_pcb:TX", "main.kicad_pcb"), null, "the open board itself");
  assert.deepEqual(boardsNeeded(chainsOfProject(project(TX, TX))), ["daughter.kicad_pcb"]);
  assert.deepEqual(boardsNeeded(chainsOfProject(project({ ...TX, nets: ["TX_A", "TX_B"] }))), [], "the worker does it");
  assert.deepEqual(boardsNeeded(chainsOfProject(project({ name: "F", nets: TX.nets }))), [], "nothing to check there: the worker, too");
  assert.deepEqual(ownNets(chainsOfProject(project(TX)), "main.kicad_pcb"), ["TX_A", "TX_B"]);
  for (const t of ["", "{", "[]", "{}", '{"board":null}', '{"x":"a.kicad_pcb:b"}', '{"is1_signal_chains"']) assert.deepEqual(chainsOfProject(t), [], t);
});

test("the other board is there, whole, and the net has a track: checked, nothing said, whatever KiCad wrote it", () => {
  for (const b of [V10, V9, V5]) {
    assert.deepEqual(why(TX, { "daughter.kicad_pcb": b }), []);
    const live = chainsOfEngine([{ name: "TX", nets: TX.nets, limit: "length", max: 60, other_boards_length_mm: 20 }]);
    assert.deepEqual(uncheckedChains(live, "main.kicad_pcb", read({ "daughter.kicad_pcb": b })), []);
  }
});

test("the net is gone and its name still stands there, as a pin's name, a text or a part of another net: no pass", () => {
  for (const b of [
    '(kicad_pcb (footprint "U" (pad "1" smd rect (net "/UART_RX") (pinfunction "RX"))) (segment (net "/UART_RX")))',
    '(kicad_pcb (gr_text "RX") (net_class "x" (add_net "RX")) (zone (net 3) (net_name "RX")))',
    '(kicad_pcb (gr_text "see (net \\"RX\\")"))',
    '(kicad_pcb (net 1 "RX2") (net 2 "/RX"))',
  ]) assert.deepEqual(why(TX, { "daughter.kicad_pcb": b }), ["no-net"], b);
});

test("the other board's file is damaged, or the net has no track there: no pass", () => {
  for (const b of ['(kicad_pcb (net 1 "RX") (segment (st', V10.slice(0, -4), `${V10})`, "", "<html>busy</html>", '(kicad_pcb (net 1 "RX) (segment (net 1)))']) assert.deepEqual(why(TX, { "daughter.kicad_pcb": b }), ["damaged"], b);
  assert.deepEqual(why(TX, { "daughter.kicad_pcb": '(kicad_pcb (net 1 "RX")\n (footprint "J" (pad "1" (net 1 "RX")))\n (segment (net 2))\n (via (net 1)))' }), ["no-tracks"]);
  // Nothing measured by the engine: whatever the file looks like. Its number settles it the other way, too.
  const live = (mm?: number, nets = TX.nets) => chainsOfEngine([{ name: "TX", nets, limit: "length", max: 60, ...(mm ? { other_boards_length_mm: mm } : {}) }]);
  const of = (c: ReturnType<typeof live>, b: string) => uncheckedChains(c, "main.kicad_pcb", read({ "daughter.kicad_pcb": b })).map((u) => [u.why, u.net]);
  assert.deepEqual(of(live(), V10), [["no-tracks", "RX"]]);
  assert.deepEqual(of(live(3), '(kicad_pcb (net "RX"))'), []);
  // Two nets there: the engine gives their sum only.
  assert.deepEqual(of(live(20, [...TX.nets, "daughter.kicad_pcb:RX2"]), V10.replace("(segment", '(footprint "K" (pad "1" (net "RX2")))\n(segment')), [["no-tracks", "RX2"]]);
});

test("not there, not fetched, or limited by delay: the chain couldn't be checked; one without a limit has nothing to check", () => {
  assert.deepEqual(why(TX, {}), ["no-board"]);
  assert.deepEqual(uncheckedChains(chainsOfProject(project(TX)), "main.kicad_pcb", () => "not-fetched").map((u) => u.why), ["not-fetched"]);
  assert.deepEqual(why({ ...TX, time_domain: true }, { "daughter.kicad_pcb": V10 }), ["delay"]);
  assert.deepEqual(why({ ...TX, nets: [...TX.nets, "third.kicad_pcb:Q"] }, { "daughter.kicad_pcb": V10 }), ["no-board"], "one of two");
  const free = { name: "F", nets: TX.nets };
  assert.deepEqual(why(free, {}), []);
  assert.deepEqual(why({ ...free, min: 10 }, {}), ["no-board"]);
  assert.deepEqual(why(free, {}, "(version 1)\n(rule a (constraint length (max 60mm)))"), ["no-board"], "a custom rule's limit");
  assert.deepEqual(why(free, {}, "(version 1)\n(rule a (constraint clearance (min 1mm)))"), []);
  assert.equal(chainsOfEngine([{ name: "D", nets: TX.nets, limit: "delay", max: 3 }])[0]!.delay, true);
});

test("a match group is compared only as KiCad does it: two chains, and a tolerance on one of them", () => {
  const a = { name: "A", nets: TX.nets, group: "G" }, b = { name: "B", nets: ["TX_C"], group: "G" };
  assert.deepEqual(why([a, b], {}), [], "no tolerance: KiCad checks nothing");
  assert.deepEqual(why({ ...a, group_tolerance: 1 }, {}), [], "nothing to compare it with");
  assert.deepEqual(why([a, { ...b, group: "H", group_tolerance: 1 }], {}), [], "another group's");
  assert.deepEqual(why([a, { ...b, group_tolerance: 1 }], {}), ["no-board"], "on the other chain of the group");
  const live = (x: object, y: object) => chainsOfEngine([{ ...a, ...x }, { ...b, ...y }]);
  assert.deepEqual(live({}, { tolerance: 1 }).map((c) => c.limited), [true, true]);
  assert.deepEqual(live({}, {}).map((c) => c.limited), [false, false]);
  // By time or by length: as the chain with the smallest tolerance says.
  assert.deepEqual(live({ limit: "length", tolerance: 2 }, { limit: "delay", tolerance: 1 }).map((c) => c.delay), [true, true]);
  assert.deepEqual(live({ limit: "delay", tolerance: 2 }, { limit: "length", tolerance: 1 }).map((c) => c.delay), [false, false]);
});

test("a net of the open board that is gone counts 0 as well: no pass, also in a chain within the board", () => {
  const has = (n: string) => ["TX_A", "TX_B"].includes(n);
  const of = (nets: string[], more: object = { max: 60 }) => uncheckedChains(chainsOfProject(project({ name: "TX", nets, ...more })), "main.kicad_pcb", read({ "daughter.kicad_pcb": V10 }), has).map((u) => [u.why, u.net]);
  assert.deepEqual(of(TX.nets), []);
  assert.deepEqual(of(["TX_GONE", "daughter.kicad_pcb:RX"]), [["no-own-net", "TX_GONE"]]);
  assert.deepEqual(of(["TX_A", "TX_GONE"]), [["no-own-net", "TX_GONE"]]);
  assert.deepEqual(of(["TX_A", "main.kicad_pcb:TX_B"]), [["no-own-net", "main.kicad_pcb:TX_B"]], "KiCad finds none of that name");
  assert.deepEqual(of(["TX_GONE"], {}), [], "without a limit");
});

test("a board read in pieces of any size: names with quotes, brackets and letters beyond ASCII", () => {
  for (const net of ["RX", 'A"B', "back\\slash", "Größe", "/USB/D+", "Net-(U1-RX)"]) {
    const file = bytes(`(kicad_pcb\n (title "${"x".repeat(97)}")\n (net 7 ${JSON.stringify(net)})\n (segment (width 1) (net 7))\n (gr_text "ü")\n)\n`);
    for (const piece of [1, 7, 100, 1000]) {
      const b = netsOfBoard(file, [net, `${net}x`], piece);
      assert.deepEqual([b.whole, [...b.nets], [...b.tracked]], [true, [net], [net]], `${net} ${piece}`);
    }
  }
});

test("the other boards' saved state is fetched before the check: a new one is written, the same one isn't, a deleted one goes, one that can't be had is said", async () => {
  const mine: Record<string, Uint8Array> = { "same.kicad_pcb": bytes("a"), "new.kicad_pcb": bytes("a"), "gone.kicad_pcb": bytes("a"), "down.kicad_pcb": bytes("a"), "slow.kicad_pcb": bytes("a") };
  const did: string[] = [];
  const server = async (f: string) => {
    if (f.startsWith("gone")) throw new Error(`download failed (404): ${f}`);
    if (f.startsWith("down")) throw new Error(`download failed (503): ${f}`);
    if (f.startsWith("slow")) return new Promise<Uint8Array>(() => undefined);
    return bytes(f.startsWith("same") ? "a" : "b");
  };
  const deps = { fetch: server, has: (f: string) => mine[f] ?? null, write: (f: string) => void did.push(`write ${f}`), remove: (f: string) => void did.push(`remove ${f}`), waitMs: 20 };
  await freshBoards([...Object.keys(mine), "added.kicad_pcb"], deps);
  assert.deepEqual(did.sort(), ["remove gone.kicad_pcb", "write added.kicad_pcb", "write new.kicad_pcb"]);
  assert.deepEqual([...notFetched].sort(), ["down.kicad_pcb", "slow.kicad_pcb"]);
  await freshBoards(["down.kicad_pcb", "slow.kicad_pcb"], { ...deps, fetch: async () => bytes("a") });
  assert.deepEqual([...notFetched], [], "had now");
});

test("the result says it as an error, and is no pass; without such a chain it is as it was", () => {
  const r = { summary: { errors: 0, warnings: 3, pass: true }, counts: { violations: 3, unconnected_items: 0 }, report: { violations: [{ type: "x" }], unconnected_items: [] }, parity_checked: false };
  assert.equal(withUnchecked(r, []), r);
  const now = withUnchecked(r, uncheckedChains(chainsOfProject(project(TX)), "main.kicad_pcb", read({}))) as any;
  assert.deepEqual([now.summary, now.counts, now.parity_checked], [{ errors: 1, warnings: 3, pass: false }, { violations: 4, unconnected_items: 0 }, false]);
  assert.deepEqual(now.report.violations.map((v: any) => [v.type, v.severity]), [["length_out_of_range", "error"], ["x", undefined]]);
  assert.match(now.report.violations[0].description, /^Signal chain "TX" could not be checked: the board daughter\.kicad_pcb/);
  assert.deepEqual(withUnchecked({} as any, [{ chain: "TX", why: "delay", file: "d.kicad_pcb", net: "RX" }]).summary, { errors: 1, pass: false }, "a result without counts");
});

test("asked without the worker, which is there again right after, also after an error", () => {
  const g = globalThis as { is1DrcWorker?: unknown };
  g.is1DrcWorker = "w";
  assert.equal(withoutWorker(() => g.is1DrcWorker), undefined);
  assert.throws(() => withoutWorker(() => { throw new Error("no"); }));
  assert.equal(g.is1DrcWorker, "w");
});

test("a net that is gone on the open board, named by the engine already: no second error; in doubt there are two", () => {
  const gone = [{ chain: "TX", why: "no-own-net", file: "main.kicad_pcb", net: "GONE" }] as const;
  const engine = (o: object = {}) => ({ type: "length_out_of_range", severity: "error", description: "Signal chain TX could not be checked: this board has no net OLD any more; this board has no net GONE any more", items: [], ...o });
  const errors = (...violations: object[]) => {
    const r = withUnchecked({ summary: { errors: violations.length, warnings: 0, pass: false }, counts: { violations: violations.length }, report: { violations } } as any, [...gone]) as any;
    assert.deepEqual([r.summary.pass, r.counts.violations, r.chains_not_checked.length], [false, r.report.violations.length, 1]);
    assert.equal(r.summary.errors, r.report.violations.length);
    return r.report.violations.length;
  };
  assert.equal(errors(engine()), 1, "said by the engine");
  assert.equal(errors(), 1, "an older engine says nothing: the page does");
  for (const [what, v] of Object.entries({
    "another chain": engine({ description: "Signal chain TX2 could not be checked: this board has no net GONE any more" }),
    "another net": engine({ description: "Signal chain TX could not be checked: this board has no net GONE2 any more" }),
    "another reason": engine({ description: "Signal chain TX could not be checked: the board d.kicad_pcb has no net GONE" }),
    "a warning in this project": engine({ severity: "warning" }),
    "excluded by the user": engine({ excluded: true }),
    "a chain that is too long": engine({ description: "Track length out of range (rule 'signal chain TX' max length 1 mm; actual 2 mm)" }),
  })) assert.equal(errors(v), 2, what);
});

test("this board's own name before a net: taken off for an engine that counts such a net; for an older one the net is gone", () => {
  const own = "main.kicad_pcb", has = (n: string) => n === "TX_A" || n === "TX_B";
  const named = chainsOfProject(project({ name: "TX", nets: ["main.kicad_pcb:TX_A", "TX_B", "daughter.kicad_pcb:RX"], max: 60 }));
  const whys = (c: typeof named) => uncheckedChains(c, own, read({ "daughter.kicad_pcb": V10 }), has).map((u) => [u.why, u.net]);
  assert.deepEqual(whys(named), [["no-own-net", "main.kicad_pcb:TX_A"]], "older");
  const plain = withoutOwnName(named, own);
  assert.deepEqual([plain[0]!.nets, whys(plain), ownNets(plain, own)], [["TX_A", "TX_B", "daughter.kicad_pcb:RX"], [], ["TX_A", "TX_B"]]);
  assert.deepEqual(whys(withoutOwnName(chainsOfProject(project({ name: "TX", nets: ["main.kicad_pcb:GONE"], max: 60 })), own)), [["no-own-net", "GONE"]], "gone all the same");
  for (const o of ["", "ain.kicad_pcb"]) assert.deepEqual(withoutOwnName(named, o), named, `own name "${o}"`);
  assert.deepEqual(withoutOwnName([{ name: "x", nets: ["main.kicad_pcb:"], delay: false, limited: true }], own)[0]!.nets, ["main.kicad_pcb:"]);
});
