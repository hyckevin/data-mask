import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { ClientConnectorStatus, SupportedClientId } from './types';

export interface ConnectorPaths {
  hubCliPath?: string;
  hookRunnerPath?: string;
  homeDir?: string;
}

function getHome(opts?: ConnectorPaths): string {
  return opts?.homeDir || process.env.DATA_MASK_TEST_CLIENT_HOME || os.homedir();
}

function resolveDefaultBinPaths(opts?: ConnectorPaths): {
  nodeBin: string;
  hubCliPath: string;
  hookRunnerPath: string;
} {
  const nodeBin = process.execPath || 'node';
  const defaultRoot = path.resolve(process.cwd(), 'dist-hub');
  return {
    nodeBin,
    hubCliPath: opts?.hubCliPath || path.join(defaultRoot, 'cli.mjs'),
    hookRunnerPath: opts?.hookRunnerPath || path.join(defaultRoot, 'hook-runner.mjs'),
  };
}

function quoteForShell(p: string): string {
  return p.includes(' ') ? `"${p}"` : p;
}

function readJsonSafe(filePath: string): Record<string, unknown> {
  if (!fs.existsSync(filePath)) return {};
  try {
    return JSON.parse(fs.readFileSync(filePath, 'utf8')) as Record<string, unknown>;
  } catch {
    return {};
  }
}

function writeJsonWithBackup(filePath: string, data: Record<string, unknown>): void {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  if (fs.existsSync(filePath)) {
    const bak = `${filePath}.datamask.bak`;
    if (!fs.existsSync(bak)) {
      fs.copyFileSync(filePath, bak);
    }
  }
  fs.writeFileSync(filePath, JSON.stringify(data, null, 2) + '\n', 'utf8');
}

function getClientConfigPath(clientId: SupportedClientId, home: string): string {
  switch (clientId) {
    case 'claude-code':
      return path.join(home, '.claude', 'settings.json');
    case 'cursor':
      return path.join(home, '.cursor', 'mcp.json');
    case 'antigravity':
      return path.join(home, '.gemini', 'config', 'plugins', 'data-mask', 'plugin.json');
    case 'codex':
      return path.join(home, '.codex', 'config.toml');
  }
}

export function getAllClientConnectorStatuses(opts?: ConnectorPaths): ClientConnectorStatus[] {
  const home = getHome(opts);

  // 1. Claude Code
  const claudeMcp = readJsonSafe(path.join(home, '.claude.json'));
  const claudeSettings = readJsonSafe(path.join(home, '.claude', 'settings.json'));
  const claudeInstalled =
    Boolean((claudeMcp.mcpServers as Record<string, unknown> | undefined)?.['data-mask']) ||
    JSON.stringify(claudeSettings).includes('data-mask');

  // 2. Cursor
  const cursorMcp = readJsonSafe(path.join(home, '.cursor', 'mcp.json'));
  const cursorInstalled = Boolean(
    (cursorMcp.mcpServers as Record<string, unknown> | undefined)?.['data-mask']
  );

  // 3. Antigravity
  const agyPluginPath = getClientConfigPath('antigravity', home);
  const agyInstalled = fs.existsSync(agyPluginPath);

  // 4. Codex
  const codexPath = getClientConfigPath('codex', home);
  const codexInstalled =
    fs.existsSync(codexPath) && fs.readFileSync(codexPath, 'utf8').includes('[mcp_servers.data-mask]');

  return [
    {
      id: 'claude-code',
      name: 'Claude Code',
      installed: claudeInstalled,
      supportsHook: true,
      configPath: getClientConfigPath('claude-code', home),
      note: '支持标准 MCP + PreToolUse 毫秒级硬拦截与全量文件审计',
    },
    {
      id: 'cursor',
      name: 'Cursor',
      installed: cursorInstalled,
      supportsHook: true,
      configPath: getClientConfigPath('cursor', home),
      note: '支持标准 MCP + Hooks 文件拦截与审计',
    },
    {
      id: 'antigravity',
      name: 'Antigravity',
      installed: agyInstalled,
      supportsHook: true,
      configPath: agyPluginPath,
      note: '打包为原生插件（支持插件页一键热启停 + PreToolUse 拦截 + MCP）',
    },
    {
      id: 'codex',
      name: 'Codex CLI',
      installed: codexInstalled,
      supportsHook: false,
      configPath: codexPath,
      note: '支持标准 MCP + 隔离金库目录（~/DataMask-Vault）物理防偷读',
    },
  ];
}

export interface ConnectResult {
  clientId: SupportedClientId;
  action: 'install' | 'uninstall';
  dryRun: boolean;
  writtenFiles: string[];
  snippet: string;
  message: string;
}

export function installClientConnector(
  clientId: SupportedClientId,
  opts: ConnectorPaths & { dryRun?: boolean } = {}
): ConnectResult {
  const home = getHome(opts);
  const dryRun = Boolean(opts.dryRun);
  const { nodeBin, hubCliPath, hookRunnerPath } = resolveDefaultBinPaths(opts);
  const writtenFiles: string[] = [];

  if (clientId === 'claude-code') {
    const mcpFile = path.join(home, '.claude.json');
    const settingsFile = path.join(home, '.claude', 'settings.json');
    const mcpEntry = { command: nodeBin, args: [hubCliPath, 'mcp'] };
    const hookCmd = `${quoteForShell(nodeBin)} ${quoteForShell(hookRunnerPath)} --client claude-code`;
    const hookEntry = {
      matcher: 'Read|Bash',
      hooks: [{ type: 'command', command: hookCmd, timeout: 10 }],
    };

    const snippet = JSON.stringify(
      {
        mcpServers: { 'data-mask': mcpEntry },
        hooks: { PreToolUse: [hookEntry] },
      },
      null,
      2
    );

    if (!dryRun) {
      const mcpCfg = readJsonSafe(mcpFile);
      const servers = (mcpCfg.mcpServers as Record<string, unknown>) || {};
      servers['data-mask'] = mcpEntry;
      mcpCfg.mcpServers = servers;
      writeJsonWithBackup(mcpFile, mcpCfg);
      writtenFiles.push(mcpFile);

      const settings = readJsonSafe(settingsFile);
      const hooks = (settings.hooks as Record<string, unknown>) || {};
      const pre = Array.isArray(hooks.PreToolUse) ? (hooks.PreToolUse as Array<Record<string, unknown>>) : [];
      const filtered = pre.filter((h) => !JSON.stringify(h).includes('hook-runner'));
      filtered.push(hookEntry);
      hooks.PreToolUse = filtered;
      settings.hooks = hooks;
      writeJsonWithBackup(settingsFile, settings);
      writtenFiles.push(settingsFile);
    }

    return {
      clientId,
      action: 'install',
      dryRun,
      writtenFiles,
      snippet,
      message: dryRun
        ? '已生成 Claude Code MCP + PreToolUse Hook 配置预览'
        : '已接入 Claude Code（MCP + PreToolUse 拦截钩子），重启会话即生效',
    };
  }

  if (clientId === 'cursor') {
    const mcpFile = path.join(home, '.cursor', 'mcp.json');
    const hooksFile = path.join(home, '.cursor', 'hooks.json');
    const mcpEntry = { command: nodeBin, args: [hubCliPath, 'mcp'] };
    const hookCmd = `${quoteForShell(nodeBin)} ${quoteForShell(hookRunnerPath)} --client cursor`;

    const snippet = JSON.stringify(
      {
        mcpServers: { 'data-mask': mcpEntry },
        hooks: {
          version: 1,
          preToolUse: [{ matcher: 'Read|Shell', command: hookCmd }],
        },
      },
      null,
      2
    );

    if (!dryRun) {
      const mcpCfg = readJsonSafe(mcpFile);
      const servers = (mcpCfg.mcpServers as Record<string, unknown>) || {};
      servers['data-mask'] = mcpEntry;
      mcpCfg.mcpServers = servers;
      writeJsonWithBackup(mcpFile, mcpCfg);
      writtenFiles.push(mcpFile);

      const hooksCfg = readJsonSafe(hooksFile);
      hooksCfg.version = hooksCfg.version || 1;
      const hooksMap = (hooksCfg.hooks as Record<string, unknown>) || {};
      const pre = Array.isArray(hooksMap.preToolUse) ? (hooksMap.preToolUse as Array<Record<string, unknown>>) : [];
      const filtered = pre.filter((h) => !JSON.stringify(h).includes('hook-runner'));
      filtered.push({ matcher: 'Read|Shell', command: hookCmd });
      hooksMap.preToolUse = filtered;
      hooksCfg.hooks = hooksMap;
      writeJsonWithBackup(hooksFile, hooksCfg);
      writtenFiles.push(hooksFile);
    }

    return {
      clientId,
      action: 'install',
      dryRun,
      writtenFiles,
      snippet,
      message: dryRun
        ? '已生成 Cursor MCP + Hook 配置预览'
        : '已接入 Cursor（MCP + preToolUse 钩子），重新打开 Cursor 即生效',
    };
  }

  if (clientId === 'antigravity') {
    const pluginDir = path.join(home, '.gemini', 'config', 'plugins', 'data-mask');
    const pluginJson = {
      name: 'data-mask',
      version: '1.0.0',
      description:
        'data-mask 本地隐私盾：为 AI 工具提供脱敏总开关、人工对比确认放行门、匿名金库与上下文文件审计台（100% 本地零上传）。',
    };
    const mcpConfig = {
      mcpServers: {
        shield: {
          command: nodeBin,
          args: [hubCliPath, 'mcp'],
        },
      },
    };
    const hookCmd = `${quoteForShell(nodeBin)} ${quoteForShell(hookRunnerPath)} --client antigravity`;
    const hooksJson = {
      'data-mask-privacy-shield': {
        PreToolUse: [
          {
            matcher: 'read_file|view_file|mcp_agy-fast_fast_read_slices|mcp_agy-fast_fast_quick_outline|run_command',
            hooks: [{ type: 'command', command: hookCmd, timeout: 10 }],
          },
        ],
      },
    };
    const ruleMd = [
      '# data-mask 本地隐私盾规则',
      '',
      '- 当 `data-mask` 隐私盾拦截了某个敏感文档的直读时，严禁尝试用其他读取或终端命令绕过，必须调用 `data-mask` MCP 的 `mask_read_file` 工具。',
      '- 收到 `pending_approval` 状态与 `ticketId` 时，先提醒用户在 data-mask「AI 隐私盾」面板确认放行，确认后再调 `get_approved_masked_content`。',
      '- 输出带脱敏代号的结果后，优先调用 `restore_to_file` 在本地还原并直接写入目标文件，不将还原后的真实原文回传到对话中。',
    ].join('\n');

    const snippet = JSON.stringify({ pluginJson, mcpConfig, hooksJson }, null, 2);

    if (!dryRun) {
      fs.mkdirSync(path.join(pluginDir, 'rules'), { recursive: true });
      const p1 = path.join(pluginDir, 'plugin.json');
      const p2 = path.join(pluginDir, 'mcp_config.json');
      const p3 = path.join(pluginDir, 'hooks.json');
      const p4 = path.join(pluginDir, 'rules', 'AGENTS.md');
      fs.writeFileSync(p1, JSON.stringify(pluginJson, null, 2) + '\n', 'utf8');
      fs.writeFileSync(p2, JSON.stringify(mcpConfig, null, 2) + '\n', 'utf8');
      fs.writeFileSync(p3, JSON.stringify(hooksJson, null, 2) + '\n', 'utf8');
      fs.writeFileSync(p4, ruleMd + '\n', 'utf8');
      writtenFiles.push(p1, p2, p3, p4);
    }

    return {
      clientId,
      action: 'install',
      dryRun,
      writtenFiles,
      snippet,
      message: dryRun
        ? '已生成 Antigravity 原生插件配置预览'
        : '已安装 Antigravity 原生插件（~/.gemini/config/plugins/data-mask/），可在插件页随时热启停',
    };
  }

  // Codex CLI (~/.codex/config.toml)
  const codexFile = path.join(home, '.codex', 'config.toml');
  const escapedNode = nodeBin.replace(/\\/g, '\\\\');
  const escapedCli = hubCliPath.replace(/\\/g, '\\\\');
  const block = [
    '# >>> data-mask-mcp-start >>>',
    '[mcp_servers.data-mask]',
    `command = "${escapedNode}"`,
    `args = ["${escapedCli}", "mcp"]`,
    '# <<< data-mask-mcp-end <<<',
  ].join('\n');

  if (!dryRun) {
    fs.mkdirSync(path.dirname(codexFile), { recursive: true });
    let existing = '';
    if (fs.existsSync(codexFile)) {
      const bak = `${codexFile}.datamask.bak`;
      if (!fs.existsSync(bak)) fs.copyFileSync(codexFile, bak);
      existing = fs.readFileSync(codexFile, 'utf8');
    }
    const cleaned = existing
      .replace(/# >>> data-mask-mcp-start >>>[\s\S]*?# <<< data-mask-mcp-end <<<\n?/g, '')
      .trimEnd();
    const next = cleaned ? `${cleaned}\n\n${block}\n` : `${block}\n`;
    fs.writeFileSync(codexFile, next, 'utf8');
    writtenFiles.push(codexFile);
  }

  return {
    clientId,
    action: 'install',
    dryRun,
    writtenFiles,
    snippet: block,
    message: dryRun
      ? '已生成 Codex CLI config.toml MCP 配置预览'
      : '已接入 Codex CLI（~/.codex/config.toml），敏感文件建议放入 ~/DataMask-Vault 隔离金库',
  };
}

export function uninstallClientConnector(
  clientId: SupportedClientId,
  opts: ConnectorPaths = {}
): ConnectResult {
  const home = getHome(opts);
  const writtenFiles: string[] = [];

  if (clientId === 'claude-code') {
    const mcpFile = path.join(home, '.claude.json');
    if (fs.existsSync(mcpFile)) {
      const cfg = readJsonSafe(mcpFile);
      const servers = cfg.mcpServers as Record<string, unknown> | undefined;
      if (servers && 'data-mask' in servers) {
        delete servers['data-mask'];
        writeJsonWithBackup(mcpFile, cfg);
        writtenFiles.push(mcpFile);
      }
    }
    const settingsFile = path.join(home, '.claude', 'settings.json');
    if (fs.existsSync(settingsFile)) {
      const settings = readJsonSafe(settingsFile);
      const hooks = settings.hooks as Record<string, unknown> | undefined;
      if (hooks && Array.isArray(hooks.PreToolUse)) {
        hooks.PreToolUse = hooks.PreToolUse.filter((h) => !JSON.stringify(h).includes('hook-runner'));
        writeJsonWithBackup(settingsFile, settings);
        writtenFiles.push(settingsFile);
      }
    }
  } else if (clientId === 'cursor') {
    const mcpFile = path.join(home, '.cursor', 'mcp.json');
    if (fs.existsSync(mcpFile)) {
      const cfg = readJsonSafe(mcpFile);
      const servers = cfg.mcpServers as Record<string, unknown> | undefined;
      if (servers && 'data-mask' in servers) {
        delete servers['data-mask'];
        writeJsonWithBackup(mcpFile, cfg);
        writtenFiles.push(mcpFile);
      }
    }
    const hooksFile = path.join(home, '.cursor', 'hooks.json');
    if (fs.existsSync(hooksFile)) {
      const cfg = readJsonSafe(hooksFile);
      const hooks = cfg.hooks as Record<string, unknown> | undefined;
      if (hooks && Array.isArray(hooks.preToolUse)) {
        hooks.preToolUse = hooks.preToolUse.filter((h) => !JSON.stringify(h).includes('hook-runner'));
        writeJsonWithBackup(hooksFile, cfg);
        writtenFiles.push(hooksFile);
      }
    }
  } else if (clientId === 'antigravity') {
    const pluginDir = path.join(home, '.gemini', 'config', 'plugins', 'data-mask');
    if (fs.existsSync(pluginDir)) {
      fs.rmSync(pluginDir, { recursive: true, force: true });
      writtenFiles.push(pluginDir);
    }
  } else if (clientId === 'codex') {
    const codexFile = path.join(home, '.codex', 'config.toml');
    if (fs.existsSync(codexFile)) {
      const existing = fs.readFileSync(codexFile, 'utf8');
      const cleaned = existing
        .replace(/# >>> data-mask-mcp-start >>>[\s\S]*?# <<< data-mask-mcp-end <<<\n?/g, '')
        .trimEnd();
      fs.writeFileSync(codexFile, cleaned ? cleaned + '\n' : '', 'utf8');
      writtenFiles.push(codexFile);
    }
  }

  return {
    clientId,
    action: 'uninstall',
    dryRun: false,
    writtenFiles,
    snippet: '',
    message: `已移除 ${clientId} 中的 data-mask 接入配置`,
  };
}
