import { PageTranslator } from "./core/page-translator";
import { RuntimeMessageProvider } from "./providers/runtime-message-provider";
import { sendRuntimeMessage } from "./shared/runtime-message";
import { isEdgeEdition } from "./shared/edition";
import {
  isSiteListed,
  languageLabel,
  loadSettings,
  normalizeBilingualStyle,
  normalizeDetectedLanguage,
  normalizeDisplayMode,
  type BilingualStyleSettings,
  type PageLingoSettings,
} from "./shared/settings";
import { buildBilingualRulesCss } from "./core/bilingual-style";
import { parseTerminology, sourceFingerprint } from "./core/rich-segment";
import {
  freezeNavigationLayout,
  releaseNavigationLayoutAfterPaint,
  restoreNavigationLayout,
} from "./core/navigation-layout";
import { collectTranslationTelemetry } from "./core/translation-telemetry";
import {
  automaticTranslationLifecyclePending,
  automaticTranslationSettingsSignature,
} from "./shared/automatic-translation-state";
import { RelativeTimeLocalizer } from "./shared/relative-time";
import { sourceTextSample } from "./shared/source-text-sample";
import { SelectionTranslatorController } from "./core/selection-popover";
import {
  detectForeignLanguageFromSample,
  extractForeignTextSample,
  fragmentAlreadyInTargetScript,
} from "./shared/mixed-language";
import type { ImageContextPoint, PageLingoImageRuntime } from "./image-translation/content-runtime";

interface ContentGlobalScope {
  __pagelingoImageRuntime?: PageLingoImageRuntime;
  __pagelingoVideoSubtitlesLoaded?: boolean;
  __pagelingoLastContextPoint?: ImageContextPoint | null;
}

interface PageLanguageInfo {
  declaredLanguage: string | null;
  detectedLanguage: string | null;
  effectiveLanguage: string | null;
  percentage: number;
  isReliable: boolean;
  sampleLength: number;
}

interface ContentRuntimeMessage {
  type?: string;
  requestId?: unknown;
  status?: unknown;
  progress?: unknown;
  srcUrl?: unknown;
  selectionText?: unknown;
  sourceLanguage?: unknown;
  targetLanguage?: unknown;
  bypassCache?: unknown;
}

const contentScope = globalThis as typeof globalThis & ContentGlobalScope;

let translator: PageTranslator | null = null;

function publishEdgePageMenuState(): void {
  if (isEdgeEdition() && window.top === window) {
    void sendRuntimeMessage({ type: "edge-page-menu-state-changed" }).catch(() => {});
  }
}

if (isEdgeEdition() && window.top === window) {
  window.addEventListener("pageshow", publishEdgePageMenuState);
}

document.addEventListener("contextmenu", (event) => {
  contentScope.__pagelingoLastContextPoint = {
    x: event.clientX,
    y: event.clientY,
    timestamp: Date.now(),
  };
}, { capture: true, passive: true });

const selectionTranslator = new SelectionTranslatorController(document);
selectionTranslator.attach();

function ensureStyle(bilingualStyle?: Partial<BilingualStyleSettings>): void {
  let style = document.getElementById("flt-style");
  const isNew = !style;
  if (!style) {
    style = document.createElement("style");
    style.id = "flt-style";
    style.dataset.fltGenerated = "style";
  }
  const normalized = normalizeBilingualStyle(bilingualStyle);
  const nextCss = `
    .flt-translation { display: block !important; margin-block-start: 0.28em !important; font: inherit !important; line-height: inherit !important; letter-spacing: inherit !important; text-transform: none !important; }
    .flt-translation a { display: inline !important; }
    .flt-source-hidden { display: none !important; }
    .flt-source-content-hidden { font-size: 0 !important; line-height: 0 !important; }
    .flt-source-content-hidden > :not(.flt-translation) { display: none !important; }
    .flt-source-content-hidden > .flt-translation { margin-block-start: 0 !important; font-size: var(--pagelingo-source-font-size) !important; line-height: var(--pagelingo-source-line-height) !important; }
    .flt-source-list-hidden > :not(.flt-translation) { display: none !important; }
    .flt-source-list-hidden > .flt-translation { display: inline !important; margin: 0 !important; padding: 0 !important; font-size: var(--pagelingo-source-font-size) !important; line-height: var(--pagelingo-source-line-height) !important; vertical-align: baseline !important; }
    [data-flt-generated="progress"] {
      all: initial !important; position: fixed !important; z-index: 2147483646 !important; pointer-events: none !important;
      width: 10px !important; height: 10px !important; box-sizing: border-box !important; border-radius: 50% !important;
      border: 1.5px solid rgba(228, 111, 82, .33) !important; border-inline-end-color: #c64d32 !important;
      animation: pagelingo-spin .75s linear infinite !important;
    }
    @keyframes pagelingo-spin { to { transform: rotate(1turn); } }
    @media (prefers-reduced-motion: reduce) { [data-flt-generated="progress"] { animation: none !important; } }
    ${buildBilingualRulesCss(normalized, ":root")}
  `;
  if (style.textContent !== nextCss) style.textContent = nextCss;
  if (isNew) (document.head ?? document.documentElement).append(style);
}

function pageTextSample(): string {
  const activeTranslator = translator;
  return sourceTextSample(
    document,
    4096,
    activeTranslator ? (node: Text) => activeTranslator.originalTextForNode(node) : undefined,
  );
}

async function detectPageLanguage(sampleOverride: string | null = null): Promise<PageLanguageInfo> {
  const declaredLanguage = normalizeDetectedLanguage(document.documentElement.lang);
  const sample = sampleOverride ?? pageTextSample();
  if (!sample) {
    return {
      declaredLanguage,
      detectedLanguage: null,
      effectiveLanguage: declaredLanguage,
      percentage: 0,
      isReliable: false,
      sampleLength: 0,
    };
  }
  try {
    const result = await browser.i18n.detectLanguage(sample);
    const top = result.languages?.[0];
    const detectedLanguage = normalizeDetectedLanguage(top?.language);
    const percentage = Math.round(top?.percentage ?? 0);
    const isReliable = Boolean(result.isReliable && sample.length >= 150 && percentage >= 60);
    return {
      declaredLanguage,
      detectedLanguage,
      effectiveLanguage: isReliable ? detectedLanguage : (declaredLanguage ?? detectedLanguage),
      percentage,
      isReliable,
      sampleLength: sample.length,
    };
  } catch {
    return {
      declaredLanguage,
      detectedLanguage: null,
      effectiveLanguage: declaredLanguage,
      percentage: 0,
      isReliable: false,
      sampleLength: sample.length,
    };
  }
}

function routeLocaleHint(): string | null {
  const segments = location.pathname.split("/").filter(Boolean).map((part) => part.toLowerCase());
  for (const segment of segments) {
    if (["en", "en-us", "en-gb", "en-ca", "en-au"].includes(segment)) return "en";
    if (["zh", "zh-cn", "zh-sg", "zh-hans"].includes(segment)) return "zh-Hans";
    if (["zh-tw", "zh-hk", "zh-mo", "zh-hant"].includes(segment)) return "zh-Hant";
  }
  return null;
}

async function resolveSourceLanguage(
  sourceLanguage: string,
  targetLanguage: string | null = null,
  manualOverride = false,
): Promise<string> {
  if (sourceLanguage !== "auto") {
    return normalizeDetectedLanguage(sourceLanguage) ?? sourceLanguage;
  }
  const normalizedTarget = targetLanguage ? (normalizeDetectedLanguage(targetLanguage) ?? targetLanguage) : null;
  // Explicit locale routes are the strongest automatic source-language signal.
  // This is especially important for bilingual SPA docs whose shell/sidebar can be
  // rendered in the target language while the current article is under /en/.
  const routeLanguage = routeLocaleHint();
  if (routeLanguage && (!manualOverride || routeLanguage !== normalizedTarget)) return routeLanguage;
  const declaredLanguage = normalizeDetectedLanguage(document.documentElement.lang);
  if (declaredLanguage && (!manualOverride || !normalizedTarget || declaredLanguage !== normalizedTarget)) {
    return declaredLanguage;
  }
  const info = await detectPageLanguage();
  const detected = info.detectedLanguage ?? info.effectiveLanguage;
  if (detected && (!manualOverride || !normalizedTarget || detected !== normalizedTarget)) {
    return detected;
  }
  // Mixed-language page (e.g. Chinese webmail containing English emails):
  // strip text already in targetLanguage and detect the dominant foreign language.
  if (manualOverride && normalizedTarget) {
    const foreignSample = extractForeignTextSample(document, normalizedTarget);
    const foreignLanguage = await detectForeignLanguageFromSample(foreignSample, normalizedTarget);
    if (foreignLanguage) return foreignLanguage;
  }
  if (declaredLanguage) return declaredLanguage;
  if (detected) return detected;
  throw new Error("无法可靠识别当前页面语言，请手动选择原文语言");
}

async function assertCanTranslate(
  sourceLanguage: string,
  targetLanguage: string,
  fallbackMessage: string,
): Promise<void> {
  const response = await sendRuntimeMessage<{
    ok?: boolean;
    supported?: boolean;
    reason?: string;
    error?: string;
  }>({ type: "can-translate", sourceLanguage, targetLanguage });
  if (response?.ok === false && typeof response.error === "string") throw new Error(response.error);
  if (response?.ok === true && response.supported === true) return;
  if (response?.reason === "external-consent-required") {
    throw new Error("外部翻译引擎尚未授权数据权限，请在设置页授权后再试");
  }
  throw new Error(fallbackMessage);
}

async function translationRouteReady(sourceLanguage: string, targetLanguage: string): Promise<boolean> {
  const response = await sendRuntimeMessage<{ ok?: boolean; ready?: boolean }>({
    type: "is-translation-ready",
    sourceLanguage,
    targetLanguage,
  });
  return response?.ok === true && response.ready === true;
}

function targetLooksChinese(targetLanguage: string): boolean {
  const normalized = normalizeDetectedLanguage(targetLanguage);
  return normalized === "zh-Hans" || normalized === "zh-Hant";
}

function chineseScriptStats(value: string): { chars: number; han: number; kana: number; letters: number } {
  const chars = Array.from(String(value || "").replace(/\s+/g, ""));
  let han = 0;
  let kana = 0;
  let letters = 0;
  for (const ch of chars) {
    if (/\p{Script=Han}/u.test(ch)) han += 1;
    else if (/[\p{Script=Hiragana}\p{Script=Katakana}]/u.test(ch)) kana += 1;
    if (/\p{L}/u.test(ch)) letters += 1;
  }
  return { chars: chars.length, han, kana, letters };
}

function looksLikeChineseText(value: string): boolean {
  const { chars, han, kana, letters } = chineseScriptStats(value);
  if (chars < 8 || han < 6 || kana > Math.max(2, han * 0.18)) return false;
  return han / Math.max(letters, 1) >= 0.28;
}

function looksLikeChineseFragment(value: string): boolean {
  const { han, kana, letters } = chineseScriptStats(value);
  if (han < 3 || kana > Math.max(1, han * 0.18)) return false;
  return han / Math.max(letters, 1) >= 0.42;
}

function looksLikeLatinDominantText(value: string): boolean {
  const chars = Array.from(String(value || ""));
  let latin = 0;
  let letters = 0;
  let han = 0;
  for (const ch of chars) {
    if (/\p{L}/u.test(ch)) letters += 1;
    if (/\p{Script=Latin}/u.test(ch)) latin += 1;
    if (/\p{Script=Han}/u.test(ch)) han += 1;
  }
  if (letters < 24) return false;
  return latin / letters >= 0.72 && han / letters < 0.12;
}

function routeLooksEnglish(): boolean {
  return /(?:^|\/)en(?:\/|$)/i.test(location.pathname);
}

async function detectRootLanguage(root: HTMLElement): Promise<string | null> {
  const closestLangEl = root.lang ? root : root.closest<HTMLElement>("[lang]");
  const declared = closestLangEl && closestLangEl !== document.documentElement
    ? normalizeDetectedLanguage(closestLangEl.lang)
    : null;
  if (declared) return declared;
  const sample = sourceFingerprint(root, { excludeNestedRoots: true }).replace(/\s+/g, " ").trim().slice(0, 1200);
  if (sample.length < 24) return null;
  try {
    const result = await browser.i18n.detectLanguage(sample);
    const top = result.languages?.[0];
    if (!top || (top.percentage ?? 0) < 55) return null;
    return normalizeDetectedLanguage(top.language);
  } catch {
    return null;
  }
}

let autoTranslateGeneration = 0;
let autoTranslateInFlightGeneration = -1;
let autoTranslateInFlightPromise: Promise<void> | null = null;
let activeTranslationIsAutomatic = false;
let activeTranslationSourceLanguage: string | null = null;
let activeTranslationTargetLanguage: string | null = null;
let activeAutomaticSettingsSignature: string | null = null;
const relativeTimeLocalizer = new RelativeTimeLocalizer(document);

function relativeTimeLocale(targetLanguage: string): string {
  const normalized = normalizeDetectedLanguage(targetLanguage) ?? targetLanguage;
  if (normalized === "zh-Hans") return "zh-CN";
  if (normalized === "zh-Hant") return "zh-TW";
  return normalized;
}

function startRelativeTimeLocalization(targetLanguage: string): void {
  const locale = relativeTimeLocale(targetLanguage);
  if (!locale) return;
  relativeTimeLocalizer.start(locale);
}

function stopRelativeTimeLocalization(): void {
  relativeTimeLocalizer.stop();
}

async function translatePage(
  sourceLanguage: string,
  targetLanguage: string,
  expectedAutoGeneration: number | null = null,
  manualOverride = false,
  bypassCache = false,
): Promise<number> {
  const stale = (): boolean => expectedAutoGeneration !== null && expectedAutoGeneration !== autoTranslateGeneration;
  const settings = await loadSettings();
  if (stale()) return 0;
  const normalizedTarget = normalizeDetectedLanguage(targetLanguage) ?? targetLanguage;
  const resolvedSource = (sourceLanguage === "auto" && translator && activeTranslationSourceLanguage)
    ? activeTranslationSourceLanguage
    : await resolveSourceLanguage(sourceLanguage, normalizedTarget, manualOverride);
  if (stale()) return 0;
  if (resolvedSource === normalizedTarget) return 0;
  await assertCanTranslate(
    resolvedSource,
    normalizedTarget,
    `当前本地模型不支持 ${languageLabel(resolvedSource)} → ${languageLabel(normalizedTarget)}`,
  );
  if (stale()) return 0;
  ensureStyle(settings.bilingualStyle);
  stopRelativeTimeLocalization();
  translator?.restore();
  restoreNavigationLayout();
  const automaticPass = expectedAutoGeneration !== null && !manualOverride;
  activeTranslationIsAutomatic = automaticPass;
  activeTranslationSourceLanguage = resolvedSource;
  activeTranslationTargetLanguage = normalizedTarget;
  activeAutomaticSettingsSignature = automaticPass
    ? automaticTranslationSettingsSignature(settings, routeLocaleHint(), resolvedSource)
    : null;
  const navigationHold = settings.displayMode === "translation"
    ? freezeNavigationLayout()
    : null;
  if (navigationHold) {
    startRelativeTimeLocalization(normalizedTarget);
  }
  const shouldTranslateRoot = async (root: HTMLElement): Promise<boolean> => {
    // Inspect only source text. LI/TD/TH keep the generated translation inside the root;
    // using innerText here would mistake our own Chinese output for source-language content
    // and immediately remove the translation on the next mutation/rescan.
    const rootText = sourceFingerprint(root, { excludeNestedRoots: true }).replace(/\s+/g, " ").trim();
    if (fragmentAlreadyInTargetScript(rootText, normalizedTarget)) return false;
    if (targetLooksChinese(normalizedTarget) && looksLikeChineseFragment(rootText)) return false;
    // A direct user action outranks automatic language/site rules. Keep only the
    // per-block target-language safety check above so already-target-language fragments
    // (such as Chinese webmail menus/labels) are not sent through an English→Chinese model.
    if (manualOverride) return true;
    if (settings.neverTranslateLanguages.length === 0) return true;
    const rootLanguage = await detectRootLanguage(root);
    if (!rootLanguage) return true;
    if (rootLanguage === normalizedTarget) return false;
    return !settings.neverTranslateLanguages.includes(rootLanguage);
  };
  const pageTranslator = new PageTranslator(document, new RuntimeMessageProvider(), {
    sourceLanguage: resolvedSource,
    targetLanguage: normalizedTarget,
    showProgress: true,
    displayMode: settings.displayMode,
    bilingualStyle: settings.bilingualStyle,
    shouldTranslateRoot,
    terminology: parseTerminology(
      settings.glossaryCollections,
      resolvedSource,
      normalizedTarget,
      settings.builtinGlossaryEnabled,
      settings.enabledBuiltinDomains,
    ),
    bypassCache,
  });
  translator = pageTranslator;
  syncRouteWatchInterval();
  let count = 0;
  try {
    count = await pageTranslator.translateAll(document.body, true);
    // Cleanup belongs to the lifecycle that performed the reset/replacement.
    // A stale pass must not call restore() here because restore() sweeps generated
    // translation DOM across the document and could erase replacement results.
    if (stale() || translator !== pageTranslator) return 0;
    if (count === 0 && pageTranslator.failedCount > 0) {
      throw new Error(pageTranslator.firstFailure ?? "翻译未完成，已保留原文");
    }
    pageTranslator.observe();
    pageTranslator.observeTooltips();
    return count;
  } finally {
    if (navigationHold) releaseNavigationLayoutAfterPaint(navigationHold);
    if (translator === pageTranslator) publishEdgePageMenuState();
  }
}

let imageRuntimePromise: Promise<PageLingoImageRuntime> | null = null;

async function ensureImageRuntime(): Promise<PageLingoImageRuntime> {
  if (contentScope.__pagelingoImageRuntime) return contentScope.__pagelingoImageRuntime;
  if (!imageRuntimePromise) {
    imageRuntimePromise = sendRuntimeMessage<{ ok?: boolean; error?: string }>({
      type: "ensure-content-script",
      feature: "image-translation",
    })
      .then((response) => {
        if (!response?.ok) {
          throw new Error(response?.error ?? "无法加载图片翻译模块");
        }
        const runtime = contentScope.__pagelingoImageRuntime;
        if (!runtime) throw new Error("图片翻译模块初始化失败");
        return runtime;
      })
      .finally(() => {
        imageRuntimePromise = null;
      });
  }
  return imageRuntimePromise;
}

const KNOWN_VIDEO_HOST_RE = /(?:^|\.)(?:youtube\.com|youtu\.be|youtube-nocookie\.com|bilibili\.com)$/i;
let videoSubtitleEnabled = false;
let videoFeatureRequested = false;
let videoMediaListenersAttached = false;

function pageMayHaveVideo(): boolean {
  if (KNOWN_VIDEO_HOST_RE.test(location.hostname)) return true;
  return Boolean(document.querySelector("video"));
}

function requestVideoSubtitleScript(): void {
  if (videoFeatureRequested || contentScope.__pagelingoVideoSubtitlesLoaded) return;
  videoFeatureRequested = true;
  void sendRuntimeMessage<{ ok?: boolean }>({
    type: "ensure-content-script",
    feature: "video-subtitles",
  }).then((response) => {
    if (!response?.ok) videoFeatureRequested = false;
  }).catch(() => {
    videoFeatureRequested = false;
  });
}

function handleDynamicVideoEvent(event: Event): void {
  if (videoSubtitleEnabled && event.target instanceof HTMLVideoElement) {
    requestVideoSubtitleScript();
  }
}

function syncVideoSubtitleLoader(enabled: boolean): void {
  videoSubtitleEnabled = enabled;
  if (!enabled) return;
  if (pageMayHaveVideo()) {
    requestVideoSubtitleScript();
    return;
  }
  if (!videoMediaListenersAttached) {
    videoMediaListenersAttached = true;
    document.addEventListener("loadedmetadata", handleDynamicVideoEvent, { capture: true, passive: true });
    document.addEventListener("play", handleDynamicVideoEvent, { capture: true, passive: true });
  }
}

let pageToastTimer: ReturnType<typeof setTimeout> | null = null;

function showPageToast(message: string, isError = false): void {
  if (!document.body || !message) return;
  let toast = document.getElementById("pagelingo-page-toast");
  if (!toast) {
    toast = document.createElement("div");
    toast.id = "pagelingo-page-toast";
    toast.dataset.fltGenerated = "toast";
    toast.setAttribute("role", "status");
    toast.style.cssText = [
      "all:initial!important",
      "position:fixed!important",
      "left:50%!important",
      "bottom:24px!important",
      "transform:translateX(-50%)!important",
      "z-index:2147483647!important",
      "padding:9px 16px!important",
      "border-radius:10px!important",
      "font-family:system-ui,-apple-system,'Segoe UI',sans-serif!important",
      "font-size:13px!important",
      "line-height:1.45!important",
      "box-shadow:0 10px 28px rgba(0,0,0,.24)!important",
      "pointer-events:none!important",
      "max-width:min(420px,calc(100vw - 32px))!important",
      "text-align:center!important",
    ].join(";");
    document.body.append(toast);
  }
  toast.style.setProperty("background", isError ? "#991b1b" : "#201e1c", "important");
  toast.style.setProperty("color", "#fff", "important");
  toast.textContent = message;
  if (pageToastTimer) clearTimeout(pageToastTimer);
  pageToastTimer = setTimeout(() => {
    toast?.remove();
    pageToastTimer = null;
  }, isError ? 3600 : 1800);
}

function restoreCurrentPage(): void {
  translator?.restore();
  translator = null;
  publishEdgePageMenuState();
  selectionTranslator.closePopover();
  for (const el of Array.from(document.querySelectorAll('[data-pagelingo-selection-inline="true"]'))) el.remove();
  activeTranslationIsAutomatic = false;
  activeTranslationSourceLanguage = null;
  activeTranslationTargetLanguage = null;
  activeAutomaticSettingsSignature = null;
  stopRelativeTimeLocalization();
  restoreNavigationLayout();
  document.getElementById("flt-style")?.remove();
  syncRouteWatchInterval();
}

async function togglePageTranslation(): Promise<{ translated: boolean; count: number }> {
  if (translator) {
    restoreCurrentPage();
    return { translated: false, count: 0 };
  }
  const settings = await loadSettings();
  try {
    const count = await translatePage("auto", settings.targetLanguage, null, true);
    return { translated: true, count };
  } catch (error) {
    const msg = error instanceof Error ? error.message : String(error);
    showPageToast(msg, true);
    throw error;
  }
}

browser.runtime.onMessage.addListener(async (rawMessage: unknown) => {
  const message = (rawMessage ?? {}) as ContentRuntimeMessage;
  if (message.type === "image-translation-progress") {
    if (typeof message.status === "string") {
      contentScope.__pagelingoImageRuntime?.handleProgress(
        typeof message.requestId === "string" ? message.requestId : undefined,
        message.status,
        typeof message.progress === "number" ? message.progress : undefined,
      );
    }
    return { ok: true };
  }
  if (message.type === "translate-image") {
    try {
      if (typeof message.srcUrl !== "string") throw new Error("图片地址无效");
      const imageRuntime = await ensureImageRuntime();
      await imageRuntime.translateImage(message.srcUrl);
      return { ok: true, translated: true };
    } catch (error) {
      return { ok: false, error: error instanceof Error ? error.message : String(error) };
    }
  }
  if (message.type === "toggle-image-translation") {
    try {
      if (typeof message.srcUrl !== "string") throw new Error("图片地址无效");
      const imageRuntime = await ensureImageRuntime();
      const translated = await imageRuntime.toggleImageTranslation(message.srcUrl);
      return { ok: true, translated };
    } catch (error) {
      return { ok: false, error: error instanceof Error ? error.message : String(error) };
    }
  }
  if (message.type === "get-context-menu-state") {
    const imageTranslated = typeof message.srcUrl === "string"
      ? Boolean(contentScope.__pagelingoImageRuntime?.isImageTranslated(message.srcUrl))
      : false;
    return {
      ok: true,
      pageTranslated: Boolean(translator),
      imageTranslated,
    };
  }
  if (message.type === "translate-selection") {
    try {
      const selectionText = typeof message.selectionText === "string" ? message.selectionText : undefined;
      void selectionTranslator.translateSelection(selectionText);
      return { ok: true };
    } catch (error) {
      return { ok: false, error: error instanceof Error ? error.message : String(error) };
    }
  }
  if (message.type === "toggle-page-translation") {
    try {
      const result = await togglePageTranslation();
      return { ok: true, ...result };
    } catch (error) {
      return { ok: false, error: error instanceof Error ? error.message : String(error) };
    }
  }
  if (message.type === "ping") return { ok: true };
  if (message.type === "get-dom-translation-telemetry") {
    try {
      if (!document.body) throw new Error("页面主体尚未就绪");
      return { ok: true, telemetry: collectTranslationTelemetry(document.body) };
    } catch (error) {
      return { ok: false, error: error instanceof Error ? error.message : String(error) };
    }
  }
  if (message.type === "get-page-language") {
    const language: PageLanguageInfo = translator && activeTranslationSourceLanguage
      ? {
        declaredLanguage: activeTranslationSourceLanguage,
        detectedLanguage: activeTranslationSourceLanguage,
        effectiveLanguage: activeTranslationSourceLanguage,
        percentage: 100,
        isReliable: true,
        sampleLength: 0,
      }
      : await detectPageLanguage();
    return { ok: true, pageTranslated: Boolean(translator), language };
  }
  if (message.type === "translate-page") {
    try {
      const settings = await loadSettings();
      const sourceLang = typeof message.sourceLanguage === "string" ? message.sourceLanguage : "auto";
      const targetLang = typeof message.targetLanguage === "string" ? message.targetLanguage : settings.targetLanguage;
      const count = await translatePage(
        sourceLang,
        targetLang,
        null,
        true,
        message.bypassCache === true,
      );
      return { ok: true, count, failedCount: translator?.failedCount ?? 0 };
    } catch (error) {
      return { ok: false, error: error instanceof Error ? error.message : String(error) };
    }
  }
  if (message.type === "restore-page") {
    restoreCurrentPage();
    return { ok: true };
  }
  return undefined;
});

void loadSettings().then((settings) => {
  selectionTranslator.setQuickButtonEnabled(settings.selectionQuickTranslateButton);
  syncVideoSubtitleLoader(settings.videoSubtitle.enabled);
}).catch(() => {});

browser.storage.onChanged.addListener((changes, areaName) => {
  if (areaName !== "local") return;
  if (changes.selectionQuickTranslateButton) {
    selectionTranslator.setQuickButtonEnabled(changes.selectionQuickTranslateButton.newValue === true);
  }
  if (changes.videoSubtitle) {
    const nextVideo = changes.videoSubtitle.newValue as { enabled?: unknown } | undefined;
    syncVideoSubtitleLoader(nextVideo?.enabled === true);
  }
  if (!translator) return;
  if (changes.displayMode) {
    const mode = normalizeDisplayMode(changes.displayMode.newValue);
    const navigationHold = mode === "translation" ? freezeNavigationLayout() : null;
    if (mode === "translation") {
      if (activeTranslationTargetLanguage) startRelativeTimeLocalization(activeTranslationTargetLanguage);
    } else {
      restoreNavigationLayout();
      stopRelativeTimeLocalization();
    }
    translator.setDisplayMode(mode);
    if (navigationHold) releaseNavigationLayoutAfterPaint(navigationHold);
  }
  if (changes.bilingualStyle) {
    const nextStyle = normalizeBilingualStyle(changes.bilingualStyle.newValue);
    ensureStyle(nextStyle);
    translator.setBilingualStyle(nextStyle);
  }
});

const AUTO_TRANSLATION_INVALIDATING_SETTINGS = new Set([
  "autoTranslateEnabled",
  "targetLanguage",
  "neverTranslateSites",
  "alwaysTranslateSites",
  "neverTranslateLanguages",
  "alwaysTranslateLanguages",
  "builtinGlossaryEnabled",
  "enabledBuiltinDomains",
  "glossaryCollections",
]);

let autoTranslateArmedForPage = false;
let routeWatchTimer: ReturnType<typeof setInterval> | null = null;

function syncRouteWatchInterval(): void {
  if (window.top !== window) return;
  const shouldWatch = Boolean(translator || autoTranslateArmedForPage);
  if (shouldWatch && routeWatchTimer === null) {
    routeWatchTimer = setInterval(() => {
      if (document.hidden) return;
      noticePossibleRouteChange();
    }, 400);
  } else if (!shouldWatch && routeWatchTimer !== null) {
    clearInterval(routeWatchTimer);
    routeWatchTimer = null;
  }
}

function isAutoTranslateArmed(settings: PageLingoSettings): boolean {
  if (isSiteListed(location.hostname, settings.neverTranslateSites)) return false;
  return Boolean(
    settings.autoTranslateEnabled
    || isSiteListed(location.hostname, settings.alwaysTranslateSites)
    || settings.alwaysTranslateLanguages.length > 0,
  );
}

browser.storage.onChanged.addListener((changes, areaName) => {
  if (areaName !== "local") return;
  if (!Object.keys(changes).some((key) => AUTO_TRANSLATION_INVALIDATING_SETTINGS.has(key))) return;
  void loadSettings().then((settings) => {
    autoTranslateArmedForPage = isAutoTranslateArmed(settings);
    syncRouteWatchInterval();
  }).catch(() => {});
  if (!automaticTranslationLifecyclePending(activeTranslationIsAutomatic, autoTranslateInFlightGeneration)) return;
  autoTranslateGeneration += 1;
  routeRescanGeneration += 1;
  clearRouteRescanTimers();
  softResetForRoute();
  void maybeAutoTranslate(autoTranslateGeneration);
});

async function resolveAutomaticSourceLanguage(targetLanguage: string): Promise<{
  sourceLanguage: string | null;
  routeLanguage: string | null;
  info: PageLanguageInfo | null;
}> {
  // Translation-only mode mutates text nodes in place; source detection must ignore
  // PageLingo's generated/mutated target-language nodes and read the underlying source text.
  const sample = pageTextSample();
  const routeLanguage = routeLocaleHint();
  // Never let a target-language shell/sidebar veto an explicit source-locale route.
  // /en/ pages can legitimately contain Chinese navigation while the article remains English.
  if (targetLooksChinese(targetLanguage) && looksLikeChineseText(sample) && !routeLanguage) {
    return { sourceLanguage: null, routeLanguage, info: null };
  }
  const info = await detectPageLanguage(sample);
  let sourceLanguage = routeLanguage ?? info.declaredLanguage ?? info.effectiveLanguage;
  // An explicit page locale is a stronger hint than statistical detection when its
  // script agrees with the visible text. Technical documentation can contain enough
  // package names, commands, hashes and identifiers for browser.i18n.detectLanguage()
  // to confidently misclassify English as another Latin-script language. In that case
  // trusting the detector makes PageLingo probe the wrong model route and silently skip
  // automatic translation. Preserve a declared English locale (or an /en/ route) when
  // the current article is overwhelmingly Latin text.
  if (looksLikeLatinDominantText(sample) && (info.declaredLanguage === "en" || routeLooksEnglish())) {
    sourceLanguage = "en";
  }
  // Bilingual SPAs can briefly keep the previous locale's <html lang> while the new
  // route content is already rendered. If a stale Chinese declaration survives while
  // the article is clearly Latin text, prefer a non-target detector result, then /en/.
  else if (targetLooksChinese(targetLanguage) && sourceLanguage === targetLanguage && looksLikeLatinDominantText(sample)) {
    const detected = info.detectedLanguage;
    sourceLanguage = detected && detected !== targetLanguage
      ? detected
      : (routeLooksEnglish() ? "en" : sourceLanguage);
  }
  return { sourceLanguage, routeLanguage, info };
}

async function runAutoTranslate(generation: number): Promise<void> {
  if (window.top !== window || generation !== autoTranslateGeneration) return;
  const settings = await loadSettings();
  if (generation !== autoTranslateGeneration) return;
  const armed = isAutoTranslateArmed(settings);
  autoTranslateArmedForPage = armed;
  syncRouteWatchInterval();
  if (!armed) return;
  const targetLanguage = normalizeDetectedLanguage(settings.targetLanguage) ?? settings.targetLanguage;
  const alwaysSite = isSiteListed(location.hostname, settings.alwaysTranslateSites);
  const resolved = await resolveAutomaticSourceLanguage(targetLanguage);
  if (generation !== autoTranslateGeneration) return;
  let { sourceLanguage } = resolved;
  const { info } = resolved;
  if (alwaysSite && (!sourceLanguage || sourceLanguage === targetLanguage)) {
    const foreignSample = extractForeignTextSample(document, targetLanguage);
    sourceLanguage = await detectForeignLanguageFromSample(foreignSample, targetLanguage);
    if (generation !== autoTranslateGeneration) return;
  }
  if (!sourceLanguage || sourceLanguage === targetLanguage) return;
  if (!alwaysSite && settings.neverTranslateLanguages.includes(sourceLanguage)) return;
  const explicitAlways = alwaysSite || settings.alwaysTranslateLanguages.includes(sourceLanguage);
  if (!explicitAlways) {
    if (!settings.autoTranslateEnabled) return;
    if (!await translationRouteReady(sourceLanguage, targetLanguage)) {
      console.info("[PageLingo] Automatic translation skipped: route not ready", {
        declaredLanguage: info?.declaredLanguage ?? null,
        detectedLanguage: info?.detectedLanguage ?? null,
        effectiveLanguage: info?.effectiveLanguage ?? null,
        sourceLanguage,
        targetLanguage,
        detectorReliable: info?.isReliable ?? false,
        detectorPercentage: info?.percentage ?? 0,
      });
      return;
    }
    if (generation !== autoTranslateGeneration) return;
  }
  try {
    await translatePage(sourceLanguage, targetLanguage, generation);
  } catch (error) {
    if (generation === autoTranslateGeneration) {
      console.warn("[PageLingo] Automatic translation failed", error);
    }
  }
}

function maybeAutoTranslate(generation = autoTranslateGeneration): Promise<void> {
  if (autoTranslateInFlightPromise && autoTranslateInFlightGeneration === generation) {
    return autoTranslateInFlightPromise;
  }
  const promise = runAutoTranslate(generation);
  autoTranslateInFlightGeneration = generation;
  autoTranslateInFlightPromise = promise.finally(() => {
    if (autoTranslateInFlightPromise === promise || autoTranslateInFlightGeneration === generation) {
      autoTranslateInFlightPromise = null;
      autoTranslateInFlightGeneration = -1;
    }
  });
  return autoTranslateInFlightPromise;
}

// Treat SPA navigation as a fresh translation lifecycle. Reusing records across routes is
// unsafe because frameworks frequently keep the same DOM nodes and mutate their text. That can
// leave stale fingerprints/in-flight work attached to the new page and cause partial translation.
// A soft reset restores the source DOM, invalidates old async work, releases old navigation-slot
// widths, then rebuilds translation state for the current route. Later passes only rescan newly
// settled content.
let lastObservedUrl = location.href;
let routeRescanGeneration = 0;
let routeRescanTimers: Array<ReturnType<typeof setTimeout>> = [];

function clearRouteRescanTimers(): void {
  for (const timer of routeRescanTimers) clearTimeout(timer);
  routeRescanTimers = [];
}

function softResetForRoute(): void {
  translator?.restore();
  translator = null;
  publishEdgePageMenuState();
  activeTranslationIsAutomatic = false;
  activeTranslationSourceLanguage = null;
  activeTranslationTargetLanguage = null;
  activeAutomaticSettingsSignature = null;
  stopRelativeTimeLocalization();
  restoreNavigationLayout();
  document.getElementById("flt-style")?.remove();
  syncRouteWatchInterval();
}

function preserveTranslationAcrossRoute(): boolean {
  return Boolean(
    translator
    && (!activeTranslationIsAutomatic || location.hostname.toLowerCase() === "github.com"),
  );
}

let routeRescanInFlight = false;
let routeRescanQueuedGeneration = -1;

async function rescanAfterRouteChange(generation: number): Promise<void> {
  if (generation !== routeRescanGeneration || window.top !== window) return;
  if (routeRescanInFlight) {
    routeRescanQueuedGeneration = Math.max(routeRescanQueuedGeneration, generation);
    return;
  }
  routeRescanInFlight = true;
  try {
    const settings = await loadSettings();
    if (generation !== routeRescanGeneration) return;
    let currentSourceLanguage: string | null = null;
    let currentRouteLanguage = routeLocaleHint();
    if (translator && activeTranslationIsAutomatic) {
      const targetLanguage = normalizeDetectedLanguage(settings.targetLanguage) ?? settings.targetLanguage;
      const resolved = await resolveAutomaticSourceLanguage(targetLanguage);
      if (generation !== routeRescanGeneration) return;
      currentSourceLanguage = resolved.sourceLanguage;
      currentRouteLanguage = resolved.routeLanguage;
    }
    const currentAutomaticSignature = automaticTranslationSettingsSignature(
      settings,
      currentRouteLanguage,
      currentSourceLanguage,
    );
    if (
      translator
      && activeTranslationIsAutomatic
      && activeAutomaticSettingsSignature !== currentAutomaticSignature
    ) {
      softResetForRoute();
    }
    const manual = Boolean(translator && !activeTranslationIsAutomatic);
    if (!manual && isSiteListed(location.hostname, settings.neverTranslateSites)) return;
    const alwaysSite = isSiteListed(location.hostname, settings.alwaysTranslateSites);
    if (!manual && !alwaysSite && !settings.autoTranslateEnabled && settings.alwaysTranslateLanguages.length === 0) {
      return;
    }
    if (!translator) {
      await maybeAutoTranslate(autoTranslateGeneration);
      return;
    }
    // New navigation nodes can arrive after the first route render. Preserve their original
    // source-language box widths before translating any newly discovered roots.
    const navigationHold = settings.displayMode === "translation"
      ? freezeNavigationLayout(false)
      : null;
    if (navigationHold && activeTranslationTargetLanguage) {
      startRelativeTimeLocalization(activeTranslationTargetLanguage);
    }
    try {
      await translator.translateAll(document.body);
      translator.observe();
      translator.observeTooltips();
    } finally {
      if (navigationHold) releaseNavigationLayoutAfterPaint(navigationHold);
    }
  } catch (error) {
    console.warn("[PageLingo] SPA translation rescan failed", error);
  } finally {
    routeRescanInFlight = false;
    const nextGeneration = routeRescanQueuedGeneration;
    routeRescanQueuedGeneration = -1;
    if (nextGeneration === routeRescanGeneration) {
      void rescanAfterRouteChange(nextGeneration);
    }
  }
}

function scheduleRouteResetAndRescan(): void {
  if (!translator && !autoTranslateArmedForPage) return;
  routeRescanGeneration += 1;
  autoTranslateGeneration += 1;
  const generation = routeRescanGeneration;
  clearRouteRescanTimers();
  // GitHub is a Turbo/SPA app whose persistent repository navigation is frequently
  // re-rendered after the first automatic translation pass. Restoring the whole page
  // here creates a visible English flash and can leave the persistent navigation in
  // English if the later automatic pass is skipped. Keep the active automatic
  // translator alive on GitHub and let its MutationObserver + settlement rescans
  // translate only the route content that actually changed.
  if (!preserveTranslationAcrossRoute()) {
    softResetForRoute();
  }
  // Early rebuild plus two settlement passes; MutationObserver covers incremental updates between passes.
  routeRescanTimers = [120, 650, 1800].map((delay) => setTimeout(() => {
    void rescanAfterRouteChange(generation);
  }, delay));
}

function noticePossibleRouteChange(): void {
  const currentUrl = location.href;
  if (currentUrl === lastObservedUrl) return;
  lastObservedUrl = currentUrl;
  scheduleRouteResetAndRescan();
}

if (window.top === window) {
  window.addEventListener("popstate", () => { setTimeout(noticePossibleRouteChange, 0); }, { passive: true });
  window.addEventListener("hashchange", () => { setTimeout(noticePossibleRouteChange, 0); }, { passive: true });
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden) noticePossibleRouteChange();
  }, { passive: true });
  document.addEventListener("click", (event) => {
    if (!translator && !autoTranslateArmedForPage) return;
    const target = event.target instanceof Element ? event.target.closest("a[href]") : null;
    if (!(target instanceof HTMLAnchorElement)) return;
    try {
      const next = new URL(target.href, location.href);
      if (next.origin === location.origin && next.href !== location.href) {
        setTimeout(noticePossibleRouteChange, 0);
        setTimeout(noticePossibleRouteChange, 120);
      }
    } catch {}
  }, true);
}

void maybeAutoTranslate(autoTranslateGeneration);
