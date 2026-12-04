import { describe, expect, it, vi } from "vitest";
import { BergamotClient, type BergamotSessionLike } from "../src/providers/bergamot/bergamot-client";
import type { TranslationRoute } from "../src/providers/bergamot/model-manifest";
import {
  damagedTerms,
  directBergamotResult,
  onlyProtectedTerms,
  onlyTargetHan,
  planHanGuard,
  planTermGuard,
  protectOnly,
  restoreHanGuard,
  shouldGuardEmbeddedHan,
  unwrapSyntheticTermSpans,
  wrapHanAsOpaqueTerms,
} from "../src/providers/bergamot/term-guard";
import { restoreTerminologyHtml } from "../src/core/rich-segment";

const EN_ZH_ROUTE: TranslationRoute = {
  key: "en->zh-Hans",
  kind: "direct",
  sourceLanguage: "en",
  targetLanguage: "zh-Hans",
  models: [],
};

const JA_ZH_ROUTE: TranslationRoute = {
  key: "ja->en|en->zh-Hans",
  kind: "pivot",
  sourceLanguage: "ja",
  targetLanguage: "zh-Hans",
  models: [],
};

function createFakeSession(translate: (htmls: string[]) => string[]): BergamotSessionLike & { calls: string[][] } {
  const calls: string[][] = [];
  return {
    calls,
    initialized: true,
    activeRequestCount: 0,
    async translateHtmlBatch(htmls: string[]) {
      calls.push([...htmls]);
      return translate(htmls);
    },
    performanceStats: () => ({ inferenceCount: calls.length, inferenceMilliseconds: 0, translatedInputs: 0 }),
    resetPerformanceStats: vi.fn(),
    terminate: vi.fn(),
  };
}

describe("Bergamot term guard and standalone labels", () => {
  it("translates known-broken standalone en->zh labels while leaving sentences and polysemous words to the model", () => {
    expect(directBergamotResult(`<span data-flt-text-id="0">Neither</span>`, "en", "zh-Hans"))
      .toBe(`<span data-flt-text-id="0">两者都不</span>`);
    expect(directBergamotResult(`<b><span data-flt-text-id="0"> Neither </span></b>`, "en", "zh-Hant"))
      .toBe(`<b><span data-flt-text-id="0"> 兩者都不 </span></b>`);
    expect(directBergamotResult(`<span data-flt-text-id="0">Nevermind</span>`, "en", "zh-Hans"))
      .toBe(`<span data-flt-text-id="0">算了</span>`);
    expect(directBergamotResult(`<span data-flt-text-id="0">Neither option works.</span>`, "en", "zh-Hans"))
      .toBeUndefined();
    expect(directBergamotResult(`<span data-flt-text-id="0">Load</span>`, "en", "zh-Hans"))
      .toBeUndefined();
    expect(directBergamotResult(`<span data-flt-text-id="0">Neither</span>`, "fr", "zh-Hans"))
      .toBeUndefined();
  });

  it("preserves lone CamelCase names and segments containing only protected terms", () => {
    expect(directBergamotResult(`<span data-flt-text-id="0">PageLingo</span>`, "en", "zh-Hans"))
      .toBe(`<span data-flt-text-id="0">PageLingo</span>`);
    expect(directBergamotResult(`<span data-flt-text-id="0">OpenRouter</span>`, "en", "zh-Hans"))
      .toBe(`<span data-flt-text-id="0">OpenRouter</span>`);
    expect(directBergamotResult(`<span data-flt-text-id="0"><span data-flt-term-id="0">PageLingo</span></span>`, "en", "zh-Hans"))
      .toBe(`<span data-flt-text-id="0"><span data-flt-term-id="0">PageLingo</span></span>`);
    expect(onlyProtectedTerms(
      `<a data-flt-link-id="0" href="https://pagelingo.invalid/__link/0"><code>__FLT_LINK_START_0__</code><span data-flt-text-id="0"><span data-flt-term-id="0">PageLingo</span></span><code>__FLT_LINK_END_0__</code></a>`,
    )).toBe(true);
    expect(onlyProtectedTerms(
      `<span data-flt-text-id="0"><span data-flt-term-id="0">PageLingo</span> translates webpages</span>`,
    )).toBe(false);
  });

  it("unwraps protection spans for verify-first translation and re-protects only damaged terms", () => {
    const source = `<span data-flt-text-id="0">Runs in <span data-flt-term-id="0">Firefox</span> with <span data-flt-term-id="1">Bergamot</span> WASM and <span data-flt-term-id="2">PageLingo</span>.</span>`;
    const plan = planTermGuard(source)!;
    expect(plan.unprotected).toBe(`<span data-flt-text-id="0">Runs in Firefox with Bergamot WASM and PageLingo.</span>`);
    expect(plan.expected.get("Firefox")).toBe(1);
    expect(plan.expected.get("Bergamot")).toBe(1);
    expect(plan.expected.get("PageLingo")).toBe(1);

    const undamaged = damagedTerms(plan, `<span data-flt-text-id="0">在 Firefox 中使用 Bergamot WASM 和 PageLingo 运行。</span>`);
    expect(undamaged.size).toBe(0);

    const broken = damagedTerms(plan, `<span data-flt-text-id="0">在 Firefox 中使用 Bergatot WASM 和 佩吉林戈 运行。</span>`);
    expect([...broken].sort()).toEqual(["Bergamot", "PageLingo"]);

    expect(protectOnly(source, broken)).toBe(
      `<span data-flt-text-id="0">Runs in Firefox with <span data-flt-term-id="1">Bergamot</span> WASM and <span data-flt-term-id="2">PageLingo</span>.</span>`,
    );
  });

  it("restores Latin spacing and preserves soft-aligned neighbours without breaking duplicate collapse", () => {
    const glued = restoreTerminologyHtml(
      document,
      `采用<span data-flt-term-id="0">Bergamot</span>WASM 和 Mozilla<span data-flt-term-id="1">Marian</span>模型`,
      ["Bergamot", "Marian"],
    );
    expect(glued).toBe("采用Bergamot WASM 和 Mozilla Marian模型");

    const pulled = restoreTerminologyHtml(
      document,
      `Microsoft <span data-flt-term-id="0">Translator、Google Cloud</span> Translation`,
      ["Google Cloud"],
    );
    expect(pulled).toBe("Microsoft Translator、Google Cloud Translation");

    const duplicated = restoreTerminologyHtml(
      document,
      `<span data-flt-term-id="0">ClaudeGPT克劳德</span>和<span data-flt-term-id="1">GPT</span>模型`,
      ["Claude", "GPT"],
    );
    expect(duplicated).toBe("Claude和GPT模型");
  });

  it("short-circuits Han-only segments for non-CJK -> Chinese while never blocking ja/ko/zh sources", () => {
    expect(shouldGuardEmbeddedHan("en", "zh-Hans")).toBe(true);
    expect(shouldGuardEmbeddedHan("fr", "zh-Hant")).toBe(true);
    expect(shouldGuardEmbeddedHan("ja", "zh-Hans")).toBe(false);
    expect(shouldGuardEmbeddedHan("ko", "zh-Hans")).toBe(false);
    expect(shouldGuardEmbeddedHan("zh-Hans", "en")).toBe(false);

    expect(onlyTargetHan(`<span data-flt-text-id="0">林思远</span>`, "en", "zh-Hans")).toBe(true);
    expect(directBergamotResult(`<span data-flt-text-id="0">林思远</span>`, "en", "zh-Hans"))
      .toBe(`<span data-flt-text-id="0">林思远</span>`);
    expect(directBergamotResult(`<span data-flt-text-id="0">2026年12月4日</span>`, "en", "zh-Hans"))
      .toBe(`<span data-flt-text-id="0">2026年12月4日</span>`);
    expect(directBergamotResult(
      `<span data-flt-text-id="0">林思远 · <span data-flt-term-id="0">GitHub</span></span>`,
      "en",
      "zh-Hans",
    )).toBe(`<span data-flt-text-id="0">林思远 · <span data-flt-term-id="0">GitHub</span></span>`);

    expect(directBergamotResult(`<span data-flt-text-id="0">Hey 林思远</span>`, "en", "zh-Hans")).toBeUndefined();
    expect(directBergamotResult(`<span data-flt-text-id="0">東京</span>`, "ja", "zh-Hans")).toBeUndefined();
    expect(directBergamotResult(
      `<a href="https://example.com/中文"><span data-flt-text-id="0">Hello</span></a>`,
      "en",
      "zh-Hans",
    )).toBeUndefined();
  });

  it("masks embedded Han runs in text nodes only, avoids prefix collisions, and strictly verifies restoration", () => {
    const source = `<span data-flt-text-id="0">Hey </span><strong><span data-flt-text-id="1">林思远</span></strong>`
      + `<span data-flt-text-id="2">, check <a href="https://example.com/中文">陈语晨</a> and <code>内部码</code> (说明：测试) with QxHan.</span>`;
    const plan = planHanGuard(source, "en", "zh-Hans")!;
    expect(plan).not.toBeNull();
    expect(plan.prefix).not.toBe("QxHan");
    expect(plan.maskedHtml).toContain(`href="https://example.com/中文"`);
    expect(plan.maskedHtml).toContain(`<code>内部码</code>`);
    expect(plan.entries.map((entry) => entry.han)).toEqual(["林思远", "陈语晨", "说明：测试"]);

    const translated = plan.maskedHtml
      .replace("Hey ", "嘿 ")
      .replace(", check ", ", 查看 ")
      .replace(" and ", " 和 ")
      .replace(" with ", " 使用 ");
    const restored = restoreHanGuard(plan, translated);
    expect(restored).toBe(
      `<span data-flt-text-id="0">嘿 </span><strong><span data-flt-text-id="1">林思远</span></strong>`
      + `<span data-flt-text-id="2">, 查看 <a href="https://example.com/中文">陈语晨</a> 和 <code>内部码</code> (说明：测试) 使用 QxHan.</span>`,
    );

    // Missing or stray tokens must fail verification so placeholders never leak.
    expect(restoreHanGuard(plan, translated.replace(plan.entries[1]!.token, ""))).toBeNull();
    expect(restoreHanGuard(plan, `${translated}${plan.prefix}99z`)).toBeNull();
  });

  it("preserves embedded Chinese names in BergamotClient with template cache reuse and deterministic fallback", async () => {
    const session = createFakeSession((htmls) => htmls.map((html) =>
      html
        .replace("Hey ", "嘿 ")
        .replace(", what should we build today?", ", 今天我们该建什么?"),
    ));
    const client = new BergamotClient({ idleTimeoutMs: 0, sessionFactory: () => session });

    const out = await client.translateHtmlBatch(
      [
        `<span data-flt-text-id="0">Hey 林思远, what should we build today?</span>`,
        `<span data-flt-text-id="0">Hey 陈语晨, what should we build today?</span>`,
      ],
      EN_ZH_ROUTE,
    );
    expect(out).toEqual([
      `<span data-flt-text-id="0">嘿 林思远, 今天我们该建什么?</span>`,
      `<span data-flt-text-id="0">嘿 陈语晨, 今天我们该建什么?</span>`,
    ]);
    // Both greetings masked to the exact same placeholder template -> one single inference call.
    expect(session.calls).toHaveLength(1);
    expect(session.calls[0]).toEqual([`<span data-flt-text-id="0">Hey QxHan0z, what should we build today?</span>`]);

    // Fallback path: if the model drops a placeholder token, BergamotClient retries with opaque <code>
    // markers and strips only synthetic term spans while preserving caller-owned term spans.
    const flakySession = createFakeSession((htmls) => htmls.map((html) => {
      if (html.includes("QxHan0z")) return html.replace("QxHan0z", "").replace("Welcome ", "欢迎 ");
      // Opaque <code> markers come back empty from Bergamot WASM and are restored by repairBergamotFixedHtml.
      return html
        .replace(/<code data-flt-term-id="(\d+)">[^<]*<\/code>/g, `<code data-flt-term-id="$1"></code>`)
        .replace("Welcome ", "欢迎 ");
    }));
    const fallbackClient = new BergamotClient({ idleTimeoutMs: 0, sessionFactory: () => flakySession });
    const fallbackInput = `<span data-flt-text-id="0">Welcome 周明轩 to <span data-flt-term-id="0">GitHub</span>!</span>`;
    const [fallbackOut] = await fallbackClient.translateHtmlBatch([fallbackInput], EN_ZH_ROUTE);
    expect(fallbackOut).toBe(`<span data-flt-text-id="0">欢迎 周明轩 to GitHub!</span>`);
    expect(fallbackOut).not.toContain("QxHan");
    expect(fallbackOut).not.toContain("data-flt-term-id");

    // Verify wrapHanAsOpaqueTerms + unwrapSyntheticTermSpans preserve caller term spans untouched.
    const wrapped = wrapHanAsOpaqueTerms(fallbackInput)!;
    expect(wrapped.syntheticIds).toEqual(new Set(["1"]));
    expect(unwrapSyntheticTermSpans(wrapped.html, wrapped.syntheticIds)).toBe(fallbackInput);

    // Japanese -> Chinese must not mask Kanji.
    const jaSession = createFakeSession((htmls) => htmls.map((html) => html.replace("手紙", "信")));
    const jaClient = new BergamotClient({ idleTimeoutMs: 0, sessionFactory: () => jaSession });
    const [jaOut] = await jaClient.translateHtmlBatch([`<span data-flt-text-id="0">手紙を読む</span>`], JA_ZH_ROUTE);
    expect(jaSession.calls[0]).toEqual([`<span data-flt-text-id="0">手紙を読む</span>`]);
    expect(jaOut).toBe(`<span data-flt-text-id="0">信を読む</span>`);
  });
});
