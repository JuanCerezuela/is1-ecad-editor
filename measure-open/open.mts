// How long iS1 ECAD Editor takes to open a board, and what it makes of it: for a change of its engine, once with the old and
// once with the new one (run.sh); compare.mts says what differs. Needs a running e2e stack (e2e/stack.sh, E2E_ENV) with the editor.
//   open.mts <out folder> times    ROUNDS (6) openings of each board in BOARDS, without a profiler
//   open.mts <out folder> threads  one opening of the first of BOARDS with every thread's samples (the engine's workers too):
//                                  threads.trace.json, for chrome://tracing or a script
//   open.mts <out folder> boards   every demo board: saved after a part went 1 mm and back, DRC, two pictures
//   open.mts <out folder> many     MANY (50) openings one after the other in one browser: crashes, memory, pictures
// The times count only on a computer that does nothing else: before every opening it waits (IDLE_WAIT, 600 s) until the load of the
// last minute is below IDLE_LOAD (1.5) and IDLE_GB (12) are free, and else stops with an error.
import assert from "node:assert/strict";
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir, loadavg } from "node:os";
import path from "node:path";
import type { Page } from "playwright";
import * as lib from "../../../e2e/lib.ts";
import { comparePictures } from "./compare.mts";

const [out, what] = process.argv.slice(2) as [string, string];
assert.ok(out && ["times", "threads", "boards", "many"].includes(what), "open.mts <out folder> times|threads|boards|many");
const DEMOS = process.env.KICAD_DEMOS ?? path.join(homedir(), ".cache/is1-ecad-build/src/kicad/demos");
const BOARDS = (process.env.BOARDS ?? "jetson-agx-thor-baseboard,vme-wren,video,cm5_minima").split(",");
const ROUNDS = Number(process.env.ROUNDS ?? 6), MANY = Number(process.env.MANY ?? 50);
const READY_MS = Number(process.env.READY_MS ?? 600_000);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Every board of KiCad's demos: its folder below DEMOS and its name. */
function demoBoards(dir = DEMOS): { key: string; dir: string; pcb: string }[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
    e.isDirectory() ? demoBoards(path.join(dir, e.name))
      : e.name.endsWith(".kicad_pcb") ? [{ key: `${path.relative(DEMOS, dir)}/${e.name.slice(0, -10)}`.replace(/[^\w.-]+/g, "_"), dir, pcb: e.name }] : []).sort((a, b) => (a.key < b.key ? -1 : 1));
}

async function idle(): Promise<{ load: number; freeGb: number }> {
  const until = Date.now() + Number(process.env.IDLE_WAIT ?? 600) * 1000;
  for (;;) {
    const load = loadavg()[0]!, freeGb = Number(/MemAvailable:\s+(\d+)/.exec(readFileSync("/proc/meminfo", "utf8"))![1]) / 1048576;
    if (load < Number(process.env.IDLE_LOAD ?? 1.5) && freeGb > Number(process.env.IDLE_GB ?? 12)) return { load, freeGb };
    if (Date.now() > until) throw new Error(`the computer isn't idle: load ${load.toFixed(1)}, ${freeGb.toFixed(1)} GB free`);
    await sleep(5000);
  }
}

await lib.launch();
const ana = await lib.signIn("ana", { width: 1500, height: 950 });
await ana.ctx.addInitScript(() => {
  const w = window as any;
  w.__name = (f: unknown) => f;
  w.__msgs = [];
  // How long the page was blocked, each time (a frame hears of its own work and of the other's in the same process)
  w.__blocks = [];
  try { new PerformanceObserver((l) => { for (const e of l.getEntries()) w.__blocks.push([performance.timeOrigin + e.startTime, e.duration]); }).observe({ type: "longtask", buffered: true }); } catch { /* not in this browser */ }
  if (w.parent === w) addEventListener("message", (e) => { if (e.data?.source === "is1-ecad") w.__msgs.push({ ...e.data, when: performance.timeOrigin + performance.now() }); });
});

async function project(b: { key: string; dir: string; pcb: string }): Promise<{ pid: number; file: string }> {
  const p = await ana.api("POST", "/api/v1/projects", { name: `Open ${b.key.slice(0, 40)} ${Date.now().toString(36)}` });
  assert.equal(p.status, 201, JSON.stringify(p.body));
  const pid = (p.body as { id: number }).id, stem = b.pcb.slice(0, -10);
  let file = "";
  for (const f of [`${stem}.kicad_pro`, `${stem}.kicad_dru`, b.pcb].filter((f) => existsSync(path.join(b.dir, f)))) {
    const r = await ana.ctx.request.post(`/api/v1/projects/${pid}/files`, { headers: { "X-IWP": "1" }, timeout: 600_000, multipart: { area: "sut", discipline: "ecad", file: { name: f, mimeType: "application/octet-stream", buffer: readFileSync(path.join(b.dir, f)) } } });
    assert.equal(r.status(), 201, `${f}: ${await r.text()}`);
    if (f === b.pcb) file = ((await r.json()) as { pdmPath: string }).pdmPath;
  }
  return { pid, file };
}

interface Opened { page: Page; crashed: () => boolean; from: number; ready: number }
async function open(pid: number, file: string, given?: Page): Promise<Opened> {
  const page = given ?? (await ana.ctx.newPage());
  let crashed = false;
  page.on("crash", () => (crashed = true));
  page.on("dialog", (d) => void d.accept().catch(() => undefined));
  const from = Date.now();
  await page.goto(`/projects/${pid}/ecad?path=${encodeURIComponent(file)}`);
  for (;;) {
    if (crashed) throw new Error("the tab crashed");
    if (Date.now() - from > READY_MS) { await page.screenshot({ path: path.join(out, "stuck.png") }); throw new Error("the board didn't open (stuck.png)"); }
    const at = await page.evaluate(() => ((window as any).__msgs as any[]).find((m) => m.type === "ready")?.when ?? 0).catch(() => 0);
    if (at) return { page, crashed: () => crashed, from, ready: at - from };
    await sleep(200);
  }
}
/** The load trace's marks and the page's messages, in ms from the start. */
async function steps(o: Opened): Promise<Record<string, number>> {
  const all: [string, number][] = await o.page.evaluate(() => ((window as any).__msgs as any[]).filter((m) => ["ready", "settled"].includes(m.type)).map((m) => [m.type, m.when] as [string, number]));
  for (const f of o.page.frames()) all.push(...(await f.evaluate(() => performance.getEntriesByType("mark").filter((m) => m.name.startsWith("lt:")).map((m) => [m.name.slice(3), performance.timeOrigin + m.startTime] as [string, number])).catch(() => [])));
  const found: Record<string, number> = {};
  for (const [name, at] of all) found[name] ??= Math.round(at - o.from);
  // The engine's part: from the call that opens the file to its end
  if (found["open:start"] !== undefined && found["open:settled"] !== undefined) found["engine opens"] = found["open:settled"] - found["open:start"];
  return found;
}
/** The page's longest blocks until it was ready: [ms from the start, ms long]. */
async function blocks(o: Opened): Promise<[number, number][]> {
  const all: [number, number][] = await o.page.evaluate(() => (window as any).__blocks ?? []);
  return all.map(([at, ms]): [number, number] => [Math.round(at - o.from), Math.round(ms)]).filter(([at]) => at < o.ready).sort((a, b) => b[1] - a[1]).slice(0, 6);
}
/** MB, after "ready": the engine's own memory, and what the page's JavaScript holds. */
async function memory(o: Opened): Promise<{ engine: number; js: number }> {
  let engine = 0;
  for (const f of o.page.frames()) engine = Math.max(engine, await f.evaluate(() => { const m = (window as any).Module; return (m?.wasmMemory?.buffer ?? m?.HEAP8?.buffer)?.byteLength ?? 0; }).catch(() => 0));
  return { engine: Math.round(engine / 1048576), js: await o.page.evaluate(() => Math.round(((performance as any).memory?.usedJSHeapSize ?? 0) / 1048576)) };
}
async function call(page: Page, tool: string, action: string, args: object): Promise<any> {
  const id = `m${Date.now()}${Math.random().toString(36).slice(2, 6)}`;
  await page.evaluate(([id, tool, input]) => (document.querySelector("iframe[data-shown]") as HTMLIFrameElement).contentWindow!.postMessage({ target: "is1-ecad", type: "call", id, tool, args: input }, location.origin), [id, tool, { action, args }] as const);
  await page.waitForFunction((id) => ((window as any).__msgs as any[]).some((m) => m.type === "result" && m.id === id), id, { timeout: 45 * 60_000, polling: 200 });
  const m = await page.evaluate((id) => ((window as any).__msgs as any[]).find((m) => m.type === "result" && m.id === id), id);
  assert.ok(m.ok, `${tool} ${action}: ${m.error}`);
  return m.result;
}
/** The canvas alone: the panels around it say other things (when it was saved, who is there). The pointer is off it. */
async function picture(page: Page): Promise<Buffer> {
  await page.mouse.move(2, 2);
  await sleep(1500);
  const canvas = page.frameLocator("iframe[data-shown]").locator("canvas.gl-canvas:visible").first();
  let last = await canvas.screenshot();
  for (let i = 0; i < 20; i++) { // until two in a row are the same
    await sleep(700);
    const now = await canvas.screenshot();
    if (now.equals(last)) break;
    last = now;
  }
  return last;
}

const save = (dir: string, name: string, data: unknown) => {
  mkdirSync(path.join(out, dir), { recursive: true });
  writeFileSync(path.join(out, dir, name), Buffer.isBuffer(data) ? data : JSON.stringify(data, null, 1));
};
mkdirSync(out, { recursive: true });
const info = (await ana.api("GET", "/api/v1/info")).body as { ecad: string | null };
assert.ok(info.ecad, "iS1 ECAD Editor isn't installed in this stack");
console.log(`editor ${info.ecad}`);
const demos = demoBoards();
const named = BOARDS.map((n) => demos.find((d) => d.key.startsWith(`${n}_`)) ?? assert.fail(`no demo board ${n} in ${DEMOS}`));
let bad = 0;

if (what === "times") {
  for (const b of named) {
    const { pid, file } = await project(b);
    for (let round = 1; round <= ROUNDS; round++) {
      const before = await idle();
      const o = await open(pid, file);
      await sleep(8000);
      const r = { board: b.key, editor: info.ecad, round, ready: Math.round(o.ready), steps: await steps(o), blocks: await blocks(o), memory: await memory(o), load: before.load };
      save("times", `${b.key}-${round}.json`, r);
      console.log(JSON.stringify(r));
      await o.page.close();
    }
  }
} else if (what === "threads") {
  const { pid, file } = await project(named[0]!);
  await (await open(pid, file)).page.close(); // the engine is compiled now
  await idle();
  const page = await ana.ctx.newPage();
  await lib.browser.startTracing(page, { categories: ["-*", "disabled-by-default-v8.cpu_profiler", "blink.user_timing", "toplevel", "__metadata"] });
  const o = await open(pid, file, page);
  await sleep(3000);
  writeFileSync(path.join(out, "threads.trace.json"), await lib.browser.stopTracing());
  save(".", "threads.json", { board: named[0]!.key, editor: info.ecad, from: o.from, ready: o.ready, steps: await steps(o) });
  console.log(`ready ${Math.round(o.ready)} ms with the tracing's own cost: for where the time goes, not for how long it takes`);
} else if (what === "boards") {
  for (const b of process.env.ONLY ? demos.filter((d) => process.env.ONLY!.split(",").some((n) => d.key.startsWith(n))) : demos) {
    const dir = `boards/${b.key}`;
    try {
      const { pid, file } = await project(b);
      const o = await open(pid, file);
      save(dir, "fit.png", await picture(o.page));
      const box = (await o.page.frameLocator("iframe[data-shown]").locator("canvas.gl-canvas:visible").first().boundingBox())!;
      await o.page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
      for (let i = 0; i < 8; i++) { await o.page.mouse.wheel(0, -120); await sleep(150); }
      save(dir, "near.png", await picture(o.page)); // near enough for pads' clearances and net names
      save(dir, "drc.json", await call(o.page, "ecad_checks", "drc", { parity: false, max_per_type: 50 })); // every count, and the first 50 places of each type
      // A part 1 mm away and back: the board counts as changed, nothing in it is; then what the editor saves
      const ref = /\(property\s+"Reference"\s+"([^"]+)"|\(fp_text\s+reference\s+"?([^"\s)]+)/.exec(readFileSync(path.join(b.dir, b.pcb), "utf8"));
      if (!ref) throw new Error("no part to move");
      const name = ref[1] ?? ref[2];
      const part = await call(o.page, "ecad_inspect", "component", { ref: name });
      await call(o.page, "ecad_board", "move_footprint", { ref: name, x: part.x + 1, y: part.y });
      await call(o.page, "ecad_board", "move_footprint", { ref: name, x: part.x, y: part.y });
      await o.page.evaluate(() => (document.querySelector("iframe[data-shown]") as HTMLIFrameElement).contentWindow!.postMessage({ target: "is1-ecad", type: "save" }, location.origin));
      await o.page.waitForFunction(() => ((window as any).__msgs as any[]).some((m) => m.type === "save-failed" || (m.type === "saved" && m.files?.some((f: string) => f.endsWith(".kicad_pcb")))), null, { timeout: 600_000, polling: 300 });
      const src = new URL(await o.page.evaluate(() => (document.querySelector("iframe[data-shown]") as HTMLIFrameElement).src)).pathname.split("/");
      const at = src.indexOf("projects");
      const got = await ana.ctx.request.get(`/api/v1/ecad/api/scopes/is1-ecad/projects/${src[at + 1]}/files/${src.slice(at + 2).join("/")}`, { timeout: 600_000 });
      assert.equal(got.status(), 200, "the saved board");
      save(dir, "saved.kicad_pcb", await got.body());
      await o.page.close();
      console.log(`${b.key}: done`);
    } catch (e) {
      bad++; // the next board all the same; what is missing here is a difference in compare.mts
      console.log(`${b.key}: FAILED ${String(e).slice(0, 300)}`);
      for (const p of ana.ctx.pages().slice(1)) await p.close().catch(() => undefined);
    }
  }
} else {
  const { pid, file } = await project(named[0]!);
  const ready: number[] = [], memory: number[] = [], wrong: string[] = [];
  let first: Buffer | null = null;
  for (let n = 1; n <= MANY; n++) {
    try {
      const o = await open(pid, file);
      const shot = await picture(o.page);
      first ??= shot;
      const { differ, blank } = comparePictures(first, shot);
      if (blank || differ) { wrong.push(`opening ${n}: ${blank ? "nothing is painted" : `${differ} pixels differ from the first`}`); save("many", `${n}.png`, shot); }
      if (n === 1) save("many", "1.png", shot);
      ready.push(Math.round(o.ready));
      memory.push(await o.page.evaluate(() => Math.round(((performance as any).memory?.usedJSHeapSize ?? 0) / 1048576)));
      if (o.crashed()) wrong.push(`opening ${n}: crashed after it was ready`);
      await o.page.close();
    } catch (e) {
      wrong.push(`opening ${n}: ${String(e).slice(0, 200)}`);
      for (const p of ana.ctx.pages().slice(1)) await p.close().catch(() => undefined);
    }
  }
  bad = wrong.length;
  save(".", "many.json", { openings: MANY, board: named[0]!.key, editor: info.ecad, wrong, ready, memory });
  console.log(`${MANY} openings, ${wrong.length} wrong${wrong.length ? `: ${wrong.join("; ")}` : ""}`);
}
await lib.browser.close();
process.exit(bad ? 1 : 0);
