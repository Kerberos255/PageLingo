const assert = require("node:assert/strict");
const { execFileSync } = require("node:child_process");
const fs = require("node:fs");
const http = require("node:http");
const os = require("node:os");
const path = require("node:path");
const { chromium } = require(process.env.PLAYWRIGHT_PATH || "playwright");

const profile = fs.mkdtempSync(path.join(os.tmpdir(), "pagelingo-edge-profile-"));
const ext = path.resolve(process.argv[2]);
const evidence = path.resolve("artifacts/edge-evidence");
fs.mkdirSync(evidence, { recursive: true });
const engineId = "firefox-local";
const pages = {
  "/video": '<div style="width:780px;position:relative;margin:30px"><video controls muted preload="auto" width="760" src="/clip.webm"><track kind="subtitles" src="/captions.vtt" srclang="en" label="English" default></video></div>',
  "/first": '<p>The library opens at nine in the morning.</p><p>Please <strong>close the door</strong> before you leave.</p>',
  "/offline": '<p>The train to the airport leaves at six thirty.</p><p>You can <a href="/help">read the instructions</a> before you start.</p>',
};

function pdf(scan = false) {
  const stream = scan ? "q 480 0 0 120 60 580 cm /Im1 Do Q" : "BT /F1 20 Tf 72 720 Td (The library opens at nine.) Tj ET";
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>",
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
    `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`,
  ];
  if (scan) {
    const jpeg = fs.readFileSync("edge-qa-fixtures/scanned.jpg").toString("hex") + ">";
    objects[2] = "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /XObject << /Im1 4 0 R >> >> /Contents 5 0 R >>";
    objects[3] = `<< /Type /XObject /Subtype /Image /Width 960 /Height 240 /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter [/ASCIIHexDecode /DCTDecode] /Length ${jpeg.length} >>\nstream\n${jpeg}\nendstream`;
  }
  let source = "%PDF-1.4\n";
  const offsets = objects.map((obj, i) => {
    const offset = source.length;
    source += `${i + 1} 0 obj\n${obj}\nendobj\n`;
    return offset;
  });
  return source + `xref\n0 6\n0000000000 65535 f \n${offsets.map(o => String(o).padStart(10, "0") + " 00000 n \n").join("")}trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n${source.length}\n%%EOF\n`;
}
const pdfBytes = pdf();
const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="480" height="120"><rect width="480" height="120" fill="white"/><text x="14" y="70" font-size="48" fill="black">Hello world</text></svg>';
const server = http.createServer((req, res) => {
  if (Object.hasOwn(pages, req.url)) {
    res.writeHead(200, { "content-type": "text/html; charset=utf-8" }).end(`<!doctype html><html lang="en"><title>PageLingo Edge test</title><body>${pages[req.url]}</body></html>`);
  } else if (req.url === "/clip.webm") {
    const clip = fs.readFileSync("edge-qa-fixtures/clip.webm");
    const headers = {"content-type":"video/webm","accept-ranges":"bytes"};
    const match = /^bytes=(\d+)-(\d*)$/.exec(req.headers.range ?? "");
    if (match) {
      const from = Number(match[1]);
      const to = Math.min(match[2] ? Number(match[2]) : clip.length - 1, clip.length - 1);
      if (from > to) return res.writeHead(416, {...headers,"content-range":"bytes */"+clip.length}).end();
      res.writeHead(206, {...headers,"content-range":`bytes ${from}-${to}/${clip.length}`,"content-length":to-from+1}).end(clip.subarray(from,to+1));
    } else res.writeHead(200, {...headers,"content-length":clip.length}).end(clip);
  } else if (req.url === "/captions.vtt") {
    res.writeHead(200, {"content-type":"text/vtt"}).end("WEBVTT\n\n00:00:00.100 --> 00:00:04.500\nThe library opens at nine.\n\n00:00:05.000 --> 00:00:09.500\nThe train leaves at six.\n");
  } else if (req.url === "/example.pdf") {
    res.writeHead(200, { "content-type": "application/pdf" }).end(pdfBytes);
  } else if (req.url === "/sample.svg") {
    res.writeHead(200, { "content-type": "image/svg+xml" }).end(svg);
  } else res.writeHead(404).end();
});
const report = {};
let context;
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
async function until(fn, label, ms = 20000) {
  for (const end = Date.now() + ms; Date.now() < end;) {
    try {
      const result = await fn();
      if (result) return result;
    } catch { /* UI not ready */ }
    await pause(250);
  }
  throw new Error(label);
}

async function launch(offline) {
  const args = ["--no-first-run", "--no-default-browser-check", "--window-size=1280,900"];
  if (offline) args.push("--proxy-server=http://127.0.0.1:9876");
  context = await chromium.launchPersistentContext(profile, {
    channel: "msedge", headless: false, args, viewport: {width:1280,height:720},
    ignoreDefaultArgs: ["--disable-extensions"],
  });
  const page = context.pages()[0] ?? await context.newPage();
  page.on("pageerror", error => console.log("Page error:", error.message));
  const agent = await page.evaluate(() => navigator.userAgent);
  const version = agent.match(/Edg\/(\d+\.\d+\.\d+\.\d+)/)?.[1];
  assert(version && Number(version.split(".")[0]) >= 148, "Expected Microsoft Edge 148 or newer: " + agent);
  report.edgeVersion = version;
  return page;
}

async function install(page) {
  await page.goto("edge://extensions/");
  const snapshot = () => page.locator("body").ariaSnapshot({ timeout: 5000 });
  fs.writeFileSync(path.join(evidence, "edge-management-before.txt"), await snapshot());
  const load = page.locator("#loadUnpacked").or(page.getByText(/^Load unpacked(?: extension)?$/i)).first();
  if (!(await load.isVisible())) {
    // Edge 158 renders the toggle separately from its "Developer mode" label.
    // The label (even its native text click) does not change the switch.
    const label = await page.getByText("Developer mode", {exact:true}).filter({visible:true}).first().boundingBox();
    assert(label && label.x < 100 && label.y > 580, "Unexpected Edge management layout");
    const switchControl = page.locator("fluent-switch#dev-switch").filter({visible:true}).first();
    const rect = await switchControl.count() ? await switchControl.boundingBox() : null;
    if (rect && rect.width < 90) await page.mouse.click(rect.x + rect.width / 2, rect.y + rect.height / 2);
    else await page.mouse.click(269, label.y + label.height / 2);
  }
  fs.writeFileSync(path.join(evidence, "edge-management-after.txt"), await snapshot());
  await load.waitFor({state:"visible",timeout:12000});
  await page.screenshot({path:path.join(evidence,"edge-developer-mode.png")});
  // Register rejection immediately while the browser presents the native chooser.
  const open = load.click({ timeout: 12000 }).then(() => null, (error) => error);
  const dialog = await until(() => {
    try {
      return execFileSync("xdotool", ["search", "--onlyvisible", "--name", "Select.*(folder|extension|directory)|Load unpacked"], { encoding: "utf8" }).trim().split("\n").at(-1);
    } catch { return false; }
  }, "Edge directory picker did not open");
  const xdo = (...args) => execFileSync("xdotool", args, {encoding:"utf8"}).trim();
  const saveDesktop = (tag) => {
    try { execFileSync("import", ["-window","root",path.join(evidence, tag + ".png")]); } catch {}
  };
  const isOpen = () => { try { return !!xdo("getwindowname",dialog); } catch { return false; } };
  console.log("Edge folder chooser:", xdo("getwindowname",dialog), xdo("getwindowgeometry","--shell",dialog));
  saveDesktop("chooser-before");
  const geometry = Object.fromEntries(xdo("getwindowgeometry","--shell",dialog).split("\n").map(l=>l.split("=")));
  const w = Number(geometry.WIDTH), h = Number(geometry.HEIGHT);
  assert(w >= 800 && h >= 650, "Unexpected GTK chooser size");
  assert.equal(ext, path.join(process.cwd(),"000-edge-package"));
  assert(fs.existsSync(path.join(ext,"manifest.json")));
  // The native chooser bookmarks Edge's startup folder as "PageLingo".
  // Open that bookmark, select the first directory (000-edge-package),
  // then press its Open button. GTK's location field may autocomplete a
  // trailing slash but leave an unselected folder in its Recent view.
  xdo("windowfocus","--sync",dialog);
  xdo("mousemove","--window",dialog,"75","137");
  xdo("click","1");
  await pause(950);
  saveDesktop("chooser-project");
  xdo("mousemove","--window",dialog,"260","83");
  xdo("click","1");
  await pause(450);
  saveDesktop("chooser-selection");
  xdo("mousemove","--window",dialog,String(w-49),String(h-24));
  xdo("click","1");
  await pause(750);
  saveDesktop("chooser-after");
  const openError = await open;
  if (openError) throw openError;
  await page.getByText(/^PageLingo\b/).first().waitFor({timeout: 20000});
  await page.screenshot({ path: path.join(evidence, "edge-extension.png") });
}

async function serviceWorkerOrigin() {
  const worker = context.serviceWorkers().find(w => w.url().endsWith("/edge-background.js"))
    ?? await context.waitForEvent("serviceworker", { predicate: w => w.url().endsWith("/edge-background.js"), timeout: 18000 });
  return new URL(worker.url()).origin === "null"
    ? worker.url().replace(/\/edge-background\.js$/, "")
    : new URL(worker.url()).origin;
}
// Native Edge menus are drawn outside Playwright's page screenshot.
async function expectNativePageMenu(page, expected, label) {
  await page.bringToFront();
  const png = path.join(evidence, "edge-page-menu-" + label + ".png");
  await until(async () => {
    await page.mouse.click(260, 175, { button: "right" });
    try {
      await pause(260);
      execFileSync("import", ["-window", "root", png], { timeout: 5000 });
      const ocr = execFileSync("tesseract", [png, "stdout", "-l", "eng+chi_sim", "--psm", "11"],
        { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], timeout: 5000 });
      fs.writeFileSync(png.replace(/\.png$/, ".txt"), ocr);
      // Tesseract can split the brand and the Chinese action into adjacent lines
      // and miss the first glyph in 显示原文 at this small native menu size.
      const action = expected === "显示原文" ? "显?示原文" : expected;
      return new RegExp("PageLingo[·•:.-]?" + action, "i").test(ocr.replace(/\s/g, ""));
    } finally {
      execFileSync("xdotool", ["key", "Escape"], { timeout: 3000 });
    }
  }, "Native Edge context menu did not display " + expected + " (" + label + ")");
}
const sendToPage = (settings, url, message) => settings.evaluate(async ({url, message}) => {
  const tab = (await chrome.tabs.query({})).find(t => t.url === url);
  return chrome.tabs.sendMessage(tab.id, message, {frameId:0});
}, {url, message});
const send = (page, message) => page.evaluate(m => chrome.runtime.sendMessage(m), message);
const translate = (page, html) => send(page, { type: "translate-html", request: { html, sourceLanguage: "en", targetLanguage: "zh-Hans", engineId, bypassCache: true } });

async function expectForwardChinesePack(page) {
  const row = page.locator("#language-pack-list .pack-item").filter({
    has: page.getByText("简体中文", { exact: true }),
  });
  await row.getByText("单向可用", { exact: true }).waitFor({ timeout: 60000 });
  assert.match(await row.locator("small").innerText(), /^English → 简体中文 · /);
  assert.equal(await row.getByRole("button", { name: "下载反向", exact: true }).count(), 1);
  assert.equal(await row.getByRole("button", { name: "删除", exact: true }).count(), 1);
  assert.equal(await page.locator('#language-pack-select option[value="zh-Hans"]').count(), 0);
}

(async () => {
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  const mgmt = await launch(false);
  await install(mgmt);
  const origin = await serviceWorkerOrigin();
  const settings = await context.newPage();
  await settings.goto(origin + "/settings.html#engine");
  assert.equal((await send(settings, {type:"ping-backend"}))?.ok, true, "production worker -> offscreen -> worker");
  assert.equal((await send(settings, {type:"get-translation-engines"}))?.state?.activeEngineId, engineId);
  const engine = settings.getByRole("combobox", { name: "当前引擎", exact: true });
  await engine.waitFor();
  const engineHasFocus = () => engine.evaluate(select => select === document.activeElement);
  await settings.getByText("当前引擎", { exact: true }).click();
  assert.equal(await engineHasFocus(), false, "Engine heading must not activate the select");
  await settings.locator("#active-engine-info").click();
  assert.equal(await engineHasFocus(), false, "Engine help text must not activate the select");
  await engine.click();
  assert.equal(await engineHasFocus(), true, "Clicking the actual select still focuses it");
  await settings.keyboard.press("Escape");
  report.engineSelectClickTarget = true;
  await settings.getByRole("link", { name: "语言包", exact: true }).click();
  const settingsTimeOrigin = await settings.evaluate(() => performance.timeOrigin);
  // Fresh install automatically pre-downloads English -> Simplified Chinese in the background.
  await expectForwardChinesePack(settings);

  const fixture = await context.newPage();
  await fixture.goto(base + "/first");
  await fixture.waitForLoadState("domcontentloaded");
  await fixture.bringToFront();
  // Verify #offline-pack-hint appears for an uncached language route (en -> fr).
  await settings.evaluate(() => chrome.storage.local.set({ targetLanguage: "fr", displayMode: "bilingual" }));
  async function openPopupFixture() {
    const opened = context.waitForEvent("page");
    await settings.evaluate(url => chrome.tabs.create({ url, active: false }), origin + "/popup.html");
    return opened;
  }
  const coldPopup = await openPopupFixture();
  const prompt = coldPopup.locator("#offline-pack-hint");
  await prompt.waitFor({ state: "visible", timeout: 20000 });
  assert.equal(await prompt.innerText(), "首次翻译会自动下载语言包，需联网。");
  await coldPopup.screenshot({ path: path.join(evidence, "edge-first-local-translation-hint.png") });
  await coldPopup.close();
  await settings.evaluate(() => chrome.storage.local.set({ targetLanguage: "zh-Hans", displayMode: "bilingual" }));
  await expectNativePageMenu(fixture, "翻译本页", "before");
  const update = await sendToPage(settings, fixture.url(), {
    type:"translate-page", sourceLanguage:"en", targetLanguage:"zh-Hans",
  });
  assert(update?.ok !== false, JSON.stringify(update));
  await fixture.waitForFunction(() => /[\u3400-\u9fff]/.test(document.querySelector("p").textContent), undefined, {timeout: 45000});
  assert.equal(await fixture.locator("strong").count() > 0, true);
  report.firstRunOfficialModel = true;
  const translatedText = await fixture.locator("body").innerText();
  assert.match(translatedText, /图书馆|图书室/);
  assert.match(translatedText, /The library opens at nine/);
  await fixture.screenshot({path:path.join(evidence,"edge-web-bilingual.png")});
  report.webpage = true;
  const warmPopup = await openPopupFixture();
  await warmPopup.locator("#site-auto-hint").filter({ hasText: "127.0.0.1" }).waitFor({timeout:15000});
  assert.equal(await warmPopup.locator("#offline-pack-hint").isVisible(), false, "Cached routes do not show the first download hint");
  await warmPopup.close();
  report.firstLocalPackHint = true;
  const packDiag = (await send(settings, { type: "get-language-catalog" }))?.catalog?.packs?.find(p => p.language === "zh-Hans");
  console.log("Chinese pack after first page:", JSON.stringify(packDiag));
  assert.equal(packDiag?.partial, true, "The backend catalog must report a cached forward direction");
  // The settings tab must update while it is still in the background.
  await expectForwardChinesePack(settings);
  const freshlyOpenedSettings = await context.newPage();
  await freshlyOpenedSettings.goto(origin + "/settings.html#languages");
  await expectForwardChinesePack(freshlyOpenedSettings);
  await freshlyOpenedSettings.close();
  await settings.bringToFront();
  console.log("Already-open settings state:", JSON.stringify(await settings.evaluate(() => ({
    hidden: document.hidden,
    focused: document.hasFocus(),
    edge: globalThis.pageLingoEdge,
    hash: location.hash,
    renderedList: document.querySelector("#language-pack-list")?.textContent,
  }))));
  await expectForwardChinesePack(settings);
  assert.equal(await settings.evaluate(() => performance.timeOrigin), settingsTimeOrigin, "Already-open settings must refresh without reloading");
  await settings.screenshot({ path: path.join(evidence, "edge-language-packs-after-translation.png") });
  report.languagePackRefresh = true;
  await expectNativePageMenu(fixture, "显示原文", "translated");
  const untranslated = await context.newPage();
  await untranslated.goto(base + "/offline");
  await expectNativePageMenu(untranslated, "翻译本页", "other-tab");
  await expectNativePageMenu(fixture, "显示原文", "return-to-translated-tab");
  assert.equal((await sendToPage(settings, fixture.url(), {type:"restore-page"}))?.ok, true);
  await fixture.waitForFunction(() => /^The library opens/.test(document.querySelector("p")?.textContent ?? ""));
  await expectNativePageMenu(fixture, "翻译本页", "restored");
  await untranslated.close();
  report.nativePageMenu = true;

  const img = await settings.evaluate(url => chrome.runtime.sendMessage({type:"fetch-image-bytes",url}).then(r =>
    ({ok:r?.ok,error:r?.error,binary:r?.bytes instanceof ArrayBuffer,signature:r?.bytes instanceof ArrayBuffer ? Array.from(new Uint8Array(r.bytes,0,4)) : []})), base + "/sample.svg");
  assert.deepEqual(img, {ok:true,error:undefined,binary:true,signature:[137,80,78,71]});
  const rasterOcr = await settings.evaluate(async (url) => {
    const r = await chrome.runtime.sendMessage({type:"fetch-image-bytes",url});
    const img = await createImageBitmap(new Blob([r.bytes], {type:r.contentType}));
    const cvs = new OffscreenCanvas(img.width, img.height);
    const ctx = cvs.getContext("2d");
    ctx.drawImage(img, 0, 0);
    return chrome.runtime.sendMessage({type:"recognize-image",width:img.width,height:img.height,pixels:ctx.getImageData(0,0,img.width,img.height).data.buffer});
  }, base + "/sample.svg");
  assert(rasterOcr?.ok && Array.isArray(rasterOcr.regions) && rasterOcr.regions.some(r => /hello/i.test(r.text)), "Real OCR: " + JSON.stringify(rasterOcr));
  report.ocr = true;

  const functionalFailures = [];
  const runCase = async (name, fn) => {
    try { await fn(); } catch (error) {
      console.error(name, error); functionalFailures.push(name); report[name + "Error"] = error.message;
      await Promise.allSettled(context.pages().map((p,i) => p.screenshot({path:path.join(evidence,`${name}-failure-${i}.png`),timeout:2500})));
    }
  };
  await runCase("popupWebFlow", async () => {
    await fixture.bringToFront();
    const pp=await openPopupFixture();
    await pp.locator('[data-display-mode="translation"]').click();
    await pp.locator("#source-language-trigger").click();
    await pp.locator('#popup-lang-list .pl-popover-item[data-value="en"]').click();
    await pp.locator("#target-language-trigger").click();
    await pp.locator('#popup-lang-list .pl-popover-item[data-value="zh-Hans"]').click();
    await pp.locator("#translate").click();
    await until(async () => /图书馆|图书室/.test(await fixture.locator("body").innerText()) &&
      !/The library opens/i.test(await fixture.locator("body").innerText()), "Popup translation-only output was not applied", 25000);
    const ppRestore=pp.isClosed() ? await openPopupFixture() : pp;
    await ppRestore.locator("#restore").click();
    await until(async () => /^The library opens/i.test(await fixture.locator("body").innerText()) &&
      !/图书馆|图书室/.test(await fixture.locator("body").innerText()), "Popup restore did not restore original");
    if (!ppRestore.isClosed()) await ppRestore.close();
    report.popupWebTranslateAndRestore = true;
  });
  const videoSettings = await context.newPage();
  await videoSettings.goto(origin + "/settings.html#video-translation");
  await videoSettings.locator("#video-subtitle-enabled").check();
  await runCase("html5Video", async () => {
  const vp = await context.newPage();
  await vp.goto(base + "/video");
  await vp.bringToFront();
  const player = vp.locator("video");
  await vp.waitForFunction(() => {
    const v = document.querySelector("video");
    return v.readyState >= 2 && v.textTracks[0]?.cues?.length === 2;
  });
  const vb = vp.locator("button[data-pagelingo-sub-mode]").first();
  const vs = vp.locator(".pl-sub-source");
  const vt = vp.locator(".pl-sub-translation");
  const seek = async n => {
    await player.evaluate((v,t) => { v.pause(); v.currentTime=t; }, n);
    await vp.waitForFunction(t => {
      const v=document.querySelector("video"); return !v.seeking && Math.abs(v.currentTime-t)<0.2;
    }, n, {timeout:8000});
  };
  vp.on("pageerror", err => console.log("Video page error:",err.message));
  await vb.waitFor({timeout:20000});
  await seek(1);
  await vb.click();
  await until(async () => await vs.isVisible() && /library/i.test(await vs.innerText()) && /图书馆|图书室/.test(await vt.innerText()),"HTML5 bilingual real model output",45000);
  await vp.screenshot({path:path.join(evidence,"edge-html5-bilingual.png")});
  await seek(6);
  await until(async () => /train/i.test(await vs.innerText()) && /火车|列车/.test(await vt.innerText()),"HTML5 forward seek switches both cues",25000);
  await seek(1);
  await until(async () => /library/i.test(await vs.innerText()) && /图书馆|图书室/.test(await vt.innerText()),"HTML5 backward seek restores correct cue");
  await vb.click();
  await until(async () => !(await vs.isVisible()) && await vt.isVisible() && /图书馆|图书室/.test(await vt.innerText()),"HTML5 translation-only mode");
  await vp.screenshot({path:path.join(evidence,"edge-html5-translation-only.png")});
  await vb.click();
  await vt.waitFor({state:"hidden"});
  report.html5RealVideoSubtitleModesAndSeek = true;
  assert.equal(await player.evaluate(v => v.textTracks[0].mode), "showing", "Turning off restores the native caption track");
  await vp.close();
  });
  await videoSettings.close();

  await runCase("pdfUserFlow", async () => {
  const pdfInfo = await settings.evaluate(url => chrome.runtime.sendMessage({type:"fetch-document-bytes",url}).then(r =>
    ({ok:r?.ok,binary:r?.bytes instanceof ArrayBuffer,header:r?.bytes instanceof ArrayBuffer ? new TextDecoder().decode(r.bytes.slice(0,5)) : ""})), base + "/example.pdf");
  assert.deepEqual(pdfInfo, {ok:true,binary:true,header:"%PDF-"});
  const reader = await context.newPage();
  await reader.goto(origin + "/reader.html");
  await reader.locator("#reader-url-input").fill(base + "/example.pdf");
  await reader.locator("#reader-url-form button[type=submit]").click();
  await reader.waitForFunction(() => [...document.querySelectorAll("canvas")].some(c => c.width > 300 && c.height > 300), undefined, {timeout:45000});
  await reader.screenshot({ path: path.join(evidence,"edge-pdf.png") });
  await until(async () => /The library opens at nine/i.test(await reader.locator("#pdf-text-pane").innerText()), "PDF original not yet parsed");
  await reader.locator('[data-reader-mode="bilingual"]').click();
  await reader.locator("#reader-source-lang").selectOption("en");
  await reader.locator("#reader-target-lang").selectOption("zh-Hans");
  await reader.locator("#reader-translate").click();
  const expectPdfChinese = () => until(async () => /图书馆|图书室/.test(await reader.locator("#pdf-text-pane").innerText()), "PDF real model output missing",45000);
  await expectPdfChinese();
  await reader.screenshot({path:path.join(evidence,"edge-pdf-translated-split.png")});
  await reader.locator('[data-pdf-view="overlay"]').click();
  await reader.locator(".pdf-overlay-canvas").first().waitFor({state:"visible"});
  await reader.screenshot({path:path.join(evidence,"edge-pdf-translated-overlay.png")});
  await reader.locator("#reader-zoom-in").click();
  await until(async () => (await reader.locator("#reader-zoom-label").innerText()) !== "100%", "PDF zoom not applied");
  await reader.locator('[data-pdf-view="split"]').click();
  await expectPdfChinese();
  await reader.locator("#reader-restore").click();
  await until(async () => /^.*The library opens at nine/is.test(await reader.locator("#pdf-text-pane").innerText()) && !/图书馆|图书室/.test(await reader.locator("#pdf-text-pane").innerText()), "PDF original did not restore");
  await reader.locator("#reader-file-input").setInputFiles({name:"local-qa.pdf",mimeType:"application/pdf",buffer:Buffer.from(pdfBytes)});
  await until(async () => (await reader.locator("#reader-doc-title").innerText()).includes("local-qa.pdf") && /The library opens at nine/i.test(await reader.locator("#pdf-text-pane").innerText()), "Local PDF did not open");
  await reader.locator("#reader-translate").click();
  await expectPdfChinese();
  report.pdfRemoteAndLocalTranslateRestoreZoomOverlay = true;
  await reader.locator("#reader-file-input").setInputFiles({name:"scanned-qa.pdf",mimeType:"application/pdf",buffer:Buffer.from(pdf(true))});
  await reader.locator("#reader-ocr-all").waitFor({state:"visible",timeout:20000});
  await reader.locator("#reader-ocr-all").click();
  await until(async () => /library opens/i.test(await reader.locator("#pdf-text-pane").innerText()), "OCR of raster-only PDF did not produce source text",65000);
  await reader.locator("#reader-translate").click();
  await expectPdfChinese();
  await reader.screenshot({path:path.join(evidence,"edge-pdf-scanned-ocr-translation.png")});
  report.pdfScannedRealOcrAndTranslation = true;
  await reader.close();
  });

  await runCase("pdfPopupLaunch", async () => {
    const nativePdf = await context.newPage();
    await nativePdf.goto(base + "/example.pdf",{waitUntil:"domcontentloaded"});
    await nativePdf.bringToFront();
    const pp=await openPopupFixture();
    await pp.locator("#open-current-pdf").waitFor({state:"visible",timeout:15000});
    const launch=context.waitForEvent("page");
    const click=pp.locator("#open-current-pdf").click().catch(err=>{if(!pp.isClosed())throw err;});
    const realReader=await launch;
    await click;
    await realReader.waitForURL(url=>url.pathname==="/reader.html" && url.searchParams.get("url")===base+"/example.pdf");
    await realReader.locator(".pdf-base-canvas").first().waitFor({state:"visible"});
    // The popup URL deliberately auto-translates and inherits the webpage display preference.
    await until(async () => /图书馆|图书室/.test(await realReader.locator("#pdf-text-pane").innerText()) && /翻译完成/.test(await realReader.locator("#reader-status").innerText()), "PDF from popup did not auto-translate",45000);
    await realReader.screenshot({path:path.join(evidence,"edge-pdf-popup-auto-translation.png")});
    await realReader.locator("#reader-restore").click();
    await until(async () => /The library opens at nine/i.test(await realReader.locator("#pdf-text-pane").innerText()), "Automatic PDF translation could not restore");
    report.popupLaunchFromActualPdfTab=true;
    await realReader.close();
    await nativePdf.close();
  });

  const external = await send(settings, {type:"translate-html",request:{html:"Synthetic data",sourceLanguage:"en",targetLanguage:"zh-Hans",engineId:"builtin-google-free"}});
  assert.equal(external?.ok, false);
  report.externalConsentDefault = true;

  await runCase("embeddedHanAndEdgePolish", async () => {
    const hanChecks = [
      ["Hey 林思远, what should we build today?", "林思远"],
      ["Welcome back, 张伟! Let's review the pull request.", "张伟"],
      ['<span data-flt-text-id="0">Hey </span><strong><span data-flt-text-id="1">陈语晨</span></strong><span data-flt-text-id="2">, what should we build today?</span>', "陈语晨"],
    ];
    for (const [sample, expectedHan] of hanChecks) {
      const res = await translate(settings, sample);
      assert(res?.ok && res.html.includes(expectedHan) && !res.html.includes("QxHan"), `Embedded Han lost: ${JSON.stringify(res)}`);
    }
    const updateCheck = await send(settings, { type: "check-model-updates" });
    assert.equal(updateCheck?.error?.includes("setBadgeText") ?? false, false, "Offscreen check-model-updates must not crash on setBadgeText");
    await settings.goto(origin + "/settings.html#engine");
    await settings.locator("#active-engine-select").waitFor();
    assert.equal(await settings.locator("#edge-revoke-consent").isVisible(), false, "Revoke button must stay hidden before consent");
    await settings.evaluate(() => chrome.storage.local.set({ edgeConsentWebsiteContent: true }));
    await settings.locator("#edge-revoke-consent").waitFor({ state: "visible", timeout: 10000 });
    await settings.locator("#edge-revoke-consent").click();
    await settings.locator("#edge-revoke-consent").waitFor({ state: "hidden", timeout: 10000 });
    const settingsFont = await settings.evaluate(() => ({
      htmlFamily: getComputedStyle(document.documentElement).fontFamily,
      bodyFamily: getComputedStyle(document.body).fontFamily,
      bodySize: getComputedStyle(document.body).fontSize,
    }));
    assert.equal(settingsFont.bodySize, "14px", "Edge settings body must stay 14px");
    assert.equal(settingsFont.bodyFamily, settingsFont.htmlFamily, "Edge settings body must inherit root font-family");
    const extPopup = await openPopupFixture();
    await extPopup.locator("#translate").waitFor({ state: "visible", timeout: 15000 });
    const popupFont = await extPopup.evaluate(() => ({
      htmlFamily: getComputedStyle(document.documentElement).fontFamily,
      bodyFamily: getComputedStyle(document.body).fontFamily,
      bodySize: getComputedStyle(document.body).fontSize,
      translateSize: getComputedStyle(document.querySelector("#translate")).fontSize,
      restoreSize: getComputedStyle(document.querySelector("#restore")).fontSize,
      sourceSelectSize: getComputedStyle(document.querySelector("#source-language")).fontSize,
    }));
    await extPopup.close();
    assert.equal(popupFont.bodySize, "14px", "Edge chrome-extension:// popup body must not shrink to 75% (10.5px)");
    assert.equal(popupFont.translateSize, "14px", "Edge popup #translate button must be 14px");
    assert.equal(popupFont.restoreSize, "14px", "Edge popup #restore button must be 14px");
    assert.equal(popupFont.sourceSelectSize, "14px", "Edge popup language select must be 14px");
    assert.equal(popupFont.bodyFamily, popupFont.htmlFamily, "Edge popup body must inherit root font-family");
    report.embeddedHanAndEdgePolish = true;
  });
  await context.close(); context = undefined;

  await launch(true);
  const negative = await context.newPage();
  await assert.rejects(negative.goto("https://storage.googleapis.com/", {timeout:8000}), /ERR_PROXY_CONNECTION_FAILED|ERR_CONNECTION_REFUSED/);
  await negative.close();
  const start = await context.newPage();
  const restartedOrigin = await serviceWorkerOrigin();
  assert.equal(restartedOrigin, origin);
  await start.goto(origin + "/settings.html#languages");
  await expectForwardChinesePack(start);
  const cached = await translate(start, 'You can <a href="/help">read the instructions</a> before you start.');
  assert(cached?.ok && /[\u3400-\u9fff]/.test(cached.html) && cached.html.includes('href="/help"'), "Offline cached model + link: " + JSON.stringify(cached));
  report.offlineRestart = true;
  assert.deepEqual(functionalFailures, [], "One or more independent feature checks failed");
})().catch(async error => {
  console.error(error);
  if (context) console.error(await context.pages()[0]?.locator("body").ariaSnapshot({timeout:4000}).catch(() => ""));
  if (context) {
    await Promise.allSettled(context.pages().map((p,i) => p.screenshot({path:path.join(evidence,`failure-${i}.png`),timeout:3000})));
  }
  process.exitCode = 1;
}).finally(async () => {
  if (context) await context.close().catch(() => {});
  server.close();
  fs.writeFileSync(path.join(evidence,"report.json"), JSON.stringify(report,null,2)+"\n");
  fs.rmSync(profile, {recursive:true,force:true});
});
