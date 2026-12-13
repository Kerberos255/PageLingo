import { afterEach, describe, expect, it } from "vitest";
import { serializeRichSegment } from "../src/core/rich-segment";
import {
  applyFixedTextRecord,
  clearFixedTextRecord,
  prepareFixedTextRecord,
} from "../src/core/fixed-text-render";
import { damagedTerms, planTermGuard } from "../src/providers/bergamot/term-guard";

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

  it("never coalesces across styled spans, semantic tags, separate links, whitespace, or intervening icons/atoms", () => {
    const cases: Array<[string, number]> = [
      ['<p><span style="color: rgb(220, 38, 38)">Re</span>act</p>', 2],
      ['<p><span style="background-color: rgb(254, 240, 138)">He</span>llo</p>', 2],
      ['<p><span style="padding-left: 4px; padding-right: 4px">NEW</span>Feature</p>', 2],
      ["<p><strong>Pro</strong>ject</p>", 2],
      ['<p><a href="/1">Foo</a><a href="/2">Bar</a></p>', 2],
      ["<p><span>Foo</span><svg></svg><span>Bar</span></p>", 2],
      ["<p><span>Foo</span><code>x</code><span>Bar</span></p>", 2],
      ["<p><span>Hello </span><span>world</span></p>", 2],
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
});
