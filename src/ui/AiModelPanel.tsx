import { useState } from 'react';
import { CheckCircle2, ChevronDown, Cpu, Download, RefreshCw, ShieldCheck, Trash2, X } from 'lucide-react';
import { AI_MODELS, localAiEngine } from '../core/aiEngine';
import type { AiEngineState, AiMirrorMode, AiModelId } from '../core/types';

interface AiModelPanelProps {
  open: boolean;
  onClose: () => void;
  aiState: AiEngineState;
  onRunScan?: () => void;
  canRunScan: boolean;
}

export function AiModelPanel({
  open,
  onClose,
  aiState,
  onRunScan,
  canRunScan,
}: AiModelPanelProps) {
  const [showAdvanced, setShowAdvanced] = useState(false);

  if (!open) return null;

  const isBusy =
    aiState.status === 'probing' ||
    aiState.status === 'downloading' ||
    aiState.status === 'loading' ||
    aiState.status === 'verifying' ||
    aiState.status === 'running';

  const handleSelectModel = (modelId: AiModelId) => {
    if (isBusy) return;
    localAiEngine.setConfig(modelId, aiState.mirrorMode);
  };

  const handleSelectMirror = (mirrorMode: AiMirrorMode) => {
    if (isBusy) return;
    localAiEngine.setConfig(aiState.modelId, mirrorMode);
  };

  const step1Done =
    aiState.status === 'downloading' ||
    aiState.status === 'loading' ||
    aiState.status === 'verifying' ||
    aiState.status === 'ready' ||
    aiState.status === 'running' ||
    aiState.verified;
  const step2Done = aiState.status === 'verifying' || aiState.status === 'ready' || aiState.verified;
  const step3Done = aiState.verified;

  return (
    <div
      className="drawer-backdrop"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label="本地中文 AI 增强识别"
    >
      <div className="drawer-panel" onClick={(e) => e.stopPropagation()}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <Cpu size={17} color="var(--accent)" />
            <strong style={{ fontSize: 15.5 }}>本地中文 AI 增强识别</strong>
          </div>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="关闭">
            <X size={16} />
          </button>
        </div>

        <p className="panel-card-desc">
          自动补抓规则引擎漏掉的冷门公司名与中文人名。首次开启时会自动测速选择最快线路缓存至你的浏览器本地，并做完整性校验；此后拔掉网线也能照常识别，文档永不上传。
        </p>

        {/* Clean 3-Stage Auto Flow Card */}
        <div className="panel-card">
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <span style={{ fontSize: 13, fontWeight: 600 }}>本地引擎状态</span>
            <span
              className="mono"
              style={{
                fontSize: 11.5,
                color: aiState.verified ? 'var(--trust)' : 'var(--accent)',
              }}
            >
              {aiState.verified
                ? '已校验 · 断网可用'
                : isBusy
                ? `${aiState.progress}%`
                : '尚未开启'}
            </span>
          </div>

          <div className="progress-track">
            <div
              className={`progress-fill ${aiState.verified ? 'ready' : ''}`}
              style={{
                width: `${
                  aiState.verified ? 100 : isBusy ? Math.max(aiState.progress, 6) : 0
                }%`,
              }}
            />
          </div>

          <div
            style={{
              fontSize: 12.5,
              color: aiState.status === 'error' ? 'var(--danger)' : 'var(--text-2)',
            }}
          >
            {aiState.message}
          </div>

          <div
            style={{
              borderTop: '1px solid var(--line-soft)',
              paddingTop: 10,
              display: 'flex',
              flexDirection: 'column',
              gap: 7,
              fontSize: 12.5,
              color: 'var(--text-2)',
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: 7 }}>
              <CheckCircle2 size={14} color={step1Done ? 'var(--trust)' : 'var(--text-3)'} />
              <span>
                1. 自动网络测速选源
                {aiState.activeMirror && (
                  <span className="mono" style={{ marginLeft: 6, color: 'var(--text-3)' }}>
                    ({aiState.activeMirror === 'hf-mirror' ? '国内加速' : '官方源'}
                    {aiState.mirrorLatencyMs ? ` ${aiState.mirrorLatencyMs}ms` : ''})
                  </span>
                )}
              </span>
            </div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 7 }}>
              <CheckCircle2 size={14} color={step2Done ? 'var(--trust)' : 'var(--text-3)'} />
              <span>2. 持久化缓存至本机浏览器（约 170 MB，仅首次）</span>
            </div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 7 }}>
              <ShieldCheck size={14} color={step3Done ? 'var(--trust)' : 'var(--text-3)'} />
              <span>
                3. 文件完整度校验 + 本地中文推理自检
                {aiState.verifiedAt && (
                  <span className="mono" style={{ marginLeft: 6, color: 'var(--trust)' }}>
                    通过
                  </span>
                )}
              </span>
            </div>
          </div>
        </div>

        {/* One-Click Primary Actions */}
        <div style={{ display: 'flex', gap: 8 }}>
          <button
            type="button"
            className="btn btn-primary"
            style={{ flex: 1 }}
            disabled={isBusy}
            onClick={() => {
              localAiEngine.init().catch(() => {});
            }}
          >
            {aiState.verified ? (
              <ShieldCheck size={15} />
            ) : aiState.status === 'error' ? (
              <RefreshCw size={15} />
            ) : (
              <Download size={15} />
            )}
            {aiState.verified
              ? '重新执行完整性自检'
              : isBusy
              ? '正在自动准备中…'
              : aiState.status === 'error'
              ? '重试自动配置'
              : '一键开启本地中文 AI'}
          </button>

          {onRunScan && (
            <button
              type="button"
              className="btn btn-accent"
              disabled={isBusy || !canRunScan}
              onClick={() => {
                onRunScan();
                onClose();
              }}
            >
              <Cpu size={14} />
              扫描文档
            </button>
          )}
        </div>

        {/* Collapsed Advanced Settings (Zero clutter for normal users!) */}
        <div style={{ borderTop: '1px solid var(--line-soft)', paddingTop: 12 }}>
          <button
            type="button"
            className="advanced-toggle"
            aria-expanded={showAdvanced}
            onClick={() => setShowAdvanced((v) => !v)}
          >
            <ChevronDown
              size={14}
              style={{
                transform: showAdvanced ? 'rotate(180deg)' : 'rotate(0deg)',
                transition: 'transform 160ms var(--ease)',
              }}
            />
            <span>高级选项（一般无需修改）</span>
          </button>

          {showAdvanced && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 14, marginTop: 12 }}>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                <span style={{ fontSize: 12, color: 'var(--text-2)', fontWeight: 600 }}>
                  识别引擎选择
                </span>
                {AI_MODELS.map((m) => (
                  <button
                    key={m.id}
                    type="button"
                    className={`model-option ${aiState.modelId === m.id ? 'active' : ''}`}
                    onClick={() => handleSelectModel(m.id)}
                    disabled={isBusy}
                  >
                    <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8 }}>
                      <span style={{ fontWeight: 600, fontSize: 13 }}>{m.name}</span>
                      <span className="mono" style={{ fontSize: 11, color: 'var(--accent)' }}>
                        {m.sizeLabel}
                      </span>
                    </div>
                    <span style={{ fontSize: 12, color: 'var(--text-2)' }}>{m.focus}</span>
                  </button>
                ))}
              </div>

              <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                <span style={{ fontSize: 12, color: 'var(--text-2)', fontWeight: 600 }}>
                  下载线路策略
                </span>
                <div className="sub-tabs" style={{ width: 'fit-content' }}>
                  <button
                    type="button"
                    className={`sub-tab ${aiState.mirrorMode === 'auto' ? 'active' : ''}`}
                    onClick={() => handleSelectMirror('auto')}
                    disabled={isBusy}
                  >
                    自动测速（推荐）
                  </button>
                  <button
                    type="button"
                    className={`sub-tab ${aiState.mirrorMode === 'hf-mirror' ? 'active' : ''}`}
                    onClick={() => handleSelectMirror('hf-mirror')}
                    disabled={isBusy}
                  >
                    固定国内源
                  </button>
                  <button
                    type="button"
                    className={`sub-tab ${aiState.mirrorMode === 'hf' ? 'active' : ''}`}
                    onClick={() => handleSelectMirror('hf')}
                    disabled={isBusy}
                  >
                    固定官方源
                  </button>
                </div>
              </div>

              <div>
                <button
                  type="button"
                  className="btn btn-danger btn-sm"
                  disabled={isBusy}
                  onClick={() => {
                    localAiEngine.clearCache().catch(() => {});
                  }}
                >
                  <Trash2 size={13} />
                  清理本机模型缓存
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
