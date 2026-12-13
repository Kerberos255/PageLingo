import { loadSettings } from "./settings";
import { sendFrameMessage } from "./main-frame-message";
import { isEdgeEdition } from "./edition";
import { INITIAL_DEFAULT_PACK_KEY, isInitialPackSettled } from "./initial-language-pack";
import { ensureContentFeatureInjected } from "./content-feature-scripts";

const IMAGE_MENU_ID = "pagelingo-translate-image";
const PAGE_MENU_ID = "pagelingo-translate-page";
const SELECTION_MENU_ID = "pagelingo-translate-selection";
const LEGACY_RETRANSLATE_SEGMENT_MENU_ID = "pagelingo-retranslate-segment";
const OPEN_PDF_MENU_ID = "pagelingo-open-pdf-reader";

export const TOGGLE_PAGE_TRANSLATION_COMMAND = "toggle-page-translation";

interface ContextMenuFrameInfo {
  frameId?: number | undefined;
  srcUrl?: string | undefined;
}

function parsePdfTabUrl(rawUrl: string): { kind: "remote" | "local"; url: string; fileName: string } | null {
  if (!rawUrl) return null;
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:" && parsed.protocol !== "file:") return null;
    const isPdf = /\.pdf$/i.test(parsed.pathname) || parsed.searchParams.get("format")?.toLowerCase() === "pdf";
    if (!isPdf) return null;
    const rawName = decodeURIComponent(parsed.pathname.split("/").pop() || "");
    return {
      kind: parsed.protocol === "file:" ? "local" : "remote",
      url: rawUrl,
      fileName: rawName,
    };
  } catch {
    return null;
  }
}

export function buildReaderUrlForPdf(rawUrl: string): string {
  const baseUrl = browser.runtime.getURL("reader.html");
  const info = parsePdfTabUrl(rawUrl);
  if (!info) return baseUrl;
  if (info.kind === "local") {
    const params = new URLSearchParams({ localPdf: "1" });
    if (info.fileName) params.set("name", info.fileName);
    return `${baseUrl}?${params.toString()}`;
  }
  return `${baseUrl}?url=${encodeURIComponent(info.url)}`;
}

async function removeContextMenu(id: string): Promise<void> {
  try {
    await browser.contextMenus.remove(id);
  } catch {
    // Missing menu is expected during first startup.
  }
}

export async function syncContextMenus(): Promise<void> {
  await Promise.all([
    removeContextMenu(IMAGE_MENU_ID),
    removeContextMenu(PAGE_MENU_ID),
    removeContextMenu(SELECTION_MENU_ID),
    removeContextMenu(LEGACY_RETRANSLATE_SEGMENT_MENU_ID),
    removeContextMenu(OPEN_PDF_MENU_ID),
  ]);
  const settings = await loadSettings();
  // Firefox folds an extension's context menu into a submenu whenever >=2 items are
  // simultaneously visible in the same context. Keep page, selection, and image actions
  // disjoint so each stays directly clickable in the top-level menu before and after translation.
  browser.contextMenus.create({
    id: SELECTION_MENU_ID,
    title: "PageLingo · 翻译所选内容",
    contexts: ["selection"],
  });
  browser.contextMenus.create({
    id: PAGE_MENU_ID,
    title: "PageLingo · 翻译本页",
    contexts: ["page", "link"],
  });
  browser.contextMenus.create({
    id: OPEN_PDF_MENU_ID,
    title: "PageLingo · 在阅读器中打开 PDF",
    contexts: ["link"],
    targetUrlPatterns: ["http://*/*.pdf*", "https://*/*.pdf*", "http://*/*.PDF*", "https://*/*.PDF*"],
  });
  if (settings.imageTranslationEnabled) {
    browser.contextMenus.create({
      id: IMAGE_MENU_ID,
      title: "PageLingo · 翻译图片",
      contexts: ["image"],
    });
  }
  if (isEdgeEdition()) await refreshEdgePageContextMenu();
}

function sendContextMessage(
  tabId: number,
  info: browser.contextMenus.OnClickData | ContextMenuFrameInfo,
  message: unknown,
): Promise<unknown> {
  const options = typeof info.frameId === "number" ? { frameId: info.frameId } : undefined;
  return browser.tabs.sendMessage(tabId, message, options);
}

async function refreshContextMenuTitles(
  info: ContextMenuFrameInfo,
  tab?: browser.tabs.Tab,
): Promise<void> {
  if (!tab?.id) return;
  try {
    const state = await sendContextMessage(tab.id, info, {
      type: "get-context-menu-state",
      srcUrl: typeof info.srcUrl === "string" ? info.srcUrl : undefined,
    }) as { pageTranslated?: boolean; imageTranslated?: boolean } | undefined;
    await browser.contextMenus.update(PAGE_MENU_ID, {
      title: state?.pageTranslated ? "PageLingo · 显示原文" : "PageLingo · 翻译本页",
    });
    if (typeof info.srcUrl === "string") {
      try {
        await browser.contextMenus.update(IMAGE_MENU_ID, {
          title: state?.imageTranslated ? "PageLingo · 还原图片" : "PageLingo · 翻译图片",
        });
      } catch {
        // Image translation may be disabled, so the image menu may not exist.
      }
    }
    if (typeof browser.contextMenus.refresh === "function") await browser.contextMenus.refresh();
  } catch {
    try {
      await browser.contextMenus.update(PAGE_MENU_ID, { title: "PageLingo · 翻译本页" });
      if (typeof browser.contextMenus.refresh === "function") await browser.contextMenus.refresh();
    } catch {
      // Ignore if menu is not ready yet.
    }
  }
}

// Chromium has no onShown/refresh hook. Publish the title before the menu
// opens, from the same top frame that the Edge page command operates on.
let edgeMenuRefreshPending = false;
let edgeMenuRefresh: Promise<void> | undefined;

export function refreshEdgePageContextMenu(): Promise<void> {
  edgeMenuRefreshPending = true;
  return edgeMenuRefresh ??= Promise.resolve().then(async () => {
    while (edgeMenuRefreshPending) {
      edgeMenuRefreshPending = false;
      const [tab] = await browser.tabs.query({ active: true, lastFocusedWindow: true }).catch(() => []);
      const state = tab?.id === undefined ? undefined : await sendContextMessage(tab.id, { frameId: 0 }, {
        type: "get-context-menu-state",
      }).catch(() => undefined) as { pageTranslated?: boolean } | undefined;
      if (edgeMenuRefreshPending) continue;
      await browser.contextMenus.update(PAGE_MENU_ID, {
        title: state?.pageTranslated ? "PageLingo · 显示原文" : "PageLingo · 翻译本页",
      }).catch(() => undefined);
    }
  }).finally(() => { edgeMenuRefresh = undefined; });
}

async function handleTogglePageCommand(explicitTab?: browser.tabs.Tab): Promise<void> {
  const tab = explicitTab?.id
    ? explicitTab
    : (await browser.tabs.query({ active: true, currentWindow: true }))[0];
  if (!tab?.id) return;
  if (typeof tab.url === "string" && parsePdfTabUrl(tab.url)) {
    await browser.tabs.create({ url: buildReaderUrlForPdf(tab.url) }).catch(() => undefined);
    return;
  }
  await sendFrameMessage(tab.id, 0, { type: "toggle-page-translation" }).catch(() => undefined);
}

export function initializeBrowserControls(): void {
  browser.contextMenus.onClicked.addListener((info, tab) => {
    if (!tab?.id) return;
    if (info.menuItemId === SELECTION_MENU_ID) {
      const selectionText = typeof info.selectionText === "string" ? info.selectionText : undefined;
      void sendFrameMessage(tab.id, info.frameId ?? 0, {
        type: "translate-selection",
        selectionText,
      }).catch(() => undefined);
      return;
    }
    if (info.menuItemId === OPEN_PDF_MENU_ID && typeof info.linkUrl === "string") {
      void browser.tabs.create({ url: buildReaderUrlForPdf(info.linkUrl) }).catch(() => undefined);
      return;
    }
    if (info.menuItemId === IMAGE_MENU_ID && typeof info.srcUrl === "string") {
      const frameId = info.frameId ?? 0;
      const srcUrl = info.srcUrl;
      void ensureContentFeatureInjected(tab.id, frameId, "image-translation")
        .catch(() => false)
        .then(() => sendFrameMessage(tab.id!, frameId, { type: "toggle-image-translation", srcUrl }))
        .catch(() => undefined);
      return;
    }
    if (info.menuItemId === PAGE_MENU_ID) {
      const frameId = isEdgeEdition() ? 0 : info.frameId ?? 0;
      void sendFrameMessage(tab.id, frameId, { type: "toggle-page-translation" }).catch(() => undefined);
    }
  });
  browser.contextMenus.onShown?.addListener((info, tab) => {
    void refreshContextMenuTitles(info, tab);
  });
  browser.commands?.onCommand?.addListener((command, tab) => {
    if (command === TOGGLE_PAGE_TRANSLATION_COMMAND) {
      void handleTogglePageCommand(tab);
    }
  });
  browser.storage.onChanged.addListener((changes, areaName) => {
    if (areaName === "local" && changes.imageTranslationEnabled) void syncContextMenus();
  });
  browser.runtime.onInstalled.addListener(() => void syncContextMenus());
  browser.runtime.onStartup.addListener(() => void syncContextMenus());
  if (isEdgeEdition()) {
    browser.tabs.onActivated.addListener(() => void refreshEdgePageContextMenu());
    browser.tabs.onUpdated.addListener((_tabId, change, tab) => {
      if (tab.active && change.status) void refreshEdgePageContextMenu();
    });
    browser.windows.onFocusChanged.addListener(() => void refreshEdgePageContextMenu());
    // Existing menu items persist when the MV3 worker goes idle. Avoid
    // recreating them with their default title on every worker wake.
    void refreshEdgePageContextMenu();
  } else {
    void syncContextMenus();
  }
}

export function initializeEdgeServiceWorkerControls(
  dispatch: (event: string, payload?: unknown) => Promise<void>,
): void {
  browser.runtime.onInstalled.addListener((details) => {
    if (details.reason === "install") {
      void browser.i18n.getAcceptLanguages().catch(() => []).then((accepted) =>
        dispatch("install", { locale: browser.i18n.getUILanguage(), accepted }));
    }
  });
  browser.runtime.onStartup.addListener(() => {
    void browser.storage.local.get(INITIAL_DEFAULT_PACK_KEY)
      .then((stored) => {
        if (!isInitialPackSettled(stored[INITIAL_DEFAULT_PACK_KEY])) {
          return dispatch("ensure-initial-pack");
        }
        return undefined;
      })
      .catch(() => undefined);
  });
  browser.storage.onChanged.addListener((changes, areaName) => {
    if (areaName !== "local") return;
    if (changes.activeTranslationEngineId || changes.translationEngines) {
      void dispatch("engine-settings");
    }
  });
  initializeBrowserControls();
}
