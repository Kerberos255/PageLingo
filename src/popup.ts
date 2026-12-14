import { isEdgeEdition, localTranslationEngineLabel } from "./shared/edition";
import {
  isSiteListed,
  languageLabel,
  loadSettings,
  normalizeDetectedLanguage,
  saveDisplayMode,
  saveSiteRules,
  saveTargetLanguage,
  type DisplayMode,
} from "./shared/settings";
import { sendRuntimeMessage } from "./shared/runtime-message";
import { sendMainFrameMessage, sendAllVisibleFramesMessage } from "./shared/main-frame-message";
import { requestExternalTranslationConsent } from "./shared/data-consent";
import {
  BUILTIN_GOOGLE_ENGINE_ID,
  BUILTIN_MICROSOFT_ENGINE_ID,
  LOCAL_TRANSLATION_ENGINE_ID,
  isBuiltinFreeEngineId,
} from "./shared/translation-engine-settings";
import {
  applyTerminologyCorrectionsHtml,
  escapeHtml,
  parseTerminology,
  protectTerminologyHtml,
  restoreTerminologyHtml,
  terminologyForText,
} from "./core/rich-segment";
import { RuntimeMessageProvider } from "./providers/runtime-message-provider";
import { parseHtmlBody } from "./shared/html-parser";
import { protectLeadingListMarkerText, restoreLeadingListMarkerText } from "./core/list-marker-preserve";
import {
  createBoundedTextResizeController,
  createPopupPopoverController,
  type PopupPopoverBinding,
} from "./popup-ui";

const statusEl = document.querySelector<HTMLElement>("#status");
const offlinePackHint = isEdgeEdition() ? document.querySelector<HTMLElement>("#offline-pack-hint") : null;
let packHintCheck = 0;
const translate = document.querySelector<HTMLButtonElement>("#translate");
const restore = document.querySelector<HTMLButtonElement>("#restore");
const settingsButton = document.querySelector<HTMLButtonElement>("#settings");
const openReaderButton = document.querySelector<HTMLButtonElement>("#open-reader");
const pdfOpenBanner = document.querySelector<HTMLElement>("#pdf-open-banner");
const openCurrentPdfButton = document.querySelector<HTMLButtonElement>("#open-current-pdf");
const tabButtons = Array.from(document.querySelectorAll<HTMLButtonElement>("[data-popup-tab]"));
const panelPage = document.querySelector<HTMLElement>("#popup-panel-page");
const panelText = document.querySelector<HTMLElement>("#popup-panel-text");
const sourceSelect = document.querySelector<HTMLSelectElement>("#source-language");
const targetSelect = document.querySelector<HTMLSelectElement>("#target-language");
const engineSelect = document.querySelector<HTMLSelectElement>("#active-engine");
const siteAuto = document.querySelector<HTMLInputElement>("#site-auto");
const siteAutoHint = document.querySelector<HTMLElement>("#site-auto-hint");
const modeButtons = Array.from(document.querySelectorAll<HTMLButtonElement>("[data-display-mode]"));
const textSourceSelect = document.querySelector<HTMLSelectElement>("#text-source-language");
const textTargetSelect = document.querySelector<HTMLSelectElement>("#text-target-language");
const textSwapButton = document.querySelector<HTMLButtonElement>("#text-swap-language");
const textInput = document.querySelector<HTMLTextAreaElement>("#text-translate-input");
const textMeta = document.querySelector<HTMLElement>("#text-translate-meta");
const textClearButton = document.querySelector<HTMLButtonElement>("#text-translate-clear");
const textSubmitButton = document.querySelector<HTMLButtonElement>("#text-translate-submit");
const textResultWrap = document.querySelector<HTMLElement>("#text-translate-result-wrap");
const textResultEl = document.querySelector<HTMLElement>("#text-translate-result");
const textResultLangEl = document.querySelector<HTMLElement>("#text-translate-result-lang");
const textCopyButton = document.querySelector<HTMLButtonElement>("#text-translate-copy");
const textRetryButton = document.querySelector<HTMLButtonElement>("#text-translate-retry");
const textEngineSelect = document.querySelector<HTMLSelectElement>("#text-active-engine");
let currentHostname = "";
let currentTabUrl = "";
let neverTranslateSites: string[] = [];
let alwaysTranslateSites: string[] = [];
let neverTranslateLanguages: string[] = [];
let alwaysTranslateLanguages: string[] = [];
let globalAutoEnabled = false;
let detectedCode: string | null = null;
let storedTargetLanguage = "zh-Hans";
let lastTextDetectedLanguage: string | null = null;
let textTranslateSeq = 0;
let copyResetTimer: ReturnType<typeof setTimeout> | null = null;
let pageTranslated = false;
let pageActionInFlight = false;
let engineSwitchedSinceTranslate = false;
let lastTextTranslationKey = "";

function createPopoverBinding(
  select: HTMLSelectElement | null,
  triggerId: string,
  kind: "language" | "engine",
  direction: "down" | "up" = "down",
): PopupPopoverBinding | null {
  if (!select) return null;
  const trigger = document.querySelector<HTMLButtonElement>(`#${triggerId}`);
  const labelEl = trigger?.querySelector<HTMLElement>(".pl-trigger-label") ?? null;
  if (!trigger || !labelEl) return null;
  return { select, trigger, labelEl, kind, direction };
}

const popovers = createPopupPopoverController({
  bindings: [
    createPopoverBinding(sourceSelect, "source-language-trigger", "language", "down"),
    createPopoverBinding(targetSelect, "target-language-trigger", "language", "down"),
    createPopoverBinding(engineSelect, "active-engine-trigger", "engine", "down"),
    createPopoverBinding(textSourceSelect, "text-source-language-trigger", "language", "down"),
    createPopoverBinding(textTargetSelect, "text-target-language-trigger", "language", "down"),
    createPopoverBinding(textEngineSelect, "text-active-engine-trigger", "engine", "up"),
  ].filter((item): item is PopupPopoverBinding => Boolean(item)),
  langPopover: document.querySelector<HTMLElement>("#popup-lang-popover"),
  langSearch: document.querySelector<HTMLInputElement>("#popup-lang-search"),
  langList: document.querySelector<HTMLElement>("#popup-lang-list"),
  enginePopover: document.querySelector<HTMLElement>("#popup-engine-popover"),
  engineList: document.querySelector<HTMLElement>("#popup-engine-list"),
});

popovers.setEngineTagResolver((id) => {
  if (id === LOCAL_TRANSLATION_ENGINE_ID) return "离线";
  if (isBuiltinFreeEngineId(id)) return "在线";
  return "API";
});

const textResize = createBoundedTextResizeController({
  textInput,
  textResult: textResultEl,
  textResultWrap,
  inputGrip: document.querySelector<HTMLElement>("#text-input-resize-grip"),
  resultGrip: document.querySelector<HTMLElement>("#text-result-resize-grip"),
});

interface LanguageOption { code: string; label: string }
interface CatalogPackSummary { language: string; installed?: boolean; partial?: boolean }
interface CatalogResponse {
  ok?: boolean;
  catalog?: {
    sourceLanguages: LanguageOption[];
    targetLanguages: LanguageOption[];
    packs?: CatalogPackSummary[];
  };
}
interface EngineItemView {
  id: string;
  name: string;
  enabled: boolean;
  hasApiKey: boolean;
}
interface EngineStateResponse {
  ok?: boolean;
  state?: {
    activeEngineId: string;
    engines?: EngineItemView[];
  };
  error?: string;
}
interface LanguageResponse {
  ok?: boolean;
  pageTranslated?: boolean;
  language?: { effectiveLanguage?: string | null; detectedLanguage?: string | null; percentage?: number; isReliable?: boolean };
}

let activeEngineId = LOCAL_TRANSLATION_ENGINE_ID;
let configuredEngines: EngineItemView[] = [];

function setStatus(message: string, isError = false): void {
  if (!statusEl) return;
  statusEl.textContent = message;
  if (isError && message) statusEl.dataset.tone = "error";
  else delete statusEl.dataset.tone;
}

async function activeTab(): Promise<browser.tabs.Tab> {
  const [tab] = await browser.tabs.query({ active: true, currentWindow: true });
  if (!tab?.id) throw new Error("找不到当前标签页");
  return tab;
}

function isPdfTabUrl(rawUrl: string): boolean {
  if (!rawUrl) return false;
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:" && parsed.protocol !== "file:") return false;
    return /\.pdf$/i.test(parsed.pathname) || parsed.searchParams.get("format")?.toLowerCase() === "pdf";
  } catch {
    return false;
  }
}

function setActiveTab(tabName: "page" | "text"): void {
  popovers.close();
  for (const btn of tabButtons) {
    const active = btn.dataset.popupTab === tabName;
    btn.classList.toggle("active", active);
    btn.setAttribute("aria-selected", String(active));
  }
  if (panelPage) panelPage.hidden = tabName !== "page";
  if (panelText) panelText.hidden = tabName !== "text";
  if (tabName === "text") {
    textResize.enforceBudget("result");
    textInput?.focus();
  }
}

function populateEngineSelect(select: HTMLSelectElement | null): void {
  if (!select) return;
  select.replaceChildren();
  const builtins: Array<{ id: string; label: string }> = [
    { id: LOCAL_TRANSLATION_ENGINE_ID, label: localTranslationEngineLabel },
    { id: BUILTIN_MICROSOFT_ENGINE_ID, label: "微软翻译" },
    { id: BUILTIN_GOOGLE_ENGINE_ID, label: "Google 翻译" },
  ];
  for (const item of builtins) {
    const option = document.createElement("option");
    option.value = item.id;
    option.textContent = item.label;
    select.append(option);
  }
  for (const engine of configuredEngines.filter((item) => item.enabled)) {
    const option = document.createElement("option");
    option.value = engine.id;
    option.textContent = engine.name;
    select.append(option);
  }
  select.value = activeEngineId;
  if (select.value !== activeEngineId) {
    activeEngineId = LOCAL_TRANSLATION_ENGINE_ID;
    select.value = LOCAL_TRANSLATION_ENGINE_ID;
  }
}

function renderEngineSelect(): void {
  populateEngineSelect(engineSelect);
  populateEngineSelect(textEngineSelect);
  popovers.syncAll();
}

function applyEngineState(state: EngineStateResponse["state"]): void {
  if (!state) return;
  activeEngineId = typeof state.activeEngineId === "string" ? state.activeEngineId : LOCAL_TRANSLATION_ENGINE_ID;
  configuredEngines = Array.isArray(state.engines) ? state.engines : [];
  renderEngineSelect();
}

async function refreshEngines(): Promise<void> {
  if (!engineSelect) return;
  try {
    const response = await sendRuntimeMessage<EngineStateResponse>({ type: "get-translation-engines" });
    if (response?.ok && response.state) applyEngineState(response.state);
  } catch {
    renderEngineSelect();
  }
}

function engineLabel(id: string): string {
  if (id === LOCAL_TRANSLATION_ENGINE_ID) return localTranslationEngineLabel;
  if (id === BUILTIN_MICROSOFT_ENGINE_ID) return "微软翻译";
  if (id === BUILTIN_GOOGLE_ENGINE_ID) return "Google 翻译";
  return configuredEngines.find((item) => item.id === id)?.name ?? "外部翻译引擎";
}

let toggleShortcutLabel = "Alt+Q";

function syncTranslateButton(): void {
  if (!translate) return;
  const forceMode = pageTranslated && !engineSwitchedSinceTranslate;
  translate.textContent = forceMode ? "重新翻译" : "翻译本页";
  translate.title = forceMode
    ? "跳过缓存，重新翻译当前页面"
    : (toggleShortcutLabel ? `快捷键：${toggleShortcutLabel}（再按一次恢复原文）` : "");
}

async function switchEngine(nextId: string): Promise<void> {
  const previousId = activeEngineId;
  try {
    if (nextId !== LOCAL_TRANSLATION_ENGINE_ID) {
      const builtinFree = isBuiltinFreeEngineId(nextId);
      const engine = builtinFree ? null : configuredEngines.find((item) => item.id === nextId);
      if (!builtinFree && !engine) throw new Error("找不到所选翻译引擎");
      const granted = await requestExternalTranslationConsent(Boolean(engine?.hasApiKey));
      if (!granted) {
        if (engineSelect) engineSelect.value = previousId;
        if (textEngineSelect) textEngineSelect.value = previousId;
        popovers.syncAll();
        throw new Error("未授权向外部翻译服务发送网页内容");
      }
    }
    const response = await sendRuntimeMessage<EngineStateResponse>({ type: "set-active-translation-engine", id: nextId });
    if (!response?.ok || !response.state) {
      if (engineSelect) engineSelect.value = previousId;
      if (textEngineSelect) textEngineSelect.value = previousId;
      popovers.syncAll();
      throw new Error(response?.error ?? "切换翻译引擎失败");
    }
    applyEngineState(response.state);
    engineSwitchedSinceTranslate = true;
    await refreshLanguage();

    let translatedNow = pageTranslated;
    try {
      const tab = await activeTab();
      const menuState = await sendMainFrameMessage<{ ok?: boolean; pageTranslated?: boolean }>(tab.id!, { type: "get-context-menu-state" });
      translatedNow = menuState?.pageTranslated === true;
      pageTranslated = translatedNow;
    } catch {
      // Non-web tabs do not have a content script.
    }
    syncTranslateButton();
    if (statusEl && !statusEl.textContent?.startsWith("暂不支持")) {
      const label = engineLabel(activeEngineId);
      setStatus(translatedNow
        ? `已切换到 ${label}，可点击「翻译本页」重新翻译`
        : `已切换到 ${label}`);
    }
    if (panelText && !panelText.hidden && textInput?.value.trim() && textResultWrap && !textResultWrap.hidden) {
      void translateInputText();
    }
  } catch (error) {
    if (engineSelect) engineSelect.value = previousId;
    if (textEngineSelect) textEngineSelect.value = previousId;
    popovers.syncAll();
    const msg = error instanceof Error ? error.message : String(error);
    setStatus(msg, true);
    if (panelText && !panelText.hidden) setTextMeta(msg, true);
  }
}

function fillSelect(select: HTMLSelectElement | null, languages: LanguageOption[], includeAuto = false): void {
  if (!select) return;
  select.replaceChildren();
  if (includeAuto) {
    const option = document.createElement("option");
    option.value = "auto";
    option.textContent = "自动检测";
    select.append(option);
  }
  for (const language of languages) {
    const option = document.createElement("option");
    option.value = language.code;
    option.textContent = language.label;
    select.append(option);
  }
}

function setMode(mode: DisplayMode): void {
  for (const button of modeButtons) {
    const active = button.dataset.displayMode === mode;
    button.classList.toggle("active", active);
    button.setAttribute("aria-pressed", String(active));
  }
}

async function routeSupported(source: string, target: string): Promise<{ supported: boolean; reason?: string }> {
  if (source === target) return { supported: false, reason: "invalid-pair" };
  const response = await sendRuntimeMessage<{ ok?: boolean; supported?: boolean; reason?: string }>({
    type: "can-translate",
    sourceLanguage: source,
    targetLanguage: target,
  });
  return {
    supported: response?.ok === true && response.supported === true,
    ...(typeof response?.reason === "string" ? { reason: response.reason } : {}),
  };
}

async function showOfflinePackHint(source: string, target: string, check: number): Promise<void> {
  if (!offlinePackHint || activeEngineId !== LOCAL_TRANSLATION_ENGINE_ID) return;
  try {
    const result = await sendRuntimeMessage<{ ok?: boolean; ready?: boolean }>({
      type: "is-translation-ready", sourceLanguage: source, targetLanguage: target,
    });
    if (check === packHintCheck && activeEngineId === LOCAL_TRANSLATION_ENGINE_ID) {
      offlinePackHint.hidden = !(result?.ok === true && result.ready === false);
    }
  } catch {
    // The hint is optional; translation remains available.
  }
}

async function refreshLanguage(): Promise<void> {
  const check = ++packHintCheck;
  if (offlinePackHint) offlinePackHint.hidden = true;
  currentHostname = "";
  currentTabUrl = "";
  try {
    const tab = await activeTab();
    currentTabUrl = typeof tab.url === "string" ? tab.url : "";
    if (pdfOpenBanner) pdfOpenBanner.hidden = !isPdfTabUrl(currentTabUrl);
    const url = tab.url ? new URL(tab.url) : null;
    currentHostname = url && (url.protocol === "http:" || url.protocol === "https:") ? url.hostname : "";
    const response = await sendMainFrameMessage<LanguageResponse>(tab.id!, { type: "get-page-language" });
    pageTranslated = response?.pageTranslated === true;
    syncTranslateButton();
    const info = response?.language;
    detectedCode = info?.effectiveLanguage ?? info?.detectedLanguage ?? null;

    const source = sourceSelect?.value === "auto" ? detectedCode : sourceSelect?.value;
    const target = targetSelect?.value;
    if (source && target && source !== target) {
      const route = await routeSupported(source, target);
      if (check === packHintCheck && route.supported) void showOfflinePackHint(source, target, check);
      if (!route.supported) {
        setStatus(
          route.reason === "external-consent-required"
            ? "外部翻译引擎尚未授权数据权限，请在设置页授权后再试"
            : `暂不支持 ${languageLabel(source)} → ${languageLabel(target)}`,
          true,
        );
      } else if (statusEl && (statusEl.textContent?.startsWith("暂不支持") || statusEl.textContent?.startsWith("外部翻译引擎尚未授权"))) {
        setStatus("");
      }
    } else if (statusEl && (statusEl.textContent?.startsWith("暂不支持") || statusEl.textContent?.startsWith("外部翻译引擎尚未授权"))) {
      setStatus("");
    }
    refreshSiteAuto();
  } catch {
    if (pdfOpenBanner) pdfOpenBanner.hidden = !isPdfTabUrl(currentTabUrl);
    detectedCode = null;
    pageTranslated = false;
    syncTranslateButton();
    refreshSiteAuto();
  }
}

async function send(type: "translate-page" | "restore-page"): Promise<void> {
  if (pageActionInFlight) return;
  pageActionInFlight = true;
  if (translate) translate.disabled = true;
  if (restore) restore.disabled = true;
  const bypassCache = type === "translate-page" && pageTranslated && !engineSwitchedSinceTranslate;
  setStatus(
    type === "translate-page"
      ? (bypassCache ? "正在跳过缓存重新翻译…" : "正在翻译…")
      : "恢复中…",
  );
  try {
    const tab = await activeTab();
    const results = await sendAllVisibleFramesMessage<{ok?: boolean; count?: number; failedCount?: number; error?: string}>(tab.id!, {
      type,
      sourceLanguage: sourceSelect?.value ?? "auto",
      targetLanguage: targetSelect?.value ?? "zh-Hans",
      ...(bypassCache ? { bypassCache: true } : {}),
    });
    const okResults = results.filter((entry) => entry.response?.ok === true);
    if (okResults.length === 0) {
      const mainEntry = results.find((entry) => entry.frameId === 0) ?? results[0];
      if (mainEntry?.error instanceof Error) throw mainEntry.error;
      throw new Error(mainEntry?.response?.error ?? "操作失败");
    }
    const totalCount = okResults.reduce((sum, entry) => sum + (entry.response?.count ?? 0), 0);
    const totalFailed = okResults.reduce((sum, entry) => sum + (entry.response?.failedCount ?? 0), 0);
    if (type === "translate-page") {
      pageTranslated = totalCount > 0 || pageTranslated;
      engineSwitchedSinceTranslate = false;
      const source = sourceSelect?.value === "auto" ? detectedCode : sourceSelect?.value;
      const target = targetSelect?.value;
      if (offlinePackHint && !offlinePackHint.hidden && source && target) {
        void showOfflinePackHint(source, target, ++packHintCheck);
      }
    } else {
      pageTranslated = false;
      engineSwitchedSinceTranslate = false;
    }
    syncTranslateButton();
    if (type === "translate-page") {
      setStatus(
        totalCount === 0 && !totalFailed
          ? ""
          : `${bypassCache ? "已重新翻译" : "已翻译"} ${totalCount} 个段落${totalFailed ? `；${totalFailed} 个未完成，已保留原文` : ""}`,
      );
    } else {
      setStatus("已恢复原文");
    }
  } catch (error) {
    setStatus(error instanceof Error ? error.message : String(error), true);
  } finally {
    pageActionInFlight = false;
    if (translate) translate.disabled = false;
    if (restore) restore.disabled = false;
  }
}

function refreshSiteAuto(): void {
  if (!siteAuto || !siteAutoHint) return;
  siteAuto.disabled = !currentHostname;
  const neverSite = currentHostname !== "" && isSiteListed(currentHostname, neverTranslateSites);
  const alwaysSite = currentHostname !== "" && isSiteListed(currentHostname, alwaysTranslateSites);
  const neverLanguage = Boolean(detectedCode && neverTranslateLanguages.includes(detectedCode));
  const alwaysLanguage = Boolean(detectedCode && alwaysTranslateLanguages.includes(detectedCode));
  siteAuto.checked = Boolean(currentHostname) && !neverSite && (alwaysSite || alwaysLanguage || (globalAutoEnabled && !neverLanguage));
  siteAutoHint.textContent = currentHostname;
}

function selectHasValue(select: HTMLSelectElement | null, value: string): boolean {
  return Boolean(select && Array.from(select.options).some((option) => option.value === value));
}

function guessLanguageByScript(text: string): string | null {
  if (/[\u3040-\u30ff]/u.test(text)) return "ja";
  if (/[\uac00-\ud7af]/u.test(text)) return "ko";
  if (/\p{Script=Han}/u.test(text)) return "zh-Hans";
  if (/\p{Script=Cyrillic}/u.test(text)) return "ru";
  if (/\p{Script=Arabic}/u.test(text)) return "ar";
  if (/[A-Za-z]/.test(text)) return "en";
  return null;
}

async function detectInputLanguage(text: string): Promise<string | null> {
  const sample = text.trim().slice(0, 4096);
  if (!sample) return null;
  try {
    const detection = await browser.i18n?.detectLanguage?.(sample);
    const primary = detection?.languages?.[0];
    if (primary?.language && primary.language !== "und") {
      const normalized = normalizeDetectedLanguage(primary.language);
      if (normalized) return normalized;
    }
  } catch {
    // Fall back to script heuristics when browser.i18n.detectLanguage is unavailable.
  }
  return guessLanguageByScript(sample);
}

function setTextMeta(message: string, isError = false): void {
  if (!textMeta) return;
  textMeta.textContent = message;
  textMeta.classList.toggle("error", isError);
}

function updateTextClearVisibility(): void {
  if (!textClearButton || !textInput) return;
  textClearButton.hidden = textInput.value.length === 0;
}

async function translateInputText(): Promise<void> {
  if (!textInput || !textSubmitButton || !textResultWrap || !textResultEl) return;
  const raw = textInput.value;
  if (!raw.trim()) {
    textResultWrap.hidden = true;
    textResultEl.textContent = "";
    lastTextTranslationKey = "";
    setTextMeta("");
    return;
  }

  const seq = ++textTranslateSeq;
  textSubmitButton.disabled = true;
  textSubmitButton.textContent = "翻译中…";
  setTextMeta("");

  try {
    const selectedSource = textSourceSelect?.value || "auto";
    let targetLanguage = textTargetSelect?.value || storedTargetLanguage || "zh-Hans";
    const sourceLanguage = selectedSource === "auto" ? await detectInputLanguage(raw) : selectedSource;
    if (seq !== textTranslateSeq) return;
    if (!sourceLanguage) throw new Error("无法识别语言，请手动选择原文语言");
    lastTextDetectedLanguage = sourceLanguage;

    if (sourceLanguage === targetLanguage) {
      if (selectedSource === "auto") {
        const pivot = (targetLanguage === "zh-Hans" || targetLanguage === "zh-Hant")
          ? "en"
          : (storedTargetLanguage && storedTargetLanguage !== sourceLanguage ? storedTargetLanguage : "zh-Hans");
        const pivotCheck = pivot !== sourceLanguage ? await routeSupported(sourceLanguage, pivot) : { supported: false };
        if (pivotCheck.supported) {
          targetLanguage = pivot;
        } else {
          throw new Error("输入文本已经是目标语言");
        }
      } else {
        throw new Error("原文和译文语言相同");
      }
    }

    const routeCheck = await routeSupported(sourceLanguage, targetLanguage);
    if (!routeCheck.supported) {
      throw new Error(
        routeCheck.reason === "external-consent-required"
          ? "外部翻译引擎尚未授权数据权限，请在设置页授权后再试"
          : `暂不支持 ${languageLabel(sourceLanguage)} → ${languageLabel(targetLanguage)}`,
      );
    }

    const requestKey = `${activeEngineId}\u0000${sourceLanguage}\u0000${targetLanguage}\u0000${raw}`;
    const bypassCache = !textResultWrap.hidden && lastTextTranslationKey === requestKey;

    const settings = await loadSettings();
    if (seq !== textTranslateSeq) return;
    const terminology = parseTerminology(
      settings.glossaryCollections,
      sourceLanguage,
      targetLanguage,
      settings.builtinGlossaryEnabled,
      settings.enabledBuiltinDomains,
    );
    const provider = new RuntimeMessageProvider();
    const lines = raw.replace(/\r\n?/g, "\n").split("\n");
    const translatedLines = await Promise.all(lines.map(async (line) => {
      if (!line.trim()) return "";
      const { text: bodyText, prefix } = protectLeadingListMarkerText(line);
      const protectedLine = protectTerminologyHtml(document, escapeHtml(bodyText), terminology);
      let html = await provider.translateHtml({
        html: protectedLine.html,
        sourceLanguage,
        targetLanguage,
        terminology: terminologyForText(terminology, bodyText),
        ...(bypassCache ? { bypassCache: true } : {}),
      });
      html = restoreTerminologyHtml(document, html, protectedLine.replacements);
      html = applyTerminologyCorrectionsHtml(document, html, bodyText, terminology);
      const translatedBody = parseHtmlBody(html).textContent ?? bodyText;
      return restoreLeadingListMarkerText(line, translatedBody, prefix);
    }));
    if (seq !== textTranslateSeq) return;

    lastTextTranslationKey = requestKey;
    textResultEl.textContent = translatedLines.join("\n");
    textResultWrap.hidden = false;
    textResize.enforceBudget("result");
    if (textResultLangEl) {
      textResultLangEl.textContent = `${languageLabel(sourceLanguage)} → ${languageLabel(targetLanguage)}`;
    }
    setCopyButtonLabel("复制", false);
    setTextMeta(bypassCache ? "已跳过缓存重新翻译" : idleTextMetaHint());
  } catch (error) {
    if (seq !== textTranslateSeq) return;
    setTextMeta(error instanceof Error ? error.message : String(error), true);
  } finally {
    if (seq === textTranslateSeq) {
      textSubmitButton.disabled = false;
      textSubmitButton.textContent = "翻译";
    }
  }
}

function idleTextMetaHint(): string {
  const len = textInput?.value.trim().length ?? 0;
  return len > 0 ? `Enter 翻译 · ${len} 字` : "";
}

function setCopyButtonLabel(label: string, copied: boolean): void {
  if (!textCopyButton) return;
  const labelSpan = textCopyButton.querySelector<HTMLElement>(".text-copy-label");
  if (labelSpan) labelSpan.textContent = label;
  else textCopyButton.textContent = label;
  textCopyButton.classList.toggle("is-copied", copied);
}

function swapTextLanguages(): void {
  if (!textSourceSelect || !textTargetSelect) return;
  const currentSource = textSourceSelect.value;
  const currentTarget = textTargetSelect.value;
  if (currentSource === "auto") {
    const fallbackTarget = lastTextDetectedLanguage && lastTextDetectedLanguage !== currentTarget
      ? lastTextDetectedLanguage
      : (currentTarget === "zh-Hans" || currentTarget === "zh-Hant" ? "en" : "zh-Hans");
    if (selectHasValue(textSourceSelect, currentTarget) && selectHasValue(textTargetSelect, fallbackTarget)) {
      textSourceSelect.value = currentTarget;
      textTargetSelect.value = fallbackTarget;
    } else if (selectHasValue(textTargetSelect, fallbackTarget)) {
      textTargetSelect.value = fallbackTarget;
    }
  } else if (selectHasValue(textSourceSelect, currentTarget) && selectHasValue(textTargetSelect, currentSource)) {
    textSourceSelect.value = currentTarget;
    textTargetSelect.value = currentSource;
  } else if (selectHasValue(textTargetSelect, currentSource)) {
    textSourceSelect.value = "auto";
    textTargetSelect.value = currentSource;
  }
  popovers.syncAll();
  if (textInput?.value.trim() && textResultWrap && !textResultWrap.hidden) {
    void translateInputText();
  }
}

function openReaderPage(pdfUrl?: string): void {
  const baseUrl = browser.runtime.getURL("reader.html");
  let targetUrl = baseUrl;
  if (pdfUrl && isPdfTabUrl(pdfUrl)) {
    try {
      const parsed = new URL(pdfUrl);
      if (parsed.protocol === "file:") {
        const params = new URLSearchParams({ localPdf: "1" });
        const name = decodeURIComponent(parsed.pathname.split("/").pop() || "");
        if (name) params.set("name", name);
        targetUrl = `${baseUrl}?${params.toString()}`;
      } else {
        targetUrl = `${baseUrl}?url=${encodeURIComponent(pdfUrl)}`;
      }
    } catch {
      targetUrl = baseUrl;
    }
  }
  void browser.tabs.create({ url: targetUrl }).then(() => window.close()).catch(() => undefined);
}

for (const btn of tabButtons) {
  btn.addEventListener("click", () => {
    setActiveTab(btn.dataset.popupTab === "text" ? "text" : "page");
  });
}

translate?.addEventListener("click", () => void send("translate-page"));
restore?.addEventListener("click", () => void send("restore-page"));
settingsButton?.addEventListener("click", () => {
  void browser.runtime.openOptionsPage().then(() => window.close()).catch(() => undefined);
});
openReaderButton?.addEventListener("click", () => openReaderPage(currentTabUrl));
openCurrentPdfButton?.addEventListener("click", () => openReaderPage(currentTabUrl));
sourceSelect?.addEventListener("change", () => void refreshLanguage());
targetSelect?.addEventListener("change", () => {
  storedTargetLanguage = targetSelect.value;
  void saveTargetLanguage(targetSelect.value).then(() => refreshLanguage());
});
engineSelect?.addEventListener("change", () => void switchEngine(engineSelect.value));
textEngineSelect?.addEventListener("change", () => void switchEngine(textEngineSelect.value));
textSubmitButton?.addEventListener("click", () => void translateInputText());
textRetryButton?.addEventListener("click", () => void translateInputText());
textSwapButton?.addEventListener("click", () => swapTextLanguages());
textSourceSelect?.addEventListener("change", () => {
  if (textInput?.value.trim() && textResultWrap && !textResultWrap.hidden) void translateInputText();
});
textTargetSelect?.addEventListener("change", () => {
  if (textInput?.value.trim() && textResultWrap && !textResultWrap.hidden) void translateInputText();
});
textInput?.addEventListener("input", () => {
  updateTextClearVisibility();
  textResize.autoSizeInput();
  if (!textInput.value.trim()) {
    setTextMeta("");
    if (textResultWrap) textResultWrap.hidden = true;
  } else if (!textMeta?.classList.contains("error")) {
    setTextMeta(idleTextMetaHint());
  }
});
textInput?.addEventListener("keydown", (event) => {
  if (event.key !== "Enter" || event.isComposing) return;
  if (event.shiftKey) return;
  if (!event.altKey) {
    event.preventDefault();
    void translateInputText();
  }
});
textClearButton?.addEventListener("click", () => {
  textTranslateSeq += 1;
  lastTextTranslationKey = "";
  if (textInput) {
    textInput.value = "";
  }
  if (textResultEl) textResultEl.textContent = "";
  if (textResultWrap) textResultWrap.hidden = true;
  textResize.resetHeights();
  if (textSubmitButton) {
    textSubmitButton.disabled = false;
    textSubmitButton.textContent = "翻译";
  }
  setTextMeta("");
  updateTextClearVisibility();
  textInput?.focus();
});
textCopyButton?.addEventListener("click", () => {
  const value = textResultEl?.textContent ?? "";
  if (!value || !navigator.clipboard?.writeText) return;
  void navigator.clipboard.writeText(value).then(() => {
    setCopyButtonLabel("已复制", true);
    if (copyResetTimer) clearTimeout(copyResetTimer);
    copyResetTimer = setTimeout(() => {
      setCopyButtonLabel("复制", false);
    }, 1500);
  }).catch(() => {
    setTextMeta("复制失败，请手动选中复制", true);
  });
});

for (const button of modeButtons) {
  button.addEventListener("click", () => {
    const mode = button.dataset.displayMode as DisplayMode;
    void saveDisplayMode(mode).then(() => setMode(mode));
  });
}

siteAuto?.addEventListener("change", () => {
  if (!currentHostname) return;
  const normalized = currentHostname.replace(/^www\./, "").toLowerCase();
  if (siteAuto.checked) {
    neverTranslateSites = neverTranslateSites.filter((site) => site !== normalized);
    alwaysTranslateSites = Array.from(new Set([...alwaysTranslateSites, normalized])).sort();
    void saveSiteRules(neverTranslateSites, alwaysTranslateSites).then(refreshSiteAuto);
  } else {
    alwaysTranslateSites = alwaysTranslateSites.filter((site) => site !== normalized);
    const alwaysLanguage = Boolean(detectedCode && alwaysTranslateLanguages.includes(detectedCode));
    const neverLanguage = Boolean(detectedCode && neverTranslateLanguages.includes(detectedCode));
    const wouldStillAutoTranslate = alwaysLanguage || (globalAutoEnabled && !neverLanguage);
    if (wouldStillAutoTranslate) {
      neverTranslateSites = Array.from(new Set([...neverTranslateSites, normalized])).sort();
    } else {
      neverTranslateSites = neverTranslateSites.filter((site) => site !== normalized);
    }
    void saveSiteRules(neverTranslateSites, alwaysTranslateSites).then(refreshSiteAuto);
  }
});

void (async () => {
  const [stored, catalogResponse, commands] = await Promise.all([
    loadSettings(),
    sendRuntimeMessage<CatalogResponse>({ type: "get-language-catalog" }),
    browser.commands?.getAll?.().catch(() => []) ?? Promise.resolve([]),
    refreshEngines(),
  ]);
  const toggleCmd = Array.isArray(commands)
    ? commands.find((cmd) => cmd.name === "toggle-page-translation")
    : undefined;
  if (toggleCmd?.shortcut) toggleShortcutLabel = toggleCmd.shortcut;
  const catalog = catalogResponse?.catalog;
  const sourceLanguages = catalog?.sourceLanguages ?? [{ code: "en", label: "English" }];
  const targetLanguages = catalog?.targetLanguages ?? [{ code: "zh-Hans", label: "简体中文" }];
  fillSelect(sourceSelect, sourceLanguages, true);
  fillSelect(targetSelect, targetLanguages);
  fillSelect(textSourceSelect, sourceLanguages, true);
  fillSelect(textTargetSelect, targetLanguages);
  const cachedCodes = (catalog?.packs ?? [])
    .filter((pack) => pack.installed || pack.partial)
    .map((pack) => pack.language);
  if (cachedCodes.length > 0) cachedCodes.push("en");
  popovers.setCachedLanguages(cachedCodes);
  storedTargetLanguage = stored.targetLanguage;
  const resolvedTarget = selectHasValue(targetSelect, stored.targetLanguage) ? stored.targetLanguage : "en";
  if (sourceSelect) sourceSelect.value = "auto";
  if (targetSelect) targetSelect.value = resolvedTarget;
  if (textSourceSelect) textSourceSelect.value = "auto";
  if (textTargetSelect) {
    textTargetSelect.value = selectHasValue(textTargetSelect, stored.targetLanguage) ? stored.targetLanguage : resolvedTarget;
  }
  popovers.syncAll();

  setMode(stored.displayMode);
  globalAutoEnabled = stored.autoTranslateEnabled;
  neverTranslateSites = [...stored.neverTranslateSites];
  alwaysTranslateSites = [...stored.alwaysTranslateSites];
  neverTranslateLanguages = [...stored.neverTranslateLanguages];
  alwaysTranslateLanguages = [...stored.alwaysTranslateLanguages];
  await refreshLanguage();
})();

browser.storage.onChanged.addListener((changes, areaName) => {
  if (areaName !== "local") return;
  if (changes.displayMode) setMode(changes.displayMode.newValue === "translation" ? "translation" : "bilingual");
  if (changes.activeTranslationEngineId || changes.translationEngines) {
    void refreshEngines().then(() => refreshLanguage());
  }
});
