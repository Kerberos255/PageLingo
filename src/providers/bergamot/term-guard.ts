// Bergamot-specific guards for protected terminology and standalone labels.
//
// Terminology protection wraps names in <span data-flt-term-id>. Marian models copy
// most Latin product names verbatim on their own, and the extra inline tags measurably
// degrade the sentence (dropped separators, glued words, worse word order). The client
// therefore translates the plain sentence first, verifies every protected name survived
// verbatim, and only re-protects the names that did not.

import { parseHtmlBody, parseHtmlDocument } from "../../shared/html-parser";

const TERM_SPAN = /<span data-flt-term-id="(\d+)">([^<]*)<\/span>/g;
const TERM_SPAN_TEST = /<span data-flt-term-id="\d+">[^<]*<\/span>/;
const CJK_SOURCE_LANGUAGES = new Set(["zh-Hans", "zh-Hant", "ja", "ko"]);
const HAN_CHAR_RE = /\p{Script=Han}/u;
const HAN_RUN_RE = /\p{Script=Han}+(?:[·、，：；—～]+\p{Script=Han}+)*/gu;
const SKIP_HAN_ANCESTOR = "code,kbd,samp,var,[data-flt-fixed],span[data-flt-term-id]";
const TERM_ID_ATTR_RE = /data-flt-term-id="(\d+)"/g;

function decodeHtmlText(value: string): string {
  return value
    .replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, "\"")
    .replace(/&#39;|&apos;/g, "'").replace(/&nbsp;/g, "\u00a0").replace(/&amp;/g, "&");
}

function htmlPlainText(html: string): string {
  return parseHtmlBody(html).textContent ?? "";
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function countLiteral(text: string, needle: string): number {
  if (!needle) return 0;
  let count = 0;
  for (let at = text.indexOf(needle); at >= 0; at = text.indexOf(needle, at + needle.length)) {
    count += 1;
  }
  return count;
}

function countVerbatim(text: string, term: string): number {
  if (!term) return 0;
  const wordLike = /^[A-Za-z0-9_.-]+$/.test(term);
  let count = 0;
  for (let at = text.indexOf(term); at >= 0; at = text.indexOf(term, at + term.length)) {
    if (wordLike) {
      const before = at > 0 ? text[at - 1]! : "";
      const after = text[at + term.length] ?? "";
      if (/[A-Za-z0-9_]/.test(before) || /[A-Za-z0-9_]/.test(after)) continue;
    }
    count += 1;
  }
  return count;
}

export function shouldGuardEmbeddedHan(sourceLanguage: string, targetLanguage: string): boolean {
  return (targetLanguage === "zh-Hans" || targetLanguage === "zh-Hant")
    && !CJK_SOURCE_LANGUAGES.has(sourceLanguage);
}

function collectEligibleHanTextNodes(body: HTMLElement): Text[] {
  const nodes: Text[] = [];
  const walker = body.ownerDocument.createTreeWalker(body, NodeFilter.SHOW_TEXT);
  for (let current = walker.nextNode(); current; current = walker.nextNode()) {
    const text = current as Text;
    if (!text.data || text.parentElement?.closest(SKIP_HAN_ANCESTOR)) continue;
    nodes.push(text);
  }
  return nodes;
}

function pickCollisionFreePrefix(html: string): string {
  let prefix = "QxHan";
  let suffix = 0;
  while (html.includes(prefix)) {
    prefix = `QxHan${String.fromCharCode(65 + (suffix % 26))}${suffix >= 26 ? Math.floor(suffix / 26) : ""}`;
    suffix += 1;
  }
  return prefix;
}

export interface HanGuardEntry {
  token: string;
  han: string;
  expectedCount: number;
}

export interface HanGuardPlan {
  maskedHtml: string;
  prefix: string;
  entries: HanGuardEntry[];
}

/**
 * Replace embedded Chinese (Han) fragments inside non-CJK -> Chinese HTML with
 * TitleCase ASCII placeholders so Marian's English-side SentencePiece vocabulary
 * cannot corrupt out-of-vocabulary characters (e.g. names) via byte fallback.
 */
export function planHanGuard(html: string, sourceLanguage: string, targetLanguage: string): HanGuardPlan | null {
  if (!shouldGuardEmbeddedHan(sourceLanguage, targetLanguage) || !HAN_CHAR_RE.test(html)) return null;
  const doc = parseHtmlDocument(html);
  if (doc.head.childNodes.length) return null;
  const textNodes = collectEligibleHanTextNodes(doc.body);
  if (!textNodes.length) return null;

  const prefix = pickCollisionFreePrefix(html);
  const byHan = new Map<string, HanGuardEntry>();
  const entries: HanGuardEntry[] = [];
  let changed = false;

  for (const textNode of textNodes) {
    if (!HAN_CHAR_RE.test(textNode.data)) continue;
    textNode.data = textNode.data.replace(HAN_RUN_RE, (match) => {
      let entry = byHan.get(match);
      if (!entry) {
        entry = { token: `${prefix}${entries.length}z`, han: match, expectedCount: 0 };
        byHan.set(match, entry);
        entries.push(entry);
      }
      entry.expectedCount += 1;
      changed = true;
      return entry.token;
    });
  }

  if (!changed) return null;
  return { maskedHtml: doc.body.innerHTML, prefix, entries };
}

/**
 * Verify every Han placeholder survived translation with its exact expected count
 * (and zero stray prefix occurrences) before restoring the verbatim Han text.
 * Returns null if verification fails so callers can trigger deterministic fallback.
 */
export function restoreHanGuard(plan: HanGuardPlan, translatedHtml: string): string | null {
  const doc = parseHtmlDocument(translatedHtml);
  if (doc.head.childNodes.length) return null;

  const textNodes: Text[] = [];
  const walker = doc.createTreeWalker(doc.body, NodeFilter.SHOW_TEXT);
  for (let current = walker.nextNode(); current; current = walker.nextNode()) {
    textNodes.push(current as Text);
  }

  let totalExpected = 0;
  let totalPrefixSeen = 0;
  const actualCounts = new Map<string, number>();
  for (const entry of plan.entries) {
    totalExpected += entry.expectedCount;
    actualCounts.set(entry.token, 0);
  }

  for (const textNode of textNodes) {
    const data = textNode.data;
    if (!data.includes(plan.prefix)) continue;
    totalPrefixSeen += countLiteral(data, plan.prefix);
    for (const entry of plan.entries) {
      const seen = countLiteral(data, entry.token);
      if (seen > 0) actualCounts.set(entry.token, (actualCounts.get(entry.token) ?? 0) + seen);
    }
  }

  if (totalPrefixSeen !== totalExpected) return null;
  for (const entry of plan.entries) {
    if (actualCounts.get(entry.token) !== entry.expectedCount) return null;
  }

  const tokenRe = new RegExp(`${escapeRegExp(plan.prefix)}(\\d+)z`, "g");
  for (const textNode of textNodes) {
    if (!textNode.data.includes(plan.prefix)) continue;
    textNode.data = textNode.data.replace(tokenRe, (full, rawIndex: string) => {
      const entry = plan.entries[Number(rawIndex)];
      return entry ? entry.han : full;
    });
  }
  return doc.body.innerHTML;
}

/**
 * Deterministic fallback when placeholder substitution fails: wrap eligible Han runs
 * in synthetic <span data-flt-term-id> markers so Bergamot's opaque <code> pipeline
 * preserves them verbatim, then unwrap only the synthetic markers afterward.
 */
export function wrapHanAsOpaqueTerms(html: string): { html: string; syntheticIds: Set<string> } | null {
  if (!HAN_CHAR_RE.test(html)) return null;
  const doc = parseHtmlDocument(html);
  if (doc.head.childNodes.length) return null;
  const textNodes = collectEligibleHanTextNodes(doc.body);
  if (!textNodes.length) return null;

  let maxId = -1;
  for (const match of html.matchAll(TERM_ID_ATTR_RE)) {
    const id = Number.parseInt(match[1]!, 10);
    if (Number.isFinite(id) && id > maxId) maxId = id;
  }

  const syntheticIds = new Set<string>();
  let nextId = maxId + 1;
  for (const textNode of textNodes) {
    const raw = textNode.data;
    if (!HAN_CHAR_RE.test(raw)) continue;
    const matches = [...raw.matchAll(HAN_RUN_RE)];
    if (!matches.length) continue;
    const fragment = doc.createDocumentFragment();
    let offset = 0;
    for (const match of matches) {
      const start = match.index!;
      if (start > offset) fragment.append(doc.createTextNode(raw.slice(offset, start)));
      const id = String(nextId++);
      syntheticIds.add(id);
      const span = doc.createElement("span");
      span.setAttribute("data-flt-term-id", id);
      span.textContent = match[0];
      fragment.append(span);
      offset = start + match[0].length;
    }
    if (offset < raw.length) fragment.append(doc.createTextNode(raw.slice(offset)));
    textNode.replaceWith(fragment);
  }

  if (!syntheticIds.size) return null;
  return { html: doc.body.innerHTML, syntheticIds };
}

export function unwrapSyntheticTermSpans(html: string, syntheticIds: ReadonlySet<string>): string {
  if (!syntheticIds.size || !html.includes("data-flt-term-id=")) return html;
  const doc = parseHtmlDocument(html);
  if (doc.head.childNodes.length) return html;
  let changed = false;
  for (const span of [...doc.body.querySelectorAll("span[data-flt-term-id]")]) {
    const id = span.getAttribute("data-flt-term-id");
    if (!id || !syntheticIds.has(id)) continue;
    span.replaceWith(...span.childNodes);
    changed = true;
  }
  return changed ? doc.body.innerHTML : html;
}

/** True when a non-CJK -> Chinese segment's translatable text contains only Han characters. */
export function onlyTargetHan(html: string, sourceLanguage: string, targetLanguage: string): boolean {
  if (!shouldGuardEmbeddedHan(sourceLanguage, targetLanguage) || !HAN_CHAR_RE.test(html)) return false;
  const doc = parseHtmlDocument(html);
  if (doc.head.childNodes.length) return false;
  const textNodes = collectEligibleHanTextNodes(doc.body);
  if (!textNodes.length) return false;
  const combined = textNodes
    .map((node) => node.data)
    .join("")
    .replace(/__FLT_LINK_(?:START|END)_\d+__/g, "");
  if (!HAN_CHAR_RE.test(combined)) return false;
  const withoutHan = combined.replace(/\p{Script=Han}+/gu, "");
  return !/\p{L}/u.test(withoutHan);
}

export interface TermGuardPlan {
  /** Source HTML with every protection span unwrapped. */
  unprotected: string;
  /** Protected term -> verbatim occurrences expected in the translated text. */
  expected: Map<string, number>;
}

const TRANSPORT_SENTINEL_RE = /__FLT_(?:LINK_START|LINK_END|OPAQUE)_\d+__/g;

function htmlTermScanText(html: string): string {
  return htmlPlainText(html).replace(TRANSPORT_SENTINEL_RE, " ");
}

export function planTermGuard(html: string): TermGuardPlan | null {
  if (!TERM_SPAN_TEST.test(html)) return null;
  const terms = new Set<string>();
  const unprotected = html.replace(TERM_SPAN, (_full, _id, inner: string) => {
    terms.add(decodeHtmlText(inner));
    return inner;
  });
  const sourceText = htmlTermScanText(unprotected);
  const expected = new Map<string, number>();
  for (const term of terms) expected.set(term, countVerbatim(sourceText, term));
  return { unprotected, expected };
}

/** Terms whose verbatim occurrence count changed in the translated output. */
export function damagedTerms(plan: TermGuardPlan, translatedHtml: string, ignore: ReadonlySet<string> = new Set()): Set<string> {
  const text = htmlTermScanText(translatedHtml);
  const damaged = new Set<string>();
  for (const [term, count] of plan.expected) {
    if (!ignore.has(term) && countVerbatim(text, term) !== count) damaged.add(term);
  }
  return damaged;
}

/** Keep protection spans only around the given terms. */
export function protectOnly(html: string, terms: ReadonlySet<string>): string {
  return html.replace(TERM_SPAN, (full, _id, inner: string) => terms.has(decodeHtmlText(inner)) ? full : inner);
}

/** True when the segment carries no translatable words besides protected names. */
export function onlyProtectedTerms(html: string): boolean {
  if (!TERM_SPAN_TEST.test(html)) return false;
  const rest = htmlPlainText(html.replace(TERM_SPAN, "")).replace(TRANSPORT_SENTINEL_RE, "");
  return /^[\s\p{P}\p{S}\p{N}]*$/u.test(rest);
}

// A lone CamelCase / lowerCamel token (PageLingo, OpenRouter, iPhone, macOS) is a name.
// Marian transliterates such tokens when they arrive without sentence context.
const CAMEL_NAME = /^(?:[A-Z][a-z0-9]+(?:[A-Z][a-z0-9]*)+|[a-z]+[A-Z][A-Za-z0-9]*)$/;

// Standalone button/menu labels that the en->zh Marian models reproducibly mistranslate
// into an inverted or nonsensical output without sentence context (e.g. "Neither" -> "两者都").
// Strictly excludes polysemous words whose model translation is valid in another domain.
const STANDALONE_LABELS: Record<string, Record<string, string>> = {
  "zh-Hans": {
    "neither": "两者都不",
    "nevermind": "算了",
    "never mind": "算了",
    "masculine": "男性化",
    "androgynous": "中性",
    "hermaphrodite": "雌雄同体",
  },
  "zh-Hant": {
    "neither": "兩者都不",
    "nevermind": "算了",
    "never mind": "算了",
    "masculine": "男性化",
    "androgynous": "中性",
    "hermaphrodite": "雌雄同體",
  },
};

const SINGLE_LINK_WRAPPER = /^(\s*<a\b[^>]*>\s*<code>__FLT_LINK_START_(\d+)__<\/code>)([\s\S]*)(<code>__FLT_LINK_END_\2__<\/code>\s*<\/a>\s*)$/;
const SINGLE_SLOT = /^((?:\s*<(?:span|b|strong|i|em|u|small|mark)\b[^>]*>)*\s*)([^<>]+)(\s*(?:<\/(?:span|b|strong|i|em|u|small|mark)>\s*)*)$/;

/**
 * Deterministic result for segments that must not reach the model, or undefined.
 * Covers lone names, target-script-only Han segments, and known-bad standalone labels.
 */
export function directBergamotResult(html: string, sourceLanguage: string, targetLanguage: string): string | undefined {
  if (onlyProtectedTerms(html)) return html;
  if (onlyTargetHan(html, sourceLanguage, targetLanguage)) return html;
  const linkMatch = html.match(SINGLE_LINK_WRAPPER);
  const linkPrefix = linkMatch ? linkMatch[1]! : "";
  const innerHtml = linkMatch ? linkMatch[3]! : html;
  const linkSuffix = linkMatch ? linkMatch[4]! : "";
  const slot = innerHtml.match(SINGLE_SLOT);
  if (!slot) return undefined;
  const prefix = linkPrefix + slot[1]!;
  const body = slot[2]!;
  const suffix = slot[3]! + linkSuffix;
  const text = decodeHtmlText(body).trim();
  if (!text) return undefined;
  if (CAMEL_NAME.test(text)) return html;
  if (sourceLanguage !== "en") return undefined;
  const label = STANDALONE_LABELS[targetLanguage]?.[text.toLowerCase().replace(/\s+/g, " ")];
  if (!label) return undefined;
  const lead = body.match(/^\s*/)![0];
  const trail = body.match(/\s*$/)![0];
  return `${prefix}${lead}${label}${trail}${suffix}`;
}
