// iS1 ECAD Editor: what a save the PDM did not take means for the user. Copied to
// web/standalone/src/lib/is1-save-failure.ts by scripts/is1-ecad/rebrand.py; no imports (unit
// tested: save-failure.test.ts). The editor's save sink (PCBJam's project source) answers a PUT
// with an outcome: committed, not-committed ("Save failed (413): file"), conflict or unknown (no
// answer, a network error, a 5xx); KiCad has already cleared its modified mark by then, so the
// host bridge keeps the document unsaved and tells the user with these words.

export interface SaveOutcomeLike {
  kind: string;
  message?: string;
  /** The editor's own, for a save it didn't send (hostNotSaved). */
  code?: string;
}

/** The HTTP status in PCBJam's outcome message ("Save failed (413): a.kicad_pcb"), or null. */
export function statusOf(message: string | undefined): number | null {
  const m = /\((\d{3})\)/.exec(message ?? "");
  return m ? Number(m[1]) : null;
}

const base = (p: string) => p.split("/").pop() || p;

/**
 * Why a file wasn't saved: the page around the editor says each in the user's language (EcadEditor.tsx saveFailedText),
 * the editor on its own in English (below).
 */
export type WhyNotSaved =
  /** Someone else's version is newer. */
  | "conflict"
  /** The server takes no file that large (413). */
  | "too-large"
  /** The editor's own limits: this file is too large for them, one is still on its way, not readable, no memory. */
  | "too-large-here" | "still-saving" | "unreadable" | "no-memory"
  /** KiCad wrote it, and it never went to the server. */
  | "not-sent"
  | "session" | "refused" | "changed" | "busy" | "no-answer" | "unconfirmed" | "other";
/** `status`: the server's answer, where there was one. */
export interface NotSaved { why: WhyNotSaved; status: number | null }

export function whyNotSaved(outcome: SaveOutcomeLike): NotSaved {
  const status = statusOf(outcome.message), said = outcome.message ?? "", because = (why: WhyNotSaved): NotSaved => ({ why, status });
  if (outcome.kind === "conflict") return because("conflict");
  if (outcome.kind === "not-sent") return because("not-sent");
  if (status === 413) return because("too-large");
  // A save the editor didn't send: its code, or its words (an editor without the codes).
  const own = ({ TOO_LARGE: "too-large-here", BUSY: "still-saving", UNREADABLE: "unreadable", NO_MEMORY: "no-memory" } as Record<string, WhyNotSaved | undefined>)[outcome.code ?? ""];
  if (own) return because(own);
  if (/too large to save here/.test(said)) return because("too-large-here");
  if (/earlier save is still under way|too many files are being saved/.test(said)) return because("still-saving");
  if (/could not be read/.test(said)) return because("unreadable");
  if (/not enough memory/.test(said)) return because("no-memory");
  if (status === 401) return because("session");
  if (status === 403) return because("refused");
  if (status === 409 || status === 428) return because("changed");
  if (outcome.kind === "not-committed" && status !== null && (status === 429 || status >= 500)) return because("busy");
  if (outcome.kind === "not-committed" && /\(no answer\)/.test(said)) return because("no-answer");
  if (status !== null && status >= 500) return because("unconfirmed");
  if (status !== null) return because("refused");
  if (outcome.kind === "unknown" || outcome.kind === "error") return because("unconfirmed");
  return because("other");
}

/** "Not saved: …" for an outcome that isn't committed (or a thrown error: kind "error"). */
export function notSavedMessage(relPath: string, outcome: SaveOutcomeLike): string {
  const file = base(relPath), { why, status } = whyNotSaved(outcome);
  const http = status === null ? "" : ` (HTTP ${status})`;
  const kept = "Your changes are still in this tab: keep it open.";
  const again = "Your changes are still in this tab: save again (Ctrl+S) in a moment.";
  switch (why) {
    case "conflict": return `Not saved: a newer version of ${file} is on the server. Download your version so nothing is lost, then reload to see the newer one.`;
    case "too-large": return `Not saved: ${file} is too large for this server${http}. Your changes are still in this tab: keep it open, and download the file so nothing is lost. Ask your administrator to raise the server's upload limit.`;
    case "too-large-here": return `Not saved: ${file} is too large for the editor to send. Your changes are still in this tab: keep it open, and download the file so nothing is lost.`;
    case "still-saving": return `Not saved: an earlier save is still on its way. ${again}`;
    case "unreadable": return `Not saved: the editor couldn't read ${file} back. ${again}`;
    case "no-memory": return `Not saved: this browser hasn't enough memory for ${file}. Close other tabs and save again, or download the file.`;
    case "not-sent": return `Not saved: ${file} didn't reach the server. ${again} If that doesn't help, download the file.`;
    case "session": return `Not saved: your session has ended. Sign in again in another tab, then save again. ${kept}`;
    case "refused": return `Not saved: the server refused to save ${file}${http}. ${kept}`;
    case "changed": return `Not saved: ${file} changed on the server. Save a copy of your work, then reload.`;
    // Not taken, and known not to be (is1-save-retry.ts asked the server): saving again works.
    case "busy": return status === 429 ? `Not saved: the server is busy (HTTP 429). ${again}` : `Not saved: the server didn't answer${http}. ${again}`;
    case "no-answer": return "Not saved: the server isn't answering. Your changes are still in this tab: save again (Ctrl+S) once it answers.";
    case "unconfirmed": return status === null ? `Not saved: the server didn't confirm saving ${file} (no answer). Check your connection. ${kept}` : `Not saved: the server didn't confirm saving ${file}${http}. ${kept} Reload once it answers again.`;
    default: return `Not saved: ${file}. ${kept}`;
  }
}

/**
 * What KiCad has written and what was sent. KiCad takes its "*" away once a file is in the editor's memory, whether it
 * reaches the server or not: a board above 64 MB was marked as saved for months and never sent. So "saved" is only what
 * the server confirmed of the file as KiCad last wrote it. `stamp`: the file's time and size, null when it can't be told.
 */
export class SaveLedger {
  private known = new Map<string, string | null>();
  constructor(private stamp: (path: string) => string | null) {}
  /** As the files are now: the document was changed, what is written from here on is a save. */
  mark(paths: string[]): void { for (const p of paths) this.known.set(p, this.stamp(p)); }
  /** A file goes to the server as it is now. */
  sending(path: string): void { this.known.set(path, this.stamp(path)); }
  /** Written after that, and nobody sent it. */
  written(path: string): boolean {
    const now = this.stamp(path);
    return now !== null && this.known.has(path) && this.known.get(path) !== now;
  }
}
