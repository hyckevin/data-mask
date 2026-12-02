import { useEffect, useRef, useState } from 'react';
import {
  ArrowDownToLine,
  BookmarkPlus,
  BookMarked,
  Check,
  Cpu,
  Download,
  FolderPlus,
  Lock,
  Plus,
  ShieldAlert,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { exportEncryptedVault, importEncryptedVault } from '../core/storage';
import { CATEGORY_META } from '../core/types';
import type {
  AiEngineState,
  EntityCategory,
  ProjectWorkspace,
  ReusableGlossaryEntry,
} from '../core/types';
import { CustomSelect } from './CustomSelect';

interface ProjectVaultViewProps {
  projects: ProjectWorkspace[];
  activeProject: ProjectWorkspace;
  glossary: ReusableGlossaryEntry[];
  aiState: AiEngineState;
  onSelectProject: (id: string) => void;
  onCreateProject: (name: string) => void;
  onRenameProject: (id: string, name: string) => void;
  onDeleteProject: (id: string) => void;
  onImportDecryptedProject: (project: ProjectWorkspace) => void;
  onAddGlossaryEntry: (canonical: string, aliases: string[], category: EntityCategory) => void;
  onRemoveGlossaryEntry: (id: string) => void;
  onPromoteProjectToGlossary: () => number;
  onApplyGlossaryToActiveProject: () => number;
  onImportGlossaryJson: (entries: ReusableGlossaryEntry[]) => void;
  onWipeAll: () => void;
  onOpenAiPanel: () => void;
}

const CATEGORIES: EntityCategory[] = ['org', 'person', 'proj', 'money', 'contact'];

export function ProjectVaultView({
  projects,
  activeProject,
  glossary,
  aiState,
  onSelectProject,
  onCreateProject,
  onRenameProject,
  onDeleteProject,
  onImportDecryptedProject,
  onAddGlossaryEntry,
  onRemoveGlossaryEntry,
  onPromoteProjectToGlossary,
  onApplyGlossaryToActiveProject,
  onImportGlossaryJson,
  onWipeAll,
  onOpenAiPanel,
}: ProjectVaultViewProps) {
  const [newProjName, setNewProjName] = useState('');
  const [renameVal, setRenameVal] = useState(activeProject.name);

  useEffect(() => {
    setRenameVal(activeProject.name);
  }, [activeProject.id, activeProject.name]);
  const [exportPass, setExportPass] = useState('');
  const [importPass, setImportPass] = useState('');
  const [pendingVaultJson, setPendingVaultJson] = useState<string | null>(null);
  const [pendingVaultFile, setPendingVaultFile] = useState('');
  const [confirmWipe, setConfirmWipe] = useState(false);
  const [glTerm, setGlTerm] = useState('');
  const [glAliases, setGlAliases] = useState('');
  const [glCat, setGlCat] = useState<EntityCategory>('org');
  const [notice, setNotice] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);

  const importFileRef = useRef<HTMLInputElement>(null);
  const glossaryImportRef = useRef<HTMLInputElement>(null);

  const handleExportVault = async () => {
    try {
      const json = await exportEncryptedVault(activeProject, exportPass);
      const blob = new Blob([json], { type: 'application/json;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      const safeBase = activeProject.name.replace(/[^\w\u4e00-\u9fa5-]/g, '_').replace(/^_+|_+$/g, '') || 'data-mask-project';
      a.download = `${safeBase}_加密备份.dmvault`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      setExportPass('');
      setNotice({ kind: 'ok', text: `已用 AES-256-GCM 加密导出项目「${activeProject.name}」` });
    } catch (err) {
      setNotice({ kind: 'err', text: err instanceof Error ? err.message : '导出失败' });
    }
  };

  const handleImportVault = async () => {
    if (!pendingVaultJson) return;
    try {
      const proj = await importEncryptedVault(pendingVaultJson, importPass);
      onImportDecryptedProject(proj);
      setPendingVaultJson(null);
      setPendingVaultFile('');
      setImportPass('');
      setNotice({ kind: 'ok', text: `已本地解密并恢复项目「${proj.name}」（共 ${proj.entities.length} 条映射）` });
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
    setNotice({ kind: 'ok', text: `已导出 ${glossary.length} 条可复用词库（JSON）` });
  };

  const catOptions = CATEGORIES.map((c) => ({
    value: c,
    label: CATEGORY_META[c].shortLabel,
    colorDot: CATEGORY_META[c].colorVar,
  }));

  return (
    <div className="deck-chassis">
      <div className="deck-shadow-plate" aria-hidden="true" />
      <div className="deck-surface">
        <div className="vault-grid">
          {/* Left: Project Workspace List */}
          <div className="vault-sidebar">
            <div style={{ fontSize: 12.5, fontWeight: 600, color: 'var(--text-2)', padding: '2px 4px' }}>
              项目工作空间（{projects.length}）
            </div>

            {projects.map((p) => (
              <button
                key={p.id}
                type="button"
                className={`vault-proj-item ${p.id === activeProject.id ? 'active' : ''}`}
                onClick={() => {
                  onSelectProject(p.id);
                  setRenameVal(p.name);
                }}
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
                setRenameVal(newProjName.trim());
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

          {/* Right: Two-Tier Dictionary & Security Cards */}
          <div className="vault-content">
            {notice && (
              <div className={`inline-feedback ${notice.kind === 'err' ? 'err' : ''}`}>
                {notice.kind === 'ok' && <Check size={14} />}
                <span>{notice.text}</span>
              </div>
            )}

            {/* Card 1: Global Reusable Glossary (Tier 2) */}
            <div className="panel-card">
              <h3 className="panel-card-title">
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: 7 }}>
                  <BookMarked size={16} color="var(--accent)" />
                  全局可复用词库（跨项目复用别名规则）
                </span>
                <span className="mono" style={{ fontSize: 12, color: 'var(--text-3)' }}>
                  {glossary.length} 条沉淀词条
                </span>
              </h3>
              <p className="panel-card-desc">
                把本公司、常合作客户、高管名单及简称别名沉淀在这里。导入到任意新项目时，自动复用全部别名归并规则，同时为新项目重新分配独立隔离的【公司A】编号，既省力又不串项目。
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
                          ? `已从常用词库向「${activeProject.name}」导入 ${added} 条实体（已自动分配本项目独立代号）`
                          : `「${activeProject.name}」已包含常用词库中的全部词条，已同步合并别名`,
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
                  将当前项目实体沉淀到词库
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
              </div>

              {/* Add Glossary Form */}
              <form
                style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}
                onSubmit={(e) => {
                  e.preventDefault();
                  if (!glTerm.trim()) return;
                  const aliasList = glAliases
                    .split(/[,，、]/)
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
                  {glossary.map((g) => (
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
                        aria-label={`移除 ${g.canonical}`}
                        onClick={() => onRemoveGlossaryEntry(g.id)}
                      >
                        <X size={12} />
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* Card 2: Current Project Settings (Tier 1) */}
            <div className="panel-card">
              <h3 className="panel-card-title">
                <span>当前项目隔离配置</span>
                <span className="mono" style={{ fontSize: 11.5, color: 'var(--text-3)' }}>
                  IndexedDB 本地持久存储
                </span>
              </h3>
              <p className="panel-card-desc">
                同一项目队列下的多份 Word、Excel、PDF 与对话共用同一套实体编号与等比系数；不同项目之间完全隔离。
              </p>
              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
                <input
                  type="text"
                  className="input-field input-sm"
                  style={{ width: 260 }}
                  value={renameVal}
                  onChange={(e) => setRenameVal(e.target.value)}
                />
                <button
                  type="button"
                  className="btn btn-ghost btn-sm"
                  onClick={() => {
                    if (!renameVal.trim()) return;
                    onRenameProject(activeProject.id, renameVal.trim());
                    setNotice({ kind: 'ok', text: '项目名称已更新' });
                  }}
                >
                  保存名称
                </button>
                {projects.length > 1 && (
                  <button
                    type="button"
                    className="btn btn-danger btn-sm"
                    onClick={() => onDeleteProject(activeProject.id)}
                  >
                    <Trash2 size={13} />
                    删除此项目
                  </button>
                )}
              </div>
            </div>

            {/* Card 3: Local AI Engine */}
            <div className="panel-card">
              <h3 className="panel-card-title">
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: 7 }}>
                  <Cpu size={15} color="var(--accent)" />
                  浏览器本地中文 AI 增强
                </span>
                <span
                  className="mono"
                  style={{
                    fontSize: 11.5,
                    color: aiState.verified ? 'var(--trust)' : 'var(--accent)',
                  }}
                >
                  {aiState.verified ? '已校验 · 断网可用' : '尚未开启'}
                </span>
              </h3>
              <p className="panel-card-desc">{aiState.message}</p>
              <div>
                <button type="button" className="btn btn-ghost btn-sm" onClick={onOpenAiPanel}>
                  查看状态 / 一键开启
                </button>
              </div>
            </div>

            {/* Card 4: Encrypted Vault Export & Import */}
            <div className="panel-card">
              <h3 className="panel-card-title">
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: 7 }}>
                  <Lock size={15} color="var(--trust)" />
                  密码加密备份与跨设备恢复（.dmvault）
                </span>
                <span className="mono" style={{ fontSize: 11.5, color: 'var(--text-3)' }}>
                  PBKDF2 + AES-256-GCM
                </span>
              </h3>
              <p className="panel-card-desc">
                使用浏览器原生加密把当前项目映射表导出为密文文件，换电脑时用同一密码在本地解密恢复。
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
                  导出加密字典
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
                  {pendingVaultFile ? `已选：${pendingVaultFile}` : '选择 .dmvault 加密备份'}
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

            {/* Card 5: Zero-Trace Local Wipe */}
            <div className="panel-card" style={{ borderColor: 'rgba(218, 142, 142, 0.28)' }}>
              <h3 className="panel-card-title">
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: 7, color: 'var(--danger)' }}>
                  <ShieldAlert size={15} />
                  一键彻底清空本机字典
                </span>
              </h3>
              <p className="panel-card-desc">
                立即销毁当前浏览器中保存的所有项目空间、映射表与全局常用词库（不可恢复）。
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
