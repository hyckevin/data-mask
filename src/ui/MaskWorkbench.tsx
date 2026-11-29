import { useMemo, useRef, useState } from 'react';
import {
  Check,
  Copy,
  Cpu,
  Download,
  FileSpreadsheet,
  FileText,
  GitMerge,
  Plus,
  Sparkles,
  Trash2,
  Upload,
} from 'lucide-react';
import { maskDocxBuffer } from '../core/docxProcessor';
import { ACCEPTED_FILE_EXTENSIONS, importLocalFile } from '../core/fileImporter';
import {
  buildMaskedSpans,
  countEntityOccurrences,
  maskText,
  mergeEntities,
  parseMoneyString,
  scaleMoneyText,
} from '../core/masker';
import { CATEGORY_META } from '../core/types';
import { maskXlsxBuffer } from '../core/xlsxProcessor';
import type {
  AiEngineState,
  EntityCategory,
  EntityEntry,
  ParsedDocument,
  ProjectWorkspace,
} from '../core/types';

interface MaskWorkbenchProps {
  project: ProjectWorkspace;
  doc: ParsedDocument | null;
  aiState: AiEngineState;
  onUpdateProject: (next: ProjectWorkspace) => void;
  onLoadDocument: (doc: ParsedDocument) => void;
  onChangeText: (text: string) => void;
  onClearDocument: () => void;
  onLoadDemo: () => void;
  onAddManualEntity: (term: string, category: EntityCategory) => void;
  onRunAiScan: () => void;
  onOpenAiPanel: () => void;
}

type LeftViewMode = 'review' | 'edit' | 'table' | 'masked';

const CATEGORIES: EntityCategory[] = ['org', 'person', 'proj', 'money', 'contact'];

function downloadBlob(blob: Blob, fileName: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function MaskWorkbench({
  project,
  doc,
  aiState,
  onUpdateProject,
  onLoadDocument,
  onChangeText,
  onClearDocument,
  onLoadDemo,
  onAddManualEntity,
  onRunAiScan,
  onOpenAiPanel,
}: MaskWorkbenchProps) {
  const [viewMode, setViewMode] = useState<LeftViewMode>('review');
  const [activeSheetIdx, setActiveSheetIdx] = useState(0);
  const [filterCat, setFilterCat] = useState<'all' | EntityCategory>('all');
  const [searchTerm, setSearchTerm] = useState('');
  const [hoveredEntityId, setHoveredEntityId] = useState<string | null>(null);
  const [selectedForMerge, setSelectedForMerge] = useState<string[]>([]);
  const [selectedText, setSelectedText] = useState('');
  const [manualTerm, setManualTerm] = useState('');
  const [manualCat, setManualCat] = useState<EntityCategory>('org');
  const [scaleExcelNums, setScaleExcelNums] = useState(true);
  const [isDragging, setIsDragging] = useState(false);
  const [feedback, setFeedback] = useState<{ kind: 'ok' | 'warn' | 'err'; text: string } | null>(null);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const text = doc?.plainText ?? '';

  const spans = useMemo(
    () => buildMaskedSpans(text, project.entities, project.moneyScale),
    [text, project.entities, project.moneyScale]
  );

  const occurrences = useMemo(() => countEntityOccurrences(spans), [spans]);

  const { maskedText } = useMemo(
    () =>
      maskText(text, project.entities, project.moneyScale, {
        includeHeader: project.antiDriftHeader,
      }),
    [text, project.entities, project.moneyScale, project.antiDriftHeader]
  );

  const filteredEntities = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    return project.entities.filter((e) => {
      if (filterCat !== 'all' && e.category !== filterCat) return false;
      if (!q) return true;
      return (
        e.canonical.toLowerCase().includes(q) ||
        e.placeholder.toLowerCase().includes(q) ||
        e.aliases.some((a) => a.toLowerCase().includes(q))
      );
    });
  }, [project.entities, filterCat, searchTerm]);

  const showNotice = (kind: 'ok' | 'warn' | 'err', msg: string) => {
    setFeedback({ kind, text: msg });
  };

  const handleImportFile = async (file: File) => {
    try {
      const parsed = await importLocalFile(file);
      onLoadDocument(parsed);
      setActiveSheetIdx(0);
      setViewMode(parsed.kind === 'xlsx' ? 'table' : 'review');
      showNotice('ok', `已本地解析「${parsed.fileName}」（0 KB 上传）`);
    } catch (err) {
      showNotice('err', err instanceof Error ? err.message : '文件解析失败');
    }
  };

  const handleSelection = () => {
    const sel = window.getSelection()?.toString().trim() || '';
    if (sel.length >= 2 && sel.length <= 60 && !sel.includes('\n')) {
      setSelectedText(sel);
    } else {
      setSelectedText('');
    }
  };

  const toggleEntityEnabled = (entityId: string) => {
    onUpdateProject({
      ...project,
      entities: project.entities.map((e) =>
        e.id === entityId ? { ...e, enabled: !e.enabled } : e
      ),
    });
  };

  const updatePlaceholder = (entityId: string, placeholder: string) => {
    onUpdateProject({
      ...project,
      entities: project.entities.map((e) =>
        e.id === entityId ? { ...e, placeholder } : e
      ),
    });
  };

  const removeEntity = (entityId: string) => {
    setSelectedForMerge((prev) => prev.filter((id) => id !== entityId));
    onUpdateProject({
      ...project,
      entities: project.entities.filter((e) => e.id !== entityId),
    });
  };

  const toggleMergeSelect = (entityId: string) => {
    setSelectedForMerge((prev) =>
      prev.includes(entityId) ? prev.filter((id) => id !== entityId) : [...prev, entityId]
    );
  };

  const executeMerge = () => {
    if (selectedForMerge.length < 2) return;
    const [targetId, ...sourceIds] = selectedForMerge;
    const merged = mergeEntities(project.entities, targetId, sourceIds);
    onUpdateProject({ ...project, entities: merged });
    setSelectedForMerge([]);
    showNotice('ok', `已将 ${sourceIds.length + 1} 个词条合并为同一影子代号`);
  };

  const handleCopyMasked = async () => {
    if (!text.trim()) return;
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        await navigator.clipboard.writeText(maskedText);
      }
      showNotice(
        'ok',
        project.antiDriftHeader ? '已复制脱敏文本（含防呆指令头）' : '已复制脱敏文本'
      );
    } catch {
      showNotice('warn', '浏览器限制剪贴板写入，可切到「脱敏预览」手动全选复制');
    }
  };

  const handleDownloadFile = async () => {
    if (!doc) return;
    const baseName = doc.fileName.replace(/\.[^.]+$/, '');
    try {
      if (doc.kind === 'docx' && doc.rawBuffer) {
        const { blob, replacedCount } = await maskDocxBuffer(
          doc.rawBuffer,
          project.entities,
          project.moneyScale
        );
        downloadBlob(blob, `${baseName}_已脱敏.docx`);
        showNotice('ok', `已导出保排版 Word（替换 ${replacedCount} 处，原字体表格完整保留）`);
        return;
      }

      if (doc.kind === 'xlsx' && doc.rawBuffer) {
        const { blob, replacedCount, scaledCells } = await maskXlsxBuffer(
          doc.rawBuffer,
          project.entities,
          project.moneyScale,
          scaleExcelNums
        );
        downloadBlob(blob, `${baseName}_已脱敏.xlsx`);
        showNotice(
          'ok',
          `已导出保排版 Excel（文本替换 ${replacedCount} 处，缩放数值 ${scaledCells} 格，公式已标记自动重算）`
        );
        return;
      }

      const blob = new Blob([maskedText], { type: 'text/markdown;charset=utf-8' });
      downloadBlob(blob, `${baseName}_已脱敏.md`);
      showNotice('ok', '已导出结构化脱敏 Markdown 文件');
    } catch (err) {
      showNotice('err', err instanceof Error ? err.message : '导出失败');
    }
  };

  const renderHighlightedText = () => {
    if (!text) return null;
    const nodes: React.ReactNode[] = [];
    let cursor = 0;

    for (const sp of spans) {
      if (sp.start > cursor) {
        nodes.push(<span key={`t_${cursor}`}>{text.slice(cursor, sp.start)}</span>);
      }
      const isLinked = hoveredEntityId === sp.entityId;
      nodes.push(
        <span
          key={`s_${sp.start}_${sp.end}`}
          className={`ent-mark ent-${sp.category} ${isLinked ? 'linked' : ''}`}
          title={`点击取消脱敏此项 · 原词「${sp.text}」→ ${sp.replacement}`}
          onMouseEnter={() => setHoveredEntityId(sp.entityId)}
          onMouseLeave={() => setHoveredEntityId(null)}
          onClick={() => toggleEntityEnabled(sp.entityId)}
        >
          {sp.text}
          <span className="ent-mark-tag">{sp.replacement}</span>
        </span>
      );
      cursor = sp.end;
    }

    if (cursor < text.length) {
      nodes.push(<span key={`t_${cursor}`}>{text.slice(cursor)}</span>);
    }
    return nodes;
  };

  const isAiBusy =
    aiState.status === 'downloading' ||
    aiState.status === 'loading' ||
    aiState.status === 'running';

  return (
    <div className={`deck-chassis ${hoveredEntityId ? 'layer-active' : ''}`}>
      <div className="deck-shadow-plate" aria-hidden="true" />
      <div className="deck-surface">
        {/* Top Toolbar */}
        <div className="deck-toolbar">
          <div className="toolbar-group">
            <input
              ref={fileInputRef}
              type="file"
              accept={ACCEPTED_FILE_EXTENSIONS.join(',')}
              style={{ display: 'none' }}
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) handleImportFile(file);
                e.target.value = '';
              }}
            />
            <button
              type="button"
              className="btn btn-primary btn-sm"
              onClick={() => fileInputRef.current?.click()}
            >
              <Upload size={13} />
              导入文档
            </button>
            <button type="button" className="btn btn-ghost btn-sm" onClick={onLoadDemo}>
              <Sparkles size={13} />
              载入虚构样例
            </button>
            {doc && (
              <>
                <span className="file-tag">
                  <span className="file-kind-dot">{doc.kind}</span>
                  {doc.fileName}
                </span>
                <button type="button" className="btn btn-subtle btn-sm" onClick={onClearDocument}>
                  清空
                </button>
              </>
            )}
          </div>

          <div className="toolbar-group">
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              disabled={!text.trim() || isAiBusy}
              onClick={onRunAiScan}
              title="在浏览器本地运行中文 ONNX 模型，补抓规则漏掉的公司名与人名"
            >
              <Cpu size={13} color={aiState.status === 'ready' ? 'var(--trust)' : 'var(--accent)'} />
              {isAiBusy
                ? `本地 AI ${aiState.progress}%`
                : aiState.status === 'ready'
                ? '本地 AI 深度扫描'
                : '启用本地中文 AI 扫描'}
            </button>
            <button
              type="button"
              className="btn btn-subtle btn-sm"
              onClick={onOpenAiPanel}
            >
              模型配置
            </button>
          </div>
        </div>

        {/* Dual Pane */}
        <div className="dual-grid">
          {/* Left Pane: Original / Review / Table / Masked Preview */}
          <div className="pane-left">
            <div className="pane-head">
              <div className="pane-title">
                <span>真数据审校层</span>
                {spans.length > 0 && (
                  <span className="mono" style={{ color: 'var(--accent)' }}>
                    命中 {spans.length} 处
                  </span>
                )}
              </div>
              <div className="sub-tabs" role="tablist">
                <button
                  type="button"
                  role="tab"
                  aria-selected={viewMode === 'review'}
                  className={`sub-tab ${viewMode === 'review' ? 'active' : ''}`}
                  onClick={() => setViewMode('review')}
                >
                  可视化审校
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={viewMode === 'edit'}
                  className={`sub-tab ${viewMode === 'edit' ? 'active' : ''}`}
                  onClick={() => setViewMode('edit')}
                >
                  编辑 / 粘贴
                </button>
                {doc?.sheets && doc.sheets.length > 0 && (
                  <button
                    type="button"
                    role="tab"
                    aria-selected={viewMode === 'table'}
                    className={`sub-tab ${viewMode === 'table' ? 'active' : ''}`}
                    onClick={() => setViewMode('table')}
                  >
                    <FileSpreadsheet size={12} style={{ marginRight: 4, verticalAlign: '-1px' }} />
                    表格视图
                  </button>
                )}
                <button
                  type="button"
                  role="tab"
                  aria-selected={viewMode === 'masked'}
                  className={`sub-tab ${viewMode === 'masked' ? 'active' : ''}`}
                  onClick={() => setViewMode('masked')}
                >
                  脱敏预览
                </button>
              </div>
            </div>

            <div
              className={`doc-body ${isDragging ? 'drag-over' : ''}`}
              onDragOver={(e) => {
                e.preventDefault();
                setIsDragging(true);
              }}
              onDragLeave={() => setIsDragging(false)}
              onDrop={(e) => {
                e.preventDefault();
                setIsDragging(false);
                const file = e.dataTransfer.files?.[0];
                if (file) handleImportFile(file);
              }}
              onMouseUp={viewMode === 'review' ? handleSelection : undefined}
            >
              {!text && viewMode !== 'edit' ? (
                <div className="empty-dropzone">
                  <FileText size={28} color="var(--text-3)" />
                  <h2 className="empty-title">拖入文档，或直接粘贴职场文本</h2>
                  <p className="empty-sub">
                    支持 Word（.docx）、Excel（.xlsx）、文字版 PDF（.pdf）、Markdown 与 TXT。全部解析与脱敏在本地内存完成。
                  </p>
                  <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', justifyContent: 'center' }}>
                    <button
                      type="button"
                      className="btn btn-primary"
                      onClick={() => fileInputRef.current?.click()}
                    >
                      <Upload size={14} />
                      选择本地文件
                    </button>
                    <button
                      type="button"
                      className="btn btn-ghost"
                      onClick={() => setViewMode('edit')}
                    >
                      粘贴纯文本
                    </button>
                    <button type="button" className="btn btn-ghost" onClick={onLoadDemo}>
                      <Sparkles size={14} />
                      载入虚构样例
                    </button>
                  </div>
                </div>
              ) : viewMode === 'edit' ? (
                <textarea
                  className="doc-textarea"
                  value={text}
                  onChange={(e) => onChangeText(e.target.value)}
                  placeholder="在此粘贴合同、尽调纪要、周报或任意职场文本，切回「可视化审校」查看自动高亮……"
                />
              ) : viewMode === 'table' && doc?.sheets ? (
                <div>
                  <div className="sheet-tabs">
                    {doc.sheets.map((s, idx) => (
                      <button
                        key={s.name}
                        type="button"
                        className={`filter-pill ${activeSheetIdx === idx ? 'active' : ''}`}
                        onClick={() => setActiveSheetIdx(idx)}
                      >
                        {s.name}（{s.totalRows} 行）
                      </button>
                    ))}
                  </div>
                  <div className="sheet-table-wrap">
                    <table className="sheet-table">
                      <tbody>
                        {doc.sheets[activeSheetIdx]?.rows.map((row, rIdx) => (
                          <tr key={rIdx}>
                            {row.map((cell, cIdx) => {
                              const cellSpans = buildMaskedSpans(
                                cell,
                                project.entities,
                                project.moneyScale
                              );
                              return (
                                <td key={cIdx}>
                                  {cellSpans.length > 0 ? (
                                    <span className={`ent-mark ent-${cellSpans[0].category}`}>
                                      {cell}
                                      <span className="ent-mark-tag">{cellSpans[0].replacement}</span>
                                    </span>
                                  ) : (
                                    cell
                                  )}
                                </td>
                              );
                            })}
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              ) : viewMode === 'masked' ? (
                <pre className="doc-prose mono" style={{ fontSize: 13.5, margin: 0 }}>
                  {maskedText || '暂无可预览内容'}
                </pre>
              ) : (
                <>
                  <div style={{ fontSize: 12, color: 'var(--text-3)', marginBottom: 12 }}>
                    提示：点击任意高亮词可取消脱敏；鼠标划选任意未标文字即可手动补标。
                  </div>
                  <div className="doc-prose">{renderHighlightedText()}</div>
                </>
              )}

              {/* Selection Quick-Tag Floating Bar */}
              {selectedText && viewMode === 'review' && (
                <div className="sel-bar">
                  <span className="sel-bar-term">补标：「{selectedText}」</span>
                  <div style={{ display: 'flex', gap: 5, flexWrap: 'wrap' }}>
                    {CATEGORIES.map((cat) => (
                      <button
                        key={cat}
                        type="button"
                        className="btn btn-ghost btn-sm"
                        style={{ borderColor: CATEGORY_META[cat].colorVar }}
                        onClick={() => {
                          onAddManualEntity(selectedText, cat);
                          setSelectedText('');
                          window.getSelection()?.removeAllRanges();
                          showNotice('ok', `已将「${selectedText}」标为${CATEGORY_META[cat].shortLabel}`);
                        }}
                      >
                        + {CATEGORY_META[cat].shortLabel}
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </div>
          </div>

          {/* Right Pane: Shadow Mapping Vault & Export Deck */}
          <div className="pane-right">
            <div className="pane-head">
              <div className="pane-title">
                <span>影子映射层</span>
                <span className="mono" style={{ color: 'var(--text-3)' }}>
                  {project.entities.filter((e) => e.enabled).length}/{project.entities.length}
                </span>
              </div>
              <input
                type="search"
                className="input-field"
                style={{ width: 140, padding: '4px 8px', fontSize: 12 }}
                placeholder="筛选实体…"
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
              />
            </div>

            {/* Category Filter Strip */}
            <div className="filter-bar">
              <button
                type="button"
                className={`filter-pill ${filterCat === 'all' ? 'active' : ''}`}
                onClick={() => setFilterCat('all')}
              >
                全部
              </button>
              {CATEGORIES.map((cat) => (
                <button
                  key={cat}
                  type="button"
                  className={`filter-pill ${filterCat === cat ? 'active' : ''}`}
                  onClick={() => setFilterCat(cat)}
                >
                  <span
                    style={{
                      display: 'inline-block',
                      width: 6,
                      height: 6,
                      borderRadius: '50%',
                      background: CATEGORY_META[cat].colorVar,
                      marginRight: 5,
                    }}
                  />
                  {CATEGORY_META[cat].shortLabel}
                </button>
              ))}
            </div>

            {/* Merge Bar when 2+ entities checked */}
            {selectedForMerge.length >= 2 && (
              <div className="merge-bar">
                <span>已勾选 {selectedForMerge.length} 项，可合并为同一影子代号（别名归一）</span>
                <div style={{ display: 'flex', gap: 6 }}>
                  <button type="button" className="btn btn-accent btn-sm" onClick={executeMerge}>
                    <GitMerge size={12} />
                    合并别名
                  </button>
                  <button
                    type="button"
                    className="btn btn-subtle btn-sm"
                    onClick={() => setSelectedForMerge([])}
                  >
                    取消
                  </button>
                </div>
              </div>
            )}

            {/* Entity List */}
            <div className="entity-list">
              {filteredEntities.length === 0 ? (
                <div style={{ padding: '36px 16px', textAlign: 'center', color: 'var(--text-3)', fontSize: 12.5 }}>
                  当前暂无命中实体。导入文档、载入样例或在下方手动添加敏感词。
                </div>
              ) : (
                filteredEntities.map((ent: EntityEntry) => {
                  const count = occurrences[ent.id] || 0;
                  const isScaledMoney =
                    ent.category === 'money' &&
                    project.moneyScale.enabled &&
                    Boolean(parseMoneyString(ent.canonical));
                  const scaledPreview = isScaledMoney
                    ? scaleMoneyText(ent.canonical, project.moneyScale.factor)
                    : null;

                  return (
                    <div
                      key={ent.id}
                      className={`entity-row ent-${ent.category} ${
                        hoveredEntityId === ent.id ? 'linked' : ''
                      } ${ent.enabled ? '' : 'disabled'}`}
                      onMouseEnter={() => setHoveredEntityId(ent.id)}
                      onMouseLeave={() => setHoveredEntityId(null)}
                    >
                      <div style={{ display: 'flex', alignItems: 'center', gap: 6, paddingTop: 2 }}>
                        <input
                          type="checkbox"
                          title="勾选多项以合并别名"
                          checked={selectedForMerge.includes(ent.id)}
                          onChange={() => toggleMergeSelect(ent.id)}
                        />
                        <div className="ent-color-bar" />
                      </div>

                      <div className="entity-main">
                        <div className="entity-top-line">
                          <span className="entity-canonical">{ent.canonical}</span>
                          <span className="entity-arrow">→</span>
                          {isScaledMoney ? (
                            <span
                              className="mono"
                              style={{
                                fontSize: 12,
                                color: 'var(--ent-money)',
                                background: 'var(--ent-money-bg)',
                                padding: '1px 6px',
                                borderRadius: 3,
                              }}
                              title={`按 ×${project.moneyScale.factor} 等比缩放`}
                            >
                              {scaledPreview}
                            </span>
                          ) : (
                            <input
                              type="text"
                              className="entity-token-input"
                              value={ent.placeholder}
                              onChange={(e) => updatePlaceholder(ent.id, e.target.value)}
                              aria-label={`${ent.canonical} 的影子代号`}
                            />
                          )}
                        </div>

                        <div className="entity-meta-line">
                          <span className={`src-badge ${ent.source === 'ai' ? 'ai' : ''}`}>
                            {ent.source === 'rule'
                              ? '规则'
                              : ent.source === 'ai'
                              ? '本地 AI'
                              : ent.source === 'manual'
                              ? '手动'
                              : '语义'}
                          </span>
                          <span className="mono">{count} 处</span>
                          {ent.aliases.map((al) => (
                            <span key={al} className="alias-chip">
                              别名: {al}
                            </span>
                          ))}
                        </div>
                      </div>

                      <div className="entity-actions">
                        <button
                          type="button"
                          className="btn btn-subtle btn-sm"
                          title={ent.enabled ? '暂停脱敏此项' : '恢复脱敏此项'}
                          onClick={() => toggleEntityEnabled(ent.id)}
                        >
                          {ent.enabled ? '启' : '停'}
                        </button>
                        <button
                          type="button"
                          className="btn btn-subtle btn-sm"
                          title="从项目字典删除"
                          onClick={() => removeEntity(ent.id)}
                        >
                          <Trash2 size={12} />
                        </button>
                      </div>
                    </div>
                  );
                })
              )}
            </div>

            {/* Quick Manual Add */}
            <form
              className="manual-add-bar"
              onSubmit={(e) => {
                e.preventDefault();
                if (!manualTerm.trim()) return;
                onAddManualEntity(manualTerm.trim(), manualCat);
                showNotice('ok', `已将「${manualTerm.trim()}」加入本项目字典`);
                setManualTerm('');
              }}
            >
              <input
                type="text"
                className="input-field"
                style={{ flex: 1, minWidth: 0 }}
                placeholder="手动添加敏感词（如内部代号）…"
                value={manualTerm}
                onChange={(e) => setManualTerm(e.target.value)}
              />
              <select
                className="input-field"
                style={{ width: 76 }}
                value={manualCat}
                onChange={(e) => setManualCat(e.target.value as EntityCategory)}
              >
                {CATEGORIES.map((c) => (
                  <option key={c} value={c}>
                    {CATEGORY_META[c].shortLabel}
                  </option>
                ))}
              </select>
              <button type="submit" className="btn btn-ghost btn-sm">
                <Plus size={13} />
                添加
              </button>
            </form>

            {/* Export Controls Deck */}
            <div className="export-deck">
              <div className="export-opt-row">
                <label className="switch-label">
                  <input
                    type="checkbox"
                    checked={project.moneyScale.enabled}
                    onChange={(e) =>
                      onUpdateProject({
                        ...project,
                        moneyScale: { ...project.moneyScale, enabled: e.target.checked },
                      })
                    }
                  />
                  <span>金额等比缩放</span>
                </label>
                {project.moneyScale.enabled && (
                  <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                    <span style={{ fontSize: 12, color: 'var(--text-3)' }}>系数 ×</span>
                    <input
                      type="number"
                      step="0.05"
                      min="0.1"
                      max="100"
                      className="input-field factor-input"
                      value={project.moneyScale.factor}
                      onChange={(e) => {
                        const v = Number(e.target.value);
                        if (Number.isFinite(v) && v > 0) {
                          onUpdateProject({
                            ...project,
                            moneyScale: { ...project.moneyScale, factor: v },
                          });
                        }
                      }}
                    />
                  </div>
                )}
              </div>

              <div className="export-opt-row">
                <label className="switch-label">
                  <input
                    type="checkbox"
                    checked={project.antiDriftHeader}
                    onChange={(e) =>
                      onUpdateProject({ ...project, antiDriftHeader: e.target.checked })
                    }
                  />
                  <span>复制时附带大模型防呆指令头</span>
                </label>
              </div>

              {doc?.kind === 'xlsx' && project.moneyScale.enabled && (
                <div className="export-opt-row">
                  <label className="switch-label">
                    <input
                      type="checkbox"
                      checked={scaleExcelNums}
                      onChange={(e) => setScaleExcelNums(e.target.checked)}
                    />
                    <span>同步缩放 Excel 数值列（跳过表头年份/序号，保留公式）</span>
                  </label>
                </div>
              )}

              <div className="export-btn-row">
                <button
                  type="button"
                  className="btn btn-primary"
                  disabled={!text.trim()}
                  onClick={handleCopyMasked}
                >
                  <Copy size={14} />
                  复制脱敏稿
                </button>
                <button
                  type="button"
                  className="btn btn-ghost"
                  disabled={!doc}
                  onClick={handleDownloadFile}
                >
                  <Download size={14} />
                  {doc?.kind === 'docx'
                    ? '导出脱敏 .docx'
                    : doc?.kind === 'xlsx'
                    ? '导出脱敏 .xlsx'
                    : '导出脱敏 .md'}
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
