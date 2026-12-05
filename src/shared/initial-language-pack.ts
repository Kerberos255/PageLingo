import { normalizeDetectedLanguage } from "./settings";

export const INITIAL_DEFAULT_PACK_KEY = "initialDefaultPackState";
export const DEFAULT_PREINSTALL_LANGUAGE = "zh-Hans";
export const LANGUAGE_PACK_CHANNEL = "pagelingo-language-packs";

export type InitialDefaultPackState = "done" | "dismissed";

/**
 * Pick the initial target language from browser UI / Accept-Language preferences.
 * Prefers the first supported non-English language (so e.g. ["en-US", "zh-CN"]
 * picks "zh-Hans" instead of stopping at "en"), falling back to "zh-Hans".
 */
export function choosePreferredTargetLanguage(
  candidates: readonly string[],
  supportedTargets: readonly string[],
): string {
  const supported = new Set(supportedTargets);
  for (const candidate of candidates) {
    const normalized = normalizeDetectedLanguage(candidate);
    if (normalized && normalized !== "en" && supported.has(normalized)) {
      return normalized;
    }
  }
  return supported.has(DEFAULT_PREINSTALL_LANGUAGE) ? DEFAULT_PREINSTALL_LANGUAGE : "en";
}

export function isInitialPackSettled(value: unknown): boolean {
  return value === "done" || value === "dismissed";
}

export function notifyLanguagePackCatalogChanged(): void {
  if (typeof BroadcastChannel !== "function") return;
  try {
    const channel = new BroadcastChannel(LANGUAGE_PACK_CHANNEL);
    channel.postMessage({ type: "changed", at: Date.now() });
    channel.close();
  } catch {
    // Ignore restricted contexts without BroadcastChannel.
  }
}
