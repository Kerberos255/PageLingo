const assert = require("node:assert/strict");
const http = require("node:http");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const { chromium } = require(process.env.PLAYWRIGHT_PATH || "playwright");

const root = path.resolve(__dirname, "../..");
const output = path.join(root, "artifacts/chromium-smoke");
fs.mkdirSync(output, { recursive: true });
const temp = fs.mkdtempSync(path.join(os.tmpdir(), "pagelingo-chromium-"));
const ext = path.join(temp, "extension");
const profile = path.join(temp, "profile");
fs.mkdirSync(ext);
const modelDomain = "firefox-settings-attachments.cdn.mozilla.net";
const manifest = {
  manifest_version: 3,
  name: "PageLingo Chromium CI smoke",
  version: "0.0.1",
  permissions: ["offscreen", "unlimitedStorage"],
  host_permissions: [`https://${modelDomain}/*`, "http://127.0.0.1/*"],
  background: { service_worker: "manager.js" },
  action: { default_popup: "popup.html" },
  content_security_policy: {
    extension_pages: "script-src 'self' 'wasm-unsafe-eval'; worker-src 'self'; object-src 'self'",
  },
  content_scripts: [{ matches: ["http://127.0.0.1/*"], js: ["page.js"] }],
};
fs.writeFileSync(path.join(ext, "manifest.json"), JSON.stringify(manifest));
for (const file of ["manager.js", "page.js", "popup.js"]) {
  fs.copyFileSync(path.join(__dirname, file), path.join(ext, file));
}
fs.writeFileSync(path.join(ext, "popup.html"), '<!doctype html><meta charset="utf-8"><button id="translate">Translate</button><pre id="status"></pre><script src="popup.js"></script>');
fs.writeFileSync(path.join(ext, "offscreen.html"), '<!doctype html><meta charset="utf-8"><script src="offscreen.js"></script>');
fs.copyFileSync(path.join(root, "dist/bergamot-worker.js"), path.join(ext, "bergamot-worker.js"));
fs.cpSync(path.join(root, "dist/vendor/bergamot"), path.join(ext, "vendor/bergamot"), { recursive: true });
const build = spawnSync(path.join(root, "node_modules/.bin/esbuild"), [
  path.join(__dirname, "offscreen.ts"), "--bundle", "--format=iife",
  "--target=chrome116", `--outfile=${path.join(ext, "offscreen.js")}`,
], { cwd: root, stdio: "inherit" });
assert.equal(build.status, 0, String(build.error || "offscreen build failed"));

const inputs = {
  "/install": ["The library opens at nine in the morning.", "Please <strong>close the door</strong> before you leave.", "The meeting was moved to Friday.", "Keep a backup copy of the settings before updating the application."],
  "/offline": ["The train to the airport leaves at six thirty.", 'You can <a href="/help">read the instructions</a> before you start.', "The museum is closed on Mondays.", "Turn off the lights when you leave the room."],
};
const server = http.createServer((request, response) => {
  if (!Object.hasOwn(inputs, request.url)) return response.writeHead(404).end();
  response.setHeader("Content-Type", "text/html; charset=utf-8");
  response.end(`<!doctype html><meta charset="utf-8"><title>PageLingo extension smoke</title><h1>PageLingo extension smoke</h1>${inputs[request.url].map(text => `<p data-translate>${text}</p>`).join("")}`);
});
const results = {};

async function run(url, offline) {
  const args = [`--disable-extensions-except=${ext}`, `--load-extension=${ext}`];
  // Only the loopback fixture is reachable on this second browser launch.
  if (offline) args.push("--proxy-server=http://127.0.0.1:1");
  const context = await chromium.launchPersistentContext(profile, {
    channel: "chromium", headless: true, args,
  });
  try {
    const sw = context.serviceWorkers()[0] ?? await context.waitForEvent("serviceworker", { timeout: 15000 });
    const extensionOrigin = sw.url().replace(/\/manager\.js$/, "");
    assert(extensionOrigin.startsWith("chrome-extension://"));
    const page = context.pages()[0] ?? await context.newPage();
    if (offline) {
      const probe = await context.newPage();
      await assert.rejects(probe.goto(`https://${modelDomain}/`, { timeout: 10000 }), /ERR_PROXY_CONNECTION_FAILED|ERR_CONNECTION_REFUSED|ERR_UNSAFE_PORT/);
      await probe.close();
    }
    await page.goto(url);
    const popup = await context.newPage();
    await popup.goto(`${extensionOrigin}/popup.html?tab=${encodeURIComponent(url)}`);
    await popup.getByRole("button", { name: "Translate", exact: true }).click();
    const status = popup.locator("#status[data-outcome]");
    await status.waitFor({ timeout: 100000 });
    const payload = await status.textContent();
    assert.equal(await status.getAttribute("data-outcome"), "pass", payload);
    const result = JSON.parse(payload);
    const paragraphs = await page.locator("[data-translate]").allTextContents();
    assert.equal(paragraphs.length, 4);
    assert(paragraphs.every(text => /\p{Script=Han}/u.test(text)), JSON.stringify(paragraphs));
    assert.equal(result.modelVersion, "3.0");
    assert.equal(result.cachedBefore, offline);
    assert.equal(result.cachedAfter, true);
    assert(result.engine.inferenceCount > 0);
    assert.equal(result.engine.translatedInputs, 4);
    assert.equal(await page.locator(offline ? 'p a[href="/help"]' : "p strong").count(), 1);
    const phase = offline ? "offline" : "install";
    await page.screenshot({ path: path.join(output, phase + ".png") });
    results[phase] = { ...result, paragraphs, browser: context.browser().version(), networkProbeBlocked: offline };
    fs.writeFileSync(path.join(output, "results.json"), JSON.stringify(results, null, 2));
    console.log(phase, results[phase]);
  } finally {
    await context.close();
  }
}

server.listen(0, "127.0.0.1", async () => {
  const origin = `http://127.0.0.1:${server.address().port}`;
  try {
    await run(origin + "/install", false);
    await run(origin + "/offline", true);
    console.log("PASS: downloaded and verified Firefox model, then translated fresh content after a browser restart with external traffic blocked");
  } catch (error) {
    console.error(error);
    process.exitCode = 1;
  } finally {
    server.close();
    fs.rmSync(temp, { recursive: true, force: true });
  }
});
