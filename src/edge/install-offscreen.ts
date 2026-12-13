import { edgeChrome, edgeContext, INTERNAL } from "./platform";

async function call(operation: string, args: unknown[]): Promise<unknown> {
  const response = await edgeChrome.runtime.sendMessage({ bridge: INTERNAL, target: "worker", operation, args });
  if (!response?.ok) throw new Error(response?.error || "PageLingo backend disconnected");
  return response.value;
}

const storageArea = (area: "local" | "session") => ({
  get: (keys: unknown) => call(area + ".get", [keys]),
  set: (items: unknown) => call(area + ".set", [items]),
  remove: (keys: unknown) => call(area + ".remove", [keys]),
});

edgeContext.browser = {
  runtime: edgeChrome.runtime,
  storage: { local: storageArea("local"), session: storageArea("session") },
  tabs: { sendMessage: (...args: unknown[]) => call("tabs.sendMessage", args) },
  permissions: { contains: (spec: unknown) => call("permissions.contains", [spec]) },
};
edgeContext.pageLingoEdge = true;
