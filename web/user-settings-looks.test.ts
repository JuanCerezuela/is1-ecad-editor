// Unit test of user-settings.ts with the two interfaces (new-look.ts): the panels of each are kept apart, everything else belongs to both. What is kept
// at all, and the server's answers: is1-user-settings.test.ts (patches/pcbjam/0039).
//   node --test --import tsx scripts/is1-ecad/web/user-settings-looks.test.ts
import { registerHooks } from "node:module";
import { test } from "node:test";
import assert from "node:assert/strict";
import { KICAD_ACTIONS } from "../../../web/src/pages/ecadKicadActions.ts";

registerHooks({
  resolve: (s, c, next) => (s === "@/lib/config" ? { url: "data:text/javascript,export const API_BASE_URL=''", shortCircuit: true, format: "module" } : next(s.startsWith("./is1-") ? `./${s.slice(6)}.ts` : s, c)),
});
const { apart, changes, KEYS, kept, ownKeys, pick, put, readKeys, together, userSettingsPreRun, userSettingsReady, SECOND, writeKeys } = await import("./user-settings.ts");

/** What the server keeps after `diff` (ecadUserSettings.ts). */
const keep = (all: Record<string, Record<string, unknown>>, diff: typeof all) => {
  for (const [f, v] of Object.entries(diff)) for (const [k, x] of Object.entries(v)) x === null ? delete (all[f] ??= {})[k] : ((all[f] ??= {})[k] = x);
  return all;
};
/** One visit: the files as KiCad finds them, what the user changes, what is sent. */
function visit(all: Record<string, Record<string, unknown>>, newLook: boolean, change: Record<string, unknown>) {
  const file = "pcbnew.json", layout = newLook ? JSON.stringify({ aui: { show_properties: true, right_panel_width: 330 } }) : "";
  const before = put(file, layout, together(all, newLook)[file] ?? {}), after = put(file, before, change);
  keep(all, changes(apart(file, pick(file, before), newLook), apart(file, pick(file, after), newLook)));
  return JSON.parse(before) as { aui?: Record<string, unknown>; window?: { grid?: Record<string, unknown> }; pcb_display?: Record<string, unknown> };
}

test("a panel closed or widened in one interface is as it was in the other; grid and display belong to both", () => {
  const all = {};
  visit(all, false, { "aui.show_properties": false, "aui.right_panel_width": 250, "window.grid.show": false });
  // The new one opens with its own layout, not the classic one's, and the grid as chosen.
  const first = visit(all, true, { "aui.right_panel_width": 420, "pcb_display.pad_clearance": true });
  assert.deepEqual([first.aui, first.window?.grid?.show], [{ show_properties: true, right_panel_width: 330 }, false]);
  const back = visit(all, false, {});
  assert.deepEqual([back.aui, back.window?.grid?.show, back.pcb_display], [{ show_properties: false, right_panel_width: 250 }, false, { pad_clearance: true }]);
  assert.deepEqual(visit(all, true, {}).aui, { show_properties: true, right_panel_width: 420 }, "and the new one's own change is there again");
});
test("opening the new interface alone changes nothing that is kept", () => {
  const all = { "pcbnew.json": { "aui.show_properties": false } };
  visit(all, true, {});
  assert.deepEqual(all, { "pcbnew.json": { "aui.show_properties": false } });
});
test("the other editors have one layout; an entry that is broken stops nothing", () => {
  assert.deepEqual(apart("fpedit.json", { "aui.a": 1 }, true), { "fpedit.json": { "aui.a": 1 } });
  assert.deepEqual(together({ "eeschema.json": 5, "new-interface.eeschema.json": 6, "fpedit.json": { "aui.a": 1 } } as never, true), { "eeschema.json": 5, "fpedit.json": { "aui.a": 1 } });
  assert.deepEqual(together({ "new-interface.pcbnew.json": { "aui.a": 1 } }, false), {});
});

// ---- the user's own keys (KiCad's user.hotkeys)
const OWN = { "common.Control.save": "Ctrl+S\t", "common.Interactive.undo": "Ctrl+Z\tAlt+Backspace", "pcbnew.InteractiveRouter.SingleTrack": "X\t", "common.Control.print": "Ctrl+P\t" };
const fileOf = (keys: Record<string, string>) => Object.entries(keys).map(([k, v]) => `${k}\t${v}\n`).join("");

test("KiCad's key file: read and written as it is, what can't be a key left out", () => {
  assert.deepEqual(readKeys(fileOf(OWN)), OWN);
  assert.equal(writeKeys(fileOf(OWN), {}), fileOf(OWN));
  assert.deepEqual(readKeys("__proto__\tA\t\na b\tA\t\n\npcbnew.X\r\n"), { "pcbnew.X": "\t" });
  assert.deepEqual([kept(KEYS, "pcbnew.X", "Ctrl+A\t"), kept(KEYS, "pcbnew.X", "\t"), kept(KEYS, "pcbnew.X", "A\nb.c\tB\t"), kept(KEYS, "pcbnew.X", 5)], [true, true, false, false]);
});
test("only the user's own are theirs: not KiCad's, and not those of a key set the page put there", () => {
  const now = { ...OWN, "pcbnew.InteractiveRouter.SingleTrack": "W\t", "common.Control.print": "\t" };
  assert.deepEqual(ownKeys(now, {}, OWN), { "pcbnew.InteractiveRouter.SingleTrack": "W\t", "common.Control.print": "\t" }, "one changed, one taken away");
  assert.deepEqual(ownKeys(now, { "pcbnew.InteractiveRouter.SingleTrack": "W\t" }, OWN), { "common.Control.print": "\t" });
  assert.deepEqual(ownKeys(OWN, { "pcbnew.InteractiveRouter.SingleTrack": "W\t" }, OWN), { "pcbnew.InteractiveRouter.SingleTrack": "X\t" }, "KiCad's key again, against the set");
});

/** One load of the editor on a page of its own: `engine` is what Module has. */
async function page(t: { mock: { timers: { enable(o: object): void; tick(ms: number): void; reset(): void } } }, server: Record<string, Record<string, unknown>>, engine: object, run: (o: { files: Map<string, string>; action(name: string): void; next(ms?: number, step?: number): Promise<void>; sent: Record<string, Record<string, unknown>>[] }) => Promise<void>) {
  const files = new Map<string, string>(), sent: Record<string, Record<string, unknown>>[] = [], on: [string, (e: unknown) => void][] = [], g = globalThis as Record<string, unknown>, flush = async () => { for (let i = 0; i < 20; i++) await Promise.resolve(); };
  const fs = { analyzePath: (p: string) => ({ exists: files.has(p) }), readFile: (p: string) => files.get(p), writeFile: (p: string, x: string) => void files.set(p, x), mkdirTree() {}, readdir: () => [] };
  t.mock.timers.enable({ apis: ["setTimeout", "setInterval", "Date"] });
  const before = { fetch: g.fetch, addEventListener: g.addEventListener, Module: g.Module };
  Object.assign(g, { Module: engine, addEventListener: (t: string, f: (e: unknown) => void) => void on.push([t, f]), fetch: async (_u: string, o: { method?: string; body?: string }) => {
    if (o.method !== "PUT") return new Response(JSON.stringify({ user: "ana", files: server }));
    const f = (JSON.parse(o.body!) as { files: Record<string, Record<string, unknown>> }).files;
    sent.push(f);
    return new Response("{}");
  } });
  try {
    const m = (await import(`./user-settings.ts?${Math.random()}`)) as typeof import("./user-settings.ts");
    await m.userSettingsReady();
    m.userSettingsPreRun(fs as never, "/c", () => true);
    await run({ files, sent, action: (name) => on.forEach(([t, f]) => t === "pcbjam:editor-event" && f({ detail: { type: "action", name } })), next: async (ms = 1500, step = 1500) => { for (let at = 0; at < ms; at += step) t.mock.timers.tick(step), await flush(); } });
  } finally {
    t.mock.timers.reset();
    Object.assign(g, before);
  }
}
void userSettingsPreRun, void userSettingsReady;

test("one key changed in Preferences is kept, only that one, and is there at the next load; back to KiCad's own: no longer kept", async (t) => {
  const engine = { is1DefaultHotkeys: () => JSON.stringify(OWN) }, mine = { "common.Control.print": "Alt+P\t" };
  await page(t as never, {}, engine, async ({ files, next, sent }) => {
    await next(4500);
    assert.equal(files.has("/c/user.hotkeys"), false, "nothing of the user's: KiCad's file isn't made");
    files.set("/c/user.hotkeys", fileOf({ ...OWN, ...mine })); // KiCad's OK
    await next(3000);
    assert.deepEqual(sent, [{ [KEYS]: mine }]);
  });
  await page(t as never, { [KEYS]: mine }, engine, async ({ files, next, sent }) => {
    assert.equal(files.get("/c/user.hotkeys"), "common.Control.print\tAlt+P\t\n");
    await next(4500);
    assert.deepEqual(sent, []);
    files.set("/c/user.hotkeys", fileOf(OWN));
    await next(3000);
    assert.deepEqual(sent, [{ [KEYS]: { "common.Control.print": null } }]);
  });
});
test("an engine that can't say KiCad's own keys: none are kept, for all in the file would be; those kept before stay", async (t) => {
  await page(t as never, { [KEYS]: { "common.Control.print": "Alt+P\t" } }, {}, async ({ files, next, sent }) => {
    await next(4500);
    assert.equal(files.get("/c/user.hotkeys"), "common.Control.print\tAlt+P\t\n");
    files.set("/c/user.hotkeys", fileOf(OWN));
    await next(4500);
    assert.deepEqual(sent, []);
  });
});
test("a board that is only looked at saves nothing, also when KiCad rounds a width as it writes the first time; a panel closed then is kept", async (t) => {
  let asks = 0, width = 300, shown = true, busy = true;
  const seen: { files?: Map<string, string> } = {};
  const engine = { is1WriteUserSettings: () => (busy ? false : (asks++, seen.files!.set("/c/pcbnew.json", JSON.stringify({ aui: { right_panel_width: width, show_properties: shown } })), true)) };
  await page(t as never, { "pcbnew.json": { "aui.right_panel_width": 298 } }, engine, async ({ files, next, sent }) => {
    seen.files = files;
    await next(6000); // a large board is still opening
    assert.equal(asks, 0);
    busy = false;
    await next(120_000);
    assert.ok(asks >= 7 && asks <= 10, `asked ${asks} times in two minutes`);
    assert.deepEqual(sent, []);
    shown = false;
    await next(18_000);
    assert.deepEqual(sent, [{ "pcbnew.json": { "aui.show_properties": false } }]);
    width = 420;
    await next(18_000);
    assert.deepEqual(sent.at(-1), { "pcbnew.json": { "aui.right_panel_width": 420 } });
  });
});

test("a line that is missing in KiCad's key file, or a command nobody knows, is no choice of the user's", () => {
  const P = "common.Control.print", mine = { [P]: "Alt+P\t" }, half = Object.fromEntries(Object.entries(OWN).filter(([k]) => k !== P));
  assert.deepEqual(ownKeys(half, {}, OWN, mine), mine);
  assert.deepEqual(ownKeys({ ...OWN, "pcbnew.New.command": "K\t" }, {}, OWN), {});
  assert.deepEqual(ownKeys({ ...OWN, "pcbnew.Old.command": "K\t" }, {}, OWN, { "pcbnew.Old.command": "K\t" }), { "pcbnew.Old.command": "K\t" });
  assert.deepEqual(ownKeys(OWN, {}, OWN, mine), {}, "given back to KiCad's");
});
test("KiCad's own keys known only later: a key of the user's that equals KiCad's isn't taken for given back", async (t) => {
  let ready = false;
  const mine = { "common.Control.print": "Ctrl+P\t" };
  await page(t as never, { [KEYS]: mine }, { is1DefaultHotkeys: () => { if (!ready) throw new Error("not yet"); return JSON.stringify(OWN); } }, async ({ files, next, sent }) => {
    await next(4500);
    ready = true;
    await next(4500);
    assert.deepEqual(sent, []);
    files.set("/c/user.hotkeys", fileOf({ ...OWN, "common.Control.save": "F2\t" }));
    await next(3000);
    assert.deepEqual(sent, [{ [KEYS]: { "common.Control.save": "F2\t" } }]);
  });
});
test("a read-only window, where KiCad never writes its settings by itself: what OK in Preferences writes is kept", async (t) => {
  await page(t as never, {}, { is1WriteUserSettings: () => false }, async ({ files, next, sent }) => {
    await next(6000);
    files.set("/c/pcbnew.json", JSON.stringify({ window: { grid: { show: false } } }));
    await next(33_000);
    assert.deepEqual(sent, [{ "pcbnew.json": { "window.grid.show": false } }]);
  });
});

// ---- the second key set (key-set.ts) and the user's own keys
const KICADS = Object.fromEntries(KICAD_ACTIONS.map((a) => [a.name, `${a.hotkey ?? ""}\t`])) as Record<string, string>;
const FLIP = "pcbnew.InteractiveEdit.flip", LOCK = "pcbnew.EditorControl.toggleLock", FILL = "pcbnew.ZoneFiller.zoneFillAll", PRINT = "common.Control.print";
/** One load with either set. `change`: the keys as Preferences shows them → as the user leaves them with OK, which writes every line. Returns what KiCad had, and what is kept on the server then. */
async function load(t: Parameters<typeof page>[0], server: Record<string, Record<string, unknown>>, set: "kicad" | "second", change?: (keys: Record<string, string>) => void) {
  const g = globalThis as Record<string, unknown>, before = { location: g.location, parent: g.parent, window: g.window }, posted: unknown[] = [], win = { location: { origin: "o" }, parent: { postMessage: (m: unknown) => void posted.push(m) } };
  Object.assign(g, { location: { search: set === "second" ? "?keys=second" : "" }, window: win });
  let had: Record<string, string> = {};
  try {
    await page(t, server, { is1DefaultHotkeys: () => JSON.stringify(KICADS) }, async ({ files, next, sent }) => {
      const now = { ...KICADS, ...readKeys(files.get("/c/user.hotkeys") ?? "") } as Record<string, string>;
      had = { ...now };
      await next(4500);
      assert.deepEqual(sent, [], "opened only: nothing is anybody's choice");
      if (!change) return;
      change(now);
      files.set("/c/user.hotkeys", fileOf(now));
      await next(4500);
      for (const x of sent) keep(server, x);
    });
  } finally {
    Object.assign(g, before);
  }
  const doubled = (key: string) => Object.entries(had).filter(([k, v]) => /^(pcbnew|common)\./.test(k) && v.split("\t").includes(key)).map(([k]) => k);
  return { had, posted, on: doubled };
}

test("a key changed with the second set on stays in it: KiCad's own set is as it was", async (t) => {
  const server: Record<string, Record<string, unknown>> = {};
  // F for "Fill all zones": KiCad takes it from Flip, which has L left.
  await load(t as never, server, "second", (keys) => { assert.equal(keys[FLIP], "L\tF"); keys[FILL] = "F\t"; keys[FLIP] = "L\t"; });
  assert.deepEqual(server, { [SECOND]: { [FILL]: "F\t", [FLIP]: "L\t" } });
  const kicad = await load(t as never, server, "kicad");
  assert.deepEqual([kicad.had[FLIP], kicad.had[LOCK], kicad.had[FILL], kicad.on("L")], [KICADS[FLIP], "L\t", KICADS[FILL], [LOCK]]);
  const again = await load(t as never, server, "second");
  assert.deepEqual([again.had[FLIP], again.had[FILL], again.on("L"), again.on("F").includes(FLIP)], ["L\t", "F\t", [FLIP], false]);
});

test("a key changed with KiCad's own set goes along into the second one, which gives way; changed there once more, KiCad's stays", async (t) => {
  const server: Record<string, Record<string, unknown>> = {};
  await load(t as never, server, "kicad", (keys) => { keys[PRINT] = "Shift+L\t"; });
  assert.deepEqual(server, { [KEYS]: { [PRINT]: "Shift+L\t" } });
  const second = await load(t as never, server, "second", (keys) => { keys[PRINT] = "Alt+P\t"; });
  assert.deepEqual([second.had[PRINT], second.on("Shift+L")], ["Shift+L\t", [PRINT]], "Toggle Lock has given its key up");
  assert.deepEqual(server, { [KEYS]: { [PRINT]: "Shift+L\t" }, [SECOND]: { [PRINT]: "Alt+P\t" } });
  assert.equal((await load(t as never, server, "kicad")).had[PRINT], "Shift+L\t");
  assert.equal((await load(t as never, server, "second")).had[PRINT], "Alt+P\t");
  // Back to what it is without that change: nothing of it is kept.
  await load(t as never, server, "second", (keys) => { keys[PRINT] = "Shift+L\t"; });
  assert.deepEqual(server[SECOND] ?? {}, {});
});

test("\"Reset to Defaults\" with the second set on: it is said, and the set is there again with the next load, not KiCad's keys for good", async (t) => {
  const server: Record<string, Record<string, unknown>> = {};
  await load(t as never, server, "second", (keys) => { keys[FILL] = "F\t"; keys[FLIP] = "L\t"; });
  const { posted } = await load(t as never, server, "second", (keys) => void Object.assign(keys, KICADS));
  assert.deepEqual(posted, [{ source: "is1-ecad", type: "notice", why: "keys-reset" }]);
  assert.deepEqual(server[SECOND] ?? {}, {});
  assert.equal((await load(t as never, server, "second")).had[FLIP], "L\tF");
  // One command back to KiCad's key is the user's choice, though.
  const one = await load(t as never, server, "second", (keys) => { keys[FLIP] = KICADS[FLIP]!; });
  assert.deepEqual([one.posted, server[SECOND]], [[], { [FLIP]: KICADS[FLIP] }]);
});

test("changed a second after KiCad is there, and OK in Preferences: kept (B-116), though KiCad writes all its values for the first time then", async (t) => {
  let grid = true;
  const seen: { files?: Map<string, string> } = {}, write = () => void seen.files!.set("/c/pcbnew.json", JSON.stringify({ window: { grid: { show: grid } }, aui: { right_panel_width: 300 } }));
  await page(t as never, {}, { is1WriteUserSettings: () => (write(), true) }, async ({ files, next, sent }) => {
    seen.files = files;
    await next(1000, 250);
    grid = false;
    write();
    await next(3000, 250);
    assert.deepEqual(sent, [{ "pcbnew.json": { "window.grid.show": false } }]);
  });
});
test("switched before KiCad has written them for the first time: kept, too; and only that, where the command says what it changes; a tool, a zoom or what KiCad does itself is no switch", async (t) => {
  for (const [name, show, want] of [["common.Control.toggleGrid", false, [{ "pcbnew.json": { "window.grid.show": false } }]], ["common.SuiteControl.openPreferences", false, [{ "pcbnew.json": { "window.grid.show": false, "aui.right_panel_width": 300 } }]], ["pcbnew.Control.highContrastMode", false, [{ "pcbnew.json": { "window.grid.show": false, "aui.right_panel_width": 300 } }]], ["common.Control.updateUnits", false, []], ["common.Control.zoomFitScreen", true, []]] as const) {
    let n = 0;
    const seen: { files?: Map<string, string> } = {};
    await page(t as never, {}, { is1WriteUserSettings: () => (n++, seen.files!.set("/c/pcbnew.json", JSON.stringify({ window: { grid: { show } }, aui: { right_panel_width: 300 } })), true) }, async ({ files, next, sent, action }) => {
      seen.files = files;
      while (!n) await next(250, 250); // KiCad is there, and is asked now
      action(name);
      await next(6000, 250);
      assert.deepEqual(sent, want, name);
    });
  }
});

test("a large board only looked at: KiCad writes seconds after it was asked, as the page stood still, or the tab wasn't seen meanwhile; nothing is sent", async (t) => {
  const g = globalThis as Record<string, unknown>, before = g.document;
  try {
    for (const why of ["still", "hidden"]) {
      const doc = { hidden: false };
      if (why === "hidden") g.document = doc;
      let asked = false;
      await page(t as never, {}, { is1WriteUserSettings: () => (asked = true) }, async ({ files, next, sent }) => {
        while (!asked) await next(250, 250);
        if (why === "still") {
          const now = Date.now;
          Date.now = () => now() + 2000; // the page stood still for 2 s: one look only
          await next(250, 250);
          files.set("/c/pcbnew.json", "");
        } else {
          doc.hidden = true;
          await next(20_000, 250);
          doc.hidden = false;
        }
        files.set("/c/pcbnew.json", JSON.stringify({ window: { grid: { show: true } }, aui: { right_panel_width: 300 } }));
        await next(6000, 250);
        assert.deepEqual(sent, [], why);
      });
    }
  } finally {
    g.document = before;
  }
});

test("the page stands still for 3 s right after opening: nothing touched, nothing sent; the grid switched before and during it: just that is there afterwards", async (t) => {
  for (const touched of [false, true]) {
    let asked = false, grid = true;
    await page(t as never, {}, { is1WriteUserSettings: () => (asked = true) }, async ({ files, next, sent, action }) => {
      while (!asked) await next(250, 250);
      if (touched) action("common.Control.toggleGrid"), (grid = false);
      const now = Date.now;
      Date.now = () => now() + 3000;
      if (touched) action("common.Control.gridNext");
      await next(250, 250);
      files.set("/c/pcbnew.json", JSON.stringify({ window: { grid: { show: grid } }, aui: { right_panel_width: 300, show_properties: true }, editing: { polar_coords: false } }));
      await next(6000, 250);
      assert.deepEqual(sent, touched ? [{ "pcbnew.json": { "window.grid.show": false } }] : []);
    });
  }
});
