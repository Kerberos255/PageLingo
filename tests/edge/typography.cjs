const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const http = require("node:http");
const path = require("node:path");
const { chromium, firefox } = require(process.env.PLAYWRIGHT_PATH || "playwright");

const builds = { edge: process.argv[2], firefox: process.argv[3] };
const evidence = path.resolve("artifacts/edge-evidence");
const selectors = {
  popup: ["body", "h1", "#settings", "#tab-page", "#active-engine", "#translate"],
  settings: ["body", "#languages h2", "#languages .section-heading p",
    "#languages .setting-copy strong", "#languages .setting-copy span",
    "#language-pack-select", "#download-language-pack", "#language-pack-list .empty-state"],
};

// Render shipped HTML and CSS without running extension scripts on the fixture origin.
const server = http.createServer(async (request, response) => {
  const parts = /^\/(edge|firefox)\/([\w-]+\.(?:html|css))$/.exec(request.url);
  if (!parts) return response.writeHead(404).end();
  const [, browser, file] = parts;
  const html = file.endsWith(".html");
  try {
    const content = await fs.readFile(path.join(builds[browser], file), "utf8");
    response.writeHead(200, { "Content-Type": (html ? "text/html" : "text/css") + "; charset=utf-8" })
      .end(html ? content.replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, "") : content);
  } catch {
    response.writeHead(404).end();
  }
});

async function capture(kind, browser) {
  try {
    const page = await browser.newPage({ viewport: { width: 1280, height: 850 }, deviceScaleFactor: 1 });
    const metrics = {};
    for (const [view, sample] of Object.entries(selectors)) {
      const response = await page.goto("http://127.0.0.1:" + server.address().port + "/" + kind + "/" + view + ".html");
      assert.equal(response.status(), 200);
      if (view === "settings") {
        await page.evaluate(() => {
          document.querySelectorAll(".settings-page").forEach(el => el.classList.toggle("active", el.id === "languages"));
          document.querySelectorAll(".nav-item").forEach(el => el.classList.toggle("active", el.dataset.settingsPage === "languages"));
        });
      }
      await page.evaluate(() => document.fonts.ready.then(() => undefined));
      metrics[view] = await page.evaluate((sample) => Object.fromEntries(sample.map(selector => {
        const node = document.querySelector(selector);
        if (!node || !node.getClientRects().length) throw Error("Missing visible sample: " + selector);
        const style = getComputedStyle(node);
        return [selector, { size: style.fontSize, family: style.fontFamily, lineHeight: style.lineHeight }];
      })), sample);
      await page.screenshot({ path: path.join(evidence, "type-" + kind + "-" + view + ".png") });
      if (kind === "edge") {
        const content = await page.locator(view === "popup" ? "body" : "#languages").textContent();
        assert.doesNotMatch(content, /(?:Firefox|Edge) (?:本地翻译|翻译语言包)/);
        assert.match(content, view === "popup" ? /PageLingo 本地翻译/ : /PageLingo 可在本机离线翻译/);
      }
    }
    return metrics;
  } finally {
    await browser.close();
  }
}

(async () => {
  await fs.mkdir(evidence, { recursive: true });
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  try {
    const edge = await capture("edge", await chromium.launch({ channel: "msedge", args: ["--no-sandbox"] }));
    const ff = await capture("firefox", await firefox.launch());
    await fs.writeFile(path.join(evidence, "typography.json"), JSON.stringify({ edge, firefox: ff }, null, 2));
    // Family serialization and platform fallback can differ across browsers.
    for (const [view, sample] of Object.entries(selectors))
      for (const selector of sample)
        assert.equal(edge[view][selector].size, ff[view][selector].size, view + " " + selector);
  } finally {
    server.close();
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
