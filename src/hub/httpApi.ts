import fs from 'node:fs';
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { EntityCategory } from '../core/types';
import { getAllClientConnectorStatuses, installClientConnector, uninstallClientConnector } from './connectors';
import {
  approveTicket,
  importTermsToHubProject,
  rejectTicket,
  requestMaskedFileRead,
  restoreToLocalFile,
  updatePendingTicketReview,
} from './hubEngine';
import {
  appendAuditRecord,
  clearAuditLog,
  listTickets,
  listVaultEntries,
  loadHubConfig,
  loadHubProjects,
  readAuditLog,
  saveHubConfig,
} from './hubStore';
import type { ApprovalTicket, AuditRecord, HubConfig, SupportedClientId } from './types';

function sendJson(res: ServerResponse, statusCode: number, body: unknown): void {
  const payload = JSON.stringify(body);
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET, POST, DELETE, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
  });
  res.end(payload);
}

async function readJsonBody(req: IncomingMessage): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = [];
  let total = 0;
  for await (const chunk of req) {
    const b = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    total += b.length;
    if (total > 10 * 1024 * 1024) {
      throw new Error('请求体超过 10 MB 限制');
    }
    chunks.push(b);
  }
  const raw = Buffer.concat(chunks).toString('utf8').trim();
  if (!raw) return {};
  return JSON.parse(raw) as Record<string, unknown>;
}

export interface HubHttpOptions {
  hubCliPath?: string;
  hookRunnerPath?: string;
  onTicketCreated?: (ticket: ApprovalTicket) => void;
}

/**
 * Mountable local-only Privacy Hub HTTP API handler (`/api/hub/*`).
 * Shared identically by Electron desktop main process (`127.0.0.1:48329`) and standalone `data-mask serve`.
 * Returns `true` if handled, `false` if the request path is not under `/api/hub`.
 */
export async function handleHubApiRequest(
  req: IncomingMessage,
  res: ServerResponse,
  options: HubHttpOptions = {}
): Promise<boolean> {
  const rawUrl = req.url || '/';
  const pathname = decodeURIComponent(rawUrl.split('?')[0]);
  if (!pathname.startsWith('/api/hub')) return false;

  if (req.method === 'OPTIONS') {
    sendJson(res, 200, { ok: true });
    return true;
  }

  try {
    // GET /api/hub/state
    if (req.method === 'GET' && pathname === '/api/hub/state') {
      const config = loadHubConfig();
      const pendingTickets = listTickets('pending');
      const recentTickets = listTickets().slice(0, 20);
      const auditLogs = readAuditLog(120);
      const projects = loadHubProjects().map((p) => ({
        id: p.id,
        name: p.name,
        entityCount: p.entities.length,
        updatedAt: p.updatedAt,
      }));
      const vaultFiles = listVaultEntries(config, false);
      const connectors = getAllClientConnectorStatuses({
        hubCliPath: options.hubCliPath,
        hookRunnerPath: options.hookRunnerPath,
      });
      sendJson(res, 200, {
        ok: true,
        config,
        projects,
        pendingTickets,
        recentTickets,
        auditLogs,
        vaultFiles,
        vaultDirExists: fs.existsSync(config.vaultDir),
        connectors,
      });
      return true;
    }

    // POST /api/hub/config
    if (req.method === 'POST' && pathname === '/api/hub/config') {
      const body = (await readJsonBody(req)) as Partial<HubConfig>;
      const next = saveHubConfig(body);
      if (body.vaultDir) {
        fs.mkdirSync(next.vaultDir, { recursive: true });
      }
      sendJson(res, 200, { ok: true, config: next });
      return true;
    }

    // POST /api/hub/vault/ensure
    if (req.method === 'POST' && pathname === '/api/hub/vault/ensure') {
      const cfg = loadHubConfig();
      fs.mkdirSync(cfg.vaultDir, { recursive: true });
      sendJson(res, 200, { ok: true, vaultDir: cfg.vaultDir });
      return true;
    }

    // POST /api/hub/stage (stage a file from local path into pending review queue)
    if (req.method === 'POST' && pathname === '/api/hub/stage') {
      const body = await readJsonBody(req);
      const target = String(body.path || '').trim();
      if (!target) {
        sendJson(res, 400, { ok: false, error: '缺少 path 参数' });
        return true;
      }
      const result = await requestMaskedFileRead({
        filePathOrVaultId: target,
        projectName: typeof body.project === 'string' ? body.project : undefined,
        client: typeof body.client === 'string' ? body.client : 'manual-test',
        waitMs: 0,
        onTicketCreated: options.onTicketCreated,
      });
      sendJson(res, 200, { ok: true, result });
      return true;
    }

    // POST /api/hub/tickets/:id/review
    const reviewMatch = pathname.match(/^\/api\/hub\/tickets\/([a-zA-Z0-9_-]+)\/review$/);
    if (req.method === 'POST' && reviewMatch) {
      const body = await readJsonBody(req);
      const ticket = updatePendingTicketReview(reviewMatch[1], {
        toggleEntityId: typeof body.toggleEntityId === 'string' ? body.toggleEntityId : undefined,
        bulkAddText: typeof body.bulkAddText === 'string' ? body.bulkAddText : undefined,
        bulkCategory: body.bulkCategory as EntityCategory | undefined,
        moneyScaleEnabled:
          typeof body.moneyScaleEnabled === 'boolean' ? body.moneyScaleEnabled : undefined,
      });
      sendJson(res, 200, { ok: true, ticket });
      return true;
    }

    // POST /api/hub/tickets/:id/approve
    const approveMatch = pathname.match(/^\/api\/hub\/tickets\/([a-zA-Z0-9_-]+)\/approve$/);
    if (req.method === 'POST' && approveMatch) {
      const ticket = approveTicket(approveMatch[1]);
      sendJson(res, 200, { ok: true, ticket });
      return true;
    }

    // POST /api/hub/tickets/:id/reject
    const rejectMatch = pathname.match(/^\/api\/hub\/tickets\/([a-zA-Z0-9_-]+)\/reject$/);
    if (req.method === 'POST' && rejectMatch) {
      const body = await readJsonBody(req);
      const ticket = rejectTicket(
        rejectMatch[1],
        typeof body.reason === 'string' && body.reason.trim() ? body.reason.trim() : undefined
      );
      sendJson(res, 200, { ok: true, ticket });
      return true;
    }

    // POST /api/hub/audit
    if (req.method === 'POST' && pathname === '/api/hub/audit') {
      const body = (await readJsonBody(req)) as unknown as Omit<AuditRecord, 'id' | 'timestamp'>;
      const rec = appendAuditRecord(body);
      sendJson(res, 200, { ok: true, record: rec });
      return true;
    }

    // DELETE /api/hub/audit
    if (req.method === 'DELETE' && pathname === '/api/hub/audit') {
      clearAuditLog();
      sendJson(res, 200, { ok: true });
      return true;
    }

    // POST /api/hub/terms
    if (req.method === 'POST' && pathname === '/api/hub/terms') {
      const body = await readJsonBody(req);
      const result = importTermsToHubProject(
        String(body.terms || ''),
        typeof body.project === 'string' ? body.project : undefined,
        (body.category as EntityCategory) || 'org'
      );
      sendJson(res, 200, { ok: true, result });
      return true;
    }

    // POST /api/hub/restore
    if (req.method === 'POST' && pathname === '/api/hub/restore') {
      const body = await readJsonBody(req);
      const result = await restoreToLocalFile({
        maskedText: typeof body.maskedText === 'string' ? body.maskedText : undefined,
        inputFilePath: typeof body.inputFilePath === 'string' ? body.inputFilePath : undefined,
        outputPath: String(body.outputPath || ''),
        projectName: typeof body.project === 'string' ? body.project : undefined,
        includeFuzzy: Boolean(body.includeFuzzy),
        unscaleExcelNums: body.unscaleExcelNums !== false,
        client: 'privacy-hub-ui',
      });
      sendJson(res, 200, { ok: true, result });
      return true;
    }

    // POST /api/hub/connect/:client
    const connectMatch = pathname.match(/^\/api\/hub\/connect\/(claude-code|cursor|antigravity|codex)$/);
    if (req.method === 'POST' && connectMatch) {
      const clientId = connectMatch[1] as SupportedClientId;
      const body = await readJsonBody(req);
      const action = body.action === 'uninstall' ? 'uninstall' : 'install';
      const result =
        action === 'uninstall'
          ? uninstallClientConnector(clientId)
          : installClientConnector(clientId, {
              hubCliPath: options.hubCliPath,
              hookRunnerPath: options.hookRunnerPath,
              dryRun: Boolean(body.dryRun),
            });
      sendJson(res, 200, { ok: true, result });
      return true;
    }

    sendJson(res, 404, { ok: false, error: `未知接口：${pathname}` });
    return true;
  } catch (err) {
    sendJson(res, 500, {
      ok: false,
      error: err instanceof Error ? err.message : String(err),
    });
    return true;
  }
}
