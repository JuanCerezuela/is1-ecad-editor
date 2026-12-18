/**
 * "Report a problem" within what the proxy in front of the server lets through (its body limit,
 * GET /api/v1/info `limits.reportBytes`; today's production proxy: 128 KiB). The screenshot is
 * encoded smaller (WebP, else JPEG; lower quality, then smaller) until the report fits; if it still
 * doesn't, the report goes without it (and, last, with fewer log lines), and the caller tells the
 * user. No imports: the same file is the iS1 ECAD Editor's (scripts/is1-ecad/web/report-fit.ts, a
 * copy kept identical by web/src/reportFit.test.ts).
 */
export interface Screenshot {
  mime: string;
  base64: string;
}
/** An encoder: the screenshot in at most `maxBytes` bytes (decoded), or null. */
export type Encode = (shot: Screenshot, maxBytes: number) => Promise<Screenshot | null>;
export interface Fitted {
  body: Record<string, unknown>;
  /** What became of the screenshot. */
  screenshot: "none" | "kept" | "shrunk" | "dropped";
  /** Older log lines left out to fit. */
  logsTrimmed: boolean;
  /** Within the limit (false: even the smallest report is too large; sent anyway, the server or proxy answers). */
  fits: boolean;
  /** Sent again without logs and screenshot: the proxy's firewall refused the full report. */
  refused?: boolean;
}
/** Room left for what JSON.stringify and the request add. */
const MARGIN = 1024;
/** Below this a screenshot isn't worth sending. */
const MIN_SHOT = 6 * 1024;

export const jsonBytes = (v: unknown) => new TextEncoder().encode(JSON.stringify(v)).length;

function isShot(v: unknown): v is Screenshot {
  return !!v && typeof v === "object" && typeof (v as Screenshot).mime === "string" && typeof (v as Screenshot).base64 === "string" && !!(v as Screenshot).base64;
}

/** Halve the longest log list (keeping the newest lines). False when there's nothing left to cut. */
function trimLogs(body: Record<string, unknown>): boolean {
  const logs = body.logs;
  if (!logs || typeof logs !== "object" || Array.isArray(logs)) return false;
  const l = logs as Record<string, unknown>;
  let key = "";
  let n = 0;
  for (const k of ["console", "editor", "network", "errors"]) {
    const a = l[k];
    if (Array.isArray(a) && a.length > n) {
      key = k;
      n = a.length;
    }
  }
  if (!key) return false;
  const a = l[key] as unknown[];
  body.logs = { ...l, [key]: n === 1 ? [] : a.slice(a.length - Math.floor(n / 2)) };
  return true;
}

/** The report within `limit` bytes of JSON: the screenshot shrunk, else left out, else fewer log lines. */
export async function fitReport(body: Record<string, unknown>, limit: number, encode: Encode = shrinkScreenshot): Promise<Fitted> {
  const budget = Math.max(0, limit - MARGIN);
  const shot = isShot(body.screenshot) ? body.screenshot : null;
  if (jsonBytes(body) <= budget) return { body, screenshot: shot ? "kept" : "none", logsTrimmed: false, fits: true };
  const without: Record<string, unknown> = { ...body };
  delete without.screenshot;
  if (shot) {
    // The screenshot's base64 takes 4/3 of its bytes, plus its keys.
    const room = budget - jsonBytes(without) - jsonBytes({ screenshot: { mime: shot.mime, base64: "" } });
    const maxBytes = Math.floor((room * 3) / 4);
    if (maxBytes >= MIN_SHOT) {
      const small = await encode(shot, maxBytes).catch(() => null);
      if (small && isShot(small)) {
        const b = { ...without, screenshot: small };
        if (jsonBytes(b) <= budget) return { body: b, screenshot: "shrunk", logsTrimmed: false, fits: true };
      }
    }
  }
  let logsTrimmed = false;
  while (jsonBytes(without) > budget && trimLogs(without)) logsTrimmed = true;
  return { body: without, screenshot: shot ? "dropped" : "none", logsTrimmed, fits: jsonBytes(without) <= budget };
}

/** A log value with nothing in it, of the same type (lists, texts such as the load trace, objects). */
const emptied = (v: unknown) => (Array.isArray(v) ? [] : typeof v === "string" ? "" : v && typeof v === "object" ? {} : v);

/**
 * The report the proxy's firewall refused (today's production proxy scores the request body: log
 * lines with file paths or words like "file(s)" add up to a 403): the same report with no
 * screenshot and no log lines, sent once more; the user is told what was left out.
 */
export function withoutLogs(f: Fitted): Fitted {
  const body: Record<string, unknown> = { ...f.body };
  delete body.screenshot;
  const logs = body.logs;
  if (logs && typeof logs === "object" && !Array.isArray(logs)) body.logs = Object.fromEntries(Object.entries(logs as Record<string, unknown>).map(([k, v]) => [k, k === "errorEventIds" ? v : emptied(v)]));
  else if (Array.isArray(logs)) body.logs = [];
  return { body, screenshot: f.screenshot === "none" ? "none" : "dropped", logsTrimmed: true, fits: true, refused: true };
}

/** A refusal by the proxy in front of the server, not by the server: no JSON error from the server. */
export const proxyRefused = (status: number, serverMessage: unknown) => status === 403 && !(typeof serverMessage === "string" && serverMessage);

/** What to tell the user about a report that was sent changed (null: nothing to say). */
export function fitNotice(f: Fitted): string | null {
  if (f.refused) return `The server's firewall refused the report's logs: it was sent without them${f.screenshot === "dropped" ? " and without the screenshot" : ""}.`;
  if (f.screenshot === "dropped") return `The screenshot was too large for this server: the report was sent without it${f.logsTrimmed ? " and with only the newest log lines" : ""}.`;
  if (f.logsTrimmed) return "The report was too large for this server: it was sent with only the newest log lines.";
  return null;
}

function base64Of(bytes: Uint8Array): string {
  let s = "";
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

/** In the browser: the screenshot re-encoded (WebP, else JPEG), lower quality, then smaller, within maxBytes. */
export async function shrinkScreenshot(shot: Screenshot, maxBytes: number): Promise<Screenshot | null> {
  if (typeof document === "undefined" || typeof createImageBitmap !== "function") return null;
  const bin = atob(shot.base64);
  const raw = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) raw[i] = bin.charCodeAt(i);
  const bmp = await createImageBitmap(new Blob([raw], { type: shot.mime }));
  try {
    for (const scale of [1, 0.75, 0.5, 0.35, 0.25, 0.18, 0.12]) {
      const canvas = document.createElement("canvas");
      canvas.width = Math.max(1, Math.round(bmp.width * scale));
      canvas.height = Math.max(1, Math.round(bmp.height * scale));
      const g = canvas.getContext("2d");
      if (!g) return null;
      g.fillStyle = "#ffffff";
      g.fillRect(0, 0, canvas.width, canvas.height);
      g.drawImage(bmp, 0, 0, canvas.width, canvas.height);
      for (const quality of [0.7, 0.5, 0.35]) {
        for (const type of ["image/webp", "image/jpeg"]) {
          const blob = await new Promise<Blob | null>((ok) => canvas.toBlob(ok, type, quality));
          if (!blob || blob.type !== type) continue;
          if (blob.size <= maxBytes) return { mime: blob.type, base64: base64Of(new Uint8Array(await blob.arrayBuffer())) };
          break; // WebP encoded but too large: JPEG at this quality won't be much smaller
        }
      }
    }
    return null;
  } finally {
    bmp.close();
  }
}
