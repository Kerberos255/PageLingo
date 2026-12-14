export interface PopupLanguageItem {
  code: string;
  label: string;
}

export interface PopupEngineMeta {
  id: string;
  label: string;
  tag: string;
}

export const COMMON_POPUP_LANGUAGE_CODES: readonly string[] = [
  "zh-Hans",
  "en",
  "zh-Hant",
  "ja",
  "ko",
  "fr",
  "de",
  "es",
  "ru",
];

const LANGUAGE_SEARCH_ALIASES: Readonly<Record<string, string>> = {
  auto: "auto detect 自动检测",
  "zh-Hans": "zh-hans zh-cn chinese simplified 简体中文 中文 汉语",
  "zh-Hant": "zh-hant zh-tw zh-hk chinese traditional 繁体中文 繁體中文",
  en: "en english 英语 英文",
  ja: "ja jp japanese 日语 日文 日本语",
  ko: "ko kr korean 韩语 韩文 朝鲜语",
  fr: "fr french 法语 法文",
  de: "de german 德语 德文",
  es: "es spanish 西班牙语 西语",
  ru: "ru russian 俄语 俄文",
  it: "it italian 意大利语 意语",
  pt: "pt portuguese 葡萄牙语 葡语",
  nl: "nl dutch 荷兰语",
  pl: "pl polish 波兰语",
  tr: "tr turkish 土耳其语",
  vi: "vi vietnamese 越南语 越语",
  th: "th thai 泰语",
  ar: "ar arabic 阿拉伯语",
  uk: "uk ukrainian 乌克兰语",
  cs: "cs czech 捷克语",
  sv: "sv swedish 瑞典语",
  da: "da danish 丹麦语",
  fi: "fi finnish 芬兰语",
  el: "el greek 希腊语",
  hu: "hu hungarian 匈牙利语",
  ro: "ro romanian 罗马尼亚语",
  bg: "bg bulgarian 保加利亚语",
  id: "id indonesian 印度尼西亚语 印尼语",
  ms: "ms malay 马来语",
  hi: "hi hindi 印地语",
  fa: "fa persian farsi 波斯语",
  he: "he hebrew 希伯来语",
  ca: "ca catalan 加泰罗尼亚语",
  et: "et estonian 爱沙尼亚语",
  lv: "lv latvian 拉脱维亚语",
  lt: "lt lithuanian 立陶宛语",
  sk: "sk slovak 斯洛伐克语",
  sl: "sl slovenian 斯洛文尼亚语",
  hr: "hr croatian 克罗地亚语",
  sr: "sr serbian 塞尔维亚语",
  no: "no nb nn norwegian 挪威语",
  af: "af afrikaans 南非荷兰语",
  eu: "eu basque 巴斯克语",
  bn: "bn bengali 孟加拉语",
  sq: "sq albanian 阿尔巴尼亚语",
};

export function languageSearchText(item: PopupLanguageItem): string {
  const alias = LANGUAGE_SEARCH_ALIASES[item.code] ?? "";
  return `${item.code} ${item.label} ${alias}`.toLowerCase();
}

export function partitionLanguageItems(
  items: readonly PopupLanguageItem[],
  includeAuto: boolean,
): { common: PopupLanguageItem[]; rest: PopupLanguageItem[] } {
  const byCode = new Map<string, PopupLanguageItem>();
  for (const item of items) {
    if (!byCode.has(item.code)) byCode.set(item.code, item);
  }
  const common: PopupLanguageItem[] = [];
  const used = new Set<string>();
  if (includeAuto) {
    const autoItem = byCode.get("auto") ?? { code: "auto", label: "自动检测" };
    common.push(autoItem);
    used.add("auto");
  }
  for (const code of COMMON_POPUP_LANGUAGE_CODES) {
    const found = byCode.get(code);
    if (found && !used.has(code)) {
      common.push(found);
      used.add(code);
    }
  }
  const rest = items.filter((item) => !used.has(item.code));
  return { common, rest };
}

export function filterLanguageItems(
  items: readonly PopupLanguageItem[],
  query: string,
): PopupLanguageItem[] {
  const q = query.trim().toLowerCase();
  if (!q) return [...items];
  return items.filter((item) => languageSearchText(item).includes(q));
}

export interface TextHeightBudgetInput {
  maxPopupHeight: number;
  fixedChromeHeight: number;
  inputHeight: number;
  resultHeight: number;
  resultVisible: boolean;
  priority: "input" | "result";
  minInputHeight?: number;
  minResultHeight?: number;
}

export function computeBoundedTextHeights(params: TextHeightBudgetInput): {
  inputHeight: number;
  resultHeight: number;
} {
  const minIn = params.minInputHeight ?? 68;
  const minRes = params.minResultHeight ?? 72;
  const available = Math.max(minIn + (params.resultVisible ? minRes : 0), params.maxPopupHeight - params.fixedChromeHeight);

  if (!params.resultVisible) {
    return {
      inputHeight: Math.round(Math.min(Math.max(params.inputHeight, minIn), available)),
      resultHeight: Math.round(Math.max(params.resultHeight, minRes)),
    };
  }

  let nextIn = Math.max(params.inputHeight, minIn);
  let nextRes = Math.max(params.resultHeight, minRes);
  if (params.priority === "input") {
    nextIn = Math.min(nextIn, available - minRes);
    nextRes = Math.min(nextRes, available - nextIn);
    nextRes = Math.max(minRes, nextRes);
  } else {
    nextRes = Math.min(nextRes, available - minIn);
    nextIn = Math.min(nextIn, available - nextRes);
    nextIn = Math.max(minIn, nextIn);
  }
  return {
    inputHeight: Math.round(nextIn),
    resultHeight: Math.round(nextRes),
  };
}

export interface PopupPopoverBinding {
  select: HTMLSelectElement;
  trigger: HTMLButtonElement;
  labelEl: HTMLElement;
  kind: "language" | "engine";
  direction?: "down" | "up";
}

export interface PopupPopoverController {
  sync(select: HTMLSelectElement | null): void;
  syncAll(): void;
  setCachedLanguages(codes: Iterable<string>): void;
  setEngineTagResolver(resolver: (id: string) => string): void;
  close(): void;
}

const MAX_POPUP_HEIGHT = 556;

export function createPopupPopoverController(options: {
  bindings: PopupPopoverBinding[];
  langPopover: HTMLElement | null;
  langSearch: HTMLInputElement | null;
  langList: HTMLElement | null;
  enginePopover: HTMLElement | null;
  engineList: HTMLElement | null;
}): PopupPopoverController {
  const { bindings, langPopover, langSearch, langList, enginePopover, engineList } = options;
  const bySelect = new Map<HTMLSelectElement, PopupPopoverBinding>();
  let cachedLanguages = new Set<string>();
  let resolveEngineTag: (id: string) => string = () => "";
  let activeBinding: PopupPopoverBinding | null = null;
  let highlightedIndex = -1;

  for (const binding of bindings) {
    bySelect.set(binding.select, binding);
    binding.select.classList.add("pl-backed-select");
    binding.select.tabIndex = -1;
    binding.select.setAttribute("aria-hidden", "true");
    binding.trigger.hidden = false;
  }

  function currentSelectLabel(select: HTMLSelectElement): string {
    const selected = select.selectedOptions?.[0] ?? Array.from(select.options).find((opt) => opt.value === select.value);
    return selected?.textContent?.trim() || select.value || "";
  }

  function sync(select: HTMLSelectElement | null): void {
    if (!select) return;
    const binding = bySelect.get(select);
    if (!binding) return;
    binding.labelEl.textContent = currentSelectLabel(select);
  }

  function syncAll(): void {
    for (const binding of bindings) {
      binding.labelEl.textContent = currentSelectLabel(binding.select);
    }
  }

  function close(restoreFocus = false): void {
    const previous = activeBinding;
    activeBinding = null;
    highlightedIndex = -1;
    if (langPopover) langPopover.hidden = true;
    if (enginePopover) enginePopover.hidden = true;
    document.body.style.minHeight = "";
    for (const binding of bindings) {
      binding.trigger.setAttribute("aria-expanded", "false");
    }
    if (restoreFocus && previous) {
      previous.trigger.focus();
    }
  }

  function selectValue(binding: PopupPopoverBinding, value: string): void {
    const changed = binding.select.value !== value;
    binding.select.value = value;
    sync(binding.select);
    close(true);
    if (changed) {
      binding.select.dispatchEvent(new Event("change", { bubbles: true }));
    }
  }

  function getOptionButtons(container: HTMLElement | null): HTMLButtonElement[] {
    if (!container) return [];
    return Array.from(container.querySelectorAll<HTMLButtonElement>(".pl-popover-item"));
  }

  function updateKeyboardHighlight(container: HTMLElement | null, nextIndex: number): void {
    const items = getOptionButtons(container);
    if (items.length === 0) {
      highlightedIndex = -1;
      return;
    }
    highlightedIndex = ((nextIndex % items.length) + items.length) % items.length;
    items.forEach((btn, idx) => {
      const active = idx === highlightedIndex;
      btn.classList.toggle("is-highlighted", active);
      if (active) btn.scrollIntoView?.({ block: "nearest" });
    });
  }

  function renderLanguageList(binding: PopupPopoverBinding, query: string): void {
    if (!langList) return;
    langList.replaceChildren();
    highlightedIndex = -1;

    const allItems: PopupLanguageItem[] = Array.from(binding.select.options).map((opt) => ({
      code: opt.value,
      label: opt.textContent?.trim() || opt.value,
    }));
    const includeAuto = allItems.some((item) => item.code === "auto");
    const currentValue = binding.select.value;

    const createOptionButton = (item: PopupLanguageItem): HTMLButtonElement => {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "pl-popover-item" + (item.code === currentValue ? " is-selected" : "");
      btn.dataset.value = item.code;
      const text = document.createElement("span");
      text.className = "pl-popover-item-label";
      text.textContent = item.label;
      btn.append(text);
      if (cachedLanguages.has(item.code)) {
        const dot = document.createElement("span");
        dot.className = "pl-cached-dot";
        dot.title = "已下载离线语言包";
        btn.append(dot);
      }
      btn.addEventListener("click", () => selectValue(binding, item.code));
      return btn;
    };

    const appendGroup = (title: string, items: PopupLanguageItem[]): void => {
      if (items.length === 0) return;
      const heading = document.createElement("div");
      heading.className = "pl-popover-group-title";
      heading.textContent = title;
      const grid = document.createElement("div");
      grid.className = "pl-lang-grid";
      for (const item of items) grid.append(createOptionButton(item));
      langList.append(heading, grid);
    };

    if (query.trim()) {
      const filtered = filterLanguageItems(allItems, query);
      if (filtered.length === 0) {
        const empty = document.createElement("div");
        empty.className = "pl-popover-empty";
        empty.textContent = "未找到匹配的语言";
        langList.append(empty);
        return;
      }
      appendGroup(`匹配结果（${filtered.length}）`, filtered);
      updateKeyboardHighlight(langList, 0);
      return;
    }

    const { common, rest } = partitionLanguageItems(allItems, includeAuto);
    appendGroup("常用语言", common);
    appendGroup("全部语言", rest);
  }

  function renderEngineList(binding: PopupPopoverBinding): void {
    if (!engineList) return;
    engineList.replaceChildren();
    highlightedIndex = -1;
    const currentValue = binding.select.value;
    for (const opt of Array.from(binding.select.options)) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "pl-popover-item" + (opt.value === currentValue ? " is-selected" : "");
      btn.dataset.value = opt.value;
      const label = document.createElement("span");
      label.className = "pl-popover-item-label";
      label.textContent = opt.textContent?.trim() || opt.value;
      btn.append(label);
      const tag = resolveEngineTag(opt.value);
      if (tag) {
        const badge = document.createElement("span");
        badge.className = "pl-engine-tag";
        badge.textContent = tag;
        btn.append(badge);
      }
      btn.addEventListener("click", () => selectValue(binding, opt.value));
      engineList.append(btn);
    }
  }

  function open(binding: PopupPopoverBinding): void {
    if (activeBinding === binding) {
      close(true);
      return;
    }
    close(false);
    activeBinding = binding;
    binding.trigger.setAttribute("aria-expanded", "true");

    const bodyRect = document.body.getBoundingClientRect();
    const triggerRect = binding.trigger.getBoundingClientRect();

    if (binding.kind === "language" && langPopover) {
      const top = Math.max(8, Math.round(triggerRect.bottom - bodyRect.top + 6));
      langPopover.style.top = `${top}px`;
      langPopover.style.bottom = "auto";
      const targetMinHeight = Math.min(MAX_POPUP_HEIGHT, top + 286);
      if (bodyRect.height < targetMinHeight) {
        document.body.style.minHeight = `${targetMinHeight}px`;
      }
      if (langList) {
        const listBudget = Math.max(140, Math.min(232, MAX_POPUP_HEIGHT - top - 56));
        langList.style.maxHeight = `${listBudget}px`;
      }
      if (langSearch) langSearch.value = "";
      renderLanguageList(binding, "");
      langPopover.hidden = false;
      langSearch?.focus();
    } else if (binding.kind === "engine" && enginePopover) {
      renderEngineList(binding);
      if (binding.direction === "up") {
        const bottom = Math.max(8, Math.round(bodyRect.bottom - triggerRect.top + 6));
        enginePopover.style.top = "auto";
        enginePopover.style.bottom = `${bottom}px`;
      } else {
        const top = Math.max(8, Math.round(triggerRect.bottom - bodyRect.top + 6));
        enginePopover.style.bottom = "auto";
        enginePopover.style.top = `${top}px`;
        const desired = Math.min(MAX_POPUP_HEIGHT, top + Math.min(220, binding.select.options.length * 36 + 24));
        if (bodyRect.height < desired) {
          document.body.style.minHeight = `${desired}px`;
        }
      }
      enginePopover.hidden = false;
      const selectedIdx = Math.max(0, Array.from(binding.select.options).findIndex((o) => o.value === binding.select.value));
      updateKeyboardHighlight(engineList, selectedIdx);
      getOptionButtons(engineList)[selectedIdx]?.focus();
    }
  }

  for (const binding of bindings) {
    binding.trigger.addEventListener("click", (event) => {
      event.stopPropagation();
      open(binding);
    });
    binding.select.addEventListener("change", () => sync(binding.select));
  }

  langSearch?.addEventListener("input", () => {
    if (activeBinding?.kind === "language") {
      renderLanguageList(activeBinding, langSearch.value);
    }
  });
  langSearch?.addEventListener("keydown", (event) => {
    if (event.isComposing || event.keyCode === 229) return;
    if (event.key === "Escape") {
      event.preventDefault();
      close(true);
      return;
    }
    if (event.key === "ArrowDown") {
      event.preventDefault();
      updateKeyboardHighlight(langList, highlightedIndex + 1);
      return;
    }
    if (event.key === "ArrowUp") {
      event.preventDefault();
      updateKeyboardHighlight(langList, highlightedIndex <= 0 ? getOptionButtons(langList).length - 1 : highlightedIndex - 1);
      return;
    }
    if (event.key === "Enter") {
      event.preventDefault();
      const buttons = getOptionButtons(langList);
      const target = (highlightedIndex >= 0 ? buttons[highlightedIndex] : buttons[0]) ?? null;
      target?.click();
    }
  });

  enginePopover?.addEventListener("keydown", (event) => {
    if (event.key === "Escape") {
      event.preventDefault();
      close(true);
      return;
    }
    if (event.key === "ArrowDown") {
      event.preventDefault();
      updateKeyboardHighlight(engineList, highlightedIndex + 1);
      getOptionButtons(engineList)[highlightedIndex]?.focus();
      return;
    }
    if (event.key === "ArrowUp") {
      event.preventDefault();
      updateKeyboardHighlight(engineList, highlightedIndex <= 0 ? getOptionButtons(engineList).length - 1 : highlightedIndex - 1);
      getOptionButtons(engineList)[highlightedIndex]?.focus();
    }
  });

  document.addEventListener("click", (event) => {
    if (!activeBinding) return;
    const target = event.target as Node | null;
    if (
      target
      && (langPopover?.contains(target) || enginePopover?.contains(target) || activeBinding.trigger.contains(target))
    ) {
      return;
    }
    close(false);
  });

  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && activeBinding) {
      event.preventDefault();
      close(true);
    }
  });

  syncAll();

  return {
    sync,
    syncAll,
    setCachedLanguages(codes: Iterable<string>) {
      cachedLanguages = new Set(codes);
      if (activeBinding?.kind === "language") {
        renderLanguageList(activeBinding, langSearch?.value ?? "");
      }
    },
    setEngineTagResolver(resolver: (id: string) => string) {
      resolveEngineTag = resolver;
    },
    close: () => close(false),
  };
}

export interface BoundedTextResizeController {
  autoSizeInput(): void;
  enforceBudget(priority: "input" | "result"): void;
  resetHeights(): void;
}

const DEFAULT_INPUT_HEIGHT = 96;
const DEFAULT_RESULT_HEIGHT = 134;
const AUTO_INPUT_MAX_HEIGHT = 116;
const MIN_INPUT_HEIGHT = 68;
const MIN_RESULT_HEIGHT = 72;

export function createBoundedTextResizeController(options: {
  textInput: HTMLTextAreaElement | null;
  textResult: HTMLElement | null;
  textResultWrap: HTMLElement | null;
  inputGrip: HTMLElement | null;
  resultGrip: HTMLElement | null;
}): BoundedTextResizeController {
  const { textInput, textResult, textResultWrap, inputGrip, resultGrip } = options;
  let userDraggedInput = false;

  function fixedChromeHeight(): number {
    const bodyHeight = document.body.getBoundingClientRect().height;
    const inHeight = textInput?.getBoundingClientRect().height ?? 0;
    const resHeight = (textResultWrap && !textResultWrap.hidden)
      ? (textResult?.getBoundingClientRect().height ?? 0)
      : 0;
    const chrome = bodyHeight - inHeight - resHeight;
    return chrome > 40 ? chrome : (textResultWrap && !textResultWrap.hidden ? 268 : 210);
  }

  function applyHeights(inputHeight: number, resultHeight: number): void {
    if (textInput) textInput.style.height = `${inputHeight}px`;
    if (textResult && textResultWrap && !textResultWrap.hidden) {
      textResult.style.height = `${resultHeight}px`;
    }
  }

  function enforceBudget(priority: "input" | "result"): void {
    if (!textInput) return;
    const resultVisible = Boolean(textResultWrap && !textResultWrap.hidden);
    const currentIn = parseFloat(textInput.style.height) || textInput.getBoundingClientRect().height || DEFAULT_INPUT_HEIGHT;
    const currentRes = resultVisible
      ? (parseFloat(textResult?.style.height || "") || textResult?.getBoundingClientRect().height || DEFAULT_RESULT_HEIGHT)
      : DEFAULT_RESULT_HEIGHT;
    const bounded = computeBoundedTextHeights({
      maxPopupHeight: MAX_POPUP_HEIGHT,
      fixedChromeHeight: fixedChromeHeight(),
      inputHeight: currentIn,
      resultHeight: currentRes,
      resultVisible,
      priority,
      minInputHeight: MIN_INPUT_HEIGHT,
      minResultHeight: MIN_RESULT_HEIGHT,
    });
    applyHeights(bounded.inputHeight, bounded.resultHeight);
  }

  function autoSizeInput(): void {
    if (!textInput || userDraggedInput) return;
    const prevHeight = textInput.style.height;
    textInput.style.height = "auto";
    const desired = Math.max(DEFAULT_INPUT_HEIGHT, Math.min(AUTO_INPUT_MAX_HEIGHT, textInput.scrollHeight || DEFAULT_INPUT_HEIGHT));
    textInput.style.height = prevHeight;
    const resultVisible = Boolean(textResultWrap && !textResultWrap.hidden);
    const currentRes = resultVisible
      ? (parseFloat(textResult?.style.height || "") || textResult?.getBoundingClientRect().height || DEFAULT_RESULT_HEIGHT)
      : DEFAULT_RESULT_HEIGHT;
    const bounded = computeBoundedTextHeights({
      maxPopupHeight: MAX_POPUP_HEIGHT,
      fixedChromeHeight: fixedChromeHeight(),
      inputHeight: desired,
      resultHeight: currentRes,
      resultVisible,
      priority: "input",
      minInputHeight: MIN_INPUT_HEIGHT,
      minResultHeight: MIN_RESULT_HEIGHT,
    });
    applyHeights(bounded.inputHeight, bounded.resultHeight);
  }

  function resetHeights(): void {
    userDraggedInput = false;
    if (textInput) textInput.style.height = `${DEFAULT_INPUT_HEIGHT}px`;
    if (textResult) textResult.style.height = `${DEFAULT_RESULT_HEIGHT}px`;
    enforceBudget("result");
  }

  function attachGrip(grip: HTMLElement | null, which: "input" | "result"): void {
    if (!grip || !textInput) return;
    grip.addEventListener("pointerdown", (event) => {
      event.preventDefault();
      if (typeof grip.setPointerCapture === "function") {
        try {
          grip.setPointerCapture(event.pointerId);
        } catch {
          // Ignore synthetic events without an active pointer ID.
        }
      }
      grip.classList.add("is-dragging");
      if (which === "input") userDraggedInput = true;
      const startY = event.clientY;
      const startIn = textInput.getBoundingClientRect().height || DEFAULT_INPUT_HEIGHT;
      const resultVisible = Boolean(textResultWrap && !textResultWrap.hidden);
      const startRes = resultVisible
        ? (textResult?.getBoundingClientRect().height || DEFAULT_RESULT_HEIGHT)
        : DEFAULT_RESULT_HEIGHT;
      const chrome = fixedChromeHeight();

      const onMove = (moveEvent: PointerEvent) => {
        const dy = moveEvent.clientY - startY;
        const bounded = computeBoundedTextHeights({
          maxPopupHeight: MAX_POPUP_HEIGHT,
          fixedChromeHeight: chrome,
          inputHeight: which === "input" ? startIn + dy : startIn,
          resultHeight: which === "result" ? startRes + dy : startRes,
          resultVisible,
          priority: which,
          minInputHeight: MIN_INPUT_HEIGHT,
          minResultHeight: MIN_RESULT_HEIGHT,
        });
        applyHeights(bounded.inputHeight, bounded.resultHeight);
      };

      const onUp = () => {
        grip.classList.remove("is-dragging");
        grip.removeEventListener("pointermove", onMove);
        grip.removeEventListener("pointerup", onUp);
        grip.removeEventListener("pointercancel", onUp);
      };
      grip.addEventListener("pointermove", onMove);
      grip.addEventListener("pointerup", onUp);
      grip.addEventListener("pointercancel", onUp);
    });

    grip.addEventListener("dblclick", () => resetHeights());
  }

  attachGrip(inputGrip, "input");
  attachGrip(resultGrip, "result");

  return { autoSizeInput, enforceBudget, resetHeights };
}
