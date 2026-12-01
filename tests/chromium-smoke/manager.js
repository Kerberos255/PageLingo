let creating;
async function ensureOffscreen() {
  const url = chrome.runtime.getURL("offscreen.html");
  if ((await chrome.runtime.getContexts({ contextTypes: ["OFFSCREEN_DOCUMENT"], documentUrls: [url] })).length) return;
  creating ??= chrome.offscreen.createDocument({
    url: "offscreen.html",
    reasons: ["WORKERS"],
    justification: "Translate the local fixture in the bundled Bergamot worker.",
  }).finally(() => { creating = undefined; });
  await creating;
}

chrome.runtime.onMessage.addListener((message, sender, reply) => {
  if (sender.id !== chrome.runtime.id || message.to !== "manager" ||
      !sender.tab?.url?.startsWith("http://127.0.0.1:")) return;
  ensureOffscreen()
    .then(() => chrome.runtime.sendMessage({ ...message, to: "offscreen", fixtureOrigin: new URL(sender.tab.url).origin }))
    .then(reply, error => reply({ error: String(error) }));
  return true;
});
