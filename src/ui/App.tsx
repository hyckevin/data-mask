import { useEffect, useMemo, useRef, useState } from 'react';
import { Cpu } from 'lucide-react';
import { getModelOption, localAiEngine } from '../core/aiEngine';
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
  applyGlossaryToProject,
  createEmptyProject,
  deleteProject,
  loadAllProjects,
  loadGlossary,
  mergeEntitiesIntoGlossary,
  saveGlossary,
  saveProject,
  wipeAllLocalVaultData,
} from '../core/storage';
import type {
  AiEngineState,
  EntityCategory,
  EntityEntry,
  ParsedDocument,
  ProjectWorkspace,
  ReusableGlossaryEntry,
} from '../core/types';
import { AiModelPanel } from './AiModelPanel';
import { BrandIcon } from './BrandIcon';
import { CustomSelect } from './CustomSelect';
import { HomePage } from './HomePage';
import { MaskWorkbench } from './MaskWorkbench';
import { ProjectVaultView } from './ProjectVaultView';
import { RestoreWorkbench } from './RestoreWorkbench';

type MainTab = 'mask' | 'restore' | 'vault';

export function App() {
  const isDemoBoot = useMemo(() => {
    if (typeof window === 'undefined') return false;
    return new URLSearchParams(window.location.search).get('demo') === '1';
  }, []);

  const isEmbedMode = useMemo(() => {
    if (typeof window === 'undefined') return false;
    return new URLSearchParams(window.location.search).get('embed') === '1';
  }, []);

  const [page, setPage] = useState<'home' | 'app'>(() => (isDemoBoot || isEmbedMode ? 'app' : 'home'));
  const [projects, setProjects] = useState<ProjectWorkspace[]>(() => [
    isDemoBoot ? createDemoWorkspace() : createEmptyProject('默认工作空间'),
  ]);
  const [activeProjectId, setActiveProjectId] = useState<string>(() => projects[0].id);
  const [activeTab, setActiveTab] = useState<MainTab>('mask');

  // Per-project multi-document queue
  const [docsByProject, setDocsByProject] = useState<Record<string, ParsedDocument[]>>((): Record<string, ParsedDocument[]> => {
    if (!isDemoBoot) return {};
    return {
      proj_demo_polaris: [
        {
          id: 'doc_demo_boot',
          fileName: DEMO_DOCUMENT_FILENAME,
          kind: 'text',
          plainText: DEMO_DOCUMENT_TEXT,
          createdAt: Date.now(),
        },
      ],
    };
  });
  const [activeDocByProject, setActiveDocByProject] = useState<Record<string, string | null>>((): Record<string, string | null> => {
    if (!isDemoBoot) return {};
    return { proj_demo_polaris: 'doc_demo_boot' };
  });

  // Global cross-project reusable glossary
  const [glossary, setGlossary] = useState<ReusableGlossaryEntry[]>([]);

  const [llmText, setLlmText] = useState<string>(() => (isDemoBoot ? DEMO_LLM_REPLY : ''));
  const [isOnline, setIsOnline] = useState<boolean>(() =>
    typeof navigator !== 'undefined' ? navigator.onLine : true
  );
  const [aiState, setAiState] = useState<AiEngineState>(() => localAiEngine.getState());
  const [aiPanelOpen, setAiPanelOpen] = useState(false);

  // Hydrate persisted projects & global glossary from IndexedDB
  useEffect(() => {
    let mounted = true;
    loadGlossary().then((storedGlossary) => {
      if (mounted) setGlossary(storedGlossary);
    });
    if (isDemoBoot) return () => { mounted = false; };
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

  useEffect(() => localAiEngine.subscribe(setAiState), []);

  const projectsRef = useRef(projects);
  projectsRef.current = projects;

  const activeProject = useMemo(
    () => projects.find((p) => p.id === activeProjectId) || projects[0],
    [projects, activeProjectId]
  );

  const projectDocs = useMemo(
    () => docsByProject[activeProject.id] || [],
    [docsByProject, activeProject.id]
  );

  const activeDocId = activeDocByProject[activeProject.id] || projectDocs[0]?.id || null;
  const activeDoc = useMemo(
    () => projectDocs.find((d) => d.id === activeDocId) || projectDocs[0] || null,
    [projectDocs, activeDocId]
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

  const updateGlossary = (next: ReusableGlossaryEntry[]) => {
    setGlossary(next);
    if (!isDemoBoot) {
      saveGlossary(next).catch(() => {});
    }
  };

  const runLayer1OnText = (plainText: string, proj: ProjectWorkspace): ProjectWorkspace => {
    const dets = detectLayer1(plainText, proj.entities, proj.customRules);
    const mergedEntities = syncDetectionsToEntities(dets, proj.entities);
    return { ...proj, entities: mergedEntities };
  };

  const handleAddDocuments = (newDocs: ParsedDocument[]) => {
    if (newDocs.length === 0) return;
    setDocsByProject((prev) => ({
      ...prev,
      [activeProject.id]: [...(prev[activeProject.id] || []), ...newDocs],
    }));
    setActiveDocByProject((prev) => ({
      ...prev,
      [activeProject.id]: newDocs[0].id,
    }));

    // Run Layer 1 detection across all newly imported docs using the shared project dictionary
    let nextProj = activeProject;
    const newHistory = [];
    for (const d of newDocs) {
      nextProj = runLayer1OnText(d.plainText, nextProj);
      newHistory.push({
        id: d.id,
        fileName: d.fileName,
        kind: d.kind,
        entityCount: nextProj.entities.length,
        updatedAt: Date.now(),
      });
    }
    updateActiveProject({
      ...nextProj,
      docHistory: [...newHistory, ...nextProj.docHistory].slice(0, 30),
    });

    // If local AI is already cached & verified and auto-scan is enabled, run background supplement scan
    const aiSnap = localAiEngine.getState();
    const isAiBusyNow =
      aiSnap.status === 'probing' ||
      aiSnap.status === 'downloading' ||
      aiSnap.status === 'loading' ||
      aiSnap.status === 'verifying' ||
      aiSnap.status === 'running';
    if (aiSnap.verified && aiSnap.autoScanOnImport && !isAiBusyNow) {
      const combinedText = newDocs.map((d) => d.plainText).filter(Boolean).join('\n\n');
      if (combinedText.trim()) {
        void runAiScanForText(combinedText, nextProj.id, false);
      }
    }
  };

  const handleRemoveDocument = (docId: string) => {
    setDocsByProject((prev) => {
      const list = (prev[activeProject.id] || []).filter((d) => d.id !== docId);
      return { ...prev, [activeProject.id]: list };
    });
    setActiveDocByProject((prev) => {
      if (prev[activeProject.id] !== docId) return prev;
      const remaining = projectDocs.filter((d) => d.id !== docId);
      return { ...prev, [activeProject.id]: remaining[0]?.id || null };
    });
  };

  const handleChangeText = (nextText: string) => {
    if (activeDoc) {
      setDocsByProject((prev) => ({
        ...prev,
        [activeProject.id]: (prev[activeProject.id] || []).map((d) =>
          d.id === activeDoc.id ? { ...d, plainText: nextText } : d
        ),
      }));
    } else {
      const created: ParsedDocument = {
        id: `doc_text_${Date.now().toString(36)}`,
        fileName: '粘贴文本.txt',
        kind: 'text',
        plainText: nextText,
        createdAt: Date.now(),
      };
      setDocsByProject((prev) => ({
        ...prev,
        [activeProject.id]: [created],
      }));
      setActiveDocByProject((prev) => ({
        ...prev,
        [activeProject.id]: created.id,
      }));
    }
    if (nextText.trim().length > 0) {
      updateActiveProject(runLayer1OnText(nextText, activeProject));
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
    const demoDoc: ParsedDocument = {
      id: 'doc_demo_loaded',
      fileName: DEMO_DOCUMENT_FILENAME,
      kind: 'text',
      plainText: DEMO_DOCUMENT_TEXT,
      createdAt: Date.now(),
    };
    setDocsByProject((prev) => ({ ...prev, [demoProj.id]: [demoDoc] }));
    setActiveDocByProject((prev) => ({ ...prev, [demoProj.id]: demoDoc.id }));
    setLlmText(DEMO_LLM_REPLY);
    setPage('app');
    setActiveTab('mask');
    if (!isDemoBoot) {
      saveProject(demoProj).catch(() => {});
    }
  };

  const runAiScanForText = async (
    text: string,
    targetProjectId: string,
    openPanelOnError = true
  ) => {
    if (!text.trim()) return;
    try {
      const aiDets = await localAiEngine.detect(text);
      const latestProj = projectsRef.current.find((p) => p.id === targetProjectId);
      if (!latestProj) return;
      const layer1Dets = detectLayer1(text, latestProj.entities, latestProj.customRules);
      const combined = resolveOverlaps([...layer1Dets, ...aiDets]);
      const nextEntities = syncDetectionsToEntities(combined, latestProj.entities);
      updateActiveProject({ ...latestProj, entities: nextEntities });
    } catch {
      if (openPanelOnError) setAiPanelOpen(true);
    }
  };

  const handleRunAiScan = async () => {
    const text = activeDoc?.plainText ?? '';
    if (!text.trim()) return;
    await runAiScanForText(text, activeProject.id, true);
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

  const handlePromoteEntityToGlossary = (entity: EntityEntry) => {
    updateGlossary(mergeEntitiesIntoGlossary(glossary, [entity]));
  };

  const handlePromoteProjectToGlossary = () => {
    const nonMoney = activeProject.entities.filter((e) => e.category !== 'money');
    const targets = nonMoney.length > 0 ? nonMoney : activeProject.entities;
    updateGlossary(mergeEntitiesIntoGlossary(glossary, targets));
    return targets.length;
  };

  const handleApplyGlossaryToActiveProject = () => {
    const { project: updated, addedCount } = applyGlossaryToProject(activeProject, glossary);
    updateActiveProject(updated);
    return addedCount;
  };

  const handleAddGlossaryEntry = (canonical: string, aliases: string[], category: EntityCategory) => {
    const next: ReusableGlossaryEntry = {
      id: `gl_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
      category,
      canonical,
      aliases,
      updatedAt: Date.now(),
    };
    updateGlossary([next, ...glossary.filter((g) => g.canonical !== canonical)]);
  };

  const handleRemoveGlossaryEntry = (id: string) => {
    updateGlossary(glossary.filter((g) => g.id !== id));
  };

  const handleImportGlossaryJson = (entries: ReusableGlossaryEntry[]) => {
    const merged = [...glossary];
    for (const item of entries) {
      if (!item.canonical || !item.category) continue;
      if (!merged.some((g) => g.canonical === item.canonical)) {
        merged.unshift({
          id: item.id || `gl_${Math.random().toString(36).slice(2, 8)}`,
          category: item.category,
          canonical: item.canonical,
          aliases: Array.isArray(item.aliases) ? item.aliases : [],
          updatedAt: Date.now(),
        });
      }
    }
    updateGlossary(merged);
  };

  const handleWipeAll = () => {
    wipeAllLocalVaultData().catch(() => {});
    const fresh = createEmptyProject('默认工作空间');
    setProjects([fresh]);
    setActiveProjectId(fresh.id);
    setDocsByProject({});
    setActiveDocByProject({});
    setGlossary([]);
    setLlmText('');
    if (!isDemoBoot) saveProject(fresh).catch(() => {});
  };

  if (page === 'home') {
    return (
      <HomePage
        isOnline={isOnline}
        onEnterWorkbench={() => setPage('app')}
        onLaunchDemo={handleLoadDemo}
      />
    );
  }

  const projectOptions = projects.map((p) => ({
    value: p.id,
    label: p.name,
    meta: `${p.entities.length}词`,
  }));

  return (
    <div className="app-shell">
      {/* Matte Titanium Workbench Topbar */}
      <header className="topbar">
        <div className="topbar-left">
          {!isEmbedMode && (
            <>
              <button
                type="button"
                className="brand-mark"
                title="返回首页"
                onClick={() => setPage('home')}
              >
                <BrandIcon size={24} />
                <span>data-mask</span>
              </button>
              <span className="topbar-sep" aria-hidden="true" />
            </>
          )}
          <CustomSelect
            size="sm"
            minWidth={170}
            maxWidth={240}
            ariaLabel="切换项目工作区"
            value={activeProject.id}
            options={projectOptions}
            onChange={(id) => setActiveProjectId(id)}
            footerAction={{
              label: '新建项目空间',
              onClick: () => {
                handleCreateProject(`新项目 ${projects.length + 1}`);
                setActiveTab('vault');
              },
            }}
          />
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
            <span>字典库</span>
            {glossary.length > 0 && <span className="nav-count">{glossary.length}</span>}
          </button>
        </nav>

        {/* Right: Offline Status & Auto Local AI Trigger */}
        <div className="topbar-right">
          {!isEmbedMode && (
            <div
              className="status-chip mono"
              title="全部文档解析、识别、加密与还原均在本机浏览器内存完成，0 KB 上传服务器"
            >
              <span className="status-dot" />
              <span>{isOnline ? '纯本地 · 0 KB 出网' : '已断网运行 · 0 KB 出网'}</span>
            </div>
          )}

          <button
            type="button"
            className={`ai-trigger-btn ${aiState.verified ? 'ready' : ''}`}
            onClick={() => setAiPanelOpen(true)}
          >
            <Cpu size={14} color={aiState.verified ? 'var(--trust)' : 'var(--accent)'} />
            <span>
              {aiState.status === 'probing' ||
              aiState.status === 'downloading' ||
              aiState.status === 'verifying' ||
              aiState.status === 'running'
                ? `${getModelOption(aiState.modelId).shortBadge} ${aiState.progress}%`
                : aiState.verified
                ? `本地 AI · ${getModelOption(aiState.modelId).shortBadge}`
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
            docs={projectDocs}
            activeDocId={activeDocId}
            aiState={aiState}
            onUpdateProject={updateActiveProject}
            onSelectDoc={(docId) =>
              setActiveDocByProject((prev) => ({ ...prev, [activeProject.id]: docId }))
            }
            onAddDocuments={handleAddDocuments}
            onRemoveDocument={handleRemoveDocument}
            onChangeText={handleChangeText}
            onLoadDemo={handleLoadDemo}
            onAddManualEntity={handleAddManualEntity}
            onPromoteToGlossary={handlePromoteEntityToGlossary}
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
            glossary={glossary}
            aiState={aiState}
            onSelectProject={setActiveProjectId}
            onCreateProject={handleCreateProject}
            onRenameProject={handleRenameProject}
            onDeleteProject={handleDeleteProject}
            onImportDecryptedProject={handleImportDecryptedProject}
            onAddGlossaryEntry={handleAddGlossaryEntry}
            onRemoveGlossaryEntry={handleRemoveGlossaryEntry}
            onPromoteProjectToGlossary={handlePromoteProjectToGlossary}
            onApplyGlossaryToActiveProject={handleApplyGlossaryToActiveProject}
            onImportGlossaryJson={handleImportGlossaryJson}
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
        canRunScan={Boolean(activeDoc?.plainText.trim())}
      />
    </div>
  );
}
