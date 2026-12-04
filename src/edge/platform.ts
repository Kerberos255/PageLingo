export type Listener = (message: any, sender: browser.runtime.MessageSender) => unknown;
export const edgeChrome = (globalThis as typeof globalThis & { chrome: any }).chrome;
export const edgeContext = globalThis as typeof globalThis & {
  browser: any;
  pageLingoEdge?: boolean;
};

export function listen(listener: Listener): void {
  edgeChrome.runtime.onMessage.addListener((message: unknown, sender: browser.runtime.MessageSender, respond: (response: unknown) => void) => {
    const result = listener(message, sender);
    if (result instanceof Promise) {
      void result.then(respond, (error: unknown) => respond({ ok: false, error: error instanceof Error ? error.message : String(error) }));
      return true;
    }
    if (result !== undefined) respond(result);
    return undefined;
  });
}

export const WORKER_URL = "edge-background.js";
export const OFFSCREEN_URL = "edge-offscreen.html";
export const INTERNAL = "pagelingo-edge-internal";

export function errorResponse(error: unknown): { ok: false; error: string } {
  return { ok: false, error: error instanceof Error ? error.message : String(error) };
}
