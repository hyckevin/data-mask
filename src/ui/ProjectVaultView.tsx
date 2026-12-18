import { useEffect, useRef, useState } from 'react';
import {
  ArrowDownToLine,
  BookmarkPlus,
  BookMarked,
  Check,
  Download,
  FileText,
  FolderPlus,
  Lock,
  Pencil,
  Plus,
  RotateCcw,
  ShieldAlert,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { trackExport } from '../core/analytics';
import { parseBulkSensitiveTerms } from '../core/bulkImport';
import { DEFAULT_ANTI_DRIFT_TEMPLATE } from '../core/masker';
import { exportEncryptedVault, importEncryptedVaultWithSnapshots } from '../core/storage';
import { CATEGORY_META } from '../core/types';
import type {
  EntityCategory,
  ExcelNumericSnapshot,
  ProjectWorkspace,
  ReusableGlossaryEntry,
} from '../core/types';
import { CustomSelect } from './CustomSelect';

interface ProjectVaultViewProps {
  projects: ProjectWorkspace[];
  activeProject: ProjectWorkspace;
  glossary: ReusableGlossaryEntry[];
  activeExcelSnapshots?: ExcelNumericSnapshot[];
  onSelectProject: (id: string) => void;
  onCreateProject: (name: string) => void;
  onRenameProject: (id: string, name: string) => void;
  onDeleteProject: (id: string) => void;
  onUpdateProject: (next: ProjectWorkspace) => void;
  onImportDecryptedProject: (
    project: ProjectWorkspace,
    excelSnapshots?: ExcelNumericSnapshot[]
  ) => void;
  onAddGlossaryEntry: (canonical: string, aliases: string[], category: EntityCategory) => void;
  onBulkImportGlossary: (
    rawText: string,
    defaultCategory: EntityCategory
  ) => { addedCount: number; mergedCount: number };
  onUpdateGlossaryEntry: (
    id: string,
    canonical: string,
    aliases: string[],
    category: EntityCategory
  ) => void;
  onRemoveGlossaryEntry: (id: string) => void;
  onPromoteProjectToGlossary: () => number;
  onApplyGlossaryToActiveProject: () => number;
  onImportGlossaryJson: (entries: ReusableGlossaryEntry[]) => void;
  onWipeAll: () => void;
}

const CATEGORIES: EntityCategory[] = ['org', 'person', 'proj', 'money', 'contact'];

export function ProjectVaultView({
  projects,
  activeProject,
  glossary,
  activeExcelSnapshots,
  onSelectProject,
  onCreateProject,
  onRenameProject,
  onDeleteProject,
  onUpdateProject,
  onImportDecryptedProject,
  onAddGlossaryEntry,
  onBulkImportGlossary,
  onUpdateGlossaryEntry,
  onRemoveGlossaryEntry,
  onPromoteProjectToGlossary,
  onApplyGlossaryToActiveProject,
  onImportGlossaryJson,
  onWipeAll,
}: ProjectVaultViewProps) {
  const [newProjName, setNewProjName] = useState('');
  const [renameVal, setRenameVal] = useState(activeProject.name);
  const [confirmDeleteProj, setConfirmDeleteProj] = useState(false);

  const [headerExpanded, setHeaderExpanded] = useState(false);
  const [headerDraft, setHeaderDraft] = useState(
    activeProject.antiDriftTemplate?.trim() || DEFAULT_ANTI_DRIFT_TEMPLATE
  );

  const [exportPass, setExportPass] = useState('');
  const [importPass, setImportPass] = useState('');
  const [pendingVaultJson, setPendingVaultJson] = useState<string | null>(null);
  const [pendingVaultFile, setPendingVaultFile] = useState('');
  const [confirmWipe, setConfirmWipe] = useState(false);

  const [glTerm, setGlTerm] = useState('');
  const [glAliases, setGlAliases] = useState('');
  const [glCat, setGlCat] = useState<EntityCategory>('org');
  const [glBulkOpen, setGlBulkOpen] = useState(false);
  const [glBulkText, setGlBulkText] = useState('');
  const [glBulkCat, setGlBulkCat] = useState<EntityCategory>('org');
  const [editingGlossaryId, setEditingGlossaryId] = useState<string | null>(null);
  const [editGlTerm, setEditGlTerm] = useState('');
  const [editGlAliases, setEditGlAliases] = useState('');
  const [editGlCat, setEditGlCat] = useState<EntityCategory>('org');

  const [notice, setNotice] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);

  const importFileRef = useRef<HTMLInputElement>(null);
  const glossaryImportRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    setRenameVal(activeProject.name);
    setConfirmDeleteProj(false);
    setHeaderDraft(activeProject.antiDriftTemplate?.trim() || DEFAULT_ANTI_DRIFT_TEMPLATE);
  }, [activeProject.id, activeProject.name, activeProject.antiDriftTemplate]);

  const handleExportVault = async () => {
    try {
      const snapCount = activeExcelSnapshots?.length || 0;
      const json = await exportEncryptedVault(activeProject, exportPass, activeExcelSnapshots);
      const blob = new Blob([json], { type: 'application/json;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      const safeBase =
        activeProject.name.replace(/[^\w\u4e00-\u9fa5-]/g, '_').replace(/^_+|_+$/g, '') ||
        'data-mask-project';
      a.download = `${safeBase}_加密备份.dmvault`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      setExportPass('');
      trackExport('dmvault');
      setNotice({
        kind: 'ok',
        text:
          snapCount > 0
            ? `已为项目「${activeProject.name}」导出密码加密备份（含 ${snapCount} 份本会话 Excel 精确快照）`
            : `已为项目「${activeProject.name}」导出密码加密备份`,
      });
    } catch (err) {
      setNotice({ kind: 'err', text: err instanceof Error ? err.message : '导出失败' });
    }
  };

  const handleImportVault = async () => {
    if (!pendingVaultJson) return;
    try {
      const { project: proj, excelSnapshots } = await importEncryptedVaultWithSnapshots(
        pendingVaultJson,
        importPass
      );
      onImportDecryptedProject(proj, excelSnapshots);
      setPendingVaultJson(null);
      setPendingVaultFile('');
      setImportPass('');
      setNotice({
        kind: 'ok',
        text:
          excelSnapshots.length > 0
            ? `已本地解密并恢复项目「${proj.name}」（共 ${proj.entities.length} 条映射 + ${excelSnapshots.length} 份 Excel 精确快照）`
            : `已本地解密并恢复项目「${proj.name}」（共 ${proj.entities.length} 条映射）`,
      });
    } catch (err) {
      setNotice({ kind: 'err', text: err instanceof Error ? err.message : '解密失败' });
    }
  };

  const handleExportGlossary = () => {
    const blob = new Blob([JSON.stringify(glossary, null, 2)], {
      type: 'application/json;charset=utf-8',
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `data-mask_常用词库_${glossary.length}条.json`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    setNotice({ kind: 'ok', text: `已导出 ${glossary.length} 条明文常用词库（JSON）` });
  };

  const startEditGlossary = (g: ReusableGlossaryEntry) => {
    setEditingGlossaryId(g.id);
    setEditGlTerm(g.canonical);
    setEditGlAliases(g.aliases.join(', '));
    setEditGlCat(g.category);
    requestAnimationFrame(() => {
      document
        .querySelector<HTMLElement>(`[data-glossary-editor="${g.id}"]`)
        ?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    });
  };

  const saveEditGlossary = (id: string) => {
    const clean = editGlTerm.trim();
    if (!clean) return;
    const aliasList = editGlAliases
      .split(/[,，、;；]/)
      .map((s) => s.trim())
      .filter((s) => s.length > 0 && s !== clean);
    onUpdateGlossaryEntry(id, clean, aliasList, editGlCat);
    setEditingGlossaryId(null);
    setNotice({ kind: 'ok', text: `已更新常用词「${clean}」` });
  };

  const catOptions = CATEGORIES.map((c) => ({
    value: c,
    label: CATEGORY_META[c].shortLabel,
    colorDot: CATEGORY_META[c].colorVar,
  }));

  const isCustomHeader = Boolean(activeProject.antiDriftTemplate?.trim());

  return (
    <div className="deck-chassis">
      <div className="deck-shadow-plate" aria-hidden="true" />
      <div className="deck-surface">
        <div className="vault-grid">
          {/* Left: Isolated Project Workspaces */}
          <div className="vault-sidebar">
            <div style={{ fontSize: 12.5, fontWeight: 600, color: 'var(--text-2)', padding: '2px 4px' }}>
              项目空间（{projects.length}）
            </div>

            {projects.map((p) => (
              <button
                key={p.id}
                type="button"
                className={`vault-proj-item ${p.id === activeProject.id ? 'active' : ''}`}
                onClick={() => onSelectProject(p.id)}
              >
                <span style={{ fontSize: 13.5, fontWeight: 500, color: 'var(--text)' }}>{p.name}</span>
                <span className="mono" style={{ fontSize: 11.5, color: 'var(--text-3)' }}>
                  {p.entities.length} 条实体 · 系数 ×{p.moneyScale.factor}
                </span>
              </button>
            ))}

            <form
              style={{ display: 'flex', gap: 6, marginTop: 8 }}
              onSubmit={(e) => {
                e.preventDefault();
                if (!newProjName.trim()) return;
                onCreateProject(newProjName.trim());
                setNewProjName('');
              }}
            >
              <input
                type="text"
                className="input-field input-sm"
                style={{ flex: 1, minWidth: 0 }}
                placeholder="新项目名称…"
                value={newProjName}
                onChange={(e) => setNewProjName(e.target.value)}
              />
              <button type="submit" className="btn btn-ghost btn-sm" title="新建隔离项目">
                <FolderPlus size={14} />
                新建
              </button>
            </form>
          </div>

          {/* Right: Clean 3-Zone Architecture (Current Project -> Global Glossary -> Danger Zone) */}
          <div className="vault-content">
            {notice && (
              <div className={`inline-feedback ${notice.kind === 'err' ? 'err' : ''}`}>
                {notice.kind === 'ok' && <Check size={14} />}
                <span>{notice.text}</span>
              </div>
            )}

            {/* Zone 1: Active Project Scope */}
            <div className="vault-section-label">一、当前项目配置与备份（项目间隔离）</div>

            <div className="vault-proj-header">
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', flex: 1 }}>
                <input
                  type="text"
                  className="input-field input-sm"
                  style={{ width: 220, fontWeight: 600 }}
                  aria-label="当前项目名称"
                  value={renameVal}
                  onChange={(e) => setRenameVal(e.target.value)}
                />
                <button
                  type="button"
                  className="btn btn-ghost btn-sm"
                  disabled={!renameVal.trim() || renameVal.trim() === activeProject.name}
                  onClick={() => {
                    onRenameProject(activeProject.id, renameVal.trim());
                    setNotice({ kind: 'ok', text: '项目名称已更新' });
                  }}
                >
                  保存名称
                </button>
                <span className="mono" style={{ fontSize: 12, color: 'var(--text-3)' }}>
                  {activeProject.entities.length} 条映射 · 金额系数 ×{activeProject.moneyScale.factor}
                </span>
              </div>

              {projects.length > 1 && (
                <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                  {!confirmDeleteProj ? (
                    <button
                      type="button"
                      className="btn btn-danger btn-sm"
                      onClick={() => setConfirmDeleteProj(true)}
                    >
                      <Trash2 size={13} />
                      删除此项目
                    </button>
                  ) : (
                    <>
                      <button
                        type="button"
                        className="btn btn-danger btn-sm"
                        onClick={() => {
                          onDeleteProject(activeProject.id);
                          setConfirmDeleteProj(false);
                          setNotice({ kind: 'ok', text: '已删除该项目空间' });
                        }}
                      >
                        确认删除
                      </button>
                      <button
                        type="button"
                        className="btn btn-subtle btn-sm"
                        onClick={() => setConfirmDeleteProj(false)}
                      >
                        取消
                      </button>
                    </>
                  )}
                </div>
              )}
            </div>

            {/* Card 1A: Encrypted Vault Backup (.dmvault) */}
            <div className="panel-card">
              <h3 className="panel-card-title">
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: 7 }}>
                  <Lock size={15} color="var(--trust)" />
                  本项目密码加密备份与跨设备恢复（.dmvault）
                </span>
                <span className="mono" style={{ fontSize: 11.5, color: 'var(--text-3)' }}>
                  本地密码保险箱
                </span>
              </h3>
              <p className="panel-card-desc">
                把「{activeProject.name}」的完整实体映射表与缩放系数用密码加密导出，换电脑时输入同一密码即可在本地解密恢复。
              </p>

              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
                <input
                  type="password"
                  className="input-field input-sm"
                  style={{ width: 220 }}
                  placeholder="设置导出加密密码（≥4位）"
                  value={exportPass}
                  onChange={(e) => setExportPass(e.target.value)}
                />
                <button
                  type="button"
                  className="btn btn-primary btn-sm"
                  disabled={exportPass.length < 4}
                  onClick={handleExportVault}
                >
                  <Download size={14} />
                  导出加密字典（.dmvault）
                </button>
              </div>

              <div
                style={{
                  borderTop: '1px solid var(--line-soft)',
                  paddingTop: 12,
                  display: 'flex',
                  gap: 8,
                  flexWrap: 'wrap',
                  alignItems: 'center',
                }}
              >
                <input
                  ref={importFileRef}
                  type="file"
                  accept=".dmvault,.json"
                  style={{ display: 'none' }}
                  onChange={async (e) => {
                    const f = e.target.files?.[0];
                    if (!f) return;
                    setPendingVaultJson(await f.text());
                    setPendingVaultFile(f.name);
                    e.target.value = '';
                  }}
                />
                <button
                  type="button"
                  className="btn btn-ghost btn-sm"
                  onClick={() => importFileRef.current?.click()}
                >
                  <Upload size={14} />
                  {pendingVaultFile ? `已选：${pendingVaultFile}` : '导入 .dmvault 加密备份'}
                </button>
                {pendingVaultJson && (
                  <>
                    <input
                      type="password"
                      className="input-field input-sm"
                      style={{ width: 180 }}
                      placeholder="输入解密密码"
                      value={importPass}
                      onChange={(e) => setImportPass(e.target.value)}
                    />
                    <button
                      type="button"
                      className="btn btn-accent btn-sm"
                      disabled={!importPass}
                      onClick={handleImportVault}
                    >
                      解密恢复项目
                    </button>
                  </>
                )}
              </div>
            </div>

            {/* Card 1B: Project Anti-Drift Instruction Header Template */}
            <div className="panel-card">
              <h3 className="panel-card-title">
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: 7 }}>
                  <FileText size={15} color="var(--accent)" />
                  本项目「大模型防呆指令头」模板
                </span>
                <span className="mono" style={{ fontSize: 11.5, color: isCustomHeader ? 'var(--accent)' : 'var(--text-3)' }}>
                  {isCustomHeader ? '已自定义' : '默认模板'}
                </span>
              </h3>
              <p className="panel-card-desc">
                复制脱敏稿时附在开头的一段嘱咐，告诉大模型不要删掉 <span className="mono">【】</span> 或改歪代号。支持 <span className="mono">{'{{代号清单}}'}</span> 与 <span className="mono">{'{{金额说明}}'}</span> 两个自动变量。
              </p>

              {!headerExpanded ? (
                <div>
                  <button
                    type="button"
                    className="btn btn-ghost btn-sm"
                    onClick={() => setHeaderExpanded(true)}
                  >
                    <Pencil size={13} />
                    查看 / 自定义指令头模板
                  </button>
                </div>
              ) : (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                  <textarea
                    className="input-field mono"
                    rows={4}
                    style={{ width: '100%', padding: '9px 12px', fontSize: 12, lineHeight: 1.6, resize: 'vertical' }}
                    value={headerDraft}
                    onChange={(e) => setHeaderDraft(e.target.value)}
                  />
                  <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                    <button
                      type="button"
                      className="btn btn-primary btn-sm"
                      onClick={() => {
                        const clean = headerDraft.trim();
                        const isDef = !clean || clean === DEFAULT_ANTI_DRIFT_TEMPLATE;
                        onUpdateProject({
                          ...activeProject,
                          antiDriftTemplate: isDef ? undefined : clean,
                        });
                        setHeaderExpanded(false);
                        setNotice({
                          kind: 'ok',
                          text: isDef ? '已恢复默认防呆指令头模板' : '已保存本项目自定义防呆指令头',
                        });
                      }}
                    >
                      <Check size={13} />
                      保存模板
                    </button>
                    <button
                      type="button"
                      className="btn btn-ghost btn-sm"
                      onClick={() => setHeaderDraft(DEFAULT_ANTI_DRIFT_TEMPLATE)}
                    >
                      <RotateCcw size={12} />
                      恢复默认
                    </button>
                    <button
                      type="button"
                      className="btn btn-subtle btn-sm"
                      onClick={() => {
                        setHeaderDraft(activeProject.antiDriftTemplate?.trim() || DEFAULT_ANTI_DRIFT_TEMPLATE);
                        setHeaderExpanded(false);
                      }}
                    >
                      收起
                    </button>
                  </div>
                </div>
              )}
            </div>

            {/* Zone 2: Global Reusable Glossary */}
            <div className="vault-section-label">二、全局常用词库（跨项目复用别名规则）</div>

            <div className="panel-card">
              <h3 className="panel-card-title">
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: 7 }}>
                  <BookMarked size={15} color="var(--accent)" />
                  常用公司 / 人员名单与别名沉淀
                </span>
                <span className="mono" style={{ fontSize: 12, color: 'var(--text-3)' }}>
                  {glossary.length} 条沉淀词条
                </span>
              </h3>
              <p className="panel-card-desc">
                沉淀本公司、常合作客户与高管简称；导入到任意新项目时自动复用别名规则，并为新项目重新分配独立编号，既省力又不串项目。
              </p>

              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                <button
                  type="button"
                  className="btn btn-primary btn-sm"
                  disabled={glossary.length === 0}
                  onClick={() => {
                    const added = onApplyGlossaryToActiveProject();
                    setNotice({
                      kind: 'ok',
                      text:
                        added > 0
                          ? `已从常用词库向「${activeProject.name}」导入 ${added} 条实体（已分配独立代号）`
                          : `「${activeProject.name}」已包含常用词库全部词条，已同步合并别名`,
                    });
                  }}
                >
                  <ArrowDownToLine size={14} />
                  一键导入到当前项目
                </button>
                <button
                  type="button"
                  className="btn btn-ghost btn-sm"
                  disabled={activeProject.entities.length === 0}
                  onClick={() => {
                    const count = onPromoteProjectToGlossary();
                    setNotice({
                      kind: 'ok',
                      text: `已将「${activeProject.name}」的 ${count} 条实体与别名沉淀到全局常用词库`,
                    });
                  }}
                >
                  <BookmarkPlus size={14} />
                  沉淀当前项目实体到词库
                </button>
                <button
                  type="button"
                  className="btn btn-ghost btn-sm"
                  disabled={glossary.length === 0}
                  title="明文导出常用词条列表（仅含名称与别名，不含项目代号映射）"
                  onClick={handleExportGlossary}
                >
                  <Download size={13} />
                  导出明文词库 (.json)
                </button>
                <input
                  ref={glossaryImportRef}
                  type="file"
                  accept=".json"
                  style={{ display: 'none' }}
                  onChange={async (e) => {
                    const f = e.target.files?.[0];
                    if (!f) return;
                    try {
                      const arr = JSON.parse(await f.text()) as ReusableGlossaryEntry[];
                      if (!Array.isArray(arr)) throw new Error('格式无效');
                      onImportGlossaryJson(arr);
                      setNotice({ kind: 'ok', text: `已导入 ${arr.length} 条词库记录` });
                    } catch {
                      setNotice({ kind: 'err', text: '词库 JSON 格式无效，请检查文件' });
                    }
                    e.target.value = '';
                  }}
                />
                <button
                  type="button"
                  className="btn btn-ghost btn-sm"
                  onClick={() => glossaryImportRef.current?.click()}
                >
                  <Upload size={13} />
                  导入 JSON
                </button>
                <button
                  type="button"
                  className="btn btn-ghost btn-sm"
                  onClick={() => setGlBulkOpen((v) => !v)}
                >
                  <FileText size={13} />
                  {glBulkOpen ? '收起批量粘贴' : '批量粘贴词表'}
                </button>
              </div>

              {glBulkOpen && (
                <div
                  style={{
                    display: 'flex',
                    flexDirection: 'column',
                    gap: 8,
                    padding: '10px 12px',
                    borderRadius: 'var(--radius-sm)',
                    background: 'var(--bg-recess)',
                    border: '1px solid var(--line-soft)',
                  }}
                >
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
                    <span style={{ fontSize: 12.5, color: 'var(--text-2)' }}>
                      每行一条，支持用逗号、中文逗号或 Tab 分隔全称与简称（例如：星海智造科技有限公司, 星海智造, 星海）
                    </span>
                    <CustomSelect
                      size="sm"
                      minWidth={96}
                      maxWidth={112}
                      ariaLabel="批量词条默认类别"
                      value={glBulkCat}
                      options={catOptions}
                      onChange={(v) => setGlBulkCat(v as EntityCategory)}
                    />
                  </div>
                  <textarea
                    className="input-field mono"
                    rows={4}
                    style={{ width: '100%', padding: '8px 10px', fontSize: 12.5, lineHeight: 1.6, resize: 'vertical' }}
                    placeholder={'星海智造科技有限公司, 星海智造, 星海\n北极星新能源基金, 北极星基金'}
                    value={glBulkText}
                    onChange={(e) => setGlBulkText(e.target.value)}
                  />
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                    <span style={{ fontSize: 12, color: 'var(--text-3)' }}>
                      预计解析 {parseBulkSensitiveTerms(glBulkText, glBulkCat).length} 条去重词条
                    </span>
                    <div style={{ display: 'flex', gap: 8 }}>
                      <button
                        type="button"
                        className="btn btn-subtle btn-sm"
                        onClick={() => setGlBulkOpen(false)}
                      >
                        取消
                      </button>
                      <button
                        type="button"
                        className="btn btn-primary btn-sm"
                        disabled={parseBulkSensitiveTerms(glBulkText, glBulkCat).length === 0}
                        onClick={() => {
                          const { addedCount, mergedCount } = onBulkImportGlossary(glBulkText, glBulkCat);
                          setGlBulkText('');
                          setGlBulkOpen(false);
                          setNotice({
                            kind: 'ok',
                            text: `批量导入完成：新增 ${addedCount} 条词条${mergedCount > 0 ? `，合并别名 ${mergedCount} 条` : ''}`,
                          });
                        }}
                      >
                        <Check size={13} />
                        确认批量加入词库
                      </button>
                    </div>
                  </div>
                </div>
              )}

              {/* Add Glossary Form */}
              <form
                style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}
                onSubmit={(e) => {
                  e.preventDefault();
                  if (!glTerm.trim()) return;
                  const aliasList = glAliases
                    .split(/[,，、;；]/)
                    .map((s) => s.trim())
                    .filter((s) => s.length > 0 && s !== glTerm.trim());
                  onAddGlossaryEntry(glTerm.trim(), aliasList, glCat);
                  setNotice({ kind: 'ok', text: `已将「${glTerm.trim()}」加入全局可复用词库` });
                  setGlTerm('');
                  setGlAliases('');
                }}
              >
                <input
                  type="text"
                  className="input-field input-sm"
                  style={{ width: 200 }}
                  placeholder="标准全称（如：星海智造科技有限公司）"
                  value={glTerm}
                  onChange={(e) => setGlTerm(e.target.value)}
                />
                <input
                  type="text"
                  className="input-field input-sm"
                  style={{ flex: 1, minWidth: 160 }}
                  placeholder="简称/别名，逗号分隔（如：星海智造, 星海）"
                  value={glAliases}
                  onChange={(e) => setGlAliases(e.target.value)}
                />
                <CustomSelect
                  size="sm"
                  minWidth={96}
                  maxWidth={112}
                  ariaLabel="词条类别"
                  value={glCat}
                  options={catOptions}
                  onChange={(v) => setGlCat(v as EntityCategory)}
                />
                <button type="submit" className="btn btn-ghost btn-sm">
                  <Plus size={14} />
                  加入词库
                </button>
              </form>

              {glossary.length > 0 && (
                <div className="glossary-chip-grid">
                  {glossary.map((g) => {
                    if (editingGlossaryId === g.id) {
                      return (
                        <div
                          key={g.id}
                          data-glossary-editor={g.id}
                          className="entity-inline-editor"
                          style={{ width: '100%', marginTop: 0 }}
                        >
                          <div className="entity-editor-row">
                            <input
                              type="text"
                              className="input-field input-sm"
                              style={{ width: 180 }}
                              autoFocus
                              value={editGlTerm}
                              onChange={(e) => setEditGlTerm(e.target.value)}
                              placeholder="标准全称"
                            />
                            <input
                              type="text"
                              className="input-field input-sm"
                              style={{ flex: 1, minWidth: 140 }}
                              value={editGlAliases}
                              onChange={(e) => setEditGlAliases(e.target.value)}
                              placeholder="别名，逗号分隔"
                            />
                            <CustomSelect
                              size="sm"
                              minWidth={88}
                              maxWidth={102}
                              ariaLabel="修改词条类别"
                              value={editGlCat}
                              options={catOptions}
                              onChange={(v) => setEditGlCat(v as EntityCategory)}
                            />
                            <button
                              type="button"
                              className="btn btn-primary btn-sm"
                              onClick={() => saveEditGlossary(g.id)}
                            >
                              <Check size={12} />
                              保存
                            </button>
                            <button
                              type="button"
                              className="btn btn-subtle btn-sm"
                              onClick={() => setEditingGlossaryId(null)}
                            >
                              取消
                            </button>
                          </div>
                        </div>
                      );
                    }
                    return (
                      <div key={g.id} className="glossary-item">
                        <span
                          style={{
                            width: 7,
                            height: 7,
                            borderRadius: '50%',
                            background: CATEGORY_META[g.category].colorVar,
                          }}
                        />
                        <span style={{ fontWeight: 500, color: 'var(--text)' }}>{g.canonical}</span>
                        {g.aliases.length > 0 && (
                          <span style={{ fontSize: 11.5, color: 'var(--text-3)' }}>
                            ({g.aliases.join(' / ')})
                          </span>
                        )}
                        <button
                          type="button"
                          className="doc-queue-close"
                          title={`编辑 ${g.canonical}`}
                          aria-label={`编辑 ${g.canonical}`}
                          onClick={() => startEditGlossary(g)}
                        >
                          <Pencil size={11} />
                        </button>
                        <button
                          type="button"
                          className="doc-queue-close"
                          title={`移除 ${g.canonical}`}
                          aria-label={`移除 ${g.canonical}`}
                          onClick={() => onRemoveGlossaryEntry(g.id)}
                        >
                          <X size={12} />
                        </button>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Zone 3: Danger Zone */}
            <div className="vault-section-label">三、危险操作区</div>

            <div className="panel-card" style={{ borderColor: 'rgba(218, 142, 142, 0.28)' }}>
              <h3 className="panel-card-title">
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: 7, color: 'var(--danger)' }}>
                  <ShieldAlert size={15} />
                  一键彻底清空本机字典
                </span>
              </h3>
              <p className="panel-card-desc">
                立即销毁当前浏览器中保存的所有项目空间、映射表与全局常用词库（不可恢复；本地 AI 模型缓存请在右上角「本地中文 AI」高级选项中单独清理）。
              </p>
              <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                {!confirmWipe ? (
                  <button
                    type="button"
                    className="btn btn-danger btn-sm"
                    onClick={() => setConfirmWipe(true)}
                  >
                    <Trash2 size={14} />
                    清空本机全部数据
                  </button>
                ) : (
                  <>
                    <button
                      type="button"
                      className="btn btn-danger btn-sm"
                      onClick={() => {
                        onWipeAll();
                        setConfirmWipe(false);
                        setNotice({ kind: 'ok', text: '已彻底清空本机全部项目与词库记录' });
                      }}
                    >
                      确认永久清空
                    </button>
                    <button
                      type="button"
                      className="btn btn-ghost btn-sm"
                      onClick={() => setConfirmWipe(false)}
                    >
                      取消
                    </button>
                  </>
                )}
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
