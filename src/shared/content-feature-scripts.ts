export type OnDemandContentFeature = "image-translation" | "video-subtitles";

const FEATURE_SCRIPT_FILES: Readonly<Record<OnDemandContentFeature, string>> = {
  "image-translation": "image-translation.js",
  "video-subtitles": "video-subtitles.js",
};

export function resolveContentFeatureScript(feature: unknown): string | null {
  if (typeof feature !== "string") return null;
  if (Object.prototype.hasOwnProperty.call(FEATURE_SCRIPT_FILES, feature)) {
    return FEATURE_SCRIPT_FILES[feature as OnDemandContentFeature];
  }
  return null;
}

export async function ensureContentFeatureInjected(
  tabId: number,
  frameId: number,
  feature: OnDemandContentFeature,
): Promise<boolean> {
  const file = resolveContentFeatureScript(feature);
  if (!file || typeof browser === "undefined" || !browser.scripting?.executeScript) return false;
  await browser.scripting.executeScript({
    target: { tabId, frameIds: [frameId] },
    files: [file],
  });
  return true;
}
