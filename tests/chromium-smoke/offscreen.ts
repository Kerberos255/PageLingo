import { BergamotClient } from "../../src/providers/bergamot/bergamot-client";
import { getModelPair } from "../../src/providers/bergamot/model-manifest";
import { isModelPairCached } from "../../src/providers/bergamot/model-cache";

// In this smoke package, reuse the production translation client and its original
// dedicated Worker; only the Chromium-specific message transport is local to the test.
declare const chrome: {
  runtime: {
    id: string;
    onMessage: {
      addListener(listener: (
        message: { to: string; htmls: string[]; fixtureOrigin: string },
        sender: { id?: string },
        reply: (response: unknown) => void,
      ) => true | undefined): void;
    };
  };
};
const scope = globalThis as unknown as { browser?: typeof chrome };
scope.browser ??= chrome;
const client = new BergamotClient();
const model = getModelPair("en", "zh-Hans")!;
chrome.runtime.onMessage.addListener((message, sender, reply) => {
  if (sender.id !== chrome.runtime.id || message.to !== "offscreen") return;
  (async () => {
    const fixtureOrigin = new URL(message.fixtureOrigin);
    if (fixtureOrigin.protocol !== "http:" || fixtureOrigin.hostname !== "127.0.0.1") throw Error("Expected loopback fixture");
    const pair = {
      ...model,
      assets: model.assets.map(asset => ({
        ...asset, url: new URL(`/models/${asset.type}.zst`, fixtureOrigin).href,
      })),
    };
    const route = {
      key: pair.key, kind: "direct" as const, sourceLanguage: "en",
      targetLanguage: "zh-Hans", models: [pair],
    };
    const cachedBefore = await isModelPairCached(pair);
    const outputs = await client.translateHtmlBatch(message.htmls, route, { bypassCache: true, noCache: true });
    if (outputs.every((output, i) => output === message.htmls[i])) {
      const single = await client.translateHtml(message.htmls[0]!, route, { bypassCache: true, noCache: true });
      throw Error("Batch returned only source text; single result: " + single);
    }
    return {
      outputs, cachedBefore, cachedAfter: await isModelPairCached(pair),
      engine: client.performanceStats(), modelVersion: pair.version,
    };
  })().then(reply, error => reply({ error: String(error) }));
  return true;
});
