const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawn } = require("node:child_process");
const { chromium } = require(process.env.PLAYWRIGHT_PATH || "playwright");

const EXT_DIR = path.resolve(process.argv[2] || "dist-edge");
const OUT_FILE = path.resolve(process.argv[3] || "artifacts/translator-probe/windows-edge-report.json");

const TEST_CASES = [
  ["en", "zh-Hans", "tech", "Zero-copy structured cloning transfers ArrayBuffer ownership to the worker without duplicating memory."],
  ["en", "zh-Hans", "news", "Although the committee delayed its final vote until next quarter, several members signaled broad support for stricter privacy rules."],
  ["en", "zh-Hans", "mixed_han", "According to 李明远 (Lead Architect), the new release fixes the popup font shrinkage bug in Microsoft Edge."],
  ["en", "zh-Hans", "code_terms", "Run git rebase -i HEAD~3 before pushing to GitHub Actions, or the CI check will fail with HTTP 403."],
  ["en", "zh-Hans", "idiom", "That's a classic footgun — it works on localhost, then blows up in production."],
  ["en", "zh-Hans", "html_raw", 'Click <a href="https://example.com"><strong>here</strong></a> to install <code>npm ci</code>.'],
  ["en", "zh-Hans", "html_compact", "Click <b0>here</b0> to install <b1>npm ci</b1>."],
  ["ja", "zh-Hans", "ja_zh", "この拡張機能は、ページ内のテキストを端末上で安全に翻訳します。"],
  ["de", "zh-Hans", "de_zh", "Diese Erweiterung übersetzt Webseiten lokal direkt auf Ihrem Gerät, ohne Daten in die Cloud zu senden."],
  ["zh-Hans", "en", "zh_en", "这个插件默认在本地离线翻译网页，不会把你的浏览内容上传到云端。"],
];

const PAIRS = [
  ["en", "zh-Hans"],
  ["en", "zh"],
  ["en", "zh-Hant"],
  ["zh-Hans", "en"],
  ["zh", "en"],
  ["ja", "zh-Hans"],
  ["ja", "en"],
  ["ko", "zh-Hans"],
  ["de", "zh-Hans"],
  ["fr", "zh-Hans"],
  ["ru", "zh-Hans"],
  ["es", "zh-Hans"],
  ["ar", "zh-Hans"],
  ["th", "zh-Hans"],
  ["vi", "zh-Hans"],
  ["zh-Hans", "ja"],
];

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

function scanDownloadedModels(rootDir) {
  const result = [];
  function walk(dir) {
    let entries = [];
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const ent of entries) {
      const full = path.join(dir, ent.name);
      if (ent.isDirectory()) {
        walk(full);
      } else if (/translat|ondevice|on_device|model|language|component_crx_cache/i.test(full)) {
        try {
          const st = fs.statSync(full);
          result.push({ file: path.relative(rootDir, full).replace(/\\/g, "/"), bytes: st.size });
        } catch {}
      }
    }
  }
  walk(rootDir);
  return result.sort((a, b) => b.bytes - a.bytes).slice(0, 40);
}

async function listComponents(ctx) {
  const p = await ctx.newPage();
  try {
    await p.goto("edge://components", { waitUntil: "domcontentloaded", timeout: 10000 });
    await p.waitForTimeout(1500);
    const body = await p.innerText("body");
    return body.split(/\r?\n/).filter((l) => /translat|on-device|language|model|genai/i.test(l)).slice(0, 30);
  } catch (e) {
    return [`ERR: ${e}`];
  } finally {
    await p.close();
  }
}

async function findPageLingoSW(ctx) {
  const match = (w) => w.url().endsWith("/edge-background.js") || w.url().endsWith("/background.js");
  for (const w of ctx.serviceWorkers()) if (match(w)) return w;
  return ctx.waitForEvent("serviceworker", { predicate: match, timeout: 20000 });
}

async function launchEdgeExt(profileDir) {
  return chromium.launchPersistentContext(profileDir, {
    channel: "msedge",
    headless: false,
    args: [
      `--disable-extensions-except=${EXT_DIR}`,
      `--load-extension=${EXT_DIR}`,
      "--no-first-run",
      "--no-default-browser-check",
    ],
    ignoreDefaultArgs: [
      "--disable-extensions",
      "--disable-component-update",
    ],
  });
}

async function runCleanMsedgeCheck() {
  const candidates = [
    "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe",
    "C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe",
  ];
  const exe = candidates.find((p) => fs.existsSync(p));
  if (!exe) return { skipped: "msedge.exe not found" };
  const ud = fs.mkdtempSync(path.join(os.tmpdir(), "clean-msedge-"));
  const port = 9245;
  const stderrChunks = [];
  const proc = spawn(exe, [
    `--user-data-dir=${ud}`,
    `--remote-debugging-port=${port}`,
    "--no-first-run",
    "--no-default-browser-check",
    "--enable-logging=stderr",
    "--v=0",
    "about:blank",
  ], { stdio: ["ignore", "pipe", "pipe"] });
  proc.stderr.on("data", (d) => stderrChunks.push(d.toString("utf8")));
  try {
    await sleep(5000);
    const browser = await chromium.connectOverCDP(`http://127.0.0.1:${port}`);
    const ctx = browser.contexts()[0];
    const pg = await ctx.newPage();
    const consoleLogs = [];
    pg.on("console", (m) => consoleLogs.push(`[${m.type()}] ${m.text()}`));
    await pg.goto("https://example.com", { waitUntil: "domcontentloaded", timeout: 20000 });
    await pg.waitForTimeout(3000);
    const info = await pg.evaluate(async () => ({
      ua: navigator.userAgent,
      hasTranslator: "Translator" in self,
      hasLD: "LanguageDetector" in self,
      enZh: "Translator" in self ? await Translator.availability({ sourceLanguage: "en", targetLanguage: "zh-Hans" }) : null,
      ld: "LanguageDetector" in self ? await LanguageDetector.availability() : null,
    }));
    await pg.evaluate(() => {
      const b = document.createElement("button");
      b.id = "go";
      b.textContent = "go";
      document.body.appendChild(b);
      window.__r = null;
      b.onclick = async () => {
        const t0 = performance.now();
        const prog = [];
        try {
          const s = await Translator.create({
            sourceLanguage: "en",
            targetLanguage: "zh-Hans",
            monitor(m) {
              m.addEventListener("downloadprogress", (e) => prog.push({ loaded: e.loaded, total: e.total ?? null }));
            },
          });
          const createMs = Math.round(performance.now() - t0);
          const t1 = performance.now();
          const out = await s.translate("The library opens at nine in the morning.");
          const ms = Math.round(performance.now() - t1);
          s.destroy?.();
          window.__r = { ok: true, createMs, ms, out, progCount: prog.length, progSample: prog.slice(0, 2).concat(prog.slice(-2)) };
        } catch (e) {
          window.__r = { ok: false, err: `${e?.name}: ${e?.message || e}` };
        }
      };
    });
    await pg.click("#go");
    await pg.waitForFunction(() => window.__r !== null, { timeout: 180000 });
    const attempt1 = await pg.evaluate(() => window.__r);
    const comps = await listComponents(ctx);
    await browser.close();
    return {
      exe,
      info,
      attempt1,
      consoleLogs: consoleLogs.slice(0, 20),
      components: comps,
      downloadedFiles: scanDownloadedModels(ud),
      stderrTail: stderrChunks.join("").split(/\r?\n/).filter((l) => /translat|onnx|genai|crash|error|fatal/i.test(l)).slice(-25),
    };
  } catch (e) {
    return { error: String(e), stderrTail: stderrChunks.join("").split(/\r?\n/).slice(-25) };
  } finally {
    try { proc.kill(); } catch {}
  }
}

async function main() {
  const profileDir = fs.mkdtempSync(path.join(os.tmpdir(), "pagelingo-translator-probe-"));
  const report = {
    platform: process.platform,
    arch: process.arch,
    osRelease: os.release(),
    cpus: os.cpus().length,
    totalMemGB: Math.round((os.totalmem() / 1024 / 1024 / 1024) * 10) / 10,
  };

  // Phase 1: Extension context probe (Playwright msedge with component update enabled)
  const consoleLogs = [];
  let ctx = await launchEdgeExt(profileDir);
  try {
    let sw = await findPageLingoSW(ctx);
    const extId = new URL(sw.url()).host;
    report.extId = extId;
    report.componentsBefore = await listComponents(ctx);

    let extPage = await ctx.newPage();
    extPage.on("console", (m) => consoleLogs.push(`[ext:${m.type()}] ${m.text()}`));
    await extPage.goto(`chrome-extension://${extId}/settings.html`, { waitUntil: "domcontentloaded" });
    report.userAgent = await extPage.evaluate(() => navigator.userAgent);

    report.serviceWorkerBefore = await sw.evaluate(async () => {
      const out = { hasTranslator: typeof Translator !== "undefined", hasLD: typeof LanguageDetector !== "undefined" };
      if (out.hasTranslator) {
        out.avail = await Translator.availability({ sourceLanguage: "en", targetLanguage: "zh-Hans" });
        try {
          const s = await Translator.create({ sourceLanguage: "en", targetLanguage: "zh-Hans" });
          s.destroy?.();
          out.create = "ok";
        } catch (e) {
          out.create = `${e?.name}: ${e?.message || e}`;
        }
      }
      return out;
    });

    report.pairAvailability = await extPage.evaluate(async (pairs) => {
      const out = {
        hasTranslator: "Translator" in self,
        hasLD: "LanguageDetector" in self,
        ldAvailability: "LanguageDetector" in self ? await LanguageDetector.availability() : null,
        pairs: {},
      };
      if (out.hasTranslator) {
        for (const [s, t] of pairs) {
          try { out.pairs[`${s}->${t}`] = await Translator.availability({ sourceLanguage: s, targetLanguage: t }); }
          catch (e) { out.pairs[`${s}->${t}`] = `ERR: ${e}`; }
        }
      }
      return out;
    }, PAIRS);

    report.extNoGestureBeforeDownload = await extPage.evaluate(async () => {
      try {
        const s = await Translator.create({ sourceLanguage: "en", targetLanguage: "zh-Hans" });
        const out = await s.translate("Hello world");
        s.destroy?.();
        return { ok: true, out };
      } catch (e) {
        return { ok: false, err: `${e?.name}: ${e?.message || e}` };
      }
    });

    // Helper to run click-activated test cases on extPage
    async function runEdgeBuiltinCases(page) {
      await page.evaluate(() => {
        let btn = document.getElementById("__probe_btn");
        if (!btn) {
          btn = document.createElement("button");
          btn.id = "__probe_btn";
          btn.textContent = "Probe";
          btn.style.cssText = "position:fixed;top:8px;left:8px;z-index:999999;padding:8px;";
          document.body.appendChild(btn);
        }
        window.__sessions = {};
      });
      const out = [];
      for (const [src, tgt, label, text] of TEST_CASES) {
        await page.evaluate(([s, t, txt]) => {
          window.__res = null;
          document.getElementById("__probe_btn").onclick = async () => {
            const key = `${s}->${t}`;
            const prog = [];
            try {
              let createMs = 0;
              let sess = window.__sessions[key];
              if (!sess) {
                const t0 = performance.now();
                sess = await Translator.create({
                  sourceLanguage: s,
                  targetLanguage: t,
                  monitor(m) {
                    m.addEventListener("downloadprogress", (e) => prog.push({ loaded: e.loaded, total: e.total ?? null }));
                  },
                });
                createMs = Math.round(performance.now() - t0);
                window.__sessions[key] = sess;
              }
              const t1 = performance.now();
              const tr = await sess.translate(txt);
              window.__res = {
                ok: true,
                createMs,
                translateMs: Math.round(performance.now() - t1),
                progCount: prog.length,
                progSample: prog.slice(0, 2).concat(prog.slice(-2)),
                output: tr,
              };
            } catch (e) {
              window.__res = { ok: false, err: `${e?.name}: ${e?.message || e}` };
            }
          };
        }, [src, tgt, text]);
        await page.click("#__probe_btn");
        await page.waitForFunction(() => window.__res !== null, { timeout: 240000 });
        const r = await page.evaluate(() => window.__res);
        out.push({ label, pair: `${src}->${tgt}`, input: text, ...r });
      }
      return out;
    }

    let edgeResults = await runEdgeBuiltinCases(extPage);
    report.edgeBuiltinAttempt1 = edgeResults;
    report.componentsAfterAttempt1 = await listComponents(ctx);

    // If attempt 1 failed on tech (e.g. cold download needed browser restart), restart once with same profileDir!
    if (!edgeResults[0]?.ok) {
      await sleep(5000);
      await ctx.close();
      ctx = await launchEdgeExt(profileDir);
      sw = await findPageLingoSW(ctx);
      extPage = await ctx.newPage();
      extPage.on("console", (m) => consoleLogs.push(`[restart:${m.type()}] ${m.text()}`));
      await extPage.goto(`chrome-extension://${extId}/settings.html`, { waitUntil: "domcontentloaded" });
      edgeResults = await runEdgeBuiltinCases(extPage);
      report.edgeBuiltinAfterRestart = edgeResults;
      report.componentsAfterRestart = await listComponents(ctx);
    }

    // Batch 20 + post-download no-gesture + SW + offline tests (if en->zh-Hans succeeded)
    if (edgeResults[0]?.ok) {
      report.edgeBuiltinBatch20 = await extPage.evaluate(async () => {
        const s = window.__sessions["en->zh-Hans"];
        if (!s) return null;
        const lines = Array.from({ length: 20 }, (_, i) => `Paragraph ${i + 1}: Local machine translation keeps private documents inside the browser without external servers.`);
        const t0 = performance.now();
        const seq = [];
        for (const l of lines) seq.push(await s.translate(l));
        const seqMs = Math.round(performance.now() - t0);
        const t1 = performance.now();
        const par = await Promise.all(lines.map((l) => s.translate(l)));
        const parMs = Math.round(performance.now() - t1);
        return { seqMs, parMs, sample: seq[0], parMatches: par[0] === seq[0] };
      });

      report.swAfterDownload = await sw.evaluate(async () => {
        try {
          const av = await Translator.availability({ sourceLanguage: "en", targetLanguage: "zh-Hans" });
          const s = await Translator.create({ sourceLanguage: "en", targetLanguage: "zh-Hans" });
          const out = await s.translate("Service worker local translation works.");
          s.destroy?.();
          return { ok: true, av, out };
        } catch (e) {
          return { ok: false, err: `${e?.name}: ${e?.message || e}` };
        }
      });

      const pop = await ctx.newPage();
      await pop.goto(`chrome-extension://${extId}/popup.html`, { waitUntil: "domcontentloaded" });
      report.noGestureAfterDownload = await pop.evaluate(async () => {
        try {
          const av = await Translator.availability({ sourceLanguage: "en", targetLanguage: "zh-Hans" });
          const s = await Translator.create({ sourceLanguage: "en", targetLanguage: "zh-Hans" });
          const out = await s.translate("Hello from popup without user gesture.");
          s.destroy?.();
          return { ok: true, av, out };
        } catch (e) {
          return { ok: false, err: `${e?.name}: ${e?.message || e}` };
        }
      });

      await ctx.setOffline(true);
      report.offlineTest = await pop.evaluate(async () => {
        try {
          const s = await Translator.create({ sourceLanguage: "en", targetLanguage: "zh-Hans" });
          const out = await s.translate("This runs completely offline without internet access.");
          s.destroy?.();
          return { ok: true, out };
        } catch (e) {
          return { ok: false, err: `${e?.name}: ${e?.message || e}` };
        }
      });
      await ctx.setOffline(false);
      await pop.close();
    }

    // Phase 2: PageLingo Bergamot WASM on the exact same Windows machine!
    const bergamot = [];
    for (const [src, tgt, label, text] of TEST_CASES) {
      const r = await extPage.evaluate(async ([s, t, html]) => {
        const t0 = performance.now();
        try {
          const resp = await chrome.runtime.sendMessage({
            type: "translate-html",
            request: { html, sourceLanguage: s, targetLanguage: t, engineId: "firefox-local", bypassCache: true },
          });
          return { ok: Boolean(resp?.ok), ms: Math.round(performance.now() - t0), output: resp?.html ?? null, err: resp?.error ?? null };
        } catch (e) {
          return { ok: false, ms: Math.round(performance.now() - t0), err: String(e) };
        }
      }, [src, tgt, text]);
      bergamot.push({ label, pair: `${src}->${tgt}`, ...r });
    }
    report.bergamotLocal = bergamot;
    report.bergamotBatch20 = await extPage.evaluate(async () => {
      const lines = Array.from({ length: 20 }, (_, i) => `Paragraph ${i + 1}: Local machine translation keeps private documents inside the browser without external servers.`);
      const t0 = performance.now();
      const resp = await chrome.runtime.sendMessage({
        type: "translate-html-batch",
        requests: lines.map((html) => ({ html, sourceLanguage: "en", targetLanguage: "zh-Hans", engineId: "firefox-local", bypassCache: true })),
      });
      return { ok: Boolean(resp?.ok), batchMs: Math.round(performance.now() - t0), sample: resp?.htmls?.[0] ?? null, err: resp?.error ?? null };
    });
    report.consoleLogs = consoleLogs.slice(0, 30);
  } finally {
    await ctx.close();
  }
  report.downloadedModelFiles = scanDownloadedModels(profileDir);

  // Phase 3: If Playwright Edge failed, also test clean msedge.exe without ANY Playwright flags!
  if (!report.edgeBuiltinAttempt1?.[0]?.ok && !report.edgeBuiltinAfterRestart?.[0]?.ok) {
    report.cleanMsedgeFallbackCheck = await runCleanMsedgeCheck();
  }

  fs.mkdirSync(path.dirname(OUT_FILE), { recursive: true });
  fs.writeFileSync(OUT_FILE, JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report, null, 2));
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
