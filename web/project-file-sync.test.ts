// Unit test of project-file-sync.ts: which files KiCad writes reach the save hook, and when.
//   node --test --import tsx scripts/is1-ecad/web/project-file-sync.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { isSyncedProjectFile, withoutTelling, wrapFsForProjectSync, type SyncFs } from "./project-file-sync";

const P = "/home/kicad/documents/kicad/10.0/projects/2-fc575e5e9e0c";

test("library files, tables and rules in the project folder only", () => {
  for (const f of ["iS1.kicad_sym", "sym-lib-table", "fp-lib-table", "My.pretty/R_0603.kicad_mod", "sub/lib/x.kicad_sym", "board.kicad_dru", "design-block-lib-table"])
    assert.ok(isSyncedProjectFile(`${P}/${f}`), f);
  for (const f of [`${P}/board.kicad_pcb`, `${P}/top.kicad_sch`, `${P}/p.kicad_pro`, `${P}/iS1.kicad_sym.tmp123`, `${P}/_autosave-x.kicad_sym`,
    "/workspace/build-wasm/sysroot/share/kicad/symbols/Device.kicad_sym", "/home/kicad/documents/kicad/10.0/projects/x.kicad_sym",
    "/home/kicad/.config/kicad/10.0/sym-lib-table"])
    assert.ok(!isSyncedProjectFile(f), f);
});

function fakeFs() {
  const files = new Set<string>();
  const fs: SyncFs & { open(p: string, flags: number): { path: string; flags: number } } = {
    open: (p, flags) => ({ path: p, flags }),
    close: () => undefined,
    rename: (a, b) => { files.delete(a); files.add(b); },
    writeFile: (p: unknown) => { const s = fs.open(p as string, 577); files.add(p as string); fs.close(s); },
    analyzePath: (p) => ({ exists: files.has(p) }),
  };
  return { fs, files };
}

test("reported on close of a write descriptor and on rename over a temp file, once", () => {
  const { fs, files } = fakeFs();
  const got: string[] = [];
  const later: (() => void)[] = [];
  assert.ok(wrapFsForProjectSync(fs, (p) => got.push(p), (fn) => later.push(fn)));
  assert.ok(!wrapFsForProjectSync(fs, () => {}));
  // read-only descriptor: nothing
  files.add(`${P}/a.kicad_sym`);
  fs.close(fs.open(`${P}/a.kicad_sym`, 0));
  // temp then rename (KiCad's SIBLING_TEMP_FILE)
  files.add(`${P}/iS1.kicad_sym.XXXX`);
  fs.close(fs.open(`${P}/iS1.kicad_sym.XXXX`, 577));
  fs.rename(`${P}/iS1.kicad_sym.XXXX`, `${P}/iS1.kicad_sym`);
  // a plain write, closed twice in a turn: one report
  files.add(`${P}/sym-lib-table`);
  fs.close(fs.open(`${P}/sym-lib-table`, 577));
  fs.close(fs.open(`${P}/sym-lib-table`, 1));
  // documents keep their own hook
  files.add(`${P}/top.kicad_sch`);
  fs.close(fs.open(`${P}/top.kicad_sch`, 577));
  // the page staging a library: not KiCad's write
  (fs.writeFile as (p: string) => void)(`${P}/fp-lib-table`);
  assert.deepEqual(got, []);
  later.splice(0).forEach((fn) => fn());
  assert.deepEqual(got, [`${P}/iS1.kicad_sym`, `${P}/sym-lib-table`]);
});

test("a file gone before the report (renamed away) is not reported", () => {
  const { fs, files } = fakeFs();
  const got: string[] = [];
  const later: (() => void)[] = [];
  wrapFsForProjectSync(fs, (p) => got.push(p), (fn) => later.push(fn));
  files.add(`${P}/x.kicad_mod`);
  fs.close(fs.open(`${P}/x.kicad_mod`, 577));
  fs.rename(`${P}/x.kicad_mod`, `${P}/y.txt`);
  later.splice(0).forEach((fn) => fn());
  assert.deepEqual(got, []);
});

test("what KiCad deletes in a library is told: a footprint, a renamed one's old name, a design block's folder; not one written anew, a table, or what the page takes out", () => {
  const { fs, files } = fakeFs();
  const all = fs as SyncFs & { unlink(p: string): void };
  all.unlink = (p) => void files.delete(p);
  const gone: string[] = [], written: string[] = [];
  const later: (() => void)[] = [];
  wrapFsForProjectSync(fs, (p) => written.push(p), (fn) => later.push(fn), (p) => gone.push(p));
  const go = () => later.splice(0).forEach((fn) => fn());
  const old = `${P}/My.pretty/R_0603.kicad_mod`, now = `${P}/My.pretty/R_0603_new.kicad_mod`;
  files.add(old); files.add(`${now}.tmp`);
  fs.rename(`${now}.tmp`, now); all.unlink(old); go();
  assert.deepEqual([written, gone], [[now], [old]]);
  const block = ["kicad_sch", "kicad_pcb", "json"].map((x) => `${P}/B.kicad_blocks/Psu.kicad_block/Psu.${x}`);
  for (const f of block) files.add(f), fs.close(fs.open(f, 577));
  go();
  assert.deepEqual(written.slice(1), block);
  for (const f of block) all.unlink(f), all.unlink(f);
  go();
  assert.deepEqual(gone.slice(1), block);
  // Deleted to be written anew; moved away; not a library's; the page's own.
  files.add(now); all.unlink(now); files.add(now);
  for (const f of [`${P}/fp-lib-table`, `${P}/board.kicad_dru`, `${P}/top.kicad_sch`, "/usr/share/kicad/footprints/R.pretty/R.kicad_mod"]) all.unlink(f);
  withoutTelling(fs, () => all.unlink(`${P}/My.pretty/peer.kicad_mod`));
  fs.rename(`${P}/iS1.kicad_sym`, `${P}/iS2.kicad_sym`);
  go();
  assert.deepEqual(gone.slice(4), [`${P}/iS1.kicad_sym`]);
});
