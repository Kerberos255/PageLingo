// @vitest-environment jsdom
import { deflateRawSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import {
  BUILTIN_DOMAIN_GLOSSARIES,
  domainGlossaryEntryCount,
  domainGlossaryToEntries,
  normalizeEnabledBuiltinDomains,
} from "../src/shared/glossary-domains";
import {
  exportGlossaryAsCsv,
  exportGlossaryAsTxt,
  importGlossaryFile,
  mergeGlossaryEntries,
  parseDelimitedRows,
  parseTxtGlossary,
  parseXlsxGlossary,
} from "../src/shared/glossary-import";
import {
  applyTerminologyCorrectionsHtml,
  parseTerminology,
  protectTerminologyHtml,
  restoreTerminologyHtml,
  terminologyForText,
} from "../src/core/rich-segment";
import type { GlossaryCollection } from "../src/shared/settings";

/** Build a valid minimal ZIP archive (STORED or DEFLATE) for real .xlsx parsing tests. */
function buildZipArchive(entries: ReadonlyArray<{ name: string; content: string; compress?: boolean }>): ArrayBuffer {
  const crcTable = new Uint32Array(256);
  for (let i = 0; i < 256; i += 1) {
    let c = i;
    for (let j = 0; j < 8; j += 1) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
    crcTable[i] = c >>> 0;
  }
  const crc32 = (buf: Uint8Array): number => {
    let c = 0xffffffff;
    for (let i = 0; i < buf.length; i += 1) c = crcTable[(c ^ buf[i]!) & 0xff]! ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  };

  const encoder = new TextEncoder();
  const localParts: Uint8Array[] = [];
  const centralParts: Uint8Array[] = [];
  let offset = 0;

  for (const entry of entries) {
    const nameBytes = encoder.encode(entry.name);
    const rawBytes = encoder.encode(entry.content);
    const method = entry.compress ? 8 : 0;
    const dataBytes = entry.compress ? new Uint8Array(deflateRawSync(rawBytes)) : rawBytes;
    const checksum = crc32(rawBytes);

    const localHeader = new ArrayBuffer(30);
    const lv = new DataView(localHeader);
    lv.setUint32(0, 0x04034b50, true);
    lv.setUint16(4, 20, true);
    lv.setUint16(6, 0x0800, true);
    lv.setUint16(8, method, true);
    lv.setUint32(14, checksum, true);
    lv.setUint32(18, dataBytes.length, true);
    lv.setUint32(22, rawBytes.length, true);
    lv.setUint16(26, nameBytes.length, true);

    localParts.push(new Uint8Array(localHeader), nameBytes, dataBytes);

    const centralHeader = new ArrayBuffer(46);
    const cv = new DataView(centralHeader);
    cv.setUint32(0, 0x02014b50, true);
    cv.setUint16(4, 20, true);
    cv.setUint16(6, 20, true);
    cv.setUint16(8, 0x0800, true);
    cv.setUint16(10, method, true);
    cv.setUint32(16, checksum, true);
    cv.setUint32(20, dataBytes.length, true);
    cv.setUint32(24, rawBytes.length, true);
    cv.setUint16(28, nameBytes.length, true);
    cv.setUint32(42, offset, true);

    centralParts.push(new Uint8Array(centralHeader), nameBytes);
    offset += 30 + nameBytes.length + dataBytes.length;
  }

  const centralSize = centralParts.reduce((sum, part) => sum + part.length, 0);
  const eocd = new ArrayBuffer(22);
  const ev = new DataView(eocd);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(8, entries.length, true);
  ev.setUint16(10, entries.length, true);
  ev.setUint32(12, centralSize, true);
  ev.setUint32(16, offset, true);

  const allParts = [...localParts, ...centralParts, new Uint8Array(eocd)];
  const totalBytes = allParts.reduce((sum, part) => sum + part.length, 0);
  const out = new Uint8Array(totalBytes);
  let cursor = 0;
  for (const part of allParts) {
    out.set(part, cursor);
    cursor += part.length;
  }
  return out.buffer;
}

describe("built-in domain glossaries", () => {
  it("exposes all 5 curated opt-in domain packs and normalizes enabled IDs", () => {
    expect(BUILTIN_DOMAIN_GLOSSARIES.map((item) => item.id)).toEqual([
      "domain-ai-dev",
      "domain-bio-med",
      "domain-finance",
      "domain-academic",
      "domain-humanities",
    ]);
    for (const domain of BUILTIN_DOMAIN_GLOSSARIES) {
      expect(domainGlossaryEntryCount(domain)).toBeGreaterThan(40);
      expect(domainGlossaryToEntries(domain).length).toBe(domainGlossaryEntryCount(domain));
    }
    expect(normalizeEnabledBuiltinDomains(["domain-ai-dev", "unknown-pack", "domain-ai-dev", "domain-humanities"])).toEqual([
      "domain-ai-dev",
      "domain-humanities",
    ]);
  });

  it("loads domain zhPairs only for Simplified Chinese targets while protecting proper nouns across all targets", () => {
    const zhRules = parseTerminology([], "en", "zh-Hans", false, ["domain-ai-dev", "domain-finance"]);
    const frRules = parseTerminology([], "en", "fr", false, ["domain-ai-dev", "domain-finance"]);

    const fineTuningZh = zhRules.find((r) => r.source === "fine-tuning");
    expect(fineTuningZh).toMatchObject({ mode: "replace", target: "微调", origin: "domain" });
    expect(frRules.find((r) => r.source === "fine-tuning")).toBeUndefined();

    expect(frRules.find((r) => r.source === "WebAssembly")).toMatchObject({ mode: "protect", origin: "domain" });
    expect(zhRules.find((r) => r.source === "S&P 500")).toMatchObject({ mode: "protect", origin: "domain" });
  });

  it("lets custom user glossaries override built-in domain rules", () => {
    const custom: GlossaryCollection[] = [
      {
        id: "user-1",
        name: "My Terms",
        enabled: true,
        entries: [{ source: "fine-tuning", target: "精调", mode: "replace" }],
      },
    ];
    const rules = parseTerminology(custom, "en", "zh-Hans", false, ["domain-ai-dev"]);
    const fineTuning = rules.find((r) => r.source === "fine-tuning");
    expect(fineTuning).toMatchObject({ target: "精调", origin: "user" });
  });

  it("matches HTML-escaped ampersand terms like S&P 500 cleanly via compiled RegExp fast-path", () => {
    const rules = parseTerminology([], "en", "zh-Hans", false, ["domain-finance"]);
    const sourceText = "The S&P 500 index rose after quantitative easing.";
    const html = "The S&amp;P 500 index rose after quantitative easing.";
    const matched = terminologyForText(rules, sourceText);
    expect(matched.some((r) => r.source === "S&P 500")).toBe(true);
    expect(matched.some((r) => r.source === "quantitative easing")).toBe(true);

    const protectedResult = protectTerminologyHtml(document, html, rules);
    expect(protectedResult.html).toContain('data-flt-term-id="0"');
    const restored = restoreTerminologyHtml(document, protectedResult.html, protectedResult.replacements);
    expect(restored).toContain("S&amp;P 500");
    const corrected = applyTerminologyCorrectionsHtml(
      document,
      restored,
      sourceText,
      rules,
      new Map([["quantitative easing", "quantitative easing"]]),
    );
    expect(corrected).toContain("量化宽松");
  });
});

describe("glossary file import & export", () => {
  it("parses TXT glossaries with comments, headers, equals, colons, arrows, and protect-only terms", () => {
    const text = [
      "# Project glossary",
      "原词 = 译法",
      "TypeScript",
      "Gateway = 网关",
      "Control UI => 控制界面",
      "Rate Limiting\t限流",
      "WebAssembly",
    ].join("\n");
    const parsed = parseTxtGlossary(text);
    expect(parsed.format).toBe("txt");
    expect(parsed.skippedHeader).toBe(true);
    expect(parsed.entries).toEqual([
      { source: "TypeScript", target: "TypeScript", mode: "protect", caseSensitive: true },
      { source: "Gateway", target: "网关", mode: "replace", caseSensitive: false },
      { source: "Control UI", target: "控制界面", mode: "replace", caseSensitive: false },
      { source: "Rate Limiting", target: "限流", mode: "replace", caseSensitive: false },
      { source: "WebAssembly", target: "WebAssembly", mode: "protect", caseSensitive: true },
    ]);
  });

  it("parses RFC-4180 CSV with UTF-8 BOM, quoted commas, and headers via importGlossaryFile", async () => {
    const csv = '\ufeff"Source","Translation"\r\n"A, B & C","甲、乙与丙"\r\n"Quoted ""Term""","引号词"\r\n"WebGPU",""\r\n';
    const file = new File([csv], "terms.csv", { type: "text/csv" });
    const result = await importGlossaryFile(file);
    expect(result.format).toBe("csv");
    expect(result.skippedHeader).toBe(true);
    expect(result.entries).toEqual([
      { source: "A, B & C", target: "甲、乙与丙", mode: "replace", caseSensitive: false },
      { source: 'Quoted "Term"', target: "引号词", mode: "replace", caseSensitive: false },
      { source: "WebGPU", target: "WebGPU", mode: "protect", caseSensitive: true },
    ]);
    expect(parseDelimitedRows("a,b\n1,2", ",")).toEqual([["a", "b"], ["1", "2"]]);
  });

  it("parses real .xlsx OOXML workbooks (DEFLATE + sharedStrings + inlineStr)", async () => {
    const xlsxBuffer = buildZipArchive([
      {
        name: "xl/workbook.xml",
        content: '<?xml version="1.0" encoding="UTF-8"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="Terms" sheetId="1" r:id="rId1"/></sheets></workbook>',
        compress: true,
      },
      {
        name: "xl/_rels/workbook.xml.rels",
        content: '<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/></Relationships>',
        compress: true,
      },
      {
        name: "xl/sharedStrings.xml",
        content: '<?xml version="1.0" encoding="UTF-8"?><sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><si><t>原词</t></si><si><t>译法</t></si><si><t>CRISPR</t></si><si><t>fine-tuning</t></si><si><t>微调</t></si></sst>',
        compress: true,
      },
      {
        name: "xl/worksheets/sheet1.xml",
        content: [
          '<?xml version="1.0" encoding="UTF-8"?>',
          '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>',
          '<row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" t="s"><v>1</v></c></row>',
          '<row r="2"><c r="A2" t="s"><v>2</v></c></row>',
          '<row r="3"><c r="A3" t="s"><v>3</v></c><c r="B3" t="s"><v>4</v></c></row>',
          '<row r="4"><c r="A4" t="inlineStr"><is><t>S&amp;P 500</t></is></c><c r="B4" t="inlineStr"><is><t>标普500</t></is></c></row>',
          '</sheetData></worksheet>',
        ].join(""),
        compress: true,
      },
    ]);

    const direct = await parseXlsxGlossary(xlsxBuffer);
    expect(direct.format).toBe("xlsx");
    expect(direct.skippedHeader).toBe(true);
    expect(direct.entries).toEqual([
      { source: "CRISPR", target: "CRISPR", mode: "protect", caseSensitive: true },
      { source: "fine-tuning", target: "微调", mode: "replace", caseSensitive: false },
      { source: "S&P 500", target: "标普500", mode: "replace", caseSensitive: false },
    ]);

    const file = new File([xlsxBuffer], "domain.xlsx", {
      type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    });
    const viaFile = await importGlossaryFile(file);
    expect(viaFile.entries).toEqual(direct.entries);
  });

  it("rejects legacy binary .xls with a clear guidance message", async () => {
    const file = new File([new Uint8Array([0xd0, 0xcf, 0x11, 0xe0])], "legacy.xls");
    await expect(importGlossaryFile(file)).rejects.toThrow(/\.xlsx|\.csv/);
  });

  it("merges imported entries case-insensitively and exports valid UTF-8 BOM CSV and TXT", () => {
    const merged = mergeGlossaryEntries(
      [
        { source: "TypeScript", target: "", mode: "protect" },
        { source: "Gateway", target: "旧网关", mode: "replace" },
      ],
      [
        { source: "TypeScript", target: "", mode: "protect" },
        { source: "gateway", target: "网关", mode: "replace" },
        { source: "WebGPU", target: "", mode: "protect" },
      ],
    );
    expect(merged.added).toBe(1);
    expect(merged.updated).toBe(1);
    expect(merged.unchanged).toBe(1);
    expect(merged.entries).toEqual([
      { source: "TypeScript", target: "", mode: "protect" },
      { source: "gateway", target: "网关", mode: "replace" },
      { source: "WebGPU", target: "", mode: "protect" },
    ]);

    const csv = exportGlossaryAsCsv([
      { source: "TypeScript", target: "", mode: "protect" },
      { source: 'A, "B"', target: "译法", mode: "replace" },
    ]);
    expect(csv.startsWith("\ufeff原文,译法\r\n")).toBe(true);
    expect(csv).toContain('"A, ""B""",译法');

    const txt = exportGlossaryAsTxt([
      { source: "TypeScript", target: "", mode: "protect" },
      { source: "Gateway", target: "网关", mode: "replace" },
    ]);
    expect(txt).toBe("TypeScript\nGateway = 网关\n");
  });

  it("handles TSV commas, missing-source rows, spaces before quoted cells, and embedded cell newlines cleanly", async () => {
    const tsvFile = new File(["TypeScript\nApple, Inc.\n\t缺左列\n"], "terms.tsv", { type: "text/tab-separated-values" });
    const tsvResult = await importGlossaryFile(tsvFile);
    expect(tsvResult.format).toBe("tsv");
    expect(tsvResult.importedCount).toBe(2);
    expect(tsvResult.skippedInvalid).toBe(1);
    expect(tsvResult.entries).toEqual([
      { source: "TypeScript", target: "TypeScript", mode: "protect", caseSensitive: true },
      { source: "Apple, Inc.", target: "Apple, Inc.", mode: "protect", caseSensitive: true },
    ]);

    const csvFile = new File(['Gateway, "网关, 入口"\n"foo\nbar",译文\n,缺左列\n'], "spaced.csv", { type: "text/csv" });
    const csvResult = await importGlossaryFile(csvFile);
    expect(csvResult.importedCount).toBe(2);
    expect(csvResult.skippedInvalid).toBe(1);
    expect(csvResult.entries).toEqual([
      { source: "Gateway", target: "网关, 入口", mode: "replace", caseSensitive: false },
      { source: "foo bar", target: "译文", mode: "replace", caseSensitive: false },
    ]);
  });
});
