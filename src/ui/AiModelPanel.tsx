import { Cpu, Download, Globe, HardDrive, X } from 'lucide-react';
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
  if (!open) return null;

  const isBusy =
    aiState.status === 'downloading' ||
    aiState.status === 'loading' ||
    aiState.status === 'running';

  const handleSelectModel = (modelId: AiModelId) => {
    if (isBusy) return;
    localAiEngine.setConfig(modelId, aiState.mirror);
  };

  const handleSelectMirror = (mirror: AiMirrorMode) => {
    if (isBusy) return;
    localAiEngine.setConfig(aiState.modelId, mirror);
  };

  return (
    <div className="drawer-backdrop" onClick={onClose} role="dialog" aria-modal="true" aria-label="浏览器本地中文 AI 模型设置">
      <div className="drawer-panel" onClick={(e) => e.stopPropagation()}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <Cpu size={16} color="var(--accent)" />
            <strong style={{ fontSize: 15 }}>浏览器本地中文 AI 引擎</strong>
          </div>
          <button type="button" className="btn btn-subtle btn-sm" onClick={onClose} aria-label="关闭">
            <X size={16} />
          </button>
        </div>

        <p className="panel-card-desc">
          模型权重首次下载后会持久化缓存到你的浏览器本地（Cache API）。所有推理在独立 Web Worker 线程完成，文档正文永不离开本机，缓存完成后拔掉网线照常识别。
        </p>

        {/* Model Selector */}
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          <span style={{ fontSize: 12, color: 'var(--text-2)', fontWeight: 600 }}>选择本地 ONNX 模型</span>
          {AI_MODELS.map((m) => (
            <button
              key={m.id}
              type="button"
              className={`model-option ${aiState.modelId === m.id ? 'active' : ''}`}
              onClick={() => handleSelectModel(m.id)}
              disabled={isBusy}
            >
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                <span style={{ fontWeight: 600, fontSize: 13 }}>{m.name}</span>
                <span className="mono" style={{ fontSize: 11, color: 'var(--accent)' }}>
                  {m.sizeLabel}
                </span>
              </div>
              <span style={{ fontSize: 12, color: 'var(--text-2)' }}>{m.focus}</span>
              <span className="mono" style={{ fontSize: 11, color: 'var(--text-3)' }}>
                {m.id}
              </span>
            </button>
          ))}
        </div>

        {/* Download Mirror Selector */}
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          <span style={{ fontSize: 12, color: 'var(--text-2)', fontWeight: 600 }}>
            首次缓存下载源（仅拉取开源权重，不上传任何文档）
          </span>
          <div className="sub-tabs" style={{ width: 'fit-content' }}>
            <button
              type="button"
              className={`sub-tab ${aiState.mirror === 'hf-mirror' ? 'active' : ''}`}
              onClick={() => handleSelectMirror('hf-mirror')}
              disabled={isBusy}
            >
              <Globe size={12} style={{ marginRight: 4, verticalAlign: '-1px' }} />
              国内镜像（hf-mirror）
            </button>
            <button
              type="button"
              className={`sub-tab ${aiState.mirror === 'hf' ? 'active' : ''}`}
              onClick={() => handleSelectMirror('hf')}
              disabled={isBusy}
            >
              Hugging Face 官方
            </button>
          </div>
        </div>

        {/* Live Status & Progress */}
        <div className="panel-card">
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <span style={{ fontSize: 12, color: 'var(--text-2)' }}>当前状态</span>
            <span className="mono" style={{ fontSize: 11, color: aiState.status === 'ready' ? 'var(--trust)' : 'var(--accent)' }}>
              {aiState.status === 'ready'
                ? `${aiState.device.toUpperCase()} · 已缓存离线可用`
                : aiState.status.toUpperCase()}
            </span>
          </div>

          <div className="progress-track">
            <div
              className={`progress-fill ${aiState.status === 'ready' ? 'ready' : ''}`}
              style={{ width: `${Math.max(aiState.status === 'ready' ? 100 : aiState.progress, aiState.status === 'idle' ? 0 : 4)}%` }}
            />
          </div>

          <div style={{ fontSize: 12, color: aiState.status === 'error' ? 'var(--danger)' : 'var(--text-2)' }}>
            {aiState.message}
          </div>
        </div>

        {/* Actions */}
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
            {aiState.status === 'ready' ? <HardDrive size={14} /> : <Download size={14} />}
            {aiState.status === 'ready' ? '模型已就绪（离线缓存）' : isBusy ? '处理中…' : '缓存并初始化本地模型'}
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
              扫描当前文档
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
