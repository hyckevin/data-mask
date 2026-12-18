import { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  Copy,
  FolderLock,
  Plug,
  Plus,
  RefreshCw,
  Shield,
  ShieldAlert,
  ShieldCheck,
  ShieldOff,
  Terminal,
  Trash2,
  X,
  XCircle,
} from 'lucide-react';
import { isDesktopApp } from '../core/desktopBridge';
import type { EntityCategory } from '../core/types';
import type {
  ApprovalTicket,
  AuditRecord,
  ClientConnectorStatus,
  HubConfig,
  ProtectionMode,
  SupportedClientId,
  VaultEntry,
} from '../hub/types';
import { CustomSelect } from './CustomSelect';

interface HubStatePayload {
  ok: boolean;
  config: HubConfig;
  projects: Array<{ id: string; name: string; entityCount: number; updatedAt: number }>;
  pendingTickets: ApprovalTicket[];
  recentTickets: ApprovalTicket[];
  auditLogs: AuditRecord[];
  vaultFiles: VaultEntry[];
  vaultDirExists: boolean;
  connectors: ClientConnectorStatus[];
}

interface PrivacyHubViewProps {
  onPendingCountChange?: (count: number) => void;
}

function resolveHubApiBase(): string | null {
  if (typeof window === 'undefined') return null;
  if (isDesktopApp()) return '';
  const host = window.location.hostname;
  if (host === '127.0.0.1' || host === 'localhost') {
    return window.location.port === '48329' ? '' : 'http://127.0.0.1:48329';
  }
  return null;
}

function formatTime(ts: number): string {
  const d = new Date(ts);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}

const AUDIT_STATUS_META: Record<
  AuditRecord['status'],
  { label: string; color: string; bg: string }
> = {
  masked_approved: { label: '已确认脱敏放行', color: 'var(--ok)', bg: 'rgba(52, 211, 153, 0.14)' },
  masked_auto: { label: '自动脱敏放行', color: 'var(--ok)', bg: 'rgba(52, 211, 153, 0.14)' },
  blocked_pending: { label: '已拦截待确认', color: 'var(--warn)', bg: 'rgba(245, 158, 11, 0.16)' },
  rejected: { label: '已拒绝读取', color: 'var(--err)', bg: 'rgba(239, 68, 68, 0.15)' },
  direct_unmasked: { label: '未脱敏直读', color: 'var(--text-2)', bg: 'var(--bg-recess)' },
  restored_to_file: { label: '已本地还原落盘', color: 'var(--accent)', bg: 'rgba(99, 179, 237, 0.15)' },
};

const CAT_OPTIONS = [
  { value: 'org', label: '公司/机构' },
  { value: 'person', label: '人名' },
  { value: 'proj', label: '项目/代号' },
  { value: 'money', label: '金额' },
  { value: 'contact', label: '联系/证件' },
];

export function PrivacyHubView({ onPendingCountChange }: PrivacyHubViewProps) {
  const apiBase = resolveHubApiBase();
  const [hubState, setHubState] = useState<HubStatePayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [offlineReason, setOfflineReason] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);
  const [activeTicketId, setActiveTicketId] = useState<string | null>(null);
  const [quickTerm, setQuickTerm] = useState('');
  const [quickCat, setQuickCat] = useState<EntityCategory>('org');
  const [testFilePath, setTestFilePath] = useState('');
  const [snippetModal, setSnippetModal] = useState<{ title: string; snippet: string } | null>(null);
  const [busyAction, setBusyAction] = useState<string | null>(null);

  const fetchState = useCallback(async () => {
    if (apiBase === null) {
      setLoading(false);
      setOfflineReason('web-public');
      onPendingCountChange?.(0);
      return;
    }
    try {
      const resp = await fetch(`${apiBase}/api/hub/state`, { cache: 'no-store' });
      if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
      const data = (await resp.json()) as HubStatePayload;
      setHubState(data);
      setOfflineReason(null);
      onPendingCountChange?.(data.pendingTickets.length);
      if (data.pendingTickets.length > 0) {
        setActiveTicketId((prev) =>
          prev && data.pendingTickets.some((t) => t.ticketId === prev)
            ? prev
            : data.pendingTickets[0].ticketId
        );
      } else {
        setActiveTicketId(null);
      }
    } catch {
      setHubState(null);
      setOfflineReason('daemon-stopped');
      onPendingCountChange?.(0);
    } finally {
      setLoading(false);
    }
  }, [apiBase, onPendingCountChange]);

  useEffect(() => {
    void fetchState();
    if (apiBase === null) return;
    const timer = window.setInterval(() => {
      void fetchState();
    }, 2500);
    return () => window.clearInterval(timer);
  }, [apiBase, fetchState]);

  const showToast = (kind: 'ok' | 'err', text: string) => {
    setNotice({ kind, text });
    window.setTimeout(() => {
      setNotice((curr) => (curr?.text === text ? null : curr));
    }, 4500);
  };

  const updateConfig = async (patch: Partial<HubConfig>) => {
    if (apiBase === null) return;
    setBusyAction('config');
    try {
      const resp = await fetch(`${apiBase}/api/hub/config`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(patch),
      });
      const data = await resp.json();
      if (!data.ok) throw new Error(data.error || '更新失败');
      await fetchState();
      showToast('ok', '隐私盾开关与规则已实时生效（全部已接入 AI 客户端同步生效）');
    } catch (err) {
      showToast('err', err instanceof Error ? err.message : '保存配置失败');
    } finally {
      setBusyAction(null);
    }
  };

  const handleReviewPatch = async (
    ticketId: string,
    patch: { toggleEntityId?: string; bulkAddText?: string; bulkCategory?: EntityCategory; moneyScaleEnabled?: boolean }
  ) => {
    if (apiBase === null) return;
    setBusyAction(`review:${ticketId}`);
    try {
      const resp = await fetch(`${apiBase}/api/hub/tickets/${ticketId}/review`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(patch),
      });
      const data = await resp.json();
      if (!data.ok) throw new Error(data.error || '更新审校失败');
      await fetchState();
    } catch (err) {
      showToast('err', err instanceof Error ? err.message : '更新审校失败');
    } finally {
      setBusyAction(null);
    }
  };

  const handleApproveTicket = async (ticketId: string) => {
    if (apiBase === null) return;
    setBusyAction(`approve:${ticketId}`);
    try {
      const resp = await fetch(`${apiBase}/api/hub/tickets/${ticketId}/approve`, { method: 'POST' });
      const data = await resp.json();
      if (!data.ok) throw new Error(data.error || '放行失败');
      await fetchState();
      showToast('ok', '已确认放行脱敏稿进入 AI 上下文，本地待审原文已立即销毁');
    } catch (err) {
      showToast('err', err instanceof Error ? err.message : '放行失败');
    } finally {
      setBusyAction(null);
    }
  };

  const handleRejectTicket = async (ticketId: string) => {
    if (apiBase === null) return;
    setBusyAction(`reject:${ticketId}`);
    try {
      const resp = await fetch(`${apiBase}/api/hub/tickets/${ticketId}/reject`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ reason: '用户在 data-mask 隐私盾中拒绝放行该文件' }),
      });
      const data = await resp.json();
      if (!data.ok) throw new Error(data.error || '拒绝失败');
      await fetchState();
      showToast('ok', '已拒绝放行，AI 无法获取该文件内容');
    } catch (err) {
      showToast('err', err instanceof Error ? err.message : '操作失败');
    } finally {
      setBusyAction(null);
    }
  };

  const handleConnectorAction = async (
    clientId: SupportedClientId,
    action: 'install' | 'uninstall',
    dryRun = false
  ) => {
    if (apiBase === null) return;
    setBusyAction(`conn:${clientId}`);
    try {
      const resp = await fetch(`${apiBase}/api/hub/connect/${clientId}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action, dryRun }),
      });
      const data = await resp.json();
      if (!data.ok) throw new Error(data.error || '配置失败');
      if (dryRun) {
        setSnippetModal({ title: `${clientId} MCP + Hook 配置预览`, snippet: data.result.snippet });
      } else {
        await fetchState();
        showToast('ok', data.result.message);
      }
    } catch (err) {
      showToast('err', err instanceof Error ? err.message : '连接客户端失败');
    } finally {
      setBusyAction(null);
    }
  };

  const handleStageTestFile = async () => {
    if (apiBase === null || !testFilePath.trim()) return;
    setBusyAction('stage');
    try {
      const resp = await fetch(`${apiBase}/api/hub/stage`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ path: testFilePath.trim(), client: 'self-test' }),
      });
      const data = await resp.json();
      if (!data.ok) throw new Error(data.error || '送审失败');
      setTestFilePath('');
      await fetchState();
      showToast('ok', data.result.message || '已送入待确认队列');
    } catch (err) {
      showToast('err', err instanceof Error ? err.message : '送审失败');
    } finally {
      setBusyAction(null);
    }
  };

  const copySnippet = async (text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      showToast('ok', '配置内容已复制到剪贴板');
    } catch {
      showToast('err', '浏览器限制剪贴板写入，请手动全选复制');
    }
  };

  // Fallback guide when opened on public website without local desktop daemon
  if (!loading && offlineReason) {
    const cliQuickCmd = `pnpm run build:hub\nnode dist-hub/cli.mjs connect claude-code   # 也支持 cursor / antigravity / codex\nnode dist-hub/cli.mjs serve                 # 启动本机 127.0.0.1:48329 隐私盾中枢`;
    return (
      <div className="vault-shell">
        <div className="vault-inner" style={{ maxWidth: 920 }}>
          <div className="panel-card" style={{ gap: 14 }}>
            <h2 className="panel-card-title" style={{ fontSize: 17 }}>
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
                <ShieldCheck size={18} color="var(--accent)" />
                跨平台 AI 隐私盾（MCP + 人工确认门 + 上下文审计台）
              </span>
              <span className="mono" style={{ fontSize: 12, color: 'var(--warn)' }}>
                {offlineReason === 'web-public' ? '需运行本地桌面端或本地守护进程' : '未检测到本地中枢（127.0.0.1:48329）'}
              </span>
            </h2>
            <p className="panel-card-desc" style={{ margin: 0, lineHeight: 1.75 }}>
              「AI 隐私盾」用于把 <strong>Claude Code、Cursor、Antigravity、Codex</strong> 等外部 AI 工具统一纳管到你的本机隐私闸门之下：
              支持<strong>总开关一键启停</strong>、<strong>脱敏前后人工对比确认后才进上下文</strong>、<strong>隔离金库目录防文件名泄密</strong>，以及实时展示<strong>AI 上下文读过哪些文件、哪些经过脱敏</strong>。
            </p>
            <div
              style={{
                display: 'grid',
                gridTemplateColumns: 'repeat(auto-fit, minmax(260px, 1fr))',
                gap: 12,
              }}
            >
              <div
                style={{
                  padding: '12px 14px',
                  borderRadius: 'var(--radius-sm)',
                  background: 'var(--bg-recess)',
                  border: '1px solid var(--line-soft)',
                }}
              >
                <strong style={{ fontSize: 13.5, display: 'block', marginBottom: 6 }}>
                  方式一（推荐）：使用 Windows / macOS 离线桌面客户端
                </strong>
                <p style={{ margin: 0, fontSize: 12.5, color: 'var(--text-2)', lineHeight: 1.65 }}>
                  桌面客户端原生内置 <code>127.0.0.1:48329</code> 隐私中枢，打开即自动连上本面板，可直接一键接入各家 AI 工具并弹窗审批。
                </p>
              </div>
              <div
                style={{
                  padding: '12px 14px',
                  borderRadius: 'var(--radius-sm)',
                  background: 'var(--bg-recess)',
                  border: '1px solid var(--line-soft)',
                }}
              >
                <strong style={{ fontSize: 13.5, display: 'block', marginBottom: 6 }}>
                  方式二（开发者）：从本仓库源码直接启动本地中枢
                </strong>
                <pre
                  className="mono"
                  style={{
                    margin: '6px 0 0',
                    fontSize: 11.5,
                    lineHeight: 1.55,
                    whiteSpace: 'pre-wrap',
                    color: 'var(--text-2)',
                  }}
                >
                  {cliQuickCmd}
                </pre>
              </div>
            </div>
            <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
              <button
                type="button"
                className="btn btn-primary btn-sm"
                onClick={() => void fetchState()}
              >
                <RefreshCw size={13} />
                重新检测本地中枢
              </button>
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                onClick={() => void copySnippet(cliQuickCmd)}
              >
                <Copy size={13} />
                复制 CLI 启动命令
              </button>
            </div>
            {notice && (
              <div className={`inline-feedback ${notice.kind === 'ok' ? '' : 'err'}`}>
                <span>{notice.text}</span>
              </div>
            )}
          </div>
        </div>
      </div>
    );
  }

  const cfg = hubState?.config;
  const activeTicket =
    hubState?.pendingTickets.find((t) => t.ticketId === activeTicketId) ||
    hubState?.pendingTickets[0] ||
    null;
  const auditLogs = hubState?.auditLogs || [];

  const auditStats = {
    masked: auditLogs.filter((r) => r.status === 'masked_approved' || r.status === 'masked_auto').length,
    direct: auditLogs.filter((r) => r.status === 'direct_unmasked').length,
    blocked: auditLogs.filter((r) => r.status === 'blocked_pending').length,
    rejected: auditLogs.filter((r) => r.status === 'rejected').length,
  };

  return (
    <div className="vault-shell">
      <div className="vault-inner" style={{ maxWidth: 1180, display: 'flex', flexDirection: 'column', gap: 16 }}>
        {notice && (
          <div className={`inline-feedback ${notice.kind === 'ok' ? '' : 'err'}`}>
            {notice.kind === 'ok' ? <Check size={14} /> : <AlertTriangle size={14} />}
            <span>{notice.text}</span>
          </div>
        )}

        {/* Section 1: Master Switch & Protection Mode */}
        <div className="panel-card" style={{ gap: 14 }}>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 12 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
              {cfg?.enabled && cfg.mode !== 'paused' ? (
                <ShieldCheck size={20} color="var(--ok)" />
              ) : (
                <ShieldOff size={20} color="var(--warn)" />
              )}
              <div>
                <div style={{ fontSize: 16, fontWeight: 700, color: 'var(--text-1)' }}>
                  AI 隐私盾总控开关（跨客户端统一生效）
                </div>
                <div style={{ fontSize: 12.5, color: 'var(--text-3)', marginTop: 2 }}>
                  实时控制 Claude Code / Cursor / Antigravity / Codex 对本地文档的读取策略；全部处理严格在 127.0.0.1 本机完成
                </div>
              </div>
            </div>

            <label className="switch-label" style={{ fontSize: 13.5, fontWeight: 600 }}>
              <input
                type="checkbox"
                className="toggle-switch"
                checked={Boolean(cfg?.enabled && cfg.mode !== 'paused')}
                disabled={!cfg || busyAction === 'config'}
                onChange={(e) =>
                  void updateConfig({
                    enabled: e.target.checked,
                    mode: e.target.checked ? (cfg?.mode === 'paused' ? 'confirm' : cfg?.mode || 'confirm') : 'paused',
                  })
                }
              />
              <span>{cfg?.enabled && cfg.mode !== 'paused' ? '隐私盾已开启' : '已暂停保护'}</span>
            </label>
          </div>

          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
            {(
              [
                {
                  id: 'confirm',
                  label: '人工对比确认门（推荐）',
                  desc: '拦截直读 → 在本页核对脱敏前后对比 → 点「确认放行」才进 AI 上下文',
                },
                {
                  id: 'auto',
                  label: '词库自动脱敏直出',
                  desc: '复用项目字典自动脱敏后返回给 AI，不阻塞等待确认',
                },
                {
                  id: 'paused',
                  label: '临时暂停',
                  desc: '放行文件读取（仍记录进下方审计清单以便回溯）',
                },
              ] as Array<{ id: ProtectionMode; label: string; desc: string }>
            ).map((opt) => {
              const active = cfg?.mode === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  className={`btn btn-sm ${active ? 'btn-primary' : 'btn-ghost'}`}
                  title={opt.desc}
                  disabled={!cfg || busyAction === 'config'}
                  onClick={() =>
                    void updateConfig({
                      enabled: opt.id !== 'paused',
                      mode: opt.id,
                    })
                  }
                >
                  {opt.label}
                </button>
              );
            })}
            <button
              type="button"
              className="btn btn-subtle btn-sm"
              style={{ marginLeft: 'auto' }}
              onClick={() => void fetchState()}
            >
              <RefreshCw size={13} />
              刷新状态
            </button>
          </div>

          {cfg && (
            <div
              style={{
                display: 'flex',
                flexWrap: 'wrap',
                gap: 14,
                padding: '10px 12px',
                borderRadius: 'var(--radius-sm)',
                background: 'var(--bg-recess)',
                border: '1px solid var(--line-soft)',
                fontSize: 12.5,
                color: 'var(--text-2)',
              }}
            >
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                <FolderLock size={14} color="var(--accent)" />
                隔离金库目录：<code className="mono">{cfg.vaultDir}</code>
                {!hubState?.vaultDirExists && (
                  <button
                    type="button"
                    className="btn btn-subtle btn-sm"
                    style={{ height: 22, padding: '0 8px', fontSize: 11.5 }}
                    onClick={async () => {
                      await fetch(`${apiBase}/api/hub/vault/ensure`, { method: 'POST' });
                      await fetchState();
                      showToast('ok', `已创建隔离金库目录：${cfg.vaultDir}`);
                    }}
                  >
                    一键创建
                  </button>
                )}
              </span>
              <span>
                受保护文档后缀：<code className="mono">{cfg.protectedExtensions.join(' ')}</code>
              </span>
              <span>金库内文件：{hubState?.vaultFiles.length ?? 0} 份（AI 仅见匿名编号 vault_N）</span>
            </div>
          )}
        </div>

        {/* Section 2: Pending Human Approval Gate */}
        <div className="panel-card" style={{ gap: 14 }}>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 8 }}>
            <h3 className="panel-card-title" style={{ margin: 0 }}>
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
                <ShieldAlert size={16} color={hubState?.pendingTickets.length ? 'var(--warn)' : 'var(--accent)'} />
                待确认放行队列（确认前云端 AI 零接触原文）
              </span>
            </h3>
            <span className="mono" style={{ fontSize: 12, color: hubState?.pendingTickets.length ? 'var(--warn)' : 'var(--text-3)' }}>
              {hubState?.pendingTickets.length ?? 0} 份待核对
            </span>
          </div>

          {!activeTicket ? (
            <div
              style={{
                padding: '16px',
                borderRadius: 'var(--radius-sm)',
                background: 'var(--bg-recess)',
                border: '1px dashed var(--line-soft)',
                display: 'flex',
                flexDirection: 'column',
                gap: 10,
              }}
            >
              <div style={{ fontSize: 13, color: 'var(--text-2)' }}>
                当前没有待审批的 AI 读取请求。当 Claude Code / Cursor / Antigravity / Codex 尝试读取受保护文档时，会自动出现在此处等待你核对「脱敏前 vs 脱敏后」并放行。
              </div>
              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
                <input
                  type="text"
                  className="input-field input-sm mono"
                  style={{ flex: 1, minWidth: 260 }}
                  placeholder="快速演练：输入本机文件路径（如 samples/合作备忘_北极星二期_虚构.md）送入待确认队列…"
                  value={testFilePath}
                  onChange={(e) => setTestFilePath(e.target.value)}
                />
                <button
                  type="button"
                  className="btn btn-ghost btn-sm"
                  disabled={!testFilePath.trim() || busyAction === 'stage'}
                  onClick={() => void handleStageTestFile()}
                >
                  <Shield size={13} />
                  模拟 AI 请求读取
                </button>
              </div>
            </div>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
              {/* Queue selector if multiple pending */}
              {(hubState?.pendingTickets.length || 0) > 1 && (
                <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                  {hubState?.pendingTickets.map((t) => (
                    <button
                      key={t.ticketId}
                      type="button"
                      className={`btn btn-sm ${t.ticketId === activeTicket.ticketId ? 'btn-primary' : 'btn-ghost'}`}
                      onClick={() => setActiveTicketId(t.ticketId)}
                    >
                      {t.client} · {t.fileName}
                    </button>
                  ))}
                </div>
              )}

              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  flexWrap: 'wrap',
                  gap: 10,
                  padding: '10px 12px',
                  borderRadius: 'var(--radius-sm)',
                  background: 'rgba(245, 158, 11, 0.08)',
                  border: '1px solid rgba(245, 158, 11, 0.35)',
                }}
              >
                <div style={{ fontSize: 13 }}>
                  <strong>{activeTicket.client}</strong> 请求读取{' '}
                  <code className="mono">{activeTicket.fileName}</code>（工单{' '}
                  <code className="mono">{activeTicket.ticketId}</code> · 命中{' '}
                  <strong>{activeTicket.entities.filter((e) => e.enabled).length}</strong> 组实体）
                </div>
                <div style={{ display: 'flex', gap: 8 }}>
                  <button
                    type="button"
                    className="btn btn-danger btn-sm"
                    disabled={Boolean(busyAction)}
                    onClick={() => void handleRejectTicket(activeTicket.ticketId)}
                  >
                    <XCircle size={14} />
                    拒绝读取
                  </button>
                  <button
                    type="button"
                    className="btn btn-primary btn-sm"
                    disabled={Boolean(busyAction)}
                    onClick={() => void handleApproveTicket(activeTicket.ticketId)}
                  >
                    <CheckCircle2 size={14} />
                    确认放行脱敏稿进入上下文
                  </button>
                </div>
              </div>

              {/* Side-by-side Original vs Masked Preview */}
              <div
                style={{
                  display: 'grid',
                  gridTemplateColumns: 'repeat(auto-fit, minmax(340px, 1fr))',
                  gap: 12,
                }}
              >
                <div
                  style={{
                    borderRadius: 'var(--radius-sm)',
                    border: '1px solid var(--line-soft)',
                    background: 'var(--bg-recess)',
                    padding: 12,
                  }}
                >
                  <div style={{ fontSize: 12, fontWeight: 600, color: 'var(--text-3)', marginBottom: 8 }}>
                    脱敏前原文（仅你本机可见，绝不发给 AI）
                  </div>
                  <pre
                    className="mono"
                    style={{
                      margin: 0,
                      maxHeight: 260,
                      overflowY: 'auto',
                      whiteSpace: 'pre-wrap',
                      fontSize: 12,
                      lineHeight: 1.65,
                      color: 'var(--text-1)',
                    }}
                  >
                    {activeTicket.originalText || '（无文本）'}
                  </pre>
                </div>
                <div
                  style={{
                    borderRadius: 'var(--radius-sm)',
                    border: '1px solid rgba(52, 211, 153, 0.35)',
                    background: 'var(--bg-recess)',
                    padding: 12,
                  }}
                >
                  <div style={{ fontSize: 12, fontWeight: 600, color: 'var(--ok)', marginBottom: 8 }}>
                    脱敏后内容（点击「确认放行」后进入 AI 上下文）
                  </div>
                  <pre
                    className="mono"
                    style={{
                      margin: 0,
                      maxHeight: 260,
                      overflowY: 'auto',
                      whiteSpace: 'pre-wrap',
                      fontSize: 12,
                      lineHeight: 1.65,
                      color: 'var(--text-1)',
                    }}
                  >
                    {activeTicket.maskedText}
                  </pre>
                </div>
              </div>

              {/* Quick Entity Toggle & Manual Supplement before Approve */}
              <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
                  <span style={{ fontSize: 12, color: 'var(--text-3)' }}>点击词条可切换启停：</span>
                  {activeTicket.entities.map((ent) => (
                    <button
                      key={ent.id}
                      type="button"
                      className={`btn btn-sm ${ent.enabled ? 'btn-ghost' : 'btn-subtle'}`}
                      style={{
                        height: 26,
                        padding: '0 8px',
                        fontSize: 12,
                        opacity: ent.enabled ? 1 : 0.5,
                        textDecoration: ent.enabled ? 'none' : 'line-through',
                      }}
                      onClick={() =>
                        void handleReviewPatch(activeTicket.ticketId, { toggleEntityId: ent.id })
                      }
                    >
                      {ent.canonical} → <span className="mono">{ent.placeholder}</span>
                    </button>
                  ))}
                </div>
                <form
                  style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}
                  onSubmit={(e) => {
                    e.preventDefault();
                    if (!quickTerm.trim()) return;
                    void handleReviewPatch(activeTicket.ticketId, {
                      bulkAddText: quickTerm.trim(),
                      bulkCategory: quickCat,
                    });
                    setQuickTerm('');
                  }}
                >
                  <input
                    type="text"
                    className="input-field input-sm"
                    style={{ flex: 1, minWidth: 200 }}
                    placeholder="发现漏脱敏词？直接补加（支持 全称,简称 逗号分隔）…"
                    value={quickTerm}
                    onChange={(e) => setQuickTerm(e.target.value)}
                  />
                  <CustomSelect
                    size="sm"
                    minWidth={100}
                    ariaLabel="补加词分类"
                    value={quickCat}
                    options={CAT_OPTIONS}
                    onChange={(v) => setQuickCat(v as EntityCategory)}
                  />
                  <button type="submit" className="btn btn-ghost btn-sm" disabled={!quickTerm.trim()}>
                    <Plus size={13} />
                    补加并刷新预览
                  </button>
                </form>
              </div>
            </div>
          )}
        </div>

        {/* Section 3: Cross-Client Context File Audit Board */}
        <div className="panel-card" style={{ gap: 12 }}>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 8 }}>
            <h3 className="panel-card-title" style={{ margin: 0 }}>
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
                <Terminal size={16} color="var(--accent)" />
                上下文文件审计台（透明追溯 AI 读过哪些文件）
              </span>
            </h3>
            <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
              <span className="mono" style={{ fontSize: 12, color: 'var(--ok)' }}>
                已脱敏 {auditStats.masked}
              </span>
              <span className="mono" style={{ fontSize: 12, color: 'var(--text-2)' }}>
                未脱敏直读 {auditStats.direct}
              </span>
              <span className="mono" style={{ fontSize: 12, color: 'var(--warn)' }}>
                已拦截 {auditStats.blocked}
              </span>
              <span className="mono" style={{ fontSize: 12, color: 'var(--err)' }}>
                已拒绝 {auditStats.rejected}
              </span>
              {auditLogs.length > 0 && (
                <button
                  type="button"
                  className="btn btn-subtle btn-sm"
                  onClick={async () => {
                    await fetch(`${apiBase}/api/hub/audit`, { method: 'DELETE' });
                    await fetchState();
                    showToast('ok', '已清空上下文文件审计日志');
                  }}
                >
                  <Trash2 size={12} />
                  清空日志
                </button>
              )}
            </div>
          </div>

          {auditLogs.length === 0 ? (
            <div style={{ fontSize: 12.5, color: 'var(--text-3)', padding: '10px 0' }}>
              暂无审计记录。接入下方任意 AI 客户端后，每次读取文件（无论是否经脱敏）都会实时记录在此。
            </div>
          ) : (
            <div style={{ overflowX: 'auto' }}>
              <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 12.5 }}>
                <thead>
                  <tr style={{ borderBottom: '1px solid var(--line-soft)', color: 'var(--text-3)', textAlign: 'left' }}>
                    <th style={{ padding: '6px 8px' }}>时间</th>
                    <th style={{ padding: '6px 8px' }}>AI 客户端</th>
                    <th style={{ padding: '6px 8px' }}>文件</th>
                    <th style={{ padding: '6px 8px' }}>上下文状态</th>
                    <th style={{ padding: '6px 8px' }}>说明</th>
                  </tr>
                </thead>
                <tbody>
                  {auditLogs.slice(0, 40).map((rec) => {
                    const meta = AUDIT_STATUS_META[rec.status] || AUDIT_STATUS_META.direct_unmasked;
                    return (
                      <tr key={rec.id} style={{ borderBottom: '1px solid var(--line-soft)' }}>
                        <td className="mono" style={{ padding: '7px 8px', whiteSpace: 'nowrap', color: 'var(--text-3)' }}>
                          {formatTime(rec.timestamp)}
                        </td>
                        <td className="mono" style={{ padding: '7px 8px', whiteSpace: 'nowrap' }}>
                          {rec.client}
                        </td>
                        <td style={{ padding: '7px 8px', maxWidth: 280, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={rec.filePath}>
                          {rec.displayName}
                        </td>
                        <td style={{ padding: '7px 8px', whiteSpace: 'nowrap' }}>
                          <span
                            style={{
                              display: 'inline-block',
                              padding: '2px 8px',
                              borderRadius: 999,
                              fontSize: 11.5,
                              fontWeight: 600,
                              color: meta.color,
                              background: meta.bg,
                            }}
                          >
                            {meta.label}
                            {typeof rec.entityCount === 'number' && rec.entityCount > 0
                              ? ` · ${rec.entityCount}词`
                              : ''}
                          </span>
                        </td>
                        <td style={{ padding: '7px 8px', color: 'var(--text-2)' }}>{rec.detail || rec.tool}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>

        {/* Section 4: One-Click Client Connectors */}
        <div className="panel-card" style={{ gap: 12 }}>
          <h3 className="panel-card-title" style={{ margin: 0 }}>
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
              <Plug size={16} color="var(--accent)" />
              主流 AI 客户端一键接入（MCP + 薄 Hook）
            </span>
          </h3>
          <div
            style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(auto-fit, minmax(240px, 1fr))',
              gap: 12,
            }}
          >
            {(hubState?.connectors || []).map((c) => (
              <div
                key={c.id}
                style={{
                  padding: '12px 14px',
                  borderRadius: 'var(--radius-sm)',
                  background: 'var(--bg-recess)',
                  border: '1px solid var(--line-soft)',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 8,
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                  <strong style={{ fontSize: 14 }}>{c.name}</strong>
                  <span
                    className="mono"
                    style={{
                      fontSize: 11.5,
                      color: c.installed ? 'var(--ok)' : 'var(--text-3)',
                    }}
                  >
                    {c.installed ? '● 已接入' : '○ 未接入'}
                  </span>
                </div>
                <p style={{ margin: 0, fontSize: 12, color: 'var(--text-2)', lineHeight: 1.55, flex: 1 }}>
                  {c.note}
                </p>
                <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                  {c.installed ? (
                    <button
                      type="button"
                      className="btn btn-subtle btn-sm"
                      disabled={busyAction === `conn:${c.id}`}
                      onClick={() => void handleConnectorAction(c.id, 'uninstall')}
                    >
                      移除接入
                    </button>
                  ) : (
                    <button
                      type="button"
                      className="btn btn-primary btn-sm"
                      disabled={busyAction === `conn:${c.id}`}
                      onClick={() => void handleConnectorAction(c.id, 'install')}
                    >
                      一键接入
                    </button>
                  )}
                  <button
                    type="button"
                    className="btn btn-ghost btn-sm"
                    onClick={() => void handleConnectorAction(c.id, 'install', true)}
                  >
                    查看配置
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>

      {snippetModal && (
        <div
          className="modal-backdrop"
          role="dialog"
          aria-modal="true"
          aria-label={snippetModal.title}
          onClick={() => setSnippetModal(null)}
        >
          <div className="modal-panel" onClick={(e) => e.stopPropagation()}>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
              <strong style={{ fontSize: 15 }}>{snippetModal.title}</strong>
              <button
                type="button"
                className="icon-btn"
                aria-label="关闭"
                onClick={() => setSnippetModal(null)}
              >
                <X size={16} />
              </button>
            </div>
            <pre
              className="mono"
              style={{
                margin: 0,
                padding: '10px 12px',
                borderRadius: 'var(--radius-sm)',
                background: 'var(--bg-recess)',
                border: '1px solid var(--line-soft)',
                fontSize: 12,
                lineHeight: 1.55,
                maxHeight: 320,
                overflow: 'auto',
              }}
            >
              {snippetModal.snippet}
            </pre>
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
              <button
                type="button"
                className="btn btn-primary btn-sm"
                onClick={() => void copySnippet(snippetModal.snippet)}
              >
                <Copy size={13} />
                复制配置
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
