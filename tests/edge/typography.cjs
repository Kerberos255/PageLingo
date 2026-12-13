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
  const parts = /^\/(edge|firefox)\/([\w-]+\.(?:html|css)|icons\/pagelingo\.png|icons\/[\w-]+\.svg)$/.exec(request.url);
  if (!parts) return response.writeHead(404).end();
  const [, browser, file] = parts;
  const html = file.endsWith(".html");
  try {
    if (file.endsWith(".png")) {
      response.writeHead(200, { "Content-Type": "image/png" }).end(await fs.readFile(path.join(builds[browser], file)));
      return;
    }
    if (file.endsWith(".svg")) {
      response.writeHead(200, { "Content-Type": "image/svg+xml; charset=utf-8" }).end(await fs.readFile(path.join(builds[browser], file)));
      return;
    }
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
    if (kind === "edge") {
      for (const width of [1280, 900, 390]) {
        await page.setViewportSize({ width, height: 850 });
        const response = await page.goto("http://127.0.0.1:" + server.address().port + "/edge/settings.html");
        assert.equal(response.status(), 200);
        const view = await page.evaluate(() => {
          document.querySelectorAll(".settings-page").forEach(el => el.classList.toggle("active", el.id === "engine"));
          document.querySelectorAll(".nav-item").forEach(el => el.classList.toggle("active", el.dataset.settingsPage === "engine"));
          const row = document.querySelector(".active-engine-row");
          const label = row.querySelector(".active-engine-copy");
          const description = label.querySelector("small");
          const control = row.querySelector("select");
          const option = document.createElement("option");
          option.textContent = "PageLingo 本地翻译";
          control.append(option);
          const button = row.querySelector("#edge-revoke-consent");
          button.hidden = false;
          const l = label.getBoundingClientRect();
          const c = control.getBoundingClientRect();
          return {
            lineBreaks: description.querySelectorAll("br").length,
            selectFont: getComputedStyle(control).fontSize,
            layoutIsSideBySide: c.left >= l.right,
            layoutIsStacked: c.top >= l.bottom,
            rowFits: row.scrollWidth <= row.clientWidth + 1,
          };
        });
        assert.equal(view.lineBreaks, 1, "Split local and remote engine instructions");
        assert.equal(view.selectFont, "14px");
        assert(view.rowFits, width + "px row overflows");
        assert(width > 680 ? view.layoutIsSideBySide : view.layoutIsStacked, width + "px engine controls layout");
        await page.screenshot({ path: path.join(evidence, "type-edge-engine-" + width + ".png") });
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
