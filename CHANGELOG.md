# Changelog

## 1.3.0 — 2026-12-13

### Architecture & Performance

- **Unified single-branch Firefox & Microsoft Edge codebase (`tools/build.mjs`, `.github/workflows/edge-package.yml`)**:
  - Merged the Microsoft Edge MV3 build pipeline, model catalog, and end-to-end verification directly into `main` so both Firefox (`dist/`) and Microsoft Edge (`dist-edge/`) build and verify from a single branch.
- **On-demand content script splitting (`src/shared/content-feature-scripts.ts`, `src/image-translation/content-runtime.ts`, `src/video-translation/content-runtime.ts`, `src/content.ts`)**:
  - Split image translation (`image-translation.js`, 136 KB) and video soft subtitles (`video-subtitles.js`, 195 KB) out of the always-injected content script via allow-listed `scripting.executeScript` injection, reducing `dist/content.js` from 592 KB to 414 KB (-30%) on every webpage and iframe.
  - On Microsoft Edge, on-demand content script injection executes directly from the service worker without waking the offscreen document.
  - Removed `// @ts-nocheck` from `src/content.ts` and `src/core/translation-telemetry.ts` for strict TypeScript checking.

### Added & Improved

- **Image translation overlay copy & target fallback (`src/image-translation/content-runtime.ts`)**:
  - Added a one-click **Copy (`复制` → `已复制`)** action to the translated image overlay toolbar (`原文 | 复制 | ×`).
  - Extended image target lookup with `document.elementsFromPoint` nested `<img>` and CSS `background-image` fallback when sites wrap or style images inside container elements.
- **Glossary valid-entry recognition & delimited-line splitting (`src/shared/settings.ts`, `src/shared/glossary-import.ts`, `src/options.ts`, `public/settings.html`)**:
  - Added live valid-entry count badges (`保留原文` / `指定译法` / deduplicated / invalid breakdown) and a persistent import summary banner after importing `.txt`, `.csv`, `.tsv`, or `.xlsx` files.
  - Filtered malformed separator and symbol-only lines during import and editing, preserved URLs/CLI flags (`https://...?q=1`, `--std=c++20`) and single-comma names (`Apple, Inc.`), and added automatic detection plus safe one-click **`按顿号/逗号拆分`** splitting without overwriting existing `source = target` rules.
- **Unified searchable floating pickers & Reader engine switcher (`src/shared/searchable-select.ts`, `public/preferences-theme.css`, `public/reader.html`, `src/reader.ts`, `src/options.ts`)**:
  - Added an in-place **translation engine switcher (`#reader-engine`)** to the PDF & Document Reader topbar with `离线`/`在线`/`API` badges, optional external-engine consent handling, cross-page storage sync, and cohesive tactile hover feedback.
  - Upgraded language selectors in both Reader and Settings (`目标语言`, `下载语言包`, `总是翻译语言`, `跳过翻译语言`) to the compact searchable 2-column floating picker with live offline-ready indicators, IME composition guards, `<label>` retargeting, accessible field+value `aria-label` syncing, and clean `Escape`/focus/tab-switch dismissal.
- **Balanced 1:1 Popup action buttons (`public/popup.css`)**:
  - Aligned `翻译本页` / `重新翻译` and `显示原文` to equal 1:1 widths aligned along the exact center axis of the segmented rows above, while keeping primary fill vs. secondary outline visual hierarchy.

### Fixed

- **Intra-word split text slots & link-edge brand protection (`src/core/coalesced-slots.ts`, `src/core/rich-segment.ts`, `src/core/dom-policy.ts`, `src/core/fixed-text-render.ts`, `src/core/page-translator.ts`, `src/core/cjk-spacing.ts`, `src/providers/bergamot/term-guard.ts`)**:
  - Coalesced adjacent text nodes and glued digit/connector fragments split mid-word across neutral inline wrappers, `<wbr>`, zero-width format characters (`\u00AD`, `\u200B`, `\u2060`, `\uFEFF`), or SSR comments (including non-prose `<div>` containers via `promoteInlineOwner`), while preserving original DOM `Text` nodes, icon-glue anchoring, and layout isolation for spaced flex/grid containers and adjacent UI labels.
  - Stripped `__FLT_LINK_START/END__` and `__FLT_OPAQUE__` sentinels across Bergamot `planTermGuard`, `damagedTerms`, and `onlyProtectedTerms`, and extended `directBergamotResult` to standalone links (`<a>OpenRouter</a>`, `<a>Neither</a>`).
- **Settings/Popup UI polish & Edge copy consistency (`src/popup.ts`, `public/settings.css`, `src/options.ts`, `src/content.ts`)**:
  - Fixed `popup.ts` engine-switch status toast to use the edition-aware local engine name (`PageLingo 本地翻译` on Edge), scoped Settings action-button CSS so language picker triggers match consistently across Firefox and Edge, synced offline-ready dots immediately after pack install/delete, and guarded dynamic video subtitle loading when disabled.

## 1.2.1 — 2026-12-08

### Improved

- **Popup UI redesign (`public/popup.html`, `public/popup.css`, `src/popup-ui.ts`, `src/popup.ts`)**:
  - Replaced oversized OS native language and engine `<select>` popups inside the extension popup with a compact, theme-matched **searchable 2-column language picker** (common languages pinned at top, live search by Chinese/English/BCP-47 code, offline-cached green dot indicators, keyboard navigation, and bounded height so menus never overflow the popup frame) plus a refined upward/downward engine picker with `离线`/`在线`/`API` badges.
  - Replaced coarse native dropdown arrows across Popup and Settings (`public/settings.css`) with consistent fine-line SVG chevrons that rotate smoothly on expand.
  - Added cohesive tactile hover highlights (`140ms` surface lift + border brightening) across every interactive module in the popup (language cards, engine bar, tabs, display mode switch, action buttons, site auto-translate card, and text translation toolbar).
  - Upgraded the Text Translation tab with unified `30px` button heights, icon+text borderless secondary actions (`清空`/`重译`/`复制` with `✓ 已复制` state), clean `翻译` submit label, elevated result surface with a dedicated bottom tool strip, character count hint, and **vertical-only bottom-right diagonal resize grips** bounded within the 556 px popup ceiling (no outer scrollbar, automatically resetting to compact default heights whenever the popup reopens).

### Fixed

- **Mixed-language image translation (`src/image-translation/region-language.ts`, `src/image-translation/ocr-layout.ts`, `src/content.ts`)**:
  - Replaced whole-image concatenated language detection with per-region and script-bucket language planning so mixed-language screenshots (e.g., Chinese posts with English or Japanese replies) preserve text already in the target language while accurately detecting and translating foreign-language regions.
  - Expanded OCR UI metadata filtering to skip social metric counters (`7.9K`, `230K`, `18.7M`), compact relative timestamps (`1天`, `2h`), and author `@handle` headers, and guarded vertical block merging across sharp script boundaries so stacked bilingual lines stay distinct.

## 1.2.0 — 2026-12-05

### Added

- **Single keyboard shortcut `Alt+Q` (`toggle-page-translation`)**:
  - Press `Alt+Q` on any webpage to translate the page, and press `Alt+Q` again to restore the original text. On remote PDF tabs, `Alt+Q` opens the PDF directly in PageLingo's Reader; on local `file:///*.pdf` tabs, it opens Reader with clear drag-and-drop guidance.
  - Displays the active shortcut dynamically in both Popup tooltips and Settings (reflecting user customization in browser shortcut settings).
- **Curated built-in domain glossaries & zero-dependency file import/export (`src/shared/glossary-domains.ts`, `src/shared/glossary-import.ts`)**:
  - Added 5 opt-in built-in domain packs (off by default, toggleable independently, searchable preview dialog, and one-click "Copy as custom"): 编程与 AI 开发, 医学与生命科学, 金融与商业, 学术与数理科研, and 人文与历史专名. Chinese replacement pairs apply only when translating into Simplified Chinese (`zh-Hans`), while protected proper nouns apply across all language pairs; user rules always take precedence.
  - Added zero-dependency drag-and-drop / file-picker glossary import supporting `.txt`, `.csv`, `.tsv`, and Excel `.xlsx` (reusing the built-in ZIP reader, automatic header detection, BOM handling, and deduplicating merge) plus `.txt` and UTF-8 BOM `.csv` export.
- **Unified bilingual extension metadata (`public/_locales/`)**:
  - Added `en` (`PageLingo - Offline Web, PDF & Image`) and `zh_CN` (`PageLingo - 本地离线网页、PDF与图片翻译`) locale files with localized descriptions and shortcut labels shared across Firefox and Microsoft Edge.
- **Default `en → zh-Hans` offline language pack pre-download on fresh install**:
  - Fresh installs on both Firefox and Microsoft Edge now automatically pre-download the forward English → Simplified Chinese (`en → zh-Hans`) offline pack in the background with event-page keepalive, startup retry if installed offline, live download status in Settings, and a delete button on partial packs (respecting manual deletion so removed packs are never re-downloaded).
- **In-place external engine editing & Popup Text-tab engine selector**:
  - Existing external engines can now be edited in-place without deleting and recreating them (leaving API Key blank safely preserves the stored key for save, connection test, and model listing).
  - Added an engine switcher directly to the Popup Text Translation tab.

### Performance

- **Faster cold-start & lower memory across Bergamot, OCR, DOM rendering, and PDF Reader**:
  - Skipped redundant 52–70 MB SHA-256 re-hashing on Bergamot worker startup when cached CacheStorage headers already verify `x-pagelingo-sha256` and exact byte length.
  - Upgraded OCR IndexedDB schema to v2 with a lightweight `meta` store so opening Settings checks cached OCR packs without loading 31–89 MB ONNX buffers into memory.
  - Batched external translation cache writes (`setMany`) into a single IndexedDB `readwrite` transaction per batch instead of 16–20 sequential transactions.
  - Eliminated Phase-2 `getComputedStyle()` layout thrashing during page translation by capturing `parentDisplay` and `controlHostLayout` during Phase 1 alongside shared style caches, and added a compiled RegExp fast-path (`WeakMap`) and page-level alias cache for terminology matching.
  - Made `src/content.ts` skip idle DOM language scanning before auto-translate rules apply, run the 400 ms SPA route watcher only when translated or auto-translate is armed, avoid `document.body` MutationObserver churn on plain prose hover in `TooltipController`, and release far-page PDF right-pane snapshot canvases during eviction.

### Fixed & Polished

- **Popup, Reader, Selection & Subtitle fixes**:
  - Fixed Popup per-site auto-translate toggle so enabling/disabling a site never unexpectedly mutates global `autoTranslateEnabled` or leaves stale `neverTranslateSites` entries.
  - Fixed local `file:///*.pdf` handling in Popup and Reader (replacing broken `?url=file://...` fetch failures with a guided drop banner), disabled in-flight Popup translate/restore buttons, and closed Popup when opening Settings.
  - Fixed `SelectionPopover` editable-area detection (`isContentEditable`), post-render viewport clamping (`repositionCard`), and clipboard write error handling; surfaced fatal errors on video subtitle badges and kept Reader dropzone keyboard activation scoped to the dropzone itself.
  - Fixed the stretched Glossary editor "取消" button by migrating `.glossary-editor-actions` to flex layout, upgraded bilingual color presets to WCAG AA `light-dark(...)` dark-mode pairs, moved Settings toast to bottom-center with error tone styling, added confirmations before destructive deletions, synced Settings live via `storage.onChanged`, and removed obsolete scripts and dead code.

## 1.1.8 — 2026-12-04

### Fixed

- **Embedded Chinese preservation in local Bergamot translation (`src/providers/bergamot/term-guard.ts`, `src/providers/bergamot/bergamot-client.ts`)**:
  - Preserved existing Han fragments (such as Chinese names, labels, and parenthetical notes) inside non-CJK → Simplified/Traditional Chinese translations using collision-free placeholder masking with strict verification, template cache reuse, and deterministic opaque `<code>` fallback, while leaving Japanese/Korean/Chinese source languages untouched.
  - Short-circuited Han-only segments in non-CJK → Chinese routes so standalone Chinese names or dates return verbatim without neural corruption.
- **Consistent extension typography across Chromium/Edge and Firefox (`public/preferences-theme.css`)**:
  - Declared explicit `font-family: inherit`, `font-size: 14px`, and `line-height: 1.5` on `body` so Chromium/Edge's default `chrome-extension://` stylesheet (`body { font-size: 75% }`) cannot shrink popup buttons, language selects, or reader typography relative to Firefox.
- **Background action badge guard (`src/background.ts`)**:
  - Guarded `browser.action?.setBadgeText` in `setUpdateState()` for runtime contexts without `browser.action`, and used edition-neutral wording when no local model pack is available.

## 1.1.7 — 2026-11-28

### Performance & Memory

- **Viewport-driven lazy PDF rendering with dual count & byte memory budgets (`src/reader/pdf-lazy-render.ts`, `src/reader.ts`)**:
  - Opening multi-page PDFs now renders page 1 immediately while building exact-size placeholder shells for remaining pages and rasterizing canvases lazily via `IntersectionObserver` on scroll, keeping initial memory low and time-to-translate fast.
  - Enforced dual eviction limits (`MAX_RENDERED_PDF_CANVASES = 10` and `MAX_PDF_CANVAS_BUDGET_BYTES = 96 MiB` covering base canvases, translation overlays, and right-pane cropped formula/figure/table snapshots) with pre-allocation eviction to prevent transient spikes on HiDPI displays.
  - Removed the redundant full-PDF `activePdfBytes` fallback copy and limited overlay repaints (`renderAllPdfOverlays`) to currently visible rendered pages.
  - Added targeted `page.getOperatorList()` font metadata discovery (capped at 12 pages with unresolved fonts, skipping scanned/shared-font pages) so unique bold/math fonts on unrendered pages are recognized before translation without offscreen canvas rasterization.
- **Long-lived SPA, video subtitle, model loader & UI efficiency**:
  - Added throttled detached-node pruning and ancestor deduplication to `RelativeTimeLocalizer` (`src/shared/relative-time.ts`).
  - Filtered `VideoSubtitleManager`'s `MutationObserver` to ignore `[data-flt-generated]` and non-video DOM churn, and paused route polling while the tab is hidden.
  - Deduplicated concurrent Bergamot model asset downloads per URL (returning isolated `ArrayBuffer` copies), parallelized per-pair asset downloads, added asset/metadata fetch timeouts (60s / 15s), and guarded against stale worker teardown races.
  - Skipped `[data-flt-generated]` elements and empty probe timers in `TooltipController`, coalesced image overlay repositioning on scroll/resize with `requestAnimationFrame`, and added missing `keepEventPageAlive` wrappers for PDF page OCR, language-pack downloads/updates, and single-item external fallbacks.

### Fixed

- **PDF Reader async race conditions**:
  - Isolated document open (`activeOpenGeneration`), loaded document (`activeDocumentGeneration`), translation (`activeTranslationGeneration`), and zoom (`activePdfRenderGeneration`) lifetimes so mid-load zooming completes all pages cleanly, slow remote URLs never overwrite a newer local document or its status bar, switching documents mid-translation never marks the new document as translated, and zooming preserves existing OCR results and translations.
  - Verified unscrolled scanned PDF pages participate in batch OCR while blank white pages are automatically excluded via visual ink checks.
- **Dynamic webpage restoration accuracy**:
  - Restored detached translated entries (`#records`, `#fixedRecords`, tooltips, placeholders, source-text wrappers, and hidden links) during 4-second pruning so virtualized SPA rows reinserted later never stay stuck in translated text on restore.
  - Narrowed hidden `<a>` link restoration (`#restoreSourceLinkDisplay`) to revert only PageLingo's `display: none !important`, preserving subsequent website style, color, layout, text, placeholder, and relative-time `lang` updates.

### Changed

- Removed the unused runtime `terminologyText` field from `PageLingoSettings` while keeping legacy `terminologyText` and `excludedSites` storage-key migration intact.
- Simplified user-facing Settings, OCR, and Reader copy to remove internal model codenames and verification jargon, replaced glossary modal placeholder examples with neutral technical terms, and updated `RELEASE_CHECKLIST.md`.

## 1.1.6 — 2026-11-28

### Security & Privacy

- **Private Browsing isolation & policy alignment**:
  - Translation requests from Firefox Private Browsing tabs (`sender.tab?.incognito`) now bypass both reading and writing shared IndexedDB (`pagelingo-external-translation-cache-v1`) and in-memory Bergamot caches, and never attach normal-profile cookies to background subtitle fetches.
  - Updated `PRIVACY.md` to accurately document the normal-window local translation caches, retention limits, Settings clear-cache control, and Private Browsing bypass.
- **Hardened background fetches (`src/shared/bounded-fetch.ts`)**:
  - `fetch-subtitle-track` now requires HTTPS (or loopback HTTP for local testing), defaults to `credentials: "omit"`, grants `credentials: "include"` only to allowlisted HTTPS subtitle API hosts in non-incognito windows, and enforces a streaming 5 MB limit with timeout.
  - `fetch-document-bytes` and `fetch-image-bytes` now enforce request timeouts (60s / 30s), upfront `Content-Length` rejection, and streaming byte limits (64 MB / 32 MB) before buffering.
- **Zero-mutation third-party build**:
  - Removed all post-build patching of `pdfjs-dist` and `onnxruntime-web` in `tools/build.mjs`: `vendor/pdfjs/pdf.worker.mjs` and `vendor/onnxruntime/ort-wasm-simd-threaded.{mjs,wasm}` are copied byte-for-byte unmodified from npm, `image-ocr-worker.js` configures ORT via public `ort.env.wasm.wasmPaths`, and `THIRD_PARTY_NOTICES.md` / `BUILDING.md` / `AMO_REVIEW_NOTES.md` record exact upstream Firefox Bergamot blob SHA-1/SHA-256 provenance.

### Performance & Stability

- **OCR Worker & model memory lifecycle**:
  - Serialized `ImageOcrWorkerClient` requests in a FIFO queue with worker-generation guards, post-success initialization tracking, clean timeout/crash recovery onto fresh workers, and automatic idle worker termination (3 min) plus worker-side sequential message chaining.
  - Avoided pinning tens of MB of OCR model `ArrayBuffer`s in memory during Settings status checks (`hasCachedAsset`) and added idle memory eviction (5 min) while preserving verified IndexedDB copies.
- **PDF Reader lifecycle, memory & zoom**:
  - Added document/render generation cancellation, explicit `PDFDocumentProxy.destroy()` and canvas backing release on document switch and `pagehide`, and reused the loaded PDF document when zooming so zoom is fast and preserves existing translations and OCR results.
  - Allocated `overlayCanvas` lazily only when in-place overlay mode renders and freed its bitmap immediately on switch back to split mode or restore.
  - Replaced full high-DPI bitmap `getImageData` readbacks in `canvasHasVisualInk` with a reusable 64×64 probe canvas (`src/reader/pdf-ink.ts`).
- **Bergamot cache & worker lifecycle**:
  - Prevented per-item fallback errors inside multi-item batches from poisoning `ShortTranslationCache` with untranslated source text, and added idle Bergamot worker eviction (5 min) while preserving cumulative telemetry.
- **Long-lived SPA, settings & video subtitle efficiency**:
  - Added throttled detached-DOM and disconnected shadow-root observer pruning (`pruneDetachedEntries`) and O(depth) ancestor deduplication for `MutationObserver` batches in `PageTranslator`.
  - Coalesced concurrent `rescanAfterRouteChange` runs in `src/content.ts`, skipped hidden-tab 400ms URL polls with immediate `visibilitychange` catch-up, and updated `loadSettings()` to query explicit storage keys with a `storage.onChanged`-invalidated in-memory cache.
  - Capped livestream `liveFailed` entries to `MAX_LIVE_TRANSLATION_CACHE` and skipped Bilibili `<bwp-video>` 200ms sync ticks when hidden or subtitles are off.

### Fixed

- **Bilingual layout regressions on real documentation, code, and interactive-fiction sites**:
  - Stripped `<pre>` code blocks when cloning containers in bilingual mode so code blocks inside list items are never duplicated.
  - Mounted bilingual labels for standalone `<a>` controls/nav links inside the original anchor (matching `<button>` controls) instead of cloning button/pill classes as extra flex siblings.
  - Rendered multi-line `white-space: pre-wrap`/`pre-line` inline story/dialog spans as block translations in bilingual mode instead of gluing translations inline onto the final sentence.

## 1.1.5 — 2026-11-25

### Changed

- **Unminified, UTF-8, review-transparent extension build**:
  - Enabled `charset: "utf8"` and `legalComments: "inline"` in `tools/build.mjs` so built scripts preserve readable UTF-8 strings (eliminating Unicode `\uXXXX` escape sequences) and keep upstream third-party license and version headers intact.
  - Switched `image-ocr-worker.js` to an ES module Web Worker bundling the official unminified `onnxruntime-web/dist/ort.wasm.mjs` runtime and statically importing the unmodified official `vendor/onnxruntime/ort-wasm-simd-threaded.mjs` Emscripten glue alongside `ort-wasm-simd-threaded.wasm` (replacing the pre-minified `ort.wasm.bundle.min.mjs` inline bundle).
  - Removed custom Bilibili WBI key-permutation/MD5 query signing (`bilibili-wbi.ts`), querying Bilibili subtitle metadata directly with player subtitle resource-capture fallback.
  - Formatted compressed rules in `public/settings.css` into standard multi-line CSS, moved runtime-bundled `fzstd` into `package.json` `dependencies`, and expanded third-party source provenance in `AMO_REVIEW_NOTES.md`, `BUILDING.md`, and `THIRD_PARTY_NOTICES.md`.

## 1.1.2 — 2026-11-25

### Added

- **Scanned-PDF OCR & upgraded document reader (`reader.html`)**:
  - Upgraded local OCR to `PP-OCRv6_small` (50 languages in one default pack: CJK, English, Japanese, and 46 Latin scripts, alongside optional Korean, Cyrillic, and Thai extension packs).
  - Added on-demand scanned-PDF OCR powered by `PP-DocLayout-M` layout detection + `PP-OCRv6_small`.
  - Added an **in-place overlay reading mode** alongside side-by-side view, two-tier PDF table and figure preservation (HiDPI snapshots for dense numeric/formula tables and translatable HTML tables for prose tables), upgraded PDF formula cropping and 2D math layout, and native MathML rendering for Markdown, DOCX, EPUB, and HTML.
- **Redesigned video soft-subtitle workflow**:
  - Added an explicit **Auto-show foreign subtitles** option (off by default): players display a calm on-demand quick toggle button (`off → default mode → alternate mode → off`) without interfering with playback until clicked, with per-video temporary overrides separate from global defaults.
  - Added same-language auto-skip with on-demand secondary-language bilingual fallback when the user manually clicks the player toggle (for example, Chinese-only videos translate into CN/EN bilingual on click), plus clear missing offline language-pack hints.
  - Added lightweight in-overlay translating and cooldown-retry status indicators with exponential backoff for transient translation errors.
  - Added a top-level dismiss button to inline selection translation blocks and kept page/selection context menu actions directly at top level.

### Fixed

- **Video player & multi-language track selection**:
  - Ranked YouTube and Bilibili subtitle tracks using original-language signals (audio track metadata, ASR language, original track labels, title script, and active player track) instead of selecting the alphabetically first track (such as `ar`).
  - Hardened YouTube PO-token recovery, live DOM caption bridging, Shorts targeting, Bilibili `bpx-player` / `<bwp-video>` / WBI subtitle discovery, universal HTML5 player controls (`Video.js`, `Plyr`, `Shaka`, `JW Player`, `DPlayer`, `ArtPlayer`, `xgplayer`, async HLS `TextTrack`s, fullscreen reparenting), and Firefox Xray compartment safety.
- **Webpage translation accuracy & edge cases**:
  - Normalized standalone terminal ASCII punctuation (`.` / `!` / `?`) after inline links and tags to fullwidth punctuation in Chinese translations while preserving version numbers, code dots, and leading list ordinals.
  - Fixed unmatched cross-slot CJK brackets (`《》`, `〈〉`, `「」`, `『』`), cross-boundary inline wrappers, and dropped closing em-dash predicates in local Bergamot translations.
  - Bypassed blanket page-level `translate="no"` wrappers while keeping localized exclusions, and prevented missed form labels, icon buttons, prose placeholders, and worker stalls.
- **Settings & Popup ergonomics**:
  - Scoped all toggle switches and checkboxes in Settings and Popup strictly to the switch control itself so clicking or selecting label text no longer toggles settings accidentally.

## 1.1.1 — 2026-11-23

### Performance

- **Eliminate main-thread freezes on very large DOM pages** (e.g. 5+ MB / 50,000+ element documentation and release-note pages with thousands of collapsed `<details>` panels):
  - Skip collapsed `<details>` bodies, `<svg>`, code blocks, and `[hidden]`/`[aria-hidden]` subtrees in O(1) before calling `getComputedStyle()`, and stream newly revealed accordions with time-sliced async root collection (`collectTranslationRootsAsync`) and early viewport-first dispatch.
  - Enable viewport-driven lazy off-screen translation (`IntersectionObserver`) for the local Bergamot engine as well as external engines.
  - Stop invoking `element.getAnimations()` on non-fading elements (`display: none`, `sr-only`, `<svg>`, collapsed `<details>`) and replace `:scope > pre` `querySelector` calls with direct child iteration.
  - Split bilingual DOM mounting, CJK-spacing validation, and display-mode switching (`translation` ↔ `bilingual`) into batched pure-READ then pure-WRITE passes with frame-coalesced bilingual commits and post-paint read gating, preventing cascading forced style/layout recalculations.
  - Batch `freezeNavigationLayout()` and `TranslationProgress` reads before writes, skip vertical sidebars and collapsed `<details>`, and remove full-document `innerText` serialization from page language sampling and subframe discovery.

## 1.1.0 — 2026-11-22

### Added

- **Built-in local PDF & document reader (`reader.html`)**: open local or online PDF, Markdown, HTML, EPUB, DOCX, and TXT files inside Firefox using bundled `pdfjs-dist` and native `DecompressionStream` ZIP extraction (zero remote code). Includes HiDPI PDF canvas synchronized with structured 2-column reading-order reconstruction, hyphenation repair, margin page-number filtering, and formula preservation (PDF display/inline math, Markdown LaTeX `$...$`/`$$...$$`, HTML MathML/KaTeX, and DOCX Office Math `m:oMath`/`m:oMathPara`).
- **Selection translation**: right-click selected text (`PageLingo · 翻译所选内容`, shown only on text selection) or enable the optional floating quick-translate button in Settings to open an isolated Shadow DOM popover with CN↔EN auto-pivot, copy, cache-bypass retranslate, and inline bilingual insertion.
- **Multilingual local image OCR**: reuse one shared 4.8 MB PP-OCRv5 Mobile text detector across 5 on-demand SHA-256-verified recognition packs (CJK/EN/JA default, Latin European/SEA, Korean + English, Cyrillic, and Thai + English) with Unicode word-boundary wrapping and safe horizontal button expansion.
- **Redesigned dual-tab popup**: dedicated `网页翻译 | 文本翻译` tabs, header shortcut to the PDF/document reader, automatic PDF-tab quick-open banner, spacious auto-growing text input with independent `自动检测 ⇄ 简体中文` language bar, and always-visible copy/retranslate actions.

### Fixed

- **Mixed-language webpages and webmail iframes**: extract non-target foreign text samples on mixed-language pages (such as Chinese webmail displaying English emails), prevent `<html lang>` from overriding English blocks, skip short target-language UI labels (`删除`, `回复`, `收件箱`), broadcast popup translation/restore across visible frames, and enable `match_about_blank` for `about:blank`/`srcdoc` email body iframes.

## 1.0.0 — 2026-11-22

First stable public release.

### Added

- Local Firefox/Bergamot webpage translation with downloadable offline language packs (103 directional pairs + local English pivot).
- Translation-only and customizable bilingual display modes (source/translation order, theme presets, scale, color, learning mode, and live preview).
- Automatic translation rules for sites and languages with tag-chip overview and modal rule manager.
- Right-click single-paragraph force re-translation with cache bypass.
- Layout-preserving rich-text translation for dynamic/SPA pages.
- Built-in and user terminology protection.
- Optional built-in keyless Microsoft Translator and Google Translate engines, plus API and LLM presets with live model discovery (including OpenAI, Anthropic, Gemini, DeepSeek, OpenRouter, Ollama, and custom REST).
- Optional local image OCR and translation with per-block visual hierarchy (dynamic font size, stroke-weight estimation, foreground color sampling), standalone button centering, paragraph merging, orphan control, punctuation normalization, and UI short-term mapping.
- Optional video soft-subtitle translation (YouTube, Bilibili, HTML5 `<track>`) with customizable overlay styles and live preview.
- Model download, integrity verification, cache management, and update checks.

### Hardened & Optimized

- Preserve links, code, controls, SVG icons, identifiers, counters, hidden accessibility text, and decorated layout containers across translation-only and bilingual modes.
- Preserve GitHub repository/user/path/commit identifiers and SPA navigation layout.
- Keep dynamic relative-time elements localized instead of converting them into fixed dates.
- Recover unmatched cross-slot brackets in local Bergamot models, collapse non-preformatted mid-sentence hard newlines, and protect brand lists from false language-mismatch rejections.
- Reject damaged translation output containing Unicode replacement characters.
- Reuse a shared `DOMParser` singleton across translation pipelines, short-circuit screen-reader visibility checks, and cache computed visibility across fallback DOM root collection.
- Achieve 0 errors, 0 warnings, and 0 notices under `web-ext lint`.
