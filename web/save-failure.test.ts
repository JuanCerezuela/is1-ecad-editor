// Unit test of save-failure.ts and report-fit.ts as the editor uses them.
//   node --test --import tsx scripts/is1-ecad/web/save-failure.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { notSavedMessage, SaveLedger, statusOf, whyNotSaved } from "./save-failure.ts";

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

test("why, for the page's own words: the server's answer, or the editor's for a save it didn't send", () => {
  const why = (kind: string, message?: string) => whyNotSaved({ kind, message });
  assert.deepEqual(why("not-committed", "Save failed (413): a.kicad_pcb"), { why: "too-large", status: 413 });
  assert.equal(why("error", "the file is too large to save here (300 MB).").why, "too-large-here");
  assert.equal(why("error", "an earlier save is still under way. Wait a moment and save again.").why, "still-saving");
  assert.equal(why("error", "too many files are being saved at once. Wait a moment and save again.").why, "still-saving");
  assert.equal(why("error", "the saved file could not be read. Save again.").why, "unreadable");
  assert.equal(why("error", "the browser has not enough memory for it. Close other tabs and save again.").why, "no-memory");
  assert.equal(why("not-sent").why, "not-sent");
  assert.equal(why("not-committed", "Save failed (503): a").why, "busy");
  assert.equal(why("unknown").why, "unconfirmed");
  assert.match(notSavedMessage("d/a.kicad_pcb", { kind: "error", message: "the file is too large to save here (300 MB)." }), /too large for the editor to send.*download the file/);
});

test("the ledger: written after the document was changed, and not sent", () => {
  const files: Record<string, string | null> = { a: "1", b: "1" };
  const l = new SaveLedger((p) => files[p] ?? null);
  assert.equal(l.written("a"), false, "nothing known of it");
  l.mark(["a", "b", "new"]);
  assert.equal(l.written("a"), false);
  files.a = "2";
  files.new = "1";
  assert.deepEqual(["a", "b", "new"].map((p) => l.written(p)), [true, false, true]);
  l.sending("a");
  assert.equal(l.written("a"), false);
  files.a = null;
  assert.equal(l.written("a"), false, "it can't be told");
});
