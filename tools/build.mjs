import { build } from "esbuild";
import { cp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { resolve } from "node:path";

const edge = process.argv.includes("--edge");
const dist = edge ? "dist-edge" : "dist";
const target = [edge ? "edge148" : "firefox142"];
const filepath = (file) => `${dist}/${file}`;
await rm(dist, { recursive: true, force: true });
await mkdir(dist, { recursive: true });
await cp("public", dist, { recursive: true });
await mkdir(filepath("vendor/bergamot"), { recursive: true });
await mkdir(filepath("vendor/onnxruntime"), { recursive: true });
await mkdir(filepath("vendor/pdfjs"), { recursive: true });
await Promise.all([
  cp("vendor/bergamot/bergamot-translator.js", filepath("vendor/bergamot/bergamot-translator.js")),
  cp("vendor/bergamot/bergamot-translator-v4.wasm", filepath("vendor/bergamot/bergamot-translator.wasm")),
  cp("vendor/bergamot/LICENSE", filepath("vendor/bergamot/LICENSE")),
  cp("node_modules/onnxruntime-web/dist/ort-wasm-simd-threaded.mjs", filepath("vendor/onnxruntime/ort-wasm-simd-threaded.mjs")),
  cp("node_modules/onnxruntime-web/dist/ort-wasm-simd-threaded.wasm", filepath("vendor/onnxruntime/ort-wasm-simd-threaded.wasm")),
  cp("node_modules/pdfjs-dist/build/pdf.worker.mjs", filepath("vendor/pdfjs/pdf.worker.mjs")),
  cp("node_modules/pdfjs-dist/cmaps", filepath("vendor/pdfjs/cmaps"), { recursive: true }),
  cp("node_modules/pdfjs-dist/standard_fonts", filepath("vendor/pdfjs/standard_fonts"), { recursive: true }),
  cp("THIRD_PARTY_NOTICES.md", filepath("THIRD_PARTY_NOTICES.md")),
  cp("LICENSE.md", filepath("LICENSE.md")),
  cp("PRIVACY.md", filepath("PRIVACY.md")),
]);

const edgeModelCatalog = {
  name: "mozilla-public-model-exports",
  setup(buildApi) {
    buildApi.onResolve({ filter: /^\.\/model-catalog\.generated$/ }, () => ({
      path: resolve("src/providers/bergamot/model-catalog.edge.ts"),
    }));
  },
};

await build({
  entryPoints: {
    ...(edge ? {} : { background: "src/background-entry.ts" }),
    content: "src/content-entry.ts",
    popup: "src/popup.ts",
    options: "src/options.ts",
    reader: "src/reader.ts",
    "bergamot-worker": "src/workers/bergamot-worker.ts",
  },
  bundle: true,
  format: "iife",
  charset: "utf8",
  target,
  ...(edge ? { inject: ["src/edge/install-browser.ts"], plugins: [edgeModelCatalog] } : {}),
  outdir: dist,
  sourcemap: false,
  minify: false,
  legalComments: "inline",
});

// Resolve onnxruntime-web/wasm to the official unminified dist/ort.wasm.mjs
// instead of pre-minified ort.wasm.bundle.min.mjs. All third-party files remain
// completely unmodified; image-ocr-worker.ts loads the unmodified official
// vendor/onnxruntime/ort-wasm-simd-threaded.{mjs,wasm} via public ort.env.wasm.wasmPaths.
const unminifiedOrtWasmPlugin = {
  name: "unminified-onnxruntime-web-wasm",
  setup(buildApi) {
    const unminifiedOrtWasmPath = resolve("node_modules/onnxruntime-web/dist/ort.wasm.mjs");
    buildApi.onResolve({ filter: /^onnxruntime-web\/wasm$/ }, () => ({
      path: unminifiedOrtWasmPath,
    }));
  },
};

await build({
  entryPoints: { "image-ocr-worker": "src/workers/image-ocr-worker.ts" },
  bundle: true,
  platform: "browser",
  format: "esm",
  charset: "utf8",
  target,
  define: { require: "undefined" },
  plugins: [unminifiedOrtWasmPlugin],
  outdir: dist,
  sourcemap: false,
  minify: false,
  legalComments: "inline",
});

const ocrWorkerSource = await readFile(filepath("image-ocr-worker.js"), "utf8");
if (/sourceMappingURL=data:/i.test(ocrWorkerSource)) {
  throw new Error("Unexpected inline data sourceMappingURL in dist/image-ocr-worker.js");
}

if (edge) {
  await build({
    entryPoints: { "edge-background": "src/edge/service-worker.ts", "edge-offscreen": "src/edge/offscreen.ts" },
    plugins: [edgeModelCatalog],
    bundle: true, format: "iife", target, outdir: dist, charset: "utf8", minify: false, legalComments: "inline",
  });
  await writeFile(filepath("edge-offscreen.html"),
    '<!doctype html><meta charset="utf-8"><title>PageLingo local processing</title><script src="edge-offscreen.js"></script>\n');
  const manifest = JSON.parse(await readFile(filepath("manifest.json"), "utf8"));
  delete manifest.browser_specific_settings;
  manifest.permissions = [...manifest.permissions.filter((permission) => permission !== "alarms"), "offscreen"];
  manifest.minimum_chrome_version = "148";
  manifest.message_serialization = "structured_clone";
  manifest.default_locale = "en";
  manifest.name = "__MSG_extensionName__";
  manifest.description = "__MSG_extensionDescription__";
  manifest.action = { ...manifest.action, default_title: "__MSG_extensionName__" };
  manifest.icons = { ...manifest.icons, "128": "icons/pagelingo-128.png" };
  manifest.background = { service_worker: "edge-background.js" };
  await writeFile(filepath("manifest.json"), JSON.stringify(manifest, null, 2) + "\n");
  await cp("src/edge/locales", filepath("_locales"), { recursive: true });
  for (const file of ["settings.html", "popup.html"]) {
    const html = await readFile(filepath(file), "utf8");
    const editionHtml = html
      .replaceAll("Firefox 本地翻译", "PageLingo 本地翻译")
      .replaceAll("Firefox 翻译语言包", "下载语言包")
      .replaceAll("选择需要的语言，下载后会出现在“已下载语言包”中。", "选择语言并下载后，PageLingo 可在本机离线翻译。")
      .replaceAll('<body>', file === "settings.html" ? '<body class="edge-settings">' : '<body>')
      .replaceAll('<div class="setting-row"><label for="active-engine-select"><strong>当前引擎</strong><small>',
        '<div class="setting-row active-engine-row"><div class="active-engine-copy"><strong id="active-engine-title">当前引擎</strong><small id="active-engine-info">')
      .replaceAll('</small></label><div class="active-engine-controls"><select id="active-engine-select"',
        '</small></div><div class="active-engine-controls"><select id="active-engine-select" aria-labelledby="active-engine-title" aria-describedby="active-engine-info"')
      .replaceAll("本地引擎在 Firefox 内翻译。选择微软 / Google 翻译或外部 API 引擎时，待译文字会发送给对应服务。",
        "PageLingo 在本机离线翻译，不发送待译文字。<br>使用微软、Google 或外部 API 时，文字会发给对应服务。")
      .replaceAll("Firefox", "Edge");
    await writeFile(filepath(file), editionHtml
      .split("\n")
      .map((line) => line.includes('id="model-update-policy"')
        ? '<div class="setting-row"><strong>语言包更新</strong><span>语言包随 PageLingo 扩展更新</span></div>'
        : line.includes('id="check-model-updates"') ? "" : line)
      .join("\n"));
  }
  await cp("PRIVACY-EDGE.md", filepath("PRIVACY.md"));
}
