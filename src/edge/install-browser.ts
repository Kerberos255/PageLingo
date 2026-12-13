import { edgeChrome, edgeContext, listen } from "./platform";

// Dedicated computation workers have no extension API namespace.
if (edgeChrome?.runtime?.onMessage) {
  const runtime = Object.create(edgeChrome.runtime);
  Object.defineProperty(runtime, "onMessage", { value: { addListener: listen } });
  const facade = Object.create(edgeChrome);
  Object.defineProperty(facade, "runtime", { value: runtime });
  edgeContext.browser = facade;
  edgeContext.pageLingoEdge = true;
}
