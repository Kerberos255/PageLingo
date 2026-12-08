import {
  analyzeScriptCounts,
  fragmentAlreadyInTargetScript,
  isChineseTarget,
} from "../shared/mixed-language";
import { normalizeDetectedLanguage } from "../shared/settings";
import { isUiMetadataText, type OcrRegion } from "./ocr-layout";
import { matchImageUiShortTerm } from "./ui-short-terms";

export interface ImageLanguageDetectionEntry {
  language?: string;
  percentage?: number;
}

export interface ImageLanguageDetectionResult {
  isReliable?: boolean;
  languages?: ImageLanguageDetectionEntry[];
}

export type ImageLanguageDetector = (
  text: string,
) => Promise<ImageLanguageDetectionResult | null | undefined>;

export type ImageRegionAction =
  | { action: "skip" }
  | { action: "short-term"; text: string }
  | { action: "translate"; sourceLanguage: string };

export interface ImageRegionTranslationPlan {
  items: ImageRegionAction[];
  sourceLanguages: string[];
}

type ScriptBucket = "ja" | "ko" | "zh" | "cyrillic" | "arabic" | "thai" | "latin" | "other";

const CYRILLIC_LANGUAGES = new Set(["ru", "uk", "bg", "be", "sr", "mk", "kk", "ky", "mn", "tg"]);
const ARABIC_LANGUAGES = new Set(["ar", "fa", "ur", "ps"]);
const LATIN_LANGUAGES = new Set([
  "en", "fr", "de", "es", "pt", "it", "nl", "pl", "sv", "da", "no", "nb", "nn",
  "fi", "cs", "sk", "sl", "hr", "ro", "hu", "tr", "vi", "id", "ms", "ca", "gl",
  "et", "lv", "lt", "is", "sq", "af", "sw", "tl", "eu", "ga", "cy", "mt", "az",
  "uz", "bs", "sr",
]);

function isSameTargetLanguage(language: string, normalizedTarget: string): boolean {
  if (language === normalizedTarget) return true;
  if (isChineseTarget(language) && isChineseTarget(normalizedTarget)) return true;
  return false;
}

function classifyScriptBucket(text: string): ScriptBucket {
  const stats = analyzeScriptCounts(text);
  if (stats.letters === 0) return "other";
  if (stats.kana >= 1 && (stats.kana >= 2 || (stats.kana + stats.han) / stats.letters >= 0.45)) {
    return "ja";
  }
  if (stats.hangul >= 2 && stats.hangul / stats.letters >= 0.45) return "ko";
  if (stats.han >= 2 && stats.kana === 0 && stats.han / stats.letters >= 0.42) return "zh";
  if (stats.cyrillic >= 2 && stats.cyrillic / stats.letters >= 0.45) return "cyrillic";
  if (stats.arabic >= 2 && stats.arabic / stats.letters >= 0.45) return "arabic";
  if (stats.thai >= 2 && stats.thai / stats.letters >= 0.45) return "thai";
  if (stats.latin >= 2 && stats.latin / stats.letters >= 0.45) return "latin";
  return "other";
}

function languageMatchesBucket(language: string, bucket: ScriptBucket): boolean {
  if (bucket === "other") return true;
  if (bucket === "ja") return language === "ja";
  if (bucket === "ko") return language === "ko";
  if (bucket === "zh") return isChineseTarget(language);
  if (bucket === "thai") return language === "th";
  if (bucket === "arabic") return ARABIC_LANGUAGES.has(language);
  if (bucket === "cyrillic") return CYRILLIC_LANGUAGES.has(language);
  if (bucket === "latin") return LATIN_LANGUAGES.has(language);
  return true;
}

function fallbackLanguageForBucket(
  bucket: ScriptBucket,
  normalizedTarget: string,
  pooledLetters: number,
): string | null {
  let candidate: string | null = null;
  if (bucket === "ja") candidate = "ja";
  else if (bucket === "ko") candidate = "ko";
  else if (bucket === "zh") candidate = "zh-Hans";
  else if (bucket === "cyrillic") candidate = "ru";
  else if (bucket === "arabic") candidate = "ar";
  else if (bucket === "thai") candidate = "th";
  else if (bucket === "latin" && pooledLetters >= 2) candidate = "en";

  if (!candidate || isSameTargetLanguage(candidate, normalizedTarget)) return null;
  return candidate;
}

async function safeDetect(
  detector: ImageLanguageDetector,
  text: string,
): Promise<ImageLanguageDetectionResult | null> {
  const sample = text.trim().slice(0, 4096);
  if (!sample) return null;
  try {
    return (await detector(sample)) ?? null;
  } catch {
    return null;
  }
}

function topNormalizedEntry(
  result: ImageLanguageDetectionResult | null,
): { language: string; percentage: number; isReliable: boolean } | null {
  const entries = result?.languages ?? [];
  for (const entry of entries) {
    if (!entry?.language || entry.language === "und") continue;
    const normalized = normalizeDetectedLanguage(entry.language);
    if (!normalized) continue;
    return {
      language: normalized,
      percentage: entry.percentage ?? 0,
      isReliable: Boolean(result?.isReliable),
    };
  }
  return null;
}

function pickForeignEntry(
  result: ImageLanguageDetectionResult | null,
  normalizedTarget: string,
  bucket: ScriptBucket,
  minPercentage: number,
): string | null {
  const entries = result?.languages ?? [];
  for (const entry of entries) {
    if (!entry?.language || entry.language === "und") continue;
    const normalized = normalizeDetectedLanguage(entry.language);
    if (!normalized || isSameTargetLanguage(normalized, normalizedTarget)) continue;
    if (!languageMatchesBucket(normalized, bucket)) continue;
    if ((entry.percentage ?? 0) >= minPercentage) return normalized;
  }
  return null;
}

const defaultDetector: ImageLanguageDetector = async (text) => {
  const api = (globalThis as { browser?: typeof browser }).browser?.i18n?.detectLanguage;
  if (typeof api !== "function") return null;
  return api(text);
};

interface CandidateRegion {
  index: number;
  text: string;
  letters: number;
  bucket: ScriptBucket;
  resolved: string | "skip" | null;
}

/**
 * Determines per-region translation actions for OCR output so mixed-language images
 * (such as Chinese screenshots containing English/Japanese replies) skip regions already
 * in `targetLanguage` while accurately detecting and translating foreign regions.
 */
export async function planImageRegionTranslations(
  regions: readonly OcrRegion[],
  targetLanguage: string,
  detector: ImageLanguageDetector = defaultDetector,
): Promise<ImageRegionTranslationPlan> {
  const normalizedTarget = normalizeDetectedLanguage(targetLanguage) ?? targetLanguage;
  const items: ImageRegionAction[] = regions.map(() => ({ action: "skip" }));
  const candidates: CandidateRegion[] = [];

  for (let index = 0; index < regions.length; index += 1) {
    const text = regions[index]?.text?.trim() ?? "";
    if (!text || isUiMetadataText(text)) continue;

    const exactUiLabel = matchImageUiShortTerm(text, normalizedTarget);
    if (exactUiLabel) {
      items[index] = { action: "short-term", text: exactUiLabel };
      continue;
    }

    if (fragmentAlreadyInTargetScript(text, normalizedTarget)) continue;

    const stats = analyzeScriptCounts(text);
    // Ignore stray single Latin icon letters (e.g. "S", "X", "Q") while keeping single CJK ideographs.
    if (stats.letters === 0 || (stats.letters === 1 && stats.latin === 1)) continue;

    candidates.push({
      index,
      text,
      letters: stats.letters,
      bucket: classifyScriptBucket(text),
      resolved: null,
    });
  }

  // Pass 2: Per-region detection for high-confidence regions (handles multi-foreign-language images
  // and excludes target-language regions when target shares a script like Latin or Cyrillic).
  await Promise.all(
    candidates.map(async (candidate) => {
      const result = await safeDetect(detector, candidate.text);
      const top = topNormalizedEntry(result);
      if (top) {
        if (
          isSameTargetLanguage(top.language, normalizedTarget)
          && (top.isReliable || (candidate.letters >= 18 && top.percentage >= 70))
        ) {
          candidate.resolved = "skip";
          return;
        }
        if (
          !isSameTargetLanguage(top.language, normalizedTarget)
          && languageMatchesBucket(top.language, candidate.bucket)
        ) {
          const fixedScriptBucket = candidate.bucket === "ja"
            || candidate.bucket === "ko"
            || candidate.bucket === "zh"
            || candidate.bucket === "thai"
            || candidate.bucket === "arabic";
          if (fixedScriptBucket && top.percentage >= 50) {
            candidate.resolved = top.language;
            return;
          }
          if (candidate.letters >= 18 && top.percentage >= 60 && (top.isReliable || top.percentage >= 85)) {
            candidate.resolved = top.language;
            return;
          }
        }
      }
    }),
  );

  // Pass 3: Pool unresolved short regions with other non-skipped candidates in the same script bucket
  // so short labels/phrases inherit accurate whole-bucket language detection without target-script noise.
  const buckets = new Map<ScriptBucket, CandidateRegion[]>();
  for (const candidate of candidates) {
    if (candidate.resolved === "skip") continue;
    const list = buckets.get(candidate.bucket);
    if (list) list.push(candidate);
    else buckets.set(candidate.bucket, [candidate]);
  }

  for (const [bucket, group] of buckets.entries()) {
    const unresolved = group.filter((item) => item.resolved === null);
    if (unresolved.length === 0) continue;

    // Prefer the dominant confidently detected foreign language already seen in this script bucket.
    const resolvedWeights = new Map<string, number>();
    for (const item of group) {
      if (item.resolved && item.resolved !== "skip") {
        resolvedWeights.set(item.resolved, (resolvedWeights.get(item.resolved) ?? 0) + item.letters);
      }
    }
    let bucketLanguage: string | null = null;
    let bestWeight = 0;
    for (const [lang, weight] of resolvedWeights.entries()) {
      if (weight > bestWeight) {
        bestWeight = weight;
        bucketLanguage = lang;
      }
    }

    if (!bucketLanguage) {
      const pooledText = group.map((item) => item.text).join("\n").slice(0, 4096);
      const pooledLetters = group.reduce((sum, item) => sum + item.letters, 0);
      const pooledResult = await safeDetect(detector, pooledText);
      const top = topNormalizedEntry(pooledResult);
      const allTargetScript = Boolean(
        top
        && isSameTargetLanguage(top.language, normalizedTarget)
        && (top.isReliable || (pooledLetters >= 18 && top.percentage >= 70)),
      );
      if (!allTargetScript) {
        bucketLanguage = pickForeignEntry(pooledResult, normalizedTarget, bucket, 25)
          ?? fallbackLanguageForBucket(bucket, normalizedTarget, pooledLetters);
      }
    }

    for (const item of unresolved) {
      item.resolved = bucketLanguage ?? "skip";
    }
  }

  const languageWeights = new Map<string, number>();
  for (const candidate of candidates) {
    if (!candidate.resolved || candidate.resolved === "skip") continue;
    items[candidate.index] = { action: "translate", sourceLanguage: candidate.resolved };
    languageWeights.set(
      candidate.resolved,
      (languageWeights.get(candidate.resolved) ?? 0) + candidate.letters,
    );
  }

  const sourceLanguages = Array.from(languageWeights.entries())
    .sort((a, b) => b[1] - a[1])
    .map(([lang]) => lang);

  return { items, sourceLanguages };
}
