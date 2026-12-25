// The page's own ERC / DRC call ({full: true}, iS1 PDM Web's Verify dialog): KiCad's whole report,
// not the agent's 24,000-character answer. Only a report past `max` characters (tens of thousands of
// violations) has its lists cut, from the end, proportionally, with `trimmed: {kept, total, note}`
// beside them; the counts (summary, counts) are never cut. Pure; check-report-fit.test.ts.

type Json = Record<string, unknown>;
const isObj = (v: unknown): v is Json => !!v && typeof v === "object" && !Array.isArray(v);

/** Characters a page answer may carry (postMessage has no limit of its own; this keeps the page responsive). */
export const PAGE_RESULT_CHARS = 8_000_000;

/** KiCad's DRC / ERC report within `max` characters of JSON (as it is when it fits). */
export function fitCheckReport(report: unknown, max = PAGE_RESULT_CHARS): unknown {
  if (!isObj(report)) return report;
  let text = JSON.stringify(report);
  if (text.length <= max) return report;
  const out: Json = { ...report };
  const lists: { holder: Json; key: string }[] = [];
  for (const k of ["violations", "unconnected_items", "schematic_parity"]) if (Array.isArray(out[k])) lists.push({ holder: out, key: k });
  if (Array.isArray(out.sheets)) {
    out.sheets = (out.sheets as unknown[]).map((s) => (isObj(s) ? { ...s } : s));
    for (const s of out.sheets as unknown[]) if (isObj(s) && Array.isArray(s.violations)) lists.push({ holder: s, key: "violations" });
  }
  if (!lists.length) return { truncated: true, note: `result too large (${text.length} characters)`, preview: text.slice(0, 2000) };
  const total = lists.reduce((n, l) => n + (l.holder[l.key] as unknown[]).length, 0);
  for (const l of lists) l.holder[l.key] = [...(l.holder[l.key] as unknown[])];
  for (let round = 0; round < 40 && text.length > max; round++) {
    const ratio = Math.max(0.5, Math.min(0.95, max / text.length));
    for (const l of lists) (l.holder[l.key] as unknown[]).length = Math.floor((l.holder[l.key] as unknown[]).length * ratio);
    const kept = lists.reduce((n, l) => n + (l.holder[l.key] as unknown[]).length, 0);
    out.trimmed = { kept, total, note: `the first ${kept} of ${total} violations; the counts are the whole` };
    text = JSON.stringify(out);
  }
  return out;
}
