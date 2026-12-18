import { useMemo, useRef, useState } from 'react';
import JSZip from 'jszip';
import {
  AlertTriangle,
  Archive,
  BookmarkPlus,
  Check,
  Copy,
  Cpu,
  Download,
  Eye,
  EyeOff,
  FileSpreadsheet,
  FileText,
  GitMerge,
  ListPlus,
  Pencil,
  Plus,
  RotateCcw,
  Sparkles,
  Trash2,
  Undo2,
  Upload,
  X,
} from 'lucide-react';
import { getModelOption, localAiEngine } from '../core/aiEngine';
import { trackExport } from '../core/analytics';
import { parseBulkSensitiveTerms } from '../core/bulkImport';
import { findSameSurnameTitlePairs } from '../core/detector';
import { maskDocxBuffer } from '../core/docxProcessor';
import { ACCEPTED_FILE_EXTENSIONS, importLocalFile } from '../core/fileImporter';
import {
  buildAntiDriftHeader,
  buildMaskedSpans,
  countEntityOccurrences,
  DEFAULT_ANTI_DRIFT_TEMPLATE,
  maskText,
  mergeEntities,
  parseMoneyString,
  scaleMoneyText,
} from '../core/masker';
import { CATEGORY_META } from '../core/types';
import {
  getSkippedExcelColumnIndices,
  maskExcelSheetsToText,
  maskXlsxBuffer,
  scaleExcelCellValue,
} from '../core/xlsxProcessor';
import type {
  AiEngineState,
  EntityCategory,
  EntityEntry,
  ExcelNumericSnapshot,
  ParsedDocument,
  ProjectWorkspace,
} from '../core/types';
import { CustomSelect } from './CustomSelect';

interface MaskWorkbenchProps {
  project: ProjectWorkspace;
  docs: ParsedDocument[];
  activeDocId: string | null;
  aiState: AiEngineState;
  onUpdateProject: (next: ProjectWorkspace) => void;
  onSelectDoc: (docId: string) => void;
  onAddDocuments: (docs: ParsedDocument[]) => void;
  onRemoveDocument: (docId: string) => void;
  onChangeText: (text: string) => void;
  onLoadDemo: () => void;
  onAddManualEntity: (term: string, category: EntityCategory) => void;
  onAddAliasToEntity: (entityId: string, alias: string) => void;
  onToggleMaskDates: (enabled: boolean) => void;
  canUndo: boolean;
  undoCount: number;
  onUndo: () => void;
  onPromoteToGlossary: (entity: EntityEntry) => void;
  onRunAiScan: () => void;
  onOpenAiPanel: () => void;
  onRecordExcelSnapshot?: (snapshot: ExcelNumericSnapshot) => void;
  onBulkImportEntities: (
    rawText: string,
    defaultCategory: EntityCategory
  ) => { addedCount: number; mergedCount: number };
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
  docs,
  activeDocId,
  aiState,
  onUpdateProject,
  onSelectDoc,
  onAddDocuments,
  onRemoveDocument,
  onChangeText,
  onLoadDemo,
  onAddManualEntity,
  onAddAliasToEntity,
  onToggleMaskDates,
  canUndo,
  undoCount,
  onUndo,
  onPromoteToGlossary,
  onRunAiScan,
  onOpenAiPanel,
  onRecordExcelSnapshot,
  onBulkImportEntities,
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
  const [splitPane, setSplitPane] = useState<'left' | 'right'>('left');
  const [pulsingSpanKey, setPulsingSpanKey] = useState<string | null>(null);
  const [dismissedSurnameKeys, setDismissedSurnameKeys] = useState<Record<string, boolean>>({});
  const [pendingAliasChoice, setPendingAliasChoice] = useState<{
    term: string;
    category: EntityCategory;
    target: EntityEntry;
  } | null>(null);
  const [addingAliasForId, setAddingAliasForId] = useState<string | null>(null);
  const [newAliasDraft, setNewAliasDraft] = useState('');
  const [editingAlias, setEditingAlias] = useState<{ entityId: string; oldAlias: string; value: string } | null>(
    null
  );
  const [editingEntityId, setEditingEntityId] = useState<string | null>(null);
  const [editEntCanonical, setEditEntCanonical] = useState('');
  const [editEntCategory, setEditEntCategory] = useState<EntityCategory>('org');
  const [editEntPlaceholder, setEditEntPlaceholder] = useState('');
  const [editMergeTargetId, setEditMergeTargetId] = useState('');
  const [headerModalOpen, setHeaderModalOpen] = useState(false);
  const [bulkModalOpen, setBulkModalOpen] = useState(false);
  const [bulkDraft, setBulkDraft] = useState('');
  const [bulkCat, setBulkCat] = useState<EntityCategory>('org');
  const [pendingMediaExport, setPendingMediaExport] = useState<{
    mode: 'single' | 'batch';
    mediaCount: number;
    chartCount: number;
    drawingCount: number;
    affectedFiles: string[];
  } | null>(null);
  const [headerDraft, setHeaderDraft] = useState('');
  const [feedback, setFeedback] = useState<{ kind: 'ok' | 'warn' | 'err'; text: string } | null>(null);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const leftDocBodyRef = useRef<HTMLDivElement>(null);
  const entityListRef = useRef<HTMLDivElement>(null);
  const locateCursorRef = useRef<Record<string, number>>({});
  const pulseTimerRef = useRef<number | null>(null);

  const scrollEntityIntoListView = (entityId: string) => {
    requestAnimationFrame(() => {
      const list = entityListRef.current;
      if (!list) return;
      const row = list.querySelector<HTMLElement>(`[data-entity-row="${entityId}"]`);
      if (!row) return;
      const listRect = list.getBoundingClientRect();
      const rowRect = row.getBoundingClientRect();
      if (rowRect.bottom > listRect.bottom - 8) {
        list.scrollBy({ top: rowRect.bottom - listRect.bottom + 14, behavior: 'smooth' });
      } else if (rowRect.top < listRect.top + 8) {
        list.scrollBy({ top: rowRect.top - listRect.top - 10, behavior: 'smooth' });
      }
    });
  };
  const doc = useMemo(
    () => docs.find((d) => d.id === activeDocId) || docs[0] || null,
    [docs, activeDocId]
  );
  const text = doc?.plainText ?? '';

  const spans = useMemo(
    () => buildMaskedSpans(text, project.entities, project.moneyScale),
    [text, project.entities, project.moneyScale]
  );

  const occurrences = useMemo(() => countEntityOccurrences(spans), [spans]);

  const { maskedText, excelScaledPreviewCount, currentUsedEntityIds } = useMemo(() => {
    if (doc?.kind === 'xlsx' && doc.sheets && doc.sheets.length > 0) {
      const { maskedBody, usedEntityIds, scaledCells } = maskExcelSheetsToText(
        doc.sheets,
        project.entities,
        project.moneyScale,
        scaleExcelNums
      );
      const header = project.antiDriftHeader
        ? buildAntiDriftHeader(
            project.entities,
            project.moneyScale,
            usedEntityIds,
            project.antiDriftTemplate
          )
        : '';
      return {
        maskedText: header + maskedBody,
        excelScaledPreviewCount: scaledCells,
        currentUsedEntityIds: usedEntityIds,
      };
    }
    const res = maskText(text, project.entities, project.moneyScale, {
      includeHeader: project.antiDriftHeader,
      headerTemplate: project.antiDriftTemplate,
    });
    return {
      maskedText: res.maskedText,
      excelScaledPreviewCount: 0,
      currentUsedEntityIds: new Set(res.spans.map((s) => s.entityId)),
    };
  }, [
    doc,
    text,
    project.entities,
    project.moneyScale,
    project.antiDriftHeader,
    project.antiDriftTemplate,
    scaleExcelNums,
  ]);

  const findRelatedEntityForAlias = (term: string, category: EntityCategory): EntityEntry | null => {
    const clean = term.trim();
    if (clean.length < 2) return null;
    for (const ent of project.entities) {
      if (ent.canonical === clean || ent.aliases.includes(clean)) return null;
    }
    return (
      project.entities.find((ent) => {
        if (ent.category !== category && !(category === 'org' && ent.category === 'org')) return false;
        return ent.canonical.includes(clean) || clean.includes(ent.canonical);
      }) || null
    );
  };

  const requestAddEntity = (term: string, category: EntityCategory) => {
    const clean = term.trim();
    if (!clean) return;
    const related = findRelatedEntityForAlias(clean, category);
    if (related) {
      setPendingAliasChoice({ term: clean, category, target: related });
      return;
    }
    onAddManualEntity(clean, category);
    showNotice('ok', `已将「${clean}」标为${CATEGORY_META[category].shortLabel}`);
  };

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

  const sameSurnameSuggestions = useMemo(() => {
    return findSameSurnameTitlePairs(project.entities).filter((pair) => {
      const key = `${pair.fullPerson.id}_${pair.titlePerson.id}`;
      return !dismissedSurnameKeys[key];
    });
  }, [project.entities, dismissedSurnameKeys]);

  const locateEntityInDoc = (ent: EntityEntry) => {
    const count = occurrences[ent.id] || 0;
    if (count === 0) {
      showNotice('warn', `当前文档中未出现「${ent.canonical}」`);
      return;
    }
    if (viewMode !== 'review' && doc?.kind !== 'xlsx') {
      setViewMode('review');
    }
    setSplitPane('left');
    requestAnimationFrame(() => {
      const container = leftDocBodyRef.current;
      if (!container) return;
      const targets = Array.from(
        container.querySelectorAll<HTMLElement>(`[data-entity-id="${ent.id}"]`)
      );
      if (targets.length === 0) return;
      const prevIdx = locateCursorRef.current[ent.id] ?? -1;
      const nextIdx = (prevIdx + 1) % targets.length;
      locateCursorRef.current[ent.id] = nextIdx;
      const targetEl = targets[nextIdx];
      const containerRect = container.getBoundingClientRect();
      const targetRect = targetEl.getBoundingClientRect();
      const targetScrollTop =
        container.scrollTop + (targetRect.top - containerRect.top) - container.clientHeight / 2 + targetRect.height / 2;
      container.scrollTo({ top: Math.max(0, targetScrollTop), behavior: 'smooth' });

      const spanKey = targetEl.dataset.spanKey || null;
      setPulsingSpanKey(spanKey);
      if (pulseTimerRef.current) window.clearTimeout(pulseTimerRef.current);
      pulseTimerRef.current = window.setTimeout(() => setPulsingSpanKey(null), 1600);
      showNotice('ok', `已定位「${ent.canonical}」（第 ${nextIdx + 1}/${targets.length} 处）`);
    });
  };

  const showNotice = (kind: 'ok' | 'warn' | 'err', msg: string) => {
    setFeedback({ kind, text: msg });
  };

  const handleImportFiles = async (fileList: FileList | File[]) => {
    const files = Array.from(fileList);
    if (files.length === 0) return;
    const parsedDocs: ParsedDocument[] = [];
    const errors: string[] = [];

    for (const file of files) {
      try {
        parsedDocs.push(await importLocalFile(file));
      } catch (err) {
        errors.push(err instanceof Error ? err.message : `${file.name} 解析失败`);
      }
    }

    if (parsedDocs.length > 0) {
      onAddDocuments(parsedDocs);
      setActiveSheetIdx(0);
      setViewMode(parsedDocs[0].kind === 'xlsx' ? 'table' : 'review');
      showNotice(
        errors.length ? 'warn' : 'ok',
        `已本地载入 ${parsedDocs.length} 份文档至当前项目队列（共用本项目字典 · 0 KB 上传）${
          errors.length ? `；另有 ${errors.length} 份跳过` : ''
        }`
      );
    } else if (errors.length > 0) {
      showNotice('err', errors[0]);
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
    if (editingEntityId === entityId) setEditingEntityId(null);
    onUpdateProject({
      ...project,
      entities: project.entities.filter((e) => e.id !== entityId),
    });
  };

  const openEntityEditor = (ent: EntityEntry) => {
    if (editingEntityId === ent.id) {
      setEditingEntityId(null);
      return;
    }
    setEditingEntityId(ent.id);
    setEditEntCanonical(ent.canonical);
    setEditEntCategory(ent.category);
    setEditEntPlaceholder(ent.placeholder);
    setEditMergeTargetId('');
    scrollEntityIntoListView(ent.id);
  };

  const saveEntityEdit = (entityId: string) => {
    const cleanCanon = editEntCanonical.trim();
    const cleanPh = editEntPlaceholder.trim();
    if (!cleanCanon) return;
    onUpdateProject({
      ...project,
      entities: project.entities.map((e) => {
        if (e.id !== entityId) return e;
        return {
          ...e,
          canonical: cleanCanon,
          category: editEntCategory,
          placeholder: cleanPh || e.placeholder,
          aliases: e.aliases.filter((a) => a !== cleanCanon),
        };
      }),
    });
    setEditingEntityId(null);
    showNotice('ok', `已更新实体「${cleanCanon}」`);
  };

  const handleAddAliasesInline = (entityId: string) => {
    const parts = newAliasDraft
      .split(/[,，、;；]/)
      .map((s) => s.trim())
      .filter(Boolean);
    if (parts.length === 0) {
      setAddingAliasForId(null);
      setNewAliasDraft('');
      return;
    }
    onUpdateProject({
      ...project,
      entities: project.entities.map((e) => {
        if (e.id !== entityId) return e;
        const merged = [...e.aliases];
        for (const p of parts) {
          if (p !== e.canonical && !merged.includes(p)) merged.push(p);
        }
        return { ...e, aliases: merged };
      }),
    });
    setAddingAliasForId(null);
    setNewAliasDraft('');
    showNotice('ok', `已添加别名：${parts.join('、')}`);
  };

  const handleRemoveAlias = (entityId: string, alias: string) => {
    onUpdateProject({
      ...project,
      entities: project.entities.map((e) =>
        e.id === entityId ? { ...e, aliases: e.aliases.filter((a) => a !== alias) } : e
      ),
    });
    showNotice('ok', `已移除别名「${alias}」`);
  };

  const handleCommitAliasEdit = () => {
    if (!editingAlias) return;
    const { entityId, oldAlias, value } = editingAlias;
    const clean = value.trim();
    setEditingAlias(null);
    if (!clean) {
      handleRemoveAlias(entityId, oldAlias);
      return;
    }
    if (clean === oldAlias) return;
    onUpdateProject({
      ...project,
      entities: project.entities.map((e) => {
        if (e.id !== entityId) return e;
        const nextAliases = e.aliases
          .map((a) => (a === oldAlias ? clean : a))
          .filter((a, idx, arr) => a !== e.canonical && arr.indexOf(a) === idx);
        return { ...e, aliases: nextAliases };
      }),
    });
    showNotice('ok', `已将别名「${oldAlias}」修改为「${clean}」`);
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
      trackExport('copy');
      showNotice(
        'ok',
        project.antiDriftHeader ? '已复制脱敏文本（含防呆指令头）' : '已复制脱敏文本'
      );
    } catch {
      showNotice('warn', '浏览器限制剪贴板写入，可切到「脱敏预览」手动全选复制');
    }
  };

  const summarizeMediaRisk = (targetDocs: ParsedDocument[]) => {
    let mediaCount = 0;
    let chartCount = 0;
    let drawingCount = 0;
    const affectedFiles: string[] = [];
    for (const d of targetDocs) {
      const r = d.hiddenReport;
      if (!r) continue;
      const total = r.mediaCount + r.chartCount + r.drawingCount;
      if (total > 0) {
        mediaCount += r.mediaCount;
        chartCount += r.chartCount;
        drawingCount += r.drawingCount;
        affectedFiles.push(d.fileName);
      }
    }
    return { mediaCount, chartCount, drawingCount, affectedFiles };
  };

  const executeDownloadFile = async () => {
    if (!doc) return;
    const baseName = doc.fileName.replace(/\.[^.]+$/, '');
    try {
      if (doc.kind === 'docx' && doc.rawBuffer) {
        const { blob, replacedCount, hiddenReport } = await maskDocxBuffer(
          doc.rawBuffer,
          project.entities,
          project.moneyScale
        );
        downloadBlob(blob, `${baseName}_已脱敏.docx`);
        trackExport('docx');
        const hiddenNote =
          hiddenReport.cleanedCount > 0
            ? `，并清洗隐蔽区 ${hiddenReport.cleanedCount} 处（${hiddenReport.cleanedSources.join(' / ')}）`
            : '';
        showNotice('ok', `已导出保排版 Word（替换 ${replacedCount} 处${hiddenNote}）`);
        return;
      }

      if (doc.kind === 'xlsx' && doc.rawBuffer) {
        const { blob, replacedCount, scaledCells, hiddenReport, snapshot } = await maskXlsxBuffer(
          doc.rawBuffer,
          project.entities,
          project.moneyScale,
          { scaleRawNumericCells: scaleExcelNums, projectId: project.id }
        );
        if (snapshot) {
          onRecordExcelSnapshot?.(snapshot);
        }
        downloadBlob(blob, `${baseName}_已脱敏.xlsx`);
        trackExport('xlsx');
        const hiddenNote =
          hiddenReport.cleanedCount > 0
            ? `，清洗隐蔽区 ${hiddenReport.cleanedCount} 处`
            : '';
        showNotice(
          'ok',
          `已导出保排版 Excel（文本替换 ${replacedCount} 处，缩放数值 ${scaledCells} 格${hiddenNote}，公式已标记重算）`
        );
        return;
      }

      const blob = new Blob([maskedText], { type: 'text/markdown;charset=utf-8' });
      downloadBlob(blob, `${baseName}_已脱敏.md`);
      trackExport('md');
      showNotice('ok', '已导出结构化脱敏 Markdown 文件');
    } catch (err) {
      showNotice('err', err instanceof Error ? err.message : '导出失败');
    }
  };

  const handleDownloadFile = async () => {
    if (!doc) return;
    if (doc.kind === 'docx' || doc.kind === 'xlsx') {
      const risk = summarizeMediaRisk([doc]);
      if (risk.mediaCount + risk.chartCount + risk.drawingCount > 0) {
        setPendingMediaExport({ mode: 'single', ...risk });
        return;
      }
    }
    await executeDownloadFile();
  };

  /** Batch export all documents in the project queue as one ZIP using the shared dictionary */
  const executeBatchExportZip = async () => {
    if (docs.length < 2) return;
    try {
      const zip = new JSZip();
      for (const item of docs) {
        const base = item.fileName.replace(/\.[^.]+$/, '');
        if (item.kind === 'docx' && item.rawBuffer) {
          const { buffer } = await maskDocxBuffer(
            item.rawBuffer,
            project.entities,
            project.moneyScale
          );
          zip.file(`${base}_已脱敏.docx`, buffer);
        } else if (item.kind === 'xlsx' && item.rawBuffer) {
          const { buffer, snapshot } = await maskXlsxBuffer(
            item.rawBuffer,
            project.entities,
            project.moneyScale,
            { scaleRawNumericCells: scaleExcelNums, projectId: project.id }
          );
          if (snapshot) {
            onRecordExcelSnapshot?.(snapshot);
          }
          zip.file(`${base}_已脱敏.xlsx`, buffer);
        } else {
          const { maskedText: outMd } = maskText(
            item.plainText,
            project.entities,
            project.moneyScale,
            {
              includeHeader: project.antiDriftHeader,
              headerTemplate: project.antiDriftTemplate,
            }
          );
          zip.file(`${base}_已脱敏.md`, outMd);
        }
      }
      const zipBlob = await zip.generateAsync({ type: 'blob' });
      downloadBlob(zipBlob, `${project.name}_批量脱敏_${docs.length}份.zip`);
      trackExport('zip');
      showNotice('ok', `已按同一套项目字典批量打包导出 ${docs.length} 份脱敏文档`);
    } catch (err) {
      showNotice('err', err instanceof Error ? err.message : '批量打包失败');
    }
  };

  const handleBatchExportZip = async () => {
    if (docs.length < 2) return;
    const risk = summarizeMediaRisk(docs);
    if (risk.mediaCount + risk.chartCount + risk.drawingCount > 0) {
      setPendingMediaExport({ mode: 'batch', ...risk });
      return;
    }
    await executeBatchExportZip();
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
      const spanKey = `s_${sp.start}_${sp.end}`;
      const isPulsing = pulsingSpanKey === spanKey;
      nodes.push(
        <span
          key={spanKey}
          data-entity-id={sp.entityId}
          data-span-key={spanKey}
          className={`ent-mark ent-${sp.category} ${isLinked ? 'linked' : ''} ${isPulsing ? 'located-pulse' : ''}`}
          title={`点击暂停脱敏此项 · 原词「${sp.text}」→ ${sp.replacement}`}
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
    aiState.status === 'probing' ||
    aiState.status === 'downloading' ||
    aiState.status === 'loading' ||
    aiState.status === 'verifying' ||
    aiState.status === 'running';

  const catSelectOptions = CATEGORIES.map((c) => ({
    value: c,
    label: CATEGORY_META[c].shortLabel,
    colorDot: CATEGORY_META[c].colorVar,
  }));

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
              multiple
              accept={ACCEPTED_FILE_EXTENSIONS.join(',')}
              style={{ display: 'none' }}
              onChange={(e) => {
                if (e.target.files) handleImportFiles(e.target.files);
                e.target.value = '';
              }}
            />
            <button
              type="button"
              className="btn btn-primary btn-sm"
              onClick={() => fileInputRef.current?.click()}
            >
              <Upload size={14} />
              导入文档（可多选）
            </button>
            <button type="button" className="btn btn-ghost btn-sm" onClick={onLoadDemo}>
              <Sparkles size={14} />
              载入虚构样例
            </button>
            {docs.length >= 2 && (
              <button type="button" className="btn btn-accent btn-sm" onClick={handleBatchExportZip}>
                <Archive size={14} />
                批量打包脱敏（{docs.length} 份）
              </button>
            )}
          </div>

          <div className="toolbar-group">
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              disabled={!text.trim() || isAiBusy}
              onClick={onRunAiScan}
              title="在浏览器本地运行中文 AI，补抓规则漏掉的裸人名、无后缀机构简称与复杂语境敏感词"
            >
              <Cpu size={14} color={aiState.verified ? 'var(--trust)' : 'var(--accent)'} />
              {isAiBusy
                ? `${getModelOption(aiState.modelId).shortBadge} ${aiState.progress}%`
                : aiState.verified
                ? `本地 AI 扫描（${getModelOption(aiState.modelId).shortBadge}）`
                : `开启本地 AI（${getModelOption(aiState.modelId).shortBadge}）`}
            </button>
            {aiState.status === 'running' && (
              <button
                type="button"
                className="btn btn-danger btn-sm"
                onClick={() => localAiEngine.cancelScan()}
              >
                停止
              </button>
            )}
            <button type="button" className="btn btn-subtle btn-sm" onClick={onOpenAiPanel}>
              切换档位
            </button>
          </div>
        </div>

        {/* Multi-Document Project Queue Strip */}
        {docs.length > 0 && (
          <div className="doc-queue-strip" aria-label="本项目系列文档队列">
            <span className="doc-queue-label">系列文档队列（共 {docs.length} 份 · 共用字典）：</span>
            {docs.map((item) => {
              const active = item.id === doc?.id;
              return (
                <div
                  key={item.id}
                  className={`doc-queue-pill ${active ? 'active' : ''}`}
                >
                  <button
                    type="button"
                    style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}
                    onClick={() => {
                      onSelectDoc(item.id);
                      setActiveSheetIdx(0);
                      setViewMode(item.kind === 'xlsx' ? 'table' : 'review');
                    }}
                  >
                    <span className="doc-queue-kind">{item.kind}</span>
                    <span>{item.fileName}</span>
                  </button>
                  <button
                    type="button"
                    className="doc-queue-close"
                    aria-label={`移出 ${item.fileName}`}
                    onClick={() => onRemoveDocument(item.id)}
                  >
                    <X size={12} />
                  </button>
                </div>
              );
            })}
          </div>
        )}

        {/* Narrow / Split-Screen Pane Switcher (visible only <= 839px) */}
        <div className="split-pane-switcher" role="tablist" aria-label="窄屏分栏切换">
          <button
            type="button"
            role="tab"
            aria-selected={splitPane === 'left'}
            className={`split-pane-btn ${splitPane === 'left' ? 'active' : ''}`}
            onClick={() => setSplitPane('left')}
          >
            真数据审校层{spans.length > 0 ? `（${spans.length}）` : ''}
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={splitPane === 'right'}
            className={`split-pane-btn ${splitPane === 'right' ? 'active' : ''}`}
            onClick={() => setSplitPane('right')}
          >
            影子映射层（{project.entities.filter((e) => e.enabled).length}/{project.entities.length}）
          </button>
        </div>

        {/* Dual Pane */}
        <div className={`dual-grid split-show-${splitPane}`}>
          {/* Left Pane */}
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
                    <FileSpreadsheet size={13} />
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
              ref={leftDocBodyRef}
              className={`doc-body ${isDragging ? 'drag-over' : ''}`}
              onDragOver={(e) => {
                e.preventDefault();
                setIsDragging(true);
              }}
              onDragLeave={() => setIsDragging(false)}
              onDrop={(e) => {
                e.preventDefault();
                setIsDragging(false);
                if (e.dataTransfer.files?.length) handleImportFiles(e.dataTransfer.files);
              }}
              onMouseUp={viewMode === 'review' ? handleSelection : undefined}
            >
              {!text && viewMode !== 'edit' ? (
                <div className="empty-dropzone">
                  <FileText size={30} color="var(--text-3)" />
                  <h2 className="empty-title">拖入单份或整批系列文档，或直接粘贴文本</h2>
                  <p className="empty-sub">
                    支持 Word（.docx）、Excel（.xlsx）、文字版 PDF（.pdf）、Markdown 与 TXT。同项目多文档自动共用映射代号，0 KB 上传。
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
                        {(() => {
                          const sheetRows = doc.sheets[activeSheetIdx]?.rows || [];
                          const skippedCols = getSkippedExcelColumnIndices(sheetRows);
                          return sheetRows.map((row, rIdx) => (
                            <tr key={rIdx}>
                              {row.map((cell, cIdx) => {
                                const cellSpans = buildMaskedSpans(
                                  cell,
                                  project.entities,
                                  project.moneyScale
                                );
                                if (cellSpans.length > 0) {
                                  return (
                                    <td key={cIdx}>
                                      <span className={`ent-mark ent-${cellSpans[0].category}`}>
                                        {cell}
                                        <span className="ent-mark-tag">{cellSpans[0].replacement}</span>
                                      </span>
                                    </td>
                                  );
                                }
                                const scaledCell = scaleExcelCellValue(
                                  cell,
                                  rIdx,
                                  cIdx,
                                  skippedCols,
                                  project.moneyScale,
                                  scaleExcelNums,
                                  doc.sheets?.[activeSheetIdx]?.nonScalableCells
                                );
                                return (
                                  <td key={cIdx}>
                                    {scaledCell.scaled ? (
                                      <span className="ent-mark ent-money" title={`原始数值 ${cell}，已按 ×${project.moneyScale.factor} 等比缩放`}>
                                        {cell}
                                        <span className="ent-mark-tag">{scaledCell.value}</span>
                                      </span>
                                    ) : (
                                      cell
                                    )}
                                  </td>
                                );
                              })}
                            </tr>
                          ));
                        })()}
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
                  <div style={{ fontSize: 12.5, color: 'var(--text-3)', marginBottom: 14, display: 'flex', flexDirection: 'column', gap: 6 }}>
                    <span>提示：点击任意高亮词可暂停脱敏；鼠标划选任意未标文字即可手动补标。</span>
                    {!aiState.verified && (
                      <span style={{ color: 'var(--text-2)' }}>
                        当前为基础规则模式（覆盖号段、金额与常规机构）；如需自动抓取裸人名与隐蔽简称，可点右上角「本地中文 AI」补扫或手动划词。
                      </span>
                    )}
                    {doc?.hiddenReport && doc.hiddenReport.cleanedCount > 0 && (
                      <span style={{ color: 'var(--accent)', display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                        <Sparkles size={13} />
                        已扫描并将在导出时自动清洗隐蔽区 {doc.hiddenReport.cleanedCount} 处（{doc.hiddenReport.cleanedSources.join(' / ')}）。
                      </span>
                    )}
                    {doc?.hiddenReport &&
                      doc.hiddenReport.mediaCount +
                        doc.hiddenReport.chartCount +
                        doc.hiddenReport.drawingCount >
                        0 && (
                        <span style={{ color: 'var(--warn)', display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                          <AlertTriangle size={13} />
                          检测到不可自动改写的嵌入内容（图片 {doc.hiddenReport.mediaCount} / 图表 {doc.hiddenReport.chartCount} / 形状 {doc.hiddenReport.drawingCount}），导出前将再次提醒人工复核。
                        </span>
                      )}
                    {doc?.importWarnings?.map((w, idx) => (
                      <span
                        key={idx}
                        style={{ color: 'var(--warn)', display: 'inline-flex', alignItems: 'center', gap: 6 }}
                      >
                        <AlertTriangle size={13} />
                        {w}
                      </span>
                    ))}
                  </div>
                  <div className="doc-prose">{renderHighlightedText()}</div>
                </>
              )}

              {selectedText && viewMode === 'review' && (
                <div className="sel-bar">
                  <span className="sel-bar-term">补标：「{selectedText}」</span>
                  <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
                    {CATEGORIES.map((cat) => (
                      <button
                        key={cat}
                        type="button"
                        className="btn btn-ghost btn-sm"
                        style={{ borderColor: CATEGORY_META[cat].colorVar }}
                        onClick={() => {
                          requestAddEntity(selectedText, cat);
                          setSelectedText('');
                          window.getSelection()?.removeAllRanges();
                        }}
                      >
                        + {CATEGORY_META[cat].shortLabel}
                      </button>
                    ))}
                    <button
                      type="button"
                      className="icon-btn"
                      title="关闭补标栏"
                      aria-label="关闭补标栏"
                      onClick={() => {
                        setSelectedText('');
                        window.getSelection()?.removeAllRanges();
                      }}
                    >
                      <X size={13} />
                    </button>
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
              <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                <button
                  type="button"
                  className="btn btn-subtle btn-sm"
                  disabled={!canUndo}
                  title={
                    canUndo
                      ? `撤销上一步实体操作（剩 ${undoCount} 步 · Cmd/Ctrl+Z）`
                      : '暂无可撤销的实体操作'
                  }
                  onClick={() => {
                    onUndo();
                    showNotice('ok', '已撤销上一步实体改动');
                  }}
                >
                  <Undo2 size={13} />
                  撤销
                </button>
                <input
                  type="search"
                  className="input-field input-sm"
                  style={{ width: 130 }}
                  placeholder="筛选实体…"
                  value={searchTerm}
                  onChange={(e) => setSearchTerm(e.target.value)}
                />
              </div>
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
                      width: 6,
                      height: 6,
                      borderRadius: '50%',
                      background: CATEGORY_META[cat].colorVar,
                    }}
                  />
                  {CATEGORY_META[cat].shortLabel}
                </button>
              ))}
            </div>

            {selectedForMerge.length >= 2 && (
              <div className="merge-bar">
                <span>已勾选 {selectedForMerge.length} 项，可合并为同一影子代号</span>
                <div style={{ display: 'flex', gap: 6 }}>
                  <button type="button" className="btn btn-accent btn-sm" onClick={executeMerge}>
                    <GitMerge size={13} />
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

            {sameSurnameSuggestions.length > 0 && (
              <div className="merge-bar" style={{ flexDirection: 'column', alignItems: 'flex-start', gap: 6 }}>
                <span>
                  同姓提示：「<strong>{sameSurnameSuggestions[0].fullPerson.canonical}</strong>」与「
                  <strong>{sameSurnameSuggestions[0].titlePerson.canonical}</strong>」同姓，是否为同一人？
                </span>
                <div style={{ display: 'flex', gap: 6 }}>
                  <button
                    type="button"
                    className="btn btn-accent btn-sm"
                    onClick={() => {
                      const pair = sameSurnameSuggestions[0];
                      const merged = mergeEntities(project.entities, pair.fullPerson.id, [
                        pair.titlePerson.id,
                      ]);
                      onUpdateProject({ ...project, entities: merged });
                      showNotice(
                        'ok',
                        `已将「${pair.titlePerson.canonical}」合并为「${pair.fullPerson.canonical}（${pair.fullPerson.placeholder}）」别名`
                      );
                    }}
                  >
                    <GitMerge size={13} />
                    合并为同一代号
                  </button>
                  <button
                    type="button"
                    className="btn btn-subtle btn-sm"
                    onClick={() => {
                      const pair = sameSurnameSuggestions[0];
                      const key = `${pair.fullPerson.id}_${pair.titlePerson.id}`;
                      setDismissedSurnameKeys((prev) => ({ ...prev, [key]: true }));
                    }}
                  >
                    不是同一人，忽略
                  </button>
                </div>
              </div>
            )}

            {/* Entity List */}
            <div ref={entityListRef} className="entity-list">
              {filteredEntities.length === 0 ? (
                <div style={{ padding: '36px 16px', textAlign: 'center', color: 'var(--text-3)', fontSize: 13 }}>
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
                      data-entity-row={ent.id}
                      className={`entity-row ent-${ent.category} ${
                        hoveredEntityId === ent.id ? 'linked' : ''
                      } ${ent.enabled ? '' : 'disabled'}`}
                      onMouseEnter={() => setHoveredEntityId(ent.id)}
                      onMouseLeave={() => setHoveredEntityId(null)}
                    >
                      <div style={{ display: 'flex', alignItems: 'center', gap: 8, paddingTop: 2 }}>
                        <input
                          type="checkbox"
                          title="勾选多项以合并别名"
                          aria-label={`选择 ${ent.canonical} 用于别名合并`}
                          checked={selectedForMerge.includes(ent.id)}
                          onChange={() => toggleMergeSelect(ent.id)}
                        />
                        <div className="ent-color-bar" />
                      </div>

                      <div className="entity-main">
                        <div className="entity-top-line">
                          <button
                            type="button"
                            className="entity-canonical entity-locate-btn"
                            title={
                              count > 0
                                ? `点击定位到原文中的「${ent.canonical}」（共 ${count} 处，重复点击循环跳转）`
                                : `当前文档中未出现「${ent.canonical}」`
                            }
                            onClick={() => locateEntityInDoc(ent)}
                          >
                            {ent.canonical}
                          </button>
                          <span className="entity-arrow">→</span>
                          {isScaledMoney ? (
                            <span
                              className="mono"
                              style={{
                                fontSize: 12,
                                color: 'var(--ent-money)',
                                background: 'var(--ent-money-bg)',
                                padding: '2px 7px',
                                borderRadius: 4,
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
                              : ent.source === 'glossary'
                              ? '常用词库'
                              : ent.source === 'manual'
                              ? '手动'
                              : '语义'}
                          </span>
                          <span className="mono">{count} 处</span>
                          {ent.aliases.map((al) => {
                            const isEditingThis =
                              editingAlias?.entityId === ent.id && editingAlias.oldAlias === al;
                            if (isEditingThis) {
                              return (
                                <input
                                  key={al}
                                  type="text"
                                  className="alias-inline-input"
                                  autoFocus
                                  value={editingAlias.value}
                                  onChange={(e) =>
                                    setEditingAlias({ ...editingAlias, value: e.target.value })
                                  }
                                  onBlur={handleCommitAliasEdit}
                                  onKeyDown={(e) => {
                                    if (e.key === 'Enter') handleCommitAliasEdit();
                                    if (e.key === 'Escape') setEditingAlias(null);
                                  }}
                                  aria-label={`编辑别名 ${al}`}
                                />
                              );
                            }
                            return (
                              <span key={al} className="alias-chip">
                                <button
                                  type="button"
                                  className="alias-chip-text"
                                  title="点击修改此别名"
                                  onClick={() =>
                                    setEditingAlias({ entityId: ent.id, oldAlias: al, value: al })
                                  }
                                >
                                  别名: {al}
                                </button>
                                <button
                                  type="button"
                                  className="alias-chip-del"
                                  title={`删除别名「${al}」`}
                                  aria-label={`删除别名 ${al}`}
                                  onClick={() => handleRemoveAlias(ent.id, al)}
                                >
                                  <X size={10} />
                                </button>
                              </span>
                            );
                          })}
                          {addingAliasForId === ent.id ? (
                            <span className="alias-add-inline">
                              <input
                                type="text"
                                className="alias-inline-input"
                                autoFocus
                                placeholder="新别名，逗号分隔"
                                value={newAliasDraft}
                                onChange={(e) => setNewAliasDraft(e.target.value)}
                                onKeyDown={(e) => {
                                  if (e.key === 'Enter') {
                                    e.preventDefault();
                                    handleAddAliasesInline(ent.id);
                                  }
                                  if (e.key === 'Escape') {
                                    setAddingAliasForId(null);
                                    setNewAliasDraft('');
                                  }
                                }}
                                aria-label={`为 ${ent.canonical} 新增别名`}
                              />
                              <button
                                type="button"
                                className="alias-add-confirm"
                                title="确认添加"
                                onClick={() => handleAddAliasesInline(ent.id)}
                              >
                                <Check size={11} />
                              </button>
                              <button
                                type="button"
                                className="alias-chip-del"
                                title="取消"
                                onClick={() => {
                                  setAddingAliasForId(null);
                                  setNewAliasDraft('');
                                }}
                              >
                                <X size={11} />
                              </button>
                            </span>
                          ) : (
                            <button
                              type="button"
                              className="alias-add-btn"
                              title={`为「${ent.canonical}」新增简称或别名`}
                              onClick={() => {
                                setAddingAliasForId(ent.id);
                                setNewAliasDraft('');
                                scrollEntityIntoListView(ent.id);
                              }}
                            >
                              + 别名
                            </button>
                          )}
                        </div>

                        {editingEntityId === ent.id && (
                          <div className="entity-inline-editor">
                            <div className="entity-editor-row">
                              <input
                                type="text"
                                className="input-field input-sm"
                                style={{ flex: 1, minWidth: 110 }}
                                autoFocus
                                placeholder="实体标准原文"
                                value={editEntCanonical}
                                onChange={(e) => setEditEntCanonical(e.target.value)}
                                aria-label="编辑实体标准原文"
                              />
                              <CustomSelect
                                size="sm"
                                minWidth={84}
                                maxWidth={96}
                                ariaLabel="修改实体分类"
                                value={editEntCategory}
                                options={catSelectOptions}
                                onChange={(v) => setEditEntCategory(v as EntityCategory)}
                              />
                            </div>
                            <div className="entity-editor-row">
                              <input
                                type="text"
                                className="input-field input-sm mono"
                                style={{ flex: 1, minWidth: 100 }}
                                placeholder="影子代号，如【公司A】"
                                value={editEntPlaceholder}
                                onChange={(e) => setEditEntPlaceholder(e.target.value)}
                                aria-label="编辑实体影子代号"
                              />
                              <button
                                type="button"
                                className="btn btn-primary btn-sm"
                                onClick={() => saveEntityEdit(ent.id)}
                              >
                                <Check size={12} />
                                保存
                              </button>
                              <button
                                type="button"
                                className="btn btn-subtle btn-sm"
                                onClick={() => setEditingEntityId(null)}
                              >
                                取消
                              </button>
                            </div>
                            {project.entities.length > 1 && (
                              <div className="entity-editor-row" style={{ paddingTop: 4, borderTop: '1px solid var(--line-soft)' }}>
                                <CustomSelect
                                  size="sm"
                                  placement="up"
                                  minWidth={150}
                                  maxWidth={210}
                                  ariaLabel="选择合并目标实体"
                                  value={editMergeTargetId}
                                  options={[
                                    { value: '', label: '合并归入已有实体…' },
                                    ...project.entities
                                      .filter((other) => other.id !== ent.id)
                                      .map((other) => ({
                                        value: other.id,
                                        label: `${other.canonical} (${other.placeholder})`,
                                      })),
                                  ]}
                                  onChange={(v) => setEditMergeTargetId(v)}
                                />
                                <button
                                  type="button"
                                  className="btn btn-accent btn-sm"
                                  disabled={!editMergeTargetId}
                                  onClick={() => {
                                    if (!editMergeTargetId) return;
                                    const targetEnt = project.entities.find(
                                      (o) => o.id === editMergeTargetId
                                    );
                                    const merged = mergeEntities(
                                      project.entities,
                                      editMergeTargetId,
                                      [ent.id]
                                    );
                                    onUpdateProject({ ...project, entities: merged });
                                    setEditingEntityId(null);
                                    setEditMergeTargetId('');
                                    showNotice(
                                      'ok',
                                      `已将「${ent.canonical}」合并归入「${targetEnt?.canonical || ''}」`
                                    );
                                  }}
                                >
                                  <GitMerge size={12} />
                                  合并归入
                                </button>
                              </div>
                            )}
                          </div>
                        )}
                      </div>

                      <div className="entity-actions">
                        <button
                          type="button"
                          className={`icon-btn ${editingEntityId === ent.id ? 'active' : ''}`}
                          title="编辑实体名称、分类、代号或合并"
                          aria-label={`编辑 ${ent.canonical}`}
                          onClick={() => openEntityEditor(ent)}
                        >
                          <Pencil size={13} />
                        </button>
                        <button
                          type="button"
                          className="icon-btn"
                          title="沉淀到全局常用词库（跨项目复用别名）"
                          aria-label={`将 ${ent.canonical} 沉淀到常用词库`}
                          onClick={() => {
                            onPromoteToGlossary(ent);
                            showNotice('ok', `已将「${ent.canonical}」沉淀到全局常用词库`);
                          }}
                        >
                          <BookmarkPlus size={14} />
                        </button>
                        <button
                          type="button"
                          className={`icon-btn ${ent.enabled ? 'active' : 'muted'}`}
                          title={ent.enabled ? '已启用脱敏（点击暂停）' : '已暂停脱敏（点击恢复）'}
                          aria-label={ent.enabled ? `暂停脱敏 ${ent.canonical}` : `恢复脱敏 ${ent.canonical}`}
                          onClick={() => toggleEntityEnabled(ent.id)}
                        >
                          {ent.enabled ? <Eye size={14} /> : <EyeOff size={14} />}
                        </button>
                        <button
                          type="button"
                          className="icon-btn danger"
                          title="从当前项目删除"
                          aria-label={`删除 ${ent.canonical}`}
                          onClick={() => removeEntity(ent.id)}
                        >
                          <Trash2 size={14} />
                        </button>
                      </div>
                    </div>
                  );
                })
              )}
            </div>

            {pendingAliasChoice && (
              <div className="merge-bar" style={{ flexDirection: 'column', alignItems: 'flex-start', gap: 8 }}>
                <span>
                  检测到「<strong>{pendingAliasChoice.term}</strong>」与已有「{pendingAliasChoice.target.canonical}（{pendingAliasChoice.target.placeholder}）」重合，是否直接作为别名合并（防拆词截断）？
                </span>
                <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                  <button
                    type="button"
                    className="btn btn-accent btn-sm"
                    onClick={() => {
                      onAddAliasToEntity(pendingAliasChoice.target.id, pendingAliasChoice.term);
                      showNotice(
                        'ok',
                        `已将「${pendingAliasChoice.term}」合并为 ${pendingAliasChoice.target.placeholder} 的别名`
                      );
                      setPendingAliasChoice(null);
                    }}
                  >
                    <GitMerge size={13} />
                    合并为同一代号（推荐）
                  </button>
                  <button
                    type="button"
                    className="btn btn-ghost btn-sm"
                    onClick={() => {
                      onAddManualEntity(pendingAliasChoice.term, pendingAliasChoice.category);
                      showNotice('ok', `已将「${pendingAliasChoice.term}」作为独立词条加入`);
                      setPendingAliasChoice(null);
                    }}
                  >
                    仍作为独立词条
                  </button>
                  <button
                    type="button"
                    className="btn btn-subtle btn-sm"
                    onClick={() => setPendingAliasChoice(null)}
                  >
                    取消
                  </button>
                </div>
              </div>
            )}

            {/* Quick Manual Add with Custom Select */}
            <form
              className="manual-add-bar"
              onSubmit={(e) => {
                e.preventDefault();
                if (!manualTerm.trim()) return;
                requestAddEntity(manualTerm.trim(), manualCat);
                setManualTerm('');
              }}
            >
              <input
                type="text"
                className="input-field input-sm"
                style={{ flex: 1, minWidth: 0 }}
                placeholder="手动添加敏感词…"
                value={manualTerm}
                onChange={(e) => setManualTerm(e.target.value)}
              />
              <CustomSelect
                size="sm"
                placement="up"
                minWidth={92}
                maxWidth={110}
                ariaLabel="选择实体分类"
                value={manualCat}
                options={catSelectOptions}
                onChange={(v) => setManualCat(v as EntityCategory)}
              />
              <button type="submit" className="btn btn-ghost btn-sm">
                <Plus size={14} />
                添加
              </button>
              <button
                type="button"
                className="btn btn-subtle btn-sm"
                title="一次粘贴多行敏感词及简称（支持逗号或 Tab 分隔）"
                onClick={() => setBulkModalOpen(true)}
              >
                <ListPlus size={14} />
                批量
              </button>
            </form>

            {/* Export Controls Deck */}
            <div className="export-deck">
              <div className="export-opt-row">
                <label className="switch-label">
                  <input
                    type="checkbox"
                    className="toggle-switch"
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
                    <span style={{ fontSize: 12.5, color: 'var(--text-3)' }}>系数 ×</span>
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
                    className="toggle-switch"
                    checked={Boolean(project.maskDates)}
                    onChange={(e) => onToggleMaskDates(e.target.checked)}
                  />
                  <span>脱敏具体日期（年月日，如交易时间节点）</span>
                </label>
              </div>

              <div className="export-opt-col">
                <div className="export-opt-row">
                  <label className="switch-label">
                    <input
                      type="checkbox"
                      className="toggle-switch"
                      checked={project.antiDriftHeader}
                      onChange={(e) =>
                        onUpdateProject({ ...project, antiDriftHeader: e.target.checked })
                      }
                    />
                    <span>复制时附带大模型防呆指令头</span>
                  </label>
                  <button
                    type="button"
                    className="btn btn-subtle btn-sm"
                    onClick={() => {
                      setHeaderDraft(project.antiDriftTemplate?.trim() || DEFAULT_ANTI_DRIFT_TEMPLATE);
                      setHeaderModalOpen(true);
                    }}
                  >
                    预览 / 编辑
                  </button>
                </div>
                <span className="export-opt-hint">
                  在脱敏稿开头自动附一段给大模型的嘱咐，防止它删掉【】或改歪代号导致还原失败。
                </span>
              </div>

              {doc?.kind === 'xlsx' && project.moneyScale.enabled && (
                <div className="export-opt-row">
                  <label className="switch-label">
                    <input
                      type="checkbox"
                      className="toggle-switch"
                      checked={scaleExcelNums}
                      onChange={(e) => setScaleExcelNums(e.target.checked)}
                    />
                    <span>
                      同步缩放 Excel 数值列（自动跳过百分比/日期/序号/年份，保公式且 0 浮点漂移还原
                      {scaleExcelNums && excelScaledPreviewCount > 0
                        ? ` · 当前已缩放 ${excelScaledPreviewCount} 格`
                        : ''}
                      ）
                    </span>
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
                  {feedback.kind === 'ok' && <Check size={14} />}
                  <span>{feedback.text}</span>
                </div>
              )}
            </div>
          </div>
        </div>
      </div>

      {headerModalOpen && (
        <div
          className="modal-backdrop"
          role="dialog"
          aria-modal="true"
          aria-label="编辑大模型防呆指令头"
          onClick={() => setHeaderModalOpen(false)}
        >
          <div className="modal-panel" onClick={(e) => e.stopPropagation()}>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
              <strong style={{ fontSize: 15.5 }}>大模型防呆指令头（说明与自定义）</strong>
              <button
                type="button"
                className="icon-btn"
                aria-label="关闭"
                onClick={() => setHeaderModalOpen(false)}
              >
                <X size={16} />
              </button>
            </div>
            <p className="panel-card-desc" style={{ margin: 0 }}>
              开启后，点「复制脱敏稿」或导出 Markdown 时会在开头自动加上这段嘱咐，提醒外部大模型原样保留
              <span className="mono">【公司A】</span> 等全角代号，避免写歪后还原漏掉。贴回「结果还原」时会自动剥离这段指令头，不会污染你的正文。
            </p>

            <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
                <span style={{ fontSize: 12.5, fontWeight: 600, color: 'var(--text-2)' }}>
                  本项目指令头模板
                </span>
                <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                  <button
                    type="button"
                    className="btn btn-subtle btn-sm"
                    onClick={() => setHeaderDraft((v) => `${v}{{代号清单}}`)}
                  >
                    + 插入 {'{{代号清单}}'}
                  </button>
                  <button
                    type="button"
                    className="btn btn-subtle btn-sm"
                    onClick={() => setHeaderDraft((v) => `${v}{{金额说明}}`)}
                  >
                    + 插入 {'{{金额说明}}'}
                  </button>
                  <button
                    type="button"
                    className="btn btn-ghost btn-sm"
                    onClick={() => setHeaderDraft(DEFAULT_ANTI_DRIFT_TEMPLATE)}
                  >
                    <RotateCcw size={12} />
                    恢复默认
                  </button>
                </div>
              </div>
              <textarea
                className="input-field mono"
                rows={5}
                style={{ width: '100%', padding: '10px 12px', fontSize: 12.5, lineHeight: 1.6, resize: 'vertical' }}
                value={headerDraft}
                onChange={(e) => setHeaderDraft(e.target.value)}
              />
            </div>

            <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
              <span style={{ fontSize: 12.5, fontWeight: 600, color: 'var(--text-2)' }}>
                当前文档实时预览（仅列本文实际命中的代号）
              </span>
              <pre
                className="mono"
                style={{
                  margin: 0,
                  padding: '10px 12px',
                  borderRadius: 'var(--radius-sm)',
                  background: 'var(--bg-recess)',
                  border: '1px solid var(--line-soft)',
                  fontSize: 12,
                  lineHeight: 1.6,
                  whiteSpace: 'pre-wrap',
                  color: 'var(--text-2)',
                  maxHeight: 150,
                  overflowY: 'auto',
                }}
              >
                {buildAntiDriftHeader(
                  project.entities,
                  project.moneyScale,
                  currentUsedEntityIds,
                  headerDraft
                ).trim()}
              </pre>
            </div>

            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                onClick={() => setHeaderModalOpen(false)}
              >
                取消
              </button>
              <button
                type="button"
                className="btn btn-primary btn-sm"
                onClick={() => {
                  const clean = headerDraft.trim();
                  const isDefault = !clean || clean === DEFAULT_ANTI_DRIFT_TEMPLATE;
                  onUpdateProject({
                    ...project,
                    antiDriftTemplate: isDefault ? undefined : clean,
                  });
                  setHeaderModalOpen(false);
                  showNotice('ok', isDefault ? '已恢复默认防呆指令头模板' : '已保存本项目自定义防呆指令头');
                }}
              >
                <Check size={13} />
                保存指令头
              </button>
            </div>
          </div>
        </div>
      )}

      {bulkModalOpen && (
        <div
          className="modal-backdrop"
          role="dialog"
          aria-modal="true"
          aria-label="批量粘贴敏感词表"
          onClick={() => setBulkModalOpen(false)}
        >
          <div className="modal-panel" onClick={(e) => e.stopPropagation()}>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
              <strong style={{ fontSize: 15.5 }}>批量粘贴项目敏感词表</strong>
              <button
                type="button"
                className="icon-btn"
                aria-label="关闭"
                onClick={() => setBulkModalOpen(false)}
              >
                <X size={16} />
              </button>
            </div>
            <p className="panel-card-desc" style={{ margin: 0 }}>
              每行一条实体，支持用英文逗号、中文逗号或 Tab 附带简称/别名（例如：
              <span className="mono">星海智造科技有限公司, 星海智造, 星海</span>
              ）。导入自动去重合并并支持 <span className="mono">Cmd/Ctrl+Z</span> 一键撤销。
            </p>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
              <span style={{ fontSize: 12.5, color: 'var(--text-2)', fontWeight: 600 }}>默认实体分类</span>
              <CustomSelect
                size="sm"
                minWidth={128}
                ariaLabel="批量导入默认实体分类"
                value={bulkCat}
                options={catSelectOptions}
                onChange={(v) => setBulkCat(v as EntityCategory)}
              />
            </div>
            <textarea
              className="input-field mono"
              rows={6}
              style={{ width: '100%', padding: '10px 12px', fontSize: 12.5, lineHeight: 1.65, resize: 'vertical' }}
              placeholder={'星海智造科技有限公司, 星海智造, 星海\n蓝鲸二期并购项目, 蓝鲸计划\n林若溪, 林总'}
              value={bulkDraft}
              onChange={(e) => setBulkDraft(e.target.value)}
            />
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
              <span style={{ fontSize: 12, color: 'var(--text-3)' }}>
                已解析 {parseBulkSensitiveTerms(bulkDraft, bulkCat).length} 条去重实体
              </span>
              <div style={{ display: 'flex', gap: 8 }}>
                <button
                  type="button"
                  className="btn btn-ghost btn-sm"
                  onClick={() => setBulkModalOpen(false)}
                >
                  取消
                </button>
                <button
                  type="button"
                  className="btn btn-primary btn-sm"
                  disabled={parseBulkSensitiveTerms(bulkDraft, bulkCat).length === 0}
                  onClick={() => {
                    const { addedCount, mergedCount } = onBulkImportEntities(bulkDraft, bulkCat);
                    setBulkDraft('');
                    setBulkModalOpen(false);
                    showNotice(
                      'ok',
                      `批量导入完成：新增 ${addedCount} 条实体${mergedCount > 0 ? `，合并别名 ${mergedCount} 条` : ''}（支持撤销）`
                    );
                  }}
                >
                  <Check size={13} />
                  确认批量导入
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {pendingMediaExport && (
        <div
          className="modal-backdrop"
          role="dialog"
          aria-modal="true"
          aria-label="隐蔽区人工复核提示"
          onClick={() => setPendingMediaExport(null)}
        >
          <div className="modal-panel" onClick={(e) => e.stopPropagation()}>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
              <strong style={{ fontSize: 15.5, display: 'inline-flex', alignItems: 'center', gap: 8 }}>
                <AlertTriangle size={17} color="var(--warn)" />
                导出前隐蔽区复核提示
              </strong>
              <button
                type="button"
                className="icon-btn"
                aria-label="关闭"
                onClick={() => setPendingMediaExport(null)}
              >
                <X size={16} />
              </button>
            </div>
            <p className="panel-card-desc" style={{ margin: 0, lineHeight: 1.7 }}>
              检测到待导出文档（{pendingMediaExport.affectedFiles.join('、')}）包含
              {pendingMediaExport.mediaCount > 0 ? ` ${pendingMediaExport.mediaCount} 张嵌入图片` : ''}
              {pendingMediaExport.chartCount > 0 ? ` ${pendingMediaExport.chartCount} 个图表` : ''}
              {pendingMediaExport.drawingCount > 0 ? ` ${pendingMediaExport.drawingCount} 个浮动形状/绘图` : ''}
              。
            </p>
            <p className="panel-card-desc" style={{ margin: 0, lineHeight: 1.7 }}>
              工具已自动脱敏并清洗正文、表格、页眉页脚、批注、修订删除记录与文档属性元数据，但
              <strong>无法自动改写图片像素或图表内的敏感文字</strong>
              。建议发给外部大模型前人工检查这些图片或图表。
            </p>
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                onClick={() => setPendingMediaExport(null)}
              >
                取消导出
              </button>
              <button
                type="button"
                className="btn btn-primary btn-sm"
                onClick={() => {
                  const mode = pendingMediaExport.mode;
                  setPendingMediaExport(null);
                  if (mode === 'batch') {
                    void executeBatchExportZip();
                  } else {
                    void executeDownloadFile();
                  }
                }}
              >
                <Download size={13} />
                已知晓，继续导出
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
