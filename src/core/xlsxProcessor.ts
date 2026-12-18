import JSZip from 'jszip';
import { rewriteParagraphRuns } from './docxProcessor';
import { buildMaskedSpans } from './masker';
import {
  cleanDocPropsMetadata,
  DM_SNAPSHOT_PROP_NAME,
  getElementsByLocalName,
  inspectDocPropsMetadata,
  inspectUneditableMedia,
  isOleCompoundBinary,
  isZipArchive,
  readSnapshotIdFromZip,
  writeSnapshotIdToZip,
} from './ooxmlUtils';
import { analyzeRestore } from './restorer';
import type {
  EntityEntry,
  ExcelNumericSnapshot,
  HiddenAreaReport,
  MoneyScaleConfig,
  ParsedDocument,
  SheetPreview,
} from './types';

function getByLocalName(root: Document | Element, localName: string): Element[] {
  return getElementsByLocalName(root, localName);
}

/** Convert Excel column letters (A, B, ..., AA) to 0-based index */
function colLettersToIndex(letters: string): number {
  let idx = 0;
  for (let i = 0; i < letters.length; i++) {
    idx = idx * 26 + (letters.charCodeAt(i) - 64);
  }
  return Math.max(0, idx - 1);
}

function parseCellRef(ref: string): { col: number; row: number } | null {
  const m = ref.match(/^([A-Z]+)(\d+)$/i);
  if (!m) return null;
  return { col: colLettersToIndex(m[1].toUpperCase()), row: Number(m[2]) - 1 };
}

const SKIP_COLUMN_HEADER_RE = /^(?:序号|编号|年份|年度|月份|日期|排名|次序|ID|No\.?|Year|Month|Date)$/i;

/** Built-in OOXML numFmtId values for percentages (9,10) and dates/times (14-22, 27-36, 45-47, 50-58) */
const BUILTIN_NON_SCALABLE_NUMFMT_IDS = new Set<number>([
  9, 10,
  14, 15, 16, 17, 18, 19, 20, 21, 22,
  27, 28, 29, 30, 31, 32, 33, 34, 35, 36,
  45, 46, 47,
  50, 51, 52, 53, 54, 55, 56, 57, 58,
]);

/** Determine whether a custom Excel number formatCode represents a percentage or date/time */
export function isNonScalableFormatCode(formatCode: string): boolean {
  if (!formatCode) return false;
  // Check duration brackets [h], [m], [s] before stripping brackets
  if (/\[(?:h+|m+|s+)\]/i.test(formatCode)) return true;
  // Strip quoted literal text, escaped chars, and bracketed color/locale tags like [Red], [$-804]
  const cleaned = formatCode
    .replace(/"[^"]*"/g, '')
    .replace(/\\./g, '')
    .replace(/\[[^\]]*\]/g, '')
    .trim();
  if (!cleaned) return false;
  // Percentage format
  if (cleaned.includes('%')) return true;
  // Date / time tokens (avoid matching plain numeric 0/#/,/.)
  if (/(?:yyyy|yy|mm|dd|hh|ss|am\/pm|a\/p|[ymdhs]{1,4}[/\-.:年月日时分秒]|[年月日时分秒])/i.test(cleaned)) {
    return true;
  }
  return false;
}

/** Parse xl/styles.xml and return 0-based cellXfs indices that correspond to percentage or date/time formats */
async function parseNonScalableStyleIndices(zip: JSZip): Promise<Set<number>> {
  const nonScalable = new Set<number>();
  const stylesFile = zip.file('xl/styles.xml');
  if (!stylesFile) return nonScalable;

  const parser = new DOMParser();
  const doc = parser.parseFromString(await stylesFile.async('string'), 'application/xml');

  const customFormats = new Map<number, string>();
  const numFmts = getByLocalName(doc, 'numFmt');
  for (const nf of numFmts) {
    const id = Number(nf.getAttribute('numFmtId'));
    const code = nf.getAttribute('formatCode') || '';
    if (Number.isFinite(id)) {
      customFormats.set(id, code);
    }
  }

  const cellXfsContainer = getByLocalName(doc, 'cellXfs')[0];
  if (!cellXfsContainer) return nonScalable;

  const xfNodes: Element[] = [];
  for (let i = 0; i < cellXfsContainer.childNodes.length; i++) {
    const child = cellXfsContainer.childNodes[i];
    if (child.nodeType === 1) {
      const el = child as Element;
      const local = el.localName || el.nodeName.replace(/^[^:]+:/, '');
      if (local === 'xf') xfNodes.push(el);
    }
  }

  for (let idx = 0; idx < xfNodes.length; idx++) {
    const numFmtId = Number(xfNodes[idx].getAttribute('numFmtId') ?? '-1');
    if (!Number.isFinite(numFmtId) || numFmtId < 0) continue;
    if (BUILTIN_NON_SCALABLE_NUMFMT_IDS.has(numFmtId)) {
      nonScalable.add(idx);
      continue;
    }
    const code = customFormats.get(numFmtId);
    if (code && isNonScalableFormatCode(code)) {
      nonScalable.add(idx);
    }
  }

  return nonScalable;
}

/** Sanitize a sheet name to obey Excel's strict rules (<= 31 chars, no \ / ? * [ ] :, no leading/trailing ', unique) */
export function sanitizeExcelSheetName(
  raw: string,
  usedLower: Set<string>,
  fallbackIndex: number
): string {
  let clean = raw
    .replace(/\[/g, '【')
    .replace(/\]/g, '】')
    .replace(/[\\/*?:]/g, '_')
    .replace(/^'+|'+$/g, '')
    .trim();

  if (!clean) clean = `Sheet${fallbackIndex + 1}`;
  if (clean.length > 31) clean = clean.slice(0, 31).replace(/'+$/, '') || `Sheet${fallbackIndex + 1}`;

  let candidate = clean;
  let suffix = 2;
  while (usedLower.has(candidate.toLowerCase())) {
    const tag = `_${suffix++}`;
    candidate = `${clean.slice(0, Math.max(1, 31 - tag.length))}${tag}`;
  }
  usedLower.add(candidate.toLowerCase());
  return candidate;
}

function escapeRegExp(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function needsExcelSheetQuoting(name: string): boolean {
  // Quote if non-ASCII/special chars, spaces, starts with digit, or looks like an A1/R1C1 cell ref
  if (!/^[A-Za-z_][A-Za-z0-9_.]*$/.test(name)) return true;
  if (/^[A-Za-z]{1,3}\d+$/i.test(name) || /^R\d*C\d*$/i.test(name)) return true;
  return false;
}

function formatFormulaSheetToken(name: string, forceQuote: boolean): string {
  const escaped = name.replace(/'/g, "''");
  if (forceQuote || needsExcelSheetQuoting(name)) {
    return `'${escaped}'`;
  }
  return escaped;
}

/**
 * Safely rewrite cross-sheet references inside an Excel formula or `<definedName>` expression,
 * preserving double-quoted string literals (`"..."`) untouched.
 */
export function rewriteSheetReferencesInFormula(
  formula: string,
  renameMap: Array<{ from: string; to: string }>
): string {
  if (!formula || renameMap.length === 0) return formula;
  const activeMap = renameMap
    .filter((r) => r.from && r.to && r.from !== r.to)
    .sort((a, b) => b.from.length - a.from.length);
  if (activeMap.length === 0) return formula;

  // Split formula into alternating [non-string-literal, double-quoted-string-literal] segments
  const parts = formula.split(/("(?:""|[^"])*")/g);
  const nameLookup = new Map<string, string>();
  for (const r of activeMap) {
    nameLookup.set(r.from.toLowerCase(), r.to);
  }

  for (let i = 0; i < parts.length; i += 2) {
    let seg = parts[i];
    if (!seg) continue;

    // 1. Handle quoted single-sheet or 3D range references: 'SheetA'! or 'SheetA:SheetB'!
    seg = seg.replace(/'((?:''|[^'])+)'!/g, (full, inner: string) => {
      const unescaped = inner.replace(/''/g, "'");
      const direct = nameLookup.get(unescaped.toLowerCase());
      if (direct) {
        return `${formatFormulaSheetToken(direct, true)}!`;
      }
      if (unescaped.includes(':')) {
        const colonIdx = unescaped.indexOf(':');
        const left = unescaped.slice(0, colonIdx);
        const right = unescaped.slice(colonIdx + 1);
        const newLeft = nameLookup.get(left.toLowerCase()) ?? left;
        const newRight = nameLookup.get(right.toLowerCase()) ?? right;
        if (newLeft !== left || newRight !== right) {
          return `'${newLeft.replace(/'/g, "''")}:${newRight.replace(/'/g, "''")}'!`;
        }
      }
      return full;
    });

    // 2. Handle unquoted single-sheet references: SheetA!
    for (const r of activeMap) {
      const re = new RegExp(
        `(^|[^A-Za-z0-9_.\\u4e00-\\u9fff'])(${escapeRegExp(r.from)})!`,
        'g'
      );
      seg = seg.replace(re, (_m, lead: string) => `${lead}${formatFormulaSheetToken(r.to, false)}!`);
    }

    parts[i] = seg;
  }

  return parts.join('');
}

/** Detect 0-based column indices whose first-row header indicates non-financial index/year columns (from parsed preview rows) */
export function getSkippedExcelColumnIndices(rows: string[][]): Set<number> {
  const skipped = new Set<number>();
  const firstRow = rows[0];
  if (!firstRow) return skipped;
  for (let colIdx = 0; colIdx < firstRow.length; colIdx++) {
    if (SKIP_COLUMN_HEADER_RE.test((firstRow[colIdx] || '').trim())) {
      skipped.add(colIdx);
    }
  }
  return skipped;
}

/** Round scaled raw Excel numeric value cleanly without ugly floating point noise */
function cleanNumericScale(val: number): string {
  const rounded = Math.round(val * 1e6) / 1e6;
  return String(rounded);
}

/** Scale a pure numeric cell string for Excel preview / copy when numeric scaling is enabled */
export function scaleExcelCellValue(
  cell: string,
  rowIdx: number,
  colIdx: number,
  skippedCols: Set<number>,
  moneyScale: MoneyScaleConfig,
  scaleRawNumericCells: boolean,
  nonScalableCells?: Record<string, true>
): { scaled: boolean; value: string } {
  if (!scaleRawNumericCells || !moneyScale.enabled || !(moneyScale.factor > 0)) {
    return { scaled: false, value: cell };
  }
  if (rowIdx === 0 || skippedCols.has(colIdx)) {
    return { scaled: false, value: cell };
  }
  if (nonScalableCells && nonScalableCells[`${rowIdx}:${colIdx}`]) {
    return { scaled: false, value: cell };
  }
  const trimmed = cell.trim();
  if (!trimmed || !/^-?\d+(?:\.\d+)?$/.test(trimmed)) {
    return { scaled: false, value: cell };
  }
  const num = Number(trimmed);
  if (!Number.isFinite(num) || num === 0) {
    return { scaled: false, value: cell };
  }
  return { scaled: true, value: cleanNumericScale(num * moneyScale.factor) };
}

function applyMaskedSpansToString(
  text: string,
  entities: EntityEntry[],
  moneyScale: MoneyScaleConfig,
  usedEntityIds?: Set<string>
): { masked: string; count: number } {
  const spans = buildMaskedSpans(text, entities, moneyScale);
  if (spans.length === 0) return { masked: text, count: 0 };
  let out = '';
  let cursor = 0;
  for (const sp of spans) {
    usedEntityIds?.add(sp.entityId);
    out += text.slice(cursor, sp.start) + sp.replacement;
    cursor = sp.end;
  }
  out += text.slice(cursor);
  return { masked: out, count: spans.length };
}

/** Build masked plain-text representation for parsed Excel sheets with optional numeric column scaling */
export function maskExcelSheetsToText(
  sheets: SheetPreview[],
  entities: EntityEntry[],
  moneyScale: MoneyScaleConfig,
  scaleRawNumericCells: boolean
): { maskedBody: string; usedEntityIds: Set<string>; scaledCells: number } {
  const usedEntityIds = new Set<string>();
  let scaledCells = 0;
  const lines: string[] = [];

  for (const sheet of sheets) {
    const maskedSheetName = applyMaskedSpansToString(
      sheet.name,
      entities,
      moneyScale,
      usedEntityIds
    ).masked;
    lines.push(`### 工作表：${maskedSheetName}`);
    const skippedCols = getSkippedExcelColumnIndices(sheet.rows);
    for (let rIdx = 0; rIdx < sheet.rows.length; rIdx++) {
      const row = sheet.rows[rIdx];
      const outRow = row.map((cell, cIdx) => {
        const { masked, count } = applyMaskedSpansToString(cell, entities, moneyScale, usedEntityIds);
        if (count > 0) return masked;

        const scaledRes = scaleExcelCellValue(
          cell,
          rIdx,
          cIdx,
          skippedCols,
          moneyScale,
          scaleRawNumericCells,
          sheet.nonScalableCells
        );
        if (scaledRes.scaled) {
          scaledCells += 1;
          return scaledRes.value;
        }
        return cell;
      });
      lines.push(outRow.join(' | '));
    }
    lines.push('');
  }

  return {
    maskedBody: lines.join('\n').trim(),
    usedEntityIds,
    scaledCells,
  };
}

/** Detect 0-based column indices whose first-row header indicates non-financial index/year columns */
function detectSkippedColumns(sDoc: Document, sharedStrings: string[]): Set<number> {
  const skipped = new Set<number>();
  const rowNodes = getByLocalName(sDoc, 'row');
  const firstRow = rowNodes[0];
  if (!firstRow) return skipped;
  const cells = getByLocalName(firstRow, 'c');
  for (const c of cells) {
    const ref = c.getAttribute('r') || '';
    const parsedRef = parseCellRef(ref);
    if (!parsedRef) continue;
    const type = c.getAttribute('t') || '';
    let header = '';
    if (type === 's') {
      const ssIdx = Number(getByLocalName(c, 'v')[0]?.textContent ?? -1);
      header = sharedStrings[ssIdx] ?? '';
    } else if (type === 'inlineStr') {
      header = getByLocalName(c, 't')
        .map((t) => t.textContent ?? '')
        .join('');
    }
    if (SKIP_COLUMN_HEADER_RE.test(header.trim())) {
      skipped.add(parsedRef.col);
    }
  }
  return skipped;
}

function getOrderedSheetPaths(zip: JSZip): string[] {
  return Object.keys(zip.files)
    .filter((p) => /^xl\/worksheets\/sheet\d+\.xml$/.test(p))
    .sort((a, b) => {
      const na = Number(a.match(/sheet(\d+)\.xml/)?.[1] || 0);
      const nb = Number(b.match(/sheet(\d+)\.xml/)?.[1] || 0);
      return na - nb;
    });
}

function ensureFullCalcOnLoad(wbDoc: Document): boolean {
  const existing = getByLocalName(wbDoc, 'calcPr')[0];
  if (existing) {
    existing.setAttribute('fullCalcOnLoad', '1');
    return true;
  }
  const root = wbDoc.documentElement;
  if (!root) return false;
  const ns = root.namespaceURI || 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
  const calcPr = wbDoc.createElementNS(ns, 'calcPr');
  calcPr.setAttribute('fullCalcOnLoad', '1');
  root.appendChild(calcPr);
  return true;
}

async function loadXlsxZip(buffer: ArrayBuffer): Promise<JSZip> {
  if (isOleCompoundBinary(buffer)) {
    throw new Error(
      '该 Excel 文件可能已设置打开密码加密保护（或为老版 .xls 文件改名），无法直接解析。请先在 Excel / WPS 中解除打开密码并另存为标准 .xlsx 后再导入。'
    );
  }
  if (!isZipArchive(buffer)) {
    throw new Error('无法解析该 Excel 文件：文件可能已损坏或不是标准 .xlsx 格式。');
  }
  try {
    return await JSZip.loadAsync(buffer);
  } catch {
    throw new Error('该 Excel 文件压缩结构已损坏或受加密保护，无法解析。请尝试在 Excel / WPS 中重新另存为 .xlsx。');
  }
}

/** Parse .xlsx ArrayBuffer locally, extracting sheet preview tables, comments, style metadata & hidden-area audit */
export async function parseXlsx(buffer: ArrayBuffer, fileName: string): Promise<ParsedDocument> {
  const zip = await loadXlsxZip(buffer);
  const parser = new DOMParser();

  // 1. Read shared strings table if present
  const sharedStrings: string[] = [];
  const ssFile = zip.file('xl/sharedStrings.xml');
  if (ssFile) {
    const ssDoc = parser.parseFromString(await ssFile.async('string'), 'application/xml');
    const siNodes = getByLocalName(ssDoc, 'si');
    for (const si of siNodes) {
      const tNodes = getByLocalName(si, 't');
      sharedStrings.push(tNodes.map((t) => t.textContent ?? '').join(''));
    }
  }

  // 2. Parse styles.xml for percentage & date/time cells
  const nonScalableStyles = await parseNonScalableStyleIndices(zip);

  // 3. Read sheet names from xl/workbook.xml
  const sheetNames: string[] = [];
  const wbFile = zip.file('xl/workbook.xml');
  if (wbFile) {
    const wbDoc = parser.parseFromString(await wbFile.async('string'), 'application/xml');
    const sheets = getByLocalName(wbDoc, 'sheet');
    for (const s of sheets) {
      sheetNames.push(s.getAttribute('name') || `Sheet${sheetNames.length + 1}`);
    }
  }

  // 4. Read worksheet XML files in numeric order
  const sheetPaths = getOrderedSheetPaths(zip);
  if (sheetPaths.length === 0) {
    throw new Error('无效的 Excel 文件：未找到工作表 XML');
  }

  const sheets: SheetPreview[] = [];
  const textLines: string[] = [];

  for (let sIdx = 0; sIdx < sheetPaths.length; sIdx++) {
    const sFile = zip.file(sheetPaths[sIdx]);
    if (!sFile) continue;
    const sDoc = parser.parseFromString(await sFile.async('string'), 'application/xml');
    const name = sheetNames[sIdx] || `Sheet${sIdx + 1}`;
    const rowNodes = getByLocalName(sDoc, 'row');

    const grid: string[][] = [];
    const nonScalableCells: Record<string, true> = {};
    let maxCol = 0;

    for (const rowEl of rowNodes) {
      const cells = getByLocalName(rowEl, 'c');
      const rowArr: string[] = [];
      const rowNonScalableCols: number[] = [];

      for (const c of cells) {
        const ref = c.getAttribute('r') || '';
        const parsedRef = parseCellRef(ref);
        const colIdx = parsedRef ? parsedRef.col : rowArr.length;
        const type = c.getAttribute('t') || '';
        const styleAttr = c.getAttribute('s');
        if (styleAttr !== null && nonScalableStyles.has(Number(styleAttr))) {
          rowNonScalableCols.push(colIdx);
        }

        let val = '';
        if (type === 's') {
          const vEl = getByLocalName(c, 'v')[0];
          const ssIdx = Number(vEl?.textContent ?? -1);
          val = sharedStrings[ssIdx] ?? '';
        } else if (type === 'inlineStr') {
          val = getByLocalName(c, 't')
            .map((t) => t.textContent ?? '')
            .join('');
        } else if (type === 'b') {
          val = getByLocalName(c, 'v')[0]?.textContent === '1' ? 'TRUE' : 'FALSE';
        } else {
          const vEl = getByLocalName(c, 'v')[0];
          const fEl = getByLocalName(c, 'f')[0];
          val = vEl?.textContent ?? (fEl ? `=${fEl.textContent}` : '');
        }

        while (rowArr.length <= colIdx) rowArr.push('');
        rowArr[colIdx] = val;
        if (colIdx + 1 > maxCol) maxCol = colIdx + 1;
      }

      if (rowArr.some((cell) => cell.trim().length > 0)) {
        const targetRowIdx = grid.length;
        for (const colIdx of rowNonScalableCols) {
          nonScalableCells[`${targetRowIdx}:${colIdx}`] = true;
        }
        grid.push(rowArr);
      }
    }

    const normalized = grid.map((r) => {
      const copy = [...r];
      while (copy.length < maxCol) copy.push('');
      return copy;
    });

    sheets.push({
      name,
      rows: normalized.slice(0, 120),
      totalRows: normalized.length,
      totalCols: maxCol,
      nonScalableCells: Object.keys(nonScalableCells).length > 0 ? nonScalableCells : undefined,
    });

    textLines.push(`### 工作表：${name}`);
    for (const r of normalized) {
      textLines.push(r.join(' | '));
    }
    textLines.push('');
  }

  // 5. Inspect legacy comments & threaded comments
  const commentLines: string[] = [];
  const cleanedSources = new Set<string>();
  const legacyCommentPaths = Object.keys(zip.files).filter((p) => /^xl\/comments\d*\.xml$/i.test(p));
  for (const cp of legacyCommentPaths) {
    const cf = zip.file(cp);
    if (!cf) continue;
    const cDoc = parser.parseFromString(await cf.async('string'), 'application/xml');
    const textNodes = getByLocalName(cDoc, 'text');
    for (const tn of textNodes) {
      const t = getByLocalName(tn, 't')
        .map((n) => n.textContent ?? '')
        .join('')
        .trim();
      if (t) commentLines.push(t);
    }
  }
  const threadedCommentPaths = Object.keys(zip.files).filter((p) =>
    /^xl\/threadedComments\/threadedComment\d*\.xml$/i.test(p)
  );
  for (const tp of threadedCommentPaths) {
    const tf = zip.file(tp);
    if (!tf) continue;
    const tDoc = parser.parseFromString(await tf.async('string'), 'application/xml');
    for (const tn of getByLocalName(tDoc, 'text')) {
      const t = (tn.textContent ?? '').trim();
      if (t) commentLines.push(t);
    }
  }
  if (commentLines.length > 0) {
    cleanedSources.add('表格批注');
    textLines.push('[表格批注]');
    textLines.push(...commentLines);
  }

  const docPropsCount = await inspectDocPropsMetadata(zip);
  if (docPropsCount > 0) {
    cleanedSources.add('文档属性元数据');
  }
  const mediaInfo = inspectUneditableMedia(zip, 'xl');
  const hiddenReport: HiddenAreaReport = {
    cleanedCount: commentLines.length + docPropsCount,
    cleanedSources: [...cleanedSources],
    ...mediaInfo,
  };

  return {
    id: `doc_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
    fileName,
    kind: 'xlsx',
    plainText: textLines.join('\n').trim(),
    rawBuffer: buffer,
    sheets,
    hiddenReport,
    createdAt: Date.now(),
  };
}

export interface MaskXlsxOptions {
  scaleRawNumericCells?: boolean;
  projectId?: string;
}

/**
 * Mask an .xlsx file in place while preserving 100% of formatting, styles, charts & formulas!
 * - Rewrites sharedStrings.xml, inline strings, legacy & threaded comments
 * - Masks Sheet names in xl/workbook.xml (<=31 chars, illegal-char safe) and rewrites cross-sheet <f> & <definedNames>
 * - Skips formula cells, header-skipped columns, and styles.xml percentage/date formats when scaling numeric cells
 * - Emits session-level ExcelNumericSnapshot + embeds non-sensitive `dm_snapshot_id` in docProps/custom.xml
 * - Clears cached `<v>` on formula cells and guarantees `<calcPr fullCalcOnLoad="1"/>`
 */
export async function maskXlsxBuffer(
  buffer: ArrayBuffer,
  entities: EntityEntry[],
  moneyScale: MoneyScaleConfig,
  scaleOrOptions: boolean | MaskXlsxOptions = false
): Promise<{
  blob: Blob;
  buffer: ArrayBuffer;
  replacedCount: number;
  scaledCells: number;
  hiddenReport: HiddenAreaReport;
  snapshot?: ExcelNumericSnapshot;
}> {
  const opts: MaskXlsxOptions =
    typeof scaleOrOptions === 'boolean' ? { scaleRawNumericCells: scaleOrOptions } : scaleOrOptions;
  const scaleRawNumericCells = Boolean(opts.scaleRawNumericCells);

  const zip = await loadXlsxZip(buffer);
  const parser = new DOMParser();
  const serializer = new XMLSerializer();
  let replacedCount = 0;
  let scaledCells = 0;
  let hiddenCleanedCount = 0;
  const cleanedSources = new Set<string>();

  const nonScalableStyles = await parseNonScalableStyleIndices(zip);

  // 1. Mask xl/sharedStrings.xml & keep original sharedStrings for header detection
  const sharedStringsSnapshot: string[] = [];
  const ssFile = zip.file('xl/sharedStrings.xml');
  if (ssFile) {
    const ssDoc = parser.parseFromString(await ssFile.async('string'), 'application/xml');
    const siNodes = getByLocalName(ssDoc, 'si');
    let ssChanged = false;
    for (const si of siNodes) {
      const tNodes = getByLocalName(si, 't');
      if (tNodes.length === 0) {
        sharedStringsSnapshot.push('');
        continue;
      }
      const fullText = tNodes.map((t) => t.textContent ?? '').join('');
      sharedStringsSnapshot.push(fullText);
      if (!fullText) continue;
      const spans = buildMaskedSpans(fullText, entities, moneyScale);
      if (spans.length === 0) continue;
      if (
        rewriteParagraphRuns(
          tNodes,
          spans.map((s) => ({ start: s.start, end: s.end, value: s.replacement }))
        )
      ) {
        replacedCount += spans.length;
        ssChanged = true;
      }
    }
    if (ssChanged) {
      zip.file('xl/sharedStrings.xml', serializer.serializeToString(ssDoc));
    }
  }

  // 2. Mask Sheet names in xl/workbook.xml & collect renameMap for cross-sheet formula rewrite
  const wbFile = zip.file('xl/workbook.xml');
  let wbDoc: Document | null = null;
  let wbChanged = false;
  const originalSheetNames: string[] = [];
  const maskedSheetNames: string[] = [];
  const sheetRenameMap: Array<{ from: string; to: string }> = [];

  if (wbFile) {
    wbDoc = parser.parseFromString(await wbFile.async('string'), 'application/xml');
    const sheetEls = getByLocalName(wbDoc, 'sheet');
    const usedLower = new Set<string>();

    for (let i = 0; i < sheetEls.length; i++) {
      const el = sheetEls[i];
      const origName = el.getAttribute('name') || `Sheet${i + 1}`;
      originalSheetNames.push(origName);
      const { masked, count } = applyMaskedSpansToString(origName, entities, moneyScale);
      if (count > 0 && masked !== origName) {
        const safeName = sanitizeExcelSheetName(masked, usedLower, i);
        el.setAttribute('name', safeName);
        maskedSheetNames.push(safeName);
        if (safeName !== origName) {
          sheetRenameMap.push({ from: origName, to: safeName });
          replacedCount += count;
          hiddenCleanedCount += count;
          cleanedSources.add('工作表名称');
          wbChanged = true;
        }
      } else {
        usedLower.add(origName.toLowerCase());
        maskedSheetNames.push(origName);
      }
    }

    // Rewrite <definedNames> if any sheet was renamed
    if (sheetRenameMap.length > 0) {
      const definedNames = getByLocalName(wbDoc, 'definedName');
      for (const dn of definedNames) {
        const expr = dn.textContent ?? '';
        const rewritten = rewriteSheetReferencesInFormula(expr, sheetRenameMap);
        if (rewritten !== expr) {
          dn.textContent = rewritten;
          wbChanged = true;
        }
      }
    }
  }

  // 3. Mask inline strings, rewrite cross-sheet <f> formulas, and scale numeric cells with exact snapshot capture
  const sheetPaths = getOrderedSheetPaths(zip);
  let anyFormulaTouched = false;
  const snapshotCells: Record<string, { originalRaw: string; scaledValue: string }> = {};

  for (let sIdx = 0; sIdx < sheetPaths.length; sIdx++) {
    const path = sheetPaths[sIdx];
    const sFile = zip.file(path);
    if (!sFile) continue;
    const sDoc = parser.parseFromString(await sFile.async('string'), 'application/xml');
    const skippedCols = detectSkippedColumns(sDoc, sharedStringsSnapshot);
    const cells = getByLocalName(sDoc, 'c');
    let sheetChanged = false;

    for (const c of cells) {
      const type = c.getAttribute('t') || '';
      const ref = c.getAttribute('r') || '';
      const fEl = getByLocalName(c, 'f')[0];
      const vEl = getByLocalName(c, 'v')[0];

      // Rewrite cross-sheet references in formula cells regardless of numeric scaling
      if (fEl && sheetRenameMap.length > 0) {
        const expr = fEl.textContent ?? '';
        const rewritten = rewriteSheetReferencesInFormula(expr, sheetRenameMap);
        if (rewritten !== expr) {
          fEl.textContent = rewritten;
          if (vEl && vEl.parentNode) {
            vEl.parentNode.removeChild(vEl);
          }
          sheetChanged = true;
          anyFormulaTouched = true;
        }
      }

      if (type === 'inlineStr') {
        const tNodes = getByLocalName(c, 't');
        const fullText = tNodes.map((t) => t.textContent ?? '').join('');
        const spans = buildMaskedSpans(fullText, entities, moneyScale);
        if (spans.length > 0) {
          if (
            rewriteParagraphRuns(
              tNodes,
              spans.map((s) => ({ start: s.start, end: s.end, value: s.replacement }))
            )
          ) {
            replacedCount += spans.length;
            sheetChanged = true;
          }
        }
      } else if (scaleRawNumericCells && moneyScale.enabled && moneyScale.factor > 0) {
        if (fEl) {
          // Formula cell: clear cached value so Excel recalculates from scaled input cells
          if (vEl && vEl.parentNode) {
            vEl.parentNode.removeChild(vEl);
            sheetChanged = true;
            anyFormulaTouched = true;
          }
          continue;
        }

        const parsedRef = parseCellRef(ref);
        if (parsedRef && skippedCols.has(parsedRef.col)) continue;

        const styleAttr = c.getAttribute('s');
        if (styleAttr !== null && nonScalableStyles.has(Number(styleAttr))) continue;

        if ((!type || type === 'n') && vEl && vEl.textContent) {
          const originalRaw = vEl.textContent.trim();
          const num = Number(originalRaw);
          if (Number.isFinite(num) && num !== 0) {
            const scaledValue = cleanNumericScale(num * moneyScale.factor);
            vEl.textContent = scaledValue;
            if (ref) {
              snapshotCells[`${sIdx}!${ref.toUpperCase()}`] = { originalRaw, scaledValue };
            }
            scaledCells += 1;
            sheetChanged = true;
          }
        }
      }
    }

    if (sheetChanged) {
      zip.file(path, serializer.serializeToString(sDoc));
    }
  }

  // 4. Mask legacy comments (xl/comments*.xml) & threaded comments (xl/threadedComments/*.xml)
  const legacyCommentPaths = Object.keys(zip.files).filter((p) => /^xl\/comments\d*\.xml$/i.test(p));
  for (const cp of legacyCommentPaths) {
    const cf = zip.file(cp);
    if (!cf) continue;
    const cDoc = parser.parseFromString(await cf.async('string'), 'application/xml');
    let cChanged = false;

    for (const authorEl of getByLocalName(cDoc, 'author')) {
      const aVal = (authorEl.textContent ?? '').trim();
      if (aVal && aVal !== '匿名审阅人') {
        const { masked, count } = applyMaskedSpansToString(aVal, entities, moneyScale);
        authorEl.textContent = count > 0 ? masked : '匿名审阅人';
        hiddenCleanedCount += 1;
        cleanedSources.add('表格批注');
        cChanged = true;
      }
    }

    for (const textEl of getByLocalName(cDoc, 'text')) {
      const tNodes = getByLocalName(textEl, 't');
      if (tNodes.length === 0) continue;
      const fullText = tNodes.map((t) => t.textContent ?? '').join('');
      if (!fullText) continue;
      const spans = buildMaskedSpans(fullText, entities, moneyScale);
      if (spans.length > 0) {
        if (
          rewriteParagraphRuns(
            tNodes,
            spans.map((s) => ({ start: s.start, end: s.end, value: s.replacement }))
          )
        ) {
          replacedCount += spans.length;
          hiddenCleanedCount += spans.length;
          cleanedSources.add('表格批注');
          cChanged = true;
        }
      }
    }

    if (cChanged) {
      zip.file(cp, serializer.serializeToString(cDoc));
    }
  }

  const threadedCommentPaths = Object.keys(zip.files).filter((p) =>
    /^xl\/threadedComments\/threadedComment\d*\.xml$/i.test(p)
  );
  for (const tp of threadedCommentPaths) {
    const tf = zip.file(tp);
    if (!tf) continue;
    const tDoc = parser.parseFromString(await tf.async('string'), 'application/xml');
    let tChanged = false;
    for (const textEl of getByLocalName(tDoc, 'text')) {
      const fullText = textEl.textContent ?? '';
      if (!fullText) continue;
      const { masked, count } = applyMaskedSpansToString(fullText, entities, moneyScale);
      if (count > 0 && masked !== fullText) {
        textEl.textContent = masked;
        replacedCount += count;
        hiddenCleanedCount += count;
        cleanedSources.add('表格批注');
        tChanged = true;
      }
    }
    if (tChanged) {
      zip.file(tp, serializer.serializeToString(tDoc));
    }
  }

  // 5. Ensure Excel triggers full formula recalculation on open (creating <calcPr> if absent)
  if (wbDoc && (anyFormulaTouched || wbChanged)) {
    if (anyFormulaTouched) {
      ensureFullCalcOnLoad(wbDoc);
    }
    zip.file('xl/workbook.xml', serializer.serializeToString(wbDoc));
  }

  // 6. Clean docProps metadata while preserving our non-sensitive internal snapshot ID
  const propsCleaned = await cleanDocPropsMetadata(zip, {
    preserveCustomKeys: new Set([DM_SNAPSHOT_PROP_NAME]),
  });
  if (propsCleaned > 0) {
    hiddenCleanedCount += propsCleaned;
    cleanedSources.add('文档属性元数据');
  }

  // 7. Build session snapshot if numeric cells were scaled or sheet names were renamed
  let snapshot: ExcelNumericSnapshot | undefined;
  const hasSnapshotCells = Object.keys(snapshotCells).length > 0;
  const hasSheetRenames = sheetRenameMap.length > 0;
  if (hasSnapshotCells || hasSheetRenames) {
    const snapshotId = `snap_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
    snapshot = {
      snapshotId,
      projectId: opts.projectId || '',
      factor: moneyScale.factor,
      cells: snapshotCells,
      sheetNames: originalSheetNames.length > 0 ? originalSheetNames : undefined,
      maskedSheetNames: maskedSheetNames.length > 0 ? maskedSheetNames : undefined,
      updatedAt: Date.now(),
    };
    await writeSnapshotIdToZip(zip, snapshotId);
  }

  const mediaInfo = inspectUneditableMedia(zip, 'xl');
  const hiddenReport: HiddenAreaReport = {
    cleanedCount: hiddenCleanedCount,
    cleanedSources: [...cleanedSources],
    ...mediaInfo,
  };

  const outBuffer = await zip.generateAsync({ type: 'arraybuffer' });
  const blob = new Blob([outBuffer], {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  });
  return { blob, buffer: outBuffer, replacedCount, scaledCells, hiddenReport, snapshot };
}

function findMatchingSnapshot(
  embeddedId: string | null,
  snapshots: ExcelNumericSnapshot[] | undefined,
  moneyScale: MoneyScaleConfig
): ExcelNumericSnapshot | null {
  if (!snapshots || snapshots.length === 0) return null;
  if (embeddedId) {
    const direct = snapshots.find((s) => s.snapshotId === embeddedId);
    if (direct) return direct;
  }
  // Fallback: latest snapshot in current project with matching scale factor
  const sorted = [...snapshots].sort((a, b) => b.updatedAt - a.updatedAt);
  return (
    sorted.find((s) => Math.abs(s.factor - moneyScale.factor) < 1e-9) ??
    null
  );
}

/** Restore an LLM-edited .xlsx file in place (including Sheet names, cross-sheet formulas, comments & 0-drift snapshots) */
export async function restoreXlsxBuffer(
  buffer: ArrayBuffer,
  entities: EntityEntry[],
  moneyScale: MoneyScaleConfig,
  options: {
    includeFuzzy?: boolean;
    unscaleRawNumericCells?: boolean;
    snapshots?: ExcelNumericSnapshot[];
  } = {}
): Promise<{
  blob: Blob;
  buffer: ArrayBuffer;
  restoredCount: number;
  fuzzyCount: number;
  unscaledCells: number;
  exactSnapshotCells: number;
}> {
  const zip = await loadXlsxZip(buffer);
  const parser = new DOMParser();
  const serializer = new XMLSerializer();
  let restoredCount = 0;
  let fuzzyCount = 0;
  let unscaledCells = 0;
  let exactSnapshotCells = 0;

  const nonScalableStyles = await parseNonScalableStyleIndices(zip);
  const embeddedSnapshotId = await readSnapshotIdFromZip(zip);
  const matchedSnapshot = findMatchingSnapshot(embeddedSnapshotId, options.snapshots, moneyScale);

  // 1. Restore xl/sharedStrings.xml
  const sharedStringsSnapshot: string[] = [];
  const ssFile = zip.file('xl/sharedStrings.xml');
  if (ssFile) {
    const ssDoc = parser.parseFromString(await ssFile.async('string'), 'application/xml');
    const siNodes = getByLocalName(ssDoc, 'si');
    let ssChanged = false;
    for (const si of siNodes) {
      const tNodes = getByLocalName(si, 't');
      if (tNodes.length === 0) {
        sharedStringsSnapshot.push('');
        continue;
      }
      const fullText = tNodes.map((t) => t.textContent ?? '').join('');
      sharedStringsSnapshot.push(fullText);
      if (!fullText) continue;
      const res = analyzeRestore(fullText, entities, moneyScale);
      fuzzyCount += res.fuzzyCount;
      const active = res.matches.filter((m) => m.accepted || (options.includeFuzzy && m.kind === 'fuzzy'));
      if (active.length === 0) continue;
      if (
        rewriteParagraphRuns(
          tNodes,
          active.map((m) => ({ start: m.start, end: m.end, value: m.originalText }))
        )
      ) {
        restoredCount += active.length;
        ssChanged = true;
      }
    }
    if (ssChanged) {
      zip.file('xl/sharedStrings.xml', serializer.serializeToString(ssDoc));
    }
  }

  // 2. Restore Sheet names in xl/workbook.xml & collect reverse renameMap for cross-sheet formula rewrite
  const wbFile = zip.file('xl/workbook.xml');
  let wbDoc: Document | null = null;
  let wbChanged = false;
  const reverseRenameMap: Array<{ from: string; to: string }> = [];

  if (wbFile) {
    wbDoc = parser.parseFromString(await wbFile.async('string'), 'application/xml');
    const sheetEls = getByLocalName(wbDoc, 'sheet');
    const usedLower = new Set<string>();

    for (let i = 0; i < sheetEls.length; i++) {
      const el = sheetEls[i];
      const currentName = el.getAttribute('name') || `Sheet${i + 1}`;
      let targetName: string | null = null;

      // Prefer exact original sheet name recorded in matched snapshot when sheet name matches maskedSheetNames[i]
      if (
        matchedSnapshot?.sheetNames?.[i] &&
        matchedSnapshot.maskedSheetNames?.[i] === currentName &&
        matchedSnapshot.sheetNames[i] !== currentName
      ) {
        targetName = matchedSnapshot.sheetNames[i];
        restoredCount += 1;
      } else {
        const res = analyzeRestore(currentName, entities, moneyScale);
        fuzzyCount += res.fuzzyCount;
        const active = res.matches.filter((m) => m.accepted || (options.includeFuzzy && m.kind === 'fuzzy'));
        if (active.length > 0) {
          let rebuilt = currentName;
          const sorted = [...active].sort((a, b) => b.start - a.start);
          for (const m of sorted) {
            rebuilt = rebuilt.slice(0, m.start) + m.originalText + rebuilt.slice(m.end);
          }
          targetName = rebuilt;
          restoredCount += active.length;
        }
      }

      if (targetName && targetName !== currentName) {
        const safeRestored = sanitizeExcelSheetName(targetName, usedLower, i);
        el.setAttribute('name', safeRestored);
        if (safeRestored !== currentName) {
          reverseRenameMap.push({ from: currentName, to: safeRestored });
          wbChanged = true;
        }
      } else {
        usedLower.add(currentName.toLowerCase());
      }
    }

    if (reverseRenameMap.length > 0) {
      const definedNames = getByLocalName(wbDoc, 'definedName');
      for (const dn of definedNames) {
        const expr = dn.textContent ?? '';
        const rewritten = rewriteSheetReferencesInFormula(expr, reverseRenameMap);
        if (rewritten !== expr) {
          dn.textContent = rewritten;
          wbChanged = true;
        }
      }
    }
  }

  // 3. Restore inline strings, rewrite cross-sheet <f> formulas, and unscale numeric cells (0-drift snapshot first)
  const sheetPaths = getOrderedSheetPaths(zip);
  let anyFormulaTouched = false;

  for (let sIdx = 0; sIdx < sheetPaths.length; sIdx++) {
    const path = sheetPaths[sIdx];
    const sFile = zip.file(path);
    if (!sFile) continue;
    const sDoc = parser.parseFromString(await sFile.async('string'), 'application/xml');
    const skippedCols = detectSkippedColumns(sDoc, sharedStringsSnapshot);
    const cells = getByLocalName(sDoc, 'c');
    let sheetChanged = false;

    for (const c of cells) {
      const type = c.getAttribute('t') || '';
      const ref = c.getAttribute('r') || '';
      const fEl = getByLocalName(c, 'f')[0];
      const vEl = getByLocalName(c, 'v')[0];

      if (fEl && reverseRenameMap.length > 0) {
        const expr = fEl.textContent ?? '';
        const rewritten = rewriteSheetReferencesInFormula(expr, reverseRenameMap);
        if (rewritten !== expr) {
          fEl.textContent = rewritten;
          if (vEl && vEl.parentNode) {
            vEl.parentNode.removeChild(vEl);
          }
          sheetChanged = true;
          anyFormulaTouched = true;
        }
      }

      if (type === 'inlineStr') {
        const tNodes = getByLocalName(c, 't');
        const fullText = tNodes.map((t) => t.textContent ?? '').join('');
        const res = analyzeRestore(fullText, entities, moneyScale);
        fuzzyCount += res.fuzzyCount;
        const active = res.matches.filter((m) => m.accepted || (options.includeFuzzy && m.kind === 'fuzzy'));
        if (active.length > 0) {
          if (
            rewriteParagraphRuns(
              tNodes,
              active.map((m) => ({ start: m.start, end: m.end, value: m.originalText }))
            )
          ) {
            restoredCount += active.length;
            sheetChanged = true;
          }
        }
      } else if (options.unscaleRawNumericCells && moneyScale.enabled && moneyScale.factor > 0) {
        if (fEl) {
          if (vEl && vEl.parentNode) {
            vEl.parentNode.removeChild(vEl);
            sheetChanged = true;
            anyFormulaTouched = true;
          }
          continue;
        }

        const parsedRef = parseCellRef(ref);
        if (parsedRef && skippedCols.has(parsedRef.col)) continue;

        const styleAttr = c.getAttribute('s');
        if (styleAttr !== null && nonScalableStyles.has(Number(styleAttr))) continue;

        if ((!type || type === 'n') && vEl && vEl.textContent) {
          const currentStr = vEl.textContent.trim();
          const num = Number(currentStr);
          if (Number.isFinite(num) && num !== 0) {
            const snapKey = ref ? `${sIdx}!${ref.toUpperCase()}` : '';
            const snapEntry = snapKey ? matchedSnapshot?.cells[snapKey] : undefined;
            if (
              snapEntry &&
              (currentStr === snapEntry.scaledValue ||
                Math.abs(num - Number(snapEntry.scaledValue)) < 1e-6)
            ) {
              vEl.textContent = snapEntry.originalRaw;
              exactSnapshotCells += 1;
              unscaledCells += 1;
              sheetChanged = true;
            } else {
              vEl.textContent = cleanNumericScale(num / moneyScale.factor);
              unscaledCells += 1;
              sheetChanged = true;
            }
          }
        }
      }
    }

    if (sheetChanged) {
      zip.file(path, serializer.serializeToString(sDoc));
    }
  }

  // 4. Restore legacy & threaded comments
  const legacyCommentPaths = Object.keys(zip.files).filter((p) => /^xl\/comments\d*\.xml$/i.test(p));
  for (const cp of legacyCommentPaths) {
    const cf = zip.file(cp);
    if (!cf) continue;
    const cDoc = parser.parseFromString(await cf.async('string'), 'application/xml');
    let cChanged = false;
    for (const textEl of getByLocalName(cDoc, 'text')) {
      const tNodes = getByLocalName(textEl, 't');
      if (tNodes.length === 0) continue;
      const fullText = tNodes.map((t) => t.textContent ?? '').join('');
      if (!fullText) continue;
      const res = analyzeRestore(fullText, entities, moneyScale);
      fuzzyCount += res.fuzzyCount;
      const active = res.matches.filter((m) => m.accepted || (options.includeFuzzy && m.kind === 'fuzzy'));
      if (active.length > 0) {
        if (
          rewriteParagraphRuns(
            tNodes,
            active.map((m) => ({ start: m.start, end: m.end, value: m.originalText }))
          )
        ) {
          restoredCount += active.length;
          cChanged = true;
        }
      }
    }
    if (cChanged) {
      zip.file(cp, serializer.serializeToString(cDoc));
    }
  }

  const threadedCommentPaths = Object.keys(zip.files).filter((p) =>
    /^xl\/threadedComments\/threadedComment\d*\.xml$/i.test(p)
  );
  for (const tp of threadedCommentPaths) {
    const tf = zip.file(tp);
    if (!tf) continue;
    const tDoc = parser.parseFromString(await tf.async('string'), 'application/xml');
    let tChanged = false;
    for (const textEl of getByLocalName(tDoc, 'text')) {
      const fullText = textEl.textContent ?? '';
      if (!fullText) continue;
      const res = analyzeRestore(fullText, entities, moneyScale);
      fuzzyCount += res.fuzzyCount;
      const active = res.matches.filter((m) => m.accepted || (options.includeFuzzy && m.kind === 'fuzzy'));
      if (active.length > 0) {
        let rebuilt = fullText;
        const sorted = [...active].sort((a, b) => b.start - a.start);
        for (const m of sorted) {
          rebuilt = rebuilt.slice(0, m.start) + m.originalText + rebuilt.slice(m.end);
        }
        textEl.textContent = rebuilt;
        restoredCount += active.length;
        tChanged = true;
      }
    }
    if (tChanged) {
      zip.file(tp, serializer.serializeToString(tDoc));
    }
  }

  if (wbDoc && (anyFormulaTouched || wbChanged)) {
    if (anyFormulaTouched) {
      ensureFullCalcOnLoad(wbDoc);
    }
    zip.file('xl/workbook.xml', serializer.serializeToString(wbDoc));
  }

  const outBuffer = await zip.generateAsync({ type: 'arraybuffer' });
  const blob = new Blob([outBuffer], {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  });
  return { blob, buffer: outBuffer, restoredCount, fuzzyCount, unscaledCells, exactSnapshotCells };
}
