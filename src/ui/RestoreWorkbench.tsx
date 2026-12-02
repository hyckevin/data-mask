import { useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Check,
  CheckCheck,
  Copy,
  Download,
  FileUp,
  RotateCcw,
  Sparkles,
} from 'lucide-react';
import { DEMO_LLM_REPLY } from '../core/demoData';
import { restoreDocxBuffer } from '../core/docxProcessor';
import { analyzeRestore, stripAntiDriftHeader } from '../core/restorer';
import { restoreXlsxBuffer } from '../core/xlsxProcessor';
import type { ProjectWorkspace } from '../core/types';

interface RestoreWorkbenchProps {
  project: ProjectWorkspace;
  llmText: string;
  onChangeLlmText: (val: string) => void;
  acceptedOverrides: Record<string, boolean>;
  onChangeAcceptedOverrides: (next: Record<string, boolean>) => void;
}

function downloadBlob(blob: Blob, fileName: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function RestoreWorkbench({
  project,
  llmText,
  onChangeLlmText,
  acceptedOverrides,
  onChangeAcceptedOverrides,
}: RestoreWorkbenchProps) {
  const [includeFuzzyOnFile, setIncludeFuzzyOnFile] = useState(true);
  const [unscaleExcelNums, setUnscaleExcelNums] = useState(true);
  const [pendingExportAction, setPendingExportAction] = useState<'copy' | 'download' | null>(null);
  const [feedback, setFeedback] = useState<{ kind: 'ok' | 'warn' | 'err'; text: string } | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  const cleanedInput = useMemo(() => stripAntiDriftHeader(llmText), [llmText]);

  const result = useMemo(
    () => analyzeRestore(llmText, project.entities, project.moneyScale, acceptedOverrides),
    [llmText, project.entities, project.moneyScale, acceptedOverrides]
  );

  const pendingFuzzy = useMemo(
    () => result.matches.filter((m) => m.kind === 'fuzzy' && !m.accepted),
    [result.matches]
  );

  const unresolvedCount = pendingFuzzy.length + result.leftoverTokens.length;

  const toggleMatch = (id: string, currentAccepted: boolean) => {
    onChangeAcceptedOverrides({ ...acceptedOverrides, [id]: !currentAccepted });
    setPendingExportAction(null);
  };

  const acceptAllFuzzy = () => {
    const next: Record<string, boolean> = { ...acceptedOverrides };
    for (const m of result.matches) {
      if (m.kind === 'fuzzy') next[m.id] = true;
    }
    onChangeAcceptedOverrides(next);
    setPendingExportAction(null);
    setFeedback({ kind: 'ok', text: `已一键补回全部 ${result.fuzzyCount} 处疑似变形代号` });
  };

  const executeCopyRestored = async () => {
    if (!result.restoredText.trim()) return;
    setPendingExportAction(null);
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        await navigator.clipboard.writeText(result.restoredText);
      }
      setFeedback({ kind: 'ok', text: '已复制还原后的真实内容' });
    } catch {
      setFeedback({ kind: 'warn', text: '剪贴板写入受限，可直接下载还原后的 Markdown 文件' });
    }
  };

  const executeDownloadRestoredMd = () => {
    if (!result.restoredText.trim()) return;
    setPendingExportAction(null);
    const blob = new Blob([result.restoredText], { type: 'text/markdown;charset=utf-8' });
    downloadBlob(blob, `${project.name}_已还原.md`);
    setFeedback({ kind: 'ok', text: '已导出还原后的 Markdown 文档' });
  };

  const handleCopyRestored = async () => {
    if (!result.restoredText.trim()) return;
    if (unresolvedCount > 0) {
      setPendingExportAction('copy');
      return;
    }
    await executeCopyRestored();
  };

  const handleDownloadRestoredMd = () => {
    if (!result.restoredText.trim()) return;
    if (unresolvedCount > 0) {
      setPendingExportAction('download');
      return;
    }
    executeDownloadRestoredMd();
  };

  const handleRestoreOfficeFile = async (file: File) => {
    const lower = file.name.toLowerCase();
    const baseName = file.name.replace(/\.[^.]+$/, '');
    try {
      const buffer = await file.arrayBuffer();
      if (lower.endsWith('.docx')) {
        const { blob, restoredCount, fuzzyCount } = await restoreDocxBuffer(
          buffer,
          project.entities,
          project.moneyScale,
          includeFuzzyOnFile
        );
        downloadBlob(blob, `${baseName}_已还原.docx`);
        setFeedback({
          kind: 'ok',
          text: `已保排版还原 Word（共回填 ${restoredCount} 处，含检出变形代号 ${fuzzyCount} 处）`,
        });
        return;
      }

      if (lower.endsWith('.xlsx')) {
        const { blob, restoredCount, unscaledCells } = await restoreXlsxBuffer(
          buffer,
          project.entities,
          project.moneyScale,
          {
            includeFuzzy: includeFuzzyOnFile,
            unscaleRawNumericCells: unscaleExcelNums,
          }
        );
        downloadBlob(blob, `${baseName}_已还原.xlsx`);
        setFeedback({
          kind: 'ok',
          text: `已保排版还原 Excel（文本回填 ${restoredCount} 处，数值除回原值 ${unscaledCells} 格）`,
        });
        return;
      }

      setFeedback({ kind: 'err', text: '文件原位还原支持 .docx 和 .xlsx；文本回复请直接粘贴到左栏。' });
    } catch (err) {
      setFeedback({ kind: 'err', text: err instanceof Error ? err.message : '文件还原失败' });
    }
  };

  const renderRestoredPreview = () => {
    if (!cleanedInput) {
      return (
        <div style={{ padding: '48px 16px', textAlign: 'center', color: 'var(--text-3)', fontSize: 13 }}>
          在左栏粘贴大模型生成的回复，或点击上方「填入演示回复」体验容错还原。
        </div>
      );
    }

    const nodes: React.ReactNode[] = [];
    let cursor = 0;

    for (const m of result.matches) {
      if (m.start > cursor) {
        nodes.push(<span key={`rt_${cursor}`}>{cleanedInput.slice(cursor, m.start)}</span>);
      }

      if (m.kind === 'fuzzy') {
        nodes.push(
          <button
            key={m.id}
            type="button"
            className={`restore-fuzzy ${m.accepted ? 'confirmed' : ''}`}
            title={`${m.reason || '疑似变形代号'} · 点击${m.accepted ? '撤销' : '确认补回'}「${m.originalText}」`}
            onClick={() => toggleMatch(m.id, m.accepted)}
          >
            <span>{m.accepted ? m.originalText : m.matchedText}</span>
            <span className="restore-fuzzy-hint">
              {m.accepted ? '已补回 ✓' : `→ ${m.originalText} ?`}
            </span>
          </button>
        );
      } else {
        nodes.push(
          <span
            key={m.id}
            className="restore-exact"
            title={`${m.matchedText} → ${m.originalText}${m.reason ? ` (${m.reason})` : ''}`}
          >
            {m.originalText}
          </span>
        );
      }
      cursor = m.end;
    }

    if (cursor < cleanedInput.length) {
      nodes.push(<span key={`rt_${cursor}`}>{cleanedInput.slice(cursor)}</span>);
    }

    return <div className="doc-prose">{nodes}</div>;
  };

  return (
    <div className="deck-chassis">
      <div className="deck-shadow-plate" aria-hidden="true" />
      <div className="deck-surface">
        {/* Top Toolbar */}
        <div className="deck-toolbar">
          <div className="toolbar-group">
            <input
              ref={fileRef}
              type="file"
              accept=".docx,.xlsx"
              style={{ display: 'none' }}
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) handleRestoreOfficeFile(file);
                e.target.value = '';
              }}
            />
            <button
              type="button"
              className="btn btn-primary btn-sm"
              onClick={() => fileRef.current?.click()}
            >
              <FileUp size={13} />
              上传改写后的 .docx / .xlsx 原位还原
            </button>
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              onClick={() => {
                onChangeLlmText(DEMO_LLM_REPLY);
                onChangeAcceptedOverrides({});
                setPendingExportAction(null);
                setFeedback({
                  kind: 'warn',
                  text: '已载入模拟大模型回复（含 3 处故意写歪的代号：公司 A / [公司B] / A项目，可在右侧标黄处单击补回）',
                });
              }}
            >
              <Sparkles size={13} />
              填入演示回复
            </button>
            {llmText && (
              <button
                type="button"
                className="btn btn-subtle btn-sm"
                onClick={() => {
                  onChangeLlmText('');
                  onChangeAcceptedOverrides({});
                  setPendingExportAction(null);
                  setFeedback(null);
                }}
              >
                <RotateCcw size={12} />
                清空
              </button>
            )}
          </div>

          <div className="toolbar-group" style={{ fontSize: 12.5, color: 'var(--text-2)' }}>
            <label className="switch-label">
              <input
                type="checkbox"
                className="toggle-switch"
                checked={includeFuzzyOnFile}
                onChange={(e) => setIncludeFuzzyOnFile(e.target.checked)}
              />
              <span>文件还原包含模糊匹配</span>
            </label>
            {project.moneyScale.enabled && (
              <label className="switch-label">
                <input
                  type="checkbox"
                  className="toggle-switch"
                  checked={unscaleExcelNums}
                  onChange={(e) => setUnscaleExcelNums(e.target.checked)}
                />
                <span>Excel 数值列 ÷{project.moneyScale.factor}</span>
              </label>
            )}
          </div>
        </div>

        {/* Dual Pane */}
        <div className="dual-grid">
          {/* Left: LLM Raw Response Input */}
          <div className="pane-left">
            <div className="pane-head">
              <div className="pane-title">
                <span>大模型脱敏回复（输入）</span>
              </div>
              <span className="mono" style={{ fontSize: 11.5, color: 'var(--text-3)' }}>
                当前字典：{project.entities.filter((e) => e.enabled).length} 项
              </span>
            </div>
            <div className="doc-body">
              <textarea
                className="doc-textarea"
                value={llmText}
                onChange={(e) => {
                  onChangeLlmText(e.target.value);
                  onChangeAcceptedOverrides({});
                  setPendingExportAction(null);
                }}
                placeholder="把 ChatGPT / Claude / Gemini / Kimi 返回的文字或 Markdown 表格粘贴到这里，右侧实时高亮还原结果……"
              />
            </div>
          </div>

          {/* Right: Restored Preview + Fuzzy Confirm */}
          <div className="pane-right">
            <div className="pane-head">
              <div className="pane-title">
                <span>真实内容还原层（输出）</span>
                <span className="mono" style={{ color: 'var(--trust)' }}>
                  精准 {result.exactCount + result.scaledMoneyCount}
                </span>
                {result.fuzzyCount > 0 && (
                  <span className="mono" style={{ color: 'var(--accent)' }}>
                    疑似变形 {pendingFuzzy.length}/{result.fuzzyCount}
                  </span>
                )}
              </div>

              {pendingFuzzy.length > 0 && (
                <button type="button" className="btn btn-accent btn-sm" onClick={acceptAllFuzzy}>
                  <CheckCheck size={13} />
                  一键补回全部 {pendingFuzzy.length} 处变形
                </button>
              )}
            </div>

            <div className="doc-body">
              {renderRestoredPreview()}

              {result.leftoverTokens.length > 0 && (
                <div className="leftover-box">
                  <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontWeight: 600, marginBottom: 4 }}>
                    <AlertTriangle size={14} color="var(--accent)" />
                    <span>检测到当前项目字典中未收录的残留代号</span>
                  </div>
                  <div className="mono" style={{ fontSize: 12, color: 'var(--accent)' }}>
                    {result.leftoverTokens.join('、')}
                  </div>
                  <div style={{ fontSize: 12, color: 'var(--text-2)', marginTop: 4 }}>
                    请检查顶部是否切换错了项目空间，或在「项目字典」中确认映射表。
                  </div>
                </div>
              )}
            </div>

            <div className="export-deck">
              {pendingExportAction && unresolvedCount > 0 && (
                <div className="leftover-box" style={{ marginTop: 0, marginBottom: 10 }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontWeight: 600, marginBottom: 6 }}>
                    <AlertTriangle size={14} color="var(--accent)" />
                    <span>
                      仍有 {unresolvedCount} 处未处理的变形或残留代号，直接{pendingExportAction === 'copy' ? '复制' : '导出'}可能带着代号外发
                    </span>
                  </div>
                  <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                    {pendingFuzzy.length > 0 && (
                      <button type="button" className="btn btn-accent btn-sm" onClick={acceptAllFuzzy}>
                        <CheckCheck size={13} />
                        一键补回变形
                      </button>
                    )}
                    <button
                      type="button"
                      className="btn btn-ghost btn-sm"
                      onClick={() =>
                        pendingExportAction === 'copy'
                          ? void executeCopyRestored()
                          : executeDownloadRestoredMd()
                      }
                    >
                      我已核对，仍要{pendingExportAction === 'copy' ? '复制' : '导出'}
                    </button>
                    <button
                      type="button"
                      className="btn btn-subtle btn-sm"
                      onClick={() => setPendingExportAction(null)}
                    >
                      返回检查
                    </button>
                  </div>
                </div>
              )}
              <div className="export-btn-row">
                <button
                  type="button"
                  className="btn btn-primary"
                  disabled={!result.restoredText.trim()}
                  onClick={handleCopyRestored}
                >
                  <Copy size={14} />
                  复制还原结果
                </button>
                <button
                  type="button"
                  className="btn btn-ghost"
                  disabled={!result.restoredText.trim()}
                  onClick={handleDownloadRestoredMd}
                >
                  <Download size={14} />
                  导出还原 .md
                </button>
              </div>
              {feedback && (
                <div className={`inline-feedback ${feedback.kind === 'ok' ? '' : feedback.kind}`}>
                  {feedback.kind === 'ok' && <Check size={13} />}
                  <span>{feedback.text}</span>
                </div>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
