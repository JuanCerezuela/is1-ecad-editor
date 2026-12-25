/// <reference lib="webworker" />
/** iS1: layout-of.ts, off the page's main thread. */
import { fileToLayoutDoc } from "@pcbjam/shared";
import type { LayoutAnswer } from "./is1-layout-of";

declare const self: DedicatedWorkerGlobalScope;

self.onmessage = (e: MessageEvent<Uint8Array>) => {
  let answer: LayoutAnswer;
  try {
    answer = { layout: fileToLayoutDoc(new TextDecoder().decode(e.data)) };
  } catch (error) {
    answer = { error: String(error) };
  }
  self.postMessage(answer);
};
