import fs from 'node:fs';
import path from 'node:path';
import { mergeBulkTermsIntoEntities, parseBulkSensitiveTerms } from '../core/bulkImport';
import { detectLayer1 } from '../core/detector';
import { maskDocxBuffer, parseDocx, restoreDocxBuffer } from '../core/docxProcessor';
import { MAX_IMPORT_FILE_BYTES } from '../core/fileImporter';
import { buildMaskedSpans, maskText, syncDetectionsToEntities } from '../core/masker';
import { analyzeRestore, stripAntiDriftHeader } from '../core/restorer';
import type { EntityCategory, ParsedDocument, ProjectWorkspace } from '../core/types';
import { maskExcelSheetsToText, maskXlsxBuffer, parseXlsx, restoreXlsxBuffer } from '../core/xlsxProcessor';
import {
  appendAuditRecord,
  getOrCreateHubProject,
  loadHubConfig,
  loadTicket,
  resolveVaultOrFilePath,
  saveTicket,
  upsertHubProject,
} from './hubStore';
import { ensureNodeDomGlobals } from './nodeDomPolyfill';
import type { ApprovalTicket } from './types';

function toArrayBuffer(buf: Buffer): ArrayBuffer {
  const ab = new ArrayBuffer(buf.byteLength);
  new Uint8Array(ab).set(buf);
  return ab;
}

/** Node-compatible text-based PDF extraction (lazy-loaded legacy build, zero browser DOMMatrix requirement) */
async function parsePdfInNode(buffer: ArrayBuffer, fileName: string): Promise<ParsedDocument> {
  const pdfjs = (await import('pdfjs-dist/legacy/build/pdf.mjs')) as unknown as {
    getDocument: (params: { data: Uint8Array; useWorkerFetch?: boolean; isEvalSupported?: boolean }) => {
      promise: Promise<{
        numPages: number;
        getPage: (n: number) => Promise<{
          getTextContent: () => Promise<{ items: Array<{ str?: string; transform?: number[] }> }>;
        }>;
      }>;
    };
  };

  let pdf;
  try {
    pdf = await pdfjs.getDocument({
      data: new Uint8Array(buffer.slice(0)),
      useWorkerFetch: false,
      isEvalSupported: false,
    }).promise;
  } catch (err: unknown) {
    const e = err as { name?: string; message?: string };
    if (e?.name === 'PasswordException' || /password/i.test(e?.message || '')) {
      throw new Error('该 PDF 文件已设置打开密码保护，无法直接解析。请先解除 PDF 密码保护后再导入。');
    }
    throw new Error('无法解析该 PDF 文件：文件可能已损坏或格式异常。');
  }

  const pageCount = pdf.numPages;
  const sections: string[] = [];
  const emptyPages: number[] = [];

  for (let pageNum = 1; pageNum <= pageCount; pageNum++) {
    const page = await pdf.getPage(pageNum);
    const content = await page.getTextContent();
    const lines: Array<{ y: number; chunks: Array<{ x: number; text: string }> }> = [];
    for (const item of content.items) {
      const str = item.str || '';
      if (!str) continue;
      const x = item.transform?.[4] ?? 0;
      const y = item.transform?.[5] ?? 0;
      let line = lines.find((l) => Math.abs(l.y - y) <= 3);
      if (!line) {
        line = { y, chunks: [] };
        lines.push(line);
      }
      line.chunks.push({ x, text: str });
    }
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
    sections.push(pageCount > 1 ? `## 第 ${pageNum} 页\n\n${pageLines.join('\n')}` : pageLines.join('\n'));
  }

  const plainText = sections.join('\n\n').trim();
  if (!plainText) {
    throw new Error('未能从该 PDF 中提取到可编辑文字（纯图片扫描件）。请先转为可编辑文字后再导入。');
  }

  const importWarnings: string[] = [];
  if (emptyPages.length > 0) {
    importWarnings.push(`该 PDF 为混合扫描件：第 ${emptyPages.join('、')} 页未提取到可选中文字，请人工复核。`);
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

/** Parse any supported local file on disk in Node.js strictly in memory */
export async function parseLocalFileOnDisk(filePath: string): Promise<ParsedDocument> {
  ensureNodeDomGlobals();
  if (!fs.existsSync(filePath)) {
    throw new Error(`文件不存在：${filePath}`);
  }
  const stat = fs.statSync(filePath);
  if (!stat.isFile()) {
    throw new Error(`目标不是文件：${filePath}`);
  }
  if (stat.size > MAX_IMPORT_FILE_BYTES) {
    const mb = (stat.size / (1024 * 1024)).toFixed(1);
    throw new Error(`文件体积（${mb} MB）超过 20 MB 安全上限，已拦截。`);
  }

  const fileName = path.basename(filePath);
  const lower = fileName.toLowerCase();

  if (lower.endsWith('.doc')) {
    throw new Error(`暂不支持老版 Word 二进制格式（${fileName}）。请先另存为 .docx。`);
  }
  if (lower.endsWith('.xls')) {
    throw new Error(`暂不支持老版 Excel 二进制格式（${fileName}）。请先另存为 .xlsx。`);
  }

  const rawBuf = fs.readFileSync(filePath);
  const ab = toArrayBuffer(rawBuf);

  if (lower.endsWith('.docx')) {
    return parseDocx(ab, fileName);
  }
  if (lower.endsWith('.xlsx')) {
    return parseXlsx(ab, fileName);
  }
  if (lower.endsWith('.pdf')) {
    return parsePdfInNode(ab, fileName);
  }
  if (lower.endsWith('.txt') || lower.endsWith('.md') || lower.endsWith('.csv') || lower.endsWith('.json')) {
    return {
      id: `doc_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
      fileName,
      kind: 'text',
      plainText: rawBuf.toString('utf8'),
      createdAt: Date.now(),
    };
  }

  throw new Error(`暂不支持该文件格式（${fileName}）。当前支持 .docx/.xlsx/.pdf/.md/.txt/.csv。`);
}

function buildMaskedPreviewForDoc(
  parsed: ParsedDocument,
  project: ProjectWorkspace,
  entities: ProjectWorkspace['entities']
): string {
  if (parsed.kind === 'xlsx' && parsed.sheets && parsed.sheets.length > 0) {
    const res = maskExcelSheetsToText(parsed.sheets, entities, project.moneyScale, true);
    const { maskedText } = maskText(res.maskedBody, entities, project.moneyScale, {
      includeHeader: project.antiDriftHeader,
      headerTemplate: project.antiDriftTemplate,
    });
    return maskedText;
  }
  return maskText(parsed.plainText, entities, project.moneyScale, {
    includeHeader: project.antiDriftHeader,
    headerTemplate: project.antiDriftTemplate,
  }).maskedText;
}

export interface MaskReadRequest {
  filePathOrVaultId: string;
  projectName?: string;
  client?: string;
  sessionId?: string;
  /** Short sync wait (ms) for human approval before returning async ticketId; default 0 for instant ticket or 25000 for interactive MCP */
  waitMs?: number;
  onTicketCreated?: (ticket: ApprovalTicket) => void;
}

export interface MaskReadResponse {
  status: 'approved' | 'auto_masked' | 'pending_approval' | 'rejected';
  ticketId?: string;
  projectName: string;
  maskedText?: string;
  entityCount: number;
  hiddenCleanedCount: number;
  mediaWarning?: string;
  importWarnings?: string[];
  reviewUrl?: string;
  reason?: string;
  message: string;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Core cross-client masked file read entry:
 * - Resolves real file path or anonymous vault_N ID
 * - Runs local detection & masking via src/core/
 * - In `confirm` mode: NEVER leaks unapproved text to AI; stages ApprovalTicket for human review in data-mask UI
 * - In `auto` mode: returns maskedText directly and appends `masked_auto` audit record
 */
export async function requestMaskedFileRead(req: MaskReadRequest): Promise<MaskReadResponse> {
  const config = loadHubConfig();
  const absPath = resolveVaultOrFilePath(req.filePathOrVaultId, config);
  const parsed = await parseLocalFileOnDisk(absPath);
  const project = getOrCreateHubProject(req.projectName);
  const client = req.client || 'mcp-client';

  const dets = detectLayer1(parsed.plainText, project.entities, project.customRules, {
    maskDates: Boolean(project.maskDates),
  });
  const entities = syncDetectionsToEntities(dets, project.entities);
  const spans = buildMaskedSpans(parsed.plainText, entities, project.moneyScale);
  const maskedText = buildMaskedPreviewForDoc(parsed, project, entities);

  const hidden = parsed.hiddenReport;
  const mediaTotal = (hidden?.mediaCount || 0) + (hidden?.chartCount || 0) + (hidden?.drawingCount || 0);
  const mediaWarning =
    mediaTotal > 0
      ? `文档含不可自动改写的嵌入内容（图片 ${hidden?.mediaCount || 0} / 图表 ${hidden?.chartCount || 0} / 形状 ${hidden?.drawingCount || 0}），请人工复核。`
      : undefined;

  const isVaultAlias = /^vault_\d+$/i.test(req.filePathOrVaultId.trim());
  const displayName = isVaultAlias
    ? `${req.filePathOrVaultId.trim()}（${path.extname(parsed.fileName)}）`
    : parsed.fileName;

  // Mode 1: Human Confirmation Gate (`confirm`)
  if (config.enabled && config.mode === 'confirm') {
    const ticketId = `tk_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
    const ticket: ApprovalTicket = {
      ticketId,
      status: 'pending',
      client,
      sessionId: req.sessionId,
      projectName: project.name,
      filePath: absPath,
      fileName: parsed.fileName,
      fileKind: parsed.kind,
      originalText: parsed.plainText,
      maskedText,
      entities,
      spans,
      moneyScale: { ...project.moneyScale },
      maskDates: Boolean(project.maskDates),
      hiddenReport: hidden,
      importWarnings: parsed.importWarnings,
      createdAt: Date.now(),
    };
    saveTicket(ticket);

    appendAuditRecord({
      client,
      tool: 'mask_read_file',
      sessionId: req.sessionId,
      filePath: absPath,
      displayName,
      status: 'blocked_pending',
      entityCount: entities.filter((e) => e.enabled).length,
      hiddenCleanedCount: hidden?.cleanedCount || 0,
      projectName: project.name,
      ticketId,
      detail: '等待用户在 data-mask 隐私盾核对脱敏前后对比并确认放行',
    });

    req.onTicketCreated?.(ticket);

    // Optional short synchronous wait for instant human approval
    const waitMs = Math.max(0, req.waitMs ?? 0);
    if (waitMs > 0) {
      const deadline = Date.now() + waitMs;
      while (Date.now() < deadline) {
        await sleep(350);
        const latest = loadTicket(ticketId);
        if (!latest) break;
        if (latest.status === 'approved') {
          return {
            status: 'approved',
            ticketId,
            projectName: latest.projectName,
            maskedText: latest.maskedText,
            entityCount: latest.entities.filter((e) => e.enabled).length,
            hiddenCleanedCount: latest.hiddenReport?.cleanedCount || 0,
            mediaWarning,
            importWarnings: latest.importWarnings,
            message: `用户已确认放行脱敏稿（共替换 ${latest.entities.filter((e) => e.enabled).length} 组实体）。严禁修改【】代号；完成后请调用 restore_to_file 本地还原写盘。`,
          };
        }
        if (latest.status === 'rejected') {
          return {
            status: 'rejected',
            ticketId,
            projectName: latest.projectName,
            entityCount: latest.entities.filter((e) => e.enabled).length,
            hiddenCleanedCount: latest.hiddenReport?.cleanedCount || 0,
            reason: latest.rejectReason || '用户拒绝放行该文件进入 AI 上下文',
            message: `用户已在 data-mask 隐私盾拒绝放行该文件（${latest.rejectReason || '已拒绝'}）。严禁尝试用其他工具读取原文件。`,
          };
        }
      }
    }

    const reviewUrl = `http://127.0.0.1:${config.hubPort}/?tab=hub&ticket=${ticketId}`;
    return {
      status: 'pending_approval',
      ticketId,
      projectName: project.name,
      entityCount: entities.filter((e) => e.enabled).length,
      hiddenCleanedCount: hidden?.cleanedCount || 0,
      mediaWarning,
      importWarnings: parsed.importWarnings,
      reviewUrl,
      message: `已将文档送入 data-mask 隐私盾待确认队列（工单号：${ticketId}，识别 ${entities.filter((e) => e.enabled).length} 组敏感实体）。请提醒用户在 data-mask「AI 隐私盾」面板（${reviewUrl}）核对脱敏前后对比并点「确认放行」；用户确认后再调用 get_approved_masked_content({ ticketId: "${ticketId}" }) 获取脱敏稿。严禁绕过直接读取原文件！`,
    };
  }

  // Mode 2: Auto-mask mode (`auto`) or explicit MCP call while paused (still masks safely!)
  upsertHubProject({ ...project, entities });
  appendAuditRecord({
    client,
    tool: 'mask_read_file',
    sessionId: req.sessionId,
    filePath: absPath,
    displayName,
    status: 'masked_auto',
    entityCount: entities.filter((e) => e.enabled).length,
    hiddenCleanedCount: hidden?.cleanedCount || 0,
    projectName: project.name,
    detail: config.mode === 'auto' ? '词库自动脱敏放行' : '隐私盾暂停状态下显式调用脱敏读取',
  });

  return {
    status: 'auto_masked',
    projectName: project.name,
    maskedText,
    entityCount: entities.filter((e) => e.enabled).length,
    hiddenCleanedCount: hidden?.cleanedCount || 0,
    mediaWarning,
    importWarnings: parsed.importWarnings,
    message: `已完成本地自动脱敏（识别 ${entities.filter((e) => e.enabled).length} 组实体）。完成后请调用 restore_to_file 本地还原写盘。`,
  };
}

/** Update a pending ticket during human review (toggle entities / add manual terms / scale toggle) */
export function updatePendingTicketReview(
  ticketId: string,
  patch: {
    toggleEntityId?: string;
    bulkAddText?: string;
    bulkCategory?: EntityCategory;
    moneyScaleEnabled?: boolean;
  }
): ApprovalTicket {
  const ticket = loadTicket(ticketId);
  if (!ticket) throw new Error(`未找到待审工单：${ticketId}`);
  if (ticket.status !== 'pending') throw new Error(`工单 ${ticketId} 已处理（${ticket.status}），无法再修改`);

  let entities = ticket.entities.map((e) => ({ ...e, aliases: [...e.aliases] }));
  if (patch.toggleEntityId) {
    entities = entities.map((e) =>
      e.id === patch.toggleEntityId ? { ...e, enabled: !e.enabled } : e
    );
  }
  if (patch.bulkAddText && patch.bulkAddText.trim()) {
    const parsedLines = parseBulkSensitiveTerms(patch.bulkAddText, patch.bulkCategory || 'org');
    if (parsedLines.length > 0) {
      entities = mergeBulkTermsIntoEntities(entities, parsedLines).entities;
    }
  }

  const moneyScale =
    typeof patch.moneyScaleEnabled === 'boolean'
      ? { ...ticket.moneyScale, enabled: patch.moneyScaleEnabled }
      : ticket.moneyScale;

  const project = getOrCreateHubProject(ticket.projectName);
  const orig = ticket.originalText || '';
  const spans = buildMaskedSpans(orig, entities, moneyScale);
  const { maskedText } = maskText(orig, entities, moneyScale, {
    includeHeader: project.antiDriftHeader,
    headerTemplate: project.antiDriftTemplate,
  });

  const next: ApprovalTicket = {
    ...ticket,
    entities,
    spans,
    moneyScale,
    maskedText,
  };
  saveTicket(next);
  return next;
}

/** Approve pending ticket: commit entities to project, scrub originalText from disk, log masked_approved */
export function approveTicket(ticketId: string): ApprovalTicket {
  const ticket = loadTicket(ticketId);
  if (!ticket) throw new Error(`未找到待审工单：${ticketId}`);
  if (ticket.status === 'approved') return ticket;

  const project = getOrCreateHubProject(ticket.projectName);
  upsertHubProject({
    ...project,
    entities: ticket.entities,
    moneyScale: ticket.moneyScale,
  });

  const resolved: ApprovalTicket = {
    ...ticket,
    status: 'approved',
    originalText: undefined, // Scrub plaintext immediately after human confirmation!
    spans: [],
    resolvedAt: Date.now(),
  };
  saveTicket(resolved);

  appendAuditRecord({
    client: ticket.client,
    tool: 'mask_read_file',
    sessionId: ticket.sessionId,
    filePath: ticket.filePath,
    displayName: ticket.fileName,
    status: 'masked_approved',
    entityCount: ticket.entities.filter((e) => e.enabled).length,
    hiddenCleanedCount: ticket.hiddenReport?.cleanedCount || 0,
    projectName: ticket.projectName,
    ticketId: ticket.ticketId,
    detail: '用户已在隐私盾核对脱敏前后对比并确认放行',
  });

  return resolved;
}

/** Reject pending ticket: scrub originalText immediately, log rejected */
export function rejectTicket(ticketId: string, reason = '用户拒绝放行该文件'): ApprovalTicket {
  const ticket = loadTicket(ticketId);
  if (!ticket) throw new Error(`未找到待审工单：${ticketId}`);

  const resolved: ApprovalTicket = {
    ...ticket,
    status: 'rejected',
    originalText: undefined,
    maskedText: '',
    spans: [],
    rejectReason: reason,
    resolvedAt: Date.now(),
  };
  saveTicket(resolved);

  appendAuditRecord({
    client: ticket.client,
    tool: 'mask_read_file',
    sessionId: ticket.sessionId,
    filePath: ticket.filePath,
    displayName: ticket.fileName,
    status: 'rejected',
    entityCount: ticket.entities.filter((e) => e.enabled).length,
    projectName: ticket.projectName,
    ticketId: ticket.ticketId,
    detail: reason,
  });

  return resolved;
}

/** Fetch approved masked content by ticketId (never leaks content while pending or rejected) */
export function getApprovedTicketContent(ticketId: string): {
  status: ApprovalTicket['status'] | 'not_found';
  maskedText?: string;
  projectName?: string;
  message: string;
} {
  const ticket = loadTicket(ticketId);
  if (!ticket) {
    return { status: 'not_found', message: `未找到工单 ${ticketId}` };
  }
  if (ticket.status === 'approved') {
    return {
      status: 'approved',
      projectName: ticket.projectName,
      maskedText: ticket.maskedText,
      message: '已获取用户确认放行的脱敏稿。',
    };
  }
  if (ticket.status === 'rejected') {
    return {
      status: 'rejected',
      projectName: ticket.projectName,
      message: `用户已拒绝放行该文件：${ticket.rejectReason || '已拒绝'}`,
    };
  }
  return {
    status: 'pending',
    projectName: ticket.projectName,
    message: `工单 ${ticketId} 仍在等待用户在 data-mask「AI 隐私盾」面板核对并点击「确认放行」。`,
  };
}

/**
 * Restore masked text or masked .docx/.xlsx locally and write directly to outputPath on disk.
 * Returns ONLY counts & outputPath — NEVER echoes restored plaintext back to cloud AI!
 */
export async function restoreToLocalFile(params: {
  maskedText?: string;
  inputFilePath?: string;
  outputPath: string;
  projectName?: string;
  includeFuzzy?: boolean;
  unscaleExcelNums?: boolean;
  client?: string;
  sessionId?: string;
}): Promise<{
  outputPath: string;
  restoredCount: number;
  fuzzyCount: number;
  leftoverTokens: string[];
  unscaledCells?: number;
  message: string;
}> {
  ensureNodeDomGlobals();
  const project = getOrCreateHubProject(params.projectName);
  const outPath = path.resolve(params.outputPath);
  fs.mkdirSync(path.dirname(outPath), { recursive: true });

  if (params.inputFilePath) {
    const inPath = path.resolve(params.inputFilePath);
    const rawBuf = fs.readFileSync(inPath);
    const ab = toArrayBuffer(rawBuf);
    const lower = inPath.toLowerCase();

    if (lower.endsWith('.docx')) {
      const { buffer, restoredCount, fuzzyCount } = await restoreDocxBuffer(
        ab,
        project.entities,
        project.moneyScale,
        Boolean(params.includeFuzzy)
      );
      fs.writeFileSync(outPath, Buffer.from(buffer));
      appendAuditRecord({
        client: params.client || 'mcp-client',
        tool: 'restore_to_file',
        sessionId: params.sessionId,
        filePath: outPath,
        displayName: path.basename(outPath),
        status: 'restored_to_file',
        entityCount: restoredCount,
        projectName: project.name,
        detail: `已本地保排版还原 .docx 并直接写盘（未向模型回传真数据）`,
      });
      return {
        outputPath: outPath,
        restoredCount,
        fuzzyCount,
        leftoverTokens: [],
        message: `已在本地完成保排版 Word 还原并写入 ${outPath}（回填 ${restoredCount} 处，检出变形 ${fuzzyCount} 处；为保护隐私未将还原正文回传给模型）。`,
      };
    }

    if (lower.endsWith('.xlsx')) {
      const { buffer, restoredCount, fuzzyCount, unscaledCells } = await restoreXlsxBuffer(
        ab,
        project.entities,
        project.moneyScale,
        {
          includeFuzzy: Boolean(params.includeFuzzy),
          unscaleRawNumericCells: params.unscaleExcelNums !== false,
        }
      );
      fs.writeFileSync(outPath, Buffer.from(buffer));
      appendAuditRecord({
        client: params.client || 'mcp-client',
        tool: 'restore_to_file',
        sessionId: params.sessionId,
        filePath: outPath,
        displayName: path.basename(outPath),
        status: 'restored_to_file',
        entityCount: restoredCount,
        projectName: project.name,
        detail: `已本地保公式还原 .xlsx 并直接写盘（数值还原 ${unscaledCells} 格，未向模型回传真数据）`,
      });
      return {
        outputPath: outPath,
        restoredCount,
        fuzzyCount,
        leftoverTokens: [],
        unscaledCells,
        message: `已在本地完成保公式 Excel 还原并写入 ${outPath}（文本回填 ${restoredCount} 处，数值还原 ${unscaledCells} 格；为保护隐私未将还原正文回传给模型）。`,
      };
    }

    // Fallback: treat inputFilePath as masked UTF-8 text
    params.maskedText = rawBuf.toString('utf8');
  }

  const cleaned = stripAntiDriftHeader(params.maskedText || '');
  const res = analyzeRestore(cleaned, project.entities, project.moneyScale);
  let outputText = res.restoredText;
  if (params.includeFuzzy && res.fuzzyCount > 0) {
    const overrides: Record<string, { accepted: boolean }> = {};
    for (const m of res.matches) {
      if (m.kind === 'fuzzy') overrides[m.id] = { accepted: true };
    }
    outputText = analyzeRestore(cleaned, project.entities, project.moneyScale, overrides).restoredText;
  }

  fs.writeFileSync(outPath, outputText, 'utf8');
  const restoredCount = res.exactCount + res.scaledMoneyCount + (params.includeFuzzy ? res.fuzzyCount : 0);

  appendAuditRecord({
    client: params.client || 'mcp-client',
    tool: 'restore_to_file',
    sessionId: params.sessionId,
    filePath: outPath,
    displayName: path.basename(outPath),
    status: 'restored_to_file',
    entityCount: restoredCount,
    projectName: project.name,
    detail: `已本地还原文本并直接写盘（未向模型回传真数据）`,
  });

  return {
    outputPath: outPath,
    restoredCount,
    fuzzyCount: res.fuzzyCount,
    leftoverTokens: res.leftoverTokens,
    message: `已在本地还原并直接写入 ${outPath}（精准还原 ${res.exactCount} 处，金额反缩放 ${res.scaledMoneyCount} 处，疑似变形 ${res.fuzzyCount} 处，未收录残留 ${res.leftoverTokens.length} 处；为守住隐私红线，真实正文未回传至模型上下文）。`,
  };
}

/** CLI helper: mask a file directly to an output path (.docx / .xlsx / .md) */
export async function maskFileToDisk(params: {
  inputPath: string;
  outputPath: string;
  projectName?: string;
  scaleExcelNums?: boolean;
}): Promise<{ outputPath: string; entityCount: number; replacedCount: number }> {
  ensureNodeDomGlobals();
  const absIn = path.resolve(params.inputPath);
  const absOut = path.resolve(params.outputPath);
  const parsed = await parseLocalFileOnDisk(absIn);
  const project = getOrCreateHubProject(params.projectName);
  const dets = detectLayer1(parsed.plainText, project.entities, project.customRules, {
    maskDates: Boolean(project.maskDates),
  });
  const entities = syncDetectionsToEntities(dets, project.entities);
  upsertHubProject({ ...project, entities });

  fs.mkdirSync(path.dirname(absOut), { recursive: true });
  if (parsed.kind === 'docx' && parsed.rawBuffer) {
    const { buffer, replacedCount } = await maskDocxBuffer(parsed.rawBuffer, entities, project.moneyScale);
    fs.writeFileSync(absOut, Buffer.from(buffer));
    return { outputPath: absOut, entityCount: entities.length, replacedCount };
  }
  if (parsed.kind === 'xlsx' && parsed.rawBuffer) {
    const { buffer, replacedCount } = await maskXlsxBuffer(parsed.rawBuffer, entities, project.moneyScale, {
      scaleRawNumericCells: params.scaleExcelNums !== false,
      projectId: project.id,
    });
    fs.writeFileSync(absOut, Buffer.from(buffer));
    return { outputPath: absOut, entityCount: entities.length, replacedCount };
  }
  const maskedText = buildMaskedPreviewForDoc(parsed, project, entities);
  fs.writeFileSync(absOut, maskedText, 'utf8');
  return { outputPath: absOut, entityCount: entities.length, replacedCount: entities.length };
}

/** Batch import terms into a hub project dictionary */
export function importTermsToHubProject(
  rawText: string,
  projectName?: string,
  defaultCategory: EntityCategory = 'org'
): { projectName: string; addedCount: number; mergedCount: number; totalEntities: number } {
  const project = getOrCreateHubProject(projectName);
  const parsed = parseBulkSensitiveTerms(rawText, defaultCategory);
  const { entities, addedCount, mergedCount } = mergeBulkTermsIntoEntities(project.entities, parsed);
  upsertHubProject({ ...project, entities });
  return {
    projectName: project.name,
    addedCount,
    mergedCount,
    totalEntities: entities.length,
  };
}
