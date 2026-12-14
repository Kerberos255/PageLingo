import { ZipArchive } from "../reader/zip-reader";
import { analyzeGlossaryEditorText, type GlossaryEntry } from "./settings";

export interface GlossaryImportResult {
  entries: GlossaryEntry[];
  importedCount: number;
  skippedHeader: boolean;
  skippedBlankOrComment: number;
  skippedInvalid: number;
  duplicateCount: number;
  format: "txt" | "csv" | "tsv" | "xlsx";
}

const MAX_IMPORT_BYTES = 10 * 1024 * 1024;

const HEADER_SOURCE_TOKENS = new Set([
  "source",
  "src",
  "term",
  "original",
  "word",
  "key",
  "english",
  "en",
  "原词",
  "原文",
  "术语",
  "术语原文",
  "源词",
  "源文本",
  "英文",
]);

const HEADER_TARGET_TOKENS = new Set([
  "target",
  "tgt",
  "translation",
  "translated",
  "meaning",
  "value",
  "chinese",
  "zh",
  "译法",
  "译文",
  "翻译",
  "目标词",
  "指定译法",
  "中文",
  "说明",
]);

function stripBom(text: string): string {
  return text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
}

function isHeaderRow(col1: string, col2: string): boolean {
  const a = col1.trim().toLowerCase();
  const b = col2.trim().toLowerCase();
  if (!a) return false;
  if (!b) return HEADER_SOURCE_TOKENS.has(a);
  return HEADER_SOURCE_TOKENS.has(a) && HEADER_TARGET_TOKENS.has(b);
}

function detectCsvDelimiter(text: string, fallback: "," | "\t"): "," | "\t" | ";" {
  if (fallback === "\t") return "\t";
  const firstLines = text.split(/\r?\n/).filter((line) => line.trim() && !line.trim().startsWith("#")).slice(0, 5);
  if (firstLines.length === 0) return fallback;
  let tabs = 0;
  let commas = 0;
  let semis = 0;
  for (const line of firstLines) {
    let inQuotes = false;
    for (let i = 0; i < line.length; i += 1) {
      const ch = line[i];
      if (ch === '"') inQuotes = !inQuotes;
      else if (!inQuotes) {
        if (ch === "\t") tabs += 1;
        else if (ch === ",") commas += 1;
        else if (ch === ";") semis += 1;
      }
    }
  }
  if (tabs >= commas && tabs >= semis && tabs > 0) return "\t";
  if (commas > 0) return ",";
  if (semis >= Math.min(2, firstLines.length)) return ";";
  return fallback;
}

/** RFC-4180 compliant delimited text parser (handles quoted cells, escaped quotes, embedded newlines). */
export function parseDelimitedRows(rawText: string, delimiter: string): string[][] {
  const text = stripBom(rawText);
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let inQuotes = false;

  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i]!;
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          cell += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        cell += ch;
      }
      continue;
    }
    if (ch === '"' && cell.trim().length === 0) {
      cell = "";
      inQuotes = true;
    } else if (ch === delimiter) {
      row.push(cell);
      cell = "";
    } else if (ch === "\r") {
      if (text[i + 1] === "\n") i += 1;
      row.push(cell);
      rows.push(row);
      row = [];
      cell = "";
    } else if (ch === "\n") {
      row.push(cell);
      rows.push(row);
      row = [];
      cell = "";
    } else {
      cell += ch;
    }
  }
  if (cell.length > 0 || row.length > 0) {
    row.push(cell);
    rows.push(row);
  }
  return rows;
}

function rowsToGlossaryEntries(
  rows: readonly (readonly string[])[],
  format: "csv" | "tsv" | "xlsx",
): GlossaryImportResult {
  const map = new Map<string, GlossaryEntry>();
  let skippedHeader = false;
  let skippedBlankOrComment = 0;
  let skippedInvalid = 0;
  let duplicateCount = 0;
  let seenNonBlank = false;

  for (const row of rows) {
    const col1 = (row[0] ?? "").replace(/\r?\n+/g, " ").trim();
    const col2 = (row[1] ?? "").replace(/\r?\n+/g, " ").trim();
    if (!col1 && !col2) {
      skippedBlankOrComment += 1;
      continue;
    }
    if (col1.startsWith("#")) {
      skippedBlankOrComment += 1;
      continue;
    }
    if (!col1) {
      skippedInvalid += 1;
      continue;
    }
    if (!seenNonBlank) {
      seenNonBlank = true;
      if (isHeaderRow(col1, col2)) {
        skippedHeader = true;
        continue;
      }
    }
    if (!/[\p{L}\p{N}]/u.test(col1) || (col2 && !/[\p{L}\p{N}]/u.test(col2))) {
      skippedInvalid += 1;
      continue;
    }
    const entry: GlossaryEntry = !col2 || col2 === col1
      ? { source: col1, target: col1, mode: "protect", caseSensitive: true }
      : { source: col1, target: col2, mode: "replace", caseSensitive: false };
    const key = entry.source.toLocaleLowerCase();
    if (map.has(key)) duplicateCount += 1;
    map.set(key, entry);
  }

  const entries = Array.from(map.values());
  return {
    entries,
    importedCount: entries.length,
    skippedHeader,
    skippedBlankOrComment,
    skippedInvalid,
    duplicateCount,
    format,
  };
}

function columnLettersToIndex(ref: string): number {
  const match = ref.match(/^([A-Z]+)/i);
  if (!match) return -1;
  const letters = match[1]!.toUpperCase();
  let index = 0;
  for (let i = 0; i < letters.length; i += 1) {
    index = index * 26 + (letters.charCodeAt(i) - 64);
  }
  return index - 1;
}

function parseXmlDocument(xml: string): Document {
  return new DOMParser().parseFromString(xml, "application/xml");
}

function extractElementsByLocalName(root: ParentNode, localName: string): Element[] {
  const list = (root as Document | Element).getElementsByTagNameNS?.("*", localName);
  if (list && list.length > 0) return Array.from(list);
  return Array.from((root as Document | Element).getElementsByTagName(localName));
}

function extractSharedStrings(xml: string): string[] {
  const doc = parseXmlDocument(xml);
  const items = extractElementsByLocalName(doc, "si");
  return items.map((si) => {
    const tNodes = extractElementsByLocalName(si, "t");
    if (tNodes.length > 0) {
      return tNodes.map((node) => node.textContent ?? "").join("");
    }
    return si.textContent ?? "";
  });
}

function resolveFirstWorksheetPath(archive: ZipArchive, workbookXml: string | null, relsXml: string | null): string {
  if (workbookXml && relsXml) {
    const wbDoc = parseXmlDocument(workbookXml);
    const relsDoc = parseXmlDocument(relsXml);
    const firstSheet = extractElementsByLocalName(wbDoc, "sheet")[0];
    const relId = firstSheet?.getAttribute("r:id")
      ?? firstSheet?.getAttributeNS("http://schemas.openxmlformats.org/officeDocument/2006/relationships", "id");
    if (relId) {
      const rel = extractElementsByLocalName(relsDoc, "Relationship").find((node) => node.getAttribute("Id") === relId);
      const target = rel?.getAttribute("Target")?.replace(/^\/+/, "");
      if (target) {
        const candidate = target.startsWith("xl/") ? target : `xl/${target}`;
        if (archive.has(candidate)) return candidate;
      }
    }
  }
  if (archive.has("xl/worksheets/sheet1.xml")) return "xl/worksheets/sheet1.xml";
  const fallback = archive.listNames().find((name) => /^xl\/worksheets\/sheet\d+\.xml$/i.test(name));
  if (!fallback) throw new Error("未在 Excel 文件中找到工作表内容");
  return fallback;
}

export async function parseXlsxGlossary(buffer: ArrayBuffer | Uint8Array): Promise<GlossaryImportResult> {
  const archive = ZipArchive.open(buffer);
  const [sharedStringsXml, workbookXml, relsXml] = await Promise.all([
    archive.readText("xl/sharedStrings.xml"),
    archive.readText("xl/workbook.xml"),
    archive.readText("xl/_rels/workbook.xml.rels"),
  ]);
  const sharedStrings = sharedStringsXml ? extractSharedStrings(sharedStringsXml) : [];
  const sheetPath = resolveFirstWorksheetPath(archive, workbookXml, relsXml);
  const sheetXml = await archive.readText(sheetPath);
  if (!sheetXml) throw new Error("无法读取 Excel 工作表内容");

  const doc = parseXmlDocument(sheetXml);
  if (doc.getElementsByTagName("parsererror").length > 0) {
    throw new Error("Excel 工作表格式损坏，无法解析");
  }

  const rowEls = extractElementsByLocalName(doc, "row");
  const rows: string[][] = [];
  for (const rowEl of rowEls) {
    const values: string[] = [];
    const cellEls = extractElementsByLocalName(rowEl, "c");
    let fallbackCol = 0;
    for (const cellEl of cellEls) {
      const ref = cellEl.getAttribute("r") ?? "";
      const colIndex = ref ? columnLettersToIndex(ref) : fallbackCol;
      fallbackCol = Math.max(fallbackCol + 1, colIndex + 1);
      if (colIndex < 0 || colIndex > 1) continue;
      const cellType = cellEl.getAttribute("t") ?? "";
      let text = "";
      if (cellType === "s") {
        const vText = extractElementsByLocalName(cellEl, "v")[0]?.textContent?.trim() ?? "";
        const idx = Number.parseInt(vText, 10);
        text = Number.isFinite(idx) && idx >= 0 ? (sharedStrings[idx] ?? "") : "";
      } else if (cellType === "inlineStr") {
        const tNodes = extractElementsByLocalName(cellEl, "t");
        text = tNodes.map((node) => node.textContent ?? "").join("");
      } else {
        text = extractElementsByLocalName(cellEl, "v")[0]?.textContent ?? "";
      }
      values[colIndex] = text.trim();
    }
    if (values[0] || values[1]) {
      rows.push([values[0] ?? "", values[1] ?? ""]);
    }
  }

  return rowsToGlossaryEntries(rows, "xlsx");
}

export function parseTxtGlossary(rawText: string): GlossaryImportResult {
  const clean = stripBom(rawText);
  const rawLines = clean.split(/\r?\n/);
  let skippedBlankOrComment = 0;
  let skippedHeader = false;
  const keptLines: string[] = [];
  let seenNonBlank = false;

  for (const rawLine of rawLines) {
    const trimmedNoTab = rawLine.replace(/^[ \r\n]+|[ \r\n]+$/g, "");
    if (!trimmedNoTab || trimmedNoTab.startsWith("#")) {
      skippedBlankOrComment += 1;
      continue;
    }
    if (!seenNonBlank) {
      seenNonBlank = true;
      const trimmed = trimmedNoTab.trim();
      const match = trimmedNoTab.match(/^(.+?)\s*(?:\t|=>|=)\s*(.+)$/);
      if (match && isHeaderRow(match[1] ?? "", match[2] ?? "")) {
        skippedHeader = true;
        continue;
      }
      if (!match && !trimmedNoTab.includes("\t") && isHeaderRow(trimmed, "")) {
        skippedHeader = true;
        continue;
      }
    }
    keptLines.push(trimmedNoTab);
  }

  const analysis = analyzeGlossaryEditorText(keptLines.join("\n"));
  return {
    entries: analysis.entries,
    importedCount: analysis.validCount,
    skippedHeader,
    skippedBlankOrComment: skippedBlankOrComment + analysis.blankOrCommentCount,
    skippedInvalid: analysis.invalidCount,
    duplicateCount: analysis.duplicateCount,
    format: "txt",
  };
}

async function readFileAsArrayBuffer(file: File): Promise<ArrayBuffer> {
  if (typeof file.arrayBuffer === "function") return file.arrayBuffer();
  return new Promise<ArrayBuffer>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as ArrayBuffer);
    reader.onerror = () => reject(reader.error ?? new Error("无法读取文件内容"));
    reader.readAsArrayBuffer(file);
  });
}

async function readFileAsText(file: File): Promise<string> {
  if (typeof file.text === "function") return file.text();
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result ?? ""));
    reader.onerror = () => reject(reader.error ?? new Error("无法读取文件内容"));
    reader.readAsText(file, "utf-8");
  });
}

export async function importGlossaryFile(file: File): Promise<GlossaryImportResult> {
  if (file.size > MAX_IMPORT_BYTES) {
    throw new Error("术语文件过大（最大支持 10 MB）");
  }
  const lowerName = file.name.toLowerCase();
  if (lowerName.endsWith(".xls")) {
    throw new Error("暂不支持旧版 .xls 二进制格式，请在 Excel 中另存为 .xlsx 或 .csv 后导入");
  }
  if (lowerName.endsWith(".xlsx")) {
    const buffer = await readFileAsArrayBuffer(file);
    return parseXlsxGlossary(buffer);
  }
  if (lowerName.endsWith(".csv") || lowerName.endsWith(".tsv")) {
    const text = await readFileAsText(file);
    const format = lowerName.endsWith(".tsv") ? "tsv" : "csv";
    const delimiter = detectCsvDelimiter(text, format === "tsv" ? "\t" : ",");
    const rows = parseDelimitedRows(text, delimiter);
    return rowsToGlossaryEntries(rows, format);
  }
  if (lowerName.endsWith(".txt") || file.type.startsWith("text/") || !lowerName.includes(".")) {
    const text = await readFileAsText(file);
    return parseTxtGlossary(text);
  }
  throw new Error("不支持的文件格式，请导入 .txt、.csv、.tsv 或 .xlsx 文件");
}

export function mergeGlossaryEntries(
  existing: readonly GlossaryEntry[],
  incoming: readonly GlossaryEntry[],
): { entries: GlossaryEntry[]; added: number; updated: number; unchanged: number } {
  const map = new Map<string, GlossaryEntry>();
  for (const entry of existing) {
    map.set(entry.source.toLocaleLowerCase(), { ...entry });
  }
  let added = 0;
  let updated = 0;
  let unchanged = 0;
  for (const entry of incoming) {
    const key = entry.source.toLocaleLowerCase();
    const prev = map.get(key);
    if (!prev) {
      map.set(key, { ...entry });
      added += 1;
    } else if (prev.mode === entry.mode && prev.target === entry.target && prev.source === entry.source) {
      unchanged += 1;
    } else {
      map.set(key, { ...entry });
      updated += 1;
    }
  }
  return { entries: Array.from(map.values()), added, updated, unchanged };
}

function escapeCsvCell(value: string): string {
  if (/[",\r\n]/.test(value)) {
    return `"${value.replaceAll('"', '""')}"`;
  }
  return value;
}

export function exportGlossaryAsCsv(entries: readonly GlossaryEntry[]): string {
  const lines = ["原文,译法"];
  for (const entry of entries) {
    const target = entry.mode === "protect" ? "" : entry.target;
    lines.push(`${escapeCsvCell(entry.source)},${escapeCsvCell(target)}`);
  }
  // UTF-8 BOM so Microsoft Excel on Windows displays Chinese characters cleanly.
  return `\ufeff${lines.join("\r\n")}\r\n`;
}

export function exportGlossaryAsTxt(entries: readonly GlossaryEntry[]): string {
  const lines = entries.map((entry) => entry.mode === "protect" ? entry.source : `${entry.source} = ${entry.target}`);
  return `${lines.join("\n")}\n`;
}
