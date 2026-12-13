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

export interface FixedTextSlotRef {
  fixedId: number;
  node: Text;
  parent: Node;
  source: string;
}

const NEUTRAL_WRAPPER_TAGS = new Set(["SPAN", "BDI", "BDO", "DATA"]);
const NEUTRAL_INLINE_DISPLAYS = new Set(["", "inline", "inline-flex", "inline-block", "contents"]);
const FLEX_OR_GRID_DISPLAYS = new Set(["flex", "inline-flex", "grid", "inline-grid"]);
const SPACED_JUSTIFY_VALUES = new Set(["space-between", "space-around", "space-evenly"]);
const WORD_CHAR_END_RE = /[\p{L}\p{N}]$/u;
const WORD_CHAR_START_RE = /^[\p{L}\p{N}]/u;
const LOWERCASE_START_RE = /^\p{Ll}/u;
const UPPERCASE_END_RE = /\p{Lu}$/u;
const UPPERCASE_NON_TITLE_START_RE = /^\p{Lu}(?!\p{Ll})/u;
const DIGIT_END_RE = /\p{N}$/u;
const DIGIT_START_RE = /^\p{N}/u;
const SINGLE_LETTER_RE = /^\p{L}$/u;
const INTRA_TOKEN_JOIN_LEFT_RE = /(?:[\p{L}\p{N}]|[\p{L}\p{N}][.'’/_+-])$/u;
const INTRA_TOKEN_JOIN_RIGHT_RE = /^(?:[\p{L}\p{N}]|[.'’/_+-][\p{L}\p{N}])/u;
const INLINE_CONNECTOR_ONLY_RE = /^[.'’/_+-]$/u;
const FIXED_TOKEN_FRAGMENT_RE = /^(?:[\p{N}]+(?:[.,:_/+%-][\p{N}]+)*|[.'’/_+-]|[\p{N}]*[+%])$/u;
const TRANSPARENT_BG_RE = /^(?:|transparent|rgba\(\s*0\s*,\s*0\s*,\s*0\s*,\s*0(?:\.0+)?\s*\))$/i;
// Invisible word-break/joiner formatting hints that split tokens without visible glyphs.
// Deliberately preserves U+200C (ZWNJ) and U+200D (ZWJ), which are semantically meaningful
// in Persian/Indic scripts and emoji sequences.
const STRIP_ZERO_WIDTH_RE = /[\u00AD\u200B\u2060\uFEFF]+/gu;
const ZERO_WIDTH_ONLY_RE = /^[\u00AD\u200B\u2060\uFEFF]+$/u;

let cachedGraphemeSegmenter: Intl.Segmenter | null | undefined;

export function stripZeroWidthFormatChars(text: string): string {
  return STRIP_ZERO_WIDTH_RE.test(text) ? text.replace(STRIP_ZERO_WIDTH_RE, "") : text;
}

function cleanEdgeText(text: string): string {
  return stripZeroWidthFormatChars(text);
}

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
  return !value || value === "0px" || value === "0" || value === "normal";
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

/**
 * Rejects flex/grid containers that visually separate child items into columns or
 * spaced chips even when there is no DOM whitespace between their child elements.
 */
function isSpacedLayoutContainer(
  el: HTMLElement,
  styleCache: Map<Element, CSSStyleDeclaration | null>,
): boolean {
  const style = cachedStyle(el, styleCache);
  if (!style) return false;
  const display = style.display || "";
  if (!FLEX_OR_GRID_DISPLAYS.has(display)) return false;
  if (display.includes("grid")) return true;
  if (style.flexDirection && style.flexDirection !== "row") return true;
  const hasExplicitColumnGap = Boolean(style.columnGap && style.columnGap !== "normal");
  if (!isZeroPx(style.columnGap) || (!hasExplicitColumnGap && !isZeroPx(style.gap))) return true;
  if (SPACED_JUSTIFY_VALUES.has(style.justifyContent || "")) return true;
  return false;
}

type JoinEdge = "left" | "right" | "both";

function isNeutralInlineWrapper(
  el: Element,
  lca: HTMLElement,
  root: HTMLElement,
  visibilityCache: WeakMap<Element, boolean> | undefined,
  styleCache: Map<Element, CSSStyleDeclaration | null>,
  joinEdge: JoinEdge,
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
    if (!isZeroPx(elStyle.borderLeftWidth) || !isZeroPx(elStyle.borderRightWidth)) {
      return false;
    }
    if (joinEdge === "left" || joinEdge === "both") {
      if (!isZeroPx(elStyle.paddingLeft) || !isZeroPx(elStyle.marginLeft)) return false;
    }
    if (joinEdge === "right" || joinEdge === "both") {
      if (!isZeroPx(elStyle.paddingRight) || !isZeroPx(elStyle.marginRight)) return false;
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
  joinEdge: JoinEdge,
): boolean {
  for (let cur = node.parentElement; cur && cur !== lca; cur = cur.parentElement) {
    if (!isNeutralInlineWrapper(cur, lca, root, visibilityCache, styleCache, joinEdge)) return false;
  }
  return true;
}

/**
 * Verifies that `left` and `right` are strictly adjacent in DOM document order
 * with zero intervening visible text or non-neutral elements. Allows HTML comments,
 * `<wbr>` soft line-break hints, zero-width-only text nodes, and neutral inline
 * wrapper boundaries, and reports whether an explicit intra-word split signal
 * (same parent, comment, `<wbr>`, or zero-width joiner) was crossed.
 */
function inspectNeutralBoundariesBetween(
  left: Text,
  right: Text,
  lca: HTMLElement,
  root: HTMLElement,
  visibilityCache: WeakMap<Element, boolean> | undefined,
  styleCache: Map<Element, CSSStyleDeclaration | null>,
): { ok: boolean; explicitSplit: boolean } {
  let explicitSplit = left.parentNode === right.parentNode;
  let cursor: Node | null = left;
  while (cursor && cursor !== right) {
    if (cursor.nextSibling) {
      cursor = cursor.nextSibling;
    } else {
      cursor = cursor.parentNode;
      while (cursor && cursor !== lca && !cursor.nextSibling) {
        cursor = cursor.parentNode;
      }
      if (!cursor || cursor === lca) return { ok: false, explicitSplit: false };
      cursor = cursor.nextSibling;
    }

    while (cursor && cursor !== right) {
      if (cursor.nodeType === Node.COMMENT_NODE) {
        explicitSplit = true;
        break;
      }
      if (cursor.nodeType === Node.TEXT_NODE) {
        const data = cursor.textContent ?? "";
        if (data !== "" && !ZERO_WIDTH_ONLY_RE.test(data)) return { ok: false, explicitSplit: false };
        if (data !== "") explicitSplit = true;
        break;
      }
      if (cursor.nodeType === Node.ELEMENT_NODE) {
        const el = cursor as Element;
        if (el.tagName === "WBR") {
          explicitSplit = true;
          break;
        }
        if (el.contains(right)) {
          if (!isNeutralInlineWrapper(el, lca, root, visibilityCache, styleCache, "left")) {
            return { ok: false, explicitSplit: false };
          }
          cursor = el.firstChild;
          continue;
        }
        return { ok: false, explicitSplit: false };
      }
      return { ok: false, explicitSplit: false };
    }
  }
  return { ok: cursor === right, explicitSplit };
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
      if (sibling.nodeType === Node.ELEMENT_NODE) {
        if ((sibling as Element).tagName !== "WBR") return true;
      } else if (sibling.nodeType === Node.TEXT_NODE) {
        const data = sibling.textContent ?? "";
        if (data !== "" && !ZERO_WIDTH_ONLY_RE.test(data)) return false;
      }
      sibling = direction === "before" ? sibling.previousSibling : sibling.nextSibling;
    }
    cur = cur.parentElement;
  }
  return false;
}

function hasLetterIconGlueEdge(left: Text, leftClean: string, right: Text, rightClean: string, lca: HTMLElement): boolean {
  if (
    left.parentElement !== lca
    && SINGLE_LETTER_RE.test(leftClean)
    && hasAdjacentElementInWrapper(left, lca, "before")
  ) {
    return true;
  }
  if (
    right.parentElement !== lca
    && SINGLE_LETTER_RE.test(rightClean)
    && hasAdjacentElementInWrapper(right, lca, "after")
  ) {
    return true;
  }
  return false;
}

/**
 * Distinguishes genuine mid-word splits (lowercase continuation `P`+`ageLingo`,
 * `packag`+`e`; digit/unit `3`+`D`, `1`+`00%`; acronym `C`+`I`; explicit `<wbr>`/
 * comment/zero-width split; or 1-letter icon-glue anchor `<svg/>i`+`Phone`) from
 * separate adjacent UI labels written without DOM whitespace (e.g.
 * `<span>Read more</span><span>Next page</span>` or `<span>5</span><span>Comments</span>`).
 */
function isStrongIntraWordWordJoin(
  leftClean: string,
  rightClean: string,
  explicitSplit: boolean,
  letterIconGlue: boolean,
): boolean {
  if (!WORD_CHAR_END_RE.test(leftClean) || !WORD_CHAR_START_RE.test(rightClean)) return false;
  if (explicitSplit) return true;
  if (LOWERCASE_START_RE.test(rightClean)) return true;
  if (DIGIT_END_RE.test(leftClean) && (DIGIT_START_RE.test(rightClean) || UPPERCASE_NON_TITLE_START_RE.test(rightClean))) {
    return true;
  }
  if (UPPERCASE_END_RE.test(leftClean) && UPPERCASE_NON_TITLE_START_RE.test(rightClean)) {
    return true;
  }
  if (letterIconGlue) return true;
  return false;
}

function detectIconGlueAnchorEdge(
  node: Text,
  source: string,
  index: number,
  groupLength: number,
  lca: HTMLElement,
): "start" | "end" | undefined {
  if (node.parentElement === lca) return undefined;
  const cleaned = cleanEdgeText(source);
  if (splitGraphemes(cleaned).length !== 1) return undefined;
  if (index === 0 && hasAdjacentElementInWrapper(node, lca, "before")) return "start";
  if (index === groupLength - 1 && hasAdjacentElementInWrapper(node, lca, "after")) return "end";
  return undefined;
}

function edgeTextNodesOfElement(el: Element, side: "first" | "last"): Text | null {
  const walker = el.ownerDocument.createTreeWalker(el, NodeFilter.SHOW_TEXT);
  let picked: Text | null = null;
  for (let cur = walker.nextNode(); cur; cur = walker.nextNode()) {
    const text = cur as Text;
    const data = text.data;
    if (!data || ZERO_WIDTH_ONLY_RE.test(data)) continue;
    if (side === "first") return text;
    picked = text;
  }
  return picked;
}

/**
 * Shared guard for DOM root discovery (`promoteInlineOwner`): returns true when
 * `owner` is a neutral inline element whose first or last word fragment is glued
 * mid-word (zero whitespace, neutral wrappers, non-spaced layout) to an adjacent
 * inline text node inside `container`.
 */
export function hasIntraWordSplitSibling(
  owner: Element,
  container: HTMLElement,
  visibilityCache?: WeakMap<Element, boolean>,
): boolean {
  if (!NEUTRAL_WRAPPER_TAGS.has(owner.tagName)) return false;
  if (!container.contains(owner) || owner === container) return false;
  const styleCache = new Map<Element, CSSStyleDeclaration | null>();
  if (isSpacedLayoutContainer(container, styleCache)) return false;

  const firstText = edgeTextNodesOfElement(owner, "first");
  const lastText = edgeTextNodesOfElement(owner, "last");
  if (!firstText || !lastText) return false;

  const walker = container.ownerDocument.createTreeWalker(container, NodeFilter.SHOW_TEXT);
  let prevPrevText: Text | null = null;
  let prevText: Text | null = null;
  let nextText: Text | null = null;
  let nextNextText: Text | null = null;
  for (let cur = walker.nextNode(); cur; cur = walker.nextNode()) {
    const text = cur as Text;
    if (!text.data || ZERO_WIDTH_ONLY_RE.test(text.data)) continue;
    if (text === firstText) break;
    prevPrevText = prevText;
    prevText = text;
  }
  walker.currentNode = lastText;
  for (let cur = walker.nextNode(); cur; cur = walker.nextNode()) {
    const text = cur as Text;
    if (!text.data || ZERO_WIDTH_ONLY_RE.test(text.data)) continue;
    if (!nextText) {
      nextText = text;
    } else {
      nextNextText = text;
      break;
    }
  }

  const adjacentNeutral = (left: Text, right: Text): { lca: HTMLElement; explicitSplit: boolean } | null => {
    const lca = lowestCommonAncestorElement(left, right, container);
    if (!lca || isSpacedLayoutContainer(lca, styleCache)) return null;
    if (
      !neutralWrappersUpToLca(left, lca, container, visibilityCache, styleCache, "right")
      || !neutralWrappersUpToLca(right, lca, container, visibilityCache, styleCache, "left")
    ) {
      return null;
    }
    const boundary = inspectNeutralBoundariesBetween(left, right, lca, container, visibilityCache, styleCache);
    return boundary.ok ? { lca, explicitSplit: boundary.explicitSplit } : null;
  };

  const checkPair = (left: Text, right: Text): boolean => {
    const l = cleanEdgeText(left.data);
    const r = cleanEdgeText(right.data);
    if (!l || !r) return false;
    const wordJoin = WORD_CHAR_END_RE.test(l) && WORD_CHAR_START_RE.test(r);
    const connectorJoin = !wordJoin && (
      (INTRA_TOKEN_JOIN_LEFT_RE.test(l) && WORD_CHAR_START_RE.test(r))
      || (WORD_CHAR_END_RE.test(l) && INTRA_TOKEN_JOIN_RIGHT_RE.test(r))
    );
    if (!wordJoin && !connectorJoin) return false;
    const adj = adjacentNeutral(left, right);
    if (!adj) return false;
    if (connectorJoin) return true;
    const letterGlue = hasLetterIconGlueEdge(left, l, right, r, adj.lca);
    return isStrongIntraWordWordJoin(l, r, adj.explicitSplit, letterGlue);
  };

  const checkConnectorBridge = (left: Text, mid: Text, right: Text): boolean => {
    const l = cleanEdgeText(left.data);
    const m = cleanEdgeText(mid.data);
    const r = cleanEdgeText(right.data);
    if (!l || !m || !r) return false;
    if (!WORD_CHAR_END_RE.test(l) || !INLINE_CONNECTOR_ONLY_RE.test(m) || !WORD_CHAR_START_RE.test(r)) {
      return false;
    }
    return Boolean(adjacentNeutral(left, mid) && adjacentNeutral(mid, right));
  };

  if (prevText && !owner.contains(prevText)) {
    if (checkPair(prevText, firstText)) return true;
    if (prevPrevText && !owner.contains(prevPrevText) && checkConnectorBridge(prevPrevText, prevText, firstText)) {
      return true;
    }
  }
  if (nextText && !owner.contains(nextText)) {
    if (checkPair(lastText, nextText)) return true;
    if (nextNextText && !owner.contains(nextNextText) && checkConnectorBridge(lastText, nextText, nextNextText)) {
      return true;
    }
  }
  return false;
}

type OrderedPart<T extends CoalescableTextSlot> =
  | { kind: "slot"; slot: T; node: Text; parent: Node; source: string; domOrder: number }
  | { kind: "fixed"; fixed: FixedTextSlotRef; node: Text; parent: Node; source: string; domOrder: number };

type PairTextVerdict =
  | { ok: false }
  | { ok: true; kind: "word-join" | "connector-join" | "connector-bridge" };

function classifyPairText<T extends CoalescableTextSlot>(
  left: OrderedPart<T>,
  right: OrderedPart<T>,
  nextPart: OrderedPart<T> | undefined,
  prevInRun: boolean,
): PairTextVerdict {
  const l = cleanEdgeText(left.source);
  const r = cleanEdgeText(right.source);
  if (!l || !r) return { ok: false };

  // Two eligible slots: classic intra-word join (P + ageLingo, packag + e, Next. + js, web- + ext)
  if (left.kind === "slot" && right.kind === "slot") {
    if (left.slot.writePolicy || right.slot.writePolicy) return { ok: false };
    if (WORD_CHAR_END_RE.test(l) && WORD_CHAR_START_RE.test(r)) return { ok: true, kind: "word-join" };
    if (INTRA_TOKEN_JOIN_LEFT_RE.test(l) && WORD_CHAR_START_RE.test(r)) return { ok: true, kind: "connector-join" };
    if (WORD_CHAR_END_RE.test(l) && INTRA_TOKEN_JOIN_RIGHT_RE.test(r)) return { ok: true, kind: "connector-join" };
    return { ok: false };
  }

  // Fixed fragment joining an eligible slot (e.g. 3 + D, 1 + 00%, 1.3. + 0, don + ' + t, Next + . + js)
  const fixedSide = left.kind === "fixed" ? left : right;
  const fixedText = cleanEdgeText(fixedSide.source);
  if (!fixedText || !FIXED_TOKEN_FRAGMENT_RE.test(fixedText)) return { ok: false };

  if (left.kind === "fixed" && right.kind === "slot") {
    if (right.slot.writePolicy) return { ok: false };
    // Digits/word chars can join via strong word-join (e.g. 3 + D, 1 + 00%, but NOT 5 + Comments).
    if (WORD_CHAR_END_RE.test(l) && WORD_CHAR_START_RE.test(r)) return { ok: true, kind: "word-join" };
    // Connector-only fixed fragments (., ', -, /) can ONLY continue an already-bridged word run,
    // never swallow a standalone leading bullet or slash prefix.
    if (prevInRun && INLINE_CONNECTOR_ONLY_RE.test(l) && WORD_CHAR_START_RE.test(r)) {
      return { ok: true, kind: "connector-join" };
    }
    return { ok: false };
  }

  if (left.kind === "slot" && right.kind === "fixed") {
    if (left.slot.writePolicy) return { ok: false };
    // Allow fixed digits/suffixes glued onto a slot (e.g. 1.3. + 0, ES202 + 6, C+ + +, 100 + %)
    if (WORD_CHAR_END_RE.test(l) && WORD_CHAR_START_RE.test(r)) return { ok: true, kind: "word-join" };
    if (INTRA_TOKEN_JOIN_LEFT_RE.test(l) && WORD_CHAR_START_RE.test(r)) return { ok: true, kind: "connector-join" };
    if (/[\p{N}]$/u.test(l) && r === "%") return { ok: true, kind: "connector-join" };
    if (/[A-Za-z]\+$/u.test(l) && r === "+") return { ok: true, kind: "connector-join" };
    // Allow an inline connector (., ', -, /) ONLY when strictly adjacent on BOTH sides
    // to word parts (e.g. don + ' + t, Next + . + js), verified by DOM adjacency below.
    if (WORD_CHAR_END_RE.test(l) && INLINE_CONNECTOR_ONLY_RE.test(r) && nextPart) {
      const nextClean = cleanEdgeText(nextPart.source);
      if (WORD_CHAR_START_RE.test(nextClean)) return { ok: true, kind: "connector-bridge" };
    }
    return { ok: false };
  }

  return { ok: false };
}

function canCoalesceOrderedPair<T extends CoalescableTextSlot>(
  left: OrderedPart<T>,
  right: OrderedPart<T>,
  nextPart: OrderedPart<T> | undefined,
  prevInRun: boolean,
  root: HTMLElement,
  visibilityCache: WeakMap<Element, boolean> | undefined,
  styleCache: Map<Element, CSSStyleDeclaration | null>,
): HTMLElement | null {
  const verdict = classifyPairText(left, right, nextPart, prevInRun);
  if (!verdict.ok) return null;
  const lca = lowestCommonAncestorElement(left.node, right.node, root);
  if (!lca || isSpacedLayoutContainer(lca, styleCache)) return null;
  if (!neutralWrappersUpToLca(left.node, lca, root, visibilityCache, styleCache, "right")) return null;
  if (!neutralWrappersUpToLca(right.node, lca, root, visibilityCache, styleCache, "left")) return null;
  const boundary = inspectNeutralBoundariesBetween(left.node, right.node, lca, root, visibilityCache, styleCache);
  if (!boundary.ok) return null;
  if (verdict.kind === "word-join") {
    const l = cleanEdgeText(left.source);
    const r = cleanEdgeText(right.source);
    const letterGlue = hasLetterIconGlueEdge(left.node, l, right.node, r, lca);
    if (!isStrongIntraWordWordJoin(l, r, boundary.explicitSplit, letterGlue)) return null;
  }
  if (verdict.kind === "connector-bridge") {
    if (!nextPart) return null;
    const bridgeLca = canCoalesceOrderedPair(right, nextPart, undefined, true, root, visibilityCache, styleCache);
    if (!bridgeLca) return null;
  }
  return lca;
}

function isEmptyNeutralTransportWrapper(el: Element): boolean {
  if (!NEUTRAL_WRAPPER_TAGS.has(el.tagName)) return false;
  if (el.attributes.length > 0) return false;
  return el.childNodes.length === 0;
}

function pruneInterveningTransportTokens(startEl: Element, endEl: Element, stopAt: Element): void {
  // Remove only intervening <wbr> or zero-width-only <span data-flt-fixed> markers
  // in the detached transport document between two coalesced slot elements.
  let cursor: Node | null = startEl;
  while (cursor && cursor !== endEl && cursor !== stopAt) {
    if (cursor.nextSibling) {
      cursor = cursor.nextSibling;
    } else {
      cursor = cursor.parentNode;
      while (cursor && cursor !== stopAt && !cursor.nextSibling) {
        cursor = cursor.parentNode;
      }
      if (!cursor || cursor === stopAt) return;
      cursor = cursor.nextSibling;
    }
    while (cursor && cursor !== endEl) {
      if (cursor.nodeType === Node.ELEMENT_NODE) {
        const el = cursor as Element;
        if (el.contains(endEl)) {
          cursor = el.firstChild;
          continue;
        }
        if (
          el.tagName === "WBR"
          || (el.hasAttribute("data-flt-fixed") && ZERO_WIDTH_ONLY_RE.test(el.textContent ?? ""))
        ) {
          const next = el.nextSibling;
          const parent = el.parentNode;
          el.remove();
          if (next) {
            cursor = next;
            continue;
          }
          cursor = parent;
          break;
        }
        return;
      }
      if (cursor.nodeType === Node.TEXT_NODE && ZERO_WIDTH_ONLY_RE.test(cursor.textContent ?? "")) {
        const next = cursor.nextSibling;
        const parent = cursor.parentNode;
        parent?.removeChild(cursor);
        if (next) {
          cursor = next;
          continue;
        }
        cursor = parent;
        break;
      }
      break;
    }
  }
}

function stripTempFixedIdAttrs(html: string): string {
  return html.includes("data-flt-fixed-id=")
    ? html.replace(/ data-flt-fixed-id="\d+"/g, "")
    : html;
}

/**
 * Coalesces adjacent text slots (and glued non-letter token fragments like digits/connectors
 * inside icon-glue wrappers) split mid-word across neutral inline wrappers, `<wbr>`,
 * zero-width joiners, or SSR comments into a single logical transport slot so terminology
 * protection and all translation engines see intact words while preserving exact original
 * DOM Text-node ownership.
 */
export function coalesceIntraWordTextSlots<T extends CoalescableTextSlot>(
  root: HTMLElement,
  html: string,
  textSlots: T[],
  visibilityCache?: WeakMap<Element, boolean>,
  fixedTextNodes: readonly FixedTextSlotRef[] = [],
): { html: string; textSlots: T[] } {
  const totalParts = textSlots.length + fixedTextNodes.length;
  if (textSlots.length === 0 || totalParts < 2) {
    return { html: stripTempFixedIdAttrs(html), textSlots };
  }

  // Establish exact DOM document order across eligible text slots and fixed text nodes.
  const domOrderMap = new Map<Text, number>();
  const walker = root.ownerDocument.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  let order = 0;
  for (let cur = walker.nextNode(); cur; cur = walker.nextNode()) {
    domOrderMap.set(cur as Text, order++);
  }

  const parts: OrderedPart<T>[] = [];
  for (const slot of textSlots) {
    parts.push({
      kind: "slot",
      slot,
      node: slot.node,
      parent: slot.parent,
      source: slot.source,
      domOrder: domOrderMap.get(slot.node) ?? Number.MAX_SAFE_INTEGER,
    });
  }
  for (const fixed of fixedTextNodes) {
    parts.push({
      kind: "fixed",
      fixed,
      node: fixed.node,
      parent: fixed.parent,
      source: fixed.source,
      domOrder: domOrderMap.get(fixed.node) ?? Number.MAX_SAFE_INTEGER,
    });
  }
  parts.sort((a, b) => a.domOrder - b.domOrder);

  const styleCache = new Map<Element, CSSStyleDeclaration | null>();
  const groups: Array<{ parts: OrderedPart<T>[]; lca: HTMLElement | null }> = [];

  let i = 0;
  let anyCoalesced = false;
  while (i < parts.length) {
    const startPart = parts[i]!;
    const run: OrderedPart<T>[] = [startPart];
    let runLca: HTMLElement | null = null;
    while (i + 1 < parts.length) {
      const pairLca = canCoalesceOrderedPair(
        parts[i]!,
        parts[i + 1]!,
        parts[i + 2],
        run.length > 1,
        root,
        visibilityCache,
        styleCache,
      );
      if (!pairLca) break;
      if (!runLca) {
        runLca = pairLca;
      } else {
        const mergedLca: HTMLElement | null = runLca === pairLca || runLca.contains(pairLca)
          ? runLca
          : pairLca.contains(runLca)
            ? pairLca
            : lowestCommonAncestorElement(runLca, pairLca, root);
        if (
          !mergedLca
          || isSpacedLayoutContainer(mergedLca, styleCache)
          || !neutralWrappersUpToLca(startPart.node, mergedLca, root, visibilityCache, styleCache, "right")
          || !neutralWrappersUpToLca(parts[i + 1]!.node, mergedLca, root, visibilityCache, styleCache, "left")
        ) {
          break;
        }
        runLca = mergedLca;
      }
      run.push(parts[i + 1]!);
      i += 1;
    }
    const hasEligibleSlot = run.some((item) => item.kind === "slot");
    if (run.length > 1 && hasEligibleSlot) {
      anyCoalesced = true;
      groups.push({ parts: run, lca: runLca });
    } else {
      for (const item of run) groups.push({ parts: [item], lca: null });
    }
    i += 1;
  }

  if (!anyCoalesced) {
    return { html: stripTempFixedIdAttrs(html), textSlots };
  }

  const doc = parseHtmlDocument(html);
  if (doc.head.childNodes.length) {
    return { html: stripTempFixedIdAttrs(html), textSlots };
  }
  const slotElsById = new Map<number, Element>();
  for (const el of doc.body.querySelectorAll("span[data-flt-text-id]")) {
    const rawId = el.getAttribute("data-flt-text-id");
    if (rawId && /^\d+$/u.test(rawId)) slotElsById.set(Number(rawId), el);
  }
  if (slotElsById.size !== textSlots.length) {
    return { html: stripTempFixedIdAttrs(html), textSlots };
  }
  const fixedElsById = new Map<number, Element>();
  for (const el of doc.body.querySelectorAll("span[data-flt-fixed-id]")) {
    const rawId = el.getAttribute("data-flt-fixed-id");
    if (rawId && /^\d+$/u.test(rawId)) fixedElsById.set(Number(rawId), el);
  }

  const getPartElement = (part: OrderedPart<T>): Element | undefined =>
    part.kind === "slot" ? slotElsById.get(part.slot.id) : fixedElsById.get(part.fixed.fixedId);

  const nextSlots: T[] = [];
  for (const group of groups) {
    if (group.parts.length === 1) {
      const single = group.parts[0]!;
      if (single.kind === "fixed") continue;
      const el = slotElsById.get(single.slot.id);
      if (!el) return { html: stripTempFixedIdAttrs(html), textSlots };
      const newId = nextSlots.length;
      el.setAttribute("data-flt-text-id", String(newId));
      nextSlots.push({ ...single.slot, id: newId });
      continue;
    }

    const lca = group.lca!;
    const members: CoalescedTextMember[] = group.parts.map((member, index) => {
      const anchorEdge = detectIconGlueAnchorEdge(member.node, member.source, index, group.parts.length, lca);
      return {
        node: member.node,
        parent: member.parent,
        source: member.source,
        ...(anchorEdge ? { anchorEdge } : {}),
      };
    });

    // Pick host slot: prefer eligible slot (so hostEl is already a data-flt-text-id span),
    // shallowest depth from LCA, non-anchor, then longest text.
    let hostIndex = -1;
    let bestScore = Number.NEGATIVE_INFINITY;
    for (let idx = 0; idx < group.parts.length; idx += 1) {
      const member = group.parts[idx]!;
      if (member.kind !== "slot") continue;
      const depth = depthToLca(member.node, lca);
      const isAnchor = members[idx]!.anchorEdge !== undefined ? 1 : 0;
      const score = -depth * 100_000 - isAnchor * 10_000 + member.source.length;
      if (score > bestScore) {
        bestScore = score;
        hostIndex = idx;
      }
    }
    if (hostIndex < 0) return { html: stripTempFixedIdAttrs(html), textSlots };

    const hostPart = group.parts[hostIndex]!;
    if (hostPart.kind !== "slot") return { html: stripTempFixedIdAttrs(html), textSlots };
    const hostEl = slotElsById.get(hostPart.slot.id);
    if (!hostEl) return { html: stripTempFixedIdAttrs(html), textSlots };

    let mergedTransportText = "";
    const partElements: Element[] = [];
    for (const member of group.parts) {
      const el = getPartElement(member);
      if (!el) return { html: stripTempFixedIdAttrs(html), textSlots };
      partElements.push(el);
      mergedTransportText += el.textContent ?? "";
    }

    // Prune any intervening <wbr> or zero-width markers between merged parts in transport HTML.
    for (let idx = 0; idx + 1 < partElements.length; idx += 1) {
      pruneInterveningTransportTokens(partElements[idx]!, partElements[idx + 1]!, doc.body);
    }

    const newId = nextSlots.length;
    hostEl.setAttribute("data-flt-text-id", String(newId));
    hostEl.textContent = stripZeroWidthFormatChars(mergedTransportText);

    for (let idx = 0; idx < group.parts.length; idx += 1) {
      if (idx === hostIndex) continue;
      const memberEl = partElements[idx]!;
      let parent = memberEl.parentElement;
      memberEl.remove();
      while (parent && parent !== doc.body && isEmptyNeutralTransportWrapper(parent)) {
        const grandParent = parent.parentElement;
        parent.remove();
        parent = grandParent;
      }
    }

    nextSlots.push({
      ...hostPart.slot,
      id: newId,
      source: group.parts.map((p) => p.source).join(""),
      coalescedNodes: members,
    });
  }

  for (const el of doc.body.querySelectorAll("span[data-flt-fixed-id]")) {
    el.removeAttribute("data-flt-fixed-id");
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

  const leadWs = translated.match(/^\s*/u)?.[0] ?? "";
  const trailWs = translated.slice(leadWs.length).match(/\s*$/u)?.[0] ?? "";
  const core = translated.slice(leadWs.length, translated.length - trailWs.length);
  const graphemes = splitGraphemes(core);
  if (!graphemes.length) {
    assigned[primaryIdx] = translated;
    return assigned;
  }

  const lastIdx = members.length - 1;
  const wantStartAnchor = members[0]!.anchorEdge === "start" && primaryIdx !== 0;
  const wantEndAnchor = members[lastIdx]!.anchorEdge === "end" && primaryIdx !== lastIdx;

  let remainingLead = leadWs;
  let remainingTrail = trailWs;
  if (wantStartAnchor && graphemes.length >= 1) {
    assigned[0] = remainingLead + graphemes.shift()!;
    remainingLead = "";
  }
  if (wantEndAnchor && graphemes.length >= (wantStartAnchor ? 1 : 2)) {
    assigned[lastIdx] = graphemes.pop()! + remainingTrail;
    remainingTrail = "";
  }
  assigned[primaryIdx] = remainingLead + graphemes.join("") + remainingTrail;
  return assigned;
}
