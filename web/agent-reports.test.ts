// Unit tests of agent-reports.ts (the module imports nothing of the editor).
//   node --test --import tsx scripts/is1-ecad/web/agent-reports.test.ts
// KICAD_DEMOS=<kicad/demos> also checks the cm5_minima demo (6 copper layers) against its file.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import * as R from "./agent-reports.ts";

// A 6-layer board: "Gate SC" joins Q1 (SMD gate) and U2 (THT driver output) with tracks on F.Cu
// and In2.Cu, one through via, a zone on B.Cu with two fill islands; U2's other pins are on the
// driver's return net "Kelvin SC".
const BOARD = `(kicad_pcb (version 20241229) (generator "pcbnew")
  (layers (0 "F.Cu" signal) (4 "In1.Cu" signal) (6 "In2.Cu" signal) (8 "In3.Cu" signal) (10 "In4.Cu" signal) (2 "B.Cu" signal) (25 "Edge.Cuts" user))
  (net 0 "") (net 1 "Gate SC") (net 2 "Kelvin SC") (net 3 "GND")
  (footprint "Pkg:TO-247" (layer "F.Cu") (uuid "fp-q1") (at 10 20 90)
    (property "Reference" "Q1") (property "Value" "C3M0040120K") (property "MPN" "C3M0040120K")
    (attr smd)
    (pad "1" smd rect (at 1 0) (size 1 1) (layers "F.Cu" "F.Paste" "F.Mask") (net 1 "Gate SC") (pinfunction "G") (pintype "input") (uuid "pad-q1-1"))
    (pad "2" smd rect (at -1 0) (size 1 1) (layers "F.Cu") (net 2 "Kelvin SC") (pinfunction "KS") (pintype "passive") (uuid "pad-q1-2"))
    (pad "" np_thru_hole circle (at 0 3) (size 2 2) (drill 2) (layers "*.Cu" "*.Mask") (uuid "pad-q1-h"))
    (model "\${KICAD10_3DMODEL_DIR}/Package_TO_SOT_THT.3dshapes/TO-247.step"))
  (footprint "Pkg:DIP-8" (layer "F.Cu") (uuid "fp-u2") (at 30 20)
    (property "Reference" "U2") (property "Value" "UCC5350")
    (attr through_hole)
    (pad "6" thru_hole circle (at 0 0) (size 1.6 1.6) (drill 0.8) (layers "*.Cu" "*.Mask") (net 1 "Gate SC") (pinfunction "OUT") (pintype "output") (uuid "pad-u2-6"))
    (pad "5" thru_hole circle (at 0 2.54) (size 1.6 1.6) (drill 0.8) (layers "*.Cu" "*.Mask") (net 2 "Kelvin SC") (pinfunction "VEE2") (pintype "power_in") (uuid "pad-u2-5"))
    (pad "4" thru_hole circle (at 0 5.08) (size 1.6 1.6) (drill 0.8) (layers "*.Cu" "*.Mask") (net 3 "GND") (uuid "pad-u2-4")))
  (segment (start 10 19) (end 20 19) (width 0.4) (layer "F.Cu") (net 1) (uuid "seg-1"))
  (segment (start 20 19) (end 20 23) (width 0.4) (layer "F.Cu") (net 1) (uuid "seg-2"))
  (arc (start 20 23) (mid 21.414214 23.585786) (end 22 25) (width 0.3) (layer "In2.Cu") (net 1) (uuid "arc-1"))
  (segment (start 22 25) (end 30 20) (width 0.3) (layer "In2.Cu") (net 1) (uuid "seg-3"))
  (segment (start 40 40) (end 41 40) (width 0.2) (layer "F.Cu") (net 3) (uuid "seg-gnd"))
  (via (at 20 23) (size 0.6) (drill 0.3) (layers "F.Cu" "B.Cu") (net 1) (uuid "via-1"))
  (via (at 50 50) (size 0.6) (drill 0.3) (layers "F.Cu" "B.Cu") (net 3) (uuid "via-gnd"))
  (zone (net 1) (net_name "Gate SC") (layer "B.Cu") (uuid "zone-1") (name "gate pour") (priority 1)
    (connect_pads (clearance 0.2)) (fill yes (island_removal_mode 1))
    (polygon (pts (xy 0 0) (xy 10 0) (xy 10 10) (xy 0 10)))
    (filled_polygon (layer "B.Cu") (pts (xy 0 0) (xy 4 0) (xy 4 5) (xy 0 5)))
    (filled_polygon (layer "B.Cu") (pts (xy 6 0) (xy 10 0) (xy 10 2) (xy 6 2))))
)`;

const DRC: R.DrcReport = {
  violations: [
    { type: "track_dangling", severity: "warning", description: "Track has unconnected end", items: [{ uuid: "seg-3", description: "Track [Gate SC] on In2.Cu", pos: { x: 22, y: 25 } }] },
    { type: "clearance", severity: "error", description: "Clearance violation", items: [{ uuid: "seg-gnd", description: "Track [GND] on F.Cu", pos: { x: 40, y: 40 } }, { uuid: "via-gnd", description: "Via [GND]", pos: { x: 40.1, y: 40 } }] },
    { type: "isolated_copper", severity: "warning", description: "Isolated copper fill", items: [{ uuid: "zone-1", description: "Zone [Gate SC] on B.Cu", pos: { x: 8, y: 1 } }] },
  ],
  unconnected_items: [
    { type: "unconnected_items", severity: "error", description: "Missing connection between items", items: [{ uuid: "pad-q1-1", description: "Pad 1 [Gate SC] of Q1 on F.Cu", pos: { x: 10, y: 19 } }, { uuid: "zone-1", description: "Zone [Gate SC] on B.Cu", pos: { x: 2, y: 2 } }] },
  ],
  schematic_parity: [],
};

test("parseSexpr keeps quotes and escapes like PCBJam's; unq removes them", () => {
  const [n] = R.parseSexpr('(a "b \\"c\\"" (d 1.5) e)');
  assert.deepEqual(n, ["a", '"b \\"c\\""', ["d", "1.5"], "e"]);
  assert.equal(R.unq('"b \\"c\\""'), 'b "c"');
  assert.throws(() => R.parseSexpr("(a"), /unbalanced/);
});

test("board from a file: footprints, absolute pad positions, pad types, tracks, vias, zones, copper layers", () => {
  const b = R.boardFromText(BOARD);
  assert.deepEqual(b.copperLayers, ["F.Cu", "In1.Cu", "In2.Cu", "In3.Cu", "In4.Cu", "B.Cu"]);
  const q1 = b.footprints.find((f) => f.ref === "Q1")!;
  // (at 1 0) turned 90° counter-clockwise on screen (y down): (0, -1) from the anchor.
  assert.deepEqual([q1.pads[0]!.x, q1.pads[0]!.y], [10, 19]);
  assert.deepEqual(q1.pads.map((p) => p.type), ["SMD", "SMD", "NPTH"]);
  assert.equal(b.tracks.filter((t) => t.net === "Gate SC").length, 4);
  const arc = b.tracks.find((t) => t.kind === "arc")!;
  assert.ok(Math.abs(arc.length - Math.PI) < 0.01, `a quarter circle of radius 2: ${arc.length}`);
  assert.equal(b.vias.length, 2);
  const z = b.zones[0]!;
  assert.equal(z.net, "Gate SC");
  assert.equal(z.island_removal, "keep all islands");
  assert.deepEqual(z.fills, [{ layer: "B.Cu", islands: 2, area_mm2: 28 }]);
  assert.ok(b.nets.includes("Kelvin SC"));
  // One item after the other (a big board is read so), the same board.
  const root = R.parseSexpr(BOARD)[0] as R.SNode[], top = root.filter(R.isList);
  const one = function* () { yield* top; };
  assert.deepEqual(R.boardOf(one(), R.netTableOf(root), b.copperLayers), b);
});

test("net report: one call has pads with numbers and types, tracks per layer, vias, zones, return-path nets, connectivity and DRC", () => {
  const b = R.boardFromText(BOARD);
  const r = R.netReport({ board: b, net: "Gate SC", source: "test", drc: { report: DRC, source: "KiCad DRC run now" } }) as Record<string, any>;
  assert.equal(r.summary.pads, 2);
  assert.deepEqual(r.summary.pads_by_type, { SMD: 1, THT: 1 });
  assert.deepEqual(r.pads.map((p: any) => `${p.ref}.${p.pad} ${p.type} ${p.pin}`), ["Q1.1 SMD G", "U2.6 THT OUT"]);
  assert.deepEqual(r.pads[1].layers, b.copperLayers, "a through-hole pad is on every copper layer");
  assert.deepEqual(Object.keys(r.tracks), ["F.Cu", "In2.Cu"], "tracks in stack order");
  assert.deepEqual(r.tracks["F.Cu"], { segments: 2, length_mm: 14, widths_mm: [0.4] });
  assert.equal(r.tracks["In2.Cu"].arcs, 1);
  assert.equal(r.summary.vias, 1);
  assert.deepEqual(r.vias[0], { x_mm: 20, y_mm: 23, type: "through", layers: ["F.Cu", "B.Cu"], spans: 6, drill_mm: 0.3, size_mm: 0.6 });
  assert.equal(r.layer_changes.tht_pads, 1);
  assert.equal(r.zones[0].filled_area_mm2, 28);
  assert.deepEqual(r.zones[0].fill_islands, { "B.Cu": 2 });
  const u2 = r.components.find((c: any) => c.ref === "U2");
  assert.deepEqual(u2.other_nets["Kelvin SC"], ["5 VEE2"], "the driver's return pin and its net");
  assert.equal(r.connectivity.connected, false);
  assert.equal(r.connectivity.unconnected, 1);
  assert.equal(r.connectivity.copper_groups, 2);
  assert.deepEqual(r.connectivity.unconnected_pads, ["Q1.1"]);
  assert.equal(r.drc.total, 2, "the dangling track and the isolated fill, not the GND clearance");
  assert.deepEqual(r.drc.violations.map((g: any) => g.type).sort(), ["isolated_copper", "track_dangling"]);
  assert.ok(r.status.verified.some((s: string) => /connectivity engine/.test(s)));
  // Without a DRC the report says connectivity is unverified, and a pad without a number is said.
  const n = R.netReport({ board: b, net: "Gate SC", source: "test" }) as Record<string, any>;
  assert.equal(n.connectivity, undefined);
  assert.ok(n.status.unverified.some((s: string) => /connectivity/.test(s)));
});

test("net report: KiCad's numbers when given (Net Inspector, zone fills out of date), schematic pin names fill gaps", () => {
  const b = R.boardFromText(BOARD);
  const pins = new Map([["U2", new Map([["4", { name: "GND", type: "power_in" }]])]]);
  const r = R.netReport({ board: b, net: "GND", source: "t", kicadLengths: { net: "GND", pads: 1, vias: 1, track_mm: 1 }, engineZones: [], fillsDirty: true, schematicPins: pins, schematicSource: "files" }) as Record<string, any>;
  assert.equal(r.pads[0].pin, "GND");
  assert.equal(r.kicad_net_inspector.vias, 1);
  assert.ok(r.status.verified.some((s: string) => /schematic/.test(s)));
});

test("caps: lists end in 'truncated, N more'; shrink fits any size and keeps keys", () => {
  assert.deepEqual(R.capList([1, 2, 3, 4], 2), [1, 2, "truncated, 2 more"]);
  const big = { name: "x", items: Array.from({ length: 5000 }, (_, i) => ({ i, text: "abcdefghij" })), small: [1, 2] };
  const s = R.shrink(big, 4000) as { name: string; items: unknown[]; small: number[] };
  assert.ok(JSON.stringify(s).length <= 4000);
  assert.equal(s.name, "x");
  assert.match(String(s.items[s.items.length - 1]), /^truncated, \d+ more$/);
  const kept = s.items.length - 1, more = Number(/(\d+)/.exec(String(s.items[kept]))![1]);
  assert.equal(kept + more, 5000, "the marker counts what was cut");
  // A big net report stays under the editor's result size.
  const b = R.boardFromText(BOARD);
  for (let k = 0; k < 400; k++) b.vias.push({ x: k, y: k, size: 0.6, drill: 0.3, layers: ["F.Cu", "B.Cu"], type: "through", net: "Gate SC" });
  const r = R.netReport({ board: b, net: "Gate SC", source: "t" }) as Record<string, any>;
  assert.equal(r.vias.length, 41);
  assert.equal(r.vias[40], "truncated, 361 more");
});

test("DRC summary: grouped by type with nets and positions; unconnected by net; filtered by net", () => {
  const b = R.boardFromText(BOARD);
  const s = R.drcSummary(DRC, R.itemIndex(b), { maxPerType: 1 });
  assert.deepEqual(s.summary, { errors: 2, warnings: 2, excluded: 0, pass: false, violations: 3, unconnected: 1, parity: 0 });
  assert.equal(s.violations[0]!.type, "clearance", "errors first");
  assert.deepEqual(s.violations[0]!.nets, { GND: 1 });
  assert.deepEqual(s.unconnected.by_net, { "Gate SC": 1 });
  assert.equal((s.unconnected.at[0] as any).x_mm, 10);
  const only = R.drcSummary(DRC, R.itemIndex(b), { net: "GND" });
  assert.equal(only.summary.violations, 1);
  assert.equal(only.summary.unconnected, 0);
});

test("ERC summary: grouped by type and sheet", () => {
  const s = R.ercSummary({ sheets: [
    { path: "/", violations: [{ type: "pin_not_connected", severity: "error", items: [{ description: "Pin 3 of U1", pos: { x: 1, y: 2 } }] }] },
    { path: "/Power/", violations: [{ type: "pin_not_connected", severity: "error", items: [{ description: "Pin 1 of U5", pos: { x: 3, y: 4 } }] }, { type: "power_pin_not_driven", severity: "error", excluded: true }] },
  ] });
  assert.deepEqual(s.summary, { errors: 2, warnings: 0, excluded: 1, pass: false, total: 3 });
  assert.equal(s.violations[0]!.count, 2);
  assert.deepEqual(s.violations[0]!.at.map((x: any) => x.sheet), ["/", "/Power/"]);
  assert.deepEqual(s.by_sheet, { "/": 1, "/Power/": 1 });
});

// A root sheet using one child sheet twice (two references for the same symbol), a power symbol,
// a DNP part and lib_symbols with a common pin (unit 0) and per-unit pins.
const ROOT = `(kicad_sch (version 20250610) (uuid "root")
  (lib_symbols
    (symbol "Device:R" (symbol "R_0_1") (symbol "R_1_1" (pin passive line (at 0 0 0) (length 1) (name "~") (number "1")) (pin passive line (at 0 1 0) (length 1) (name "~") (number "2")))))
  (symbol (lib_id "power:GND") (at 0 0 0) (unit 1) (property "Reference" "#PWR01") (property "Value" "GND"))
  (symbol (lib_id "Device:R") (at 10 20 0) (unit 1) (dnp yes) (in_bom yes) (on_board yes) (uuid "r9")
    (property "Reference" "R9") (property "Value" "10k") (property "Footprint" "R:R_0603")
    (instances (project "p" (path "/root" (reference "R9") (unit 1)))))
  (global_label "Gate SC" (at 5 5 0))
  (sheet (at 0 0) (size 10 10) (uuid "s1") (property "Sheetname" "Driver A") (property "Sheetfile" "driver.kicad_sch")
    (instances (project "p" (path "/root" (page "2")))))
  (sheet (at 0 0) (size 10 10) (uuid "s2") (property "Sheetname" "Driver B") (property "Sheetfile" "driver.kicad_sch")
    (instances (project "p" (path "/root" (page "3")))))
  (sheet_instances (path "/" (page "1"))))`;
const DRIVER = `(kicad_sch (version 20250610) (uuid "drv")
  (lib_symbols
    (symbol "Driver:UCC5350" (symbol "UCC5350_0_1" (pin power_in line (at 0 0 0) (length 1) (name "VCC1") (number "1")))
      (symbol "UCC5350_1_1" (pin output line (at 0 0 0) (length 1) (name "OUT") (number "6")) (pin power_in line (at 0 0 0) (length 1) (name "VEE2") (number "5")))))
  (symbol (lib_id "Driver:UCC5350") (at 1 2 0) (unit 1) (uuid "u")
    (property "Reference" "U?") (property "Value" "UCC5350") (property "Manufacturer_Part_Number" "UCC5350SBDR")
    (instances (project "p" (path "/root/s1" (reference "U2") (unit 1)) (path "/root/s2" (reference "U3") (unit 1)))))
  (hierarchical_label "OUT" (at 3 3 0)))`;

test("schematic from its files: sheets (a sheet used twice), references per instance, pins from lib_symbols, flags, labels", () => {
  const files: Record<string, string> = { "hw/top.kicad_sch": ROOT, "hw/driver.kicad_sch": DRIVER };
  const s = R.schematicFromFiles((f) => files[f] ?? null, "hw/top.kicad_sch");
  assert.deepEqual(s.sheets.map((x) => [x.path, x.page, x.file]), [["/", "1", "hw/top.kicad_sch"], ["/Driver A/", "2", "hw/driver.kicad_sch"], ["/Driver B/", "3", "hw/driver.kicad_sch"]]);
  assert.deepEqual(s.symbols.map((x) => `${x.ref}@${x.sheet}`), ["R9@/", "U2@/Driver A/", "U3@/Driver B/"], "power symbols left out");
  const u2 = s.symbols.find((x) => x.ref === "U2")!;
  assert.deepEqual(u2.pins.map((p) => `${p.number} ${p.name} ${p.type}`), ["1 VCC1 power_in", "6 OUT output", "5 VEE2 power_in"]);
  assert.equal(s.symbols.find((x) => x.ref === "R9")!.dnp, true);
  assert.equal(s.labels.filter((l) => l.kind === "hierarchical_label").length, 2);
  assert.deepEqual(s.missing, []);
  assert.deepEqual(R.schematicFromFiles(() => null, "x.kicad_sch").missing, ["x.kicad_sch"]);
});

test("schematic from its files: a sheet marked 'do not populate' or out of the BOM marks all its parts, of that use of it only", () => {
  const marked = ROOT.replace('(uuid "s2")', '(in_bom no) (on_board yes) (dnp yes) (uuid "s2")');
  assert.notEqual(marked, ROOT);
  const s = R.schematicFromFiles((f) => ({ "top.kicad_sch": marked, "driver.kicad_sch": DRIVER })[f] ?? null, "top.kicad_sch");
  assert.deepEqual(s.symbols.filter((x) => x.ref !== "R9").map((x) => [x.ref, x.dnp, x.in_bom, x.on_board]), [["U2", false, true, true], ["U3", true, false, true]]);
});

test("component report: footprint, pads with nets and pins, symbol, BOM flags, 3D model, differences", () => {
  const b = R.boardFromText(BOARD);
  const files: Record<string, string> = { "top.kicad_sch": ROOT.replace(/R9/g, "Q1").replace('"10k"', '"C3M0040120K"'), "driver.kicad_sch": DRIVER };
  const s = R.schematicFromFiles((f) => files[f] ?? null, "top.kicad_sch");
  const r = R.componentReport({ ref: "Q1", footprint: b.footprints.find((f) => f.ref === "Q1"), symbols: s.symbols.filter((x) => x.ref === "Q1") }) as Record<string, any>;
  assert.equal(r.footprint.mount, "SMD");
  assert.equal(r.footprint.has_3d_model, true);
  assert.deepEqual(r.pads[0], { pad: "1", type: "SMD", net: "Gate SC", pin: "G", pin_type: "input" });
  assert.equal(r.pads[2].pad, "(no number)");
  assert.equal(r.symbol.bom.dnp, true);
  assert.ok(r.problems.some((p: string) => /DNP differs/.test(p)));
  assert.ok(r.problems.some((p: string) => /footprint differs/.test(p)));
  assert.throws(() => R.componentReport({ ref: "X1" }), /No component X1/);
});

test("parts missing a field: grouped by value and footprint, aliases (Manufacturer_Part_Number) count as MPN, DNP left out", () => {
  const parts = [
    { ref: "R1", value: "10k", footprint: "R_0603", fields: {} },
    { ref: "R2", value: "10k", footprint: "R_0603", fields: { MPN: "" } },
    { ref: "R3", value: "1k", footprint: "R_0603", fields: { MPN: "~" } },
    { ref: "U1", value: "X", footprint: "SOIC", fields: { Manufacturer_Part_Number: "X-1" } },
    { ref: "R4", value: "10k", footprint: "R_0603", fields: {}, dnp: true },
  ];
  const r = R.partsMissing(parts, ["MPN"]);
  assert.equal(r.checked, 4);
  assert.equal(r.left_out, 1);
  const f = r.fields[0] as any;
  assert.equal(f.missing, 3);
  assert.deepEqual(f.found_under, { Manufacturer_Part_Number: 1 });
  assert.deepEqual(f.groups[0], { value: "10k", footprint: "R_0603", refs: ["R1", "R2"] });
});

test("matchNets: exact, wildcard, the short name of a hierarchical net, similar names", () => {
  const all = ["GND", "/Driver A/Gate SC", "/Driver B/Gate SC", "+5V"];
  assert.deepEqual(R.matchNets(all, "GND").matches, ["GND"]);
  assert.deepEqual(R.matchNets(all, "*Gate*").matches.length, 2);
  assert.deepEqual(R.matchNets(all, "gate sc").matches, ["/Driver A/Gate SC", "/Driver B/Gate SC"]);
  assert.deepEqual(R.matchNets(all, "Gate").similar.length, 2);
});

test("bundle: several results in one, summary, big ones shrunk to fit, errors kept", () => {
  const big = { rows: Array.from({ length: 3000 }, (_, i) => ({ i, t: "xxxxxxxxxx" })) };
  const out = R.bundle([{ call: "1. a", ok: true, result: { n: 1 } }, { call: "2. b", ok: true, result: big }, { call: "3. c", ok: false, error: "No net X" }], 6000) as any;
  assert.ok(JSON.stringify(out).length < 7000);
  assert.deepEqual(out.summary.failed, ["3. c"]);
  assert.equal(out.results[0].result.n, 1);
  assert.equal(out.results[1].truncated, true);
  assert.equal(out.results[2].error, "No net X");
});

const DEMOS = process.env.KICAD_DEMOS;
test("cm5_minima demo (6 copper layers): the net report agrees with the board file", { skip: !DEMOS || !existsSync(`${DEMOS}/cm5_minima`) }, () => {
  const dir = `${DEMOS}/cm5_minima/`;
  const text = readFileSync(dir + "CM5_MINIMA_3.kicad_pcb", "utf8");
  const b = R.boardFromText(text);
  assert.equal(b.copperLayers.length, 6);
  // Counted straight from the text: vias and pads of +5V.
  const table = R.netTableOf(R.parseSexpr(text)[0] as R.SNode[]);
  const code = [...table.entries()].find(([, n]) => n === "+5V")![0];
  const viaCount = text.split("\n\t(via\n").slice(1).map((v) => v.slice(0, v.indexOf("\n\t)"))).filter((v) => v.includes(`(net ${code})`)).length;
  // Pads name the net inside footprints (deeper than the board's own net table line).
  const padCount = text.split("\n").filter((l) => /^\t\t\t\(net /.test(l) && l.includes(`(net ${code} "+5V")`)).length;
  const r = R.netReport({ board: b, net: "+5V", source: "file" }) as Record<string, any>;
  assert.equal(r.summary.vias, viaCount);
  assert.equal(r.summary.pads, padCount);
  const s = R.schematicFromFiles((f) => (existsSync(dir + f) ? readFileSync(dir + f, "utf8") : null), "CM5_MINIMA_3.kicad_sch");
  assert.equal(s.sheets.length, 8);
  assert.ok(JSON.stringify(r).length < 24_000);
});

test("parts missing a field: a part of two units is one, and left out when one of its units is marked", () => {
  const part = (ref: string, dnp: boolean, in_bom: boolean) => ({ ref, value: "OPA2333", footprint: "", fields: {}, dnp, in_bom });
  const of = (...p: ReturnType<typeof part>[]) => { const r = R.partsMissing(p, ["MPN"]); return [r.checked, r.left_out]; };
  assert.deepEqual(of(part("U40", false, true), part("U40", false, true)), [1, 0]);
  assert.deepEqual(of(part("U40", false, true), part("U40", true, true)), [0, 1]);
  assert.deepEqual(of(part("U40", false, false), part("U40", false, true)), [0, 1]);
});
