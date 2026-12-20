// Unit tests of error-reporting.ts's privacy: the page's address names the project, not the file;
// a rejection that isn't an Error goes as its type only; credentials redacted as the server does.
// The module runs as in the editor's tree, its imports stubbed.
//   node --test --import tsx scripts/is1-ecad/web/error-reporting.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const dir = mkdtempSync(path.join(tmpdir(), "is1-error-reporting-"));
const src = readFileSync(path.join(here, "error-reporting.ts"), "utf8")
  .replace('from "@pcbjam/shared"', 'from "./shared.ts"')
  .replace('from "@/wasm/terminal-error"', 'from "./terminal-error.ts"')
  .replace('from "./config"', 'from "./config.ts"')
  .replace('from "./host-bridge"', 'from "./host-bridge.ts"');
writeFileSync(path.join(dir, "error-reporting.ts"), src);
writeFileSync(path.join(dir, "config.ts"), 'export const API_BASE_URL = "/api/v1/ecad"; export const APP_GIT_SHA = "abc1234"; export const APP_TAG = "test"; export const HAS_BACKEND = true;\n');
writeFileSync(path.join(dir, "shared.ts"), 'export const parseToolParam = () => null; export const toolForFile = (f: string) => (f.endsWith(".kicad_pcb") ? "pcbnew" : null);\n');
writeFileSync(path.join(dir, "terminal-error.ts"), "export const isTerminalSerializedError = () => false;\n");
writeFileSync(path.join(dir, "host-bridge.ts"), "export const hostError = () => undefined;\n");
const loc = { origin: "https://pdm.example", pathname: "/is1-ecad/projects/12-0123456789ab/SUT PCB/ECAD/secret-board.kicad_pcb", search: "?token=abc" };
Object.assign(globalThis, { location: loc });
const R = await import(pathToFileURL(path.join(dir, "error-reporting.ts")).href);

test("the page's address: up to the project, no file path, query or hash", () => {
  assert.equal(R.pageUrl(), "https://pdm.example/is1-ecad/projects/12-0123456789ab");
  assert.equal(R.projectPath("/is1-ecad/projects/12-0123456789ab/-/pcbnew"), "/is1-ecad/projects/12-0123456789ab");
  assert.equal(R.projectPath("/is1-ecad/projects/12-0123456789ab"), "/is1-ecad/projects/12-0123456789ab");
  assert.equal(R.projectPath("/is1-ecad/"), "/is1-ecad/");
  // The server still finds the project's slug in it (ecadTelemetry.ts placeOf).
  assert.match(R.pageUrl(), /\/projects\/(\d+-[0-9a-f]{12})(\/|$|\?)/);
});

test("a rejection that isn't an Error: its type only, never its value", () => {
  const design = { footprint: "R_0603", net: "SECRET_NET", pads: [1, 2] };
  const v = R.fromValue(design, "Unhandled promise rejection");
  assert.equal(v.message, "Unhandled promise rejection: a value of type Object");
  assert.ok(!JSON.stringify(v).includes("SECRET_NET"));
  assert.equal(R.fromValue([1, 2], "x").message, "x: a value of type Array");
  assert.equal(R.fromValue(null, "x").message, "x: a value of type null");
  assert.equal(R.fromValue(42, "x").message, "x: a value of type number");
  class BoardState { secret = "s"; }
  assert.equal(R.fromValue(new BoardState(), "x").message, "x: a value of type BoardState");
  const e = new TypeError("boom");
  assert.deepEqual(R.fromValue(e, "x"), { type: "TypeError", message: "boom", stack: e.stack });
  assert.equal(R.fromValue("plain text", "x").message, "plain text");
});

test("redaction as the server's: parameters, JSON fields, JWTs, keys, authorization", () => {
  const jwt = "eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.SflKxwRJSMeKKF2QT4fwpMeJf36POk6yJV_adQssw5c";
  const cases: [string, RegExp, string][] = [
    ['{"token":"abc123secret","x":1}', /"token":"\[redacted\]"/, "abc123secret"],
    ['{"access_token": "zzzsecretzzz"}', /\[redacted\]/, "zzzsecretzzz"],
    ['{"password":"hunter2"}', /\[redacted\]/, "hunter2"],
    [`failed with ${jwt}`, /\[redacted-jwt\]/, jwt.slice(0, 30)],
    ["GET /x?token=abc&y=1", /token=\[redacted\]&y=1/, "abc&"],
    ["key ghp_abcdefghijklmnopqrstuvwxyz0123", /\[redacted-key\]/, "ghp_abcdefghijklmnop"],
    ["Authorization: Bearer abcdefghij12345", /Bearer \[redacted\]/, "abcdefghij12345"],
    ["/api?is1_session=s3cr3t", /is1_session=\[redacted\]/, "s3cr3t"],
  ];
  for (const [input, want, gone] of cases) {
    const out = R.redact(input);
    assert.match(out, want, input);
    assert.ok(!out.includes(gone), `${input} → ${out}`);
  }
  assert.equal(R.redact("nothing secret here"), "nothing secret here");
});
