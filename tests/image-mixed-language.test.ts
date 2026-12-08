import { describe, expect, it } from "vitest";
import type { OcrRegion } from "../src/image-translation/ocr-layout";
import {
  planImageRegionTranslations,
  type ImageLanguageDetector,
} from "../src/image-translation/region-language";

function region(text: string, y = 0): OcrRegion {
  return {
    text,
    confidence: 0.99,
    box: { x: 20, y, width: 300, height: 28 },
  };
}

describe("planImageRegionTranslations", () => {
  it("translates English replies inside a predominantly Chinese social screenshot while skipping Chinese and metadata", async () => {
    const regions = [
      region("S 翻译自英语显示原文 à", 10),
      region("我刚刚与特朗普总统通完电话。我请求他批准向以下人员发放签证：在Flatbush一栋大楼倒塌事故中不幸遇难的纽约市民的家属，以及梁杰才（又名Jacky）的家人和儿子。", 60),
      region("我很感激总统批准了这两项请求。虽然要实现正义仍有许多工作要做，但我很欣慰。", 260),
      region("26年12月7日,11:05·18.7M次浏览", 450),
      region("↑13n", 510),
      region("口10K", 510),
      region("230K", 524),
      region("相关", 602),
      region("查看引用>", 605),
      region("Phoenix@Phoenix...·1天", 687),
      region('Did you just say "assaulted"? Are you serious right now?', 725),
      region("He was brutally beaten to d*ath by 3 feral animals.", 823),
      region("That's what happened. And you don't even have a ounce of courage to acknowledge it.", 922),
    ];

    const detector: ImageLanguageDetector = async (text) => {
      if (/[a-zA-Z]{4,}/.test(text) && !/[\u4e00-\u9fff]/.test(text)) {
        return { isReliable: true, languages: [{ language: "en", percentage: 100 }] };
      }
      return { isReliable: true, languages: [{ language: "zh", percentage: 95 }] };
    };

    const plan = await planImageRegionTranslations(regions, "zh-Hans", detector);
    expect(plan.sourceLanguages).toEqual(["en"]);
    expect(plan.items.slice(0, 10)).toEqual(Array(10).fill({ action: "skip" }));
    expect(plan.items.slice(10)).toEqual([
      { action: "translate", sourceLanguage: "en" },
      { action: "translate", sourceLanguage: "en" },
      { action: "translate", sourceLanguage: "en" },
    ]);
  });

  it("handles mixed Chinese + Japanese + English regions in the same image", async () => {
    const regions = [
      region("这条帖子下面同时有日语和英语回复：", 20),
      region("これはとても重要なニュースですね。", 80),
      region("Thank you for sharing this update with everyone.", 140),
    ];

    const detector: ImageLanguageDetector = async (text) => {
      if (/[\u3040-\u30ff]/.test(text)) {
        return { isReliable: true, languages: [{ language: "ja", percentage: 100 }] };
      }
      if (/[a-zA-Z]{4,}/.test(text)) {
        return { isReliable: true, languages: [{ language: "en", percentage: 100 }] };
      }
      return { isReliable: true, languages: [{ language: "zh", percentage: 100 }] };
    };

    const plan = await planImageRegionTranslations(regions, "zh-Hans", detector);
    expect(plan.items).toEqual([
      { action: "skip" },
      { action: "translate", sourceLanguage: "ja" },
      { action: "translate", sourceLanguage: "en" },
    ]);
    expect(plan.sourceLanguages).toEqual(["en", "ja"]);
  });

  it("maps short UI terms and pools short Latin phrases cleanly even when per-region detection is unreliable", async () => {
    const regions = [
      region("这是系统弹窗截图", 10),
      region("Settings", 50),
      region("Hello world", 90),
      region("Cancel", 130),
    ];

    const detector: ImageLanguageDetector = async (text) => {
      if (text.includes("Hello world")) {
        return { isReliable: false, languages: [{ language: "en", percentage: 100 }] };
      }
      return { isReliable: false, languages: [] };
    };

    const plan = await planImageRegionTranslations(regions, "zh-Hans", detector);
    expect(plan.items).toEqual([
      { action: "skip" },
      { action: "short-term", text: "设置" },
      { action: "translate", sourceLanguage: "en" },
      { action: "short-term", text: "取消" },
    ]);
    expect(plan.sourceLanguages).toEqual(["en"]);
  });

  it("skips English and translates French when target language is English", async () => {
    const regions = [
      region("This paragraph is already written in English and should stay untouched.", 20),
      region("Bonjour tout le monde, nous allons examiner ce rapport ensemble aujourd'hui.", 90),
    ];

    const detector: ImageLanguageDetector = async (text) => {
      if (text.includes("Bonjour")) {
        return { isReliable: true, languages: [{ language: "fr", percentage: 100 }] };
      }
      return { isReliable: true, languages: [{ language: "en", percentage: 100 }] };
    };

    const plan = await planImageRegionTranslations(regions, "en", detector);
    expect(plan.items).toEqual([
      { action: "skip" },
      { action: "translate", sourceLanguage: "fr" },
    ]);
    expect(plan.sourceLanguages).toEqual(["fr"]);
  });

  it("returns no translatable regions for a pure target-language screenshot", async () => {
    const regions = [
      region("今天天气不错，适合出去走走。", 20),
      region("26年12月7日，11:05 · 18.7M 次浏览", 70),
      region("7.9K", 110),
    ];

    const detector: ImageLanguageDetector = async () => ({
      isReliable: true,
      languages: [{ language: "zh", percentage: 100 }],
    });

    const plan = await planImageRegionTranslations(regions, "zh-Hans", detector);
    expect(plan.sourceLanguages).toEqual([]);
    expect(plan.items).toEqual([{ action: "skip" }, { action: "skip" }, { action: "skip" }]);
  });
});
