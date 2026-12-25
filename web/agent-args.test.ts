// Unit tests of agent-args.ts (imports nothing of the editor).
//   node --test --import tsx scripts/is1-ecad/web/agent-args.test.ts
// The schemas are agent-tools.ts's own (obj(...) there), copied as they are.
import { test } from "node:test";
import assert from "node:assert/strict";
import { checkArgs } from "./agent-args.ts";

const obj = (properties: Record<string, object>, required: string[] = []) => ({ type: "object", properties, required, additionalProperties: false });
const num = { type: "number" };
const str = { type: "string" };
const refs = { type: "array", items: { type: "string" } };
const MOVE = obj({ ref: str, x: num, y: num, rotation: num, side: { type: "string", enum: ["top", "bottom"] } }, ["ref"]);
const SET_FIELD = obj({ ref: str, field: str, value: str }, ["ref", "field", "value"]);
const COMPONENT = obj({ ref: str }, ["ref"]);
const SELECT = obj({ refs }, ["refs"]);
const HIGHLIGHT = obj({ refs, nets: { type: "array", items: { type: "string" } }, seconds: num });
const NET_REPORT = obj({ net: str, nets: { type: "array", items: { type: "string" } }, drc: { type: "string", enum: ["auto", "run", "skip"] }, max_pads: num });
const ok = (r: unknown) => {
  assert.ok(!(r instanceof Error), (r as Error)?.message);
  return r as Record<string, unknown>;
};
const err = (r: unknown) => {
  assert.ok(r instanceof Error, `refused: ${JSON.stringify(r)}`);
  return r.message;
};

test("null for a number is 'not given', never 0 (a footprint moved to x = 0 before)", () => {
  assert.deepEqual(ok(checkArgs(MOVE, { ref: "TP103", x: null, y: 59.39 })), { ref: "TP103", y: 59.39 });
});

test("a number with units, or words, is refused with what to send; a plain number string is taken", () => {
  assert.match(err(checkArgs(MOVE, { ref: "TP103", x: "10mm" })), /x must be a JSON number .*"10mm"/);
  assert.match(err(checkArgs(MOVE, { ref: "TP103", rotation: "90deg" })), /rotation must be a JSON number/);
  assert.match(err(checkArgs(MOVE, { ref: "TP103", x: Number.NaN })), /x must be a JSON number/);
  assert.deepEqual(ok(checkArgs(MOVE, { ref: "TP103", x: "12.5", rotation: " -90 " })), { ref: "TP103", x: 12.5, rotation: -90 });
});

test("a missing required argument is refused: never a field set to the text 'undefined'", () => {
  assert.match(err(checkArgs(SET_FIELD, { ref: "R1", field: "MPN" })), /missing value/);
  assert.match(err(checkArgs(SET_FIELD, { ref: "R1", field: "MPN", value: null })), /missing value/);
  assert.match(err(checkArgs(SET_FIELD, { ref: "R1", value: "x" })), /missing field/);
  assert.match(err(checkArgs(COMPONENT, {})), /missing ref/);
  // An empty string is given (setting a field to nothing is allowed).
  assert.deepEqual(ok(checkArgs(SET_FIELD, { ref: "R1", field: "MPN", value: "" })), { ref: "R1", field: "MPN", value: "" });
});

test("a group tool's parameters sent beside args: the hint says to put them inside", () => {
  const m = err(checkArgs(COMPONENT, {}, { tool: "ecad_inspect", action: "component", outside: ["ref"] }));
  assert.match(m, /^ecad_inspect component: missing ref\./);
  assert.match(m, /inside args: \{"action":"component","args":\{"ref":…\}\}/);
  assert.match(err(checkArgs(COMPONENT, {}, { tool: "ecad_inspect", action: "component", outside: [] })), /ecad_help .*"tool":"ecad_inspect","action":"component"/);
});

test("one reference where a list is asked becomes a list of one (not its characters)", () => {
  assert.deepEqual(ok(checkArgs(SELECT, { refs: "TP103" })), { refs: ["TP103"] });
  assert.deepEqual(ok(checkArgs(HIGHLIGHT, { nets: "GND" })), { nets: ["GND"] });
  assert.match(err(checkArgs(SELECT, { refs: null })), /missing refs/);
});

test("lenient where the tools are: lists for a string, unknown enum values, extra keys and booleans pass as they are", () => {
  const a = { net: ["GND", "+5V"], drc: "always", extra: 1 };
  assert.deepEqual(ok(checkArgs(NET_REPORT, a)), a);
  assert.deepEqual(ok(checkArgs(obj({ dry_run: { type: "boolean" } }), { dry_run: "false" })), { dry_run: "false" });
  assert.deepEqual(ok(checkArgs(undefined, { anything: 1 })), { anything: 1 });
  assert.deepEqual(ok(checkArgs(MOVE, { ref: "TP103", x: 0 })), { ref: "TP103", x: 0 });
});
