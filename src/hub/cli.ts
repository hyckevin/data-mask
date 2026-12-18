#!/usr/bin/env node
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { getAllClientConnectorStatuses, installClientConnector, uninstallClientConnector } from './connectors';
import { maskFileToDisk, restoreToLocalFile } from './hubEngine';
import { loadHubConfig, readAuditLog, saveHubConfig } from './hubStore';
import { handleHubApiRequest } from './httpApi';
import { startStdioMcpServer } from './mcpServer';
import type { ProtectionMode, SupportedClientId } from './types';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

function getArgValue(args: string[], flag: string): string | undefined {
  const idx = args.indexOf(flag);
  if (idx >= 0 && idx + 1 < args.length) return args[idx + 1];
  return undefined;
}

function printHelp(): void {
  console.log(`data-mask · 纯本地隐私脱敏与跨平台 AI 隐私盾 CLI (v1.0.0)

用法:
  data-mask mcp                                          启动标准 Stdio MCP Server（供 Claude Code / Cursor / Codex / Antigravity 调用）
  data-mask serve [--port 48329]                         启动本机 127.0.0.1 隐私中枢 API 服务
  data-mask mask <input> -o <output> [-p <project>]      纯本地脱敏单个文档（.docx/.xlsx/.pdf/.md/.txt）
  data-mask restore <input> -o <output> [-p <project>]   纯本地还原文档或大模型回复
  data-mask connect <claude-code|cursor|antigravity|codex> [--dry-run]
                                                         一键配置对应 AI 客户端的 MCP + 薄 Hook
  data-mask disconnect <claude-code|cursor|antigravity|codex>
                                                         移除对应 AI 客户端的接入配置
  data-mask mode <confirm|auto|paused>                   切换隐私盾保护模式
  data-mask status                                       查看当前开关状态、客户端接入与最近审计记录
`);
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const cmd = args[0];

  if (!cmd || cmd === '-h' || cmd === '--help') {
    printHelp();
    return;
  }

  if (cmd === 'mcp') {
    startStdioMcpServer();
    return;
  }

  if (cmd === 'serve') {
    const port = Number(getArgValue(args, '--port') || loadHubConfig().hubPort || 48329);
    const hubCliPath = __filename;
    const hookRunnerPath = path.join(__dirname, 'hook-runner.mjs');
    const server = http.createServer(async (req, res) => {
      const handled = await handleHubApiRequest(req, res, { hubCliPath, hookRunnerPath });
      if (!handled) {
        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ ok: true, service: 'data-mask-privacy-hub', port }));
      }
    });
    server.listen(port, '127.0.0.1', () => {
      console.log(`data-mask 本地隐私中枢已启动：http://127.0.0.1:${port}/api/hub/state`);
    });
    return;
  }

  if (cmd === 'mask') {
    const input = args[1];
    const output = getArgValue(args, '-o') || getArgValue(args, '--output');
    const project = getArgValue(args, '-p') || getArgValue(args, '--project');
    if (!input || !output) {
      console.error('缺少参数：data-mask mask <input> -o <output> [-p <project>]');
      process.exit(1);
    }
    const res = await maskFileToDisk({ inputPath: input, outputPath: output, projectName: project });
    console.log(JSON.stringify(res, null, 2));
    return;
  }

  if (cmd === 'restore') {
    const input = args[1];
    const output = getArgValue(args, '-o') || getArgValue(args, '--output');
    const project = getArgValue(args, '-p') || getArgValue(args, '--project');
    if (!input || !output) {
      console.error('缺少参数：data-mask restore <input> -o <output> [-p <project>]');
      process.exit(1);
    }
    const res = await restoreToLocalFile({
      inputFilePath: input,
      outputPath: output,
      projectName: project,
      includeFuzzy: args.includes('--fuzzy'),
      client: 'cli',
    });
    console.log(JSON.stringify(res, null, 2));
    return;
  }

  if (cmd === 'connect' || cmd === 'disconnect') {
    const client = args[1] as SupportedClientId;
    if (!['claude-code', 'cursor', 'antigravity', 'codex'].includes(client)) {
      console.error('请指定客户端：claude-code | cursor | antigravity | codex');
      process.exit(1);
    }
    const hubCliPath = __filename;
    const hookRunnerPath = path.join(__dirname, 'hook-runner.mjs');
    const res =
      cmd === 'disconnect'
        ? uninstallClientConnector(client)
        : installClientConnector(client, {
            hubCliPath,
            hookRunnerPath,
            dryRun: args.includes('--dry-run'),
          });
    console.log(JSON.stringify(res, null, 2));
    return;
  }

  if (cmd === 'mode') {
    const m = args[1] as ProtectionMode;
    if (!['confirm', 'auto', 'paused'].includes(m)) {
      console.error('请指定模式：confirm | auto | paused');
      process.exit(1);
    }
    const cfg = saveHubConfig({ enabled: m !== 'paused', mode: m });
    console.log(JSON.stringify(cfg, null, 2));
    return;
  }

  if (cmd === 'status') {
    const cfg = loadHubConfig();
    const connectors = getAllClientConnectorStatuses({
      hubCliPath: __filename,
      hookRunnerPath: path.join(__dirname, 'hook-runner.mjs'),
    });
    const recentAudit = readAuditLog(15);
    console.log(JSON.stringify({ config: cfg, connectors, recentAudit }, null, 2));
    return;
  }

  console.error(`未知命令：${cmd}`);
  printHelp();
  process.exit(1);
}

void main();
