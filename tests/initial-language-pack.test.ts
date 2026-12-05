import { describe, expect, it } from "vitest";
import {
  DEFAULT_PREINSTALL_LANGUAGE,
  choosePreferredTargetLanguage,
  isInitialPackSettled,
} from "../src/shared/initial-language-pack";

describe("initial default language pack helpers", () => {
  const supported = ["en", "zh-Hans", "zh-Hant", "ja", "fr", "de"];

  it("prefers non-English language even when en-US appears first in Accept-Language", () => {
    expect(choosePreferredTargetLanguage(["en-US", "zh-CN", "zh"], supported)).toBe("zh-Hans");
    expect(choosePreferredTargetLanguage(["en-US", "ja-JP"], supported)).toBe("ja");
    expect(choosePreferredTargetLanguage(["zh-TW", "en-US"], supported)).toBe("zh-Hant");
  });

  it("falls back to zh-Hans on pure English or unsupported browser locales", () => {
    expect(choosePreferredTargetLanguage(["en-US", "en"], supported)).toBe(DEFAULT_PREINSTALL_LANGUAGE);
    expect(choosePreferredTargetLanguage([], supported)).toBe(DEFAULT_PREINSTALL_LANGUAGE);
    expect(choosePreferredTargetLanguage(["xx-YY"], supported)).toBe(DEFAULT_PREINSTALL_LANGUAGE);
  });

  it("recognizes done and dismissed as settled states so user deletions are never re-downloaded", () => {
    expect(isInitialPackSettled("done")).toBe(true);
    expect(isInitialPackSettled("dismissed")).toBe(true);
    expect(isInitialPackSettled(undefined)).toBe(false);
    expect(isInitialPackSettled(null)).toBe(false);
    expect(isInitialPackSettled("pending")).toBe(false);
  });
});
