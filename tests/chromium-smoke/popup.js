document.querySelector("#translate").addEventListener("click", async () => {
  const status = document.querySelector("#status");
  try {
    const target = new URL(location.href).searchParams.get("tab");
    const tabs = await chrome.tabs.query({ url: "http://127.0.0.1/*" });
    const pages = target ? tabs.filter(tab => tab.url === target) : tabs;
    if (pages.length !== 1 || pages[0].id === undefined) throw Error("Expected exactly one local test tab");
    const result = await chrome.tabs.sendMessage(pages[0].id, { to: "fixture" });
    if (!result || result.error) throw Error(result?.error ?? "No fixture response");
    status.textContent = JSON.stringify(result);
    status.dataset.outcome = "pass";
  } catch (error) {
    status.textContent = String(error);
    status.dataset.outcome = "fail";
  }
});
