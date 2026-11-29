import { useEffect, useMemo, useState } from 'react';
import { Cpu } from 'lucide-react';
import { localAiEngine } from '../core/aiEngine';
import {
  createDemoWorkspace,
  DEMO_DOCUMENT_FILENAME,
  DEMO_DOCUMENT_TEXT,
  DEMO_LLM_REPLY,
} from '../core/demoData';
import { detectLayer1, resolveOverlaps } from '../core/detector';
import { syncDetectionsToEntities } from '../core/masker';
import { analyzeRestore } from '../core/restorer';
import {
  createEmptyProject,
  deleteProject,
  loadAllProjects,
  saveProject,
  wipeAllLocalVaultData,
} from '../core/storage';
import type {
  AiEngineState,
  EntityCategory,
  ParsedDocument,
  ProjectWorkspace,
} from '../core/types';
import { AiModelPanel } from './AiModelPanel';
import { BrandIcon } from './BrandIcon';
import { MaskWorkbench } from './MaskWorkbench';
import { ProjectVaultView } from './ProjectVaultView';
import { RestoreWorkbench } from './RestoreWorkbench';

type MainTab = 'mask' | 'restore' | 'vault';

export function App() {
  const isDemoBoot = useMemo(() => {
    if (typeof window === 'undefined') return false;
    return new URLSearchParams(window.location.search).get('demo') === '1';
  }, []);

  const [projects, setProjects] = useState<ProjectWorkspace[]>(() => [
    isDemoBoot ? createDemoWorkspace() : createEmptyProject('默认工作空间'),
  ]);
  const [activeProjectId, setActiveProjectId] = useState<string>(() => projects[0].id);
  const [activeTab, setActiveTab] = useState<MainTab>('mask');
  const [doc, setDoc] = useState<ParsedDocument | null>(() =>
    isDemoBoot
      ? {
          id: 'doc_demo_boot',
          fileName: DEMO_DOCUMENT_FILENAME,
          kind: 'text',
          plainText: DEMO_DOCUMENT_TEXT,
          createdAt: Date.now(),
        }
      : null
  );
  const [llmText, setLlmText] = useState<string>(() => (isDemoBoot ? DEMO_LLM_REPLY : ''));
  const [isOnline, setIsOnline] = useState<boolean>(() =>
    typeof navigator !== 'undefined' ? navigator.onLine : true
  );
  const [aiState, setAiState] = useState<AiEngineState>(() => localAiEngine.getState());
  const [aiPanelOpen, setAiPanelOpen] = useState(false);

  // Hydrate persisted projects from local IndexedDB (skip overwriting demo mode)
  useEffect(() => {
    if (isDemoBoot) return;
    let mounted = true;
    loadAllProjects().then((stored) => {
      if (!mounted) return;
      if (stored.length > 0) {
        setProjects(stored);
        setActiveProjectId(stored[0].id);
      } else {
        const initProj = createEmptyProject('默认工作空间');
        setProjects([initProj]);
        setActiveProjectId(initProj.id);
        saveProject(initProj).catch(() => {});
      }
    });
    return () => {
      mounted = false;
    };
  }, [isDemoBoot]);

  // Subscribe to browser online/offline state for transparent offline verification
  useEffect(() => {
    const onOnline = () => setIsOnline(true);
    const onOffline = () => setIsOnline(false);
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    };
  }, []);

  // Subscribe to local browser AI engine state
  useEffect(() => localAiEngine.subscribe(setAiState), []);

  const activeProject = useMemo(
    () => projects.find((p) => p.id === activeProjectId) || projects[0],
    [projects, activeProjectId]
  );

  const pendingFuzzyCount = useMemo(() => {
    if (!llmText.trim() || !activeProject) return 0;
    return analyzeRestore(llmText, activeProject.entities, activeProject.moneyScale).fuzzyCount;
  }, [llmText, activeProject]);

  const updateActiveProject = (next: ProjectWorkspace) => {
    setProjects((prev) => prev.map((p) => (p.id === next.id ? next : p)));
    if (!isDemoBoot) {
      saveProject(next).catch(() => {});
    }
  };

  const runLayer1OnText = (plainText: string, proj: ProjectWorkspace): ProjectWorkspace => {
    const dets = detectLayer1(plainText, proj.entities, proj.customRules);
    const mergedEntities = syncDetectionsToEntities(dets, proj.entities);
    return { ...proj, entities: mergedEntities };
  };

  const handleLoadDocument = (parsed: ParsedDocument) => {
    setDoc(parsed);
    const nextProj = runLayer1OnText(parsed.plainText, activeProject);
    const historyItem = {
      id: parsed.id,
      fileName: parsed.fileName,
      kind: parsed.kind,
      entityCount: nextProj.entities.length,
      updatedAt: Date.now(),
    };
    updateActiveProject({
      ...nextProj,
      docHistory: [historyItem, ...nextProj.docHistory.slice(0, 19)],
    });
  };

  const handleChangeText = (nextText: string) => {
    const nextDoc: ParsedDocument = doc
      ? { ...doc, plainText: nextText }
      : {
          id: `doc_text_${Date.now().toString(36)}`,
          fileName: '粘贴文本.txt',
          kind: 'text',
          plainText: nextText,
          createdAt: Date.now(),
        };
    setDoc(nextDoc);
    if (nextText.trim().length > 0) {
      const nextProj = runLayer1OnText(nextText, activeProject);
      updateActiveProject(nextProj);
    }
  };

  const handleAddManualEntity = (term: string, category: EntityCategory) => {
    const nextEntities = syncDetectionsToEntities(
      [
        {
          start: 0,
          end: term.length,
          text: term,
          category,
          source: 'manual',
          confidence: 1,
        },
      ],
      activeProject.entities
    );
    updateActiveProject({ ...activeProject, entities: nextEntities });
  };

  const handleLoadDemo = () => {
    const demoProj = createDemoWorkspace();
    setProjects((prev) => {
      const exists = prev.some((p) => p.id === demoProj.id);
      return exists ? prev.map((p) => (p.id === demoProj.id ? demoProj : p)) : [demoProj, ...prev];
    });
    setActiveProjectId(demoProj.id);
    setDoc({
      id: 'doc_demo_loaded',
      fileName: DEMO_DOCUMENT_FILENAME,
      kind: 'text',
      plainText: DEMO_DOCUMENT_TEXT,
      createdAt: Date.now(),
    });
    setLlmText(DEMO_LLM_REPLY);
    if (!isDemoBoot) {
      saveProject(demoProj).catch(() => {});
    }
  };

  const handleRunAiScan = async () => {
    const text = doc?.plainText ?? '';
    if (!text.trim()) return;
    try {
      const aiDets = await localAiEngine.detect(text);
      const layer1Dets = detectLayer1(text, activeProject.entities, activeProject.customRules);
      const combined = resolveOverlaps([...layer1Dets, ...aiDets]);
      const nextEntities = syncDetectionsToEntities(combined, activeProject.entities);
      updateActiveProject({ ...activeProject, entities: nextEntities });
    } catch {
      // Error surfaced cleanly via aiState.message; open panel so user sees mirror / offline guidance
      setAiPanelOpen(true);
    }
  };

  const handleCreateProject = (name: string) => {
    const p = createEmptyProject(name);
    setProjects((prev) => [p, ...prev]);
    setActiveProjectId(p.id);
    if (!isDemoBoot) saveProject(p).catch(() => {});
  };

  const handleRenameProject = (id: string, name: string) => {
    const target = projects.find((p) => p.id === id);
    if (!target) return;
    updateActiveProject({ ...target, name });
  };

  const handleDeleteProject = (id: string) => {
    const remaining = projects.filter((p) => p.id !== id);
    if (remaining.length === 0) return;
    setProjects(remaining);
    setActiveProjectId(remaining[0].id);
    if (!isDemoBoot) deleteProject(id).catch(() => {});
  };

  const handleImportDecryptedProject = (proj: ProjectWorkspace) => {
    setProjects((prev) => [proj, ...prev]);
    setActiveProjectId(proj.id);
    if (!isDemoBoot) saveProject(proj).catch(() => {});
  };

  const handleWipeAll = () => {
    wipeAllLocalVaultData().catch(() => {});
    const fresh = createEmptyProject('默认工作空间');
    setProjects([fresh]);
    setActiveProjectId(fresh.id);
    setDoc(null);
    setLlmText('');
    if (!isDemoBoot) saveProject(fresh).catch(() => {});
  };

  return (
    <div className="app-shell">
      {/* Minimal Matte Titanium Topbar */}
      <header className="topbar">
        <div className="topbar-left">
          <div className="brand-mark">
            <BrandIcon size={24} />
            <span>data-mask</span>
          </div>
          <span className="topbar-sep" aria-hidden="true" />
          <div className="proj-picker">
            <select
              className="proj-select"
              aria-label="切换项目工作区"
              value={activeProject.id}
              onChange={(e) => setActiveProjectId(e.target.value)}
            >
              {projects.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
          </div>
        </div>

        {/* Center 3-Tab Navigation */}
        <nav className="nav-seg" aria-label="主工作台视图">
          <button
            type="button"
            className={`nav-seg-btn ${activeTab === 'mask' ? 'active' : ''}`}
            onClick={() => setActiveTab('mask')}
          >
            <span>脱敏工作台</span>
            <span className="nav-count">{activeProject.entities.filter((e) => e.enabled).length}</span>
          </button>
          <button
            type="button"
            className={`nav-seg-btn ${activeTab === 'restore' ? 'active' : ''}`}
            onClick={() => setActiveTab('restore')}
          >
            <span>结果还原</span>
            {pendingFuzzyCount > 0 && (
              <span className="nav-count warn">{pendingFuzzyCount}</span>
            )}
          </button>
          <button
            type="button"
            className={`nav-seg-btn ${activeTab === 'vault' ? 'active' : ''}`}
            onClick={() => setActiveTab('vault')}
          >
            <span>项目字典</span>
          </button>
        </nav>

        {/* Right: Offline Status & Local AI Trigger */}
        <div className="topbar-right">
          <div
            className="status-chip mono"
            title="全部文档解析、识别、加密与还原均在本机浏览器内存完成，0 KB 上传服务器"
          >
            <span className="status-dot" />
            <span>{isOnline ? '纯本地 · 0 KB 出网' : '已断网运行 · 0 KB 出网'}</span>
          </div>

          <button
            type="button"
            className={`ai-trigger-btn ${aiState.status === 'ready' ? 'ready' : ''}`}
            onClick={() => setAiPanelOpen(true)}
          >
            <Cpu size={13} color={aiState.status === 'ready' ? 'var(--trust)' : 'var(--accent)'} />
            <span>
              {aiState.status === 'ready'
                ? `本地 AI · ${aiState.device.toUpperCase()}`
                : aiState.status === 'downloading' || aiState.status === 'running'
                ? `本地 AI ${aiState.progress}%`
                : '本地中文 AI'}
            </span>
          </button>
        </div>
      </header>

      {/* Main Content */}
      <main className="workspace-main">
        {activeTab === 'mask' && (
          <MaskWorkbench
            project={activeProject}
            doc={doc}
            aiState={aiState}
            onUpdateProject={updateActiveProject}
            onLoadDocument={handleLoadDocument}
            onChangeText={handleChangeText}
            onClearDocument={() => setDoc(null)}
            onLoadDemo={handleLoadDemo}
            onAddManualEntity={handleAddManualEntity}
            onRunAiScan={handleRunAiScan}
            onOpenAiPanel={() => setAiPanelOpen(true)}
          />
        )}

        {activeTab === 'restore' && (
          <RestoreWorkbench
            project={activeProject}
            llmText={llmText}
            onChangeLlmText={setLlmText}
          />
        )}

        {activeTab === 'vault' && (
          <ProjectVaultView
            projects={projects}
            activeProject={activeProject}
            aiState={aiState}
            onSelectProject={setActiveProjectId}
            onCreateProject={handleCreateProject}
            onRenameProject={handleRenameProject}
            onDeleteProject={handleDeleteProject}
            onImportDecryptedProject={handleImportDecryptedProject}
            onWipeAll={handleWipeAll}
            onOpenAiPanel={() => setAiPanelOpen(true)}
          />
        )}
      </main>

      <AiModelPanel
        open={aiPanelOpen}
        onClose={() => setAiPanelOpen(false)}
        aiState={aiState}
        onRunScan={handleRunAiScan}
        canRunScan={Boolean(doc?.plainText.trim())}
      />
    </div>
  );
}
