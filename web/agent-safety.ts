// iS1 ECAD Editor: what the agent's tools hand to the model and what they show the user, kept safe.
// Copied to web/standalone/src/lib/agent-safety.ts by scripts/is1-ecad/rebrand.py. No imports
// (unit-tested on its own: agent-safety.test.ts).
//
// - The model never gets file contents from a tool: an export's files go to the page or to the
//   user's downloads, the model gets their names, sizes and types (withoutFileBytes).
// - A text the agent chose (an edit's label) appears in our dialogs only quoted and marked as the
//   agent's own words, on one line and short (agentWords): it can't pass for the dialog's own text.

/** Characters that could make an agent's text look like something else: controls, line breaks, bidi and zero-width marks. */
const UNSAFE = /[\u0000-\u001f\u007f-\u009f\u00ad\u061c\u115f\u1160\u180e\u200b-\u200f\u2028-\u202e\u2060-\u206f\u3164\ufeff\uffa0]/g;

/**
 * A text the agent chose, as one of our dialogs may show it: one line, no control, bidi or
 * zero-width characters, quotes inside made plain, at most `max` characters, in quotes. The caller
 * says around it that these are the agent's words.
 */
export function agentWords(text: unknown, max = 120): string {
  let s = (typeof text === "string" ? text : "").replace(UNSAFE, " ").replace(/["\u201c\u201d\u201e\u00ab\u00bb]/g, "'").replace(/\s+/g, " ").trim();
  if (!s) s = "(no description)";
  if (s.length > max) s = `${s.slice(0, max - 1).trimEnd()}\u2026`;
  return `\u201c${s}\u201d`;
}

/**
 * What the user has already said yes to in the PDM page's panel, for the call that runs now: `true` for the call as it
 * is, or the changes they were shown (Update PCB). It comes from the page's message, never from the agent's arguments.
 * Calls that change something run one after the other (agent-tools.ts, callTool).
 */
export type Agreed = true | string[] | undefined;
/** Only the two forms above; anything else is no yes. */
export const agreedOf = (v: unknown): Agreed =>
  v === true ? true : Array.isArray(v) && v.length > 0 && v.every((x) => typeof x === "string") ? (v as string[]) : undefined;
/** Whether that yes covers this: a change that lists what it does needs a yes to exactly that list. */
export function coveredBy(agreed: Agreed, changes?: string[]): boolean {
  if (!changes) return agreed === true;
  if (!Array.isArray(agreed) || agreed.length !== changes.length) return false;
  const seen = [...agreed].sort(), now = [...changes].sort();
  return seen.every((x, i) => x === now[i]);
}
let now: Agreed;
/** Set around the one changing call that runs (callTool). */
export const setAgreed = (agreed: Agreed): void => void (now = agreed);
/** Asked in place of the editor's own box: did the user say yes to this in the panel already? */
export const saidYes = (changes?: string[]): boolean => coveredBy(now, changes);
/** The list the user said yes to there, when it was one. */
export const agreedList = (): string[] => (Array.isArray(now) ? now : []);

/** What the model is told instead of a file's contents. */
export const BYTES_LEFT_OUT = "file contents are not returned to the agent";

/**
 * A tool's result as the model may get it: every `base64` field (a file's contents) left out, its
 * size noted, everything else as it was. Plain data in, plain data out; nothing is changed in place.
 */
export function withoutFileBytes(value: unknown, depth = 0): unknown {
  if (depth > 12 || value === null || typeof value !== "object") return value;
  if (Array.isArray(value)) return value.map((v) => withoutFileBytes(v, depth + 1));
  if (value instanceof Uint8Array || value instanceof ArrayBuffer) return `(${value.byteLength} bytes: ${BYTES_LEFT_OUT})`;
  const proto = Object.getPrototypeOf(value);
  if (proto !== Object.prototype && proto !== null) return value; // a Date, a Map, ...: as it was
  const out: Record<string, unknown> = {};
  let dropped = false;
  for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
    if (k === "base64" || (k === "bytes" && (v instanceof Uint8Array || v instanceof ArrayBuffer))) {
      dropped = true;
      if (typeof v === "string" && out.size === undefined && (value as Record<string, unknown>).size === undefined) out.size = Math.floor((v.length * 3) / 4);
      continue;
    }
    out[k] = withoutFileBytes(v, depth + 1);
  }
  if (dropped) out.content = BYTES_LEFT_OUT;
  return out;
}
