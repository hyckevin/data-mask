// @vitest-environment node
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import JSZip from 'jszip';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  getAllClientConnectorStatuses,
  installClientConnector,
  uninstallClientConnector,
} from './connectors';
import { evaluatePreToolUseHook } from './hookRunner';
import {
  approveTicket,
  maskFileToDisk,
  rejectTicket,
  updatePendingTicketReview,
} from './hubEngine';
import { loadTicket, readAuditLog, saveHubConfig } from './hubStore';
import { handleMcpJsonRpc, handleMcpToolCall } from './mcpServer';

describe('data-mask cross-client Privacy Hub, MCP Server, and Thin Hooks', () => {
  let tmpRoot = '';
  let hubHome = '';
  let vaultDir = '';
  let fakeClientHome = '';

  beforeEach(() => {
    tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'dm-hub-test-'));
    hubHome = path.join(tmpRoot, 'hub-home');
    vaultDir = path.join(tmpRoot, 'vault');
    fakeClientHome = path.join(tmpRoot, 'client-home');
    fs.mkdirSync(vaultDir, { recursive: true });
    fs.mkdirSync(fakeClientHome, { recursive: true });
    process.env.DATA_MASK_HOME = hubHome;
    process.env.DATA_MASK_VAULT_DIR = vaultDir;
    process.env.DATA_MASK_TEST_CLIENT_HOME = fakeClientHome;
    saveHubConfig({ enabled: true, mode: 'confirm', vaultDir });
  });

  afterEach(() => {
    delete process.env.DATA_MASK_HOME;
    delete process.env.DATA_MASK_VAULT_DIR;
    delete process.env.DATA_MASK_TEST_CLIENT_HOME;
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  });

  it('enforces confirm-gate zero-leak flow via standard MCP + anonymous vault_N + restore_to_file without echoing plaintext', async () => {
    // Place sensitive file in anonymous vault dir
    const secretFile = path.join(vaultDir, '星海智造收购协议.md');
    fs.writeFileSync(
      secretFile,
      '甲方：星海智造科技有限公司（内部代号：蓝鲸计划），拟投入 5000 万元，联系人林若溪 13812345678。',
      'utf8'
    );

    // 1. MCP initialize & tools/list
    const initResp = await handleMcpJsonRpc({
      jsonrpc: '2.0',
      id: 1,
      method: 'initialize',
      params: { clientInfo: { name: 'claude-code' } },
    });
    expect((initResp?.result as { protocolVersion: string }).protocolVersion).toBe('2024-11-05');

    // 2. list_vault_files hides real company name in filename
    const listRes = await handleMcpToolCall('list_vault_files', {});
    expect(listRes.content[0].text).toContain('vault_1');
    expect(listRes.content[0].text).not.toContain('星海智造');

    // 3. mask_read_file in confirm mode MUST NOT leak original or unconfirmed text
    const readRes = await handleMcpToolCall(
      'mask_read_file',
      { path: 'vault_1', project: '星海并购', waitSeconds: 0, client: 'claude-code' },
      'claude-code'
    );
    const readJson = JSON.parse(readRes.content[0].text) as {
      status: string;
      ticketId: string;
      maskedText?: string;
    };
    expect(readJson.status).toBe('pending_approval');
    expect(readJson.maskedText).toBeUndefined();
    expect(readRes.content[0].text).not.toContain('星海智造科技有限公司');
    expect(readRes.content[0].text).not.toContain('13812345678');

    // 4. Before approval, get_approved_masked_content still returns pending without content
    const beforeApprove = JSON.parse(
      (await handleMcpToolCall('get_approved_masked_content', { ticketId: readJson.ticketId })).content[0].text
    );
    expect(beforeApprove.status).toBe('pending');
    expect(beforeApprove.maskedText).toBeUndefined();

    // 5. User reviews in UI: adds custom term 「蓝鲸计划」 and approves
    const updated = updatePendingTicketReview(readJson.ticketId, {
      bulkAddText: '蓝鲸计划',
      bulkCategory: 'proj',
    });
    expect(updated.maskedText).not.toContain('蓝鲸计划');
    expect(updated.maskedText).not.toContain('星海智造科技有限公司');

    approveTicket(readJson.ticketId);
    // Original plaintext scrubbed from ticket file on disk immediately after approval
    const storedAfterApprove = loadTicket(readJson.ticketId);
    expect(storedAfterApprove?.originalText).toBeUndefined();

    // 6. Now AI retrieves approved masked text
    const approvedRes = JSON.parse(
      (await handleMcpToolCall('get_approved_masked_content', { ticketId: readJson.ticketId })).content[0].text
    ) as { status: string; maskedText: string };
    expect(approvedRes.status).toBe('approved');
    expect(approvedRes.maskedText).toContain('【公司A】');
    expect(approvedRes.maskedText).not.toContain('星海智造科技有限公司');
    expect(approvedRes.maskedText).not.toContain('蓝鲸计划');

    // 7. AI calls restore_to_file -> writes restored text directly to disk, NEVER echoes plaintext back to LLM!
    const outPath = path.join(tmpRoot, 'out', '审查意见_终稿.md');
    const restoreCall = await handleMcpToolCall('restore_to_file', {
      maskedText: '建议【公司A】在推进【项目A】时核验付款节点。',
      outputPath: outPath,
      project: '星海并购',
    });
    expect(restoreCall.content[0].text).not.toContain('星海智造科技有限公司');
    expect(restoreCall.content[0].text).not.toContain('蓝鲸计划');

    const restoredDisk = fs.readFileSync(outPath, 'utf8');
    expect(restoredDisk).toContain('星海智造科技有限公司');
    expect(restoredDisk).toContain('蓝鲸计划');

    // 8. Audit log records pending block, human approval, and local restore
    const audit = readAuditLog(20);
    expect(audit.some((a) => a.status === 'blocked_pending')).toBe(true);
    expect(audit.some((a) => a.status === 'masked_approved')).toBe(true);
    expect(audit.some((a) => a.status === 'restored_to_file')).toBe(true);
  });

  it('supports rejection flow and scrubs plaintext immediately', async () => {
    const f = path.join(vaultDir, '机密报价.txt');
    fs.writeFileSync(f, '星海智造科技有限公司核心底价 8800 万元。', 'utf8');
    const res = JSON.parse(
      (await handleMcpToolCall('mask_read_file', { path: f, waitSeconds: 0 })).content[0].text
    ) as { ticketId: string };
    rejectTicket(res.ticketId, '暂不开放给外部模型');
    const stored = loadTicket(res.ticketId);
    expect(stored?.status).toBe('rejected');
    expect(stored?.originalText).toBeUndefined();
    const fetchAfter = JSON.parse(
      (await handleMcpToolCall('get_approved_masked_content', { ticketId: res.ticketId })).content[0].text
    );
    expect(fetchAfter.status).toBe('rejected');
    expect(fetchAfter.maskedText).toBeUndefined();
  });

  it('intercepts protected docs in Antigravity & Claude Code PreToolUse hooks while allowing and auditing source code', () => {
    // Antigravity read_file on .docx -> deny
    const agyDeny = evaluatePreToolUseHook({
      conversationId: 'conv-1',
      toolCall: { name: 'read_file', args: { Path: '/tmp/收购协议.docx' } },
    });
    expect(agyDeny.decision).toBe('deny');
    expect(agyDeny.stdoutJson.decision).toBe('deny');

    // Claude Code Read on .xlsx -> deny with Claude schema
    const claudeDeny = evaluatePreToolUseHook({
      session_id: 'sess-1',
      tool_name: 'Read',
      tool_input: { file_path: '/tmp/财务模型.xlsx' },
    });
    expect(claudeDeny.decision).toBe('deny');
    expect(
      (claudeDeny.stdoutJson.hookSpecificOutput as { permissionDecision?: string }).permissionDecision
    ).toBe('deny');

    // Source code .ts file -> allow + recorded as direct_unmasked in audit board
    const codeAllow = evaluatePreToolUseHook({
      conversationId: 'conv-1',
      toolCall: { name: 'read_file', args: { Path: '/tmp/app.ts' } },
    });
    expect(codeAllow.decision).toBe('allow');

    // Paused switch -> allows .docx while still auditing
    saveHubConfig({ enabled: false, mode: 'paused' });
    const pausedAllow = evaluatePreToolUseHook({
      conversationId: 'conv-1',
      toolCall: { name: 'read_file', args: { Path: '/tmp/收购协议.docx' } },
    });
    expect(pausedAllow.decision).toBe('allow');

    const logs = readAuditLog(20);
    expect(logs.filter((l) => l.status === 'blocked_pending').length).toBe(2);
    expect(logs.filter((l) => l.status === 'direct_unmasked').length).toBe(2);
  });

  it('installs and uninstalls connectors cleanly for claude-code, cursor, antigravity, and codex', () => {
    const clients = ['claude-code', 'cursor', 'antigravity', 'codex'] as const;
    for (const c of clients) {
      const res = installClientConnector(c, {
        homeDir: fakeClientHome,
        hubCliPath: '/opt/data-mask/cli.mjs',
        hookRunnerPath: '/opt/data-mask/hook-runner.mjs',
      });
      expect(res.writtenFiles.length).toBeGreaterThan(0);
    }

    const installedStatuses = getAllClientConnectorStatuses({ homeDir: fakeClientHome });
    expect(installedStatuses.every((s) => s.installed)).toBe(true);

    for (const c of clients) {
      uninstallClientConnector(c, { homeDir: fakeClientHome });
    }
    const afterUninstall = getAllClientConnectorStatuses({ homeDir: fakeClientHome });
    expect(afterUninstall.every((s) => !s.installed)).toBe(true);
  });

  it('masks and restores a real .docx file in pure Node.js using @xmldom/xmldom polyfill', async () => {
    const zip = new JSZip();
    zip.file(
      'word/document.xml',
      `<?xml version="1.0" encoding="UTF-8"?>
      <w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
        <w:body><w:p><w:r><w:t>本协议由星海智造科技有限公司签署。</w:t></w:r></w:p></w:body>
      </w:document>`
    );
    const inDocx = path.join(tmpRoot, 'in.docx');
    const maskedDocx = path.join(tmpRoot, 'masked.docx');
    const restoredDocx = path.join(tmpRoot, 'restored.docx');
    fs.writeFileSync(inDocx, Buffer.from(await zip.generateAsync({ type: 'arraybuffer' })));

    await maskFileToDisk({ inputPath: inDocx, outputPath: maskedDocx, projectName: 'Node端测试' });
    const mZip = await JSZip.loadAsync(fs.readFileSync(maskedDocx));
    const mXml = await mZip.file('word/document.xml')!.async('string');
    expect(mXml).not.toContain('星海智造科技有限公司');
    expect(mXml).toContain('【公司A】');

    await handleMcpToolCall('restore_to_file', {
      inputFilePath: maskedDocx,
      outputPath: restoredDocx,
      project: 'Node端测试',
    });
    const rZip = await JSZip.loadAsync(fs.readFileSync(restoredDocx));
    const rXml = await rZip.file('word/document.xml')!.async('string');
    expect(rXml).toContain('星海智造科技有限公司');
  });
});
