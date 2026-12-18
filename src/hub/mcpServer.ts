import readline from 'node:readline';
import type { EntityCategory } from '../core/types';
import {
  getApprovedTicketContent,
  importTermsToHubProject,
  requestMaskedFileRead,
  restoreToLocalFile,
} from './hubEngine';
import { listVaultEntries, loadHubConfig, readAuditLog } from './hubStore';

interface JsonRpcRequest {
  jsonrpc: '2.0';
  id?: string | number | null;
  method: string;
  params?: Record<string, unknown>;
}

const MCP_PROTOCOL_VERSION = '2024-11-05';
const SERVER_INFO = {
  name: 'data-mask',
  version: '1.0.0',
};

export const MCP_TOOLS = [
  {
    name: 'get_privacy_status',
    description:
      '查询本机 data-mask 隐私盾开关状态、当前保护模式（confirm 人工确认门 / auto 词库自动脱敏 / paused 暂停）、隔离金库路径与最近上下文文件审计统计。',
    inputSchema: {
      type: 'object',
      properties: {},
    },
  },
  {
    name: 'list_vault_files',
    description:
      '列出隔离金库目录（~/DataMask-Vault）中的待脱敏文件，仅返回匿名编号（vault_1, vault_2...）与文件格式，不暴露真实文件名，防止公司名从路径泄露。',
    inputSchema: {
      type: 'object',
      properties: {},
    },
  },
  {
    name: 'mask_read_file',
    description:
      '纯本地脱敏读取敏感文档（支持 .docx/.xlsx/.pdf/.md/.txt/.csv，支持传入本机路径或 list_vault_files 返回的 vault_N 匿名编号）。当「人工确认门」开启时，会等待用户在 data-mask 界面核对脱敏前后对比并点确认后才返回脱敏稿；超时未点确认则返回 ticketId 工单号，绝不泄露原文。',
    inputSchema: {
      type: 'object',
      properties: {
        path: {
          type: 'string',
          description: '本地文件路径或匿名金库编号（如 vault_1）',
        },
        project: {
          type: 'string',
          description: '可选：项目工作空间名（同项目多文件共用映射代号）',
        },
        waitSeconds: {
          type: 'number',
          description: '可选：人工确认模式下短时同步等待秒数（默认 15 秒，超时自动返回异步 ticketId）',
        },
        client: {
          type: 'string',
          description: '可选：调用方客户端名称（如 claude-code / cursor / codex / antigravity）',
        },
      },
      required: ['path'],
    },
  },
  {
    name: 'get_approved_masked_content',
    description:
      '凭 mask_read_file 返回的 ticketId 拉取用户已在 data-mask 隐私盾核对并确认放行的脱敏稿。若用户尚未确认或已拒绝，不会返回任何文档内容。',
    inputSchema: {
      type: 'object',
      properties: {
        ticketId: {
          type: 'string',
          description: '待确认工单号（如 tk_xxx）',
        },
      },
      required: ['ticketId'],
    },
  },
  {
    name: 'restore_to_file',
    description:
      '将大模型生成的带【】代号回复文本（或改写后的 .docx/.xlsx 文件）在本地一键还原为真实敏感内容并直接写入 outputPath 硬盘文件。为守住零上传红线，仅返回还原统计，绝不将还原后的真实正文回传至大模型上下文！',
    inputSchema: {
      type: 'object',
      properties: {
        maskedText: {
          type: 'string',
          description: '大模型生成的带脱敏代号的回复文本（与 inputFilePath 二选一）',
        },
        inputFilePath: {
          type: 'string',
          description: '大模型改写后的脱敏文件路径（支持 .docx / .xlsx / .md / .txt，与 maskedText 二选一）',
        },
        outputPath: {
          type: 'string',
          description: '本地输出终稿文件路径（还原结果直接写入此路径）',
        },
        project: {
          type: 'string',
          description: '可选：项目工作空间名（须与脱敏时一致）',
        },
        includeFuzzy: {
          type: 'boolean',
          description: '可选：是否同时自动补回疑似变形代号（默认 false）',
        },
        unscaleExcelNums: {
          type: 'boolean',
          description: '可选：还原 .xlsx 时是否同步反缩放数值列（默认 true）',
        },
      },
      required: ['outputPath'],
    },
  },
  {
    name: 'list_audit_log',
    description:
      '列出当前本机 AI 上下文文件审计清单，透明展示读取过哪些文件、哪些经脱敏放行、哪些未脱敏直读、哪些被拦截或拒绝。',
    inputSchema: {
      type: 'object',
      properties: {
        limit: {
          type: 'number',
          description: '最多返回条数（默认 30）',
        },
      },
    },
  },
  {
    name: 'import_project_terms',
    description:
      '批量向指定项目工作空间导入自定义敏感词与别名（每行一条，支持 全称,简称1,简称2 逗号或 Tab 分隔）。',
    inputSchema: {
      type: 'object',
      properties: {
        terms: {
          type: 'string',
          description: '多行敏感词列表',
        },
        project: {
          type: 'string',
          description: '可选：项目工作空间名',
        },
        category: {
          type: 'string',
          enum: ['org', 'person', 'proj', 'money', 'contact'],
          description: '可选：默认实体分类（默认 org）',
        },
      },
      required: ['terms'],
    },
  },
];

export async function handleMcpToolCall(
  name: string,
  args: Record<string, unknown>,
  defaultClient = 'mcp-client'
): Promise<{ content: Array<{ type: 'text'; text: string }>; isError?: boolean }> {
  try {
    if (name === 'get_privacy_status') {
      const cfg = loadHubConfig();
      const recent = readAuditLog(50);
      const summary = {
        enabled: cfg.enabled,
        mode: cfg.mode,
        vaultDir: cfg.vaultDir,
        protectedExtensions: cfg.protectedExtensions,
        hubUrl: `http://127.0.0.1:${cfg.hubPort}/?tab=hub`,
        auditSummary: {
          totalRecent: recent.length,
          maskedApproved: recent.filter((r) => r.status === 'masked_approved').length,
          maskedAuto: recent.filter((r) => r.status === 'masked_auto').length,
          blockedPending: recent.filter((r) => r.status === 'blocked_pending').length,
          directUnmasked: recent.filter((r) => r.status === 'direct_unmasked').length,
        },
      };
      return { content: [{ type: 'text', text: JSON.stringify(summary, null, 2) }] };
    }

    if (name === 'list_vault_files') {
      const cfg = loadHubConfig();
      const entries = listVaultEntries(cfg, false);
      return {
        content: [
          {
            type: 'text',
            text: JSON.stringify(
              {
                vaultDir: cfg.vaultDir,
                count: entries.length,
                files: entries,
                note: '仅返回匿名编号 vault_N（屏蔽真实文件名防泄密）；请传 vault_N 给 mask_read_file。',
              },
              null,
              2
            ),
          },
        ],
      };
    }

    if (name === 'mask_read_file') {
      const targetPath = String(args.path || '').trim();
      if (!targetPath) throw new Error('缺少 path 参数');
      const waitSec = typeof args.waitSeconds === 'number' ? Math.min(Math.max(args.waitSeconds, 0), 45) : 15;
      const res = await requestMaskedFileRead({
        filePathOrVaultId: targetPath,
        projectName: typeof args.project === 'string' ? args.project : undefined,
        client: typeof args.client === 'string' ? args.client : defaultClient,
        waitMs: waitSec * 1000,
      });
      return { content: [{ type: 'text', text: JSON.stringify(res, null, 2) }] };
    }

    if (name === 'get_approved_masked_content') {
      const ticketId = String(args.ticketId || '').trim();
      if (!ticketId) throw new Error('缺少 ticketId 参数');
      const res = getApprovedTicketContent(ticketId);
      return { content: [{ type: 'text', text: JSON.stringify(res, null, 2) }] };
    }

    if (name === 'restore_to_file') {
      const outputPath = String(args.outputPath || '').trim();
      if (!outputPath) throw new Error('缺少 outputPath 参数');
      const res = await restoreToLocalFile({
        maskedText: typeof args.maskedText === 'string' ? args.maskedText : undefined,
        inputFilePath: typeof args.inputFilePath === 'string' ? args.inputFilePath : undefined,
        outputPath,
        projectName: typeof args.project === 'string' ? args.project : undefined,
        includeFuzzy: Boolean(args.includeFuzzy),
        unscaleExcelNums: args.unscaleExcelNums !== false,
        client: defaultClient,
      });
      return { content: [{ type: 'text', text: JSON.stringify(res, null, 2) }] };
    }

    if (name === 'list_audit_log') {
      const limit = typeof args.limit === 'number' ? Math.min(Math.max(args.limit, 1), 200) : 30;
      const records = readAuditLog(limit);
      return {
        content: [
          {
            type: 'text',
            text: JSON.stringify({ count: records.length, records }, null, 2),
          },
        ],
      };
    }

    if (name === 'import_project_terms') {
      const terms = String(args.terms || '');
      const res = importTermsToHubProject(
        terms,
        typeof args.project === 'string' ? args.project : undefined,
        (args.category as EntityCategory) || 'org'
      );
      return { content: [{ type: 'text', text: JSON.stringify(res, null, 2) }] };
    }

    return {
      isError: true,
      content: [{ type: 'text', text: `未知 MCP 工具：${name}` }],
    };
  } catch (err) {
    return {
      isError: true,
      content: [{ type: 'text', text: err instanceof Error ? err.message : String(err) }],
    };
  }
}

export async function handleMcpJsonRpc(
  req: JsonRpcRequest,
  defaultClient = 'mcp-client'
): Promise<Record<string, unknown> | null> {
  if (req.method === 'notifications/initialized') {
    return null;
  }
  if (req.method === 'ping') {
    return { jsonrpc: '2.0', id: req.id ?? null, result: {} };
  }
  if (req.method === 'initialize') {
    const clientName =
      ((req.params?.clientInfo as { name?: string } | undefined)?.name || defaultClient).trim();
    return {
      jsonrpc: '2.0',
      id: req.id ?? null,
      result: {
        protocolVersion: MCP_PROTOCOL_VERSION,
        capabilities: { tools: {} },
        serverInfo: SERVER_INFO,
        instructions:
          `data-mask 本地隐私盾 MCP（当前调用端：${clientName}）。读取敏感文档请用 mask_read_file 或 list_vault_files；禁止绕过直接读原文件；还原结果请用 restore_to_file 直接写盘。`,
      },
    };
  }
  if (req.method === 'tools/list') {
    return {
      jsonrpc: '2.0',
      id: req.id ?? null,
      result: { tools: MCP_TOOLS },
    };
  }
  if (req.method === 'tools/call') {
    const toolName = String(req.params?.name || '');
    const toolArgs = (req.params?.arguments as Record<string, unknown>) || {};
    const result = await handleMcpToolCall(toolName, toolArgs, defaultClient);
    return {
      jsonrpc: '2.0',
      id: req.id ?? null,
      result,
    };
  }
  return {
    jsonrpc: '2.0',
    id: req.id ?? null,
    error: { code: -32601, message: `Method not found: ${req.method}` },
  };
}

/** Start standard newline-delimited JSON-RPC 2.0 MCP Server over stdio */
export function startStdioMcpServer(): void {
  let detectedClient = 'mcp-client';
  const rl = readline.createInterface({
    input: process.stdin,
    crlfDelay: Infinity,
  });

  rl.on('line', async (line) => {
    const trimmed = line.trim();
    if (!trimmed) return;
    let req: JsonRpcRequest;
    try {
      req = JSON.parse(trimmed) as JsonRpcRequest;
    } catch {
      process.stdout.write(
        JSON.stringify({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } }) + '\n'
      );
      return;
    }
    if (req.method === 'initialize') {
      const cName = (req.params?.clientInfo as { name?: string } | undefined)?.name;
      if (cName) detectedClient = cName;
    }
    const resp = await handleMcpJsonRpc(req, detectedClient);
    if (resp) {
      process.stdout.write(JSON.stringify(resp) + '\n');
    }
  });
}
