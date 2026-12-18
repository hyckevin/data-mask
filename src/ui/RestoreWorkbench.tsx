import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Check,
  CheckCheck,
  Copy,
  Download,
  FileUp,
  Pencil,
  RotateCcw,
  Sparkles,
  X,
} from 'lucide-react';
import { trackComplete, trackExport, trackStart } from '../core/analytics';
import { DEMO_LLM_REPLY } from '../core/demoData';
import { restoreDocxBuffer } from '../core/docxProcessor';
import { analyzeRestore, stripAntiDriftHeader } from '../core/restorer';
import { restoreXlsxBuffer } from '../core/xlsxProcessor';
import type {
  ExcelNumericSnapshot,
  ProjectWorkspace,
  RestoreMatch,
  RestoreOverride,
} from '../core/types';
import { CustomSelect } from './CustomSelect';

interface RestoreWorkbenchProps {
  project: ProjectWorkspace;
  llmText: string;
  onChangeLlmText: (val: string) => void;
  acceptedOverrides: Record<string, RestoreOverride>;
  onChangeAcceptedOverrides: (next: Record<string, RestoreOverride>) => void;
  excelSnapshots?: ExcelNumericSnapshot[];
}

type RestoreViewMode = 'review' | 'edit';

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
  excelSnapshots,
}: RestoreWorkbenchProps) {
  const [rightMode, setRightMode] = useState<RestoreViewMode>('review');
  const [manualFinalDraft, setManualFinalDraft] = useState<string | null>(null);
  const [activeMatchId, setActiveMatchId] = useState<string | null>(null);
  const [customInput, setCustomInput] = useState('');
  const [includeFuzzyOnFile, setIncludeFuzzyOnFile] = useState(true);
  const [unscaleExcelNums, setUnscaleExcelNums] = useState(true);
  const [pendingExportAction, setPendingExportAction] = useState<'copy' | 'download' | null>(null);
  const [feedback, setFeedback] = useState<{ kind: 'ok' | 'warn' | 'err'; text: string } | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    setManualFinalDraft(null);
    setActiveMatchId(null);
    setPendingExportAction(null);
  }, [project.id]);

  const cleanedInput = useMemo(() => stripAntiDriftHeader(llmText), [llmText]);

  const result = useMemo(
    () => analyzeRestore(llmText, project.entities, project.moneyScale, acceptedOverrides),
    [llmText, project.entities, project.moneyScale, acceptedOverrides]
  );

  const pendingFuzzy = useMemo(
    () => result.matches.filter((m) => m.kind === 'fuzzy' && !m.accepted),
    [result.matches]
  );

  const pendingLeftover = useMemo(
    () => result.matches.filter((m) => m.kind === 'leftover' && !m.accepted),
    [result.matches]
  );

  const customEditedCount = useMemo(
    () => result.matches.filter((m) => m.isCustomEdited || (m.kind === 'exact' && !m.accepted)).length,
    [result.matches]
  );

  const unresolvedCount = pendingFuzzy.length + pendingLeftover.length;
  const effectiveFinalText = manualFinalDraft !== null ? manualFinalDraft : result.restoredText;

  const activeMatch: RestoreMatch | null = useMemo(
    () => (activeMatchId ? result.matches.find((m) => m.id === activeMatchId) || null : null),
    [activeMatchId, result.matches]
  );

  const openInspector = (m: RestoreMatch) => {
    if (activeMatchId === m.id) {
      setActiveMatchId(null);
      return;
    }
    setActiveMatchId(m.id);
    setCustomInput(
      m.isCustomEdited
        ? m.effectiveText
        : m.kind === 'leftover'
        ? ''
        : m.originalText
    );
  };

  const applyOverride = (id: string, override: RestoreOverride | null, msg?: string) => {
    const next = { ...acceptedOverrides };
    if (override === null) {
      delete next[id];
    } else {
      next[id] = override;
    }
    onChangeAcceptedOverrides(next);
    setManualFinalDraft(null);
    setPendingExportAction(null);
    if (msg) setFeedback({ kind: 'ok', text: msg });
  };

  const acceptAllFuzzy = () => {
    const next: Record<string, RestoreOverride> = { ...acceptedOverrides };
    for (const m of result.matches) {
      if (m.kind === 'fuzzy' && !m.accepted) {
        next[m.id] = { accepted: true };
      }
    }
    onChangeAcceptedOverrides(next);
    setManualFinalDraft(null);
    setPendingExportAction(null);
    setFeedback({ kind: 'ok', text: `已一键补回全部 ${pendingFuzzy.length} 处疑似变形代号` });
  };

  const executeCopyRestored = async () => {
    if (!effectiveFinalText.trim()) return;
    setPendingExportAction(null);
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        await navigator.clipboard.writeText(effectiveFinalText);
      }
      trackComplete('restore');
      trackExport('copy');
      setFeedback({
        kind: 'ok',
        text: manualFinalDraft !== null ? '已复制自定义终稿内容' : '已复制还原后的真实内容',
      });
    } catch {
      setFeedback({ kind: 'warn', text: '剪贴板写入受限，可直接下载还原后的 Markdown 文件' });
    }
  };

  const executeDownloadRestoredMd = () => {
    if (!effectiveFinalText.trim()) return;
    setPendingExportAction(null);
    const blob = new Blob([effectiveFinalText], { type: 'text/markdown;charset=utf-8' });
    downloadBlob(blob, `${project.name}_已还原.md`);
    trackComplete('restore');
    trackExport('md');
    setFeedback({
      kind: 'ok',
      text: manualFinalDraft !== null ? '已导出自定义终稿 Markdown 文档' : '已导出还原后的 Markdown 文档',
    });
  };

  const handleCopyRestored = async () => {
    if (!effectiveFinalText.trim()) return;
    if (manualFinalDraft === null && unresolvedCount > 0) {
      setPendingExportAction('copy');
      return;
    }
    await executeCopyRestored();
  };

  const handleDownloadRestoredMd = () => {
    if (!effectiveFinalText.trim()) return;
    if (manualFinalDraft === null && unresolvedCount > 0) {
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
        trackStart('restore');
        const { blob, restoredCount, fuzzyCount } = await restoreDocxBuffer(
          buffer,
          project.entities,
          project.moneyScale,
          includeFuzzyOnFile
        );
        downloadBlob(blob, `${baseName}_已还原.docx`);
        trackComplete('restore');
        trackExport('docx');
        setFeedback({
          kind: 'ok',
          text: `已保排版还原 Word（共回填 ${restoredCount} 处，含检出变形代号 ${fuzzyCount} 处）`,
        });
        return;
      }

      if (lower.endsWith('.xlsx')) {
        trackStart('restore');
        const { blob, restoredCount, unscaledCells, exactSnapshotCells } = await restoreXlsxBuffer(
          buffer,
          project.entities,
          project.moneyScale,
          {
            includeFuzzy: includeFuzzyOnFile,
            unscaleRawNumericCells: unscaleExcelNums,
            snapshots: excelSnapshots,
          }
        );
        downloadBlob(blob, `${baseName}_已还原.xlsx`);
        trackComplete('restore');
        trackExport('xlsx');
        setFeedback({
          kind: 'ok',
          text:
            exactSnapshotCells > 0
              ? `已保排版还原 Excel（文本回填 ${restoredCount} 处，数值还原 ${unscaledCells} 格，其中 ${exactSnapshotCells} 格命中 0 浮点漂移精确快照）`
              : `已保排版还原 Excel（文本回填 ${restoredCount} 处，数值除回原值 ${unscaledCells} 格）`,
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

      const isSelected = activeMatchId === m.id;

      if (m.kind === 'fuzzy') {
        nodes.push(
          <button
            key={m.id}
            type="button"
            className={`restore-fuzzy ${m.accepted ? 'confirmed' : ''} ${
              m.isCustomEdited ? 'custom-edited' : ''
            } ${isSelected ? 'selected' : ''}`}
            title={`${m.reason || '疑似变形代号'} · 点击可确认补回、更换其它实体、改用简称或手写更正`}
            onClick={() => openInspector(m)}
          >
            <span>{m.effectiveText}</span>
            <span className="restore-fuzzy-hint">
              {m.isCustomEdited
                ? '已更正 ✎'
                : m.accepted
                ? '已补回 ✓'
                : `→ ${m.originalText} ?`}
            </span>
          </button>
        );
      } else if (m.kind === 'leftover') {
        nodes.push(
          <button
            key={m.id}
            type="button"
            className={`restore-leftover ${m.accepted ? 'resolved' : ''} ${isSelected ? 'selected' : ''}`}
            title={
              m.accepted
                ? `已手动替换「${m.matchedText}」→「${m.effectiveText}」（点击再次修改）`
                : `字典未收录「${m.matchedText}」，点击手动指定替换为任意实体或文本`
            }
            onClick={() => openInspector(m)}
          >
            <span>{m.effectiveText}</span>
            <span className="restore-fuzzy-hint">
              {m.accepted ? '已指定 ✎' : '未收录 · 点此更正'}
            </span>
          </button>
        );
      } else {
        nodes.push(
          <button
            key={m.id}
            type="button"
            className={`restore-exact interactive ${m.isCustomEdited ? 'custom-edited' : ''} ${
              !m.accepted ? 'rejected' : ''
            } ${isSelected ? 'selected' : ''}`}
            title={`大模型原文「${m.matchedText}」→「${m.effectiveText}」 · 点击可纠偏换实体、改用简称或撤销替换`}
            onClick={() => openInspector(m)}
          >
            <span>{m.effectiveText}</span>
            {m.isCustomEdited && <span className="restore-edited-tag">已改</span>}
            {!m.accepted && <span className="restore-edited-tag muted">未替换</span>}
          </button>
        );
      }
      cursor = m.end;
    }

    if (cursor < cleanedInput.length) {
      nodes.push(<span key={`rt_${cursor}`}>{cleanedInput.slice(cursor)}</span>);
    }

    return (
      <>
        <div style={{ fontSize: 12, color: 'var(--text-3)', marginBottom: 12 }}>
          提示：点击任意绿色、黄色或红色高亮词，均可纠偏换成本项目其它实体、改用简称、自定义手写或撤销替换；也可切到「终稿自由编辑」直接润色全文。
        </div>
        <div className="doc-prose">{nodes}</div>
      </>
    );
  };

  // Options for "swap to another entity in this project" (same category sorted first)
  const swapEntityOptions = useMemo(() => {
    if (!activeMatch) return [];
    const sorted = [...project.entities].sort((a, b) => {
      const aSame = a.category === activeMatch.category ? 0 : 1;
      const bSame = b.category === activeMatch.category ? 0 : 1;
      return aSame - bSame;
    });
    return [
      { value: '', label: '改换其他实体' },
      ...sorted.map((ent) => ({
        value: ent.canonical,
        label: `${ent.canonical}（${ent.placeholder}）`,
      })),
    ];
  }, [activeMatch, project.entities]);

  const activeEntity = useMemo(
    () =>
      activeMatch?.entityId
        ? project.entities.find((e) => e.id === activeMatch.entityId) || null
        : null,
    [activeMatch, project.entities]
  );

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
                setManualFinalDraft(null);
                setActiveMatchId(null);
                setPendingExportAction(null);
                setFeedback({
                  kind: 'warn',
                  text: '已载入模拟大模型回复（含 3 处故意写歪的代号；点击任意绿/黄高亮词均可纠偏或自定义替换）',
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
                  setManualFinalDraft(null);
                  setActiveMatchId(null);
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
                  const nextVal = e.target.value;
                  onChangeLlmText(nextVal);
                  if (nextVal.trim()) {
                    trackStart('restore');
                  } else {
                    onChangeAcceptedOverrides({});
                  }
                  setManualFinalDraft(null);
                  setActiveMatchId(null);
                  setPendingExportAction(null);
                }}
                placeholder="把 ChatGPT / Claude / Gemini / Kimi 返回的文字或 Markdown 表格粘贴到这里，右侧实时高亮还原结果……"
              />
            </div>
          </div>

          {/* Right: Restored Preview + Per-Span Correction + Free-Edit Final Draft */}
          <div className="pane-right">
            <div className="pane-head">
              <div className="pane-title">
                <span>真实内容还原层</span>
                <span className="mono" style={{ color: 'var(--trust)' }}>
                  精准 {result.exactCount + result.scaledMoneyCount}
                </span>
                {result.fuzzyCount > 0 && (
                  <span className="mono" style={{ color: 'var(--accent)' }}>
                    变形 {pendingFuzzy.length}/{result.fuzzyCount}
                  </span>
                )}
                {customEditedCount > 0 && (
                  <span className="mono" style={{ color: 'var(--ent-proj)' }}>
                    已改 {customEditedCount}
                  </span>
                )}
              </div>

              <div className="sub-tabs" role="tablist" aria-label="还原输出模式">
                <button
                  type="button"
                  role="tab"
                  aria-selected={rightMode === 'review'}
                  className={`sub-tab ${rightMode === 'review' ? 'active' : ''}`}
                  onClick={() => setRightMode('review')}
                >
                  高亮审校
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={rightMode === 'edit'}
                  className={`sub-tab ${rightMode === 'edit' ? 'active' : ''}`}
                  onClick={() => {
                    setRightMode('edit');
                    setActiveMatchId(null);
                  }}
                >
                  <Pencil size={12} />
                  终稿自由编辑{manualFinalDraft !== null ? ' ·' : ''}
                </button>
              </div>
            </div>

            {rightMode === 'review' && pendingFuzzy.length > 0 && (
              <div className="merge-bar">
                <span>检测到 {pendingFuzzy.length} 处疑似变形代号，可点下方标黄处逐一纠偏</span>
                <button type="button" className="btn btn-accent btn-sm" onClick={acceptAllFuzzy}>
                  <CheckCheck size={13} />
                  一键补回全部 {pendingFuzzy.length} 处
                </button>
              </div>
            )}

            {manualFinalDraft !== null && (
              <div className="merge-bar" style={{ justifyContent: 'space-between' }}>
                <span>已进入终稿自由编辑，复制与导出将直接使用你的终稿。</span>
                <button
                  type="button"
                  className="btn btn-subtle btn-sm"
                  onClick={() => {
                    setManualFinalDraft(null);
                    setFeedback({ kind: 'ok', text: '已按左侧回复与单处更正重新生成还原稿' });
                  }}
                >
                  <RotateCcw size={12} />
                  按左侧重算
                </button>
              </div>
            )}

            <div className="doc-body">
              {rightMode === 'edit' ? (
                <textarea
                  className="doc-textarea"
                  value={effectiveFinalText}
                  onChange={(e) => setManualFinalDraft(e.target.value)}
                  placeholder="在这里可像普通文档一样自由修改还原后的终稿，改完直接点下方复制或导出……"
                  aria-label="还原终稿自由编辑区"
                />
              ) : (
                <>
                  {renderRestoredPreview()}

                  {pendingLeftover.length > 0 && (
                    <div className="leftover-box">
                      <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontWeight: 600, marginBottom: 4 }}>
                        <AlertTriangle size={14} color="var(--accent)" />
                        <span>检测到当前项目字典中未收录的残留代号（可直接点击上方红标处手动替换）</span>
                      </div>
                      <div className="mono" style={{ fontSize: 12, color: 'var(--accent)' }}>
                        {result.leftoverTokens.join('、')}
                      </div>
                    </div>
                  )}
                </>
              )}
            </div>

            {/* Single-Span Correction Inspector Bar */}
            {rightMode === 'review' && activeMatch && (
              <div className="restore-inspector" role="region" aria-label="单处替换纠偏面板">
                <div className="restore-inspector-head">
                  <div className="restore-inspector-meta">
                    <span className="mono restore-inspector-orig">原文：{activeMatch.matchedText}</span>
                    {activeMatch.reason && (
                      <span className="restore-inspector-reason">{activeMatch.reason}</span>
                    )}
                  </div>
                  <div className="restore-inspector-quick">
                    {activeMatch.kind === 'fuzzy' && !activeMatch.accepted && (
                      <button
                        type="button"
                        className="btn btn-accent btn-sm"
                        onClick={() => {
                          applyOverride(
                            activeMatch.id,
                            { accepted: true },
                            `已补回「${activeMatch.matchedText}」→「${activeMatch.originalText}」`
                          );
                          setActiveMatchId(null);
                        }}
                      >
                        <Check size={13} />
                        确认补回
                      </button>
                    )}
                    <button
                      type="button"
                      className="btn btn-ghost btn-sm"
                      onClick={() => {
                        applyOverride(
                          activeMatch.id,
                          { accepted: false },
                          `已保留原文「${activeMatch.matchedText}」不替换`
                        );
                        setActiveMatchId(null);
                      }}
                    >
                      保留原样
                    </button>
                    {acceptedOverrides[activeMatch.id] !== undefined && (
                      <button
                        type="button"
                        className="btn btn-ghost btn-sm"
                        onClick={() => {
                          applyOverride(activeMatch.id, null, '已恢复默认自动还原');
                          setActiveMatchId(null);
                        }}
                      >
                        <RotateCcw size={12} />
                        恢复默认
                      </button>
                    )}
                    <button
                      type="button"
                      className="icon-btn"
                      aria-label="关闭单处纠偏面板"
                      onClick={() => setActiveMatchId(null)}
                    >
                      <X size={14} />
                    </button>
                  </div>
                </div>

                {activeEntity && activeEntity.aliases.length > 0 && (
                  <div className="restore-inspector-aliases">
                    <span className="restore-inspector-label">简称切换</span>
                    <button
                      type="button"
                      className="btn btn-ghost btn-sm"
                      onClick={() => {
                        applyOverride(
                          activeMatch.id,
                          { accepted: true, customText: activeEntity.canonical },
                          `已改用全称「${activeEntity.canonical}」`
                        );
                        setCustomInput(activeEntity.canonical);
                      }}
                    >
                      {activeEntity.canonical}
                    </button>
                    {activeEntity.aliases.map((al) => (
                      <button
                        key={al}
                        type="button"
                        className="btn btn-ghost btn-sm"
                        onClick={() => {
                          applyOverride(
                            activeMatch.id,
                            { accepted: true, customText: al },
                            `已改用简称「${al}」`
                          );
                          setCustomInput(al);
                        }}
                      >
                        {al}
                      </button>
                    ))}
                  </div>
                )}

                <form
                  className="restore-inspector-controls"
                  onSubmit={(e) => {
                    e.preventDefault();
                    const clean = customInput.trim();
                    if (!clean) return;
                    applyOverride(
                      activeMatch.id,
                      { accepted: true, customText: clean },
                      `已将「${activeMatch.matchedText}」更正为「${clean}」`
                    );
                    setActiveMatchId(null);
                  }}
                >
                  {project.entities.length > 0 && (
                    <CustomSelect
                      size="sm"
                      placement="up"
                      minWidth={132}
                      maxWidth={168}
                      ariaLabel="改换其他实体"
                      value=""
                      options={swapEntityOptions}
                      onChange={(chosenCanonical) => {
                        if (!chosenCanonical) return;
                        applyOverride(
                          activeMatch.id,
                          { accepted: true, customText: chosenCanonical },
                          `已将「${activeMatch.matchedText}」更正为「${chosenCanonical}」`
                        );
                        setCustomInput(chosenCanonical);
                        setActiveMatchId(null);
                      }}
                    />
                  )}
                  <input
                    type="text"
                    className="input-field input-sm"
                    style={{ flex: 1, minWidth: 120 }}
                    placeholder="或手写替换内容…"
                    value={customInput}
                    onChange={(e) => setCustomInput(e.target.value)}
                    aria-label="自定义替换文字"
                  />
                  <button
                    type="submit"
                    className="btn btn-primary btn-sm"
                    style={{ whiteSpace: 'nowrap' }}
                    disabled={!customInput.trim()}
                  >
                    <Check size={13} />
                    应用
                  </button>
                </form>
              </div>
            )}

            <div className="export-deck">
              {pendingExportAction && manualFinalDraft === null && unresolvedCount > 0 && (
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
                  disabled={!effectiveFinalText.trim()}
                  onClick={handleCopyRestored}
                >
                  <Copy size={14} />
                  {manualFinalDraft !== null ? '复制自定义终稿' : '复制还原结果'}
                </button>
                <button
                  type="button"
                  className="btn btn-ghost"
                  disabled={!effectiveFinalText.trim()}
                  onClick={handleDownloadRestoredMd}
                >
                  <Download size={14} />
                  {manualFinalDraft !== null ? '导出终稿 .md' : '导出还原 .md'}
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
