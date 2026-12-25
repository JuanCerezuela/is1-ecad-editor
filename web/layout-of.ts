// iS1 ECAD Editor: a large board's file without its items (its header, layers, setup), found by a worker: reading 85 MB for it held the page for 0.4 s
// (B-206). Copied to web/standalone/src/wasm/collab/is1-layout-of.ts by scripts/is1-ecad/rebrand.py.
import type { KicadDoc } from "@pcbjam/shared";

/** A worker that says nothing: the page reads the file itself, as before. */
const PATIENCE_MS = 15_000;
export type LayoutAnswer = { layout: KicadDoc } | { error: string };

/** `bytes`: a copy of the file, which goes to the worker. `here`: the same on the page. */
export async function layoutOf(bytes: () => unknown, here: () => KicadDoc, ask: (b: Uint8Array) => Promise<KicadDoc> = inWorker): Promise<KicadDoc> {
  const b = bytes();
  if (!(b instanceof Uint8Array)) return here();
  try {
    return await ask(b);
  } catch (e) {
    console.warn("[collab] the worker for the board's header:", e);
    return here();
  }
}

async function inWorker(bytes: Uint8Array): Promise<KicadDoc> {
  // Inline (a blob URL), as is1-about-file.ts has its own.
  const { default: LayoutWorker } = await import("./is1-layout-of.worker?worker&inline");
  const worker = new LayoutWorker();
  let late: ReturnType<typeof setTimeout> | undefined;
  try {
    return await new Promise((done, failed) => {
      late = setTimeout(() => failed(new Error("no answer")), PATIENCE_MS);
      worker.onerror = (e: ErrorEvent) => failed(new Error(e.message || "failed"));
      worker.onmessage = (e: MessageEvent<LayoutAnswer>) => ("error" in e.data ? failed(new Error(e.data.error)) : done(e.data.layout));
      const own = bytes.byteOffset === 0 && bytes.byteLength === bytes.buffer.byteLength && bytes.buffer instanceof ArrayBuffer;
      if (own) worker.postMessage(bytes, [bytes.buffer as ArrayBuffer]);
      else worker.postMessage(bytes.slice());
    });
  } finally {
    clearTimeout(late);
    worker.terminate();
  }
}
