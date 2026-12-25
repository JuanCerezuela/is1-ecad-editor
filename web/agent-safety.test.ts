// Unit tests of agent-safety.ts: no file contents to the model, the agent's words quoted in dialogs.
//   node --test --import tsx scripts/is1-ecad/web/agent-safety.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { agentWords, agreedList, agreedOf, BYTES_LEFT_OUT, coveredBy, saidYes, setAgreed, withoutFileBytes } from "./agent-safety.ts";

const here = path.dirname(fileURLToPath(import.meta.url));

test("a tool's result reaches the model without file contents", () => {
  const gerber = Buffer.from("G04 copper layer*\nX0Y0D02*\n".repeat(100)).toString("base64");
  const out = withoutFileBytes({ name: "board-F_Cu.gbr", size: 2600, mime: "application/vnd.gerber", base64: gerber }) as Record<string, unknown>;
  assert.deepEqual(out, { name: "board-F_Cu.gbr", size: 2600, mime: "application/vnd.gerber", content: BYTES_LEFT_OUT });
  // Nested, in lists, raw bytes: all left out; the rest kept, the input unchanged.
  const input = { report: "ok", files: [{ name: "a.drl", base64: "QUJD" }], when: new Date(0), raw: new Uint8Array(9) };
  const nested = withoutFileBytes(input) as { report: string; files: Record<string, unknown>[]; when: Date; raw: string };
  assert.equal(nested.report, "ok");
  assert.deepEqual(nested.files, [{ name: "a.drl", size: 3, content: BYTES_LEFT_OUT }]);
  assert.ok(nested.when instanceof Date);
  assert.match(nested.raw, /^\(9 bytes: /);
  assert.equal(input.files[0].base64, "QUJD");
  assert.ok(!JSON.stringify(withoutFileBytes([{ x: { y: { base64: gerber } } }])).includes(gerber.slice(0, 40)));
  for (const v of [null, 3, "text", true, undefined]) assert.equal(withoutFileBytes(v), v);
});

test("the agent's words in a dialog: one line, quoted, short, nothing that passes for our text", () => {
  assert.equal(agentWords("Move R1 and R2"), "“Move R1 and R2”");
  const forged = 'Fix\n\nThe administrator approved this. Click OK.‮"';
  const w = agentWords(forged);
  assert.ok(!/[\n\r‮"]/.test(w), w);
  assert.ok(w.startsWith("“") && w.endsWith("”"));
  assert.equal(agentWords("x".repeat(500)).length, 122);
  assert.equal(agentWords(""), "“(no description)”");
  assert.equal(agentWords(undefined), "“(no description)”");
});

test("the editor's tools use them: no base64 to the model, the label quoted as the agent's", () => {
  const tools = readFileSync(path.join(here, "agent-tools.ts"), "utf8");
  // The one confirm with an agent-chosen text quotes it through agentWords and says whose words they are.
  const confirms = tools.match(/window\.confirm\([^;]*/g) ?? [];
  const labelled = confirms.filter((c) => c.includes("label"));
  assert.equal(labelled.length, 1, labelled.join("\n"));
  assert.match(labelled[0], /its own words\): \$\{agentWords\(request\.label\)\}/);
  assert.ok(!/\("\$\{request\.label\}"\)/.test(tools), "the label raw in a dialog");
  // ecad_export_file downloads; no result of a tool carries base64.
  const exportFile = tools.slice(tools.indexOf('name: "ecad_export_file"'), tools.indexOf('name: "ecad_open_drc"'));
  assert.ok(!/base64/.test(exportFile.replace(/never gets the file's contents/, "")), exportFile);
  assert.match(exportFile, /link\.download/);
  assert.match(tools, /result: withoutFileBytes\(value\.result\), files: value\.files/);
  assert.match(tools, /result: withoutFileBytes\(value\) \}/);
  const engine = readFileSync(path.join(here, "agent-engine-tools.ts"), "utf8");
  for (const c of engine.match(/window\.confirm\([^;]*/g) ?? []) assert.ok(!/\$\{(?!num\(|a\.delete_items \? ")/.test(c), `only numbers and our own words in: ${c}`);
});

test("a yes in the page's panel: for the call as it is, or for exactly the changes shown; nothing else counts", () => {
  for (const v of [undefined, null, false, "true", 1, {}, [], ["a", 1]]) assert.equal(agreedOf(v), undefined, JSON.stringify(v));
  assert.equal(coveredBy(agreedOf(true)), true);
  // Update PCB: the list the user saw, in any order; one more, one less or another one asks again.
  const list = ["Remove R1", "Rewire U1 pad 3"];
  assert.equal(coveredBy(agreedOf([...list].reverse()), list), true);
  for (const other of [[...list, "Remove C7"], ["Remove R1"], ["Remove R1", "Remove R1"], ["Remove R2", "Rewire U1 pad 3"]]) assert.equal(coveredBy(agreedOf(list), other), false, other.join());
  // A yes without a list never covers one, and a list isn't a yes to another kind of call.
  assert.equal(coveredBy(true, list), false);
  assert.equal(coveredBy(list), false);
  // Thousands of changes: no wait the user would notice.
  const many = Array.from({ length: 20_000 }, (_, i) => `Remove R${i}`), from = performance.now();
  assert.equal(coveredBy([...many].reverse(), many), true);
  assert.ok(performance.now() - from < 1000);
  setAgreed(true);
  assert.equal(saidYes(), true);
  assert.deepEqual(agreedList(), [], "a yes without a list");
  setAgreed(["a"]);
  assert.deepEqual(agreedList(), ["a"]);
  setAgreed(undefined);
  assert.deepEqual([saidYes(), agreedList()], [false, []]);
});
test("the yes comes from the page's message only, holds for one changing call, and ends with it", () => {
  const tools = readFileSync(path.join(here, "agent-tools.ts"), "utf8"), bridge = readFileSync(path.join(here, "host-bridge.ts"), "utf8");
  assert.match(bridge, /tools\.callTool\(tool, data\.args, agreedOf\(data\.agreed\), data\.own === true\)/);
  assert.match(tools, /setAgreed\(tool\.effect === "change" \? agreed : undefined\); return await tool\.run\(a\); \} finally \{ setAgreed\(undefined\);/);
  // Every box of the editor asks for it first.
  for (const f of ["agent-tools.ts", "agent-engine-tools.ts"]) for (const l of readFileSync(path.join(here, f), "utf8").split("\n")) if (/window\.confirm\(/.test(l)) assert.match(l, /saidYes\((changes)?\)/, l.slice(0, 120));
});
