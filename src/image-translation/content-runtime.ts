import {
  applyTerminologyCorrectionsHtml,
  escapeHtml,
  parseTerminology,
  protectTerminologyHtml,
  restoreTerminologyHtml,
  terminologyForText,
} from "../core/rich-segment";
import { RuntimeMessageProvider } from "../providers/runtime-message-provider";
import { parseHtmlDocument } from "../shared/html-parser";
import { sendRuntimeMessage } from "../shared/runtime-message";
import { languageLabel, loadSettings, normalizeDetectedLanguage } from "../shared/settings";
import { renderTranslatedImageToCanvas } from "./image-renderer";
import type { OcrRegion } from "./ocr-layout";
import { MAX_OCR_IMAGE_SIDE } from "./ocr-models";
import { planImageRegionTranslations } from "./region-language";
import { normalizeImagePunctuation } from "./ui-short-terms";

export interface ImageContextPoint {
  x: number;
  y: number;
  timestamp: number;
}

export interface PageLingoImageRuntime {
  translateImage(srcUrl: string): Promise<void>;
  toggleImageTranslation(srcUrl: string): Promise<boolean>;
  restoreImage(srcUrl: string): boolean;
  isImageTranslated(srcUrl: string): boolean;
  handleProgress(requestId: string | undefined, status: string, progress?: number): void;
}

interface ImageTargetMatch {
  element: HTMLElement;
  sourceUrl: string;
}

interface ActiveImageRequest {
  element: HTMLElement;
  overlay: HTMLDivElement;
}

const CONTEXT_POINT_MAX_AGE_MS = 15_000;
const imageOverlays = new Map<HTMLElement, HTMLDivElement>();
const imageRequests = new Map<string, ActiveImageRequest>();
const imageOverlayCleanups = new WeakMap<HTMLDivElement, () => void>();
let imageOverlayPositionFrame: number | null = null;

function setImportantStyle(element: HTMLElement, values: Record<string, string>): void {
  element.style.setProperty("all", "initial", "important");
  for (const [property, value] of Object.entries(values)) {
    element.style.setProperty(property, value, "important");
  }
}

function normalizeAbsoluteUrl(value: string): string {
  try {
    return new URL(value, document.baseURI).href;
  } catch {
    return value;
  }
}

function readRecentContextPoint(): ImageContextPoint | null {
  const scope = globalThis as typeof globalThis & { __pagelingoLastContextPoint?: ImageContextPoint | null };
  const point = scope.__pagelingoLastContextPoint ?? null;
  if (!point || Date.now() - point.timestamp > CONTEXT_POINT_MAX_AGE_MS) return null;
  return point;
}

function pointInsideElement(element: Element, point: ImageContextPoint): boolean {
  const rect = element.getBoundingClientRect();
  return (
    rect.width > 0
    && rect.height > 0
    && point.x >= rect.left - 4
    && point.x <= rect.right + 4
    && point.y >= rect.top - 4
    && point.y <= rect.bottom + 4
  );
}

function extractCssBackgroundImageUrl(element: Element): string | null {
  const bg = window.getComputedStyle(element).backgroundImage;
  if (!bg || bg === "none") return null;
  const match = bg.match(/url\(\s*(['"]?)(.*?)\1\s*\)/i);
  const raw = match?.[2]?.trim();
  if (!raw || raw.startsWith("about:")) return null;
  return normalizeAbsoluteUrl(raw);
}

export function findImageTarget(
  srcUrl: string,
  point: ImageContextPoint | null = readRecentContextPoint(),
): ImageTargetMatch | null {
  const normalizedTarget = srcUrl ? normalizeAbsoluteUrl(srcUrl) : "";
  const matchedImages: HTMLImageElement[] = [];

  if (normalizedTarget) {
    for (const image of Array.from(document.images)) {
      const current = normalizeAbsoluteUrl(image.currentSrc || image.src);
      const raw = normalizeAbsoluteUrl(image.src);
      if (current === normalizedTarget || raw === normalizedTarget) {
        matchedImages.push(image);
      }
    }
  }
  if (matchedImages.length === 1) {
    return { element: matchedImages[0]!, sourceUrl: normalizedTarget };
  }
  if (matchedImages.length > 1) {
    if (point) {
      const underCursor = matchedImages.find((img) => pointInsideElement(img, point));
      if (underCursor) return { element: underCursor, sourceUrl: normalizedTarget };
    }
    const visible = matchedImages.find((img) => {
      const r = img.getBoundingClientRect();
      return r.width > 0 && r.height > 0;
    });
    return { element: visible ?? matchedImages[0]!, sourceUrl: normalizedTarget };
  }

  // Fallback for overlaid transparent divs, <picture> wrappers, or CSS background-image elements.
  if (point && typeof document.elementsFromPoint === "function") {
    const stack = document.elementsFromPoint(point.x, point.y);
    for (const node of stack) {
      if (!(node instanceof HTMLElement)) continue;
      if (node.closest('[data-pagelingo-image-overlay="true"]')) continue;
      if (node instanceof HTMLImageElement) {
        const url = normalizeAbsoluteUrl(node.currentSrc || node.src || normalizedTarget);
        if (url) return { element: node, sourceUrl: url };
      }
      const nestedImg = node.querySelector("img");
      if (nestedImg instanceof HTMLImageElement && pointInsideElement(nestedImg, point)) {
        const url = normalizeAbsoluteUrl(nestedImg.currentSrc || nestedImg.src || normalizedTarget);
        if (url) return { element: nestedImg, sourceUrl: url };
      }
    }
    for (const node of stack) {
      if (!(node instanceof HTMLElement)) continue;
      if (node.closest('[data-pagelingo-image-overlay="true"]')) continue;
      const bgUrl = extractCssBackgroundImageUrl(node);
      if (bgUrl && (!normalizedTarget || bgUrl === normalizedTarget)) {
        return { element: node, sourceUrl: bgUrl };
      }
    }
  }

  // Last resort: scan visible elements with matching CSS background-image.
  if (normalizedTarget) {
    for (const node of Array.from(document.querySelectorAll<HTMLElement>('[style*="background"]'))) {
      const bgUrl = extractCssBackgroundImageUrl(node);
      if (bgUrl === normalizedTarget) {
        return { element: node, sourceUrl: bgUrl };
      }
    }
  }

  return null;
}

function ensureImageStyle(): void {
  if (document.getElementById("pagelingo-image-style")) return;
  const style = document.createElement("style");
  style.id = "pagelingo-image-style";
  style.dataset.fltGenerated = "image-style";
  style.textContent = `
    @keyframes pagelingo-img-spin { to { transform: rotate(360deg); } }
    @keyframes pagelingo-img-pulse { 0%, 100% { opacity: 0.72; } 50% { opacity: 1; } }
    [data-pagelingo-image-toolbar="true"] {
      opacity: 0.46 !important;
      transition: opacity 180ms ease, transform 180ms ease !important;
    }
    [data-pagelingo-image-toolbar="true"]:hover,
    [data-pagelingo-image-toolbar="true"]:focus-within {
      opacity: 1 !important;
    }
    @media (prefers-reduced-motion: reduce) {
      [data-pagelingo-image-spinner="true"] { animation: none !important; }
    }
  `;
  (document.head ?? document.documentElement).append(style);
}

function positionImageOverlay(target: HTMLElement, overlay: HTMLDivElement): void {
  const rect = target.getBoundingClientRect();
  const computed = window.getComputedStyle(target);
  overlay.style.setProperty("left", `${rect.left + window.scrollX}px`, "important");
  overlay.style.setProperty("top", `${rect.top + window.scrollY}px`, "important");
  overlay.style.setProperty("width", `${rect.width}px`, "important");
  overlay.style.setProperty("height", `${rect.height}px`, "important");
  if (computed.borderRadius && computed.borderRadius !== "0px") {
    overlay.style.setProperty("border-radius", computed.borderRadius, "important");
  } else {
    overlay.style.removeProperty("border-radius");
  }
}

function imageLayer(target: HTMLElement): string {
  let layer = "10";
  for (let element: HTMLElement | null = target; element && element !== document.body; element = element.parentElement) {
    const { position, zIndex } = window.getComputedStyle(element);
    if (position !== "static" && zIndex !== "auto") {
      const parsed = Number.parseInt(zIndex, 10);
      layer = Number.isFinite(parsed) ? String(Math.max(10, parsed + 1)) : zIndex;
    }
  }
  return layer;
}

function cleanupImageOverlay(target: HTMLElement, overlay: HTMLDivElement): void {
  const cleanup = imageOverlayCleanups.get(overlay);
  if (cleanup) {
    cleanup();
    imageOverlayCleanups.delete(overlay);
  }
  overlay.remove();
  if (imageOverlays.get(target) === overlay) imageOverlays.delete(target);
  for (const [reqId, entry] of imageRequests) {
    if (entry.overlay === overlay) imageRequests.delete(reqId);
  }
}

function createImageOverlay(target: HTMLElement): HTMLDivElement {
  ensureImageStyle();
  const previous = imageOverlays.get(target);
  if (previous) cleanupImageOverlay(target, previous);
  const overlay = document.createElement("div");
  overlay.dataset.pagelingoImageOverlay = "true";
  overlay.dataset.fltGenerated = "image-overlay";
  setImportantStyle(overlay, {
    position: "absolute",
    "z-index": imageLayer(target),
    "pointer-events": "none",
    overflow: "hidden",
    "box-sizing": "border-box",
    margin: "0",
    padding: "0",
    border: "0",
    background: "transparent",
  });
  positionImageOverlay(target, overlay);
  (document.body ?? document.documentElement).append(overlay);
  imageOverlays.set(target, overlay);

  if (typeof ResizeObserver === "function") {
    const observer = new ResizeObserver(() => {
      if (!target.isConnected || !overlay.isConnected) {
        cleanupImageOverlay(target, overlay);
        return;
      }
      positionImageOverlay(target, overlay);
    });
    observer.observe(target);
    imageOverlayCleanups.set(overlay, () => observer.disconnect());
  }
  return overlay;
}

function buildSpinnerSvg(size: number): HTMLSpanElement {
  const spinner = document.createElement("span");
  spinner.setAttribute("aria-hidden", "true");
  spinner.dataset.pagelingoImageSpinner = "true";
  setImportantStyle(spinner, {
    display: "inline-block",
    width: `${size}px`,
    height: `${size}px`,
    "box-sizing": "border-box",
    "border-radius": "50%",
    border: "2.4px solid rgba(255, 255, 255, 0.22)",
    "border-top-color": "#f28466",
    "border-right-color": "#f28466",
    flex: "0 0 auto",
    animation: "pagelingo-img-spin 0.8s linear infinite",
  });
  return spinner;
}

function showImageLoading(overlay: HTMLDivElement, status: string, progress = 0.08): void {
  const rect = overlay.getBoundingClientRect();
  const compact = rect.height > 0 && (rect.height < 140 || rect.width < 220);
  let backdrop = overlay.querySelector<HTMLDivElement>("[data-pagelingo-image-loading]");
  if (!backdrop) {
    overlay.replaceChildren();
    backdrop = document.createElement("div");
    backdrop.dataset.pagelingoImageLoading = "true";
    setImportantStyle(backdrop, {
      position: "absolute",
      inset: "0",
      display: "flex",
      "align-items": "center",
      "justify-content": "center",
      padding: compact ? "8px" : "16px",
      background: "rgba(15, 18, 26, 0.24)",
      "backdrop-filter": "blur(2px)",
      "box-sizing": "border-box",
      "pointer-events": "none",
    });

    const card = document.createElement("div");
    card.dataset.pagelingoImageCard = "true";
    setImportantStyle(card, {
      display: "flex",
      "flex-direction": "column",
      "align-items": "center",
      gap: compact ? "7px" : "10px",
      width: "max-content",
      "min-width": compact ? "144px" : "188px",
      "max-width": "calc(100% - 16px)",
      padding: compact ? "10px 14px" : "14px 18px",
      "border-radius": compact ? "10px" : "14px",
      background: "rgba(20, 23, 30, 0.86)",
      "backdrop-filter": "blur(12px)",
      border: "1px solid rgba(255, 255, 255, 0.14)",
      "box-shadow": "0 10px 30px rgba(0, 0, 0, 0.28)",
      "box-sizing": "border-box",
      color: "#f8fafc",
      font: `500 ${compact ? 12 : 13}px/1.4 "PingFang SC", "Microsoft YaHei", system-ui, -apple-system, sans-serif`,
      "text-align": "center",
    });

    const header = document.createElement("div");
    setImportantStyle(header, {
      display: "flex",
      "align-items": "center",
      "justify-content": "center",
      gap: compact ? "8px" : "10px",
      width: "100%",
    });
    const spinner = buildSpinnerSvg(compact ? 16 : 20);
    const label = document.createElement("span");
    label.dataset.pagelingoImageStatusText = "true";
    setImportantStyle(label, {
      display: "inline-block",
      color: "#f8fafc",
      font: `500 ${compact ? 12 : 13}px/1.4 "PingFang SC", "Microsoft YaHei", system-ui, -apple-system, sans-serif`,
      "font-variant-numeric": "tabular-nums",
      "white-space": compact ? "normal" : "nowrap",
      "overflow-wrap": "anywhere",
    });
    header.append(spinner, label);

    const barTrack = document.createElement("div");
    setImportantStyle(barTrack, {
      display: "block",
      width: "100%",
      height: "3px",
      "border-radius": "999px",
      background: "rgba(255, 255, 255, 0.16)",
      overflow: "hidden",
    });
    const barFill = document.createElement("div");
    barFill.dataset.pagelingoImageProgressFill = "true";
    setImportantStyle(barFill, {
      display: "block",
      height: "100%",
      width: "10%",
      "border-radius": "999px",
      background: "linear-gradient(90deg, #e46f52, #f59e0b)",
      transition: "width 240ms ease",
    });
    barTrack.append(barFill);

    card.append(header, barTrack);
    backdrop.append(card);
    overlay.append(backdrop);
  }

  const labelEl = backdrop.querySelector<HTMLElement>("[data-pagelingo-image-status-text]");
  if (labelEl) labelEl.textContent = status;
  const fillEl = backdrop.querySelector<HTMLElement>("[data-pagelingo-image-progress-fill]");
  if (fillEl && typeof progress === "number" && Number.isFinite(progress)) {
    const clamped = Math.max(6, Math.min(100, Math.round(progress * 100)));
    fillEl.style.setProperty("width", `${clamped}%`, "important");
  }
}

function showImageError(target: HTMLElement, overlay: HTMLDivElement, message: string): void {
  overlay.replaceChildren();
  const backdrop = document.createElement("div");
  backdrop.dataset.pagelingoImageStatus = "true";
  setImportantStyle(backdrop, {
    position: "absolute",
    inset: "0",
    display: "flex",
    "align-items": "center",
    "justify-content": "center",
    padding: "14px",
    background: "rgba(15, 18, 26, 0.22)",
    "box-sizing": "border-box",
    "pointer-events": "none",
  });
  const card = document.createElement("div");
  setImportantStyle(card, {
    display: "flex",
    "align-items": "center",
    gap: "10px",
    "max-width": "calc(100% - 20px)",
    padding: "10px 14px",
    "border-radius": "10px",
    background: "rgba(24, 24, 28, 0.90)",
    "backdrop-filter": "blur(10px)",
    border: "1px solid rgba(255, 255, 255, 0.14)",
    "box-shadow": "0 8px 24px rgba(0, 0, 0, 0.28)",
    color: "#f8fafc",
    font: '500 12.5px/1.4 "PingFang SC", "Microsoft YaHei", system-ui, sans-serif',
    "pointer-events": "auto",
  });
  const text = document.createElement("span");
  text.textContent = message;
  setImportantStyle(text, {
    color: "#f8fafc",
    font: '500 12.5px/1.4 "PingFang SC", "Microsoft YaHei", system-ui, sans-serif',
  });
  const close = document.createElement("button");
  close.type = "button";
  close.textContent = "×";
  close.setAttribute("aria-label", "关闭提示");
  setImportantStyle(close, {
    border: "0",
    background: "rgba(255, 255, 255, 0.14)",
    color: "#ffffff",
    width: "22px",
    height: "22px",
    "border-radius": "999px",
    display: "inline-flex",
    "align-items": "center",
    "justify-content": "center",
    cursor: "pointer",
    font: "600 14px/1 system-ui, sans-serif",
    flex: "0 0 auto",
  });
  close.addEventListener("click", (event) => {
    event.preventDefault();
    event.stopPropagation();
    cleanupImageOverlay(target, overlay);
  });
  card.append(text, close);
  backdrop.append(card);
  overlay.append(backdrop);
}

async function copyTextToClipboard(text: string): Promise<boolean> {
  if (!text) return false;
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Fall through to execCommand fallback for non-secure or restricted origins.
  }
  try {
    const area = document.createElement("textarea");
    area.value = text;
    area.setAttribute("readonly", "");
    area.style.cssText = "position:fixed;left:-9999px;top:-9999px;opacity:0;";
    (document.body ?? document.documentElement).append(area);
    area.select();
    const ok = document.execCommand("copy");
    area.remove();
    return ok;
  } catch {
    return false;
  }
}

function createImageToggleToolbar(
  target: HTMLElement,
  overlay: HTMLDivElement,
  canvas: HTMLCanvasElement,
  translatedCopyText: string,
): HTMLDivElement {
  const toolbar = document.createElement("div");
  toolbar.dataset.pagelingoImageToolbar = "true";
  setImportantStyle(toolbar, {
    position: "absolute",
    top: "8px",
    right: "8px",
    display: "inline-flex",
    "align-items": "center",
    gap: "3px",
    padding: "3px 4px",
    "border-radius": "999px",
    background: "rgba(20, 23, 30, 0.80)",
    "backdrop-filter": "blur(10px)",
    border: "1px solid rgba(255, 255, 255, 0.16)",
    "box-shadow": "0 4px 14px rgba(0, 0, 0, 0.24)",
    "pointer-events": "auto",
    "z-index": "2",
  });

  const pillBtnStyle: Record<string, string> = {
    border: "0",
    background: "transparent",
    color: "#f8fafc",
    padding: "3px 8px",
    "border-radius": "999px",
    cursor: "pointer",
    font: '500 11.5px/1.2 "PingFang SC", "Microsoft YaHei", system-ui, sans-serif',
  };

  let showingTranslation = true;
  const toggleBtn = document.createElement("button");
  toggleBtn.type = "button";
  toggleBtn.textContent = "原文";
  toggleBtn.title = "切换显示原图或译文";
  setImportantStyle(toggleBtn, pillBtnStyle);
  toggleBtn.addEventListener("click", (event) => {
    event.preventDefault();
    event.stopPropagation();
    showingTranslation = !showingTranslation;
    canvas.style.setProperty("opacity", showingTranslation ? "1" : "0", "important");
    toggleBtn.textContent = showingTranslation ? "原文" : "译文";
  });

  const copyBtn = document.createElement("button");
  copyBtn.type = "button";
  copyBtn.dataset.pagelingoImageCopy = "true";
  copyBtn.textContent = "复制";
  copyBtn.title = "复制图片译文";
  setImportantStyle(copyBtn, pillBtnStyle);
  let copyTimer: number | null = null;
  copyBtn.addEventListener("click", (event) => {
    event.preventDefault();
    event.stopPropagation();
    void copyTextToClipboard(translatedCopyText).then((copied) => {
      if (!copyBtn.isConnected) return;
      copyBtn.textContent = copied ? "已复制" : "复制失败";
      if (copyTimer !== null) window.clearTimeout(copyTimer);
      copyTimer = window.setTimeout(() => {
        if (copyBtn.isConnected) copyBtn.textContent = "复制";
        copyTimer = null;
      }, 1600);
    });
  });

  const closeBtn = document.createElement("button");
  closeBtn.type = "button";
  closeBtn.textContent = "×";
  closeBtn.title = "关闭图片翻译";
  closeBtn.setAttribute("aria-label", "关闭图片翻译");
  setImportantStyle(closeBtn, {
    border: "0",
    background: "rgba(255, 255, 255, 0.12)",
    color: "#f8fafc",
    width: "20px",
    height: "20px",
    "border-radius": "999px",
    display: "inline-flex",
    "align-items": "center",
    "justify-content": "center",
    cursor: "pointer",
    font: "600 13px/1 system-ui, sans-serif",
  });
  closeBtn.addEventListener("click", (event) => {
    event.preventDefault();
    event.stopPropagation();
    cleanupImageOverlay(target, overlay);
  });

  toolbar.append(toggleBtn, copyBtn, closeBtn);
  return toolbar;
}

function renderTranslatedRegions(
  target: HTMLElement,
  overlay: HTMLDivElement,
  regions: readonly OcrRegion[],
  ocrWidth: number,
  ocrHeight: number,
  pixels: ArrayBuffer,
): void {
  overlay.replaceChildren();
  positionImageOverlay(target, overlay);
  if (regions.length === 0) {
    showImageError(target, overlay, "图片中未检测到需要翻译的文字");
    return;
  }

  const rect = target.getBoundingClientRect();
  const canvas = document.createElement("canvas");
  canvas.dataset.pagelingoImageCanvas = "true";
  setImportantStyle(canvas, {
    position: "absolute",
    left: "0",
    top: "0",
    width: "100%",
    height: "100%",
    display: "block",
    margin: "0",
    padding: "0",
    border: "0",
    opacity: "0",
    transition: "opacity 220ms ease",
    "pointer-events": "none",
    "box-sizing": "border-box",
  });

  const rendered = renderTranslatedImageToCanvas(canvas, {
    ...(target instanceof HTMLImageElement ? { image: target } : {}),
    regions,
    ocrWidth,
    ocrHeight,
    pixels,
    displayWidth: rect.width || ocrWidth,
    displayHeight: rect.height || ocrHeight,
    devicePixelRatio: window.devicePixelRatio || 1,
    paintBaseImage: false,
  });
  if (!rendered) {
    showImageError(target, overlay, "无法创建图片画布");
    return;
  }

  const copyText = regions
    .map((region) => region.text.trim())
    .filter(Boolean)
    .join("\n");
  overlay.append(canvas, createImageToggleToolbar(target, overlay, canvas, copyText));
  window.requestAnimationFrame(() => {
    if (canvas.isConnected) canvas.style.setProperty("opacity", "1", "important");
  });
}

async function imagePixels(srcUrl: string): Promise<{ width: number; height: number; pixels: ArrayBuffer }> {
  const response = await sendRuntimeMessage<{
    ok?: boolean;
    bytes?: ArrayBuffer;
    contentType?: string;
    error?: string;
  }>({ type: "fetch-image-bytes", url: srcUrl });
  if (!response?.ok || !(response.bytes instanceof ArrayBuffer)) {
    throw new Error(response?.error ?? "无法读取图片");
  }
  const blob = new Blob([response.bytes], { type: response.contentType || "application/octet-stream" });
  const bitmap = await createImageBitmap(blob);
  try {
    const scale = Math.min(1, MAX_OCR_IMAGE_SIDE / Math.max(bitmap.width, bitmap.height));
    const width = Math.max(1, Math.round(bitmap.width * scale));
    const height = Math.max(1, Math.round(bitmap.height * scale));
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext("2d", { willReadFrequently: true });
    if (!context) throw new Error("无法创建图片画布");
    context.drawImage(bitmap, 0, 0, width, height);
    const data = context.getImageData(0, 0, width, height).data;
    const pixels = data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength);
    return { width, height, pixels };
  } finally {
    bitmap.close();
  }
}

function translatedTextFromHtml(html: string): string {
  const parsed = parseHtmlDocument(html);
  return (parsed.body.textContent ?? html)
    .replace(/\r\n?/g, "\n")
    .split("\n")
    .map((line) => line.replace(/[^\S\n]+/g, " ").trim())
    .filter(Boolean)
    .join("\n");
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

async function translateOcrRegions(regions: readonly OcrRegion[]): Promise<OcrRegion[]> {
  if (regions.length === 0) return [];
  const settings = await loadSettings();
  const targetLanguage = normalizeDetectedLanguage(settings.targetLanguage) ?? settings.targetLanguage;
  const plan = await planImageRegionTranslations(regions, targetLanguage);
  const hasShortTerms = plan.items.some((item) => item.action === "short-term");
  if (plan.sourceLanguages.length === 0 && !hasShortTerms) {
    return regions.map((region) => ({ ...region }));
  }

  const supportedLanguages = new Set<string>();
  let firstUnsupportedError: unknown = null;
  for (const sourceLanguage of plan.sourceLanguages) {
    try {
      await assertCanTranslate(
        sourceLanguage,
        targetLanguage,
        `当前翻译引擎不支持 ${languageLabel(sourceLanguage)} → ${languageLabel(targetLanguage)}`,
      );
      supportedLanguages.add(sourceLanguage);
    } catch (error) {
      if (!firstUnsupportedError) firstUnsupportedError = error;
    }
  }
  if (plan.sourceLanguages.length > 0 && supportedLanguages.size === 0) {
    throw firstUnsupportedError ?? new Error("无法识别图片文字语言");
  }

  const provider = supportedLanguages.size > 0 ? new RuntimeMessageProvider() : null;
  if (provider) await provider.concurrentSegments();
  const terminologyByLanguage = new Map<string, ReturnType<typeof parseTerminology>>();
  for (const sourceLanguage of supportedLanguages) {
    terminologyByLanguage.set(
      sourceLanguage,
      parseTerminology(
        settings.glossaryCollections,
        sourceLanguage,
        targetLanguage,
        settings.builtinGlossaryEnabled,
        settings.enabledBuiltinDomains,
      ),
    );
  }

  return Promise.all(
    regions.map(async (region, index) => {
      const action = plan.items[index];
      if (!action || action.action === "skip") return { ...region };
      if (action.action === "short-term") return { ...region, text: action.text };
      const { sourceLanguage } = action;
      if (!provider || !supportedLanguages.has(sourceLanguage)) return { ...region };
      const terminology = terminologyByLanguage.get(sourceLanguage)!;
      const protectedRegion = protectTerminologyHtml(document, escapeHtml(region.text), terminology);
      let html = await provider.translateHtml({
        html: protectedRegion.html,
        sourceLanguage,
        targetLanguage,
        terminology: terminologyForText(terminology, region.text),
      });
      html = applyTerminologyCorrectionsHtml(document, html, region.text, terminology);
      const restoredHtml = restoreTerminologyHtml(document, html, protectedRegion.replacements);
      const translatedText = translatedTextFromHtml(restoredHtml) || region.text;
      return { ...region, text: normalizeImagePunctuation(translatedText) };
    }),
  );
}

async function translateImage(srcUrl: string): Promise<void> {
  const match = findImageTarget(srcUrl);
  if (!match) throw new Error("找不到当前图片，请重新右键后再试");
  const { element, sourceUrl } = match;
  const overlay = createImageOverlay(element);
  const requestId = `img-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  imageRequests.set(requestId, { element, overlay });
  showImageLoading(overlay, "正在读取图片", 0.08);
  try {
    const input = await imagePixels(sourceUrl);
    if (!overlay.isConnected || imageOverlays.get(element) !== overlay) return;
    showImageLoading(overlay, "正在识别图片文字", 0.16);
    const response = await sendRuntimeMessage<{
      ok?: boolean;
      regions?: OcrRegion[];
      error?: string;
    }>({
      type: "recognize-image",
      requestId,
      width: input.width,
      height: input.height,
      pixels: input.pixels,
    });
    if (!response?.ok || !Array.isArray(response.regions)) {
      throw new Error(response?.error ?? "图片文字识别失败");
    }
    if (!overlay.isConnected || imageOverlays.get(element) !== overlay) return;
    showImageLoading(overlay, "正在翻译图片文字", 0.86);
    const translated = await translateOcrRegions(response.regions);
    if (!overlay.isConnected || imageOverlays.get(element) !== overlay) return;
    const changed = translated.filter((region, index) => {
      const source = response.regions?.[index]?.text ?? "";
      return region.text.replace(/\s+/g, " ").trim() !== source.replace(/\s+/g, " ").trim();
    });
    renderTranslatedRegions(element, overlay, changed, input.width, input.height, input.pixels);
  } catch (error) {
    if (overlay.isConnected && imageOverlays.get(element) === overlay) {
      showImageError(element, overlay, error instanceof Error ? error.message : String(error));
    }
    throw error;
  } finally {
    imageRequests.delete(requestId);
  }
}

function restoreImage(srcUrl: string): boolean {
  const match = findImageTarget(srcUrl);
  if (!match) return false;
  const overlay = imageOverlays.get(match.element);
  if (!overlay) return false;
  cleanupImageOverlay(match.element, overlay);
  return true;
}

async function toggleImageTranslation(srcUrl: string): Promise<boolean> {
  const match = findImageTarget(srcUrl);
  if (!match) throw new Error("找不到当前图片，请重新右键后再试");
  if (imageOverlays.has(match.element)) {
    restoreImage(srcUrl);
    return false;
  }
  await translateImage(srcUrl);
  return imageOverlays.has(match.element);
}

function isImageTranslated(srcUrl: string): boolean {
  const match = findImageTarget(srcUrl);
  return Boolean(match && imageOverlays.has(match.element));
}

function handleProgress(requestId: string | undefined, status: string, progress?: number): void {
  const entry = typeof requestId === "string"
    ? imageRequests.get(requestId)
    : Array.from(imageRequests.values()).at(-1);
  if (entry?.overlay?.isConnected) {
    showImageLoading(entry.overlay, status, progress);
  }
}

function refreshImageOverlayPositions(): void {
  imageOverlayPositionFrame = null;
  for (const [target, overlay] of imageOverlays) {
    if (!target.isConnected) {
      cleanupImageOverlay(target, overlay);
      continue;
    }
    positionImageOverlay(target, overlay);
  }
}

function scheduleImageOverlayRefresh(): void {
  if (imageOverlays.size === 0 || imageOverlayPositionFrame !== null) return;
  if (typeof requestAnimationFrame === "function") {
    imageOverlayPositionFrame = requestAnimationFrame(refreshImageOverlayPositions);
  } else {
    refreshImageOverlayPositions();
  }
}

const runtimeScope = globalThis as typeof globalThis & {
  __pagelingoImageRuntime?: PageLingoImageRuntime;
};

if (!runtimeScope.__pagelingoImageRuntime && typeof window !== "undefined") {
  window.addEventListener("resize", scheduleImageOverlayRefresh, { passive: true });
  window.addEventListener("scroll", scheduleImageOverlayRefresh, { passive: true });
  runtimeScope.__pagelingoImageRuntime = {
    translateImage,
    toggleImageTranslation,
    restoreImage,
    isImageTranslated,
    handleProgress,
  };
}
