// iS1 ECAD Editor: what a save the PDM did not take means for the user. Copied to
// web/standalone/src/lib/is1-save-failure.ts by scripts/is1-ecad/rebrand.py; no imports (unit
// tested: save-failure.test.ts). The editor's save sink (PCBJam's project source) answers a PUT
// with an outcome: committed, not-committed ("Save failed (413): file"), conflict or unknown (no
// answer, a network error, a 5xx); KiCad has already cleared its modified mark by then, so the
// host bridge keeps the document unsaved and tells the user with these words.

export interface SaveOutcomeLike {
  kind: string;
  message?: string;
}

/** The HTTP status in PCBJam's outcome message ("Save failed (413): a.kicad_pcb"), or null. */
export function statusOf(message: string | undefined): number | null {
  const m = /\((\d{3})\)/.exec(message ?? "");
  return m ? Number(m[1]) : null;
}

const base = (p: string) => p.split("/").pop() || p;

/** "Not saved: …" for an outcome that isn't committed (or a thrown error: kind "error"). */
export function notSavedMessage(relPath: string, outcome: SaveOutcomeLike): string {
  const file = base(relPath);
  const status = statusOf(outcome.message);
  const kept = "Your changes are still in this tab: keep it open.";
  if (outcome.kind === "conflict") return `Not saved: a newer version of ${file} is on the server. Download your version so nothing is lost, then reload to see the newer one.`;
  if (status === 413) return `Not saved: ${file} is too large for this server (HTTP 413). ${kept} Ask your administrator to raise the server's upload limit.`;
  if (status === 401) return `Not saved: your session has ended. Sign in again in another tab, then save again. ${kept}`;
  if (status === 403) return `Not saved: the server refused to save ${file} (HTTP 403). ${kept}`;
  if (status === 409 || status === 428) return `Not saved: ${file} changed on the server. Save a copy of your work, then reload.`;
  // Not taken, and known not to be (is1-save-retry.ts asked the server): saving again works.
  const again = "Your changes are still in this tab: save again (Ctrl+S) in a moment.";
  if (outcome.kind === "not-committed" && status === 429) return `Not saved: the server is busy (HTTP 429). ${again}`;
  if (outcome.kind === "not-committed" && status !== null && status >= 500) return `Not saved: the server didn't answer (HTTP ${status}). ${again}`;
  if (outcome.kind === "not-committed" && /\(no answer\)/.test(outcome.message ?? "")) return `Not saved: the server isn't answering. Your changes are still in this tab: save again (Ctrl+S) once it answers.`;
  if (status !== null && status >= 500) return `Not saved: the server didn't confirm saving ${file} (HTTP ${status}). ${kept} Reload once it answers again.`;
  if (status !== null) return `Not saved: the server refused to save ${file} (HTTP ${status}). ${kept}`;
  if (outcome.kind === "unknown" || outcome.kind === "error") return `Not saved: the server didn't confirm saving ${file} (no answer). Check your connection. ${kept}`;
  return `Not saved: ${file}. ${kept}`;
}
