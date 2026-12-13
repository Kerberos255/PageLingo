import { parseHtmlDocument } from "../shared/html-parser";
import { isElementEffectivelyHidden, isTranslationDisabled } from "./dom-policy";

export interface CoalescedTextMember {
  node: Text;
  parent: Node;
  source: string;
  anchorEdge?: "start" | "end";
}

export interface CoalescableTextSlot {
  id: number;
  node: Text;
  parent: Node;
  source: string;
  writePolicy?: "collapsible-whitespace" | "frozen-prose-gap" | "prose-punctuation";
  coalescedNodes?: CoalescedTextMember[];
}

const NEUTRAL_WRAPPER_TAGS = new Set(["SPAN", "BDI", "BDO", "DATA"]);
const NEUTRAL_INLINE_DISPLAYS = new Set(["", "inline", "inline-flex", "inline-block", "contents"]);
const WORD_CHAR_END_RE = /[\p{L}\p{N}]$/u;
const WORD_CHAR_START_RE = /^[\p{L}\p{N}]/u;
const TRANSPARENT_BG_RE = /^(?:|transparent|rgba\(\s*0\s*,\s*0\s*,\s*0\s*,\s*0(?:\.0+)?\s*\))$/i;

let cachedGraphemeSegmenter: Intl.Segmenter | null | undefined;

function splitGraphemes(text: string): string[] {
  if (!text) return [];
  if (cachedGraphemeSegmenter === undefined) {
    cachedGraphemeSegmenter = typeof Intl !== "undefined" && typeof Intl.Segmenter === "function"
      ? new Intl.Segmenter(undefined, { granularity: "grapheme" })
      : null;
  }
  if (cachedGraphemeSegmenter) {
    return Array.from(cachedGraphemeSegmenter.segment(text), (item) => item.segment);
  }
  return Array.from(text);
}

function isZeroPx(value: string | undefined): boolean {
  return !value || value === "0px" || value === "0";
}

function cachedStyle(
  el: Element,
  styleCache: Map<Element, CSSStyleDeclaration | null>,
): CSSStyleDeclaration | null {
  if (styleCache.has(el)) return styleCache.get(el) ?? null;
  const style = el.ownerDocument.defaultView?.getComputedStyle(el) ?? null;
  styleCache.set(el, style);
  return style;
}

function lowestCommonAncestorElement(a: Node, b: Node, root: HTMLElement): HTMLElement | null {
  const ancestors = new Set<Node>();
  for (let cur: Node | null = a.parentNode; cur; cur = cur.parentNode) {
    ancestors.add(cur);
    if (cur === root) break;
  }
  for (let cur: Node | null = b.parentNode; cur; cur = cur.parentNode) {
    if (ancestors.has(cur) && cur.nodeType === Node.ELEMENT_NODE) {
      return cur as HTMLElement;
    }
    if (cur === root) break;
  }
  return null;
}

function isNeutralInlineWrapper(
  el: Element,
  lca: HTMLElement,
  root: HTMLElement,
  visibilityCache: WeakMap<Element, boolean> | undefined,
  styleCache: Map<Element, CSSStyleDeclaration | null>,
): boolean {
  if (!NEUTRAL_WRAPPER_TAGS.has(el.tagName)) return false;
  if (el.hasAttribute("data-flt-generated")) return false;
  if (isTranslationDisabled(el)) return false;
  if (isElementEffectivelyHidden(el, visibilityCache, root)) return false;

  const elStyle = cachedStyle(el, styleCache);
  const lcaStyle = cachedStyle(lca, styleCache);
  if (elStyle) {
    const display = elStyle.display || "";
    if (!NEUTRAL_INLINE_DISPLAYS.has(display)) return false;
    if (
      !isZeroPx(elStyle.borderLeftWidth)
      || !isZeroPx(elStyle.borderRightWidth)
      || !isZeroPx(elStyle.paddingLeft)
      || !isZeroPx(elStyle.paddingRight)
      || !isZeroPx(elStyle.marginLeft)
      || !isZeroPx(elStyle.marginRight)
    ) {
      return false;
    }
    const bg = (elStyle.backgroundColor || "").trim();
    const lcaBg = (lcaStyle?.backgroundColor || "").trim();
    if (!TRANSPARENT_BG_RE.test(bg) && bg !== lcaBg) return false;
    if (lcaStyle) {
      if (elStyle.color && lcaStyle.color && elStyle.color !== lcaStyle.color) return false;
      if (elStyle.fontWeight && lcaStyle.fontWeight && elStyle.fontWeight !== lcaStyle.fontWeight) return false;
      if (elStyle.fontStyle && lcaStyle.fontStyle && elStyle.fontStyle !== lcaStyle.fontStyle) return false;
      if (elStyle.fontSize && lcaStyle.fontSize && elStyle.fontSize !== lcaStyle.fontSize) return false;
      if (
        elStyle.textDecorationLine
        && lcaStyle.textDecorationLine
        && elStyle.textDecorationLine !== lcaStyle.textDecorationLine
      ) {
        return false;
      }
    }
  }
  return true;
}

function neutralWrappersUpToLca(
  node: Text,
  lca: HTMLElement,
  root: HTMLElement,
  visibilityCache: WeakMap<Element, boolean> | undefined,
  styleCache: Map<Element, CSSStyleDeclaration | null>,
): boolean {
  for (let cur = node.parentElement; cur && cur !== lca; cur = cur.parentElement) {
    if (!isNeutralInlineWrapper(cur, lca, root, visibilityCache, styleCache)) return false;
  }
  return true;
}

/**
 * Verifies that `left` and `right` are strictly adjacent in DOM document order
 * with zero intervening non-empty text nodes or non-neutral elements (e.g. no
 * `<svg>`, `<img>`, `<code>`, `<br>`, `<a>`, `<strong>`, etc. between them).
 */
function hasOnlyNeutralBoundariesBetween(
  left: Text,
  right: Text,
  lca: HTMLElement,
  root: HTMLElement,
  visibilityCache: WeakMap<Element, boolean> | undefined,
  styleCache: Map<Element, CSSStyleDeclaration | null>,
): boolean {
  let cursor: Node | null = left;
  while (cursor && cursor !== right) {
    if (cursor.nextSibling) {
      cursor = cursor.nextSibling;
    } else {
      cursor = cursor.parentNode;
      while (cursor && cursor !== lca && !cursor.nextSibling) {
        cursor = cursor.parentNode;
      }
      if (!cursor || cursor === lca) return false;
      cursor = cursor.nextSibling;
    }

    while (cursor && cursor !== right) {
      if (cursor.nodeType === Node.COMMENT_NODE) break;
      if (cursor.nodeType === Node.TEXT_NODE) {
        if ((cursor.textContent ?? "") !== "") return false;
        break;
      }
      if (cursor.nodeType === Node.ELEMENT_NODE) {
        const el = cursor as Element;
        if (el.contains(right)) {
          if (!isNeutralInlineWrapper(el, lca, root, visibilityCache, styleCache)) return false;
          cursor = el.firstChild;
          continue;
        }
        return false;
      }
      return false;
    }
  }
  return cursor === right;
}

function depthToLca(node: Text, lca: HTMLElement): number {
  let depth = 0;
  for (let cur = node.parentElement; cur && cur !== lca; cur = cur.parentElement) {
    depth += 1;
  }
  return depth;
}

function hasAdjacentElementInWrapper(node: Text, lca: HTMLElement, direction: "before" | "after"): boolean {
  let cur: Node | null = node;
  while (cur && cur.parentElement && cur.parentElement !== lca) {
    let sibling = direction === "before" ? cur.previousSibling : cur.nextSibling;
    while (sibling) {
      if (sibling.nodeType === Node.ELEMENT_NODE) return true;
      if (sibling.nodeType === Node.TEXT_NODE && (sibling.textContent ?? "") !== "") return false;
      sibling = direction === "before" ? sibling.previousSibling : sibling.nextSibling;
    }
    cur = cur.parentElement;
  }
  return false;
}

function detectIconGlueAnchorEdge(
  member: CoalescableTextSlot,
  index: number,
  groupLength: number,
  lca: HTMLElement,
): "start" | "end" | undefined {
  if (member.node.parentElement === lca) return undefined;
  if (splitGraphemes(member.source).length !== 1) return undefined;
  if (index === 0 && hasAdjacentElementInWrapper(member.node, lca, "before")) return "start";
  if (index === groupLength - 1 && hasAdjacentElementInWrapper(member.node, lca, "after")) return "end";
  return undefined;
}

function canCoalescePair(
  left: CoalescableTextSlot,
  right: CoalescableTextSlot,
  root: HTMLElement,
  visibilityCache: WeakMap<Element, boolean> | undefined,
  styleCache: Map<Element, CSSStyleDeclaration | null>,
): HTMLElement | null {
  if (left.writePolicy || right.writePolicy) return null;
  if (!WORD_CHAR_END_RE.test(left.source) || !WORD_CHAR_START_RE.test(right.source)) return null;
  const lca = lowestCommonAncestorElement(left.node, right.node, root);
  if (!lca) return null;
  if (!neutralWrappersUpToLca(left.node, lca, root, visibilityCache, styleCache)) return null;
  if (!neutralWrappersUpToLca(right.node, lca, root, visibilityCache, styleCache)) return null;
  if (!hasOnlyNeutralBoundariesBetween(left.node, right.node, lca, root, visibilityCache, styleCache)) return null;
  return lca;
}

function isEmptyNeutralTransportWrapper(el: Element): boolean {
  if (!NEUTRAL_WRAPPER_TAGS.has(el.tagName)) return false;
  if (el.attributes.length > 0) return false;
  return el.childNodes.length === 0;
}

/**
 * Coalesces adjacent text slots split mid-word across neutral inline wrappers
 * (e.g. `<span class="nowrap"><svg/>P</span>ageLingo Edge packag<span class="nowrap">e<svg/></span>`
 * or comment-split SSR words) into a single logical transport slot so terminology
 * protection and translation engines see the intact word/phrase while preserving
 * exact original DOM Text-node ownership.
 */
export function coalesceIntraWordTextSlots<T extends CoalescableTextSlot>(
  root: HTMLElement,
  html: string,
  textSlots: T[],
  visibilityCache?: WeakMap<Element, boolean>,
): { html: string; textSlots: T[] } {
  if (textSlots.length < 2) return { html, textSlots };

  const styleCache = new Map<Element, CSSStyleDeclaration | null>();
  const groups: Array<{ slots: T[]; lca: HTMLElement | null }> = [];

  let i = 0;
  let anyCoalesced = false;
  while (i < textSlots.length) {
    const startSlot = textSlots[i]!;
    const run: T[] = [startSlot];
    let runLca: HTMLElement | null = null;
    while (i + 1 < textSlots.length) {
      const pairLca = canCoalescePair(textSlots[i]!, textSlots[i + 1]!, root, visibilityCache, styleCache);
      if (!pairLca) break;
      if (!runLca) {
        runLca = pairLca;
      } else {
        const mergedLca: HTMLElement | null = runLca === pairLca || runLca.contains(pairLca)
          ? runLca
          : pairLca.contains(runLca)
            ? pairLca
            : lowestCommonAncestorElement(runLca, pairLca, root);
        if (!mergedLca || !neutralWrappersUpToLca(startSlot.node, mergedLca, root, visibilityCache, styleCache)
          || !neutralWrappersUpToLca(textSlots[i + 1]!.node, mergedLca, root, visibilityCache, styleCache)) {
          break;
        }
        runLca = mergedLca;
      }
      run.push(textSlots[i + 1]!);
      i += 1;
    }
    if (run.length > 1) anyCoalesced = true;
    groups.push({ slots: run, lca: runLca });
    i += 1;
  }

  if (!anyCoalesced) return { html, textSlots };

  const doc = parseHtmlDocument(html);
  if (doc.head.childNodes.length) return { html, textSlots };
  const slotElsById = new Map<number, Element>();
  for (const el of doc.body.querySelectorAll("span[data-flt-text-id]")) {
    const rawId = el.getAttribute("data-flt-text-id");
    if (rawId && /^\d+$/u.test(rawId)) slotElsById.set(Number(rawId), el);
  }
  if (slotElsById.size !== textSlots.length) return { html, textSlots };

  const nextSlots: T[] = [];
  for (const group of groups) {
    if (group.slots.length === 1) {
      const single = group.slots[0]!;
      const el = slotElsById.get(single.id);
      if (!el) return { html, textSlots };
      const newId = nextSlots.length;
      el.setAttribute("data-flt-text-id", String(newId));
      nextSlots.push({ ...single, id: newId });
      continue;
    }

    const lca = group.lca!;
    const members: CoalescedTextMember[] = group.slots.map((member, index) => {
      const anchorEdge = detectIconGlueAnchorEdge(member, index, group.slots.length, lca);
      return {
        node: member.node,
        parent: member.parent,
        source: member.source,
        ...(anchorEdge ? { anchorEdge } : {}),
      };
    });

    // Pick host slot: shallowest depth from LCA, breaking ties toward non-anchor then longest text.
    let hostIndex = 0;
    let bestScore = Number.NEGATIVE_INFINITY;
    for (let idx = 0; idx < group.slots.length; idx += 1) {
      const member = group.slots[idx]!;
      const depth = depthToLca(member.node, lca);
      const isAnchor = members[idx]!.anchorEdge !== undefined ? 1 : 0;
      const score = -depth * 100_000 - isAnchor * 10_000 + member.source.length;
      if (score > bestScore) {
        bestScore = score;
        hostIndex = idx;
      }
    }

    const hostSlot = group.slots[hostIndex]!;
    const hostEl = slotElsById.get(hostSlot.id);
    if (!hostEl) return { html, textSlots };

    let mergedTransportText = "";
    for (const member of group.slots) {
      const el = slotElsById.get(member.id);
      if (!el) return { html, textSlots };
      mergedTransportText += el.textContent ?? "";
    }

    const newId = nextSlots.length;
    hostEl.setAttribute("data-flt-text-id", String(newId));
    hostEl.textContent = mergedTransportText;

    for (let idx = 0; idx < group.slots.length; idx += 1) {
      if (idx === hostIndex) continue;
      const memberEl = slotElsById.get(group.slots[idx]!.id);
      if (!memberEl) continue;
      let parent = memberEl.parentElement;
      memberEl.remove();
      while (parent && parent !== doc.body && isEmptyNeutralTransportWrapper(parent)) {
        const grandParent = parent.parentElement;
        parent.remove();
        parent = grandParent;
      }
    }

    nextSlots.push({
      ...hostSlot,
      id: newId,
      source: group.slots.map((s) => s.source).join(""),
      coalescedNodes: members,
    });
  }

  return { html: doc.body.innerHTML, textSlots: nextSlots };
}

/**
 * Distributes a single translated string back across the original coalesced
 * DOM Text nodes, keeping 1-grapheme leading/trailing icon-glue anchors intact
 * so `white-space: nowrap` and `inline-flex` gaps around icons stay unbroken.
 */
export function distributeCoalescedTranslation(
  translated: string,
  members: readonly CoalescedTextMember[],
  primaryNode: Text,
): string[] {
  const assigned = members.map(() => "");
  if (!members.length) return assigned;
  let primaryIdx = members.findIndex((member) => member.node === primaryNode);
  if (primaryIdx < 0) primaryIdx = 0;

  const graphemes = splitGraphemes(translated);
  if (!graphemes.length) return assigned;

  const lastIdx = members.length - 1;
  const wantStartAnchor = members[0]!.anchorEdge === "start" && primaryIdx !== 0;
  const wantEndAnchor = members[lastIdx]!.anchorEdge === "end" && primaryIdx !== lastIdx;

  if (wantStartAnchor && graphemes.length >= 1) {
    assigned[0] = graphemes.shift()!;
  }
  if (wantEndAnchor && graphemes.length >= (wantStartAnchor ? 1 : 2)) {
    assigned[lastIdx] = graphemes.pop()!;
  }
  assigned[primaryIdx] = graphemes.join("");
  return assigned;
}
