import { afterEach, describe, expect, it, vi } from "vitest";
import {
  computeBoundedTextHeights,
  createPopupPopoverController,
  filterLanguageItems,
  partitionLanguageItems,
} from "../src/popup-ui";

afterEach(() => {
  document.body.replaceChildren();
  document.body.style.minHeight = "";
});

describe("popup-ui helpers and custom popovers", () => {
  const sampleLanguages = [
    { code: "af", label: "南非荷兰语" },
    { code: "ar", label: "阿拉伯语" },
    { code: "en", label: "English" },
    { code: "fr", label: "法语" },
    { code: "ja", label: "日语" },
    { code: "ko", label: "韩语" },
    { code: "zh-Hans", label: "简体中文" },
  ];

  it("partitions common languages first while placing auto-detect at the front when enabled", () => {
    const withAuto = partitionLanguageItems(sampleLanguages, true);
    expect(withAuto.common.map((l) => l.code)).toEqual(["auto", "zh-Hans", "en", "ja", "ko", "fr"]);
    expect(withAuto.rest.map((l) => l.code)).toEqual(["af", "ar"]);

    const withoutAuto = partitionLanguageItems(sampleLanguages, false);
    expect(withoutAuto.common.map((l) => l.code)).toEqual(["zh-Hans", "en", "ja", "ko", "fr"]);
    expect(withoutAuto.rest.map((l) => l.code)).toEqual(["af", "ar"]);
  });

  it("filters languages by Chinese label, English name, and BCP-47 language code", () => {
    expect(filterLanguageItems(sampleLanguages, "日").map((l) => l.code)).toEqual(["ja"]);
    expect(filterLanguageItems(sampleLanguages, "japanese").map((l) => l.code)).toEqual(["ja"]);
    expect(filterLanguageItems(sampleLanguages, "ko").map((l) => l.code)).toEqual(["ko"]);
    expect(filterLanguageItems(sampleLanguages, "zh-hans").map((l) => l.code)).toEqual(["zh-Hans"]);
    expect(filterLanguageItems(sampleLanguages, "xyz-none")).toEqual([]);
  });

  it("keeps combined source and result heights strictly within the 580px popup ceiling", () => {
    const whenNoResult = computeBoundedTextHeights({
      maxPopupHeight: 580,
      fixedChromeHeight: 220,
      inputHeight: 420,
      resultHeight: 144,
      resultVisible: false,
      priority: "input",
    });
    expect(whenNoResult.inputHeight).toBe(360);

    const inputExpanded = computeBoundedTextHeights({
      maxPopupHeight: 580,
      fixedChromeHeight: 260,
      inputHeight: 260,
      resultHeight: 144,
      resultVisible: true,
      priority: "input",
    });
    expect(inputExpanded.inputHeight + inputExpanded.resultHeight).toBeLessThanOrEqual(320);
    expect(inputExpanded.resultHeight).toBe(72);
    expect(inputExpanded.inputHeight).toBe(248);

    const resultExpanded = computeBoundedTextHeights({
      maxPopupHeight: 580,
      fixedChromeHeight: 260,
      inputHeight: 140,
      resultHeight: 280,
      resultVisible: true,
      priority: "result",
    });
    expect(resultExpanded.inputHeight + resultExpanded.resultHeight).toBeLessThanOrEqual(320);
    expect(resultExpanded.inputHeight).toBe(68);
    expect(resultExpanded.resultHeight).toBe(252);
  });

  it("opens searchable 2-column language popover, syncs backing select, dispatches change, and cleans up minHeight on close", () => {
    document.body.innerHTML = `
      <select id="src">
        <option value="auto">自动检测</option>
        <option value="en">English</option>
        <option value="ja">日语</option>
        <option value="zh-Hans">简体中文</option>
      </select>
      <button id="src-trigger" type="button" hidden><span class="pl-trigger-label">自动检测</span></button>
      <div id="lang-pop" hidden>
        <input id="lang-search" type="text" />
        <div id="lang-list"></div>
      </div>
      <div id="eng-pop" hidden><div id="eng-list"></div></div>
    `;
    const select = document.querySelector<HTMLSelectElement>("#src")!;
    const trigger = document.querySelector<HTMLButtonElement>("#src-trigger")!;
    const labelEl = trigger.querySelector<HTMLElement>(".pl-trigger-label")!;
    const langPopover = document.querySelector<HTMLElement>("#lang-pop")!;
    const langSearch = document.querySelector<HTMLInputElement>("#lang-search")!;
    const langList = document.querySelector<HTMLElement>("#lang-list")!;
    const onChange = vi.fn();
    select.addEventListener("change", onChange);

    const controller = createPopupPopoverController({
      bindings: [{ select, trigger, labelEl, kind: "language", direction: "down" }],
      langPopover,
      langSearch,
      langList,
      enginePopover: document.querySelector<HTMLElement>("#eng-pop"),
      engineList: document.querySelector<HTMLElement>("#eng-list"),
    });
    controller.setCachedLanguages(["en", "zh-Hans"]);

    expect(trigger.hidden).toBe(false);
    expect(select.classList.contains("pl-backed-select")).toBe(true);

    trigger.click();
    expect(langPopover.hidden).toBe(false);
    expect(trigger.getAttribute("aria-expanded")).toBe("true");
    expect(langList.querySelectorAll(".pl-cached-dot").length).toBe(2);

    // Search for Japanese by code and press Enter to pick it.
    langSearch.value = "ja";
    langSearch.dispatchEvent(new Event("input"));
    expect(langList.querySelectorAll(".pl-popover-item").length).toBe(1);
    langSearch.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", cancelable: true }));

    expect(select.value).toBe("ja");
    expect(labelEl.textContent).toBe("日语");
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(langPopover.hidden).toBe(true);
    expect(document.body.style.minHeight).toBe("");
  });
});
