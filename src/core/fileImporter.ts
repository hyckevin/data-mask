import { parseDocx } from './docxProcessor';
import { parsePdfToMarkdown } from './pdfProcessor';
import { parseXlsx } from './xlsxProcessor';
import type { ParsedDocument } from './types';

export const ACCEPTED_FILE_EXTENSIONS = ['.txt', '.md', '.docx', '.xlsx', '.pdf'];

/** Import a local File strictly inside browser memory (zero upload) */
export async function importLocalFile(file: File): Promise<ParsedDocument> {
  const lower = file.name.toLowerCase();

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
    `暂不支持该文件格式（${file.name}）。当前支持纯文本/Markdown（.txt/.md）、Word（.docx）、Excel（.xlsx）和文字版 PDF（.pdf）。`
  );
}
