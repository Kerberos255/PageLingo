import { browserProduct } from "./shared/edition";
import {
    analyzeGlossaryEditorText,
    createGlossaryId,
    glossaryEntriesToText,
    languageLabel,
    loadSettings,
    normalizeSitePattern,
    parseGlossaryEditorText,
    saveAutoTranslateEnabled,
    saveBuiltinGlossaryEnabled,
    saveDisplayMode,
    saveEnabledBuiltinDomains,
    saveGlossaryCollections,
    saveImageOcrProfileId,
    saveImageTranslationEnabled,
    saveLanguageRules,
    saveModelUpdatePolicy,
    saveSelectionQuickTranslateButton,
    saveSiteRules,
    saveTargetLanguage,
    splitDelimitedGlossaryLines,
    type DisplayMode,
    type GlossaryCollection,
    type ModelUpdatePolicy,
} from "./shared/settings";
import {
    BUILTIN_DOMAIN_GLOSSARIES,
    domainGlossaryEntryCount,
    domainGlossaryToEntries,
    type BuiltinDomainGlossary,
} from "./shared/glossary-domains";
import {
    exportGlossaryAsCsv,
    exportGlossaryAsTxt,
    importGlossaryFile,
    mergeGlossaryEntries,
} from "./shared/glossary-import";
import { sendRuntimeMessage } from "./shared/runtime-message";
import { createSearchableSelectController } from "./shared/searchable-select";
import { LANGUAGE_PACK_CHANNEL } from "./shared/initial-language-pack";
import { showOptionsToast } from "./options-toast";
import { initializeTranslationEngines } from "./options-engines";
import { initializeVideoSubtitleSettings } from "./options-video-subtitles";
import { initializeBilingualStyleSettings } from "./options-bilingual-style";

interface LanguageOption {
    code: string;
    label: string;
}

interface LanguagePackDirection {
    key: string;
    sourceLanguage: string;
    targetLanguage: string;
    bytes: number;
    version: string;
    installed: boolean;
    updateAvailable: boolean;
    latestVersion: string;
}

interface LanguagePackInfo {
    language: string;
    label: string;
    totalBytes: number;
    installedBytes: number;
    installed: boolean;
    partial: boolean;
    updateAvailable: boolean;
    directions: LanguagePackDirection[];
}

interface LanguageCatalog {
    sourceLanguages: LanguageOption[];
    targetLanguages: LanguageOption[];
    packs: LanguagePackInfo[];
    updateCheckedAt: number;
    updateCount: number;
    downloadingLanguages?: string[];
}

interface ImageOcrProfileStatus {
    id: string;
    label: string;
    languagesLabel: string;
    installed: boolean;
    detectionInstalled?: boolean;
    recognitionBytes: number;
    totalBytes: number;
}

interface ImageOcrStatus {
    installed: boolean;
    totalBytes: number;
    runtimeSupported: boolean;
    activeProfileId?: string;
    detectionInstalled?: boolean;
    detectionBytes?: number;
    docLayoutInstalled?: boolean;
    docLayoutBytes?: number;
    profiles?: ImageOcrProfileStatus[];
}

interface OptionsRuntimeResponse {
    ok?: boolean;
    error?: string;
    catalog?: LanguageCatalog;
    pack?: LanguagePackInfo;
    status?: ImageOcrStatus;
}

type RuleGroupKey = "always-site" | "never-site" | "always-language" | "never-language";
const INLINE_RULE_CHIP_LIMIT = 12;

const radios = Array.from(document.querySelectorAll<HTMLInputElement>('input[name="display-mode"]'));
const autoToggle = document.querySelector<HTMLInputElement>("#auto-translate-enabled");
const selectionQuickButtonToggle = document.querySelector<HTMLInputElement>("#selection-quick-translate-button");
const shortcutDisplay = document.querySelector<HTMLElement>("#shortcut-display");
const targetSelect = document.querySelector<HTMLSelectElement>("#target-language");
const neverSiteInput = document.querySelector<HTMLInputElement>("#never-site-input");
const neverSiteAdd = document.querySelector<HTMLButtonElement>("#never-site-add");
const neverSiteList = document.querySelector<HTMLElement>("#never-site-list");
const neverSiteCount = document.querySelector<HTMLElement>("#never-site-count");
const alwaysSiteInput = document.querySelector<HTMLInputElement>("#always-site-input");
const alwaysSiteAdd = document.querySelector<HTMLButtonElement>("#always-site-add");
const alwaysSiteList = document.querySelector<HTMLElement>("#always-site-list");
const alwaysSiteCount = document.querySelector<HTMLElement>("#always-site-count");
const neverLanguageSelect = document.querySelector<HTMLSelectElement>("#never-language-select");
const neverLanguageAdd = document.querySelector<HTMLButtonElement>("#never-language-add");
const neverLanguageList = document.querySelector<HTMLElement>("#never-language-list");
const neverLanguageCount = document.querySelector<HTMLElement>("#never-language-count");
const alwaysLanguageSelect = document.querySelector<HTMLSelectElement>("#always-language-select");
const alwaysLanguageAdd = document.querySelector<HTMLButtonElement>("#always-language-add");
const alwaysLanguageList = document.querySelector<HTMLElement>("#always-language-list");
const alwaysLanguageCount = document.querySelector<HTMLElement>("#always-language-count");
const manageRuleButtons = Array.from(document.querySelectorAll<HTMLButtonElement>("[data-manage-rules]"));
const rulesManagerDialog = document.querySelector<HTMLDialogElement>("#rules-manager-dialog");
const rulesManagerTitle = document.querySelector<HTMLElement>("#rules-manager-title");
const rulesManagerCount = document.querySelector<HTMLElement>("#rules-manager-count");
const rulesManagerSearch = document.querySelector<HTMLInputElement>("#rules-manager-search");
const rulesManagerList = document.querySelector<HTMLElement>("#rules-manager-list");
const rulesManagerEmpty = document.querySelector<HTMLElement>("#rules-manager-empty");
const closeRulesManagerButton = document.querySelector<HTMLButtonElement>("#close-rules-manager");
const doneRulesManagerButton = document.querySelector<HTMLButtonElement>("#done-rules-manager");
const clearAllRulesButton = document.querySelector<HTMLButtonElement>("#clear-all-rules");
const packSelect = document.querySelector<HTMLSelectElement>("#language-pack-select");
const downloadPackButton = document.querySelector<HTMLButtonElement>("#download-language-pack");
const packList = document.querySelector<HTMLElement>("#language-pack-list");
const updatePolicy = document.querySelector<HTMLSelectElement>("#model-update-policy");
const checkUpdates = document.querySelector<HTMLButtonElement>("#check-model-updates");
const updateStatus = document.querySelector<HTMLElement>("#model-update-status");
const imageToggle = document.querySelector<HTMLInputElement>("#image-translation-enabled");
const imageOcrProfileSelect = document.querySelector<HTMLSelectElement>("#image-ocr-profile-select");
const imageOcrProfileList = document.querySelector<HTMLElement>("#image-ocr-profile-list");
const builtinGlossaryToggle = document.querySelector<HTMLInputElement>("#builtin-glossary-enabled");
const glossaryDomainList = document.querySelector<HTMLElement>("#glossary-domain-list");
const glossaryCollectionList = document.querySelector<HTMLElement>("#glossary-collection-list");
const createGlossaryButton = document.querySelector<HTMLButtonElement>("#create-glossary");
const glossaryEditor = document.querySelector<HTMLElement>("#glossary-editor");
const glossaryEditorTitle = document.querySelector<HTMLElement>("#glossary-editor-title");
const glossaryNameInput = document.querySelector<HTMLInputElement>("#glossary-name");
const glossaryEntriesTextarea = document.querySelector<HTMLTextAreaElement>("#glossary-entries");
const glossaryEntriesStats = document.querySelector<HTMLElement>("#glossary-entries-stats");
const glossaryImportSummary = document.querySelector<HTMLElement>("#glossary-import-summary");
const glossarySplitHint = document.querySelector<HTMLElement>("#glossary-split-hint");
const glossarySplitHintText = document.querySelector<HTMLElement>("#glossary-split-hint-text");
const glossarySplitDelimitedButton = document.querySelector<HTMLButtonElement>("#glossary-split-delimited");
const glossaryImportDropzone = document.querySelector<HTMLElement>("#glossary-import-dropzone");
const glossaryImportPickButton = document.querySelector<HTMLButtonElement>("#glossary-import-pick");
const glossaryImportFileInput = document.querySelector<HTMLInputElement>("#glossary-import-file");
const exportGlossaryTxtButton = document.querySelector<HTMLButtonElement>("#export-glossary-txt");
const exportGlossaryCsvButton = document.querySelector<HTMLButtonElement>("#export-glossary-csv");
const saveGlossaryButton = document.querySelector<HTMLButtonElement>("#save-glossary");
const cancelGlossaryButton = document.querySelector<HTMLButtonElement>("#cancel-glossary");
const closeGlossaryEditorButton = document.querySelector<HTMLButtonElement>("#close-glossary-editor");
const deleteGlossaryButton = document.querySelector<HTMLButtonElement>("#delete-glossary");
const glossaryPreviewDialog = document.querySelector<HTMLDialogElement>("#glossary-preview-dialog");
const glossaryPreviewTitle = document.querySelector<HTMLElement>("#glossary-preview-title");
const glossaryPreviewCount = document.querySelector<HTMLElement>("#glossary-preview-count");
const glossaryPreviewSearch = document.querySelector<HTMLInputElement>("#glossary-preview-search");
const glossaryPreviewList = document.querySelector<HTMLElement>("#glossary-preview-list");
const glossaryPreviewEmpty = document.querySelector<HTMLElement>("#glossary-preview-empty");
const closeGlossaryPreviewButton = document.querySelector<HTMLButtonElement>("#close-glossary-preview");
const doneGlossaryPreviewButton = document.querySelector<HTMLButtonElement>("#done-glossary-preview");
const copyDomainAsCustomButton = document.querySelector<HTMLButtonElement>("#copy-domain-as-custom");
const imageStatus = document.querySelector<HTMLElement>("#image-ocr-status");
const imageOcrAction = document.querySelector<HTMLButtonElement>("#image-ocr-action");
const translationCacheStatus = document.querySelector<HTMLElement>("#translation-cache-status");
const clearCacheButton = document.querySelector<HTMLButtonElement>("#clear-translation-cache");
const navItems = Array.from(document.querySelectorAll<HTMLElement>("[data-settings-page]"));
const pages = Array.from(document.querySelectorAll<HTMLElement>(".settings-page"));

let neverTranslateSites: string[] = [];
let alwaysTranslateSites: string[] = [];
let neverTranslateLanguages: string[] = [];
let alwaysTranslateLanguages: string[] = [];
let activeRuleManagerGroup: RuleGroupKey | null = null;
let sourceLanguages: LanguageOption[] = [];
let packs: LanguagePackInfo[] = [];
let downloadingLanguages: string[] = [];
let packRefreshPending = false;
let packRefreshQueued = false;
let packOperations = 0;
let currentImageOcrStatus: ImageOcrStatus | undefined;
let enabledBuiltinDomains: string[] = [];
let glossaryCollections: GlossaryCollection[] = [];
let editingGlossaryId: string | null = null;
let previewingDomain: BuiltinDomainGlossary | null = null;

function setChecked(mode: DisplayMode): void {
    for (const radio of radios)
        radio.checked = radio.value === mode;
}

function showSaved(message = "已保存", timeout = 1600, isError = false): void {
    showOptionsToast(message, { timeout, tone: isError ? "error" : "info" });
}

function formatBytes(bytes: number): string {
    return bytes >= 1024 * 1024 ? `${(bytes / 1024 / 1024).toFixed(1)} MB` : `${Math.round(bytes / 1024)} KB`;
}

function formatCheckedAt(value: number): string {
    if (!value)
        return "尚未检查更新";
    return `上次检查：${new Intl.DateTimeFormat("zh-CN", { dateStyle: "short", timeStyle: "short" }).format(new Date(value))}`;
}

const settingsLangPickers = createSearchableSelectController(document);
if (targetSelect) settingsLangPickers.attach(targetSelect, { kind: "language", className: "settings-lang-trigger" });
if (packSelect) settingsLangPickers.attach(packSelect, { kind: "language", className: "settings-lang-trigger" });
if (alwaysLanguageSelect) settingsLangPickers.attach(alwaysLanguageSelect, { kind: "language", className: "settings-lang-trigger" });
if (neverLanguageSelect) settingsLangPickers.attach(neverLanguageSelect, { kind: "language", className: "settings-lang-trigger" });

function syncCachedLanguageDots(): void {
    const cached = new Set<string>();
    for (const pack of packs) {
        if (pack.installed || pack.partial) cached.add(pack.language);
    }
    if (cached.size > 0) cached.add("en");
    settingsLangPickers.setCachedLanguages(cached);
}

function applyCatalog(catalog: LanguageCatalog): void {
    packs = [...catalog.packs].sort((a, b) => a.label.localeCompare(b.label, "zh-CN"));
    downloadingLanguages = Array.isArray(catalog.downloadingLanguages) ? [...catalog.downloadingLanguages] : [];
    sourceLanguages = [...catalog.sourceLanguages];
    fillSelect(neverLanguageSelect, sourceLanguages);
    fillSelect(alwaysLanguageSelect, sourceLanguages);
    if (updateStatus) {
        updateStatus.textContent = catalog.updateCount > 0
            ? `${formatCheckedAt(catalog.updateCheckedAt)} · ${catalog.updateCount} 个方向有更新`
            : `${formatCheckedAt(catalog.updateCheckedAt)} · 已是最新`;
    }
    renderPacks();
    renderPackPicker();
    syncCachedLanguageDots();
    settingsLangPickers.sync();
}

async function refreshLanguageCatalogLive(fromChannel = false): Promise<void> {
    if (!packs.length) {
        packRefreshQueued ||= fromChannel;
        return;
    }
    if (!fromChannel && document.hidden) return;
    if (packRefreshPending || packOperations > 0) {
        packRefreshQueued ||= fromChannel;
        return;
    }
    const previousPacks = packs;
    const previousDownloading = downloadingLanguages;
    packRefreshPending = true;
    try {
        const response = await sendRuntimeMessage<OptionsRuntimeResponse>({ type: "get-language-catalog" });
        if (!response?.ok || !response.catalog || packs !== previousPacks || packOperations > 0) return;
        const nextPacks = [...response.catalog.packs].sort((a, b) => a.label.localeCompare(b.label, "zh-CN"));
        const nextDownloading = Array.isArray(response.catalog.downloadingLanguages)
            ? [...response.catalog.downloadingLanguages]
            : [];
        if (
            JSON.stringify(nextPacks) === JSON.stringify(previousPacks)
            && JSON.stringify(nextDownloading) === JSON.stringify(previousDownloading)
        ) {
            return;
        }
        const selected = packSelect?.value;
        packs = nextPacks;
        downloadingLanguages = nextDownloading;
        renderPacks();
        renderPackPicker();
        if (packSelect && selected && Array.from(packSelect.options).some((option) => option.value === selected)) {
            packSelect.value = selected;
        }
        syncCachedLanguageDots();
        settingsLangPickers.sync();
    } catch {
        // Ignore transient background wake errors.
    } finally {
        packRefreshPending = false;
        flushLanguagePackRefresh();
    }
}

function flushLanguagePackRefresh(): void {
    if (!packRefreshQueued || packRefreshPending || packOperations > 0 || !packs.length) return;
    packRefreshQueued = false;
    void refreshLanguageCatalogLive(true);
}

function fillSelect(select: HTMLSelectElement | null, languages: readonly LanguageOption[]): void {
    if (!select)
        return;
    select.replaceChildren();
    for (const language of languages) {
        const option = document.createElement("option");
        option.value = language.code;
        option.textContent = language.label;
        select.append(option);
    }
}

interface RuleGroupDescriptor {
    key: RuleGroupKey;
    title: string;
    emptyText: string;
    searchPlaceholder: string;
    container: HTMLElement | null;
    countEl: HTMLElement | null;
    values: () => readonly string[];
    labelFor: (value: string) => string;
    removeValue: (value: string) => void;
    clearAll: () => void;
}

function getRuleGroupDescriptor(key: RuleGroupKey): RuleGroupDescriptor {
    if (key === "always-site") {
        return {
            key,
            title: "网站规则 · 总是翻译",
            emptyText: "暂无网址",
            searchPlaceholder: "搜索域名...",
            container: alwaysSiteList,
            countEl: alwaysSiteCount,
            values: () => alwaysTranslateSites,
            labelFor: (value) => value,
            removeValue: (value) => {
                alwaysTranslateSites = alwaysTranslateSites.filter((item) => item !== value);
                void saveSiteRules(neverTranslateSites, alwaysTranslateSites).then(() => { renderRuleLists(); showSaved(); });
            },
            clearAll: () => {
                alwaysTranslateSites = [];
                void saveSiteRules(neverTranslateSites, alwaysTranslateSites).then(() => { renderRuleLists(); showSaved("已清空该组规则"); });
            },
        };
    }
    if (key === "never-site") {
        return {
            key,
            title: "网站规则 · 不自动翻译",
            emptyText: "暂无网址",
            searchPlaceholder: "搜索域名...",
            container: neverSiteList,
            countEl: neverSiteCount,
            values: () => neverTranslateSites,
            labelFor: (value) => value,
            removeValue: (value) => {
                neverTranslateSites = neverTranslateSites.filter((item) => item !== value);
                void saveSiteRules(neverTranslateSites, alwaysTranslateSites).then(() => { renderRuleLists(); showSaved(); });
            },
            clearAll: () => {
                neverTranslateSites = [];
                void saveSiteRules(neverTranslateSites, alwaysTranslateSites).then(() => { renderRuleLists(); showSaved("已清空该组规则"); });
            },
        };
    }
    if (key === "always-language") {
        return {
            key,
            title: "语言规则 · 总是翻译",
            emptyText: "暂无语言",
            searchPlaceholder: "搜索语言名称或代码...",
            container: alwaysLanguageList,
            countEl: alwaysLanguageCount,
            values: () => alwaysTranslateLanguages,
            labelFor: languageLabel,
            removeValue: (value) => {
                alwaysTranslateLanguages = alwaysTranslateLanguages.filter((item) => item !== value);
                void saveLanguageRules(neverTranslateLanguages, alwaysTranslateLanguages).then(() => { renderRuleLists(); showSaved(); });
            },
            clearAll: () => {
                alwaysTranslateLanguages = [];
                void saveLanguageRules(neverTranslateLanguages, alwaysTranslateLanguages).then(() => { renderRuleLists(); showSaved("已清空该组规则"); });
            },
        };
    }
    return {
        key: "never-language",
        title: "语言规则 · 跳过翻译",
        emptyText: "暂无语言",
        searchPlaceholder: "搜索语言名称或代码...",
        container: neverLanguageList,
        countEl: neverLanguageCount,
        values: () => neverTranslateLanguages,
        labelFor: languageLabel,
        removeValue: (value) => {
            neverTranslateLanguages = neverTranslateLanguages.filter((item) => item !== value);
            void saveLanguageRules(neverTranslateLanguages, alwaysTranslateLanguages).then(() => { renderRuleLists(); showSaved(); });
        },
        clearAll: () => {
            neverTranslateLanguages = [];
            void saveLanguageRules(neverTranslateLanguages, alwaysTranslateLanguages).then(() => { renderRuleLists(); showSaved("已清空该组规则"); });
        },
    };
}

function renderRuleGroupChips(descriptor: RuleGroupDescriptor): void {
    const values = descriptor.values();
    if (descriptor.countEl) descriptor.countEl.textContent = String(values.length);
    const manageBtn = manageRuleButtons.find((button) => button.dataset.manageRules === descriptor.key);
    if (manageBtn) manageBtn.hidden = values.length === 0;
    if (!descriptor.container) return;
    descriptor.container.replaceChildren();
    if (values.length === 0) {
        const empty = document.createElement("div");
        empty.className = "empty-state";
        empty.textContent = descriptor.emptyText;
        descriptor.container.append(empty);
        return;
    }
    const visibleValues = values.slice(0, INLINE_RULE_CHIP_LIMIT);
    for (const value of visibleValues) {
        const text = descriptor.labelFor(value);
        const chip = document.createElement("span");
        chip.className = "rule-chip";
        const label = document.createElement("span");
        label.className = "rule-chip-label";
        label.textContent = text;
        label.title = text;
        const remove = document.createElement("button");
        remove.type = "button";
        remove.className = "rule-chip-remove";
        remove.textContent = "×";
        remove.setAttribute("aria-label", `移除 ${text}`);
        remove.addEventListener("click", () => descriptor.removeValue(value));
        chip.append(label, remove);
        descriptor.container.append(chip);
    }
    const hiddenCount = values.length - visibleValues.length;
    if (hiddenCount > 0) {
        const more = document.createElement("button");
        more.type = "button";
        more.className = "rule-chip-more";
        more.textContent = `+${hiddenCount} 项 · 查看全部`;
        more.addEventListener("click", () => openRulesManager(descriptor.key));
        descriptor.container.append(more);
    }
}

function renderRulesManagerDialog(): void {
    if (!activeRuleManagerGroup || !rulesManagerList) return;
    const descriptor = getRuleGroupDescriptor(activeRuleManagerGroup);
    const allValues = descriptor.values();
    const query = (rulesManagerSearch?.value ?? "").trim().toLowerCase();
    const filtered = query
        ? allValues.filter((value) => {
            const label = descriptor.labelFor(value).toLowerCase();
            return label.includes(query) || value.toLowerCase().includes(query);
        })
        : allValues;

    if (rulesManagerTitle) rulesManagerTitle.textContent = descriptor.title;
    if (rulesManagerSearch) rulesManagerSearch.placeholder = descriptor.searchPlaceholder;
    if (rulesManagerCount) {
        rulesManagerCount.textContent = query
            ? `显示 ${filtered.length} / ${allValues.length} 项`
            : `共 ${allValues.length} 项`;
    }
    if (clearAllRulesButton) clearAllRulesButton.disabled = allValues.length === 0;

    rulesManagerList.replaceChildren();
    if (rulesManagerEmpty) {
        rulesManagerEmpty.hidden = filtered.length > 0;
        rulesManagerEmpty.textContent = allValues.length === 0 ? descriptor.emptyText : "没有匹配的规则";
    }
    for (const value of filtered) {
        const row = document.createElement("div");
        row.className = "rules-manager-row";
        const label = document.createElement("span");
        label.textContent = descriptor.labelFor(value);
        const remove = document.createElement("button");
        remove.type = "button";
        remove.textContent = "移除";
        remove.addEventListener("click", () => descriptor.removeValue(value));
        row.append(label, remove);
        rulesManagerList.append(row);
    }
}

function openRulesManager(key: RuleGroupKey): void {
    activeRuleManagerGroup = key;
    if (rulesManagerSearch) rulesManagerSearch.value = "";
    renderRulesManagerDialog();
    if (rulesManagerDialog && !rulesManagerDialog.open) {
        rulesManagerDialog.showModal();
    }
    rulesManagerSearch?.focus();
}

function closeRulesManager(): void {
    activeRuleManagerGroup = null;
    if (rulesManagerDialog?.open) rulesManagerDialog.close();
}

function renderRuleLists(): void {
    const keys: RuleGroupKey[] = ["always-site", "never-site", "always-language", "never-language"];
    for (const key of keys) {
        renderRuleGroupChips(getRuleGroupDescriptor(key));
    }
    if (activeRuleManagerGroup && rulesManagerDialog?.open) {
        renderRulesManagerDialog();
    }
}

function packRouteLabel(label: string, directions: readonly LanguagePackDirection[]): string {
    if (directions.length > 1) return `English ↔ ${label}`;
    return directions[0]?.sourceLanguage === "en" ? `English → ${label}` : `${label} → English`;
}

function renderPackPicker(): void {
    if (!packSelect || !downloadPackButton)
        return;
    downloadPackButton.textContent = "下载";
    const available = packs.filter((pack) => !pack.installed && !pack.partial && !downloadingLanguages.includes(pack.language));
    packSelect.replaceChildren();
    for (const pack of available) {
        const option = document.createElement("option");
        option.value = pack.language;
        option.textContent = `${pack.label} · ${formatBytes(pack.totalBytes)}`;
        packSelect.append(option);
    }
    if (available.length === 0) {
        const option = document.createElement("option");
        option.value = "";
        option.textContent = "所有可用语言包均已下载";
        packSelect.append(option);
    }
    downloadPackButton.disabled = available.length === 0;
    settingsLangPickers.sync(packSelect);
}

function renderPacks(): void {
    if (!packList)
        return;
    packList.replaceChildren();
    const installedPacks = packs.filter((pack) => pack.installed || pack.partial);
    const downloadingPacks = packs.filter((pack) => !pack.installed && !pack.partial && downloadingLanguages.includes(pack.language));
    if (installedPacks.length === 0 && downloadingPacks.length === 0) {
        const empty = document.createElement("div");
        empty.className = "empty-state";
        empty.textContent = "暂无已下载语言包";
        packList.append(empty);
        return;
    }
    for (const pack of downloadingPacks) {
        const row = document.createElement("div");
        row.className = "pack-item";
        const copy = document.createElement("div");
        copy.className = "pack-copy";
        const title = document.createElement("strong");
        title.textContent = pack.label;
        const detail = document.createElement("small");
        detail.textContent = `English → ${pack.label} · 正在后台下载默认语言包…`;
        copy.append(title, detail);
        const state = document.createElement("span");
        state.className = "pack-state partial";
        state.textContent = "下载中…";
        const actions = document.createElement("div");
        actions.className = "pack-actions";
        row.append(copy, state, actions);
        packList.append(row);
    }
    for (const pack of installedPacks) {
        const row = document.createElement("div");
        row.className = "pack-item";
        const copy = document.createElement("div");
        copy.className = "pack-copy";
        const title = document.createElement("strong");
        title.textContent = pack.label;
        const installed = pack.directions.filter(direction => direction.installed);
        const versions = Array.from(new Set(installed.map(direction => direction.version))).map(version => `v${version}`).join(" / ");
        const detail = document.createElement("small");
        detail.textContent = `${packRouteLabel(pack.label, installed)} · ${formatBytes(pack.installedBytes)}${versions ? ` · ${versions}` : ""}`;
        copy.append(title, detail);
        const state = document.createElement("span");
        state.className = `pack-state ${pack.updateAvailable && pack.installed ? "update" : pack.installed ? "installed" : pack.partial ? "partial" : ""}`;
        state.textContent = pack.updateAvailable && pack.installed ? "有更新" : pack.installed ? "已下载" : "单向可用";
        const actions = document.createElement("div");
        actions.className = "pack-actions";
        if (pack.installed && pack.updateAvailable) {
            const update = document.createElement("button");
            update.type = "button";
            update.className = "pack-action";
            update.textContent = "更新";
            update.addEventListener("click", () => void updatePack(pack, update));
            const remove = document.createElement("button");
            remove.type = "button";
            remove.className = "pack-action danger";
            remove.textContent = "删除";
            remove.addEventListener("click", () => void changePack(pack, remove, true));
            actions.append(update, remove);
        }
        else if (pack.partial) {
            const downloadReverse = document.createElement("button");
            downloadReverse.type = "button";
            downloadReverse.className = "pack-action";
            downloadReverse.textContent = "下载反向";
            const route = packRouteLabel(pack.label, pack.directions.filter(direction => !direction.installed));
            downloadReverse.title = `下载 ${route} · ${formatBytes(pack.totalBytes - pack.installedBytes)}`;
            downloadReverse.addEventListener("click", () => void changePack(pack, downloadReverse, false));
            const remove = document.createElement("button");
            remove.type = "button";
            remove.className = "pack-action danger";
            remove.textContent = "删除";
            remove.addEventListener("click", () => void changePack(pack, remove, true));
            actions.append(downloadReverse, remove);
        }
        else {
            const action = document.createElement("button");
            action.type = "button";
            action.className = "pack-action danger";
            action.textContent = "删除";
            action.addEventListener("click", () => void changePack(pack, action, true));
            actions.append(action);
        }
        row.append(copy, state, actions);
        packList.append(row);
    }
}

async function changePack(pack: LanguagePackInfo, button: HTMLButtonElement, forceDeleting?: boolean): Promise<void> {
    const deleting = typeof forceDeleting === "boolean" ? forceDeleting : pack.installed;
    if (deleting && !window.confirm(`确定要删除「${pack.label}」离线语言包吗？删除后需重新下载才能离线翻译该语言。`)) {
        return;
    }
    const actionLabel = button.textContent;
    button.disabled = true;
    button.textContent = deleting ? "删除中…" : "下载中…";
    showSaved(deleting ? `正在删除 ${pack.label}` : `正在下载 ${pack.label} · ${formatBytes(pack.totalBytes - pack.installedBytes)}`, 30_000);
    packOperations += 1;
    try {
        const response = await sendRuntimeMessage<OptionsRuntimeResponse>({ type: deleting ? "delete-language-pack" : "download-language-pack", language: pack.language });
        if (!response?.ok || !response.pack)
            throw new Error(response?.error ?? "语言包操作失败");
        packs = packs.map((item) => item.language === pack.language ? response.pack as LanguagePackInfo : item);
        renderPacks();
        renderPackPicker();
        syncCachedLanguageDots();
        showSaved(deleting ? `已删除 ${pack.label}` : `已下载 ${pack.label}`);
    }
    catch (error) {
        button.disabled = false;
        button.textContent = actionLabel;
        showSaved(error instanceof Error ? error.message : String(error), 5000, true);
    }
    finally {
        packOperations -= 1;
        flushLanguagePackRefresh();
    }
}

async function updatePack(pack: LanguagePackInfo, button: HTMLButtonElement): Promise<void> {
    button.disabled = true;
    button.textContent = "更新中…";
    showSaved(`正在更新 ${pack.label}…`, 60_000);
    packOperations += 1;
    try {
        const response = await sendRuntimeMessage<OptionsRuntimeResponse>({ type: "update-language-pack", language: pack.language });
        if (!response?.ok || !response.catalog)
            throw new Error(response?.error ?? "语言包更新失败");
        applyCatalog(response.catalog);
        showSaved(`${pack.label} 已更新`);
    }
    catch (error) {
        button.disabled = false;
        button.textContent = "更新";
        showSaved(error instanceof Error ? error.message : String(error), 5000, true);
    }
    finally {
        packOperations -= 1;
        flushLanguagePackRefresh();
    }
}

function glossarySummary(collection: GlossaryCollection): string {
    const protect = collection.entries.filter((entry) => entry.mode === "protect").length;
    const replace = collection.entries.length - protect;
    const parts: string[] = [];
    if (protect) parts.push(`${protect} 个保留原文`);
    if (replace) parts.push(`${replace} 个指定译法`);
    return parts.length ? parts.join(" · ") : "暂无术语";
}

async function persistGlossaryCollections(message = "术语库已保存"): Promise<void> {
    await saveGlossaryCollections(glossaryCollections);
    renderGlossaryCollections();
    showSaved(message);
}

function renderBuiltinDomainGlossaries(): void {
    if (!glossaryDomainList) return;
    glossaryDomainList.replaceChildren();
    for (const domain of BUILTIN_DOMAIN_GLOSSARIES) {
        const enabled = enabledBuiltinDomains.includes(domain.id);
        const card = document.createElement("article");
        card.className = "glossary-card builtin";

        const top = document.createElement("div");
        top.className = "glossary-card-top";
        const copy = document.createElement("div");
        const title = document.createElement("strong");
        title.textContent = domain.name;
        const handle = document.createElement("span");
        handle.className = "glossary-handle";
        handle.textContent = `内置领域 · ${domainGlossaryEntryCount(domain)} 条`;
        copy.append(title, handle);

        const toggleLabel = document.createElement("label");
        toggleLabel.className = "switch";
        const toggle = document.createElement("input");
        toggle.type = "checkbox";
        toggle.checked = enabled;
        toggle.setAttribute("aria-label", `启用内置领域术语库 ${domain.name}`);
        const knob = document.createElement("i");
        knob.setAttribute("aria-hidden", "true");
        toggleLabel.append(toggle, knob);
        toggle.addEventListener("change", () => {
            const next = toggle.checked
                ? Array.from(new Set([...enabledBuiltinDomains, domain.id]))
                : enabledBuiltinDomains.filter((id) => id !== domain.id);
            enabledBuiltinDomains = next;
            void saveEnabledBuiltinDomains(enabledBuiltinDomains).then(() => {
                showSaved(toggle.checked ? `已开启「${domain.name}」` : `已关闭「${domain.name}」`);
            });
        });
        top.append(copy, toggleLabel);

        const description = document.createElement("p");
        description.textContent = domain.summary;

        const actions = document.createElement("div");
        actions.className = "glossary-card-actions";
        const tags = document.createElement("div");
        tags.className = "glossary-tags";
        const tag = document.createElement("span");
        tag.textContent = domain.tag;
        tags.append(tag);

        const btns = document.createElement("div");
        btns.className = "glossary-card-btns";
        const previewBtn = document.createElement("button");
        previewBtn.type = "button";
        previewBtn.textContent = "查看词条";
        previewBtn.addEventListener("click", () => openGlossaryPreview(domain));
        btns.append(previewBtn);

        actions.append(tags, btns);
        card.append(top, description, actions);
        glossaryDomainList.append(card);
    }
}

function renderGlossaryPreview(): void {
    if (!previewingDomain || !glossaryPreviewList) return;
    const allEntries = domainGlossaryToEntries(previewingDomain);
    const query = (glossaryPreviewSearch?.value ?? "").trim().toLowerCase();
    const filtered = query
        ? allEntries.filter((entry) =>
            entry.source.toLowerCase().includes(query) || entry.target.toLowerCase().includes(query),
        )
        : allEntries;

    if (glossaryPreviewTitle) glossaryPreviewTitle.textContent = previewingDomain.name;
    if (glossaryPreviewCount) {
        glossaryPreviewCount.textContent = query
            ? `显示 ${filtered.length} / ${allEntries.length} 条`
            : `共 ${allEntries.length} 条（${previewingDomain.protect.length} 保留原文 · ${previewingDomain.zhPairs.length} 中文指定译法）`;
    }

    glossaryPreviewList.replaceChildren();
    if (glossaryPreviewEmpty) {
        glossaryPreviewEmpty.hidden = filtered.length > 0;
    }
    for (const entry of filtered) {
        const row = document.createElement("div");
        row.className = "glossary-preview-row";
        const src = document.createElement("code");
        src.textContent = entry.source;
        const tgt = document.createElement("span");
        tgt.textContent = entry.mode === "protect" ? "保留原文" : `→ ${entry.target}`;
        row.append(src, tgt);
        glossaryPreviewList.append(row);
    }
}

function openGlossaryPreview(domain: BuiltinDomainGlossary): void {
    previewingDomain = domain;
    if (glossaryPreviewSearch) glossaryPreviewSearch.value = "";
    renderGlossaryPreview();
    if (glossaryPreviewDialog && !glossaryPreviewDialog.open) {
        glossaryPreviewDialog.showModal();
    }
    glossaryPreviewSearch?.focus();
}

function closeGlossaryPreview(): void {
    previewingDomain = null;
    if (glossaryPreviewDialog?.open) glossaryPreviewDialog.close();
}

function copyPreviewDomainAsCustom(): void {
    if (!previewingDomain) return;
    const domain = previewingDomain;
    const entries = domainGlossaryToEntries(domain);
    closeGlossaryPreview();
    openGlossaryEditor(null);
    if (glossaryNameInput) glossaryNameInput.value = `${domain.name}（自定义）`;
    if (glossaryEntriesTextarea) glossaryEntriesTextarea.value = glossaryEntriesToText(entries);
    renderGlossaryEntryStats();
    showSaved(`已载入「${domain.name}」的 ${entries.length} 条术语，可按需修改后保存`, 2800);
}

function renderGlossaryCollections(): void {
    if (!glossaryCollectionList) return;
    glossaryCollectionList.replaceChildren();
    if (!glossaryCollections.length) {
        const empty = document.createElement("div");
        empty.className = "glossary-card";
        empty.innerHTML = '<div class="glossary-card-top"><div><strong>还没有自定义术语库</strong><span class="glossary-handle">新建或导入术语文件以覆盖默认译法</span></div></div><p>支持拖拽导入 TXT、CSV、TSV、Excel (.xlsx)，适合项目专名、团队术语或固定译法。</p>';
        glossaryCollectionList.append(empty);
        return;
    }
    for (const collection of glossaryCollections) {
        const card = document.createElement("article");
        card.className = "glossary-card";
        const top = document.createElement("div"); top.className = "glossary-card-top";
        const copy = document.createElement("div");
        const title = document.createElement("strong"); title.textContent = collection.name;
        const handle = document.createElement("span"); handle.className = "glossary-handle"; handle.textContent = `自定义 · ${collection.entries.length} 条`;
        copy.append(title, handle);
        const toggleLabel = document.createElement("label"); toggleLabel.className = "switch";
        const toggle = document.createElement("input"); toggle.type = "checkbox"; toggle.checked = collection.enabled !== false;
        toggle.setAttribute("aria-label", `启用术语库 ${collection.name}`);
        const knob = document.createElement("i"); knob.setAttribute("aria-hidden", "true"); toggleLabel.append(toggle, knob);
        toggle.addEventListener("change", () => { collection.enabled = toggle.checked; void persistGlossaryCollections(toggle.checked ? "术语库已启用" : "术语库已停用"); });
        top.append(copy, toggleLabel);
        const description = document.createElement("p"); description.textContent = glossarySummary(collection);
        const actions = document.createElement("div"); actions.className = "glossary-card-actions";
        const tags = document.createElement("div"); tags.className = "glossary-tags";
        const tag = document.createElement("span"); tag.textContent = "自定义"; tags.append(tag);
        const edit = document.createElement("button"); edit.type = "button"; edit.textContent = "编辑"; edit.addEventListener("click", () => openGlossaryEditor(collection.id));
        actions.append(tags, edit);
        card.append(top, description, actions);
        glossaryCollectionList.append(card);
    }
}

function setGlossaryImportSummary(message: string, isError = false): void {
    if (!glossaryImportSummary) return;
    if (!message) {
        glossaryImportSummary.textContent = "";
        glossaryImportSummary.hidden = true;
        delete glossaryImportSummary.dataset.tone;
        return;
    }
    glossaryImportSummary.textContent = message;
    glossaryImportSummary.hidden = false;
    if (isError) glossaryImportSummary.dataset.tone = "error";
    else delete glossaryImportSummary.dataset.tone;
}

function renderGlossaryEntryStats(): void {
    const analysis = analyzeGlossaryEditorText(glossaryEntriesTextarea?.value ?? "");
    if (glossaryEntriesStats) {
        if (analysis.validCount === 0) {
            const extra = analysis.invalidCount > 0 ? ` · 跳过无效 ${analysis.invalidCount} 行` : "";
            glossaryEntriesStats.textContent = `有效 0 条${extra}`;
            glossaryEntriesStats.dataset.empty = "true";
        } else {
            const extras: string[] = [];
            if (analysis.duplicateCount > 0) extras.push(`去重 ${analysis.duplicateCount}`);
            if (analysis.invalidCount > 0) extras.push(`无效 ${analysis.invalidCount}`);
            const detail = `保留原文 ${analysis.protectCount} · 指定译法 ${analysis.replaceCount}`;
            glossaryEntriesStats.textContent = extras.length > 0
                ? `有效 ${analysis.validCount} 条（${detail} · ${extras.join(" · ")}）`
                : `有效 ${analysis.validCount} 条（${detail}）`;
            delete glossaryEntriesStats.dataset.empty;
        }
    }
    if (glossarySplitHint && glossarySplitHintText) {
        if (analysis.suspiciousLineCount > 0) {
            glossarySplitHintText.textContent = `检测到 ${analysis.suspiciousLineCount} 行含多个顿号/逗号或较长文本，建议拆分为每行一个术语。`;
            glossarySplitHint.hidden = false;
        } else {
            glossarySplitHint.hidden = true;
            glossarySplitHintText.textContent = "";
        }
    }
}

function openGlossaryEditor(id: string | null = null): void {
    editingGlossaryId = id;
    const collection = id ? glossaryCollections.find((item) => item.id === id) ?? null : null;
    if (glossaryEditorTitle) glossaryEditorTitle.textContent = collection ? "编辑术语库" : "新建术语库";
    if (glossaryNameInput) glossaryNameInput.value = collection?.name ?? "";
    if (glossaryEntriesTextarea) glossaryEntriesTextarea.value = collection ? glossaryEntriesToText(collection.entries) : "";
    if (deleteGlossaryButton) deleteGlossaryButton.hidden = !collection;
    setGlossaryImportSummary("");
    renderGlossaryEntryStats();
    if (glossaryEditor) glossaryEditor.hidden = false;
    glossaryNameInput?.focus();
    glossaryEditor?.scrollIntoView({ behavior: "smooth", block: "nearest" });
}

function closeGlossaryEditor(): void {
    editingGlossaryId = null;
    setGlossaryImportSummary("");
    if (glossaryEditor) glossaryEditor.hidden = true;
}

async function saveGlossaryEditor(): Promise<void> {
    const name = glossaryNameInput?.value.trim() ?? "";
    if (!name) { showSaved("请填写术语库名称", 3000, true); glossaryNameInput?.focus(); return; }
    const entries = parseGlossaryEditorText(glossaryEntriesTextarea?.value ?? "");
    if (editingGlossaryId) {
        const index = glossaryCollections.findIndex((item) => item.id === editingGlossaryId);
        const current = index >= 0 ? glossaryCollections[index] : undefined;
        if (current) glossaryCollections[index] = { ...current, name, entries };
    } else {
        glossaryCollections.push({ id: createGlossaryId(), name, enabled: true, entries });
    }
    await persistGlossaryCollections(`术语库已保存（共 ${entries.length} 条有效条目）`);
    closeGlossaryEditor();
}

async function deleteEditingGlossary(): Promise<void> {
    if (!editingGlossaryId) return;
    const target = glossaryCollections.find((item) => item.id === editingGlossaryId);
    const label = target?.name ?? "该术语库";
    if (!window.confirm(`确定要删除自定义术语库「${label}」吗？此操作无法撤销。`)) return;
    glossaryCollections = glossaryCollections.filter((item) => item.id !== editingGlossaryId);
    await persistGlossaryCollections("术语库已删除");
    closeGlossaryEditor();
}

async function handleGlossaryImportFile(file: File): Promise<void> {
    try {
        const result = await importGlossaryFile(file);
        if (result.importedCount === 0) {
            const skippedParts: string[] = [];
            if (result.skippedInvalid > 0) skippedParts.push(`无效 ${result.skippedInvalid} 行`);
            if (result.skippedBlankOrComment > 0) skippedParts.push(`空行/注释 ${result.skippedBlankOrComment} 行`);
            const suffix = skippedParts.length > 0 ? `（跳过 ${skippedParts.join("、")}）` : "";
            const message = `${file.name} 未识别到有效术语条目${suffix}`;
            setGlossaryImportSummary(message, true);
            showSaved(message, 3600, true);
            return;
        }
        const existing = parseGlossaryEditorText(glossaryEntriesTextarea?.value ?? "");
        const merged = mergeGlossaryEntries(existing, result.entries);
        if (glossaryEntriesTextarea) {
            glossaryEntriesTextarea.value = glossaryEntriesToText(merged.entries);
        }
        if (glossaryNameInput && !glossaryNameInput.value.trim()) {
            const baseName = file.name.replace(/\.[^.]+$/, "").trim();
            if (baseName) glossaryNameInput.value = baseName.slice(0, 80);
        }
        renderGlossaryEntryStats();
        const parts = [`新增 ${merged.added} 条`];
        if (merged.updated > 0) parts.push(`更新 ${merged.updated} 条`);
        if (merged.unchanged > 0) parts.push(`重复忽略 ${merged.unchanged} 条`);
        if (result.duplicateCount > 0) parts.push(`文件内去重 ${result.duplicateCount} 条`);
        if (result.skippedInvalid > 0) parts.push(`跳过无效 ${result.skippedInvalid} 行`);
        if (result.skippedHeader) parts.push("已跳过表头");
        const summary = `已从 ${file.name} 识别 ${result.importedCount} 条有效条目（${parts.join("，")}），请点击「保存」生效`;
        setGlossaryImportSummary(summary);
        showSaved(summary, 3600);
    } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        setGlossaryImportSummary(message, true);
        showSaved(message, 5000, true);
    }
}

function downloadGlossaryFile(format: "txt" | "csv"): void {
    const entries = parseGlossaryEditorText(glossaryEntriesTextarea?.value ?? "");
    if (entries.length === 0) {
        showSaved("当前没有可导出的术语", 2600, true);
        return;
    }
    const rawName = (glossaryNameInput?.value.trim() || "pagelingo-glossary").replace(/[\\/:*?"<>|]+/g, "_");
    const content = format === "csv" ? exportGlossaryAsCsv(entries) : exportGlossaryAsTxt(entries);
    const mime = format === "csv" ? "text/csv;charset=utf-8" : "text/plain;charset=utf-8";
    const blob = new Blob([content], { type: mime });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `${rawName}.${format}`;
    document.body.append(link);
    link.click();
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    showSaved(`已导出 ${entries.length} 条术语（${format.toUpperCase()}）`);
}

async function refreshImageOcrStatus(): Promise<void> {
    if (!imageStatus || !imageOcrAction) return;
    try {
        const response = await sendRuntimeMessage<OptionsRuntimeResponse>({ type: "get-image-ocr-status" });
        if (!response?.ok || !response.status)
            throw new Error(response?.error ?? "无法读取 OCR 状态");
        renderImageOcrStatus(response.status);
    }
    catch (error) {
        imageStatus.textContent = error instanceof Error ? error.message : String(error);
        imageOcrAction.disabled = true;
    }
}

function renderImageOcrStatus(current: ImageOcrStatus): void {
    if (!imageStatus || !imageOcrAction) return;
    currentImageOcrStatus = current;
    const profiles = current.profiles ?? [];
    const activeId = current.activeProfileId ?? "pp-ocrv6-small";
    const activeProfile = profiles.find((item) => item.id === activeId);

    if (imageOcrProfileSelect && profiles.length > 0) {
        imageOcrProfileSelect.replaceChildren();
        for (const item of profiles) {
            const opt = document.createElement("option");
            opt.value = item.id;
            opt.textContent = `${item.label}${item.installed ? "（已下载）" : ""}`;
            imageOcrProfileSelect.append(opt);
        }
        imageOcrProfileSelect.value = activeId;
    }

    const activeLabel = activeProfile?.label ?? "多语种通用（默认）";
    const layoutNote = current.docLayoutInstalled ? " · 含 PDF 版面识别" : "";
    imageStatus.textContent = !current.runtimeSupported
        ? `当前 ${browserProduct} 环境不支持本地文字识别`
        : `${activeLabel} · ${current.installed ? "已下载" : "可下载"} ${formatBytes(current.totalBytes)}${layoutNote}`;
    imageOcrAction.textContent = current.installed ? "删除当前包" : "下载当前包";
    imageOcrAction.disabled = !current.installed && !current.runtimeSupported;

    if (imageOcrProfileList) {
        imageOcrProfileList.replaceChildren();
        for (const profile of profiles) {
            const row = document.createElement("div");
            row.className = "pack-item";

            const copy = document.createElement("div");
            copy.className = "pack-copy";
            const title = document.createElement("strong");
            title.textContent = profile.id === activeId ? `${profile.label}（当前使用）` : profile.label;
            const detail = document.createElement("small");
            const sizeText = profile.detectionInstalled
                ? `识别包 ${formatBytes(profile.recognitionBytes)}`
                : `含检测模型 ${formatBytes(profile.totalBytes)}`;
            detail.textContent = `${profile.languagesLabel} · ${sizeText}`;
            copy.append(title, detail);

            const stateBadge = document.createElement("span");
            stateBadge.className = `pack-state ${profile.installed ? "installed" : ""}`;
            stateBadge.textContent = profile.installed ? "已下载" : "未下载";

            const actions = document.createElement("div");
            actions.className = "pack-actions";
            if (profile.id !== activeId) {
                const useBtn = document.createElement("button");
                useBtn.type = "button";
                useBtn.className = "pack-action";
                useBtn.textContent = "设为当前";
                useBtn.addEventListener("click", () => {
                    void saveImageOcrProfileId(profile.id).then(async () => {
                        await refreshImageOcrStatus();
                        showSaved(`已切换图片识别包为 ${profile.label}`);
                    });
                });
                actions.append(useBtn);
            }
            const toggleBtn = document.createElement("button");
            toggleBtn.type = "button";
            toggleBtn.className = profile.installed ? "pack-action danger" : "pack-action";
            toggleBtn.textContent = profile.installed ? "删除" : "下载";
            toggleBtn.disabled = !profile.installed && !current.runtimeSupported;
            toggleBtn.addEventListener("click", () => {
                void changeImageOcrModels(profile.id, profile.installed, toggleBtn);
            });
            actions.append(toggleBtn);

            row.append(copy, stateBadge, actions);
            imageOcrProfileList.append(row);
        }
    }
}

async function changeImageOcrModels(
    profileId?: string,
    forceDeleting?: boolean,
    triggerButton?: HTMLButtonElement,
): Promise<void> {
    if (!imageStatus || !imageOcrAction || !currentImageOcrStatus) return;
    const targetProfileId = profileId ?? currentImageOcrStatus.activeProfileId ?? "pp-ocrv6-small";
    const deleting = typeof forceDeleting === "boolean" ? forceDeleting : currentImageOcrStatus.installed;
    if (deleting) {
        const profileLabel = currentImageOcrStatus.profiles?.find((item) => item.id === targetProfileId)?.label ?? "当前";
        if (!window.confirm(`确定要删除「${profileLabel}」本地文字识别包吗？`)) {
            return;
        }
    }
    const type = deleting ? "delete-image-ocr-models" : "download-image-ocr-models";
    const btn = triggerButton ?? imageOcrAction;
    btn.disabled = true;
    btn.textContent = deleting ? "删除中…" : "下载中…";
    if (!triggerButton) {
        imageStatus.textContent = deleting ? "正在删除模型…" : "正在下载文字识别模型…";
    }
    try {
        const response = await sendRuntimeMessage<OptionsRuntimeResponse>({ type, profileId: targetProfileId });
        if (!response?.ok || !response.status)
            throw new Error(response?.error ?? (deleting ? "删除模型失败" : "下载模型失败"));
        renderImageOcrStatus(response.status);
        showSaved(deleting ? "文字识别包已删除" : "文字识别包已下载");
    }
    catch (error) {
        await refreshImageOcrStatus();
        showSaved(error instanceof Error ? error.message : String(error), 5000, true);
    }
}

async function refreshTranslationCacheStatus(): Promise<void> {
    if (!translationCacheStatus || !clearCacheButton) return;
    try {
        const response = await sendRuntimeMessage<{ ok?: boolean; totalCount?: number; externalCount?: number; localCount?: number; error?: string }>({
            type: "get-translation-cache-stats",
        });
        if (!response?.ok) throw new Error(response?.error ?? "无法读取缓存状态");
        const total = response.totalCount ?? 0;
        translationCacheStatus.textContent = total > 0
            ? `已缓存 ${total} 条译文，重复内容可直接复用以减少调用`
            : "当前暂无缓存译文";
        clearCacheButton.disabled = total === 0;
    } catch {
        translationCacheStatus.textContent = "外部翻译引擎译文自动缓存 14 天，重复内容可免重复调用";
        clearCacheButton.disabled = false;
    }
}

async function clearTranslationCache(): Promise<void> {
    if (!clearCacheButton) return;
    clearCacheButton.disabled = true;
    clearCacheButton.textContent = "清空中…";
    try {
        const response = await sendRuntimeMessage<{ ok?: boolean; error?: string }>({ type: "clear-translation-cache" });
        if (!response?.ok) throw new Error(response?.error ?? "清空缓存失败");
        await refreshTranslationCacheStatus();
        showSaved("翻译缓存已清空");
    } catch (error) {
        clearCacheButton.disabled = false;
        showSaved(error instanceof Error ? error.message : String(error), 5000, true);
    } finally {
        clearCacheButton.textContent = "清空缓存";
    }
}

async function refreshShortcutDisplay(): Promise<void> {
    if (!shortcutDisplay) return;
    try {
        const commands = await (browser.commands?.getAll?.() ?? Promise.resolve([]));
        const toggleCmd = Array.isArray(commands)
            ? commands.find((cmd) => cmd.name === "toggle-page-translation")
            : undefined;
        if (toggleCmd) {
            shortcutDisplay.textContent = toggleCmd.shortcut || "未设置";
        }
    } catch {
        // Keep default fallback label from HTML.
    }
}

async function applySettingsSnapshot(): Promise<void> {
    const settings = await loadSettings();
    setChecked(settings.displayMode);
    if (autoToggle) autoToggle.checked = settings.autoTranslateEnabled;
    if (selectionQuickButtonToggle) selectionQuickButtonToggle.checked = settings.selectionQuickTranslateButton;
    if (targetSelect && Array.from(targetSelect.options).some((opt) => opt.value === settings.targetLanguage)) {
        targetSelect.value = settings.targetLanguage;
        settingsLangPickers.sync(targetSelect);
    }
    if (updatePolicy) updatePolicy.value = settings.modelUpdatePolicy;
    if (imageToggle) imageToggle.checked = settings.imageTranslationEnabled;
    if (builtinGlossaryToggle) builtinGlossaryToggle.checked = settings.builtinGlossaryEnabled !== false;
    enabledBuiltinDomains = [...settings.enabledBuiltinDomains];
    renderBuiltinDomainGlossaries();
    glossaryCollections = settings.glossaryCollections.map((collection) => ({ ...collection, entries: collection.entries.map((entry) => ({ ...entry })) }));
    renderGlossaryCollections();
    neverTranslateSites = [...settings.neverTranslateSites];
    alwaysTranslateSites = [...settings.alwaysTranslateSites];
    neverTranslateLanguages = [...settings.neverTranslateLanguages];
    alwaysTranslateLanguages = [...settings.alwaysTranslateLanguages];
    renderRuleLists();
}

async function initialize(): Promise<void> {
    const [settings, response] = await Promise.all([
        loadSettings(),
        sendRuntimeMessage<OptionsRuntimeResponse>({ type: "get-language-catalog" }),
    ]);
    if (!response?.ok || !response.catalog)
        throw new Error(response?.error ?? "无法读取语言目录");
    const catalog = response.catalog;
    applyCatalog(catalog);
    fillSelect(targetSelect, catalog.targetLanguages);
    setChecked(settings.displayMode);
    if (autoToggle)
        autoToggle.checked = settings.autoTranslateEnabled;
    if (selectionQuickButtonToggle)
        selectionQuickButtonToggle.checked = settings.selectionQuickTranslateButton;
    if (targetSelect) {
        targetSelect.value = catalog.targetLanguages.some((item) => item.code === settings.targetLanguage)
            ? settings.targetLanguage
            : "en";
        settingsLangPickers.sync(targetSelect);
    }
    if (updatePolicy)
        updatePolicy.value = settings.modelUpdatePolicy;
    if (imageToggle)
        imageToggle.checked = settings.imageTranslationEnabled;
    if (builtinGlossaryToggle) builtinGlossaryToggle.checked = settings.builtinGlossaryEnabled !== false;
    enabledBuiltinDomains = [...settings.enabledBuiltinDomains];
    renderBuiltinDomainGlossaries();
    glossaryCollections = settings.glossaryCollections.map((collection) => ({ ...collection, entries: collection.entries.map((entry) => ({ ...entry })) }));
    renderGlossaryCollections();
    neverTranslateSites = [...settings.neverTranslateSites];
    alwaysTranslateSites = [...settings.alwaysTranslateSites];
    neverTranslateLanguages = [...settings.neverTranslateLanguages];
    alwaysTranslateLanguages = [...settings.alwaysTranslateLanguages];
    renderRuleLists();
    selectSettingsPage(location.hash.slice(1) || "translation");
    flushLanguagePackRefresh();
    await Promise.all([refreshImageOcrStatus(), refreshTranslationCacheStatus(), refreshShortcutDisplay()]);
}

function selectSettingsPage(pageId: string): void {
    settingsLangPickers.close();
    const next = pages.some((page) => page.id === pageId) ? pageId : "translation";
    for (const page of pages)
        page.classList.toggle("active", page.id === next);
    for (const item of navItems) {
        const active = item.dataset.settingsPage === next;
        item.classList.toggle("active", active);
        if (active) item.setAttribute("aria-current", "page");
        else item.removeAttribute("aria-current");
    }
}

function addSiteRule(kind: "never" | "always"): void {
    const input = kind === "never" ? neverSiteInput : alwaysSiteInput;
    if (!input)
        return;
    const site = normalizeSitePattern(input.value);
    if (!site) {
        showSaved("网址格式不正确", 2600, true);
        input.focus();
        return;
    }
    if (kind === "never") {
        neverTranslateSites = Array.from(new Set([...neverTranslateSites, site])).sort();
        alwaysTranslateSites = alwaysTranslateSites.filter((item) => item !== site);
    }
    else {
        alwaysTranslateSites = Array.from(new Set([...alwaysTranslateSites, site])).sort();
        neverTranslateSites = neverTranslateSites.filter((item) => item !== site);
    }
    input.value = "";
    void saveSiteRules(neverTranslateSites, alwaysTranslateSites).then(() => {
        renderRuleLists();
        showSaved();
    });
}

function addLanguageRule(kind: "never" | "always"): void {
    const select = kind === "never" ? neverLanguageSelect : alwaysLanguageSelect;
    const language = select?.value;
    if (!language)
        return;
    if (kind === "never") {
        neverTranslateLanguages = Array.from(new Set([...neverTranslateLanguages, language])).sort();
        alwaysTranslateLanguages = alwaysTranslateLanguages.filter((item) => item !== language);
    }
    else {
        alwaysTranslateLanguages = Array.from(new Set([...alwaysTranslateLanguages, language])).sort();
        neverTranslateLanguages = neverTranslateLanguages.filter((item) => item !== language);
    }
    void saveLanguageRules(neverTranslateLanguages, alwaysTranslateLanguages).then(() => {
        renderRuleLists();
        showSaved();
    });
}

for (const radio of radios) {
    radio.addEventListener("change", () => {
        if (radio.checked) {
            const mode: DisplayMode = radio.value === "bilingual" ? "bilingual" : "translation";
            void saveDisplayMode(mode).then(() => showSaved());
        }
    });
}

for (const item of navItems) {
    item.addEventListener("click", () => selectSettingsPage(item.dataset.settingsPage ?? "translation"));
}

window.addEventListener("hashchange", () => selectSettingsPage(location.hash.slice(1) || "translation"));

if (autoToggle) {
    autoToggle.addEventListener("change", () => void saveAutoTranslateEnabled(autoToggle.checked).then(() => showSaved()));
}
if (targetSelect) {
    targetSelect.addEventListener("change", () => void saveTargetLanguage(targetSelect.value).then(() => showSaved()));
}
if (builtinGlossaryToggle) {
    builtinGlossaryToggle.addEventListener("change", () => {
        void saveBuiltinGlossaryEnabled(builtinGlossaryToggle.checked).then(() => showSaved(builtinGlossaryToggle.checked ? "默认品牌术语库已启用" : "默认品牌术语库已停用"));
    });
}
createGlossaryButton?.addEventListener("click", () => openGlossaryEditor(null));
saveGlossaryButton?.addEventListener("click", () => void saveGlossaryEditor());
cancelGlossaryButton?.addEventListener("click", closeGlossaryEditor);
closeGlossaryEditorButton?.addEventListener("click", closeGlossaryEditor);
deleteGlossaryButton?.addEventListener("click", () => void deleteEditingGlossary());
exportGlossaryTxtButton?.addEventListener("click", () => downloadGlossaryFile("txt"));
exportGlossaryCsvButton?.addEventListener("click", () => downloadGlossaryFile("csv"));
glossaryImportPickButton?.addEventListener("click", (event) => {
    event.stopPropagation();
    glossaryImportFileInput?.click();
});
glossaryImportDropzone?.addEventListener("click", (event) => {
    if (event.target === glossaryImportFileInput || event.target === glossaryImportPickButton) return;
    glossaryImportFileInput?.click();
});
glossaryImportDropzone?.addEventListener("keydown", (event) => {
    if (event.target !== glossaryImportDropzone) return;
    if (event.key === "Enter" || event.key === " ") {
        event.preventDefault();
        glossaryImportFileInput?.click();
    }
});
glossaryImportDropzone?.addEventListener("dragover", (event) => {
    event.preventDefault();
    if (event.dataTransfer) event.dataTransfer.dropEffect = "copy";
    glossaryImportDropzone.classList.add("drag-active");
});
glossaryImportDropzone?.addEventListener("dragleave", (event) => {
    if (!glossaryImportDropzone.contains(event.relatedTarget as Node | null)) {
        glossaryImportDropzone.classList.remove("drag-active");
    }
});
glossaryImportDropzone?.addEventListener("drop", (event) => {
    event.preventDefault();
    glossaryImportDropzone.classList.remove("drag-active");
    const file = event.dataTransfer?.files?.[0];
    if (file) void handleGlossaryImportFile(file);
});
glossaryImportFileInput?.addEventListener("change", () => {
    const file = glossaryImportFileInput.files?.[0];
    glossaryImportFileInput.value = "";
    if (file) void handleGlossaryImportFile(file);
});
glossaryEntriesTextarea?.addEventListener("input", () => renderGlossaryEntryStats());
glossarySplitDelimitedButton?.addEventListener("click", () => {
    if (!glossaryEntriesTextarea) return;
    const beforeRaw = glossaryEntriesTextarea.value;
    const before = analyzeGlossaryEditorText(beforeRaw).validCount;
    const nextRaw = splitDelimitedGlossaryLines(beforeRaw);
    if (nextRaw === beforeRaw.trim()) {
        renderGlossaryEntryStats();
        showSaved("当前没有需要拆分的连写条目");
        return;
    }
    glossaryEntriesTextarea.value = nextRaw;
    renderGlossaryEntryStats();
    const after = analyzeGlossaryEditorText(nextRaw).validCount;
    setGlossaryImportSummary(`已按顿号/逗号拆分：由 ${before} 条拆分为 ${after} 条去重有效条目`);
    showSaved(`已拆分为 ${after} 条有效条目`);
});
glossaryPreviewSearch?.addEventListener("input", () => renderGlossaryPreview());
closeGlossaryPreviewButton?.addEventListener("click", closeGlossaryPreview);
doneGlossaryPreviewButton?.addEventListener("click", closeGlossaryPreview);
copyDomainAsCustomButton?.addEventListener("click", copyPreviewDomainAsCustom);
glossaryPreviewDialog?.addEventListener("click", (event) => {
    if (event.target === glossaryPreviewDialog) closeGlossaryPreview();
});
glossaryPreviewDialog?.addEventListener("close", () => {
    previewingDomain = null;
});

if (imageToggle) {
    imageToggle.addEventListener("change", () => {
        void saveImageTranslationEnabled(imageToggle.checked).then(() => showSaved(imageToggle.checked ? "图片翻译已开启" : "图片翻译已关闭"));
    });
}
neverSiteAdd?.addEventListener("click", () => addSiteRule("never"));
alwaysSiteAdd?.addEventListener("click", () => addSiteRule("always"));
neverSiteInput?.addEventListener("keydown", (event) => {
    if (event.key === "Enter") {
        event.preventDefault();
        addSiteRule("never");
    }
});
alwaysSiteInput?.addEventListener("keydown", (event) => {
    if (event.key === "Enter") {
        event.preventDefault();
        addSiteRule("always");
    }
});
neverLanguageAdd?.addEventListener("click", () => addLanguageRule("never"));
alwaysLanguageAdd?.addEventListener("click", () => addLanguageRule("always"));
if (downloadPackButton) {
    downloadPackButton.addEventListener("click", () => {
        const pack = packs.find((item) => item.language === packSelect?.value);
        if (pack)
            void changePack(pack, downloadPackButton);
    });
}

imageOcrAction?.addEventListener("click", () => void changeImageOcrModels());
imageOcrProfileSelect?.addEventListener("change", () => {
    const nextId = imageOcrProfileSelect.value;
    if (!nextId) return;
    void saveImageOcrProfileId(nextId).then(async () => {
        await refreshImageOcrStatus();
        showSaved("图片识别语种包已切换");
    });
});
selectionQuickButtonToggle?.addEventListener("change", () => {
    void saveSelectionQuickTranslateButton(selectionQuickButtonToggle.checked).then(() => {
        showSaved(selectionQuickButtonToggle.checked ? "已开启划词浮动翻译按钮" : "已关闭划词浮动翻译按钮");
    });
});
clearCacheButton?.addEventListener("click", () => void clearTranslationCache());
if (updatePolicy) {
    updatePolicy.addEventListener("change", () => {
        const value = updatePolicy.value;
        const policy: ModelUpdatePolicy = value === "notify" || value === "manual" ? value : "auto";
        void saveModelUpdatePolicy(policy).then(() => showSaved("语言包更新策略已保存"));
    });
}
if (checkUpdates) {
    checkUpdates.addEventListener("click", () => {
        void (async () => {
            checkUpdates.disabled = true;
            checkUpdates.textContent = "检查中…";
            showSaved("正在检查语言包更新…", 60_000);
            try {
                const response = await sendRuntimeMessage<OptionsRuntimeResponse>({ type: "check-model-updates" });
                if (!response?.ok || !response.catalog)
                    throw new Error(response?.error ?? "检查更新失败");
                applyCatalog(response.catalog);
                renderRuleLists();
                showSaved(response.catalog.updateCount > 0 ? `发现 ${response.catalog.updateCount} 个语言包方向有更新` : "所有已安装语言包均为最新");
            }
            catch (error) {
                showSaved(error instanceof Error ? error.message : String(error), 5000, true);
            }
            finally {
                checkUpdates.disabled = false;
                checkUpdates.textContent = "检查更新";
            }
        })();
    });
}

for (const button of manageRuleButtons) {
    button.addEventListener("click", () => {
        const key = button.dataset.manageRules;
        if (key === "always-site" || key === "never-site" || key === "always-language" || key === "never-language") {
            openRulesManager(key);
        }
    });
}
rulesManagerSearch?.addEventListener("input", () => renderRulesManagerDialog());
closeRulesManagerButton?.addEventListener("click", closeRulesManager);
doneRulesManagerButton?.addEventListener("click", closeRulesManager);
rulesManagerDialog?.addEventListener("click", (event) => {
    if (event.target === rulesManagerDialog) closeRulesManager();
});
rulesManagerDialog?.addEventListener("close", () => {
    activeRuleManagerGroup = null;
});
clearAllRulesButton?.addEventListener("click", () => {
    if (!activeRuleManagerGroup) return;
    const descriptor = getRuleGroupDescriptor(activeRuleManagerGroup);
    const count = descriptor.values().length;
    if (count === 0) return;
    if (!window.confirm(`确定要清空「${descriptor.title}」中的全部 ${count} 项规则吗？`)) return;
    descriptor.clearAll();
});

browser.storage.onChanged.addListener((changes, areaName) => {
    if (areaName !== "local") return;
    const watchedKeys = [
        "displayMode",
        "autoTranslateEnabled",
        "targetLanguage",
        "selectionQuickTranslateButton",
        "imageTranslationEnabled",
        "builtinGlossaryEnabled",
        "enabledBuiltinDomains",
        "glossaryCollections",
        "neverTranslateSites",
        "alwaysTranslateSites",
        "neverTranslateLanguages",
        "alwaysTranslateLanguages",
        "modelUpdatePolicy",
    ];
    if (watchedKeys.some((key) => key in changes)) {
        void applySettingsSnapshot();
    }
});

if (typeof BroadcastChannel === "function") {
    try {
        const packChannel = new BroadcastChannel(LANGUAGE_PACK_CHANNEL);
        packChannel.addEventListener("message", () => {
            void refreshLanguageCatalogLive(true);
        });
    } catch {
        // Ignore restricted contexts without BroadcastChannel.
    }
}

window.addEventListener("focus", () => {
    void refreshTranslationCacheStatus();
    void refreshShortcutDisplay();
    void refreshLanguageCatalogLive();
});
document.addEventListener("visibilitychange", () => {
    void refreshLanguageCatalogLive();
});
window.addEventListener("hashchange", () => {
    void refreshLanguageCatalogLive();
});

void initialize().catch((error) => showSaved(error instanceof Error ? error.message : String(error), 5000, true));
void initializeBilingualStyleSettings().catch((error) => showSaved(error instanceof Error ? error.message : String(error), 5000, true));
void initializeTranslationEngines().catch((error) => showSaved(error instanceof Error ? error.message : String(error), 5000, true));
void initializeVideoSubtitleSettings().catch((error) => showSaved(error instanceof Error ? error.message : String(error), 5000, true));
