// Unit test of the demo jail inside the editor (demo-lock.ts, host-bridge.ts): with iS1 PDM's demo
// policy the host bridge's "download" hands out nothing, and the agent tools that return a file's
// content or make files are neither published nor callable; without it nothing changes.
//   node --test --import tsx scripts/is1-ecad/web/demo-lock.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { copyFileSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { DEMO_NOTICE, demoLocked, demoRefusal, demoToolSpecs } from "./demo-lock";

const here = path.dirname(fileURLToPath(import.meta.url));
const dir = mkdtempSync(path.join(tmpdir(), "is1-demo-lock-"));
copyFileSync(path.join(here, "host-bridge.ts"), path.join(dir, "host-bridge.ts"));
copyFileSync(path.join(here, "agent-safety.ts"), path.join(dir, "agent-safety.ts"));
copyFileSync(path.join(here, "save-failure.ts"), path.join(dir, "is1-save-failure.ts"));
copyFileSync(path.join(here, "project-file-sync.ts"), path.join(dir, "is1-project-file-sync.ts"));
copyFileSync(path.join(here, "demo-lock.ts"), path.join(dir, "is1-demo-lock.ts"));
copyFileSync(path.join(here, "engine-settled.ts"), path.join(dir, "is1-engine-settled.ts"));
writeFileSync(path.join(dir, "error-reporting.ts"), 'export const currentRoute = () => ({ app: "pcbnew", file: "a.kicad_pcb" });\n');
const sent: Record<string, unknown>[] = [];
const clicked: string[] = [];
const win: Record<string, unknown> = { parent: { postMessage: (m: Record<string, unknown>) => sent.push(m) } };
Object.assign(globalThis, { window: win, location: { origin: "https://pdm.example" } });
const bridge = await import(pathToFileURL(path.join(dir, "host-bridge.ts")).href);

/** Group specs as agent-tools.ts's groupSpec makes them. */
const group = (name: string, actions: string[]) => ({
  name,
  description: `Intro.\n${actions.map((a) => `- ${a} (read): does ${a}.`).join("\n")}\nCall ecad_help …`,
  input_schema: { type: "object", properties: { action: { type: "string", enum: actions }, args: { type: "object" } }, required: ["action"] },
  effect: "read",
  actions: Object.fromEntries(actions.map((a) => [a, "read"])),
});
const SPECS = [
  { name: "ecad_net_report", description: "Nets.", input_schema: {}, effect: "read", actions: {} },
  { name: "ecad_schematic_read", description: "The sheet as text.", input_schema: {}, effect: "read", actions: {} },
  group("ecad_inspect", ["summary", "read_items", "get_items", "sheet_items", "net"]),
  group("ecad_outputs", ["export", "export_file", "export_step", "bom"]),
  group("ecad_board", ["move_footprint", "export_dsn", "autoroute"]),
  group("ecad_view", ["select", "zoom_to"]),
];

test("the policy: only iS1 PDM's demo jail (exports false) locks", () => {
  assert.equal(demoLocked({ is1Policy: { exports: false, saves: false, demo: true } }), true);
  assert.equal(demoLocked({ is1Policy: { exports: true } }), false);
  assert.equal(demoLocked({}), false);
  assert.equal(demoLocked(undefined), false);
});

test("a demo session publishes no tool or action that returns a file's content or makes files", () => {
  const out = demoToolSpecs(SPECS);
  assert.deepEqual(out.map((s) => s.name), ["ecad_net_report", "ecad_inspect", "ecad_board", "ecad_view"]);
  const inspect = out.find((s) => s.name === "ecad_inspect")!;
  assert.deepEqual(Object.keys(inspect.actions), ["summary", "net"]);
  assert.deepEqual((inspect.input_schema as { properties: { action: { enum: string[] } } }).properties.action.enum, ["summary", "net"]);
  assert.doesNotMatch(inspect.description, /read_items|get_items|sheet_items/);
  assert.match(inspect.description, /- summary \(read\)/);
  assert.deepEqual(Object.keys(out.find((s) => s.name === "ecad_board")!.actions), ["move_footprint", "autoroute"]);
  assert.deepEqual(out.find((s) => s.name === "ecad_view"), SPECS[5], "the others as they are");
});

test("calls to them are refused with the notice", () => {
  for (const [tool, args] of [
    ["ecad_outputs", { action: "export", args: { kinds: ["gerbers"] } }],
    ["ecad_outputs", { action: "export_file" }],
    ["ecad_inspect", { action: "read_items" }],
    ["ecad_inspect", { action: "get_items", args: { ids: ["x"] } }],
    ["ecad_board", { action: "export_dsn" }],
    ["ecad_schematic_read", {}],
    ["ecad_export_file", {}],
  ] as const)
    assert.equal(demoRefusal(tool, args), DEMO_NOTICE, `${tool} ${JSON.stringify(args)}`);
  for (const [tool, args] of [
    ["ecad_inspect", { action: "summary" }],
    ["ecad_view", { action: "zoom_to" }],
    ["ecad_net_report", {}],
  ] as const)
    assert.equal(demoRefusal(tool, args), null);
});

test("the host bridge's download: nothing in the demo, the files as before otherwise", async () => {
  const fs = { readFile: () => new Uint8Array([1, 2, 3]) };
  const notices: string[] = [];
  const el = (tag: string) =>
    tag === "a"
      ? { set href(v: string) { clicked.push(v); }, get href() { return "blob:x"; }, download: "", click() { clicked.push("click"); }, remove() {} }
      : { style: {}, setAttribute() {}, appendChild(n: { textContent?: string }) { notices.push(String(n.textContent)); }, set textContent(v: string) { notices.push(v); }, remove() {} };
  Object.assign(globalThis, { document: { body: { appendChild() {} }, createElement: el, getElementById: () => null } });
  Object.assign(globalThis, { URL: Object.assign(URL, { createObjectURL: () => "blob:x", revokeObjectURL() {} }) });
  win.FS = fs;
  bridge.setHostFileLocator((f: string) => `/p/${f}`);
  win.is1Policy = Object.freeze({ exports: false, saves: false, demo: true });
  sent.length = 0;
  clicked.length = 0;
  await bridge._hostDownload();
  assert.deepEqual(sent.at(-1), { source: "is1-ecad", type: "downloaded", files: [], error: DEMO_NOTICE });
  assert.deepEqual(clicked, [], "no link made or clicked");
  assert.ok(notices.includes(DEMO_NOTICE), "the notice over the editor");
  delete win.is1Policy;
  sent.length = 0;
  await bridge._hostDownload();
  // Outside the demo: the open file, as the browser's download.
  assert.deepEqual(sent.at(-1), { source: "is1-ecad", type: "downloaded", files: ["a.kicad_pcb"] });
  assert.ok(clicked.includes("click"));
});
