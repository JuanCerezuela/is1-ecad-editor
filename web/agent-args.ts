// iS1 ECAD Editor: a tool call's arguments checked against the tool's own input_schema before it runs
// (agent-tools.ts callTool). Models send what the schema doesn't allow: a missing required argument,
// a group tool's parameters beside `args` instead of in it, null for a number, "10mm" for a number,
// one string for a list. Unchecked, those became "undefined" in a field, a footprint moved to x = 0
// (Number(null)) or a list of single characters ("TP103" → T, P, 1, 0, 3). Imports nothing of the
// editor (unit tests: node --test --import tsx scripts/is1-ecad/web/agent-args.test.ts).

type Args = Record<string, unknown>;
interface PropSchema { type?: string | string[] }
interface ObjSchema { properties?: Record<string, PropSchema>; required?: string[] }

const kindOf = (v: unknown): string => (v === null ? "null" : Array.isArray(v) ? "array" : typeof v);
function fits(v: unknown, type: string | string[] | undefined): boolean {
  if (type === undefined) return true;
  const types = Array.isArray(type) ? type : [type];
  return types.some((t) =>
    t === "integer" ? Number.isInteger(v)
    : t === "number" ? typeof v === "number" && Number.isFinite(v)
    : t === "array" ? Array.isArray(v)
    : t === "object" ? !!v && typeof v === "object" && !Array.isArray(v)
    : t === "null" ? v === null
    : typeof v === t);
}
const wants = (type: string | string[] | undefined, t: string) => (Array.isArray(type) ? type.includes(t) : type === t);

/**
 * The arguments to run the tool with, or an Error whose message says what to send instead. Lenient
 * where the tools are (a string where a list is asked, a list where a string is, booleans as they come):
 * - a required argument must be there (null counts as missing);
 * - null for an optional argument means "not given";
 * - a number argument must be a finite JSON number; a string that is just a number ("12.5") is taken
 *   as one, anything else ("10mm", "abc") is refused;
 * - a single value where a list is asked becomes a list of one.
 * `group`: the group tool and action the call came through, and the keys sent beside `args`, for the hint.
 */
export function checkArgs(schema: unknown, input: Args, group?: { tool: string; action: string; outside: string[] }): Args | Error {
  const s = (schema && typeof schema === "object" ? schema : {}) as ObjSchema;
  const props = s.properties ?? {};
  const out: Args = { ...input };
  const problems: string[] = [];
  for (const [name, p] of Object.entries(props)) {
    let v = out[name];
    if (v === null && !wants(p.type, "null")) delete out[name];
    if (out[name] === undefined) continue;
    const numeric = wants(p.type, "number") || wants(p.type, "integer");
    if (numeric && typeof v === "string" && /^\s*[-+]?(\d+\.?\d*|\.\d+)(e[-+]?\d+)?\s*$/i.test(v)) out[name] = v = Number(v);
    if (numeric && !fits(v, p.type)) {
      problems.push(`${name} must be a JSON number (mm or degrees, without units), not ${kindOf(v)} ${JSON.stringify(v)?.slice(0, 40)}`);
      continue;
    }
    if (wants(p.type, "array") && !Array.isArray(v)) out[name] = [v];
  }
  const missing = (s.required ?? []).filter((name) => out[name] === undefined);
  if (missing.length) problems.unshift(`missing ${missing.join(", ")}`);
  if (!problems.length) return out;
  const hint = group?.outside.length
    ? ` Its parameters go inside args: {"action":"${group.action}","args":{${group.outside.map((k) => `"${k}":…`).join(",")}}}.`
    : group
      ? ` ecad_help {"action":"describe","args":{"tool":"${group.tool}","action":"${group.action}"}} gives its parameters.`
      : "";
  return new Error(`${group ? `${group.tool} ${group.action}` : "This tool"}: ${problems.join("; ")}.${hint}`);
}
