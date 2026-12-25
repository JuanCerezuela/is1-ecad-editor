// iS1 ECAD Editor: usage goes to the iS1 PDM server that serves the editor, and nowhere else
// (PCBJam's module loaded Plausible). One "open" when the editor is ready (or gives up waiting)
// and one "close" when the page goes away; nothing else is tracked. Copied over
// web/standalone/src/lib/analytics.ts by scripts/is1-ecad/rebrand.py; same export.
//
//   POST ${API_BASE_URL}/api/usage   (credentials: same-origin)
//   { event: "open", session, at, release, app?, project?, load_ms?,
//     browser: { ua, memory?, cores?, webgl? } }
//   { event: "close", session, at, release, duration_ms }

import { API_BASE_URL, HAS_BACKEND } from "./config";
import { RELEASE, currentRoute } from "./error-reporting";

const ENDPOINT = `${API_BASE_URL}/api/usage`;
/** The editor's load trace marks `lt:ui:ready` when it can be used (wasm/load-trace.ts). */
const READY_MARK = "lt:ui:ready";
const READY_WAIT_MS = 120_000;
let started = false;

function send(body: object, beacon: boolean): void {
  const text = JSON.stringify(body);
  try {
    if (beacon && navigator.sendBeacon?.(ENDPOINT, new Blob([text], { type: "application/json" }))) return;
    void fetch(ENDPOINT, {
      method: "POST",
      body: text,
      keepalive: true,
      credentials: "same-origin",
      headers: { "Content-Type": "application/json" },
    }).catch(() => {});
  } catch {
    /* never breaks the editor */
  }
}

function webglRenderer(): string | undefined {
  try {
    const gl = document.createElement("canvas").getContext("webgl");
    if (!gl) return undefined;
    const info = gl.getExtension("WEBGL_debug_renderer_info");
    const renderer = String(gl.getParameter(info ? info.UNMASKED_RENDERER_WEBGL : gl.RENDERER));
    gl.getExtension("WEBGL_lose_context")?.loseContext();
    return renderer.slice(0, 200);
  } catch {
    return undefined;
  }
}

export function initAnalytics(): void {
  if (started || typeof window === "undefined" || !HAS_BACKEND) return;
  if (import.meta.env.VITE_ALLOW_USER_OVERRIDE === "1") return;
  started = true;
  let session: string;
  try {
    session = crypto.randomUUID();
  } catch {
    session = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
  }
  const openedAt = performance.now();
  let opened = false;
  let observer: PerformanceObserver | null = null;
  let waiting: ReturnType<typeof setTimeout> | null = null;

  const open = (loadMs: number | undefined, beacon: boolean) => {
    if (opened) return;
    opened = true;
    observer?.disconnect();
    if (waiting) clearTimeout(waiting);
    const nav = navigator as Navigator & { deviceMemory?: number };
    const { app, project } = currentRoute();
    send(
      {
        event: "open",
        session,
        at: Date.now(),
        release: RELEASE,
        ...(app ? { app } : {}),
        ...(project ? { project } : {}),
        ...(loadMs !== undefined ? { load_ms: Math.round(loadMs) } : {}),
        browser: {
          ua: navigator.userAgent,
          ...(nav.deviceMemory ? { memory: nav.deviceMemory } : {}),
          ...(navigator.hardwareConcurrency ? { cores: navigator.hardwareConcurrency } : {}),
          ...(beacon ? {} : { webgl: webglRenderer() }),
        },
      },
      beacon,
    );
  };

  // load_ms: the time from the page's start to the editor's ready mark.
  const ready = () => performance.getEntriesByName(READY_MARK, "mark")[0];
  if (ready()) open(ready()!.startTime, false);
  else {
    try {
      observer = new PerformanceObserver(() => {
        const mark = ready();
        if (mark) open(mark.startTime, false);
      });
      observer.observe({ type: "mark", buffered: true });
    } catch {
      /* no PerformanceObserver: the timeout below sends it */
    }
    waiting = setTimeout(() => open(undefined, false), READY_WAIT_MS);
  }

  let closed = false;
  window.addEventListener("pagehide", () => {
    if (closed) return;
    closed = true;
    open(undefined, true);
    send({ event: "close", session, at: Date.now(), release: RELEASE, duration_ms: Math.round(performance.now() - openedAt) }, true);
  });
}
