import JSZip from 'jszip';
import { rewriteParagraphRuns } from './docxProcessor';
import { buildMaskedSpans } from './masker';
import { analyzeRestore } from './restorer';
import type { EntityEntry, MoneyScaleConfig, ParsedDocument, SheetPreview } from './types';

function getByLocalName(root: Document | Element, localName: string): Element[] {
  const all = root.getElementsByTagName('*');
  const out: Element[] = [];
  for (let i = 0; i < all.length; i++) {
    const el = all[i];
    if (el.localName === localName || el.nodeName === localName) {
      out.push(el);
    }
  }
  return out;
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
  const m = ref.match(/^([A-Z]+)(\d+)$/);
  if (!m) return null;
  return { col: colLettersToIndex(m[1]), row: Number(m[2]) - 1 };
}

const SKIP_COLUMN_HEADER_RE = /^(?:序号|编号|年份|年度|月份|日期|排名|次序|ID|No\.?|Year|Month)$/i;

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
  scaleRawNumericCells: boolean
): { scaled: boolean; value: string } {
  if (!scaleRawNumericCells || !moneyScale.enabled || !(moneyScale.factor > 0)) {
    return { scaled: false, value: cell };
  }
  if (rowIdx === 0 || skippedCols.has(colIdx)) {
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
    lines.push(`### 工作表：${sheet.name}`);
    const skippedCols = getSkippedExcelColumnIndices(sheet.rows);
    for (let rIdx = 0; rIdx < sheet.rows.length; rIdx++) {
      const row = sheet.rows[rIdx];
      const outRow = row.map((cell, cIdx) => {
        const spans = buildMaskedSpans(cell, entities, moneyScale);
        if (spans.length > 0) {
          let out = '';
          let cursor = 0;
          for (const sp of spans) {
            usedEntityIds.add(sp.entityId);
            out += cell.slice(cursor, sp.start) + sp.replacement;
            cursor = sp.end;
          }
          out += cell.slice(cursor);
          return out;
        }
        const scaledRes = scaleExcelCellValue(
          cell,
          rIdx,
          cIdx,
          skippedCols,
          moneyScale,
          scaleRawNumericCells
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

/** Parse .xlsx ArrayBuffer locally, extracting sheet preview tables and combined text */
export async function parseXlsx(buffer: ArrayBuffer, fileName: string): Promise<ParsedDocument> {
  const zip = await JSZip.loadAsync(buffer);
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

  // 2. Read sheet names from xl/workbook.xml
  const sheetNames: string[] = [];
  const wbFile = zip.file('xl/workbook.xml');
  if (wbFile) {
    const wbDoc = parser.parseFromString(await wbFile.async('string'), 'application/xml');
    const sheets = getByLocalName(wbDoc, 'sheet');
    for (const s of sheets) {
      sheetNames.push(s.getAttribute('name') || `Sheet${sheetNames.length + 1}`);
    }
  }

  // 3. Read worksheet XML files in numeric order
  const sheetPaths = Object.keys(zip.files)
    .filter((p) => /^xl\/worksheets\/sheet\d+\.xml$/.test(p))
    .sort((a, b) => {
      const na = Number(a.match(/sheet(\d+)\.xml/)?.[1] || 0);
      const nb = Number(b.match(/sheet(\d+)\.xml/)?.[1] || 0);
      return na - nb;
    });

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
    let maxCol = 0;

    for (const rowEl of rowNodes) {
      const cells = getByLocalName(rowEl, 'c');
      const rowArr: string[] = [];
      for (const c of cells) {
        const ref = c.getAttribute('r') || '';
        const parsedRef = parseCellRef(ref);
        const colIdx = parsedRef ? parsedRef.col : rowArr.length;
        const type = c.getAttribute('t') || '';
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
    });

    textLines.push(`### 工作表：${name}`);
    for (const r of normalized) {
      textLines.push(r.join(' | '));
    }
    textLines.push('');
  }

  return {
    id: `doc_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
    fileName,
    kind: 'xlsx',
    plainText: textLines.join('\n').trim(),
    rawBuffer: buffer,
    sheets,
    createdAt: Date.now(),
  };
}

/**
 * Mask an .xlsx file in place while preserving 100% of formatting, styles, charts & formulas!
 * - Rewrites sharedStrings.xml & inline strings using entity mappings
 * - Optionally scales raw numeric cells (ONLY non-formula cells) when moneyScale.enabled
 * - Clears cached `<v>` on formula cells and sets `fullCalcOnLoad="1"` so Excel recalculates formulas automatically!
 */
export async function maskXlsxBuffer(
  buffer: ArrayBuffer,
  entities: EntityEntry[],
  moneyScale: MoneyScaleConfig,
  scaleRawNumericCells = false
): Promise<{ blob: Blob; buffer: ArrayBuffer; replacedCount: number; scaledCells: number }> {
  const zip = await JSZip.loadAsync(buffer);
  const parser = new DOMParser();
  const serializer = new XMLSerializer();
  let replacedCount = 0;
  let scaledCells = 0;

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

  // 2. Mask inline strings & optionally scale numeric cells in worksheets
  const sheetPaths = Object.keys(zip.files).filter((p) => /^xl\/worksheets\/sheet\d+\.xml$/.test(p));
  let anyFormulaCleared = false;

  for (const path of sheetPaths) {
    const sFile = zip.file(path);
    if (!sFile) continue;
    const sDoc = parser.parseFromString(await sFile.async('string'), 'application/xml');
    const skippedCols = detectSkippedColumns(sDoc, sharedStringsSnapshot);
    const cells = getByLocalName(sDoc, 'c');
    let sheetChanged = false;

    for (const c of cells) {
      const type = c.getAttribute('t') || '';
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
        const parsedRef = parseCellRef(c.getAttribute('r') || '');
        if (parsedRef && skippedCols.has(parsedRef.col)) continue;
        const fEl = getByLocalName(c, 'f')[0];
        const vEl = getByLocalName(c, 'v')[0];
        if (fEl) {
          // Formula cell: clear cached value so Excel recalculates from scaled input cells!
          if (vEl && vEl.parentNode) {
            vEl.parentNode.removeChild(vEl);
            sheetChanged = true;
            anyFormulaCleared = true;
          }
        } else if ((!type || type === 'n') && vEl && vEl.textContent) {
          const num = Number(vEl.textContent);
          if (Number.isFinite(num) && num !== 0) {
            vEl.textContent = cleanNumericScale(num * moneyScale.factor);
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

  // 3. Ensure Excel triggers full formula recalculation on open if numeric cells were scaled
  if (anyFormulaCleared) {
    const wbFile = zip.file('xl/workbook.xml');
    if (wbFile) {
      const wbDoc = parser.parseFromString(await wbFile.async('string'), 'application/xml');
      const calcPr = getByLocalName(wbDoc, 'calcPr')[0];
      if (calcPr) {
        calcPr.setAttribute('fullCalcOnLoad', '1');
        zip.file('xl/workbook.xml', serializer.serializeToString(wbDoc));
      }
    }
  }

  const outBuffer = await zip.generateAsync({ type: 'arraybuffer' });
  const blob = new Blob([outBuffer], {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  });
  return { blob, buffer: outBuffer, replacedCount, scaledCells };
}

/** Restore an LLM-edited .xlsx file in place */
export async function restoreXlsxBuffer(
  buffer: ArrayBuffer,
  entities: EntityEntry[],
  moneyScale: MoneyScaleConfig,
  options: { includeFuzzy?: boolean; unscaleRawNumericCells?: boolean } = {}
): Promise<{ blob: Blob; buffer: ArrayBuffer; restoredCount: number; fuzzyCount: number; unscaledCells: number }> {
  const zip = await JSZip.loadAsync(buffer);
  const parser = new DOMParser();
  const serializer = new XMLSerializer();
  let restoredCount = 0;
  let fuzzyCount = 0;
  let unscaledCells = 0;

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

  const sheetPaths = Object.keys(zip.files).filter((p) => /^xl\/worksheets\/sheet\d+\.xml$/.test(p));
  let anyFormulaCleared = false;

  for (const path of sheetPaths) {
    const sFile = zip.file(path);
    if (!sFile) continue;
    const sDoc = parser.parseFromString(await sFile.async('string'), 'application/xml');
    const skippedCols = detectSkippedColumns(sDoc, sharedStringsSnapshot);
    const cells = getByLocalName(sDoc, 'c');
    let sheetChanged = false;

    for (const c of cells) {
      const type = c.getAttribute('t') || '';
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
        const parsedRef = parseCellRef(c.getAttribute('r') || '');
        if (parsedRef && skippedCols.has(parsedRef.col)) continue;
        const fEl = getByLocalName(c, 'f')[0];
        const vEl = getByLocalName(c, 'v')[0];
        if (fEl) {
          if (vEl && vEl.parentNode) {
            vEl.parentNode.removeChild(vEl);
            sheetChanged = true;
            anyFormulaCleared = true;
          }
        } else if ((!type || type === 'n') && vEl && vEl.textContent) {
          const num = Number(vEl.textContent);
          if (Number.isFinite(num) && num !== 0) {
            vEl.textContent = cleanNumericScale(num / moneyScale.factor);
            unscaledCells += 1;
            sheetChanged = true;
          }
        }
      }
    }

    if (sheetChanged) {
      zip.file(path, serializer.serializeToString(sDoc));
    }
  }

  if (anyFormulaCleared) {
    const wbFile = zip.file('xl/workbook.xml');
    if (wbFile) {
      const wbDoc = parser.parseFromString(await wbFile.async('string'), 'application/xml');
      const calcPr = getByLocalName(wbDoc, 'calcPr')[0];
      if (calcPr) {
        calcPr.setAttribute('fullCalcOnLoad', '1');
        zip.file('xl/workbook.xml', serializer.serializeToString(wbDoc));
      }
    }
  }

  const outBuffer = await zip.generateAsync({ type: 'arraybuffer' });
  const blob = new Blob([outBuffer], {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  });
  return { blob, buffer: outBuffer, restoredCount, fuzzyCount, unscaledCells };
}
