import JSZip from 'jszip';
import { buildMaskedSpans } from './masker';
import {
  cleanDocPropsMetadata,
  getElementsByLocalName,
  inspectDocPropsMetadata,
  inspectUneditableMedia,
  isOleCompoundBinary,
  isZipArchive,
} from './ooxmlUtils';
import { analyzeRestore } from './restorer';
import type { EntityEntry, HiddenAreaReport, MoneyScaleConfig, ParsedDocument } from './types';

const WORD_XML_PATTERN = /^word\/(document|header\d*|footer\d*|footnotes|endnotes|comments)\.xml$/;

interface RunSlice {
  node: Element;
  start: number;
  end: number;
  text: string;
}

/**
 * Apply span replacements across potentially split `<w:t>` / `<w:delText>` XML run nodes inside a `<w:p>` paragraph.
 * Preserves all `<w:rPr>` formatting, tables, styles, headers, footers, revisions, and comments!
 */
export function rewriteParagraphRuns(
  tNodes: Element[],
  replacements: Array<{ start: number; end: number; value: string }>
): boolean {
  if (tNodes.length === 0 || replacements.length === 0) return false;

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

/**
 * Collect `<w:t>` or `<w:delText>` nodes whose nearest ancestor `<w:p>` is `paragraph`,
 * avoiding double-processing paragraphs nested inside `<w:txbxContent>` text boxes.
 */
function getDirectParagraphTextNodes(paragraph: Element, localName: 't' | 'delText'): Element[] {
  const candidates = getElementsByLocalName(paragraph, localName);
  const out: Element[] = [];
  for (const node of candidates) {
    let parent = node.parentNode as Element | null;
    while (parent && parent !== paragraph) {
      const parentLocal = parent.localName || parent.nodeName.replace(/^[^:]+:/, '');
      if (parentLocal === 'p') {
        parent = null;
        break;
      }
      parent = parent.parentNode as Element | null;
    }
    if (parent === paragraph) {
      out.push(node);
    }
  }
  return out;
}

function getAuthorAttrName(el: Element): string | null {
  if (el.hasAttribute('w:author')) return 'w:author';
  if (el.hasAttribute('author')) return 'author';
  return null;
}

function countAuthorAttributes(doc: Document): number {
  const all = doc.getElementsByTagName('*');
  let count = 0;
  for (let i = 0; i < all.length; i++) {
    const attrName = getAuthorAttrName(all[i]);
    if (attrName && (all[i].getAttribute(attrName) || '').trim().length > 0) {
      count += 1;
    }
  }
  return count;
}

function sanitizeAuthorAttributes(
  doc: Document,
  entities: EntityEntry[],
  moneyScale: MoneyScaleConfig
): number {
  const all = doc.getElementsByTagName('*');
  let count = 0;
  for (let i = 0; i < all.length; i++) {
    const el = all[i];
    const attrName = getAuthorAttrName(el);
    if (!attrName) continue;
    const val = (el.getAttribute(attrName) || '').trim();
    if (!val || val === '匿名审阅人') continue;

    const spans = buildMaskedSpans(val, entities, moneyScale);
    if (spans.length > 0) {
      let masked = val;
      const sorted = [...spans].sort((a, b) => b.start - a.start);
      for (const s of sorted) {
        masked = masked.slice(0, s.start) + s.replacement + masked.slice(s.end);
      }
      el.setAttribute(attrName, masked);
    } else {
      el.setAttribute(attrName, '匿名审阅人');
    }
    count += 1;
  }
  return count;
}

async function loadDocxZip(buffer: ArrayBuffer): Promise<JSZip> {
  if (isOleCompoundBinary(buffer)) {
    throw new Error(
      '该 Word 文件可能已设置打开密码加密保护（或为老版 .doc 文件改名），无法直接解析。请先在 Word / WPS 中解除打开密码并另存为标准 .docx 后再导入。'
    );
  }
  if (!isZipArchive(buffer)) {
    throw new Error('无法解析该 Word 文件：文件可能已损坏或不是标准 .docx 格式。');
  }
  try {
    return await JSZip.loadAsync(buffer);
  } catch {
    throw new Error('该 Word 文件压缩结构已损坏或受加密保护，无法解析。请尝试在 Word / WPS 中重新另存为 .docx。');
  }
}

/** Parse a .docx ArrayBuffer locally in the browser and extract clean readable text + hidden-area audit */
export async function parseDocx(buffer: ArrayBuffer, fileName: string): Promise<ParsedDocument> {
  const zip = await loadDocxZip(buffer);
  const docFile = zip.file('word/document.xml');
  if (!docFile) {
    throw new Error('无效的 Word 文件：缺少 word/document.xml，请确认文件未损坏。');
  }

  const parser = new DOMParser();
  const paragraphs: string[] = [];
  const deletedRevisions: string[] = [];
  let hiddenPartsCount = 0;
  let delTextCount = 0;
  let authorAttrCount = 0;
  const cleanedSources = new Set<string>();

  const targetPaths = Object.keys(zip.files)
    .filter((p) => WORD_XML_PATTERN.test(p))
    .sort((a, b) => (a === 'word/document.xml' ? -1 : b === 'word/document.xml' ? 1 : a.localeCompare(b)));

  for (const path of targetPaths) {
    const file = zip.file(path);
    if (!file) continue;
    const xmlStr = await file.async('string');
    const doc = parser.parseFromString(xmlStr, 'application/xml');
    const isHiddenPart = path !== 'word/document.xml';

    const authorsInPart = countAuthorAttributes(doc);
    if (authorsInPart > 0) {
      authorAttrCount += authorsInPart;
      cleanedSources.add('修订/批注作者');
    }

    const pNodes = getElementsByLocalName(doc, 'p');
    for (const p of pNodes) {
      const tNodes = getDirectParagraphTextNodes(p, 't');
      const line = tNodes.map((t) => t.textContent ?? '').join('');
      if (line.trim().length > 0) {
        paragraphs.push(line);
        if (isHiddenPart) {
          hiddenPartsCount += 1;
          if (/header|footer/i.test(path)) cleanedSources.add('页眉/页脚');
          else if (/comments/i.test(path)) cleanedSources.add('批注');
          else cleanedSources.add('脚注/尾注');
        }
      }

      const delNodes = getDirectParagraphTextNodes(p, 'delText');
      const delLine = delNodes.map((t) => t.textContent ?? '').join('');
      if (delLine.trim().length > 0) {
        deletedRevisions.push(delLine);
        delTextCount += 1;
        cleanedSources.add('修订删除记录');
      }
    }
  }

  const docPropsCount = await inspectDocPropsMetadata(zip);
  if (docPropsCount > 0) {
    cleanedSources.add('文档属性元数据');
  }

  const mediaInfo = inspectUneditableMedia(zip, 'word');
  const hiddenReport: HiddenAreaReport = {
    cleanedCount: hiddenPartsCount + delTextCount + authorAttrCount + docPropsCount,
    cleanedSources: [...cleanedSources],
    ...mediaInfo,
  };

  let plainText = paragraphs.join('\n\n');
  if (deletedRevisions.length > 0) {
    plainText = `${plainText}\n\n[修订删除记录]\n${deletedRevisions.join('\n')}`.trim();
  }

  return {
    id: `doc_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
    fileName,
    kind: 'docx',
    plainText,
    rawBuffer: buffer,
    hiddenReport,
    createdAt: Date.now(),
  };
}

/** Mask a .docx file in place while preserving 100% of formatting, tables, headers, footers, revisions & docProps cleanliness */
export async function maskDocxBuffer(
  buffer: ArrayBuffer,
  entities: EntityEntry[],
  moneyScale: MoneyScaleConfig
): Promise<{ blob: Blob; buffer: ArrayBuffer; replacedCount: number; hiddenReport: HiddenAreaReport }> {
  const zip = await loadDocxZip(buffer);
  const parser = new DOMParser();
  const serializer = new XMLSerializer();
  let replacedCount = 0;
  let hiddenCleanedCount = 0;
  const cleanedSources = new Set<string>();

  const targetPaths = Object.keys(zip.files).filter((p) => WORD_XML_PATTERN.test(p));
  for (const path of targetPaths) {
    const file = zip.file(path);
    if (!file) continue;
    const xmlStr = await file.async('string');
    const doc = parser.parseFromString(xmlStr, 'application/xml');
    const isHiddenPart = path !== 'word/document.xml';
    let fileChanged = false;

    const sanitizedAuthors = sanitizeAuthorAttributes(doc, entities, moneyScale);
    if (sanitizedAuthors > 0) {
      hiddenCleanedCount += sanitizedAuthors;
      cleanedSources.add('修订/批注作者');
      fileChanged = true;
    }

    const pNodes = getElementsByLocalName(doc, 'p');
    for (const p of pNodes) {
      // 1. Standard text runs <w:t>
      const tNodes = getDirectParagraphTextNodes(p, 't');
      if (tNodes.length > 0) {
        const fullText = tNodes.map((t) => t.textContent ?? '').join('');
        if (fullText) {
          const spans = buildMaskedSpans(fullText, entities, moneyScale);
          if (spans.length > 0) {
            const changed = rewriteParagraphRuns(
              tNodes,
              spans.map((s) => ({ start: s.start, end: s.end, value: s.replacement }))
            );
            if (changed) {
              replacedCount += spans.length;
              if (isHiddenPart) {
                hiddenCleanedCount += spans.length;
                if (/header|footer/i.test(path)) cleanedSources.add('页眉/页脚');
                else if (/comments/i.test(path)) cleanedSources.add('批注');
                else cleanedSources.add('脚注/尾注');
              }
              fileChanged = true;
            }
          }
        }
      }

      // 2. Tracked deletion runs <w:delText>
      const delNodes = getDirectParagraphTextNodes(p, 'delText');
      if (delNodes.length > 0) {
        const delText = delNodes.map((t) => t.textContent ?? '').join('');
        if (delText) {
          const spans = buildMaskedSpans(delText, entities, moneyScale);
          if (spans.length > 0) {
            const changed = rewriteParagraphRuns(
              delNodes,
              spans.map((s) => ({ start: s.start, end: s.end, value: s.replacement }))
            );
            if (changed) {
              replacedCount += spans.length;
              hiddenCleanedCount += spans.length;
              cleanedSources.add('修订删除记录');
              fileChanged = true;
            }
          }
        }
      }
    }

    if (fileChanged) {
      zip.file(path, serializer.serializeToString(doc));
    }
  }

  const propsCleaned = await cleanDocPropsMetadata(zip);
  if (propsCleaned > 0) {
    hiddenCleanedCount += propsCleaned;
    cleanedSources.add('文档属性元数据');
  }

  const mediaInfo = inspectUneditableMedia(zip, 'word');
  const hiddenReport: HiddenAreaReport = {
    cleanedCount: hiddenCleanedCount,
    cleanedSources: [...cleanedSources],
    ...mediaInfo,
  };

  const outBuffer = await zip.generateAsync({ type: 'arraybuffer' });
  const blob = new Blob([outBuffer], {
    type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  });
  return { blob, buffer: outBuffer, replacedCount, hiddenReport };
}

/** Restore an LLM-edited .docx file in place (exact + optional fuzzy matches + scaled money, including <w:delText>) */
export async function restoreDocxBuffer(
  buffer: ArrayBuffer,
  entities: EntityEntry[],
  moneyScale: MoneyScaleConfig,
  includeFuzzy = false
): Promise<{ blob: Blob; buffer: ArrayBuffer; restoredCount: number; fuzzyCount: number }> {
  const zip = await loadDocxZip(buffer);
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
      for (const nodeTag of ['t', 'delText'] as const) {
        const nodes = getDirectParagraphTextNodes(p, nodeTag);
        if (nodes.length === 0) continue;
        const fullText = nodes.map((t) => t.textContent ?? '').join('');
        if (!fullText) continue;

        const res = analyzeRestore(fullText, entities, moneyScale);
        fuzzyCount += res.fuzzyCount;
        const active = res.matches.filter((m) => m.accepted || (includeFuzzy && m.kind === 'fuzzy'));
        if (active.length === 0) continue;

        const changed = rewriteParagraphRuns(
          nodes,
          active.map((m) => ({ start: m.start, end: m.end, value: m.originalText }))
        );
        if (changed) {
          restoredCount += active.length;
          fileChanged = true;
        }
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
