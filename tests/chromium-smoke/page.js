chrome.runtime.onMessage.addListener((message, sender, reply) => {
  if (sender.url !== chrome.runtime.getURL("popup.html") && !sender.url?.startsWith(chrome.runtime.getURL("popup.html?"))) return;
  if (message.to !== "fixture") return;
  (async () => {
    const paragraphs = [...document.querySelectorAll("[data-translate]")];
    const response = await chrome.runtime.sendMessage({
      to: "manager", htmls: paragraphs.map(paragraph => paragraph.innerHTML),
    });
    if (!response || response.error) throw Error(response?.error ?? "Translation did not return a result");
    response.outputs.forEach((output, i) => { paragraphs[i].innerHTML = output; });
    return response;
  })().then(reply, error => reply({ error: String(error) }));
  return true;
});
