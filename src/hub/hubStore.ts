import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createEmptyProject } from '../core/storage';
import type { ProjectWorkspace } from '../core/types';
import type { ApprovalTicket, AuditRecord, HubConfig, VaultEntry } from './types';

export const DEFAULT_PROTECTED_EXTENSIONS = ['.docx', '.xlsx', '.pdf', '.md', '.txt', '.csv'];

export function getHubHomeDir(): string {
  const custom = process.env.DATA_MASK_HOME?.trim();
  const base = custom ? path.resolve(custom) : path.join(os.homedir(), '.data-mask');
  fs.mkdirSync(base, { recursive: true });
  return base;
}

export function getDefaultVaultDir(): string {
  const custom = process.env.DATA_MASK_VAULT_DIR?.trim();
  return custom ? path.resolve(custom) : path.join(os.homedir(), 'DataMask-Vault');
}

function getConfigPath(): string {
  return path.join(getHubHomeDir(), 'config.json');
}

function getProjectsPath(): string {
  return path.join(getHubHomeDir(), 'projects.json');
}

function getAuditPath(): string {
  return path.join(getHubHomeDir(), 'audit.jsonl');
}

function getTicketsDir(): string {
  const dir = path.join(getHubHomeDir(), 'tickets');
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

export function getDefaultHubConfig(): HubConfig {
  return {
    enabled: true,
    mode: 'confirm',
    vaultDir: getDefaultVaultDir(),
    protectedExtensions: [...DEFAULT_PROTECTED_EXTENSIONS],
    protectedDirs: [],
    allowDirs: [],
    defaultProjectName: '默认工作空间',
    hubPort: 48329,
  };
}

export function loadHubConfig(): HubConfig {
  const defaults = getDefaultHubConfig();
  const cfgPath = getConfigPath();
  if (!fs.existsSync(cfgPath)) return defaults;
  try {
    const raw = JSON.parse(fs.readFileSync(cfgPath, 'utf8')) as Partial<HubConfig>;
    return {
      ...defaults,
      ...raw,
      protectedExtensions: Array.isArray(raw.protectedExtensions)
        ? raw.protectedExtensions.map((e) => (e.startsWith('.') ? e.toLowerCase() : `.${e.toLowerCase()}`))
        : defaults.protectedExtensions,
      protectedDirs: Array.isArray(raw.protectedDirs) ? raw.protectedDirs : [],
      allowDirs: Array.isArray(raw.allowDirs) ? raw.allowDirs : [],
    };
  } catch {
    return defaults;
  }
}

export function saveHubConfig(patch: Partial<HubConfig>): HubConfig {
  const current = loadHubConfig();
  const next: HubConfig = {
    ...current,
    ...patch,
    protectedExtensions: Array.isArray(patch.protectedExtensions)
      ? patch.protectedExtensions
          .map((e) => e.trim().toLowerCase())
          .filter(Boolean)
          .map((e) => (e.startsWith('.') ? e : `.${e}`))
      : current.protectedExtensions,
    protectedDirs: Array.isArray(patch.protectedDirs)
      ? patch.protectedDirs.map((d) => expandHome(d.trim())).filter(Boolean)
      : current.protectedDirs,
    allowDirs: Array.isArray(patch.allowDirs)
      ? patch.allowDirs.map((d) => expandHome(d.trim())).filter(Boolean)
      : current.allowDirs,
    vaultDir: patch.vaultDir ? expandHome(patch.vaultDir.trim()) : current.vaultDir,
  };
  fs.writeFileSync(getConfigPath(), JSON.stringify(next, null, 2) + '\n', 'utf8');
  return next;
}

export function expandHome(inputPath: string): string {
  if (!inputPath) return inputPath;
  if (inputPath === '~') return os.homedir();
  if (inputPath.startsWith('~/') || inputPath.startsWith('~\\')) {
    return path.join(os.homedir(), inputPath.slice(2));
  }
  return path.resolve(inputPath);
}

function normalizeForCompare(p: string): string {
  const resolved = path.resolve(p);
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved;
}

function isInsideDir(targetPath: string, dirPath: string): boolean {
  if (!dirPath) return false;
  const target = normalizeForCompare(targetPath);
  const dir = normalizeForCompare(dirPath);
  return target === dir || target.startsWith(dir + path.sep);
}

/**
 * Determine whether a file path must be intercepted by the privacy shield under current config.
 */
export function isPathProtected(
  rawFilePath: string,
  config: HubConfig
): { protected: boolean; reason: string } {
  if (!config.enabled || config.mode === 'paused') {
    return { protected: false, reason: '隐私盾已暂停或关闭' };
  }
  const absPath = expandHome(rawFilePath);

  // 1. Vault directory is ALWAYS strictly protected (even if under an allowed parent)
  if (config.vaultDir && isInsideDir(absPath, config.vaultDir)) {
    return { protected: true, reason: '位于隔离金库目录（DataMask-Vault）' };
  }

  // 2. Explicit protected directories override allowDirs
  for (const pDir of config.protectedDirs) {
    if (isInsideDir(absPath, pDir)) {
      return { protected: true, reason: `位于受保护目录（${path.basename(pDir)}）` };
    }
  }

  // 3. Explicit allowlist directories bypass extension rule (e.g., open-source code repos)
  for (const aDir of config.allowDirs) {
    if (isInsideDir(absPath, aDir)) {
      return { protected: false, reason: `位于白名单目录（${path.basename(aDir)}）` };
    }
  }

  // 4. Protected document extensions
  const ext = path.extname(absPath).toLowerCase();
  if (ext && config.protectedExtensions.includes(ext)) {
    return { protected: true, reason: `受保护文档格式（${ext}）` };
  }

  return { protected: false, reason: '非受保护文档格式' };
}

/* ==================== Local Hub Projects ==================== */

export function loadHubProjects(): ProjectWorkspace[] {
  const pPath = getProjectsPath();
  if (!fs.existsSync(pPath)) {
    const def = createEmptyProject(loadHubConfig().defaultProjectName);
    saveHubProjects([def]);
    return [def];
  }
  try {
    const arr = JSON.parse(fs.readFileSync(pPath, 'utf8')) as ProjectWorkspace[];
    if (Array.isArray(arr) && arr.length > 0) return arr;
  } catch {
    // fall through
  }
  const def = createEmptyProject(loadHubConfig().defaultProjectName);
  saveHubProjects([def]);
  return [def];
}

export function saveHubProjects(projects: ProjectWorkspace[]): void {
  fs.writeFileSync(getProjectsPath(), JSON.stringify(projects, null, 2) + '\n', 'utf8');
}

export function getOrCreateHubProject(projectName?: string): ProjectWorkspace {
  const cfg = loadHubConfig();
  const targetName = (projectName || cfg.defaultProjectName || '默认工作空间').trim();
  const projects = loadHubProjects();
  const existing = projects.find((p) => p.name === targetName || p.id === targetName);
  if (existing) return existing;
  const created = createEmptyProject(targetName);
  projects.unshift(created);
  saveHubProjects(projects);
  return created;
}

export function upsertHubProject(updated: ProjectWorkspace): ProjectWorkspace {
  const projects = loadHubProjects();
  const idx = projects.findIndex((p) => p.id === updated.id);
  const next = { ...updated, updatedAt: Date.now() };
  if (idx >= 0) {
    projects[idx] = next;
  } else {
    projects.unshift(next);
  }
  saveHubProjects(projects);
  return next;
}

/* ==================== Pending Approval Tickets ==================== */

export function saveTicket(ticket: ApprovalTicket): void {
  const filePath = path.join(getTicketsDir(), `${ticket.ticketId}.json`);
  fs.writeFileSync(filePath, JSON.stringify(ticket, null, 2), 'utf8');
}

export function loadTicket(ticketId: string): ApprovalTicket | null {
  if (!/^[a-zA-Z0-9_-]+$/.test(ticketId)) return null;
  const filePath = path.join(getTicketsDir(), `${ticketId}.json`);
  if (!fs.existsSync(filePath)) return null;
  try {
    return JSON.parse(fs.readFileSync(filePath, 'utf8')) as ApprovalTicket;
  } catch {
    return null;
  }
}

export function listTickets(statusFilter?: ApprovalTicket['status']): ApprovalTicket[] {
  const dir = getTicketsDir();
  const out: ApprovalTicket[] = [];
  for (const name of fs.readdirSync(dir)) {
    if (!name.endsWith('.json')) continue;
    try {
      const t = JSON.parse(fs.readFileSync(path.join(dir, name), 'utf8')) as ApprovalTicket;
      if (!statusFilter || t.status === statusFilter) {
        out.push(t);
      }
    } catch {
      // ignore corrupted file
    }
  }
  return out.sort((a, b) => b.createdAt - a.createdAt);
}

/* ==================== Audit Log (Cross-Client Context File Trail) ==================== */

export function appendAuditRecord(
  input: Omit<AuditRecord, 'id' | 'timestamp'> & { id?: string; timestamp?: number }
): AuditRecord {
  const record: AuditRecord = {
    id: input.id || `aud_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
    timestamp: input.timestamp || Date.now(),
    client: input.client,
    tool: input.tool,
    sessionId: input.sessionId,
    filePath: input.filePath,
    displayName: input.displayName,
    status: input.status,
    entityCount: input.entityCount,
    hiddenCleanedCount: input.hiddenCleanedCount,
    projectName: input.projectName,
    ticketId: input.ticketId,
    detail: input.detail,
  };
  fs.appendFileSync(getAuditPath(), JSON.stringify(record) + '\n', 'utf8');
  return record;
}

export function readAuditLog(limit = 200): AuditRecord[] {
  const aPath = getAuditPath();
  if (!fs.existsSync(aPath)) return [];
  try {
    const lines = fs
      .readFileSync(aPath, 'utf8')
      .split(/\r?\n/)
      .filter((l) => l.trim().length > 0);
    const parsed: AuditRecord[] = [];
    for (let i = lines.length - 1; i >= 0 && parsed.length < limit; i--) {
      try {
        parsed.push(JSON.parse(lines[i]) as AuditRecord);
      } catch {
        // skip malformed line
      }
    }
    return parsed;
  } catch {
    return [];
  }
}

export function clearAuditLog(): void {
  const aPath = getAuditPath();
  if (fs.existsSync(aPath)) {
    fs.writeFileSync(aPath, '', 'utf8');
  }
}

/* ==================== Anonymous Vault Directory ==================== */

export function listVaultEntries(config: HubConfig, includeRealPath = false): VaultEntry[] {
  const dir = expandHome(config.vaultDir);
  if (!fs.existsSync(dir)) return [];
  const entries = fs
    .readdirSync(dir, { withFileTypes: true })
    .filter((d) => d.isFile() && !d.name.startsWith('.'))
    .sort((a, b) => a.name.localeCompare(b.name));

  return entries.map((d, idx) => {
    const full = path.join(dir, d.name);
    const stat = fs.statSync(full);
    return {
      vaultId: `vault_${idx + 1}`,
      ext: path.extname(d.name).toLowerCase() || '.txt',
      sizeBytes: stat.size,
      updatedAt: stat.mtimeMs,
      ...(includeRealPath ? { realPath: full } : {}),
    };
  });
}

export function resolveVaultOrFilePath(input: string, config: HubConfig): string {
  if (/^vault_\d+$/i.test(input.trim())) {
    const list = listVaultEntries(config, true);
    const hit = list.find((v) => v.vaultId.toLowerCase() === input.trim().toLowerCase());
    if (!hit?.realPath) {
      throw new Error(`隔离金库目录（${config.vaultDir}）中未找到编号 ${input}，请先调用 list_vault_files 查看最新编号。`);
    }
    return hit.realPath;
  }
  return expandHome(input);
}
