import { normalizeEnabledBuiltinDomains } from "./glossary-domains";

export type DisplayMode = "translation" | "bilingual";
export type ModelUpdatePolicy = "auto" | "notify" | "manual";
export type ManualSourceLanguage = "auto" | string;
export type VideoSubtitleDisplayMode = "follow" | "bilingual" | "translation";
export type VideoSubtitleOrder = "source-top" | "translation-top";
export interface VideoSubtitleSettings {
    enabled: boolean;
    autoStart: boolean;
    showPlayerButton: boolean;
    engineId: string;
    displayMode: VideoSubtitleDisplayMode;
    order: VideoSubtitleOrder;
    learningMode: boolean;
    preferManualCaptions: boolean;
    filterSoundEffects: boolean;
    mergeAsrSegments: boolean;
    translationFontSize: number;
    sourceFontSize: number;
    translationColor: string;
    backgroundOpacity: number;
}
export type BilingualOrder = "source-top" | "translation-top";
export type BilingualTheme = "inherit" | "muted" | "border-left" | "highlight" | "underline";
export interface BilingualStyleSettings {
    order: BilingualOrder;
    learningMode: boolean;
    theme: BilingualTheme;
    fontScale: number;
    translationColor: string;
}
export interface GlossaryEntry { source:string; target:string; mode:"protect"|"replace"; caseSensitive?:boolean }
export interface GlossaryCollection { id:string; name:string; enabled:boolean; entries:GlossaryEntry[] }
export interface PageLingoSettings { displayMode:DisplayMode; autoTranslateEnabled:boolean; targetLanguage:string; neverTranslateSites:string[]; alwaysTranslateSites:string[]; neverTranslateLanguages:string[]; alwaysTranslateLanguages:string[]; modelUpdatePolicy:ModelUpdatePolicy; imageTranslationEnabled:boolean; imageOcrProfileId:string; selectionQuickTranslateButton:boolean; builtinGlossaryEnabled:boolean; enabledBuiltinDomains:string[]; glossaryCollections:GlossaryCollection[]; videoSubtitle:VideoSubtitleSettings; bilingualStyle:BilingualStyleSettings }

export const VIDEO_SUBTITLE_COLORS = ["#ffffff", "#fde047", "#fdba74", "#7dd3fc"] as const;
export const BILINGUAL_TRANSLATION_COLORS = ["inherit", "#2563eb", "#b45309", "#0f766e", "#6b7280"] as const;

export const DEFAULT_BILINGUAL_STYLE: BilingualStyleSettings = {
    order: "source-top",
    learningMode: false,
    theme: "inherit",
    fontScale: 100,
    translationColor: "inherit",
};

export const DEFAULT_VIDEO_SUBTITLE_SETTINGS: VideoSubtitleSettings = {
    enabled: false,
    autoStart: false,
    showPlayerButton: true,
    engineId: "follow",
    displayMode: "bilingual",
    order: "source-top",
    learningMode: false,
    preferManualCaptions: true,
    filterSoundEffects: true,
    mergeAsrSegments: true,
    translationFontSize: 20,
    sourceFontSize: 15,
    translationColor: "#ffffff",
    backgroundOpacity: 72,
};

export const DEFAULT_SETTINGS: PageLingoSettings = {
    displayMode: "translation",
    autoTranslateEnabled: false,
    targetLanguage: "zh-Hans",
    neverTranslateSites: [],
    alwaysTranslateSites: [],
    neverTranslateLanguages: [],
    alwaysTranslateLanguages: [],
    modelUpdatePolicy: "auto",
    imageTranslationEnabled: false,
    imageOcrProfileId: "pp-ocrv6-small",
    selectionQuickTranslateButton: false,
    builtinGlossaryEnabled: true,
    enabledBuiltinDomains: [],
    glossaryCollections: [],
    videoSubtitle: { ...DEFAULT_VIDEO_SUBTITLE_SETTINGS },
    bilingualStyle: { ...DEFAULT_BILINGUAL_STYLE },
};

const LABEL_OVERRIDES: Record<string, string> = {
    en: "English",
    "zh-Hans": "简体中文",
    "zh-Hant": "繁體中文",
    nb: "挪威语（书面语）",
};

export function languageLabel(code: string): string {
    if (LABEL_OVERRIDES[code])
        return LABEL_OVERRIDES[code];
    try {
        return new Intl.DisplayNames(["zh-CN"], { type: "language" }).of(code) ?? code;
    }
    catch {
        return code;
    }
}

export function normalizeDisplayMode(value: unknown): DisplayMode {
    return value === "bilingual" ? "bilingual" : "translation";
}

export function normalizeModelUpdatePolicy(value: unknown): ModelUpdatePolicy {
    return value === "notify" || value === "manual" ? value : "auto";
}

export function normalizeDetectedLanguage(value: unknown): string | null {
    if (typeof value !== "string")
        return null;
    const raw = value.trim();
    if (!raw)
        return null;
    const lower = raw.toLowerCase().replaceAll("_", "-");
    if (lower === "zh" || ["zh-cn", "zh-sg", "zh-hans"].includes(lower))
        return "zh-Hans";
    if (["zh-tw", "zh-hk", "zh-mo", "zh-hant"].includes(lower))
        return "zh-Hant";
    if (lower === "no" || lower.startsWith("no-"))
        return "nb";
    if (lower === "iw" || lower.startsWith("iw-"))
        return "he";
    return lower.split("-")[0] || null;
}

export function normalizeSourceLanguage(value: unknown): string {
    return normalizeDetectedLanguage(value) ?? "en";
}

export function normalizeTargetLanguage(value: unknown): string {
    return normalizeDetectedLanguage(value) ?? "zh-Hans";
}

export function normalizeSitePattern(value: string): string | null {
    const trimmed = value.trim().toLowerCase();
    if (!trimmed)
        return null;
    try {
        const url = new URL(trimmed.includes("://") ? trimmed : `https://${trimmed}`);
        const host = url.hostname.replace(/^www\./, "").replace(/\.$/, "");
        if (!host || !/^[a-z0-9.-]+$/.test(host))
            return null;
        return host;
    }
    catch {
        return null;
    }
}

export function normalizeExcludedSites(value: unknown): string[] {
    if (!Array.isArray(value))
        return [];
    const normalized = value
        .filter((item): item is string => typeof item === "string")
        .map(normalizeSitePattern)
        .filter((item): item is string => item !== null);
    return Array.from(new Set(normalized)).sort();
}

export function normalizeLanguageList(value: unknown): string[] {
    if (!Array.isArray(value))
        return [];
    const normalized = value
        .map(normalizeDetectedLanguage)
        .filter((item): item is string => item !== null);
    return Array.from(new Set(normalized)).sort();
}

export function createGlossaryId(): string {
    try {
        if (globalThis.crypto && typeof globalThis.crypto.randomUUID === "function") return `glossary-${globalThis.crypto.randomUUID()}`;
    } catch {}
    return `glossary-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

export function normalizeGlossaryEntry(value: unknown): GlossaryEntry | null {
    if (!value || typeof value !== "object") return null;
    const record = value as Record<string, unknown>;
    const source = typeof record.source === "string" ? record.source.trim() : "";
    if (!source) return null;
    const requestedMode = record.mode === "protect" ? "protect" : "replace";
    const requestedTarget = typeof record.target === "string" ? record.target.trim() : "";
    // "Slack = Slack" is semantically a hard-preserve rule. Normalize source==target
    // to protect mode so the term is shielded before translation instead of repaired after.
    const mode: GlossaryEntry["mode"] = requestedMode === "protect" || (requestedTarget && requestedTarget === source) ? "protect" : "replace";
    const target = mode === "protect" ? source : requestedTarget;
    const caseSensitive = typeof record.caseSensitive === "boolean" ? record.caseSensitive : mode === "protect";
    if (mode === "replace" && !target) return null;
    return { source, target, mode, caseSensitive };
}

export interface GlossaryTextAnalysis {
    entries: GlossaryEntry[];
    validCount: number;
    protectCount: number;
    replaceCount: number;
    duplicateCount: number;
    invalidCount: number;
    blankOrCommentCount: number;
    suspiciousLineCount: number;
    totalLines: number;
}

const GLOSSARY_LIST_DELIM_RE = /[、，,;；]/g;
const GLOSSARY_PROTECTED_EQUALS_TOKEN_RE = /^(?:https?:\/\/\S+|--?[A-Za-z0-9_.-]+=\S+)$/i;

function splitGlossaryRuleLine(rawLine: string): { kind: "empty" | "comment" | "rule" | "malformed" | "protect"; source: string; target: string } {
    const trimmedNoTab = rawLine.replace(/^[ \r\n]+|[ \r\n]+$/g, "");
    if (!trimmedNoTab) return { kind: "empty", source: "", target: "" };
    if (trimmedNoTab.startsWith("#")) return { kind: "comment", source: "", target: "" };

    // 1. Tab separator has highest precedence (supports source terms containing `=` in TSV/TXT).
    const tabIdx = trimmedNoTab.indexOf("\t");
    if (tabIdx >= 0) {
        const source = trimmedNoTab.slice(0, tabIdx).trim();
        const target = trimmedNoTab.slice(tabIdx + 1).trim();
        if (!source || !target || !/[\p{L}\p{N}]/u.test(source) || !/[\p{L}\p{N}]/u.test(target)) {
            return { kind: "malformed", source: "", target: "" };
        }
        return { kind: "rule", source, target };
    }

    const line = trimmedNoTab.trim();
    // 2. Explicit `=>` separator.
    const arrowIdx = line.indexOf("=>");
    if (arrowIdx >= 0) {
        const source = line.slice(0, arrowIdx).trim();
        const target = line.slice(arrowIdx + 2).trim();
        if (!source || !target || !/[\p{L}\p{N}]/u.test(source) || !/[\p{L}\p{N}]/u.test(target)) {
            return { kind: "malformed", source: "", target: "" };
        }
        return { kind: "rule", source, target };
    }

    // 3. Spaced ` = ` separator (allows `--mode=strict = 严格模式` without splitting on the flag's `=`).
    const spacedEqMatch = /\s+=\s+/.exec(line);
    if (spacedEqMatch) {
        const source = line.slice(0, spacedEqMatch.index).trim();
        const target = line.slice(spacedEqMatch.index + spacedEqMatch[0].length).trim();
        if (!source || !target || !/[\p{L}\p{N}]/u.test(source) || !/[\p{L}\p{N}]/u.test(target)) {
            return { kind: "malformed", source: "", target: "" };
        }
        return { kind: "rule", source, target };
    }

    // 4. Unspaced `=`: keep standalone URLs (`https://...?q=1`) and CLI flags (`--std=c++20`) as protect terms.
    if (line.includes("=")) {
        if (GLOSSARY_PROTECTED_EQUALS_TOKEN_RE.test(line)) {
            return { kind: "protect", source: line, target: line };
        }
        const eqIdx = line.indexOf("=");
        const source = line.slice(0, eqIdx).trim();
        const target = line.slice(eqIdx + 1).trim();
        if (!source || !target || !/[\p{L}\p{N}]/u.test(source) || !/[\p{L}\p{N}]/u.test(target)) {
            return { kind: "malformed", source: "", target: "" };
        }
        return { kind: "rule", source, target };
    }

    if (!/[\p{L}\p{N}]/u.test(line)) {
        return { kind: "malformed", source: "", target: "" };
    }
    return { kind: "protect", source: line, target: line };
}

function isSplittableGlossaryList(source: string): boolean {
    if (source.includes("、")) return true;
    const delimMatches = source.match(GLOSSARY_LIST_DELIM_RE);
    if (!delimMatches) return false;
    return delimMatches.length >= 2 || source.length > 48;
}

export function analyzeGlossaryEditorText(text: string): GlossaryTextAnalysis {
    const raw = String(text || "");
    const rawLines = raw ? raw.split(/\r?\n/) : [];
    const map = new Map<string, GlossaryEntry>();
    let duplicateCount = 0;
    let invalidCount = 0;
    let blankOrCommentCount = 0;

    for (const rawLine of rawLines) {
        const parsed = splitGlossaryRuleLine(rawLine);
        if (parsed.kind === "empty" || parsed.kind === "comment") {
            blankOrCommentCount += 1;
            continue;
        }
        if (parsed.kind === "malformed") {
            invalidCount += 1;
            continue;
        }
        const entry: GlossaryEntry = parsed.kind === "rule" && parsed.source !== parsed.target
            ? { source: parsed.source, target: parsed.target, mode: "replace", caseSensitive: false }
            : { source: parsed.source, target: parsed.source, mode: "protect", caseSensitive: true };

        const key = entry.source.toLocaleLowerCase();
        if (map.has(key)) duplicateCount += 1;
        map.set(key, entry);
    }

    const entries = Array.from(map.values());
    let protectCount = 0;
    let replaceCount = 0;
    let suspiciousLineCount = 0;
    for (const entry of entries) {
        if (entry.mode === "protect") {
            protectCount += 1;
            if (isSplittableGlossaryList(entry.source)) {
                suspiciousLineCount += 1;
            }
        } else {
            replaceCount += 1;
        }
    }

    return {
        entries,
        validCount: entries.length,
        protectCount,
        replaceCount,
        duplicateCount,
        invalidCount,
        blankOrCommentCount,
        suspiciousLineCount,
        totalLines: rawLines.length,
    };
}

export function splitDelimitedGlossaryLines(text: string): string {
    const rawLines = String(text || "").split(/\r?\n/);
    const out: string[] = [];
    const seen = new Set<string>();

    // Reserve existing valid replace-rule keys first so later split tokens never overwrite them.
    for (const rawLine of rawLines) {
        const parsed = splitGlossaryRuleLine(rawLine);
        if (parsed.kind === "rule") {
            seen.add(parsed.source.toLocaleLowerCase());
        }
    }

    for (const rawLine of rawLines) {
        const parsed = splitGlossaryRuleLine(rawLine);
        if (parsed.kind === "empty" || parsed.kind === "malformed") continue;
        if (parsed.kind === "comment" || parsed.kind === "rule") {
            out.push(rawLine.trim());
            continue;
        }
        if (!isSplittableGlossaryList(parsed.source)) {
            const key = parsed.source.toLocaleLowerCase();
            if (!seen.has(key)) {
                seen.add(key);
                out.push(parsed.source);
            }
            continue;
        }
        const pieces = parsed.source.split(/[、，,;；]+/).map((part) => part.trim()).filter(Boolean);
        for (const piece of pieces) {
            if (!/[\p{L}\p{N}]/u.test(piece)) continue;
            const key = piece.toLocaleLowerCase();
            if (seen.has(key)) continue;
            seen.add(key);
            out.push(piece);
        }
    }
    return out.join("\n");
}

export function parseGlossaryEditorText(text: string): GlossaryEntry[] {
    return analyzeGlossaryEditorText(text).entries;
}

function parseLegacyGlossaryText(text: unknown): GlossaryEntry[] {
    return parseGlossaryEditorText(String(text || "").split(/\r?\n/).filter((line) => /(?:=>|=|\t)/.test(line)).join("\n"));
}

export function normalizeGlossaryCollections(value: unknown, legacyText: unknown = ""): GlossaryCollection[] {
    const source: unknown[] = Array.isArray(value) ? value : [];
    const normalized: GlossaryCollection[] = [];
    for (const item of source) {
        if (!item || typeof item !== "object") continue;
        const record = item as Record<string, unknown>;
        const id = typeof record.id === "string" && record.id.trim() ? record.id.trim().slice(0, 96) : createGlossaryId();
        const name = typeof record.name === "string" && record.name.trim() ? record.name.trim().slice(0, 80) : "我的术语";
        const entries = Array.isArray(record.entries)
            ? record.entries.map(normalizeGlossaryEntry).filter((entry): entry is GlossaryEntry => entry !== null)
            : [];
        normalized.push({ id, name, enabled: record.enabled !== false, entries });
    }
    if (!normalized.length) {
        const legacyEntries = parseLegacyGlossaryText(legacyText);
        if (legacyEntries.length) normalized.push({ id: "legacy-custom", name: "我的术语", enabled: true, entries: legacyEntries });
    }
    return normalized;
}

export function glossaryEntriesToText(entries: readonly GlossaryEntry[] | null | undefined): string {
    return (entries ?? []).map((entry) => entry.mode === "protect" ? entry.source : `${entry.source} = ${entry.target}`).join("\n");
}

export function isSiteListed(hostname: string, sites: readonly string[]): boolean {
    const host = hostname.toLowerCase().replace(/^www\./, "").replace(/\.$/, "");
    return sites.some((site) => host === site || host.endsWith(`.${site}`));
}

function clampInt(value: unknown, min: number, max: number, fallback: number): number {
    if (typeof value !== "number" || !Number.isFinite(value)) return fallback;
    return Math.min(max, Math.max(min, Math.round(value)));
}

export function normalizeVideoSubtitleSettings(value: unknown): VideoSubtitleSettings {
    if (!value || typeof value !== "object") return { ...DEFAULT_VIDEO_SUBTITLE_SETTINGS };
    const record = value as Record<string, unknown>;
    const displayMode: VideoSubtitleDisplayMode =
        record.displayMode === "follow" || record.displayMode === "translation" || record.displayMode === "bilingual"
            ? record.displayMode
            : DEFAULT_VIDEO_SUBTITLE_SETTINGS.displayMode;
    const order: VideoSubtitleOrder =
        record.order === "translation-top" ? "translation-top" : "source-top";
    const colorRaw = typeof record.translationColor === "string" ? record.translationColor.trim().toLowerCase() : "";
    const translationColor = (VIDEO_SUBTITLE_COLORS as readonly string[]).includes(colorRaw)
        ? colorRaw
        : DEFAULT_VIDEO_SUBTITLE_SETTINGS.translationColor;
    const engineId = typeof record.engineId === "string" && record.engineId.trim()
        ? record.engineId.trim().slice(0, 96)
        : "follow";
    return {
        enabled: record.enabled === true,
        autoStart: record.autoStart === true,
        showPlayerButton: record.showPlayerButton !== false,
        engineId,
        displayMode,
        order,
        learningMode: record.learningMode === true,
        preferManualCaptions: record.preferManualCaptions !== false,
        filterSoundEffects: record.filterSoundEffects !== false,
        mergeAsrSegments: record.mergeAsrSegments !== false,
        translationFontSize: clampInt(record.translationFontSize, 14, 32, DEFAULT_VIDEO_SUBTITLE_SETTINGS.translationFontSize),
        sourceFontSize: clampInt(record.sourceFontSize, 12, 24, DEFAULT_VIDEO_SUBTITLE_SETTINGS.sourceFontSize),
        translationColor,
        backgroundOpacity: clampInt(record.backgroundOpacity, 0, 90, DEFAULT_VIDEO_SUBTITLE_SETTINGS.backgroundOpacity),
    };
}

export function normalizeBilingualStyle(value: unknown): BilingualStyleSettings {
    if (!value || typeof value !== "object") return { ...DEFAULT_BILINGUAL_STYLE };
    const record = value as Record<string, unknown>;
    const order: BilingualOrder = record.order === "translation-top" ? "translation-top" : "source-top";
    const theme: BilingualTheme =
        record.theme === "muted"
        || record.theme === "border-left"
        || record.theme === "highlight"
        || record.theme === "underline"
            ? record.theme
            : "inherit";
    const colorRaw = typeof record.translationColor === "string" ? record.translationColor.trim().toLowerCase() : "";
    const translationColor = (BILINGUAL_TRANSLATION_COLORS as readonly string[]).includes(colorRaw)
        ? colorRaw
        : DEFAULT_BILINGUAL_STYLE.translationColor;
    return {
        order,
        learningMode: record.learningMode === true,
        theme,
        fontScale: clampInt(record.fontScale, 85, 115, DEFAULT_BILINGUAL_STYLE.fontScale),
        translationColor,
    };
}

export const SETTINGS_STORAGE_KEYS = [
    "displayMode",
    "autoTranslateEnabled",
    "targetLanguage",
    "neverTranslateSites",
    "excludedSites",
    "alwaysTranslateSites",
    "neverTranslateLanguages",
    "alwaysTranslateLanguages",
    "modelUpdatePolicy",
    "imageTranslationEnabled",
    "imageOcrProfileId",
    "selectionQuickTranslateButton",
    "terminologyText",
    "builtinGlossaryEnabled",
    "enabledBuiltinDomains",
    "glossaryCollections",
    "videoSubtitle",
    "bilingualStyle",
] as const;

const SETTINGS_STORAGE_KEY_SET = new Set<string>(SETTINGS_STORAGE_KEYS);
let cachedSettings: PageLingoSettings | null = null;
let cachedSettingsPromise: Promise<PageLingoSettings> | null = null;
let settingsCacheVersion = 0;
let storageChangeListenerBound = false;

function cloneSettings(settings: PageLingoSettings): PageLingoSettings {
    return {
        ...settings,
        neverTranslateSites: [...settings.neverTranslateSites],
        alwaysTranslateSites: [...settings.alwaysTranslateSites],
        neverTranslateLanguages: [...settings.neverTranslateLanguages],
        alwaysTranslateLanguages: [...settings.alwaysTranslateLanguages],
        enabledBuiltinDomains: [...settings.enabledBuiltinDomains],
        glossaryCollections: settings.glossaryCollections.map((collection) => ({
            ...collection,
            entries: collection.entries.map((entry) => ({ ...entry })),
        })),
        videoSubtitle: { ...settings.videoSubtitle },
        bilingualStyle: { ...settings.bilingualStyle },
    };
}

export function invalidateSettingsCache(): void {
    settingsCacheVersion += 1;
    cachedSettings = null;
    cachedSettingsPromise = null;
}

function ensureSettingsChangeListener(): boolean {
    const onChanged = typeof browser !== "undefined" ? browser.storage?.onChanged : undefined;
    if (!onChanged || typeof onChanged.addListener !== "function") return false;
    if (!storageChangeListenerBound) {
        storageChangeListenerBound = true;
        onChanged.addListener((changes, areaName) => {
            if (areaName !== "local") return;
            for (const key of Object.keys(changes)) {
                if (SETTINGS_STORAGE_KEY_SET.has(key)) {
                    invalidateSettingsCache();
                    return;
                }
            }
        });
    }
    return true;
}

async function readSettingsFromStorage(): Promise<PageLingoSettings> {
    const stored = await browser.storage.local.get([...SETTINGS_STORAGE_KEYS]);
    const legacyExcludedSites = normalizeExcludedSites(stored.excludedSites);
    const glossaryCollections = normalizeGlossaryCollections(stored.glossaryCollections, stored.terminologyText);
    if (!Array.isArray(stored.glossaryCollections) && glossaryCollections.length) {
        await browser.storage.local.set({ glossaryCollections });
    }
    return {
        displayMode: normalizeDisplayMode(stored.displayMode),
        autoTranslateEnabled: stored.autoTranslateEnabled === true,
        targetLanguage: normalizeTargetLanguage(stored.targetLanguage ?? DEFAULT_SETTINGS.targetLanguage),
        neverTranslateSites: Array.isArray(stored.neverTranslateSites)
            ? normalizeExcludedSites(stored.neverTranslateSites)
            : legacyExcludedSites,
        alwaysTranslateSites: normalizeExcludedSites(stored.alwaysTranslateSites),
        neverTranslateLanguages: normalizeLanguageList(stored.neverTranslateLanguages),
        alwaysTranslateLanguages: normalizeLanguageList(stored.alwaysTranslateLanguages),
        modelUpdatePolicy: normalizeModelUpdatePolicy(stored.modelUpdatePolicy),
        imageTranslationEnabled: stored.imageTranslationEnabled === true,
        imageOcrProfileId: normalizeStoredImageOcrProfileId(stored.imageOcrProfileId),
        selectionQuickTranslateButton: stored.selectionQuickTranslateButton === true,
        builtinGlossaryEnabled: stored.builtinGlossaryEnabled !== false,
        enabledBuiltinDomains: normalizeEnabledBuiltinDomains(stored.enabledBuiltinDomains),
        glossaryCollections,
        videoSubtitle: normalizeVideoSubtitleSettings(stored.videoSubtitle),
        bilingualStyle: normalizeBilingualStyle(stored.bilingualStyle),
    };
}

export async function loadSettings(): Promise<PageLingoSettings> {
    const canCache = ensureSettingsChangeListener();
    if (canCache && cachedSettings) {
        return cloneSettings(cachedSettings);
    }
    if (canCache && cachedSettingsPromise) {
        return cloneSettings(await cachedSettingsPromise);
    }
    const versionAtStart = settingsCacheVersion;
    const promise = readSettingsFromStorage().then((resolved) => {
        if (canCache && settingsCacheVersion === versionAtStart) {
            cachedSettings = resolved;
        }
        return resolved;
    }).finally(() => {
        if (cachedSettingsPromise === promise) cachedSettingsPromise = null;
    });
    if (canCache) cachedSettingsPromise = promise;
    return cloneSettings(await promise);
}

function normalizeStoredImageOcrProfileId(value: unknown): string {
    if (typeof value !== "string") return DEFAULT_SETTINGS.imageOcrProfileId;
    const trimmed = value.trim();
    if (!trimmed || trimmed === "pp-ocrv5-mobile" || trimmed === "pp-ocrv5-latin") {
        return DEFAULT_SETTINGS.imageOcrProfileId;
    }
    return trimmed;
}

export async function saveDisplayMode(displayMode: DisplayMode): Promise<void> {
    invalidateSettingsCache();
    await browser.storage.local.set({ displayMode });
}

export async function saveAutoTranslateEnabled(autoTranslateEnabled: boolean): Promise<void> {
    invalidateSettingsCache();
    await browser.storage.local.set({ autoTranslateEnabled });
}

export async function saveTargetLanguage(targetLanguage: string): Promise<void> {
    invalidateSettingsCache();
    await browser.storage.local.set({ targetLanguage: normalizeTargetLanguage(targetLanguage) });
}

export async function saveSiteRules(neverTranslateSites: readonly string[], alwaysTranslateSites: readonly string[]): Promise<void> {
    invalidateSettingsCache();
    await browser.storage.local.set({
        neverTranslateSites: normalizeExcludedSites(neverTranslateSites),
        alwaysTranslateSites: normalizeExcludedSites(alwaysTranslateSites),
    });
}

export async function saveLanguageRules(neverTranslateLanguages: readonly string[], alwaysTranslateLanguages: readonly string[]): Promise<void> {
    invalidateSettingsCache();
    await browser.storage.local.set({
        neverTranslateLanguages: normalizeLanguageList(neverTranslateLanguages),
        alwaysTranslateLanguages: normalizeLanguageList(alwaysTranslateLanguages),
    });
}

export async function saveModelUpdatePolicy(modelUpdatePolicy: ModelUpdatePolicy): Promise<void> {
    invalidateSettingsCache();
    await browser.storage.local.set({ modelUpdatePolicy: normalizeModelUpdatePolicy(modelUpdatePolicy) });
}

export async function saveImageTranslationEnabled(imageTranslationEnabled: boolean): Promise<void> {
    invalidateSettingsCache();
    await browser.storage.local.set({ imageTranslationEnabled });
}

export async function saveImageOcrProfileId(imageOcrProfileId: string): Promise<void> {
    invalidateSettingsCache();
    const normalized = normalizeStoredImageOcrProfileId(imageOcrProfileId);
    await browser.storage.local.set({ imageOcrProfileId: normalized });
}

export async function saveSelectionQuickTranslateButton(selectionQuickTranslateButton: boolean): Promise<void> {
    invalidateSettingsCache();
    await browser.storage.local.set({ selectionQuickTranslateButton });
}

export async function saveBuiltinGlossaryEnabled(builtinGlossaryEnabled: boolean): Promise<void> {
    invalidateSettingsCache();
    await browser.storage.local.set({ builtinGlossaryEnabled: builtinGlossaryEnabled !== false });
}

export async function saveEnabledBuiltinDomains(enabledBuiltinDomains: readonly string[]): Promise<void> {
    invalidateSettingsCache();
    await browser.storage.local.set({ enabledBuiltinDomains: normalizeEnabledBuiltinDomains(enabledBuiltinDomains) });
}

export async function saveGlossaryCollections(glossaryCollections: readonly GlossaryCollection[]): Promise<void> {
    invalidateSettingsCache();
    await browser.storage.local.set({ glossaryCollections: normalizeGlossaryCollections(glossaryCollections) });
}

export async function saveVideoSubtitleSettings(videoSubtitle: Partial<VideoSubtitleSettings>): Promise<VideoSubtitleSettings> {
    const current = await loadSettings();
    const merged = normalizeVideoSubtitleSettings({ ...current.videoSubtitle, ...videoSubtitle });
    invalidateSettingsCache();
    await browser.storage.local.set({ videoSubtitle: merged });
    return merged;
}

export async function saveBilingualStyle(bilingualStyle: Partial<BilingualStyleSettings>): Promise<BilingualStyleSettings> {
    const current = await loadSettings();
    const merged = normalizeBilingualStyle({ ...current.bilingualStyle, ...bilingualStyle });
    invalidateSettingsCache();
    await browser.storage.local.set({ bilingualStyle: merged });
    return merged;
}