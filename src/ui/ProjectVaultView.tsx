import { useRef, useState } from 'react';
import {
  Check,
  Cpu,
  Download,
  FolderPlus,
  Lock,
  ShieldAlert,
  Trash2,
  Upload,
} from 'lucide-react';
import { exportEncryptedVault, importEncryptedVault } from '../core/storage';
import type { AiEngineState, ProjectWorkspace } from '../core/types';

interface ProjectVaultViewProps {
  projects: ProjectWorkspace[];
  activeProject: ProjectWorkspace;
  aiState: AiEngineState;
  onSelectProject: (id: string) => void;
  onCreateProject: (name: string) => void;
  onRenameProject: (id: string, name: string) => void;
  onDeleteProject: (id: string) => void;
  onImportDecryptedProject: (project: ProjectWorkspace) => void;
  onWipeAll: () => void;
  onOpenAiPanel: () => void;
}

export function ProjectVaultView({
  projects,
  activeProject,
  aiState,
  onSelectProject,
  onCreateProject,
  onRenameProject,
  onDeleteProject,
  onImportDecryptedProject,
  onWipeAll,
  onOpenAiPanel,
}: ProjectVaultViewProps) {
  const [newProjName, setNewProjName] = useState('');
  const [renameVal, setRenameVal] = useState(activeProject.name);
  const [exportPass, setExportPass] = useState('');
  const [importPass, setImportPass] = useState('');
  const [pendingVaultJson, setPendingVaultJson] = useState<string | null>(null);
  const [pendingVaultFile, setPendingVaultFile] = useState('');
  const [confirmWipe, setConfirmWipe] = useState(false);
  const [notice, setNotice] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);
  const importFileRef = useRef<HTMLInputElement>(null);

  const handleExportVault = async () => {
    try {
      const json = await exportEncryptedVault(activeProject, exportPass);
      const blob = new Blob([json], { type: 'application/json;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `${activeProject.name.replace(/[^\w\u4e00-\u9fa5-]/g, '_')}.dmvault`;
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

  return (
    <div className="deck-chassis">
      <div className="deck-shadow-plate" aria-hidden="true" />
      <div className="deck-surface">
        <div className="vault-grid">
          {/* Left: Project Workspace List */}
          <div className="vault-sidebar">
            <div style={{ fontSize: 12, fontWeight: 600, color: 'var(--text-2)', padding: '2px 4px' }}>
              本地项目空间（{projects.length}）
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
                <span style={{ fontSize: 13, fontWeight: 500, color: 'var(--text)' }}>{p.name}</span>
                <span className="mono" style={{ fontSize: 11, color: 'var(--text-3)' }}>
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
                className="input-field"
                style={{ flex: 1, minWidth: 0, fontSize: 12.5 }}
                placeholder="新项目名称…"
                value={newProjName}
                onChange={(e) => setNewProjName(e.target.value)}
              />
              <button type="submit" className="btn btn-ghost btn-sm" title="新建隔离项目">
                <FolderPlus size={13} />
              </button>
            </form>
          </div>

          {/* Right: Vault Management Cards */}
          <div className="vault-content">
            {notice && (
              <div className={`inline-feedback ${notice.kind === 'err' ? 'err' : ''}`}>
                {notice.kind === 'ok' && <Check size={14} />}
                <span>{notice.text}</span>
              </div>
            )}

            {/* Card 1: Current Project Settings */}
            <div className="panel-card">
              <h3 className="panel-card-title">
                <span>当前项目隔离配置</span>
                <span className="mono" style={{ fontSize: 11.5, color: 'var(--text-3)' }}>
                  IndexedDB 本地持久存储
                </span>
              </h3>
              <p className="panel-card-desc">
                同一项目下的 Word、Excel、PDF 与多轮对话共享同一套实体编号与等比缩放系数，换项目自动完全隔离。
              </p>
              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
                <input
                  type="text"
                  className="input-field"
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
                    <Trash2 size={12} />
                    删除此项目
                  </button>
                )}
              </div>
            </div>

            {/* Card 2: Local AI Engine */}
            <div className="panel-card">
              <h3 className="panel-card-title">
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: 7 }}>
                  <Cpu size={15} color="var(--accent)" />
                  浏览器本地中文 AI 模型
                </span>
                <span className="mono" style={{ fontSize: 11.5, color: aiState.status === 'ready' ? 'var(--trust)' : 'var(--accent)' }}>
                  {aiState.status === 'ready' ? `${aiState.device.toUpperCase()} · 就绪` : '未加载'}
                </span>
              </h3>
              <p className="panel-card-desc">{aiState.message}</p>
              <div>
                <button type="button" className="btn btn-ghost btn-sm" onClick={onOpenAiPanel}>
                  打开模型缓存与镜像设置
                </button>
              </div>
            </div>

            {/* Card 3: Encrypted Vault Export & Import */}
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
                使用浏览器原生 Web Crypto 加密本项目映射字典，换电脑时用同一密码本地解密恢复，全程不经过服务器。
              </p>

              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
                <input
                  type="password"
                  className="input-field"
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
                  <Download size={13} />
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
                  <Upload size={13} />
                  {pendingVaultFile ? `已选：${pendingVaultFile}` : '选择 .dmvault 加密备份'}
                </button>
                {pendingVaultJson && (
                  <>
                    <input
                      type="password"
                      className="input-field"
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

            {/* Card 4: Zero-Trace Local Wipe */}
            <div className="panel-card" style={{ borderColor: 'rgba(212, 102, 102, 0.25)' }}>
              <h3 className="panel-card-title">
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: 7, color: 'var(--danger)' }}>
                  <ShieldAlert size={15} />
                  一键彻底清空本机字典
                </span>
              </h3>
              <p className="panel-card-desc">
                立即销毁当前浏览器中保存的所有项目空间与实体映射记录（不可恢复，请先按需导出加密备份）。
              </p>
              <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                {!confirmWipe ? (
                  <button
                    type="button"
                    className="btn btn-danger btn-sm"
                    onClick={() => setConfirmWipe(true)}
                  >
                    <Trash2 size={13} />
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
                        setNotice({ kind: 'ok', text: '已彻底清空本机全部项目与映射记录' });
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
