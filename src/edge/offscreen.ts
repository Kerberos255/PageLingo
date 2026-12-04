import "./install-offscreen";
import { handleBackendEvent, handleBackendMessage } from "../background";
import { edgeChrome, INTERNAL, listen, WORKER_URL } from "./platform";

listen((request, sender) => {
  if (sender.id !== edgeChrome.runtime.id || sender.tab || request?.bridge !== INTERNAL || request.target !== "offscreen") return;
  if (sender.url && sender.url !== edgeChrome.runtime.getURL(WORKER_URL)) return;
  if (request.operation === "event") return handleBackendEvent(request.event, request.payload).then(() => ({ ok: true }));
  if (request.operation === "message") return handleBackendMessage(request.payload, request.sender).then((value) => ({ ok: true, value }));
  return undefined;
});
