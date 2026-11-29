import * as pdfjsLib from 'pdfjs-dist';
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import type { ParsedDocument } from './types';

// Strictly local bundled worker URL — zero remote CDN requests
pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

interface PdfTextItem {
  str: string;
  transform: number[];
  hasEOL?: boolean;
}

/**
 * Extract structured Markdown text from a text-based PDF strictly inside the browser.
 * Per architecture constraints: PDF is converted to clean Markdown for LLM use & 100% exact restore.
 */
export async function parsePdfToMarkdown(
  buffer: ArrayBuffer,
  fileName: string
): Promise<ParsedDocument> {
  const data = new Uint8Array(buffer.slice(0));
  const loadingTask = pdfjsLib.getDocument({ data });
  const pdf = await loadingTask.promise;
  const pageCount = pdf.numPages;
  const sections: string[] = [];

  for (let pageNum = 1; pageNum <= pageCount; pageNum++) {
    const page = await pdf.getPage(pageNum);
    const content = await page.getTextContent();
    const items = content.items as PdfTextItem[];

    // Group text items by visual baseline Y coordinate
    const lines: Array<{ y: number; chunks: Array<{ x: number; text: string }> }> = [];
    const Y_TOLERANCE = 3;

    for (const item of items) {
      const str = item.str;
      if (!str) continue;
      const x = item.transform?.[4] ?? 0;
      const y = item.transform?.[5] ?? 0;

      let line = lines.find((l) => Math.abs(l.y - y) <= Y_TOLERANCE);
      if (!line) {
        line = { y, chunks: [] };
        lines.push(line);
      }
      line.chunks.push({ x, text: str });
    }

    // Sort top-to-bottom (higher Y first in PDF coordinate space) and left-to-right
    lines.sort((a, b) => b.y - a.y);
    const pageLines = lines
      .map((l) => {
        l.chunks.sort((a, b) => a.x - b.x);
        return l.chunks
          .map((c) => c.text)
          .join('')
          .replace(/\s+/g, ' ')
          .trim();
      })
      .filter((s) => s.length > 0);

    if (pageCount > 1) {
      sections.push(`## 第 ${pageNum} 页\n\n${pageLines.join('\n')}`);
    } else {
      sections.push(pageLines.join('\n'));
    }
  }

  const plainText = sections.join('\n\n').trim();
  if (!plainText) {
    throw new Error(
      '未能从该 PDF 中提取到可编辑文字（可能是纯图片扫描件）。当前版本支持文字版 PDF 转 Markdown 脱敏。'
    );
  }

  return {
    id: `doc_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
    fileName,
    kind: 'pdf',
    plainText,
    pageCount,
    createdAt: Date.now(),
  };
}
