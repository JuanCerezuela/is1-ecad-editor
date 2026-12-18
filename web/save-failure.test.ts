// Unit test of save-failure.ts and report-fit.ts as the editor uses them.
//   node --test --import tsx scripts/is1-ecad/web/save-failure.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { notSavedMessage, statusOf } from "./save-failure.ts";

test("a save the PDM did not take: 'Not saved: …', with the reason, never silent", () => {
  assert.equal(statusOf("Save failed (413): pic_programmer.kicad_pcb"), 413);
  assert.equal(statusOf("Save state unknown: x - reload or save a copy"), null);
  const big = notSavedMessage("pic_programmer.kicad_pcb", { kind: "not-committed", message: "Save failed (413): pic_programmer.kicad_pcb" });
  assert.match(big, /^Not saved: pic_programmer\.kicad_pcb is too large for this server \(HTTP 413\)\./);
  assert.match(big, /still in this tab/);
  assert.match(notSavedMessage("sub/a.kicad_pro", { kind: "not-committed", message: "Save failed (403): sub/a.kicad_pro" }), /^Not saved: the server refused to save a\.kicad_pro \(HTTP 403\)/);
  assert.match(notSavedMessage("a.kicad_sch", { kind: "unknown", message: "Save state unknown: a.kicad_sch - reload or save a copy" }), /^Not saved: the server didn't confirm saving a\.kicad_sch \(no answer\)/);
  assert.match(notSavedMessage("a.kicad_sch", { kind: "unknown", message: "Save state unknown (502): a.kicad_sch" }), /\(HTTP 502\)/);
  assert.match(notSavedMessage("a.kicad_sch", { kind: "conflict", message: "Save conflict: a.kicad_sch (local base 1, server 2)" }), /newer version of a\.kicad_sch is on the server.*Download/);
  assert.match(notSavedMessage("a.kicad_sch", { kind: "error", message: "TypeError: Failed to fetch" }), /^Not saved: .*no answer/);
  for (const k of ["not-committed", "unknown", "conflict", "error", "x"]) assert.match(notSavedMessage("f", { kind: k }), /^Not saved: /);
});

test("a company library save the server refused: the reason in words, never its HTML page", async () => {
  const { saveRefusal } = await import("./company-libs.ts");
  assert.equal(saveRefusal(413, "<!DOCTYPE HTML><html>413</html>"), "too large for this server, HTTP 413");
  assert.equal(saveRefusal(403, "<!DOCTYPE HTML><html>Forbidden</html>"), "the server refused the request, HTTP 403");
  assert.equal(saveRefusal(403, '{"message":"read-only"}'), "read-only, HTTP 403");
});
