import path from 'node:path';
import { appendAuditRecord, isPathProtected, loadHubConfig } from './hubStore';

export interface HookEvalOutput {
  clientFormat: 'antigravity' | 'claude-cursor';
  decision: 'allow' | 'deny';
  reason?: string;
  matchedPath?: string;
  stdoutJson: Record<string, unknown>;
}

const FILE_READ_TOOL_RE =
  /^(?:read_file|view_file|read|file_read|read_resource|mcp_agy-fast_fast_read_slices|mcp_agy-fast_fast_quick_outline)$/i;

const SHELL_TOOL_RE = /^(?:run_command|bash|shell|execute_command|terminal)$/i;

const SHELL_READ_CMD_RE = /\b(?:cat|head|tail|less|more|sed|awk|grep|rg|strings|type|get-content)\b/i;

function extractCandidatePathsFromTool(
  toolName: string,
  args: Record<string, unknown>,
  cwd?: string
): string[] {
  const out = new Set<string>();
  const addPath = (raw: unknown) => {
    if (typeof raw !== 'string') return;
    const clean = raw.trim().replace(/^["']|["']$/g, '');
    if (!clean || clean.startsWith('-')) return;
    const resolved = path.isAbsolute(clean) || clean.startsWith('~') ? clean : cwd ? path.resolve(cwd, clean) : clean;
    out.add(resolved);
  };

  if (FILE_READ_TOOL_RE.test(toolName)) {
    addPath(args.Path);
    addPath(args.path);
    addPath(args.file_path);
    addPath(args.filePath);
    if (Array.isArray(args.paths)) {
      for (const p of args.paths) addPath(p);
    }
    if (Array.isArray(args.lineRanges)) {
      for (const lr of args.lineRanges) {
        if (typeof lr === 'string') addPath(lr.split(':')[0]);
      }
    }
    if (Array.isArray(args.outlines)) {
      for (const o of args.outlines) addPath(o);
    }
    return [...out];
  }

  if (SHELL_TOOL_RE.test(toolName)) {
    const cmd = String(args.CommandLine || args.command || args.cmd || '');
    if (!cmd || !SHELL_READ_CMD_RE.test(cmd)) return [];
    // Extract quoted or bare file-like tokens with extensions or path separators
    const tokens = cmd.match(/"[^"]+"|'[^']+'|\S+/g) || [];
    for (const tok of tokens) {
      const stripped = tok.replace(/^["']|["']$/g, '');
      if (
        /\.(?:docx|xlsx|pdf|md|txt|csv|doc|xls)$/i.test(stripped) ||
        stripped.includes('DataMask-Vault')
      ) {
        addPath(stripped);
      }
    }
  }

  return [...out];
}

/**
 * Pure, millisecond-level hook evaluator supporting Antigravity, Claude Code, and Cursor PreToolUse payloads.
 * Records every inspected file into `~/.data-mask/audit.jsonl` (blocked_pending vs direct_unmasked).
 */
export function evaluatePreToolUseHook(payload: Record<string, unknown>): HookEvalOutput {
  const isAntigravity = Boolean(payload.toolCall && typeof payload.toolCall === 'object');
  const clientFormat: 'antigravity' | 'claude-cursor' = isAntigravity ? 'antigravity' : 'claude-cursor';

  const toolCall = (payload.toolCall as Record<string, unknown> | undefined) || {};
  const toolName = String(isAntigravity ? toolCall.name || '' : payload.tool_name || payload.toolName || '');
  const toolArgs = (
    isAntigravity
      ? toolCall.args
      : payload.tool_input || payload.toolInput || payload.arguments || {}
  ) as Record<string, unknown>;
  const cwd = typeof payload.cwd === 'string' ? payload.cwd : undefined;
  const sessionId =
    typeof payload.conversationId === 'string'
      ? payload.conversationId
      : typeof payload.session_id === 'string'
      ? payload.session_id
      : undefined;
  const clientName =
    typeof payload._client === 'string'
      ? payload._client
      : isAntigravity
      ? 'antigravity'
      : 'claude-code';

  // Never intercept data-mask's own MCP tools
  if (/data[-_]mask|mask_read_file|restore_to_file|get_approved_masked_content/i.test(toolName)) {
    return {
      clientFormat,
      decision: 'allow',
      stdoutJson: isAntigravity ? { decision: 'allow' } : {},
    };
  }

  const paths = extractCandidatePathsFromTool(toolName, toolArgs || {}, cwd);
  if (paths.length === 0) {
    return {
      clientFormat,
      decision: 'allow',
      stdoutJson: isAntigravity ? { decision: 'allow' } : {},
    };
  }

  const config = loadHubConfig();
  for (const targetPath of paths) {
    const check = isPathProtected(targetPath, config);
    if (check.protected) {
      const reason =
        `data-mask 隐私盾已开启（${check.reason}）：已拦截 ${toolName} 直读「${path.basename(targetPath)}」。` +
        `请改为调用 data-mask MCP 工具 mask_read_file({ path: "${targetPath}" })，` +
        (config.mode === 'confirm'
          ? '等待用户在 data-mask 隐私盾核对脱敏前后对比并确认放行后再读取！'
          : '经本地自动脱敏后再读取！');

      appendAuditRecord({
        client: clientName,
        tool: toolName,
        sessionId,
        filePath: targetPath,
        displayName: path.basename(targetPath),
        status: 'blocked_pending',
        detail: `已拦截直读（${check.reason}），引导改走 data-mask MCP`,
      });

      const stdoutJson: Record<string, unknown> = isAntigravity
        ? { decision: 'deny', reason }
        : {
            hookSpecificOutput: {
              hookEventName: 'PreToolUse',
              permissionDecision: 'deny',
              permissionDecisionReason: reason,
            },
          };

      return {
        clientFormat,
        decision: 'deny',
        reason,
        matchedPath: targetPath,
        stdoutJson,
      };
    }

    // Allowed non-protected file (e.g. source code or paused): still record transparently in audit log!
    appendAuditRecord({
      client: clientName,
      tool: toolName,
      sessionId,
      filePath: targetPath,
      displayName: path.basename(targetPath),
      status: 'direct_unmasked',
      detail: check.reason,
    });
  }

  return {
    clientFormat,
    decision: 'allow',
    stdoutJson: isAntigravity ? { decision: 'allow' } : {},
  };
}

/** CLI entry when invoked directly as `node hook-runner.mjs [--client claude-code|cursor|antigravity]` */
export async function runHookFromStdin(): Promise<void> {
  const clientFlagIdx = process.argv.indexOf('--client');
  const explicitClient = clientFlagIdx >= 0 ? process.argv[clientFlagIdx + 1] : undefined;

  let raw = '';
  for await (const chunk of process.stdin) {
    raw += Buffer.isBuffer(chunk) ? chunk.toString('utf8') : String(chunk);
  }
  const trimmed = raw.trim();
  if (!trimmed) {
    process.stdout.write('{}\n');
    return;
  }

  try {
    const payload = JSON.parse(trimmed) as Record<string, unknown>;
    if (explicitClient) payload._client = explicitClient;
    const out = evaluatePreToolUseHook(payload);
    process.stdout.write(JSON.stringify(out.stdoutJson) + '\n');
  } catch {
    // Fail open cleanly if input is malformed
    process.stdout.write('{}\n');
  }
}

// Auto-run when executed as standalone hook script
const isDirectRun =
  typeof process !== 'undefined' &&
  Array.isArray(process.argv) &&
  process.argv[1] &&
  /hook-runner\.(?:mjs|js|ts)$/.test(process.argv[1]);

if (isDirectRun) {
  void runHookFromStdin();
}
