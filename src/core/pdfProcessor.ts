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
 * Distinguishes password-protected PDFs, corrupted PDFs, pure scans, and mixed scanned pages.
 */
export async function parsePdfToMarkdown(
  buffer: ArrayBuffer,
  fileName: string
): Promise<ParsedDocument> {
  const data = new Uint8Array(buffer.slice(0));
  let pdf: Awaited<ReturnType<typeof pdfjsLib.getDocument>['promise']>;

  try {
    const loadingTask = pdfjsLib.getDocument({ data });
    pdf = await loadingTask.promise;
  } catch (err: unknown) {
    const errObj = err as { name?: string; message?: string };
    const name = errObj?.name || '';
    const msg = errObj?.message || '';
    if (name === 'PasswordException' || /password/i.test(msg)) {
      throw new Error(
        '该 PDF 文件已设置打开密码保护，无法直接解析。请先解除 PDF 密码保护后再导入。'
      );
    }
    throw new Error(
      '无法解析该 PDF 文件：文件可能已损坏或格式异常，请尝试重新导出标准文字版 PDF 后再导入。'
    );
  }

  const pageCount = pdf.numPages;
  const sections: string[] = [];
  const emptyPages: number[] = [];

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

    if (pageLines.length === 0) {
      emptyPages.push(pageNum);
      continue;
    }

    if (pageCount > 1) {
      sections.push(`## 第 ${pageNum} 页\n\n${pageLines.join('\n')}`);
    } else {
      sections.push(pageLines.join('\n'));
    }
  }

  const plainText = sections.join('\n\n').trim();
  if (!plainText) {
    throw new Error(
      '未能从该 PDF 中提取到可编辑文字（纯图片扫描件）。当前版本支持文字版 PDF 转 Markdown 脱敏，扫描件请先转为可编辑文字后再导入。'
    );
  }

  const importWarnings: string[] = [];
  if (emptyPages.length > 0) {
    const pageList =
      emptyPages.length <= 10
        ? emptyPages.join('、')
        : `${emptyPages.slice(0, 10).join('、')} 等共 ${emptyPages.length} 页`;
    importWarnings.push(
      `该 PDF 为混合扫描件：第 ${pageList} 页未提取到可选中文字（可能为图片扫描页），这些页面不会进入脱敏文本，请人工复核。`
    );
  }

  return {
    id: `doc_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
    fileName,
    kind: 'pdf',
    plainText,
    pageCount,
    importWarnings: importWarnings.length > 0 ? importWarnings : undefined,
    createdAt: Date.now(),
  };
}
