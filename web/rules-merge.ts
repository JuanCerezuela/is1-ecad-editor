// iS1 ECAD Editor: two changes of a board's design rules (.kicad_dru) put together, rule by rule. Copied to web/standalone/src/lib/is1-rules.ts
// by scripts/is1-ecad/rebrand.py; used by settings-save.ts (the server's file) and the rules' room (sidecar-rooms.ts). No imports.
//
// A rule is one thing, by its name: the value of one was once put into another (the room looked for the place by the letters around it), and
// "0" changed to "5" and to "6" at once became "56".

/**
 * A rules file in its rules, in order: each with its comments before it, by its name (the second of a name: "name 2"); "": what comes after
 * the last. The texts together are the file. null: it can't be read as rules (KiCad lets the user save such a text).
 */
export function rulesOf(text: string): Map<string, string> | null {
  const out = new Map<string, string>();
  let from = 0, depth = 0, at = -1;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (c === "#") while (i + 1 < text.length && text[i + 1] !== "\n") i++;
    else if (c === '"') {
      for (i++; i < text.length && text[i] !== '"'; i++) if (text[i] === "\\") i++;
      if (i >= text.length) return null;
    } else if (c === "(") {
      if (depth++ === 0) at = i;
    } else if (c === ")") {
      if (--depth < 0) return null;
      if (depth) continue;
      // With the rest of its line, when nothing but a comment is on it.
      const end = /^[ \t]*(#[^\n]*)?(\n|$)/.exec(text.slice(i + 1, i + 2000))?.[0].length ?? 0;
      const form = text.slice(at, i + 1), name = /^\(\s*rule\s+("(?:[^"\\]|\\.)*"|[^\s()"]+)/.exec(form)?.[1];
      const key = name ? name.replace(/^"|"$/g, "") : plain(form)!.replace(/^\((\S+) .*/, "($1)");
      let k = key;
      for (let n = 2; out.has(k); n++) k = `${key} ${n}`;
      i += end;
      out.set(k, text.slice(from, i + 1));
      from = i + 1;
    } else if (depth === 0 && !/\s/.test(c!)) return null; // a word outside any rule
  }
  if (depth) return null;
  if (from < text.length) out.set("", text.slice(from));
  return out;
}
export const plain = (rule: string | undefined): string | undefined => rule?.replace(/\s+/g, " ").trim();
/**
 * `mine`, a change of the rules `base`, put into `theirs`, another change of them: rule by rule, by name, never half of one. `clash`: the rules
 * changed in both; `text` has mine of them. A file that can't be read as rules is one with a single rule, all of it.
 */
export function mergeRules(base: string, mine: string, theirs: string): { text: string; clash: string[] } {
  const B = rulesOf(base), M = rulesOf(mine), T = rulesOf(theirs);
  if (!B || !M || !T) return plain(mine) === plain(base) ? { text: theirs, clash: [] } : { text: mine, clash: plain(theirs) === plain(base) || plain(theirs) === plain(mine) ? [] : [""] };
  const clash: string[] = [], keep = new Map<string, string>();
  for (const k of new Set([...T.keys(), ...M.keys()])) {
    const b = plain(B.get(k)), m = plain(M.get(k)), t = plain(T.get(k));
    if (m !== b && t !== b && m !== t) clash.push(k);
    const v = m === b || m === t ? T.get(k) : M.get(k);
    if (v !== undefined) keep.set(k, v);
  }
  // In the order of the one that changed it (a later rule goes before an earlier one in KiCad), else in theirs; the other's own after its neighbour.
  const old = (R: Map<string, string>) => [...R.keys()].filter((k) => B.has(k)), order = (R: Map<string, string>, O: Map<string, string>) => old(R).filter((k) => O.has(k)).join("\n");
  const moved = order(M, B) !== order(B, M) && order(T, B) === order(B, T);
  const [first, second] = moved ? [M, T] : [T, M];
  const keys = [...first.keys()].filter((k) => keep.has(k));
  let before: string | null = null;
  for (const k of second.keys()) {
    if (keep.has(k) && !keys.includes(k)) {
      let i = before === null ? 0 : keys.indexOf(before) + 1;
      while (i < keys.length && !second.has(keys[i]!)) i++; // both put one in at the same place: theirs, then this one
      keys.splice(i, 0, k);
    }
    if (keys.includes(k)) before = k;
  }
  if (keep.has("")) keys.splice(keys.indexOf(""), 1), keys.push("");
  let text = "";
  for (const k of keys) text += (text && !text.endsWith("\n") ? "\n" : "") + keep.get(k)!;
  return { text, clash };
}
/** Two windows wrote into their room at once: the same rule twice in it, letter by letter, is one. */
export function rulesOnce(text: string, before: string): string {
  const R = rulesOf(text), had = rulesOf(before);
  if (!R || !had) return text;
  const seen = new Set<string>();
  let out = "";
  for (const [k, rule] of R) {
    const p = plain(rule)!;
    if (k && seen.has(p) && !had.has(k)) continue;
    seen.add(p);
    out += rule;
  }
  return out;
}
/** Says of a text in the room that the server has just this one. */
export function markOf(text: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 0x01000193);
  return `${text.length}:${h >>> 0}`;
}
/** Names that are there more often than in `before`: written into the room by two windows at once, or by hand. */
export function rulesTwice(text: string, before: string): boolean {
  const R = rulesOf(text), had = rulesOf(before);
  return !!R && !!had && [...R.keys()].some((k) => / \d+$/.test(k) && !had.has(k) && R.has(k.replace(/ \d+$/, "")));
}
/**
 * What to take out of and put into the text `now` for it to become `to`, whole rules only (from the end, places in `now`): two windows that do so
 * at once never make a third rule out of two.
 */
export function rulePieces(now: string, to: string): { at: number; out: number; put: string }[] {
  const R = rulesOf(now), W = rulesOf(to);
  if (!R || !W) return now === to ? [] : [{ at: 0, out: now.length, put: to }];
  const a = [...R.values()], b = [...W.values()], n = a.length, m = b.length;
  const same = Array.from({ length: n + 1 }, () => new Uint32Array(m + 1));
  for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) same[i]![j] = a[i] === b[j] ? same[i + 1]![j + 1]! + 1 : Math.max(same[i + 1]![j]!, same[i]![j + 1]!);
  const all: { at: number; out: number; put: string }[] = [];
  let at = 0, i = 0, j = 0, piece = { at: 0, out: 0, put: "" };
  const end = () => {
    if (piece.out || piece.put) all.push(piece);
    piece = { at, out: 0, put: "" };
  };
  while (i < n || j < m) {
    if (i < n && j < m && a[i] === b[j]) (at += a[i]!.length), i++, j++, end();
    else if (j >= m || (i < n && same[i + 1]![j]! >= same[i]![j + 1]!)) (piece.out += a[i]!.length), (at += a[i]!.length), i++;
    else (piece.put += b[j]!), j++;
  }
  end();
  return all.reverse();
}
