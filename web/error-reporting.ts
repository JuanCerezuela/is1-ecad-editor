// iS1 ECAD Editor: error reports go to the iS1 PDM server that serves the editor, and nowhere
// else (PCBJam's module sent them to Better Stack through the Sentry SDK). The server's
// Administration console shows them. Copied over web/standalone/src/lib/error-reporting.ts by
// scripts/is1-ecad/rebrand.py; same exports as PCBJam's module.
//
// What is kept from PCBJam's module: window `error` and `unhandledrejection` handlers (the
// errors that kill sessions are wasm traps escaping emscripten's DOM handlers), at most 20
// events a session, one event per dead wasm instance (later traps counted as its cascade),
// credentials scrubbed from messages, stacks and the page address, and the ids of the sent
// events for a problem report. Workers' errors are not seen (separate realms), as before.
//
//   POST ${API_BASE_URL}/api/client-errors   (credentials: same-origin)
//   { events: [{ id, at, type, message, stack?, terminal?, cascade?, url, release, app?,
//                breadcrumbs?: [{ at, kind: "click" | "route" | "fetch", label?, path?,
//                                 method?, status? }] }] }

import { API_BASE_URL, APP_GIT_SHA, APP_TAG, HAS_BACKEND } from "./config";
import { parseToolParam, toolForFile } from "@pcbjam/shared";
import { isTerminalSerializedError } from "@/wasm/terminal-error";
import { hostError } from "./host-bridge";

/** Reports per session: a crash loop must not become a thousand events. */
const MAX_EVENTS_PER_SESSION = 20;
const BATCH_MS = 2000;
const MAX_BREADCRUMBS = 30;
const MAX_MESSAGE = 2000;
const MAX_STACK = 8000;

export const RELEASE = `is1-ecad@${APP_TAG ?? "dev"}+${APP_GIT_SHA?.slice(0, 7) ?? "local"}`;
const ENDPOINT = `${API_BASE_URL}/api/client-errors`;

/** Query params whose values are credentials. */
const SECRET_PARAM = /([?&](?:token|apiKey|api_key|access_token|key|secret|sig|signature|password)=)[^&\s"']+/gi;
const BEARER = /(Bearer\s+)[A-Za-z0-9._-]+/gi;

/** Scrub credentials from free text (also used by the problem-report logs). */
export function redact(text: string): string {
  return text.replace(SECRET_PARAM, "$1[redacted]").replace(BEARER, "$1[redacted]");
}

type Breadcrumb = { at: number; kind: "click" | "route" | "fetch"; label?: string; path?: string; method?: string; status?: number };
type ClientError = {
  id: string; at: number; type: string; message: string; stack?: string; terminal?: boolean;
  cascade?: number; url: string; release: string; app?: string; breadcrumbs?: Breadcrumb[];
};

let sent = 0;
/** Set once a terminal wasm error is reported: the module is wedged, and every later DOM event
 *  re-enters dead wasm and throws again (one incident, many identical errors). */
let wasmDead = false;
let cascade = 0;
const sentEventIds: string[] = [];
const crumbs: Breadcrumb[] = [];
let queue: ClientError[] = [];
let timer: ReturnType<typeof setTimeout> | null = null;
let started = false;
const nativeFetch: typeof fetch | null = typeof fetch === "function" ? fetch.bind(globalThis) : null;

/** Ids of the events sent this session, so a problem report can point at them. */
export function errorEventIds(): string[] {
  return [...sentEventIds];
}

function newId(): string {
  try {
    return crypto.randomUUID();
  } catch {
    return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
  }
}

/** Where the page is: /<scope>/projects/<project>/<file path> (the tool from the file, or ?tool=),
 *  or …/<project>/-/<tool> for a tool without a file (App.tsx's routes). The router has no
 *  basename: under /is1-ecad/ the base's segment is the scope ("is1-ecad"), as for currentScope(). */
export function currentRoute(): { scope?: string; project?: string; app?: string; file?: string } {
  const m = /^\/([^/]+)\/projects\/([^/]+)(?:\/(.*))?$/.exec(location.pathname);
  if (!m) return {};
  const dec = (s: string) => { try { return decodeURIComponent(s); } catch { return s; } };
  const out: { scope?: string; project?: string; app?: string; file?: string } = { scope: dec(m[1]!), project: dec(m[2]!) };
  const splat = m[3] ?? "";
  if (splat.startsWith("-/")) out.app = splat.slice(2).replace(/\/.*$/, "");
  else if (splat) {
    out.file = dec(splat);
    out.app = parseToolParam(new URLSearchParams(location.search).get("tool")) ?? toolForFile(out.file) ?? undefined;
  }
  return out;
}

/** The page's address without its query and hash (they may carry credentials or names). */
function pageUrl(): string {
  return redact(location.origin + location.pathname);
}

function crumb(c: Omit<Breadcrumb, "at">): void {
  if (crumbs.length >= MAX_BREADCRUMBS) crumbs.shift();
  crumbs.push({ at: Date.now(), ...c });
}

/** Batches of at most this many bytes: the proxy in front of the PDM may refuse larger JSON bodies (128 KiB). */
export const BATCH_BYTES = 96 * 1024;
/** The events as JSON bodies, each under BATCH_BYTES (an event alone is far smaller: message and stack are capped). */
export function batches(events: unknown[], max = BATCH_BYTES): string[] {
  const out: string[] = [];
  let cur: unknown[] = [];
  for (const e of events) {
    if (cur.length && JSON.stringify({ events: [...cur, e] }).length > max) {
      out.push(JSON.stringify({ events: cur }));
      cur = [];
    }
    cur.push(e);
  }
  if (cur.length) out.push(JSON.stringify({ events: cur }));
  return out;
}

function flush(beacon = false): void {
  if (timer) { clearTimeout(timer); timer = null; }
  if (!queue.length) return;
  const bodies = batches(queue);
  queue = [];
  for (const body of bodies) {
    try {
      if (beacon && navigator.sendBeacon?.(ENDPOINT, new Blob([body], { type: "application/json" }))) continue;
      void nativeFetch?.(ENDPOINT, {
        method: "POST",
        body,
        keepalive: body.length < 60_000,
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
      }).catch(() => {});
    } catch {
      /* reporting never breaks the editor */
    }
  }
}

function report(type: string, message: string, stack: string | undefined): void {
  if (/^ResizeObserver loop/.test(message)) return; // the browser's own benign notice
  const terminal = isTerminalSerializedError(type, message);
  // One wedge, one event. Later traps are the same corpse being kicked.
  if (terminal && wasmDead) { cascade++; return; }
  if (terminal) {
    wasmDead = true;
    hostError(redact(message)); // the PDM page offers a reload (lib/host-bridge.ts)
  }
  if (sent >= MAX_EVENTS_PER_SESSION) return;
  const event: ClientError = {
    id: newId(),
    at: Date.now(),
    type: type || "Error",
    message: redact(message).slice(0, MAX_MESSAGE),
    url: pageUrl(),
    release: RELEASE,
  };
  if (stack) event.stack = redact(stack).slice(0, MAX_STACK);
  if (terminal) event.terminal = true;
  if (cascade > 0) event.cascade = cascade;
  const { app } = currentRoute();
  if (app) event.app = app;
  if (crumbs.length) event.breadcrumbs = [...crumbs];
  sent++;
  sentEventIds.push(event.id);
  queue.push(event);
  timer ??= setTimeout(() => flush(), BATCH_MS);
}

function fromValue(value: unknown, fallback: string): { type: string; message: string; stack?: string } {
  if (value instanceof Error) return { type: value.name, message: value.message || fallback, stack: value.stack };
  if (typeof value === "string") return { type: "Error", message: value };
  try {
    return { type: "Error", message: JSON.stringify(value) ?? fallback };
  } catch {
    return { type: "Error", message: fallback };
  }
}

function label(el: Element): string {
  const text = el.getAttribute("aria-label") || el.getAttribute("title") || el.textContent || "";
  return redact(text.replace(/\s+/g, " ").trim()).slice(0, 60);
}

function requestPath(input: RequestInfo | URL): string {
  try {
    const url = new URL(input instanceof Request ? input.url : String(input), location.href);
    return redact(url.origin === location.origin ? url.pathname : url.origin + url.pathname);
  } catch {
    return "";
  }
}

/**
 * Start error reporting. Idempotent; a no-op without a backend (there is always one in iS1 PDM)
 * and in dev/e2e builds (VITE_ALLOW_USER_OVERRIDE=1), as PCBJam's module was.
 */
export function initErrorReporting(): void {
  if (started || typeof window === "undefined" || !HAS_BACKEND) return;
  if (import.meta.env.VITE_ALLOW_USER_OVERRIDE === "1") return;
  started = true;

  window.addEventListener("error", (e: ErrorEvent) => {
    const v = fromValue(e.error ?? e.message, e.message || "Script error");
    report(v.type, v.message, v.stack);
  });
  window.addEventListener("unhandledrejection", (e: PromiseRejectionEvent) => {
    const v = fromValue(e.reason, "Unhandled promise rejection");
    report(v.type, v.message, v.stack);
  });
  window.addEventListener("pagehide", () => flush(true));

  // Breadcrumbs: what the person did just before (buttons and menus by their label, route
  // changes, failed requests by method, path and status). No console, no request bodies.
  document.addEventListener(
    "click",
    (e) => {
      const el = (e.target as Element | null)?.closest?.('button, a, [role="button"], [role="menuitem"], [role="tab"], [role="option"]');
      if (el) crumb({ kind: "click", label: label(el) });
    },
    { capture: true, passive: true },
  );
  const route = () => crumb({ kind: "route", path: redact(location.pathname) });
  for (const name of ["pushState", "replaceState"] as const) {
    const original = history[name].bind(history);
    history[name] = (...args: Parameters<History["pushState"]>) => {
      const before = location.pathname;
      original(...args);
      if (location.pathname !== before) route();
    };
  }
  window.addEventListener("popstate", route);
  if (nativeFetch) {
    window.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
      const method = (init?.method ?? (input instanceof Request ? input.method : "GET")).toUpperCase();
      try {
        const response = await nativeFetch(input, init);
        if (!response.ok) crumb({ kind: "fetch", method, path: requestPath(input), status: response.status });
        return response;
      } catch (error) {
        crumb({ kind: "fetch", method, path: requestPath(input), status: 0 });
        throw error;
      }
    };
  }
}
