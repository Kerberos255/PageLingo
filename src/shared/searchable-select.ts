import {
  filterLanguageItems,
  partitionLanguageItems,
  type PopupLanguageItem,
} from "../popup-ui";

export type FloatingSelectKind = "language" | "engine";

export interface AttachFloatingSelectConfig {
  kind: FloatingSelectKind;
  className?: string;
  searchPlaceholder?: string;
  badgeForValue?: (value: string) => string;
}

export interface FloatingSelectController {
  attach(select: HTMLSelectElement, config: AttachFloatingSelectConfig): HTMLButtonElement;
  sync(select?: HTMLSelectElement): void;
  setCachedLanguages(codes: Iterable<string>): void;
  close(): void;
}

interface Binding {
  select: HTMLSelectElement;
  trigger: HTMLButtonElement;
  labelEl: HTMLSpanElement;
  fieldLabel: string;
  config: AttachFloatingSelectConfig;
}

const SVG_NS = "http://www.w3.org/2000/svg";

function buildChevronSvg(): SVGSVGElement {
  const svg = document.createElementNS(SVG_NS, "svg");
  svg.setAttribute("class", "pl-select-chevron");
  svg.setAttribute("viewBox", "0 0 12 12");
  svg.setAttribute("width", "12");
  svg.setAttribute("height", "12");
  svg.setAttribute("fill", "none");
  svg.setAttribute("aria-hidden", "true");
  const path = document.createElementNS(SVG_NS, "path");
  path.setAttribute("d", "M2.75 4.5L6 7.75L9.25 4.5");
  path.setAttribute("stroke", "currentColor");
  path.setAttribute("stroke-width", "1.45");
  path.setAttribute("stroke-linecap", "round");
  path.setAttribute("stroke-linejoin", "round");
  svg.append(path);
  return svg;
}

function buildSearchIconSvg(): SVGSVGElement {
  const svg = document.createElementNS(SVG_NS, "svg");
  svg.setAttribute("viewBox", "0 0 16 16");
  svg.setAttribute("width", "14");
  svg.setAttribute("height", "14");
  svg.setAttribute("fill", "none");
  svg.setAttribute("aria-hidden", "true");
  const circle = document.createElementNS(SVG_NS, "circle");
  circle.setAttribute("cx", "7");
  circle.setAttribute("cy", "7");
  circle.setAttribute("r", "4.75");
  circle.setAttribute("stroke", "currentColor");
  circle.setAttribute("stroke-width", "1.4");
  const line = document.createElementNS(SVG_NS, "path");
  line.setAttribute("d", "M10.7 10.7L14 14");
  line.setAttribute("stroke", "currentColor");
  line.setAttribute("stroke-width", "1.4");
  line.setAttribute("stroke-linecap", "round");
  svg.append(circle, line);
  return svg;
}

function readOptions(select: HTMLSelectElement): PopupLanguageItem[] {
  return Array.from(select.options).map((option) => ({
    code: option.value,
    label: option.textContent?.trim() || option.value,
  }));
}

function defaultEngineBadge(value: string): string {
  if (value === "firefox-local") return "离线";
  if (value === "builtin-microsoft-free" || value === "builtin-google-free") return "在线";
  return "API";
}

export function createSearchableSelectController(doc: Document = document): FloatingSelectController {
  const bindings: Binding[] = [];
  let cachedLanguages = new Set<string>();
  let activeBinding: Binding | null = null;

  const popover = doc.createElement("div");
  popover.className = "pl-float-popover";
  popover.hidden = true;
  popover.setAttribute("role", "dialog");

  const searchWrap = doc.createElement("div");
  searchWrap.className = "pl-float-search";
  const searchInput = doc.createElement("input");
  searchInput.type = "search";
  searchInput.autocomplete = "off";
  searchInput.spellcheck = false;
  searchWrap.append(buildSearchIconSvg(), searchInput);

  const listEl = doc.createElement("div");
  listEl.className = "pl-float-list";
  listEl.setAttribute("role", "listbox");

  popover.append(searchWrap, listEl);
  doc.body.append(popover);

  function syncBinding(binding: Binding): void {
    const selected = binding.select.selectedOptions[0]
      ?? Array.from(binding.select.options).find((opt) => opt.value === binding.select.value)
      ?? binding.select.options[0];
    const selectedLabel = selected?.textContent?.trim() || "—";
    binding.labelEl.textContent = selectedLabel;
    if (binding.fieldLabel) {
      binding.trigger.setAttribute("aria-label", `${binding.fieldLabel}：${selectedLabel}`);
    }
    binding.trigger.disabled = binding.select.disabled || binding.select.options.length === 0;
    binding.trigger.hidden = binding.select.hidden;
  }

  function close(): void {
    if (!activeBinding) return;
    activeBinding.trigger.setAttribute("aria-expanded", "false");
    activeBinding = null;
    popover.hidden = true;
  }

  function positionPopover(binding: Binding, closeIfOffscreen = false): void {
    const rect = binding.trigger.getBoundingClientRect();
    const viewW = window.innerWidth || 1024;
    const viewH = window.innerHeight || 768;
    const hasLayout = rect.width > 0 || rect.height > 0 || rect.top !== 0 || rect.bottom !== 0;
    if (closeIfOffscreen && hasLayout && (rect.bottom < 0 || rect.top > viewH || (rect.width === 0 && rect.height === 0))) {
      close();
      return;
    }
    const isLang = binding.config.kind === "language";
    const width = Math.min(
      viewW - 24,
      isLang ? Math.max(336, Math.round(rect.width)) : Math.max(228, Math.round(rect.width)),
    );
    popover.style.width = `${width}px`;

    const estimatedHeight = isLang ? 320 : Math.min(260, binding.select.options.length * 36 + 24);
    const spaceBelow = Math.max(0, viewH - rect.bottom - 12);
    const spaceAbove = Math.max(0, rect.top - 12);
    const openUp = spaceBelow < Math.min(230, estimatedHeight) && spaceAbove > spaceBelow;

    let left = rect.left;
    if (left + width > viewW - 12) left = Math.max(12, rect.right - width);
    if (left < 12) left = 12;

    popover.style.left = `${Math.round(left)}px`;
    const chromeH = isLang ? 56 : 16;
    if (openUp) {
      const maxListH = Math.max(88, Math.min(272, spaceAbove - chromeH));
      listEl.style.maxHeight = `${Math.round(maxListH)}px`;
      popover.style.top = "auto";
      popover.style.bottom = `${Math.max(8, Math.round(viewH - rect.top + 6))}px`;
    } else {
      const maxListH = Math.max(88, Math.min(272, spaceBelow - chromeH));
      listEl.style.maxHeight = `${Math.round(maxListH)}px`;
      popover.style.bottom = "auto";
      popover.style.top = `${Math.max(8, Math.round(rect.bottom + 6))}px`;
    }
  }

  function selectValue(binding: Binding, value: string): void {
    const changed = binding.select.value !== value;
    binding.select.value = value;
    syncBinding(binding);
    close();
    binding.trigger.focus();
    if (changed) {
      binding.select.dispatchEvent(new Event("change", { bubbles: true }));
    }
  }

  function renderLanguageList(binding: Binding, query: string): void {
    listEl.replaceChildren();
    listEl.classList.add("is-grid");
    const items = readOptions(binding.select);
    const filtered = filterLanguageItems(items, query);
    if (filtered.length === 0) {
      const empty = doc.createElement("div");
      empty.className = "pl-float-empty";
      empty.textContent = "未找到匹配的语言";
      listEl.append(empty);
      return;
    }

    const activeValue = binding.select.value;
    const appendItems = (group: readonly PopupLanguageItem[]) => {
      for (const item of group) {
        const btn = doc.createElement("button");
        btn.type = "button";
        btn.className = "pl-float-item";
        btn.dataset.value = item.code;
        btn.setAttribute("role", "option");
        const isSelected = item.code === activeValue;
        btn.setAttribute("aria-selected", String(isSelected));
        if (isSelected) btn.classList.add("is-selected");

        const label = doc.createElement("span");
        label.className = "pl-float-item-label";
        label.textContent = item.label;
        btn.append(label);

        if (cachedLanguages.has(item.code)) {
          const dot = doc.createElement("span");
          dot.className = "pl-float-cached-dot";
          dot.title = "离线语言包已就绪";
          btn.append(dot);
        }

        btn.addEventListener("click", () => selectValue(binding, item.code));
        listEl.append(btn);
      }
    };

    if (query.trim()) {
      appendItems(filtered);
      return;
    }

    const includeAuto = filtered.some((item) => item.code === "auto");
    const { common, rest } = partitionLanguageItems(filtered, includeAuto);
    if (common.length > 0 && rest.length > 0) {
      const commonHead = doc.createElement("div");
      commonHead.className = "pl-float-group-label";
      commonHead.textContent = "常用语言";
      listEl.append(commonHead);
      appendItems(common);

      const allHead = doc.createElement("div");
      allHead.className = "pl-float-group-label";
      allHead.textContent = "全部语言";
      listEl.append(allHead);
      appendItems(rest);
    } else {
      appendItems(filtered);
    }
  }

  function renderEngineList(binding: Binding): void {
    listEl.replaceChildren();
    listEl.classList.remove("is-grid");
    const items = readOptions(binding.select);
    const activeValue = binding.select.value;
    const badgeFn = binding.config.badgeForValue ?? defaultEngineBadge;

    for (const item of items) {
      const btn = doc.createElement("button");
      btn.type = "button";
      btn.className = "pl-float-item pl-float-engine-item";
      btn.dataset.value = item.code;
      btn.setAttribute("role", "option");
      const isSelected = item.code === activeValue;
      btn.setAttribute("aria-selected", String(isSelected));
      if (isSelected) btn.classList.add("is-selected");

      const label = doc.createElement("span");
      label.className = "pl-float-item-label";
      label.textContent = item.label;
      btn.append(label);

      const badgeText = badgeFn(item.code);
      if (badgeText) {
        const badge = doc.createElement("span");
        badge.className = "pl-float-badge";
        badge.textContent = badgeText;
        btn.append(badge);
      }

      btn.addEventListener("click", () => selectValue(binding, item.code));
      listEl.append(btn);
    }
  }

  function open(binding: Binding): void {
    if (activeBinding === binding) {
      close();
      return;
    }
    if (activeBinding) close();
    activeBinding = binding;
    binding.trigger.setAttribute("aria-expanded", "true");
    const isLang = binding.config.kind === "language";
    popover.dataset.kind = binding.config.kind;
    searchWrap.hidden = !isLang;
    searchInput.value = "";
    searchInput.placeholder = binding.config.searchPlaceholder ?? "搜索语言（中文 / English / ja）…";
    if (isLang) renderLanguageList(binding, "");
    else renderEngineList(binding);
    popover.hidden = false;
    positionPopover(binding, false);
    if (isLang) {
      searchInput.focus();
    } else {
      const selectedBtn = listEl.querySelector<HTMLButtonElement>(".pl-float-item.is-selected")
        ?? listEl.querySelector<HTMLButtonElement>(".pl-float-item");
      selectedBtn?.focus();
    }
  }

  searchInput.addEventListener("input", () => {
    if (!activeBinding || activeBinding.config.kind !== "language") return;
    renderLanguageList(activeBinding, searchInput.value);
  });

  searchInput.addEventListener("keydown", (event) => {
    if (!activeBinding || event.isComposing || event.keyCode === 229) return;
    if (event.key === "Escape") {
      event.preventDefault();
      const trigger = activeBinding.trigger;
      close();
      trigger.focus();
      return;
    }
    if (event.key === "ArrowDown") {
      event.preventDefault();
      listEl.querySelector<HTMLButtonElement>(".pl-float-item")?.focus();
      return;
    }
    if (event.key === "Enter") {
      event.preventDefault();
      const first = listEl.querySelector<HTMLButtonElement>(".pl-float-item");
      if (first?.dataset.value !== undefined) selectValue(activeBinding, first.dataset.value);
    }
  });

  listEl.addEventListener("keydown", (event) => {
    if (!activeBinding || event.isComposing || event.keyCode === 229) return;
    const buttons = Array.from(listEl.querySelectorAll<HTMLButtonElement>(".pl-float-item"));
    const idx = buttons.indexOf(doc.activeElement as HTMLButtonElement);
    if (event.key === "Escape") {
      event.preventDefault();
      const trigger = activeBinding.trigger;
      close();
      trigger.focus();
      return;
    }
    if (event.key === "ArrowDown" && buttons.length > 0) {
      event.preventDefault();
      const next = buttons[Math.min(buttons.length - 1, Math.max(0, idx + 1))];
      next?.focus();
      next?.scrollIntoView?.({ block: "nearest" });
      return;
    }
    if (event.key === "ArrowUp" && buttons.length > 0) {
      event.preventDefault();
      if (idx <= 0 && activeBinding.config.kind === "language") {
        searchInput.focus();
      } else {
        const prev = buttons[Math.max(0, idx - 1)];
        prev?.focus();
        prev?.scrollIntoView?.({ block: "nearest" });
      }
    }
  });

  doc.addEventListener("keydown", (event) => {
    if (!activeBinding || event.defaultPrevented || event.isComposing || event.keyCode === 229) return;
    if (event.key === "Escape") {
      event.preventDefault();
      const trigger = activeBinding.trigger;
      close();
      trigger.focus();
    }
  });

  doc.addEventListener("focusin", (event) => {
    if (!activeBinding) return;
    const target = event.target as Node | null;
    if (!target) return;
    if (popover.contains(target) || activeBinding.trigger.contains(target)) return;
    close();
  });

  doc.addEventListener("pointerdown", (event) => {
    if (!activeBinding) return;
    const target = event.target as Node | null;
    if (!target) return;
    if (popover.contains(target) || activeBinding.trigger.contains(target)) return;
    close();
  });

  window.addEventListener("resize", () => {
    if (activeBinding) positionPopover(activeBinding, true);
  }, { passive: true });
  window.addEventListener("scroll", (event) => {
    if (!activeBinding) return;
    if (event.target instanceof Node && popover.contains(event.target)) return;
    positionPopover(activeBinding, true);
  }, { capture: true, passive: true });

  return {
    attach(select, config) {
      const existing = bindings.find((item) => item.select === select);
      if (existing) return existing.trigger;

      const trigger = doc.createElement("button");
      trigger.type = "button";
      trigger.id = select.id ? `${select.id}-trigger` : "";
      trigger.className = config.className ? `pl-select-trigger ${config.className}` : "pl-select-trigger";
      trigger.setAttribute("aria-haspopup", "listbox");
      trigger.setAttribute("aria-expanded", "false");

      let fieldLabel = select.getAttribute("aria-label")?.trim() || "";
      if (select.id) {
        const escapedId = typeof CSS !== "undefined" && typeof CSS.escape === "function"
          ? CSS.escape(select.id)
          : select.id.replace(/["\\]/g, "\\$&");
        const labels = doc.querySelectorAll<HTMLLabelElement>(`label[for="${escapedId}"]`);
        for (const label of labels) {
          label.htmlFor = trigger.id;
          if (!fieldLabel) fieldLabel = label.textContent?.trim() || "";
        }
      }

      const labelEl = doc.createElement("span");
      labelEl.className = "pl-select-trigger-label";
      trigger.append(labelEl, buildChevronSvg());

      select.classList.add("pl-backed-select");
      select.tabIndex = -1;
      select.setAttribute("aria-hidden", "true");
      select.insertAdjacentElement("afterend", trigger);

      const binding: Binding = { select, trigger, labelEl, fieldLabel, config };
      bindings.push(binding);
      trigger.addEventListener("click", () => open(binding));
      select.addEventListener("change", () => syncBinding(binding));
      syncBinding(binding);
      return trigger;
    },

    sync(targetSelect) {
      for (const binding of bindings) {
        if (!targetSelect || binding.select === targetSelect) {
          syncBinding(binding);
        }
      }
      if (activeBinding && (!targetSelect || activeBinding.select === targetSelect)) {
        if (activeBinding.config.kind === "language") renderLanguageList(activeBinding, searchInput.value);
        else renderEngineList(activeBinding);
      }
    },

    setCachedLanguages(codes) {
      cachedLanguages = new Set(codes);
      if (activeBinding && activeBinding.config.kind === "language") {
        renderLanguageList(activeBinding, searchInput.value);
      }
    },

    close,
  };
}
