import { parseDocx } from './docxProcessor';
import { parseXlsx } from './xlsxProcessor';
import type { ParsedDocument } from './types';

export const ACCEPTED_FILE_EXTENSIONS = ['.txt', '.md', '.docx', '.xlsx', '.pdf'];

/** Hard single-file size guard (20 MB) to prevent browser memory exhaustion */
export const MAX_IMPORT_FILE_BYTES = 20 * 1024 * 1024;

/** Import a local File strictly inside browser memory (zero upload, PDF engine lazy-loaded on demand) */
export async function importLocalFile(file: File): Promise<ParsedDocument> {
  if (file.size > MAX_IMPORT_FILE_BYTES) {
    const sizeMb = (file.size / (1024 * 1024)).toFixed(1);
    throw new Error(
      `文件「${file.name}」体积（${sizeMb} MB）超过单文件 20 MB 安全上限，已拦截以防浏览器卡死。请拆分文档或压缩内嵌大图后再导入。`
    );
  }

  const lower = file.name.toLowerCase();

  if (lower.endsWith('.doc')) {
    throw new Error(
      `暂不支持老版 Word 二进制格式（${file.name}）。请在 Word / WPS 中点击「另存为」转为 .docx（约 3 秒）后再导入。`
    );
  }

  if (lower.endsWith('.xls')) {
    throw new Error(
      `暂不支持老版 Excel 二进制格式（${file.name}）。请在 Excel / WPS 中点击「另存为」转为 .xlsx（约 3 秒）后再导入。`
    );
  }

  if (lower.endsWith('.docx')) {
    const buffer = await file.arrayBuffer();
    return parseDocx(buffer, file.name);
  }

  if (lower.endsWith('.xlsx')) {
    const buffer = await file.arrayBuffer();
    return parseXlsx(buffer, file.name);
  }

  if (lower.endsWith('.pdf')) {
    const buffer = await file.arrayBuffer();
    const { parsePdfToMarkdown } = await import('./pdfProcessor');
    return parsePdfToMarkdown(buffer, file.name);
  }

  if (lower.endsWith('.txt') || lower.endsWith('.md') || lower.endsWith('.csv')) {
    const text = await file.text();
    return {
      id: `doc_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
      fileName: file.name,
      kind: 'text',
      plainText: text,
      createdAt: Date.now(),
    };
  }

  throw new Error(
    `暂不支持该文件格式（${file.name}）。当前支持纯文本/Markdown（.txt/.md/.csv）、Word（.docx）、Excel（.xlsx）和文字版 PDF（.pdf）。`
  );
}
