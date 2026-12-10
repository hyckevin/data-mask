import { useState } from 'react';
import {
  CheckCircle2,
  ChevronDown,
  Cpu,
  Download,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  Square,
  Trash2,
  X,
  Zap,
} from 'lucide-react';
import { AI_MODELS, getModelOption, localAiEngine } from '../core/aiEngine';
import { OPEN_SOURCE_ATTRIBUTIONS } from '../core/attributions';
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
  const [showLicenses, setShowLicenses] = useState(false);

  if (!open) return null;

  const isBusy =
    aiState.status === 'probing' ||
    aiState.status === 'downloading' ||
    aiState.status === 'loading' ||
    aiState.status === 'verifying' ||
    aiState.status === 'running';

  const currentOpt = getModelOption(aiState.modelId);
  const deepBlocked = currentOpt.requiresWebGpu && aiState.webgpuAvailable === false;

  const handleSelectModel = (modelId: AiModelId) => {
    if (isBusy) return;
    const opt = getModelOption(modelId);
    if (opt.requiresWebGpu && aiState.webgpuAvailable === false) return;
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
          两级纯本地引擎按需选用：首次启用自动测速选源缓存到浏览器，通过完整性自检后拔掉网线照常运行，文档永不上传。
        </p>

        {/* Two-Tier Engine Selector */}
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          {AI_MODELS.map((m) => {
            const active = aiState.modelId === m.id;
            const cachedOk = Boolean(aiState.verifiedModels[m.id]);
            const unsupported = m.requiresWebGpu && aiState.webgpuAvailable === false;
            return (
              <button
                key={m.id}
                type="button"
                className={`model-option ${active ? 'active' : ''} ${unsupported ? 'disabled' : ''}`}
                onClick={() => handleSelectModel(m.id)}
                disabled={isBusy || unsupported}
              >
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                    <span className={`tier-pill ${m.tier}`}>
                      {m.tier === 'fast' ? <Zap size={11} /> : <Sparkles size={11} />}
                      {m.shortBadge}
                    </span>
                    <span style={{ fontWeight: 600, fontSize: 13 }}>{m.name}</span>
                  </div>
                  {cachedOk ? (
                    <span className="mono" style={{ fontSize: 11, color: 'var(--trust)' }}>
                      已校验
                    </span>
                  ) : (
                    <span className="mono" style={{ fontSize: 11, color: 'var(--text-3)' }}>
                      {m.sizeLabel.split('·')[0].trim()}
                    </span>
                  )}
                </div>

                <span style={{ fontSize: 12, color: 'var(--text-2)', lineHeight: 1.5 }}>
                  {m.focus}
                </span>

                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', fontSize: 11.5, marginTop: 2 }}>
                  <span style={{ color: 'var(--text-3)' }}>{m.speedLabel}</span>
                  {m.requiresWebGpu && (
                    <span
                      className="mono"
                      style={{
                        color:
                          aiState.webgpuAvailable === true
                            ? 'var(--trust)'
                            : aiState.webgpuAvailable === false
                            ? 'var(--danger)'
                            : 'var(--text-3)',
                      }}
                    >
                      {aiState.webgpuAvailable === true
                        ? '本机显卡已支持硬件加速'
                        : aiState.webgpuAvailable === false
                        ? '当前设备不支持深度档（可用轻快档）'
                        : '检测显卡能力中…'}
                    </span>
                  )}
                </div>
              </button>
            );
          })}
        </div>

        {/* Clean 3-Stage Auto Flow Card */}
        <div className="panel-card">
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <span style={{ fontSize: 13, fontWeight: 600 }}>
              当前引擎状态 · {currentOpt.shortBadge}
            </span>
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
              lineHeight: 1.5,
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
                    (
                    {aiState.activeMirror === 'cache'
                      ? '本机已缓存'
                      : aiState.activeMirror === 'r2'
                      ? 'R2 全球加速'
                      : aiState.activeMirror === 'bundled'
                      ? '本站高速节点'
                      : aiState.activeMirror === 'hf-mirror'
                      ? '国内加速'
                      : '官方源'}
                    {aiState.mirrorLatencyMs ? ` ${aiState.mirrorLatencyMs}ms` : ''})
                  </span>
                )}
              </span>
            </div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 7 }}>
              <CheckCircle2 size={14} color={step2Done ? 'var(--trust)' : 'var(--text-3)'} />
              <span>2. 持久化缓存至本机浏览器（{currentOpt.sizeLabel}）</span>
            </div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 7 }}>
              <ShieldCheck size={14} color={step3Done ? 'var(--trust)' : 'var(--text-3)'} />
              <span>
                3. 完整性校验 + 本地推理自检
                {aiState.verifiedAt && (
                  <span className="mono" style={{ marginLeft: 6, color: 'var(--trust)' }}>
                    通过
                  </span>
                )}
              </span>
            </div>
          </div>
        </div>

        {/* Auto-Scan Preference */}
        <label
          className="switch-label"
          style={{
            justifyContent: 'space-between',
            padding: '8px 10px',
            borderRadius: 'var(--radius-sm)',
            background: 'var(--bg-recess)',
            border: '1px solid var(--line-soft)',
          }}
        >
          <span style={{ fontSize: 12.5, color: 'var(--text-1)' }}>
            引擎已就绪时，导入新文档自动后台补扫
          </span>
          <input
            type="checkbox"
            className="toggle-switch"
            checked={aiState.autoScanOnImport}
            onChange={(e) => localAiEngine.setAutoScanOnImport(e.target.checked)}
          />
        </label>

        {/* One-Click Primary Actions */}
        <div style={{ display: 'flex', gap: 8 }}>
          <button
            type="button"
            className="btn btn-primary"
            style={{ flex: 1 }}
            disabled={isBusy || deepBlocked}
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
              ? '重新执行自检'
              : isBusy
              ? '正在准备中…'
              : aiState.status === 'error'
              ? '重试自动配置'
              : `一键开启${currentOpt.shortBadge}`}
          </button>

          {aiState.status === 'running' ? (
            <button
              type="button"
              className="btn btn-danger"
              onClick={() => localAiEngine.cancelScan()}
            >
              <Square size={13} />
              停止扫描
            </button>
          ) : isBusy ? (
            <button
              type="button"
              className="btn btn-danger"
              onClick={() => localAiEngine.cancelDownload()}
            >
              <Square size={13} />
              取消下载
            </button>
          ) : (
            onRunScan && (
              <button
                type="button"
                className="btn btn-accent"
                disabled={!aiState.verified || isBusy || deepBlocked || !canRunScan}
                title={
                  !aiState.verified
                    ? '请先点击左侧按钮开启并校验本地 AI 引擎'
                    : !canRunScan
                    ? '请先在工作台导入或粘贴文档'
                    : '使用本地 AI 补扫当前文档'
                }
                onClick={() => {
                  onRunScan();
                  onClose();
                }}
              >
                <Cpu size={14} />
                扫描文档
              </button>
            )
          )}
        </div>

        {/* Collapsed Advanced Settings */}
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
            <span>高级选项（下载线路与缓存清理）</span>
          </button>

          {showAdvanced && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 14, marginTop: 12 }}>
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
                  清理本机全部模型缓存
                </button>
              </div>
            </div>
          )}
        </div>

        {/* Open-Source Model Attributions & Licenses */}
        <div style={{ borderTop: '1px solid var(--line-soft)', paddingTop: 12 }}>
          <button
            type="button"
            className="advanced-toggle"
            aria-expanded={showLicenses}
            onClick={() => setShowLicenses((v) => !v)}
          >
            <ChevronDown
              size={14}
              style={{
                transform: showLicenses ? 'rotate(180deg)' : 'rotate(0deg)',
                transition: 'transform 160ms var(--ease)',
              }}
            />
            <span>开源模型出处与许可协议</span>
          </button>

          {showLicenses && (
            <div className="attribution-list" style={{ marginTop: 10 }}>
              {OPEN_SOURCE_ATTRIBUTIONS.filter((a) => a.group === 'model').map((item) => (
                <div key={item.name} className="attribution-item">
                  <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
                    <strong style={{ color: 'var(--text)' }}>{item.role}</strong>
                    <span className="mono" style={{ fontSize: 11, color: 'var(--text-3)' }}>
                      {item.license}
                    </span>
                  </div>
                  <div style={{ color: 'var(--text-2)', lineHeight: 1.5 }}>
                    权重来源：
                    <a href={item.url} target="_blank" rel="noreferrer">
                      {item.name}
                    </a>
                    {item.upstreamUrl && item.upstreamName && (
                      <>
                        {' · 上游：'}
                        <a href={item.upstreamUrl} target="_blank" rel="noreferrer">
                          {item.upstreamName}
                        </a>
                      </>
                    )}
                  </div>
                  {item.note && (
                    <div style={{ color: 'var(--text-3)', lineHeight: 1.45 }}>{item.note}</div>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
