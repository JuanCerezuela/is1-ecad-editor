// Unit test of check-report-fit.ts (the page's whole ERC / DRC report).
//   node --test --import tsx scripts/is1-ecad/web/check-report-fit.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { fitCheckReport } from "./check-report-fit.ts";

const v = (i: number) => ({ description: "Missing symbol field 'Manufacturer' in footprint", items: [{ description: `Footprint C${i}`, pos: { x: i, y: 1 }, uuid: `u${i}` }], severity: "warning", type: "footprint_symbol_field_mismatch" });
const drc = (n: number) => ({ $schema: "https://schemas.kicad.org/drc.v1.json", violations: [v(0)], unconnected_items: [], schematic_parity: Array.from({ length: n }, (_, i) => v(i + 1)) });

test("a report that fits (200 violations, the review's board): whole, as it is", () => {
  const r = drc(199);
  assert.ok(JSON.stringify(r).length > 24_000, "more than the agent's answer carries");
  assert.equal(fitCheckReport(r), r);
});

test("past the limit: the lists cut proportionally, marked trimmed with how many of how many", () => {
  const r = drc(5000);
  const max = 100_000;
  const f = fitCheckReport(r, max) as { schematic_parity: unknown[]; violations: unknown[]; trimmed: { kept: number; total: number } };
  assert.ok(JSON.stringify(f).length <= max);
  assert.equal(f.trimmed.total, 5001);
  assert.equal(f.trimmed.kept, f.schematic_parity.length + f.violations.length);
  assert.ok(f.trimmed.kept > 100);
  assert.equal(r.schematic_parity.length, 5000, "the engine's own report is not changed");
});

test("ERC by sheet: each sheet's list cut", () => {
  const r = { sheets: [{ path: "/", violations: Array.from({ length: 3000 }, (_, i) => v(i)) }, { path: "/a/", violations: Array.from({ length: 3000 }, (_, i) => v(i)) }] };
  const f = fitCheckReport(r, 120_000) as { sheets: { violations: unknown[] }[]; trimmed: { kept: number; total: number } };
  assert.ok(JSON.stringify(f).length <= 120_000);
  assert.equal(f.trimmed.total, 6000);
  assert.ok(f.sheets[0].violations.length > 0 && f.sheets[1].violations.length > 0);
});
