import JSZip from 'jszip';
import { buildMaskedSpans } from './masker';
import { analyzeRestore } from './restorer';
import type { EntityEntry, MoneyScaleConfig, ParsedDocument } from './types';

const WORD_XML_PATTERN = /^word\/(document|header\d*|footer\d*|footnotes|endnotes|comments)\.xml$/;

interface RunSlice {
  node: Element;
  start: number;
  end: number;
  text: string;
}

/**
 * Apply span replacements across potentially split `<w:t>` XML run nodes inside a `<w:p>` paragraph.
 * Preserves all `<w:rPr>` formatting, tables, styles, headers, footers, and comments!
 */
export function rewriteParagraphRuns(
  tNodes: Element[],
  replacements: Array<{ start: number; end: number; value: string }>
): boolean {
  if (tNodes.length === 0 || replacements.length === 0) return false;

  // Build run offset map
  const slices: RunSlice[] = [];
  let cursor = 0;
  for (const node of tNodes) {
    const text = node.textContent ?? '';
    slices.push({ node, start: cursor, end: cursor + text.length, text });
    cursor += text.length;
  }

  // Apply replacements from right to left so earlier offsets never shift
  const sorted = [...replacements].sort((a, b) => b.start - a.start);
  let mutated = false;

  for (const rep of sorted) {
    if (rep.start >= rep.end) continue;
    // Find all run slices overlapping [rep.start, rep.end)
    const touched = slices.filter((s) => s.end > rep.start && s.start < rep.end);
    if (touched.length === 0) continue;

    for (let i = 0; i < touched.length; i++) {
      const s = touched[i];
      const localStart = Math.max(0, rep.start - s.start);
      const localEnd = Math.min(s.text.length, rep.end - s.start);
      const before = s.text.slice(0, localStart);
      const after = s.text.slice(localEnd);
      if (i === 0) {
        s.text = before + rep.value + after;
      } else {
        s.text = before + after;
      }
      mutated = true;
    }
  }

  if (mutated) {
    for (const s of slices) {
      s.node.textContent = s.text;
      if (/^\s|\s$/.test(s.text)) {
        s.node.setAttribute('xml:space', 'preserve');
      }
    }
  }
  return mutated;
}

function getElementsByLocalName(root: Document | Element, localName: string): Element[] {
  const all = root.getElementsByTagName('*');
  const out: Element[] = [];
  for (let i = 0; i < all.length; i++) {
    const el = all[i];
    if (el.localName === localName || el.nodeName === `w:${localName}` || el.nodeName === localName) {
      out.push(el);
    }
  }
  return out;
}

/** Parse a .docx ArrayBuffer locally in the browser and extract clean readable text */
export async function parseDocx(buffer: ArrayBuffer, fileName: string): Promise<ParsedDocument> {
  const zip = await JSZip.loadAsync(buffer);
  const docFile = zip.file('word/document.xml');
  if (!docFile) {
    throw new Error('无效的 Word 文件：缺少 word/document.xml');
  }

  const parser = new DOMParser();
  const paragraphs: string[] = [];

  const targetPaths = Object.keys(zip.files)
    .filter((p) => WORD_XML_PATTERN.test(p))
    .sort((a, b) => (a === 'word/document.xml' ? -1 : b === 'word/document.xml' ? 1 : a.localeCompare(b)));

  for (const path of targetPaths) {
    const file = zip.file(path);
    if (!file) continue;
    const xmlStr = await file.async('string');
    const doc = parser.parseFromString(xmlStr, 'application/xml');
    const pNodes = getElementsByLocalName(doc, 'p');
    for (const p of pNodes) {
      const tNodes = getElementsByLocalName(p, 't');
      const line = tNodes.map((t) => t.textContent ?? '').join('');
      if (line.trim().length > 0) {
        paragraphs.push(line);
      }
    }
  }

  return {
    id: `doc_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
    fileName,
    kind: 'docx',
    plainText: paragraphs.join('\n\n'),
    rawBuffer: buffer,
    createdAt: Date.now(),
  };
}

/** Mask a .docx file in place while preserving 100% of formatting, tables, headers & footers */
export async function maskDocxBuffer(
  buffer: ArrayBuffer,
  entities: EntityEntry[],
  moneyScale: MoneyScaleConfig
): Promise<{ blob: Blob; buffer: ArrayBuffer; replacedCount: number }> {
  const zip = await JSZip.loadAsync(buffer);
  const parser = new DOMParser();
  const serializer = new XMLSerializer();
  let replacedCount = 0;

  const targetPaths = Object.keys(zip.files).filter((p) => WORD_XML_PATTERN.test(p));
  for (const path of targetPaths) {
    const file = zip.file(path);
    if (!file) continue;
    const xmlStr = await file.async('string');
    const doc = parser.parseFromString(xmlStr, 'application/xml');
    const pNodes = getElementsByLocalName(doc, 'p');
    let fileChanged = false;

    for (const p of pNodes) {
      const tNodes = getElementsByLocalName(p, 't');
      if (tNodes.length === 0) continue;
      const fullText = tNodes.map((t) => t.textContent ?? '').join('');
      if (!fullText) continue;

      const spans = buildMaskedSpans(fullText, entities, moneyScale);
      if (spans.length === 0) continue;

      const changed = rewriteParagraphRuns(
        tNodes,
        spans.map((s) => ({ start: s.start, end: s.end, value: s.replacement }))
      );
      if (changed) {
        replacedCount += spans.length;
        fileChanged = true;
      }
    }

    if (fileChanged) {
      zip.file(path, serializer.serializeToString(doc));
    }
  }

  const outBuffer = await zip.generateAsync({ type: 'arraybuffer' });
  const blob = new Blob([outBuffer], {
    type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  });
  return { blob, buffer: outBuffer, replacedCount };
}

/** Restore an LLM-edited .docx file in place (exact + optional fuzzy matches + scaled money) */
export async function restoreDocxBuffer(
  buffer: ArrayBuffer,
  entities: EntityEntry[],
  moneyScale: MoneyScaleConfig,
  includeFuzzy = false
): Promise<{ blob: Blob; buffer: ArrayBuffer; restoredCount: number; fuzzyCount: number }> {
  const zip = await JSZip.loadAsync(buffer);
  const parser = new DOMParser();
  const serializer = new XMLSerializer();
  let restoredCount = 0;
  let fuzzyCount = 0;

  const targetPaths = Object.keys(zip.files).filter((p) => WORD_XML_PATTERN.test(p));
  for (const path of targetPaths) {
    const file = zip.file(path);
    if (!file) continue;
    const xmlStr = await file.async('string');
    const doc = parser.parseFromString(xmlStr, 'application/xml');
    const pNodes = getElementsByLocalName(doc, 'p');
    let fileChanged = false;

    for (const p of pNodes) {
      const tNodes = getElementsByLocalName(p, 't');
      if (tNodes.length === 0) continue;
      const fullText = tNodes.map((t) => t.textContent ?? '').join('');
      if (!fullText) continue;

      const res = analyzeRestore(fullText, entities, moneyScale);
      fuzzyCount += res.fuzzyCount;
      const active = res.matches.filter((m) => m.accepted || (includeFuzzy && m.kind === 'fuzzy'));
      if (active.length === 0) continue;

      const changed = rewriteParagraphRuns(
        tNodes,
        active.map((m) => ({ start: m.start, end: m.end, value: m.originalText }))
      );
      if (changed) {
        restoredCount += active.length;
        fileChanged = true;
      }
    }

    if (fileChanged) {
      zip.file(path, serializer.serializeToString(doc));
    }
  }

  const outBuffer = await zip.generateAsync({ type: 'arraybuffer' });
  const blob = new Blob([outBuffer], {
    type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  });
  return { blob, buffer: outBuffer, restoredCount, fuzzyCount };
}
