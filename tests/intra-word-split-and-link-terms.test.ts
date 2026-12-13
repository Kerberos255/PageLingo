import { afterEach, describe, expect, it } from "vitest";
import { serializeRichSegment } from "../src/core/rich-segment";
import {
  collectTranslationRoots,
  collectTranslationRootsAsync,
  isProtectedFilePathLink,
  isStandaloneShortcutLabel,
} from "../src/core/dom-policy";
import { stripZeroWidthFormatChars } from "../src/core/coalesced-slots";
import {
  applyFixedTextRecord,
  clearFixedTextRecord,
  prepareFixedTextRecord,
} from "../src/core/fixed-text-render";
import {
  damagedTerms,
  directBergamotResult,
  onlyProtectedTerms,
  planTermGuard,
} from "../src/providers/bergamot/term-guard";

afterEach(() => {
  document.body.replaceChildren();
});

describe("intra-word split text-slot coalescing (nowrap icon-glue spans & SSR splits)", () => {
  it("coalesces nowrap icon-glue first/last character spans into one clean slot and anchors graphemes on write & restore", () => {
    document.body.innerHTML =
      '<a href="https://github.com/Kerberos255/PageLingo/actions/runs/2">'
      + '<span class="nw" style="white-space:nowrap"><svg width="14" height="14"></svg>P</span>'
      + 'ageLingo Edge packag'
      + '<span class="nw" style="white-space:nowrap">e<svg width="14" height="14"></svg></span>'
      + "</a>";
    const link = document.body.firstElementChild as HTMLAnchorElement;
    const beforeHtml = link.outerHTML;
    const [leftSpan, rightSpan] = Array.from(link.querySelectorAll("span.nw"));
    const originalTextNodes = [leftSpan!.lastChild!, link.childNodes[1]!, rightSpan!.firstChild!];

    const seg = serializeRichSegment(link, { fixedTextSlots: true });
    expect(seg.textSlots).toHaveLength(1);
    expect(seg.textSlots![0]!.source).toBe("PageLingo Edge package");
    expect(seg.html).toBe(
      '<a data-flt-link-id="0" href="https://pagelingo.invalid/__link/0">'
      + '<code>__FLT_LINK_START_0__</code>'
      + '<span data-flt-text-id="0">PageLingo Edge package</span>'
      + '<code>__FLT_LINK_END_0__</code></a>',
    );

    const translatedHtml = seg.html.replace("PageLingo Edge package", "PageLingo Edge 软件包");
    const record = prepareFixedTextRecord(link, seg.textSlots!, translatedHtml, "zh-Hans");
    expect(applyFixedTextRecord(link, record, "translation", "zh-Hans")).toBe(true);

    // Full intact link text with zero stray spaces and preserved icon-glue spans/nodes.
    expect(link.textContent).toBe("PageLingo Edge 软件包");
    expect(leftSpan!.textContent).toBe("P");
    expect(rightSpan!.textContent).toBe("包");
    expect(leftSpan!.lastChild).toBe(originalTextNodes[0]);
    expect(link.childNodes[1]).toBe(originalTextNodes[1]);
    expect(rightSpan!.firstChild).toBe(originalTextNodes[2]);

    // Switching to bilingual mode joins coalesced members without stray spaces.
    expect(applyFixedTextRecord(link, record, "bilingual", "zh-Hans")).toBe(true);
    expect(link.querySelector(".flt-translation")?.textContent).toBe("PageLingo Edge 软件包");

    // Restoring original recovers every original Text node byte-for-byte.
    clearFixedTextRecord(record);
    expect(link.outerHTML).toBe(beforeHtml);
  });

  it("handles trailing-only icon glue, leading-only icon glue, short 1-2 char translations, and comment-split words", () => {
    // Trailing-only icon glue
    document.body.innerHTML =
      '<a href="/docs">External doc<span style="white-space:nowrap">s<svg></svg></span></a>';
    const trailingLink = document.body.firstElementChild as HTMLAnchorElement;
    const trailingSeg = serializeRichSegment(trailingLink, { fixedTextSlots: true });
    expect(trailingSeg.textSlots).toHaveLength(1);
    expect(trailingSeg.textSlots![0]!.source).toBe("External docs");
    const trailingRec = prepareFixedTextRecord(
      trailingLink,
      trailingSeg.textSlots!,
      trailingSeg.html.replace("External docs", "外部文档"),
      "zh-Hans",
    );
    expect(applyFixedTextRecord(trailingLink, trailingRec, "translation", "zh-Hans")).toBe(true);
    expect(trailingLink.textContent).toBe("外部文档");
    expect(trailingLink.querySelector("span")!.textContent).toBe("档");

    // Very short 1-grapheme translation inside dual icon-glue wrappers
    document.body.innerHTML =
      '<a href="/open"><span style="white-space:nowrap"><svg></svg>O</span>pe<span style="white-space:nowrap">n<svg></svg></span></a>';
    const shortLink = document.body.firstElementChild as HTMLAnchorElement;
    const shortSeg = serializeRichSegment(shortLink, { fixedTextSlots: true });
    const shortRec = prepareFixedTextRecord(
      shortLink,
      shortSeg.textSlots!,
      shortSeg.html.replace("Open", "开"),
      "zh-Hans",
    );
    expect(applyFixedTextRecord(shortLink, shortRec, "translation", "zh-Hans")).toBe(true);
    expect(shortLink.textContent).toBe("开");
    clearFixedTextRecord(shortRec);
    expect(shortLink.textContent).toBe("Open");

    // React/SSR comment-split word inside paragraph
    document.body.innerHTML = "<p>Page<!-- -->Lingo Edge pack<!-- -->age</p>";
    const p = document.body.firstElementChild as HTMLParagraphElement;
    const pBefore = p.innerHTML;
    const pSeg = serializeRichSegment(p, { fixedTextSlots: true });
    expect(pSeg.textSlots).toHaveLength(1);
    expect(pSeg.textSlots![0]!.source).toBe("PageLingo Edge package");
    const pRec = prepareFixedTextRecord(
      p,
      pSeg.textSlots!,
      pSeg.html.replace("PageLingo Edge package", "PageLingo Edge 软件包"),
      "zh-Hans",
    );
    expect(applyFixedTextRecord(p, pRec, "translation", "zh-Hans")).toBe(true);
    expect(p.textContent).toBe("PageLingo Edge 软件包");
    clearFixedTextRecord(pRec);
    expect(p.innerHTML).toBe(pBefore);
  });

  it("skips redundant bilingual copy when a coalesced link translates identically and rejects mid-flight site edits", () => {
    document.body.innerHTML =
      '<a href="/ci"><span style="white-space:nowrap"><svg></svg>P</span>ageLingo C<span style="white-space:nowrap">I<svg></svg></span></a>';
    const link = document.body.firstElementChild as HTMLAnchorElement;
    const seg = serializeRichSegment(link, { fixedTextSlots: true });
    expect(seg.textSlots).toHaveLength(1);
    const unchangedRec = prepareFixedTextRecord(link, seg.textSlots!, seg.html, "zh-Hans");
    expect(applyFixedTextRecord(link, unchangedRec, "bilingual", "zh-Hans")).toBe(true);
    expect(link.querySelector(".flt-translation")).toBeNull();

    // Website mutates the trailing icon-glue node before apply -> record must safely reject.
    const changedRec = prepareFixedTextRecord(
      link,
      seg.textSlots!,
      seg.html.replace("PageLingo CI", "PageLingo 持续集成"),
      "zh-Hans",
    );
    link.querySelectorAll("span")[1]!.firstChild!.textContent = "X";
    expect(applyFixedTextRecord(link, changedRec, "translation", "zh-Hans")).toBe(false);
    expect(link.textContent).toBe("PageLingo CX");
  });

  it("promotes intra-word split sibling spans inside non-prose <div> containers in both sync and async collectors", async () => {
    document.body.innerHTML =
      '<div id="split-div"><span>P</span><span>ageLingo Edge packag</span><span>e</span></div>'
      + '<div id="digit-div"><span style="white-space:nowrap"><svg></svg>3</span><span>D model</span></div>'
      + '<div id="dot-div"><span>Next</span><span>.</span><span>js</span></div>';

    const syncRoots = collectTranslationRoots(document.body, { preserveInlineContext: true }) as HTMLElement[];
    const asyncRoots = await collectTranslationRootsAsync(document.body, { preserveInlineContext: true }) as HTMLElement[];
    expect(syncRoots.map((el) => el.id)).toEqual(["split-div", "digit-div", "dot-div"]);
    expect(asyncRoots.map((el) => el.id)).toEqual(["split-div", "digit-div", "dot-div"]);

    const splitDiv = document.getElementById("split-div") as HTMLElement;
    const seg = serializeRichSegment(splitDiv, { fixedTextSlots: true });
    expect(seg.textSlots).toHaveLength(1);
    expect(seg.textSlots![0]!.source).toBe("PageLingo Edge package");

    const digitDiv = document.getElementById("digit-div") as HTMLElement;
    const digitSeg = serializeRichSegment(digitDiv, { fixedTextSlots: true });
    expect(digitSeg.textSlots).toHaveLength(1);
    expect(digitSeg.textSlots![0]!.source).toBe("3D model");

    const dotDiv = document.getElementById("dot-div") as HTMLElement;
    const dotSeg = serializeRichSegment(dotDiv, { fixedTextSlots: true });
    expect(dotSeg.textSlots).toHaveLength(1);
    expect(dotSeg.textSlots![0]!.source).toBe("Next.js");
  });

  it("coalesces fixed digit/connector fragments glued mid-token while keeping sentence punctuation and bullets separate", () => {
    // Leading digit icon-glue: 3 + D model
    document.body.innerHTML =
      '<a href="/3d"><span style="white-space:nowrap"><svg></svg>3</span>D model</a>';
    const link3d = document.body.firstElementChild as HTMLAnchorElement;
    const before3d = link3d.outerHTML;
    const seg3d = serializeRichSegment(link3d, { fixedTextSlots: true });
    expect(seg3d.textSlots).toHaveLength(1);
    expect(seg3d.textSlots![0]!.source).toBe("3D model");
    expect(seg3d.html).not.toContain("data-flt-fixed-id");
    const rec3d = prepareFixedTextRecord(link3d, seg3d.textSlots!, seg3d.html.replace("3D model", "3D 模型"), "zh-Hans");
    expect(applyFixedTextRecord(link3d, rec3d, "translation", "zh-Hans")).toBe(true);
    expect(link3d.textContent).toBe("3D 模型");
    expect(link3d.querySelector("span")!.textContent).toBe("3");
    clearFixedTextRecord(rec3d);
    expect(link3d.outerHTML).toBe(before3d);

    // Leading percentage digit icon-glue: 1 + 00% offline
    document.body.innerHTML =
      '<a href="/off"><span style="white-space:nowrap"><svg></svg>1</span>00% offline</a>';
    const link100 = document.body.firstElementChild as HTMLAnchorElement;
    const seg100 = serializeRichSegment(link100, { fixedTextSlots: true });
    expect(seg100.textSlots).toHaveLength(1);
    expect(seg100.textSlots![0]!.source).toBe("100% offline");

    // Trailing version digit icon-glue: PageLingo 1.3. + 0 and ES202 + 6
    document.body.innerHTML =
      '<a href="/v">PageLingo 1.3.<span style="white-space:nowrap">0<svg></svg></span></a>';
    const linkVer = document.body.firstElementChild as HTMLAnchorElement;
    const segVer = serializeRichSegment(linkVer, { fixedTextSlots: true });
    expect(segVer.textSlots).toHaveLength(1);
    expect(segVer.textSlots![0]!.source).toBe("PageLingo 1.3.0");

    document.body.innerHTML =
      '<a href="/es">ES202<span style="white-space:nowrap">6<svg></svg></span></a>';
    const linkEs = document.body.firstElementChild as HTMLAnchorElement;
    const segEs = serializeRichSegment(linkEs, { fixedTextSlots: true });
    expect(segEs.textSlots).toHaveLength(1);
    expect(segEs.textSlots![0]!.source).toBe("ES2026");

    // Contraction & dotted product name bridged across fixed connector span
    document.body.innerHTML = "<p>don<span>'</span>t worry</p>";
    const pContraction = document.body.firstElementChild as HTMLElement;
    const beforeContraction = pContraction.innerHTML;
    const segContraction = serializeRichSegment(pContraction, { fixedTextSlots: true });
    expect(segContraction.textSlots).toHaveLength(1);
    expect(segContraction.textSlots![0]!.source).toBe("don't worry");
    const recContraction = prepareFixedTextRecord(
      pContraction,
      segContraction.textSlots!,
      segContraction.html.replace("don't worry", "别担心"),
      "zh-Hans",
    );
    expect(applyFixedTextRecord(pContraction, recContraction, "translation", "zh-Hans")).toBe(true);
    expect(pContraction.textContent).toBe("别担心");
    clearFixedTextRecord(recContraction);
    expect(pContraction.innerHTML).toBe(beforeContraction);

    // Negative guards: trailing sentence period with space after, end-of-sentence period, leading bullet, pure numbers
    document.body.innerHTML = "<p><span>Hello</span><span>.</span> <span>World</span></p>";
    const pPeriodSpace = document.body.firstElementChild as HTMLElement;
    const segPeriodSpace = serializeRichSegment(pPeriodSpace, { fixedTextSlots: true });
    expect(segPeriodSpace.textSlots).toHaveLength(2);
    expect(segPeriodSpace.textSlots!.map((s) => s.source)).toEqual(["Hello", "World"]);
    expect(segPeriodSpace.html).toContain('<span data-flt-fixed="true">.</span>');
    expect(segPeriodSpace.html).not.toContain("data-flt-fixed-id");

    document.body.innerHTML = "<p><span>Hello</span><span>.</span></p>";
    const segTrailingPeriod = serializeRichSegment(document.body.firstElementChild as HTMLElement, { fixedTextSlots: true });
    expect(segTrailingPeriod.textSlots).toHaveLength(1);
    expect(segTrailingPeriod.textSlots![0]!.source).toBe("Hello");
    expect(segTrailingPeriod.html).toContain('<span data-flt-fixed="true">.</span>');
    expect(segTrailingPeriod.html).not.toContain("data-flt-fixed-id");

    document.body.innerHTML = "<p><span>-</span><span>Item</span></p>";
    const segLeadingBullet = serializeRichSegment(document.body.firstElementChild as HTMLElement, { fixedTextSlots: true });
    expect(segLeadingBullet.textSlots).toHaveLength(1);
    expect(segLeadingBullet.textSlots![0]!.source).toBe("Item");
    expect(segLeadingBullet.html).toContain('<span data-flt-fixed="true">-</span>');
    expect(segLeadingBullet.html).not.toContain("data-flt-fixed-id");

    document.body.innerHTML = "<p><span>1</span><span>23</span></p>";
    const segPureNums = serializeRichSegment(document.body.firstElementChild as HTMLElement, { fixedTextSlots: true });
    expect(segPureNums.textSlots).toHaveLength(0);
    expect(segPureNums.html).not.toContain("data-flt-fixed-id");
  });

  it("coalesces <wbr> and zero-width format splits cleanly while preserving ZWNJ/ZWJ and original DOM nodes", () => {
    // <wbr> inside direct text and nested spans
    document.body.innerHTML = "<p>Page<wbr>Lingo is fast.</p>";
    const pWbr = document.body.firstElementChild as HTMLElement;
    const beforeWbr = pWbr.innerHTML;
    const segWbr = serializeRichSegment(pWbr, { fixedTextSlots: true });
    expect(segWbr.textSlots).toHaveLength(1);
    expect(segWbr.html).toBe('<span data-flt-text-id="0">PageLingo is fast.</span>');
    const recWbr = prepareFixedTextRecord(pWbr, segWbr.textSlots!, segWbr.html.replace("PageLingo is fast.", "PageLingo 很快。"), "zh-Hans");
    expect(applyFixedTextRecord(pWbr, recWbr, "translation", "zh-Hans")).toBe(true);
    expect(pWbr.textContent).toBe("PageLingo 很快。");
    expect(pWbr.querySelector("wbr")).not.toBeNull();
    clearFixedTextRecord(recWbr);
    expect(pWbr.innerHTML).toBe(beforeWbr);

    // Multiple <wbr> inside wrapper tail + sibling boundary
    document.body.innerHTML = "<p><span>Page<wbr></span><wbr><span>Lingo</span></p>";
    const segMultiWbr = serializeRichSegment(document.body.firstElementChild as HTMLElement, { fixedTextSlots: true });
    expect(segMultiWbr.textSlots).toHaveLength(1);
    expect(segMultiWbr.html).not.toContain("<wbr>");
    expect(segMultiWbr.html).toContain("PageLingo");

    // Soft hyphen (\u00AD), ZWSP (\u200B), and Word Joiner (\u2060)
    document.body.innerHTML = "<p>Page\u00ADLingo</p>";
    const pShy = document.body.firstElementChild as HTMLElement;
    const segShy = serializeRichSegment(pShy, { fixedTextSlots: true });
    expect(segShy.html).toBe('<span data-flt-text-id="0">PageLingo</span>');
    // Unchanged brand in bilingual mode must NOT duplicate because of stripped \u00AD
    const recShy = prepareFixedTextRecord(pShy, segShy.textSlots!, segShy.html, "zh-Hans");
    expect(applyFixedTextRecord(pShy, recShy, "bilingual", "zh-Hans")).toBe(true);
    expect(pShy.nextElementSibling).toBeNull();

    document.body.innerHTML = "<p><span>Page</span>&#8288;<span>Lingo</span></p>";
    const segWj = serializeRichSegment(document.body.firstElementChild as HTMLElement, { fixedTextSlots: true });
    expect(segWj.textSlots).toHaveLength(1);
    expect(segWj.html).toBe('<span><span data-flt-text-id="0">PageLingo</span></span>');

    // Preserve semantically meaningful ZWNJ (\u200C) and ZWJ (\u200D)
    expect(stripZeroWidthFormatChars("Page\u00AD\u200B\u2060\uFEFFLingo")).toBe("PageLingo");
    expect(stripZeroWidthFormatChars("می\u200Cخواهم 👨‍👩‍👧‍👦")).toBe("می\u200Cخواهم 👨‍👩‍👧‍👦");

    // Zero-width-clean file path links and shortcut labels
    document.body.innerHTML = '<a href="https://example.com/repo/src/index.ts">src/\u200Bindex.ts</a>';
    expect(isProtectedFilePathLink(document.body.firstElementChild as HTMLAnchorElement)).toBe(true);
    expect(isStandaloneShortcutLabel("\u200BQ")).toBe(true);
  });

  it("allows outer icon-side padding/margin on icon-glue spans while rejecting join-edge spacing and spaced flex/grid containers", () => {
    document.body.innerHTML =
      '<a href="/pad">'
      + '<span style="white-space:nowrap; padding-left: 4px"><svg></svg>P</span>'
      + 'ageLingo Edge packag'
      + '<span style="white-space:nowrap; margin-right: 4px">e<svg></svg></span>'
      + "</a>";
    const padLink = document.body.firstElementChild as HTMLAnchorElement;
    const padSeg = serializeRichSegment(padLink, { fixedTextSlots: true });
    expect(padSeg.textSlots).toHaveLength(1);
    expect(padSeg.textSlots![0]!.source).toBe("PageLingo Edge package");

    // 1-letter icon-glue CamelCase / CJK brands coalesce even when right starts uppercase/non-cased
    document.body.innerHTML =
      '<a href="/iphone"><span style="white-space:nowrap"><svg></svg>i</span>Phone</a>';
    const iphoneSeg = serializeRichSegment(document.body.firstElementChild as HTMLAnchorElement, { fixedTextSlots: true });
    expect(iphoneSeg.textSlots).toHaveLength(1);
    expect(iphoneSeg.textSlots![0]!.source).toBe("iPhone");

    // Spaced flex/grid containers must NOT coalesce or promote even lowercase-continuing sibling spans
    const spacedContainers = [
      '<div style="display: flex; gap: 8px"><span>ho</span><span>me</span></div>',
      '<div style="display: flex; flex-direction: column"><span>ho</span><span>me</span></div>',
      '<div style="display: flex; flex-direction: row-reverse"><span>ho</span><span>me</span></div>',
      '<div style="display: flex; justify-content: space-between"><span>ho</span><span>me</span></div>',
      '<div style="display: grid"><span>ho</span><span>me</span></div>',
    ];
    for (const html of spacedContainers) {
      document.body.innerHTML = html;
      const container = document.body.firstElementChild as HTMLElement;
      const roots = collectTranslationRoots(document.body, { preserveInlineContext: true }) as HTMLElement[];
      expect(roots, html).toHaveLength(2);
      expect(roots.every((r) => r.tagName === "SPAN"), html).toBe(true);
      const seg = serializeRichSegment(container, { fixedTextSlots: true });
      expect(seg.textSlots, html).toHaveLength(2);
    }

    // Separate adjacent UI labels or counter badges without DOM whitespace stay separate
    document.body.innerHTML = '<div><span>Read more</span><span>Next page</span></div>';
    expect(collectTranslationRoots(document.body, { preserveInlineContext: true })).toHaveLength(2);
    expect(serializeRichSegment(document.body.firstElementChild as HTMLElement, { fixedTextSlots: true }).textSlots).toHaveLength(2);

    document.body.innerHTML = '<div><span>5</span><span>Comments</span></div>';
    const counterRoots = collectTranslationRoots(document.body, { preserveInlineContext: true }) as HTMLElement[];
    expect(counterRoots).toHaveLength(1);
    expect(counterRoots[0]!.tagName).toBe("SPAN");
    expect(counterRoots[0]!.textContent).toBe("Comments");
  });

  it("never coalesces across styled spans, semantic tags, separate links, whitespace, join-edge spacing, or intervening icons/atoms", () => {
    const cases: Array<[string, number]> = [
      ['<p><span style="color: rgb(220, 38, 38)">Re</span>act</p>', 2],
      ['<p><span style="background-color: rgb(254, 240, 138)">He</span>llo</p>', 2],
      ['<p><span style="padding-left: 4px; padding-right: 4px">NEW</span>Feature</p>', 2],
      ['<p><span style="padding-right: 4px">NEW</span>Feature</p>', 2],
      ['<p>Foo<span style="margin-left: 4px">Bar</span></p>', 2],
      ["<p><strong>Pro</strong>ject</p>", 2],
      ['<p><a href="/1">Foo</a><a href="/2">Bar</a></p>', 2],
      ["<p><span>Foo</span><svg></svg><span>Bar</span></p>", 2],
      ["<p><span>Foo</span><code>x</code><span>Bar</span></p>", 2],
      ["<p><span>Hello </span><span>world</span></p>", 2],
      ["<p><span>Read more</span><span>Next page</span></p>", 2],
    ];
    for (const [html, expectedSlots] of cases) {
      document.body.innerHTML = html;
      const root = document.body.firstElementChild as HTMLElement;
      const seg = serializeRichSegment(root, { fixedTextSlots: true });
      expect(seg.textSlots, html).toHaveLength(expectedSlots);
    }
  });
});

describe("Bergamot term-guard link & opaque sentinel boundary handling", () => {
  it("counts and detects damage for protected brand names directly adjacent to link boundary sentinels", () => {
    const source =
      '<a data-flt-link-id="0" href="https://pagelingo.invalid/__link/0">'
      + '<code>__FLT_LINK_START_0__</code>'
      + '<span data-flt-text-id="0"><span data-flt-term-id="0">PageLingo</span> CI</span>'
      + '<code>__FLT_LINK_END_0__</code></a>';
    const plan = planTermGuard(source);
    expect(plan).not.toBeNull();
    expect(plan!.expected.get("PageLingo")).toBe(1);

    const transliterated =
      '<a data-flt-link-id="0" href="https://pagelingo.invalid/__link/0">'
      + '<code>__FLT_LINK_START_0__</code>'
      + '<span data-flt-text-id="0">佩吉林戈 CI</span>'
      + '<code></code></a>';
    expect(Array.from(damagedTerms(plan!, transliterated))).toEqual(["PageLingo"]);

    const preserved =
      '<a data-flt-link-id="0" href="https://pagelingo.invalid/__link/0">'
      + '<code>__FLT_LINK_START_0__</code>'
      + '<span data-flt-text-id="0">PageLingo CI</span>'
      + '<code>__FLT_LINK_END_0__</code></a>';
    expect(Array.from(damagedTerms(plan!, preserved))).toEqual([]);
  });

  it("handles __FLT_OPAQUE__ sentinels in onlyProtectedTerms and standalone links in directBergamotResult", () => {
    const brandWithOpaque =
      '<span data-flt-text-id="0"><span data-flt-term-id="0">GitHub</span> </span><code>__FLT_OPAQUE_0__</code>';
    expect(onlyProtectedTerms(brandWithOpaque)).toBe(true);
    expect(directBergamotResult(brandWithOpaque, "en", "zh-Hans")).toBe(brandWithOpaque);

    const standaloneCamelLink =
      '<a data-flt-link-id="0" href="https://pagelingo.invalid/__link/0">'
      + '<code>__FLT_LINK_START_0__</code>'
      + '<span data-flt-text-id="0">OpenRouter</span>'
      + '<code>__FLT_LINK_END_0__</code></a>';
    expect(directBergamotResult(standaloneCamelLink, "en", "zh-Hans")).toBe(standaloneCamelLink);

    const standaloneLabelLink =
      '<a data-flt-link-id="0" href="https://pagelingo.invalid/__link/0">'
      + '<code>__FLT_LINK_START_0__</code>'
      + '<span data-flt-text-id="0">Neither</span>'
      + '<code>__FLT_LINK_END_0__</code></a>';
    expect(directBergamotResult(standaloneLabelLink, "en", "zh-Hans")).toBe(
      standaloneLabelLink.replace("Neither", "两者都不"),
    );

    // Multi-word prose link still reaches Bergamot normally
    const proseLink =
      '<a data-flt-link-id="0" href="https://pagelingo.invalid/__link/0">'
      + '<code>__FLT_LINK_START_0__</code>'
      + '<span data-flt-text-id="0">OpenRouter documentation</span>'
      + '<code>__FLT_LINK_END_0__</code></a>';
    expect(directBergamotResult(proseLink, "en", "zh-Hans")).toBeUndefined();
  });
});
