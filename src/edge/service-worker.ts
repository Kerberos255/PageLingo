import "./install-browser";
import { initializeEdgeServiceWorkerControls, refreshEdgePageContextMenu } from "../shared/browser-controls";
import { resolveContentFeatureScript } from "../shared/content-feature-scripts";
import { edgeChrome, errorResponse, INTERNAL, listen, OFFSCREEN_URL } from "./platform";

let creating: Promise<void> | undefined;

async function ensureOffscreen(): Promise<void> {
  if (creating) return creating;
  creating = (async () => {
    const documentUrls = [edgeChrome.runtime.getURL(OFFSCREEN_URL)];
    if ((await edgeChrome.runtime.getContexts({ contextTypes: ["OFFSCREEN_DOCUMENT"], documentUrls })).length > 0) return;
    await edgeChrome.offscreen.createDocument({
      url: OFFSCREEN_URL,
      reasons: ["DOM_PARSER", "WORKERS", "BLOBS"],
      justification: "Parse documents and run bundled local translation and OCR workers without sending page content to a service.",
    });
  })().finally(() => { creating = undefined; });
  return creating;
}

async function send(operation: string, rest: object): Promise<any> {
  await ensureOffscreen();
  const response = await edgeChrome.runtime.sendMessage({ bridge: INTERNAL, target: "offscreen", operation, ...rest });
  if (!response?.ok) throw new Error(response?.error || "PageLingo backend did not respond");
  return response.value;
}

async function dispatch(event: string, payload?: unknown): Promise<void> {
  // No hidden document on ordinary browser startup unless a translation is used
  // or a scheduled update actually needs the model catalog.
  if (event === "engine-settings") {
    const documentUrls = [edgeChrome.runtime.getURL(OFFSCREEN_URL)];
    if (!(await edgeChrome.runtime.getContexts({ contextTypes: ["OFFSCREEN_DOCUMENT"], documentUrls })).length) return;
  }
  await send("event", { event, payload }).catch((error) => console.warn("[PageLingo]", errorResponse(error).error));
}

async function browserOperation(operation: string, args: any[]): Promise<unknown> {
  switch (operation) {
    case "local.get": return edgeChrome.storage.local.get(args[0]);
    case "local.set": return edgeChrome.storage.local.set(args[0]);
    case "local.remove": return edgeChrome.storage.local.remove(args[0]);
    case "session.get": return edgeChrome.storage.session.get(args[0]);
    case "session.set": return edgeChrome.storage.session.set(args[0]);
    case "session.remove": return edgeChrome.storage.session.remove(args[0]);
    case "tabs.sendMessage": return edgeChrome.tabs.sendMessage(args[0], args[1], args[2]);
    case "permissions.contains": return edgeChrome.permissions.contains(args[0]);
    default: throw new Error("Unexpected PageLingo background operation");
  }
}

initializeEdgeServiceWorkerControls(dispatch);
listen((message, sender) => {
  if (sender.id !== edgeChrome.runtime.id) return;
  if (message?.bridge === INTERNAL) {
    if (message.target !== "worker" || sender.tab || sender.url !== edgeChrome.runtime.getURL(OFFSCREEN_URL)) return;
    if (!Array.isArray(message.args)) return;
    return browserOperation(message.operation, message.args).then((value) => ({ ok: true, value }));
  }
  if (typeof message?.type !== "string") return;
  if (message.type === "edge-page-menu-state-changed") {
    if (sender.frameId !== 0 || sender.tab?.id === undefined) return;
    return refreshEdgePageContextMenu().then(() => ({ ok: true }));
  }
  if (message.type === "ensure-content-script") {
    const file = resolveContentFeatureScript(message.feature);
    const tabId = sender.tab?.id;
    if (!file || tabId === undefined) return Promise.resolve({ ok: false, error: "无效的内容脚本请求" });
    return edgeChrome.scripting.executeScript({
      target: { tabId, frameIds: [sender.frameId ?? 0] },
      files: [file],
    }).then(() => ({ ok: true }), errorResponse);
  }
  return send("message", { payload: message, sender }).catch(errorResponse);
});
