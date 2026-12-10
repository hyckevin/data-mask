import { Check, Download, RefreshCw, ShieldCheck, Sparkles, WifiOff, X } from 'lucide-react';
import type { DesktopOtaState, DesktopUpdateMode } from '../core/desktopBridge';

interface DesktopUpdateModalProps {
  open: boolean;
  onClose: () => void;
  otaState: DesktopOtaState;
  onCheckNow: () => void;
  onDownloadAndInstall: () => void;
  onReloadToLatest: () => void;
  onSetUpdateMode: (mode: DesktopUpdateMode) => void;
  onOpenShellDownload: () => void;
}

export function DesktopUpdateModal({
  open,
  onClose,
  otaState,
  onCheckNow,
  onDownloadAndInstall,
  onReloadToLatest,
  onSetUpdateMode,
  onOpenShellDownload,
}: DesktopUpdateModalProps) {
  if (!open) return null;

  const isBusy = otaState.status === 'checking' || otaState.status === 'downloading';

  return (
    <div
      className="modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="离线客户端更新与热更新设置"
      onClick={onClose}
    >
      <div className="modal-panel" onClick={(e) => e.stopPropagation()}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <ShieldCheck size={17} color="var(--trust)" />
            <strong style={{ fontSize: 15.5 }}>离线客户端版本与热更新</strong>
          </div>
          <button type="button" className="icon-btn" aria-label="关闭" onClick={onClose}>
            <X size={16} />
          </button>
        </div>

        <p className="panel-card-desc" style={{ margin: 0 }}>
          默认开启物理断网锁，运行期 0 外连、0 埋点。仅在你主动点击「检查更新」或「下载模型」时放行官方加密通道；日常功能更新通过签名增量热更秒级生效，免重装客户端。
        </p>

        {/* Version & Status Card */}
        <div className="panel-card" style={{ gap: 10 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
            <span className="mono" style={{ fontSize: 12.5, color: 'var(--text)' }}>
              客户端壳 v{otaState.shellVersion} · 前端 v{otaState.currentWebVersion}
            </span>
            <span
              className="mono"
              style={{
                fontSize: 11.5,
                color:
                  otaState.status === 'ready'
                    ? 'var(--trust)'
                    : otaState.status === 'error'
                    ? 'var(--danger)'
                    : 'var(--accent)',
              }}
            >
              {otaState.status === 'checking'
                ? '正在核验签名清单…'
                : otaState.status === 'downloading'
                ? `增量下载中 ${otaState.progress ?? 0}%`
                : otaState.status === 'ready'
                ? `v${otaState.latestWebVersion} 已就绪`
                : otaState.status === 'available'
                ? `发现新版本 v${otaState.latestWebVersion}`
                : otaState.status === 'shell-update'
                ? `需更新安装包 v${otaState.shellUpdate?.version}`
                : otaState.status === 'up-to-date'
                ? '已是最新版本'
                : otaState.status === 'error'
                ? '检查失败'
                : '离线就绪'}
            </span>
          </div>

          {otaState.status === 'downloading' && (
            <div className="progress-track">
              <div
                className="progress-fill"
                style={{ width: `${Math.max(8, otaState.progress ?? 0)}%` }}
              />
            </div>
          )}

          {otaState.notes && (
            <div style={{ fontSize: 12.5, color: 'var(--text-2)', lineHeight: 1.55 }}>
              更新说明：{otaState.notes}
            </div>
          )}

          {otaState.error && (
            <div style={{ fontSize: 12.5, color: 'var(--danger)', lineHeight: 1.5 }}>
              {otaState.error}
            </div>
          )}

          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: 2 }}>
            {otaState.status === 'ready' ? (
              <button type="button" className="btn btn-primary btn-sm" onClick={onReloadToLatest}>
                <Sparkles size={13} />
                立即刷新生效（免重装）
              </button>
            ) : otaState.status === 'available' ? (
              <button
                type="button"
                className="btn btn-primary btn-sm"
                disabled={isBusy}
                onClick={onDownloadAndInstall}
              >
                <Download size={13} />
                下载并应用热更新
              </button>
            ) : otaState.status === 'shell-update' ? (
              <button type="button" className="btn btn-accent btn-sm" onClick={onOpenShellDownload}>
                <Download size={13} />
                下载新版 macOS 安装包（.dmg）
              </button>
            ) : null}

            <button
              type="button"
              className="btn btn-ghost btn-sm"
              disabled={isBusy}
              onClick={onCheckNow}
            >
              <RefreshCw size={13} />
              {otaState.status === 'checking' ? '检查中…' : '主动检查更新'}
            </button>
          </div>
        </div>

        {/* Dual Update Mode Switch */}
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          <span style={{ fontSize: 12.5, fontWeight: 600, color: 'var(--text-2)' }}>
            更新联网策略（本地持久化，随时切换）
          </span>
          <button
            type="button"
            className={`model-option ${otaState.updateMode === 'manual' ? 'active' : ''}`}
            disabled={isBusy}
            onClick={() => onSetUpdateMode('manual')}
          >
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', width: '100%' }}>
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontWeight: 600, fontSize: 13 }}>
                <WifiOff size={14} color="var(--trust)" />
                离线主动更新（默认推荐 · 严格 0 外连）
              </span>
              {otaState.updateMode === 'manual' && <Check size={14} color="var(--trust)" />}
            </div>
            <span style={{ fontSize: 12, color: 'var(--text-2)' }}>
              启动与日常脱敏全程不发任何外网请求，仅在你手动点击「主动检查更新」时联网校验。
            </span>
          </button>

          <button
            type="button"
            className={`model-option ${otaState.updateMode === 'realtime' ? 'active' : ''}`}
            disabled={isBusy}
            onClick={() => onSetUpdateMode('realtime')}
          >
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', width: '100%' }}>
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontWeight: 600, fontSize: 13 }}>
                <RefreshCw size={14} color="var(--accent)" />
                在线实时自动更新（后台静默拉取差分）
              </span>
              {otaState.updateMode === 'realtime' && <Check size={14} color="var(--accent)" />}
            </div>
            <span style={{ fontSize: 12, color: 'var(--text-2)' }}>
              启动后与每 30 分钟后台静默检查官方签名热更，就绪后提示点击刷新，其余第三方域名依然物理阻断。
            </span>
          </button>
        </div>
      </div>
    </div>
  );
}
