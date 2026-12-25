// Two runs of open.mts, before and after a change of iS1 ECAD Editor: is every board still the same, and what was won.
//   node --import tsx scripts/is1-ecad/measure-open/compare.mts <before> <after> [<before again>]
// The third folder is the old editor run a second time: what differs between its two runs isn't the change's doing
// (a KiCad 5 board gets new UUIDs at every opening) and is said, not counted. Ends with 1 if something else differs.
import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { inflateSync } from "node:zlib";

/** A KiCad file's top items, each list in one order and without UUIDs: equal for the same content in another order. */
export function canonical(text: string): string[] {
  let i = 0;
  const parse = (): unknown => {
    while (/\s/.test(text[i]!)) i++;
    if (text[i] === "(") {
      i++;
      const list: unknown[] = [];
      for (;;) {
        while (/\s/.test(text[i]!)) i++;
        if (i >= text.length) throw new Error("the file is cut off");
        if (text[i] === ")") { i++; return list; }
        list.push(parse());
      }
    }
    const from = i;
    if (text[i] === '"') {
      for (i++; text[i] !== '"'; i++) if (text[i] === "\\") i++; else if (i >= text.length) throw new Error("the file is cut off");
      return text.slice(from, ++i);
    }
    while (i < text.length && !/[\s()]/.test(text[i]!)) i++;
    return text.slice(from, i);
  };
  const id = (x: unknown) => Array.isArray(x) && (x[0] === "uuid" || x[0] === "tstamp");
  const ORDERED = new Set(["pts", "xy", "at", "start", "end", "mid", "center"]);
  const canon = (x: unknown): string => {
    if (!Array.isArray(x)) return String(x);
    const kids = x.slice(1).filter((k) => !id(k)).map(canon);
    return `(${String(x[0])} ${(ORDERED.has(String(x[0])) ? kids : kids.sort()).join(" ")})`;
  };
  return (parse() as unknown[]).slice(1).filter((k) => !id(k)).map(canon).sort();
}

/** "same": byte for byte; "same items": other UUIDs or another order; else how many items differ. */
export function compareBoards(a: Buffer, b: Buffer): string {
  if (a.equals(b)) return "same";
  const count = new Map<string, number>();
  for (const x of canonical(a.toString("utf8"))) count.set(x, (count.get(x) ?? 0) + 1);
  for (const x of canonical(b.toString("utf8"))) count.set(x, (count.get(x) ?? 0) - 1);
  const differ = [...count].filter(([, n]) => n);
  return differ.length ? `${differ.length} items differ, first: ${differ[0]![0].slice(0, 160)}` : "same items";
}

/** Playwright's screenshots: 8 bits, RGB or RGBA, not interlaced. */
export function readPng(png: Buffer): { width: number; height: number; channels: number; data: Buffer } {
  const width = png.readUInt32BE(16), height = png.readUInt32BE(20), depth = png[24], type = png[25];
  if (depth !== 8 || (type !== 2 && type !== 6) || png[28]) throw new Error("a PNG this script doesn't read");
  const parts: Buffer[] = [];
  for (let at = 8; at < png.length; ) {
    const size = png.readUInt32BE(at);
    if (png.toString("latin1", at + 4, at + 8) === "IDAT") parts.push(png.subarray(at + 8, at + 8 + size));
    at += size + 12;
  }
  const raw = inflateSync(Buffer.concat(parts)), channels = type === 6 ? 4 : 3, row = width * channels;
  const data = Buffer.alloc(row * height);
  for (let y = 0; y < height; y++) {
    const filter = raw[y * (row + 1)]!;
    for (let x = 0; x < row; x++) {
      const left = x >= channels ? data[y * row + x - channels]! : 0;
      const up = y ? data[(y - 1) * row + x]! : 0;
      const corner = y && x >= channels ? data[(y - 1) * row + x - channels]! : 0;
      let add = 0;
      if (filter === 1) add = left;
      else if (filter === 2) add = up;
      else if (filter === 3) add = (left + up) >> 1;
      else if (filter === 4) {
        const p = left + up - corner, a = Math.abs(p - left), b = Math.abs(p - up), c = Math.abs(p - corner);
        add = a <= b && a <= c ? left : b <= c ? up : corner;
      }
      data[y * row + x] = raw[y * (row + 1) + 1 + x]! + add;
    }
  }
  return { width, height, channels, data };
}

/** How many pixels differ by more than `slack` in a colour; -1: other sizes. And whether the picture is of one colour only. */
export function comparePictures(a: Buffer, b: Buffer, slack = 8): { differ: number; blank: boolean } {
  const p = readPng(a), q = readPng(b);
  const blank = [p, q].some((x) => {
    for (let i = x.channels; i < x.data.length; i++) if (x.data[i] !== x.data[i % x.channels]) return false;
    return true;
  });
  if (p.width !== q.width || p.height !== q.height) return { differ: -1, blank };
  let differ = 0;
  for (let i = 0; i < p.width * p.height; i++)
    if ([0, 1, 2].some((c) => Math.abs(p.data[i * p.channels + c]! - q.data[i * q.channels + c]!) > slack)) differ++;
  return { differ, blank };
}

/** The DRC's answer as text, whatever order its lists come in (its workers find them in any), without when, how long, and by which
 * version in which project (a long report comes as its counts, its length and the beginning of its text, in any order: not that). With those every report differed, and two runs of the old editor made that "by itself". */
export function drcKey(x: unknown): string {
  const sorted = (v: unknown): unknown => {
    if (Array.isArray(v)) return v.map(sorted).map((k) => JSON.stringify(k)).sort();
    if (v && typeof v === "object")
      return Object.fromEntries(Object.entries(v).filter(([k]) => !/^(at|date|time|ms|seconds|duration|revision|reused|cached|generator|project|doc_state|checked_from|preview)$|_(ms|at)$/.test(k)).sort(([a], [b]) => (a < b ? -1 : 1)).map(([k, w]) => [k, sorted(w)]));
    return v;
  };
  return JSON.stringify(sorted(x));
}

export const median = (all: number[]): number => {
  const s = [...all].sort((a, b) => a - b), m = s.length >> 1;
  return s.length ? (s.length % 2 ? s[m]! : (s[m - 1]! + s[m]!) / 2) : NaN;
};

export interface Difference { board: string; what: string; how: string }
/** What differs between two runs' boards: each board has <name>/saved.kicad_pcb, drc.json, fit.png, near.png. */
export function compareRuns(a: string, b: string): { boards: number; differences: Difference[] } {
  const dirs = (d: string) => (existsSync(path.join(d, "boards")) ? readdirSync(path.join(d, "boards")).sort() : []);
  const all = [...new Set([...dirs(a), ...dirs(b)])].sort();
  const differences: Difference[] = [];
  for (const board of all) {
    const say = (what: string, how: string) => differences.push({ board, what, how });
    for (const f of ["saved.kicad_pcb", "drc.json", "fit.png", "near.png"]) {
      const p = path.join(a, "boards", board, f), q = path.join(b, "boards", board, f);
      if (!existsSync(p) || !existsSync(q)) { say(f, `missing in ${!existsSync(p) ? a : b}`); continue; }
      const x = readFileSync(p), y = readFileSync(q);
      if (f === "saved.kicad_pcb") {
        const how = compareBoards(x, y);
        if (how !== "same") say(f, how);
      } else if (f === "drc.json") {
        if (drcKey(JSON.parse(x.toString())) !== drcKey(JSON.parse(y.toString()))) say(f, "another report");
      } else {
        const { differ, blank } = comparePictures(x, y);
        if (blank) say(f, "nothing is painted");
        else if (differ) say(f, differ < 0 ? "another size" : `${differ} pixels differ`);
      }
    }
  }
  return { boards: all.length, differences };
}

function times(dir: string): Map<string, number[]> {
  const out = new Map<string, number[]>();
  if (!existsSync(path.join(dir, "times"))) return out;
  for (const f of readdirSync(path.join(dir, "times")).filter((f) => f.endsWith(".json"))) {
    const r = JSON.parse(readFileSync(path.join(dir, "times", f), "utf8")) as { board: string; round: number; ready: number; steps: Record<string, number> };
    if (r.round === 1) continue; // the first opening of a new browser compiles the engine
    for (const [step, ms] of Object.entries({ ready: r.ready, ...r.steps })) {
      const key = `${r.board}: ${step}`;
      out.set(key, [...(out.get(key) ?? []), ms]);
    }
  }
  return out;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [before, after, again] = process.argv.slice(2);
  if (!before || !after) throw new Error("compare.mts <before> <after> [<before again>]");
  const a = times(before), b = times(after);
  for (const [key, ms] of a) if (b.has(key)) console.log(`${key}: ${Math.round(median(ms))} -> ${Math.round(median(b.get(key)!))} ms (${ms.length}, ${b.get(key)!.length} openings)`);
  const { boards, differences } = compareRuns(before, after);
  const noise = again ? compareRuns(before, again).differences : [];
  const own = differences.filter((d) => !noise.some((n) => n.board === d.board && n.what === d.what));
  for (const d of differences) console.log(`${own.includes(d) ? "DIFFERS" : "differs by itself, too"}: ${d.board} ${d.what}: ${d.how}`);
  for (const dir of [before, after]) {
    const f = path.join(dir, "many.json");
    if (existsSync(f)) console.log(`${dir}: ${readFileSync(f, "utf8").trim()}`);
  }
  console.log(`${boards} boards compared, ${own.length} differences`);
  process.exit(own.length || !boards ? 1 : 0);
}
