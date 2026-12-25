// iS1 ECAD Editor: the design rules check and signal chains that go on to another board of the project (CHANGES-IS1-ECAD.md 58). Copied
// to web/standalone/src/lib/is1-drc-boards.ts by scripts/is1-ecad/rebrand.py; used by the check's worker (wasm/is1-drc-worker.ts) and the agent's tools.
//
// The check runs in a worker on a copy of the open board, with its project file and its rules: nothing else. A chain through a connector
// (patches/kicad/0016) is measured on the other board, too; the copy has none beside it, and what isn't found counts 0. A chain that is too long
// passed, without a word (is1.36 to is1.42). So the worker declines such a board, and the check runs on the page, where the project's boards are,
// fetched anew first: their saved state counts, not the one this window opened with.
// Whatever counts 0 mm without being so (a board that is gone, damaged or couldn't be fetched, a net that is gone or has no tracks) makes the chain one
// that couldn't be checked: an error, never a pass.
// No imports (unit test: drc-boards.test.ts).

type J = Record<string, unknown>;
export interface Chain {
  name: string;
  nets: string[];
  /** Its limit is a time, not a length. */
  delay: boolean;
  /** Something to check: a minimum, a maximum, or a match group that KiCad compares. */
  limited: boolean;
  /** What the engine measured on other boards, in mm; undefined: not asked (a chain of the project file). */
  far?: number;
}

/** The worker's word when it declines; the engine gives it back as the check's error. */
export const OTHER_BOARDS = "OTHER_BOARDS";

/** "daughter.kicad_pcb:RX" (signal_chains.cpp SplitRemoteNet); null: a net of the open board. */
export function onOtherBoard(net: string, own = ""): { file: string; net: string } | null {
  const at = net.indexOf(".kicad_pcb:");
  if (at <= 0) return null;
  const file = net.slice(0, at + ".kicad_pcb".length), name = net.slice(at + ".kicad_pcb:".length);
  return name && file !== own ? { file, net: name } : null;
}
/** The other boards that limited chains go on to; none: the worker does the check. */
export const boardsNeeded = (chains: Chain[], own = ""): string[] => [...new Set(chains.filter((c) => c.limited).flatMap((c) => c.nets.flatMap((n) => onOtherBoard(n, own)?.file ?? [])))];
/**
 * The nets as the open board names them, without its own file name before them ("main.kicad_pcb:TX"): from is1.43 on the engine counts such a net
 * (patches/kicad/0037). An older one doesn't find it, and there it stays a net that is gone. So only for an engine that says it does.
 */
export const withoutOwnName = (chains: Chain[], own: string): Chain[] =>
  chains.map((c) => ({ ...c, nets: c.nets.map((n) => (own.endsWith(".kicad_pcb") && n.startsWith(`${own}:`) && n.length > own.length + 1 ? n.slice(own.length + 1) : n)) }));
/** The limited chains' nets on the open board. */
export const ownNets = (chains: Chain[], own = ""): string[] => [...new Set(chains.filter((c) => c.limited).flatMap((c) => c.nets.filter((n) => !onOtherBoard(n, own))))];

const words = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : []);
const more = (v: unknown): number => (typeof v === "number" && v > 0 ? v : 0);
interface Listed { name: string; nets: string[]; delay: boolean; min: number; max: number; group: string; tolerance: number; far?: number }
/**
 * As KiCad makes its rules of them (drc_engine.cpp): a match group is compared only with two chains or more and a tolerance, the smallest of any of
 * them, and by what that one is limited by. `lengthRules`: custom rules limit lengths, which KiCad applies to whole chains, also those without a limit.
 */
function chainsOf(list: Listed[], lengthRules: boolean): Chain[] {
  const groups = new Map<string, Listed[]>();
  for (const c of list) if (c.group) groups.set(c.group, [...(groups.get(c.group) ?? []), c]);
  const compared = (c: Listed): Listed | null => {
    const all = groups.get(c.group) ?? [];
    return all.length < 2 ? null : all.reduce<Listed | null>((least, x) => (x.tolerance && (!least || x.tolerance < least.tolerance) ? x : least), null);
  };
  return list.map((c) => {
    const by = compared(c), limit = c.min > 0 || c.max > 0;
    return { name: c.name, nets: c.nets, delay: (limit && c.delay) || by?.delay === true, limited: limit || !!by || lengthRules, ...(c.far === undefined ? {} : { far: c.far }) };
  });
}
export const limitsLengths = (rules: string): boolean => /\(\s*constraint\s+(length|skew)\b/.test(rules);
const objects = (list: unknown): J[] => (Array.isArray(list) ? list.filter((x): x is J => !!x && typeof x === "object") : []);
const listed = (x: J, delay: boolean, tolerance: unknown): Listed => ({
  name: String(x.name ?? ""), nets: words(x.nets), delay, min: more(x.min), max: more(x.max), group: typeof x.group === "string" ? x.group : "", tolerance: more(tolerance),
});

/** The chains in the project file's text (board_design_settings.cpp "is1_signal_chains"). */
export function chainsOfProject(text: string, rules = ""): Chain[] {
  if (!text.includes('"is1_signal_chains"')) return [];
  try {
    const list = (JSON.parse(text) as { board?: { design_settings?: { is1_signal_chains?: unknown } } }).board?.design_settings?.is1_signal_chains;
    return chainsOf(objects(list).map((x) => listed(x, x.time_domain === true, x.group_tolerance)), limitsLengths(rules));
  } catch {
    return [];
  }
}
/** The same as the engine's op "signal_chains" lists them, with what it measures on the other boards (left out by it when that is nothing). */
export const chainsOfEngine = (list: unknown, rules = ""): Chain[] =>
  chainsOf(objects(list).map((x) => ({ ...listed(x, x.limit === "delay", x.tolerance), far: more(x.other_boards_length_mm) })), limitsLengths(rules));

/** What a board's file says of some nets. */
export interface BoardNets { /** The file is whole: every bracket is closed. */ whole: boolean; nets: Set<string>; /** Those with a track. */ tracked: Set<string> }
const TOKENS = /\(\s*(segment|arc)\b|\(\s*(?:via|pad|zone|footprint|module|generated|gr_\w+|fp_\w+)\b|\(\s*net\s+(?:"((?:[^"\\]|\\.)*)"|(\d+)(?:\s+(?:"((?:[^"\\]|\\.)*)"|([^\s()"]+)))?)\s*\)/g;
/**
 * Read in pieces of its bytes: a large board's whole text would cost a gigabyte. A net is what stands as one, `(net "RX")` or, up to KiCad 9,
 * `(net 1 "RX")` (KiCad 5: `(net 1 RX)`), with `(net 1)` at the tracks; the same word as a pin's name or a text is none.
 */
export function netsOfBoard(board: Uint8Array, wanted: string[], piece = 1 << 20): BoardNets {
  const latin = new TextDecoder("latin1"), utf8 = new TextEncoder();
  const names = new Map(wanted.map((n) => [latin.decode(utf8.encode(n)), n]));
  const numbers = new Map<string, string>(), nets = new Set<string>(), tracked = new Set<string>();
  let track = false, rest = "";
  const read = (text: string) => {
    for (const m of text.matchAll(TOKENS)) {
      if (!/^\(\s*net\s/.test(m[0])) { track = m[1] !== undefined; continue; }
      const said = m[2] ?? m[4] ?? m[5];
      const name = said === undefined ? numbers.get(m[3]!) : names.get(said.replace(/\\(.)/g, "$1"));
      if (name === undefined) continue;
      if (said !== undefined && m[3] !== undefined) numbers.set(m[3], name);
      nets.add(name);
      if (track) tracked.add(name);
    }
  };
  for (let at = 0; at < board.length; at += piece) {
    rest += latin.decode(board.subarray(at, at + piece));
    const cut = rest.lastIndexOf("\n");
    if (cut < 0) continue;
    read(rest.slice(0, cut));
    rest = rest.slice(cut);
  }
  read(rest);
  return { whole: isWhole(board), nets, tracked };
}
function isWhole(board: Uint8Array): boolean {
  let depth = 0, quoted = false, ended = false;
  for (let i = 0; i < board.length; i++) {
    const c = board[i]!;
    if (quoted) { if (c === 92) i++; else if (c === 34) quoted = false; }
    else if (c === 34) quoted = true;
    else if (c === 40) { if (ended) return false; depth++; }
    else if (c === 41 && --depth <= 0) { if (depth < 0) return false; ended = true; }
  }
  return ended && !quoted;
}

/** Another board as this window has it; "not-fetched": only an older copy, or nobody knows. */
export type OtherBoard = Uint8Array | null | "not-fetched";
export interface Unchecked { chain: string; why: "no-board" | "not-fetched" | "damaged" | "no-net" | "no-tracks" | "delay" | "no-own-net"; file: string; net: string }
/** The limited chains that can't be measured whole here. `read`: a board file of the project, null: it isn't there. `has`: whether the open board has a net (left out: not looked at). */
export function uncheckedChains(chains: Chain[], own: string, read: (file: string) => OtherBoard, has?: (net: string) => boolean): Unchecked[] {
  const limited = chains.filter((c) => c.limited);
  const wanted = (file: string) => limited.flatMap((c) => c.nets.flatMap((n) => { const x = onOtherBoard(n, own); return x?.file === file ? [x.net] : []; }));
  const files = new Map<string, BoardNets | "no-board" | "not-fetched">();
  const board = (file: string) => {
    if (!files.has(file)) {
      const b = read(file);
      files.set(file, b === null ? "no-board" : b === "not-fetched" ? b : netsOfBoard(b, wanted(file)));
    }
    return files.get(file)!;
  };
  return limited.flatMap((c): Unchecked[] => {
    const gone = has && c.nets.find((n) => !onOtherBoard(n, own) && !has(n));
    if (gone !== undefined) return [{ chain: c.name, why: "no-own-net", file: own, net: gone }];
    const far = c.nets.map((n) => onOtherBoard(n, own)).filter((x): x is { file: string; net: string } => x !== null);
    if (!far.length) return [];
    // The engine measures no delay on the other board (signal_chains.cpp MeasureRemote): only lengths.
    if (c.delay) return [{ chain: c.name, why: "delay", ...far[0]! }];
    const wrong = (x: { file: string; net: string }): Unchecked["why"] | null => {
      const b = board(x.file);
      if (typeof b === "string") return b;
      if (!b.whole) return "damaged";
      if (!b.nets.has(x.net)) return "no-net";
      // The engine's own number settles it for a single net; of several it only gives the sum.
      return (c.far === undefined || far.length > 1) && !b.tracked.has(x.net) ? "no-tracks" : null;
    };
    for (const x of far) {
      const why = wrong(x);
      if (why) return [{ chain: c.name, why, ...x }];
    }
    return c.far === 0 ? [{ chain: c.name, why: "no-tracks", ...far[0]! }] : [];
  });
}
const WHY: Record<Unchecked["why"], (u: Unchecked) => string> = {
  "no-board": (u) => `the board ${u.file}, on which it goes on, isn't in this project`,
  "not-fetched": (u) => `the saved state of the board ${u.file}, on which it goes on, couldn't be fetched. Run the check again`,
  damaged: (u) => `the file of the board ${u.file}, on which it goes on, can't be read`,
  "no-net": (u) => `the board ${u.file} has no net ${u.net} any more, in its saved state`,
  "no-tracks": (u) => `no length could be measured for net ${u.net} on the board ${u.file}, in its saved state: it has no tracks there yet`,
  delay: (u) => `it is limited by delay, and the delay of its part on ${u.file} isn't measured`,
  "no-own-net": (u) => `this board has no net ${u.net} with a pad or a track any more`,
};
export const saysUnchecked = (u: Unchecked): string => `Signal chain "${u.chain}" could not be checked: ${WHY[u.why](u)}`;

/** The boards whose saved state couldn't be fetched for the last check: what this window has of them may be old. */
export const notFetched = new Set<string>();
export interface FreshDeps {
  /** The file as it is saved now; rejects with the server's status in its words, as "(404)". */
  fetch: (file: string) => Promise<Uint8Array>;
  /** This window's copy. */
  has: (file: string) => Uint8Array | null;
  write: (file: string, bytes: Uint8Array) => void;
  remove: (file: string) => void;
  waitMs?: number;
}
/** The other boards' saved state in this window, before a check measures them. One that isn't there any more goes; one that can't be had is remembered. */
export async function freshBoards(files: string[], d: FreshDeps): Promise<void> {
  await Promise.all(files.map(async (file) => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const late = new Promise<never>((_, no) => (timer = setTimeout(() => no(new Error("no answer")), d.waitMs ?? 120_000)));
      const now = await Promise.race([d.fetch(file), late]), was = d.has(file);
      // (Written only when it is another one: the engine keeps a board it has read while its file is the same.)
      if (!was || was.length !== now.length || was.some((x, i) => x !== now[i])) d.write(file, now);
      notFetched.delete(file);
    } catch (e) {
      if (/\((404|410)\)/.test(String((e as Error)?.message))) { d.remove(file); notFetched.delete(file); }
      else notFetched.add(file);
    } finally {
      clearTimeout(timer);
    }
  }));
}

/**
 * The engine named it already (from is1.43 on, patches/kicad/0037, in the worker): "Signal chain TX could not be checked: this board has no net GONE any
 * more". Only the very net of the very chain counts, and only as an error: one that the project made a warning, or excluded, is no reason to be silent.
 */
const saidByEngine = (violations: unknown[], u: Unchecked): boolean => u.why === "no-own-net" && violations.some((v) => {
  const { type, severity, excluded, description } = (v ?? {}) as J, begins = `Signal chain ${u.chain} could not be checked: `;
  return type === "length_out_of_range" && severity === "error" && excluded !== true && typeof description === "string" && description.startsWith(begins)
    && description.slice(begins.length).split("; ").includes(`this board has no net ${u.net} any more`);
});

/** A check's result with an error for each such chain: whoever reads it (Verify, a check-in, the agent), it is no pass. */
export function withUnchecked<R extends J>(r: R, list: Unchecked[]): R {
  if (!list.length) return r;
  const report = (r.report ?? {}) as J, summary = (r.summary ?? {}) as J, counts = (r.counts ?? {}) as J;
  const n = (v: unknown) => (typeof v === "number" ? v : 0);
  const found = Array.isArray(report.violations) ? report.violations : [];
  const added = list.filter((u) => !saidByEngine(found, u)).map((u) => ({ type: "length_out_of_range", severity: "error", description: saysUnchecked(u), items: [] }));
  return {
    ...r,
    summary: { ...summary, errors: n(summary.errors) + added.length, pass: false },
    counts: { ...counts, violations: n(counts.violations) + added.length },
    report: { ...report, violations: [...added, ...found] },
    chains_not_checked: list.map(saysUnchecked),
  };
}

/** What `run` asks of the engine at once, it finds no worker for: the check runs on the page. */
export function withoutWorker<T>(run: () => T): T {
  const g = globalThis as { is1DrcWorker?: unknown }, worker = g.is1DrcWorker;
  g.is1DrcWorker = undefined;
  try {
    return run();
  } finally {
    g.is1DrcWorker = worker;
  }
}
