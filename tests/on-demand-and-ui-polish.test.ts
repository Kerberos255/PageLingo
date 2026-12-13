import { afterEach, describe, expect, it, vi } from "vitest";
import {
  analyzeGlossaryEditorText,
  splitDelimitedGlossaryLines,
} from "../src/shared/settings";
import { parseTxtGlossary } from "../src/shared/glossary-import";
import { resolveContentFeatureScript } from "../src/shared/content-feature-scripts";
import { findImageTarget } from "../src/image-translation/content-runtime";
import { createSearchableSelectController } from "../src/shared/searchable-select";

afterEach(() => {
  document.body.replaceChildren();
  vi.restoreAllMocks();
});

describe("glossary valid-entry analysis and delimited list splitting", () => {
  it("counts valid protect/replace entries, rejects malformed separator and symbol-only lines, and flags unsplit lists", () => {
    const raw = [
      "# comment line",
      "",
      "TypeScript",
      "typescript",
      "Gateway = 网关",
      "BrokenRight =",
      "= BrokenLeft",
      "---",
      "欧加斯特芙、小粒特芙、大粒特芙、南方风味特芙",
    ].join("\n");

    const analysis = analyzeGlossaryEditorText(raw);
    expect(analysis.validCount).toBe(3);
    expect(analysis.protectCount).toBe(2);
    expect(analysis.replaceCount).toBe(1);
    expect(analysis.duplicateCount).toBe(1);
    expect(analysis.invalidCount).toBe(3);
    expect(analysis.blankOrCommentCount).toBe(2);
    expect(analysis.suspiciousLineCount).toBe(1);

    const parsed = parseTxtGlossary(raw);
    expect(parsed.importedCount).toBe(3);
    expect(parsed.skippedInvalid).toBe(3);
    expect(parsed.duplicateCount).toBe(1);
  });

  it("splits comma/ideographic-comma lists into unique lines while preserving replace rules and comments", () => {
    const raw = [
      "# Gifts",
      "Gateway = 网关",
      "欧加斯特芙、小粒特芙、大粒特芙",
      "小粒特芙、精灵桌上游戏，芙朵拉红茶",
      "Broken =",
    ].join("\n");

    const split = splitDelimitedGlossaryLines(raw);
    expect(split).toBe([
      "# Gifts",
      "Gateway = 网关",
      "欧加斯特芙",
      "小粒特芙",
      "大粒特芙",
      "精灵桌上游戏",
      "芙朵拉红茶",
    ].join("\n"));

    const after = analyzeGlossaryEditorText(split);
    expect(after.validCount).toBe(6);
    expect(after.suspiciousLineCount).toBe(0);
    expect(after.invalidCount).toBe(0);
  });
});

describe("on-demand content script allow-list", () => {
  it("allows only known on-demand feature identifiers", () => {
    expect(resolveContentFeatureScript("image-translation")).toBe("image-translation.js");
    expect(resolveContentFeatureScript("video-subtitles")).toBe("video-subtitles.js");
    expect(resolveContentFeatureScript("background")).toBeNull();
    expect(resolveContentFeatureScript("../evil.js")).toBeNull();
    expect(resolveContentFeatureScript(null)).toBeNull();
  });
});

describe("robust image target discovery", () => {
  it("falls back to elementsFromPoint nested <img> and CSS background-image when direct img URL match misses", () => {
    const card = document.createElement("div");
    card.style.backgroundImage = 'url("https://example.com/bg-poster.png")';
    document.body.append(card);

    const docObj = document as unknown as { elementsFromPoint?: (x: number, y: number) => Element[] };
    const origElementsFromPoint = docObj.elementsFromPoint;
    docObj.elementsFromPoint = () => [card];

    try {
      const match = findImageTarget("https://example.com/bg-poster.png", {
        x: 50,
        y: 50,
        timestamp: Date.now(),
      });
      expect(match?.element).toBe(card);
      expect(match?.sourceUrl).toBe("https://example.com/bg-poster.png");
    } finally {
      if (origElementsFromPoint) {
        docObj.elementsFromPoint = origElementsFromPoint;
      } else {
        delete docObj.elementsFromPoint;
      }
    }
  });
});

describe("shared searchable floating select controller", () => {
  it("enhances language and engine selects with search filtering, cached dots, badges, and native change events", () => {
    const langSelect = document.createElement("select");
    langSelect.id = "test-lang";
    const langPairs: Array<[string, string]> = [
      ["zh-Hans", "简体中文"],
      ["en", "English"],
      ["ja", "日语"],
      ["bg", "保加利亚语"],
    ];
    for (const [value, label] of langPairs) {
      const opt = document.createElement("option");
      opt.value = value;
      opt.textContent = label;
      langSelect.append(opt);
    }
    langSelect.value = "zh-Hans";

    const engineSelect = document.createElement("select");
    engineSelect.id = "test-engine";
    const enginePairs: Array<[string, string]> = [
      ["firefox-local", "Firefox 本地翻译"],
      ["builtin-microsoft-free", "微软翻译"],
      ["custom-openai", "My GPT"],
    ];
    for (const [value, label] of enginePairs) {
      const opt = document.createElement("option");
      opt.value = value;
      opt.textContent = label;
      engineSelect.append(opt);
    }
    document.body.append(langSelect, engineSelect);

    const controller = createSearchableSelectController(document);
    const langTrigger = controller.attach(langSelect, { kind: "language" });
    const engineTrigger = controller.attach(engineSelect, { kind: "engine" });
    controller.setCachedLanguages(["zh-Hans", "en"]);

    expect(langSelect.classList.contains("pl-backed-select")).toBe(true);
    expect(langTrigger.textContent).toContain("简体中文");

    const onChange = vi.fn();
    langSelect.addEventListener("change", onChange);

    langTrigger.click();
    const popover = document.querySelector<HTMLElement>(".pl-float-popover")!;
    expect(popover.hidden).toBe(false);
    expect(popover.querySelectorAll(".pl-float-cached-dot")).toHaveLength(2);

    const search = popover.querySelector<HTMLInputElement>("input[type='search']")!;
    search.value = "ja";
    search.dispatchEvent(new Event("input"));
    const items = popover.querySelectorAll<HTMLButtonElement>(".pl-float-item");
    expect(items).toHaveLength(1);
    expect(items[0]?.dataset.value).toBe("ja");

    items[0]!.click();
    expect(langSelect.value).toBe("ja");
    expect(langTrigger.textContent).toContain("日语");
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(popover.hidden).toBe(true);

    engineTrigger.click();
    const badges = Array.from(popover.querySelectorAll(".pl-float-badge")).map((el) => el.textContent);
    expect(badges).toEqual(["离线", "在线", "API"]);
    controller.close();
  });
});
