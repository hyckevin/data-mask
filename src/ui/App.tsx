import { useEffect, useMemo, useRef, useState } from 'react';
import { Cpu, Info, Moon, RefreshCw, Sun } from 'lucide-react';
import { getModelOption, localAiEngine } from '../core/aiEngine';
import { initAnalytics, trackComplete, trackStart } from '../core/analytics';
import { getDesktopBridge, type DesktopOtaState } from '../core/desktopBridge';
import {
  createDemoWorkspace,
  DEMO_DOCUMENT_FILENAME,
  DEMO_DOCUMENT_TEXT,
  DEMO_LLM_REPLY,
} from '../core/demoData';
import {
  mergeBulkTermsIntoEntities,
  mergeBulkTermsIntoGlossary,
  parseBulkSensitiveTerms,
} from '../core/bulkImport';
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
  ExcelNumericSnapshot,
  ParsedDocument,
  ProjectWorkspace,
  RestoreOverride,
  ReusableGlossaryEntry,
} from '../core/types';
import { AiModelPanel } from './AiModelPanel';
import { BrandIcon } from './BrandIcon';
import { AboutModal } from './BrandSignature';
import { CustomSelect } from './CustomSelect';
import { DesktopUpdateModal } from './DesktopUpdateModal';
import { HomePage } from './HomePage';
import { MaskWorkbench } from './MaskWorkbench';
import { PrivacyHubView } from './PrivacyHubView';
import { ProjectVaultView } from './ProjectVaultView';
import { RestoreWorkbench } from './RestoreWorkbench';

type MainTab = 'mask' | 'restore' | 'vault' | 'hub';
type ThemeMode = 'dark' | 'daylight';

const SESSION_KEY = 'data-mask-session-v1';
const THEME_STORAGE_KEY = 'data-mask-theme-v1';
const MAX_SESSION_BUFFER_BYTES = 1.5 * 1024 * 1024;

interface SerializedDoc {
  id: string;
  fileName: string;
  kind: ParsedDocument['kind'];
  plainText: string;
  sheets?: ParsedDocument['sheets'];
  hiddenReport?: ParsedDocument['hiddenReport'];
  importWarnings?: ParsedDocument['importWarnings'];
  createdAt: number;
  rawBufferBase64?: string;
}

interface SessionSnapshot {
  page: 'home' | 'app';
  activeTab: MainTab;
  activeProjectId: string;
  docsByProject: Record<string, SerializedDoc[]>;
  activeDocByProject: Record<string, string | null>;
  llmTextByProject: Record<string, string>;
  excelSnapshotsByProject?: Record<string, ExcelNumericSnapshot[]>;
}

function arrayBufferToBase64(buf: ArrayBuffer): string {
  const bytes = new Uint8Array(buf);
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

function base64ToArrayBuffer(b64: string): ArrayBuffer {
  const binary = atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes.buffer;
}

function readSessionSnapshot(): SessionSnapshot | null {
  try {
    const raw = sessionStorage.getItem(SESSION_KEY);
    if (!raw) return null;
    return JSON.parse(raw) as SessionSnapshot;
  } catch {
    return null;
  }
}

function hydrateDocsMap(raw: Record<string, SerializedDoc[]> | undefined): Record<string, ParsedDocument[]> {
  if (!raw) return {};
  const out: Record<string, ParsedDocument[]> = {};
  for (const [projId, list] of Object.entries(raw)) {
    if (!Array.isArray(list)) continue;
    out[projId] = list.map((d) => ({
      id: d.id,
      fileName: d.fileName,
      kind: d.kind,
      plainText: d.plainText || '',
      sheets: d.sheets,
      hiddenReport: d.hiddenReport,
      importWarnings: d.importWarnings,
      createdAt: d.createdAt || Date.now(),
      rawBuffer: d.rawBufferBase64 ? base64ToArrayBuffer(d.rawBufferBase64) : undefined,
    }));
  }
  return out;
}

function resolveInitialTheme(): ThemeMode {
  if (typeof window === 'undefined') return 'dark';
  const urlTheme = new URLSearchParams(window.location.search).get('theme');
  if (urlTheme === 'daylight') return 'daylight';
  if (urlTheme === 'dark') return 'dark';
  try {
    const saved = localStorage.getItem(THEME_STORAGE_KEY);
    if (saved === 'daylight' || saved === 'dark') return saved;
  } catch {
    // ignore
  }
  return document.documentElement.dataset.theme === 'daylight' ? 'daylight' : 'dark';
}

export function App() {
  const isDemoBoot = useMemo(() => {
    if (typeof window === 'undefined') return false;
    return new URLSearchParams(window.location.search).get('demo') === '1';
  }, []);

  const isEmbedMode = useMemo(() => {
    if (typeof window === 'undefined') return false;
    return new URLSearchParams(window.location.search).get('embed') === '1';
  }, []);

  const initialSession = useMemo(() => {
    if (typeof window === 'undefined' || isDemoBoot) return null;
    return readSessionSnapshot();
  }, [isDemoBoot]);

  const [theme, setTheme] = useState<ThemeMode>(() => resolveInitialTheme());
  const desktopBridge = useMemo(() => getDesktopBridge(), []);
  const [otaState, setOtaState] = useState<DesktopOtaState | null>(null);
  const [otaModalOpen, setOtaModalOpen] = useState(false);
  const [aboutModalOpen, setAboutModalOpen] = useState(false);

  const [page, setPage] = useState<'home' | 'app'>(() => {
    if (isDemoBoot || isEmbedMode || desktopBridge) return 'app';
    return initialSession?.page || 'home';
  });
  const [projects, setProjects] = useState<ProjectWorkspace[]>(() => [
    isDemoBoot ? createDemoWorkspace() : createEmptyProject('默认工作空间'),
  ]);
  const [activeProjectId, setActiveProjectId] = useState<string>(
    () => initialSession?.activeProjectId || projects[0].id
  );
  const [activeTab, setActiveTab] = useState<MainTab>(() => {
    if (typeof window !== 'undefined') {
      const urlTab = new URLSearchParams(window.location.search).get('tab');
      if (urlTab === 'hub' || urlTab === 'restore' || urlTab === 'vault' || urlTab === 'mask') {
        return urlTab;
      }
    }
    return initialSession?.activeTab || 'mask';
  });
  const [hubPendingCount, setHubPendingCount] = useState(0);

  // Per-project multi-document queue (session-scoped so F5 survives & tab close wipes)
  const [docsByProject, setDocsByProject] = useState<Record<string, ParsedDocument[]>>(() => {
    if (isDemoBoot) {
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
    }
    return hydrateDocsMap(initialSession?.docsByProject);
  });
  const [activeDocByProject, setActiveDocByProject] = useState<Record<string, string | null>>(() => {
    if (isDemoBoot) return { proj_demo_polaris: 'doc_demo_boot' };
    return initialSession?.activeDocByProject || {};
  });

  // Global cross-project reusable glossary
  const [glossary, setGlossary] = useState<ReusableGlossaryEntry[]>([]);

  // Session-only Excel exact numeric snapshots (survives F5 via sessionStorage, wiped on tab close, never stored in IndexedDB)
  const [excelSnapshotsByProject, setExcelSnapshotsByProject] = useState<
    Record<string, ExcelNumericSnapshot[]>
  >(() => initialSession?.excelSnapshotsByProject || {});

  // Per-project isolated LLM reply & fuzzy acceptance state
  const [llmTextByProject, setLlmTextByProject] = useState<Record<string, string>>(() => {
    if (isDemoBoot) return { proj_demo_polaris: DEMO_LLM_REPLY };
    return initialSession?.llmTextByProject || {};
  });
  const [restoreOverridesByProject, setRestoreOverridesByProject] = useState<
    Record<string, Record<string, RestoreOverride>>
  >({});
  // Per-project 20-step entity undo stack
  const [undoStackByProject, setUndoStackByProject] = useState<Record<string, EntityEntry[][]>>({});

  const [isOnline, setIsOnline] = useState<boolean>(() =>
    typeof navigator !== 'undefined' ? navigator.onLine : true
  );
  const [aiState, setAiState] = useState<AiEngineState>(() => localAiEngine.getState());
  const [aiPanelOpen, setAiPanelOpen] = useState(false);

  // Sync theme attribute & local preference
  useEffect(() => {
    if (theme === 'daylight') {
      document.documentElement.dataset.theme = 'daylight';
    } else {
      delete document.documentElement.dataset.theme;
    }
    try {
      localStorage.setItem(THEME_STORAGE_KEY, theme);
    } catch {
      // ignore
    }
  }, [theme]);

  // Initialize web-only product-analytics (100% no-op in desktop client and local dev)
  useEffect(() => {
    initAnalytics();
  }, []);

  // Desktop OTA bridge: subscribe state & report healthy boot after 1.5s
  useEffect(() => {
    if (!desktopBridge) return;
    let mounted = true;
    desktopBridge.ota
      .getState()
      .then((s) => {
        if (mounted) setOtaState(s);
      })
      .catch(() => {});
    const unsub = desktopBridge.ota.onStateChange((s) => {
      if (mounted) setOtaState(s);
    });
    const healthTimer = window.setTimeout(() => {
      desktopBridge.ota.markHealthy().catch(() => {});
    }, 1500);
    return () => {
      mounted = false;
      unsub();
      window.clearTimeout(healthTimer);
    };
  }, [desktopBridge]);

  // Always scroll to top when switching between landing page & workbench or main tabs
  useEffect(() => {
    window.scrollTo({ top: 0, behavior: 'instant' as ScrollBehavior });
  }, [page, activeTab]);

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
        setActiveProjectId((prevId) =>
          stored.some((p) => p.id === prevId) ? prevId : stored[0].id
        );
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

  // Save active working session to sessionStorage (survives F5, wiped automatically when tab closes)
  useEffect(() => {
    if (isDemoBoot) return;
    const serializeDocs = (includeBuffers: boolean): Record<string, SerializedDoc[]> => {
      const out: Record<string, SerializedDoc[]> = {};
      for (const [projId, list] of Object.entries(docsByProject)) {
        out[projId] = list.map((d) => ({
          id: d.id,
          fileName: d.fileName,
          kind: d.kind,
          plainText: d.plainText,
          sheets: d.sheets,
          hiddenReport: d.hiddenReport,
          importWarnings: d.importWarnings,
          createdAt: d.createdAt,
          rawBufferBase64:
            includeBuffers && d.rawBuffer && d.rawBuffer.byteLength <= MAX_SESSION_BUFFER_BYTES
              ? arrayBufferToBase64(d.rawBuffer)
              : undefined,
        }));
      }
      return out;
    };

    try {
      const snapshot: SessionSnapshot = {
        page,
        activeTab,
        activeProjectId,
        docsByProject: serializeDocs(true),
        activeDocByProject,
        llmTextByProject,
        excelSnapshotsByProject,
      };
      sessionStorage.setItem(SESSION_KEY, JSON.stringify(snapshot));
    } catch {
      // Fallback without binary buffers if quota exceeded
      try {
        const lightSnapshot: SessionSnapshot = {
          page,
          activeTab,
          activeProjectId,
          docsByProject: serializeDocs(false),
          activeDocByProject,
          llmTextByProject,
          excelSnapshotsByProject,
        };
        sessionStorage.setItem(SESSION_KEY, JSON.stringify(lightSnapshot));
      } catch {
        // ignore quota error
      }
    }
  }, [
    isDemoBoot,
    page,
    activeTab,
    activeProjectId,
    docsByProject,
    activeDocByProject,
    llmTextByProject,
    excelSnapshotsByProject,
  ]);

  // Warn before accidental tab close when unsaved in-session docs or restore drafts exist
  useEffect(() => {
    if (isDemoBoot || isEmbedMode) return;
    const hasWork =
      Object.values(docsByProject).some((list) => list.some((d) => d.plainText.trim().length > 0)) ||
      Object.values(llmTextByProject).some((t) => t.trim().length > 0);
    if (!hasWork) return;
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => window.removeEventListener('beforeunload', onBeforeUnload);
  }, [isDemoBoot, isEmbedMode, docsByProject, llmTextByProject]);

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

  const activeLlmText = llmTextByProject[activeProject.id] || '';
  const activeRestoreOverrides = restoreOverridesByProject[activeProject.id] || {};

  const setActiveLlmText = (val: string) => {
    setLlmTextByProject((prev) => ({ ...prev, [activeProject.id]: val }));
  };

  const setActiveRestoreOverrides = (next: Record<string, RestoreOverride>) => {
    setRestoreOverridesByProject((prev) => ({ ...prev, [activeProject.id]: next }));
  };

  const pendingFuzzyCount = useMemo(() => {
    if (!activeLlmText.trim() || !activeProject) return 0;
    const res = analyzeRestore(
      activeLlmText,
      activeProject.entities,
      activeProject.moneyScale,
      activeRestoreOverrides
    );
    return res.matches.filter(
      (m) => (m.kind === 'fuzzy' || m.kind === 'leftover') && !m.accepted
    ).length;
  }, [activeLlmText, activeProject, activeRestoreOverrides]);

  const updateActiveProject = (next: ProjectWorkspace, opts?: { skipUndo?: boolean }) => {
    setProjects((prev) => {
      const current = prev.find((p) => p.id === next.id);
      if (!opts?.skipUndo && current && current.entities !== next.entities) {
        const snapshot = current.entities.map((e) => ({ ...e, aliases: [...e.aliases] }));
        setUndoStackByProject((stackMap) => {
          const existing = stackMap[next.id] || [];
          return {
            ...stackMap,
            [next.id]: [...existing.slice(-19), snapshot],
          };
        });
      }
      return prev.map((p) => (p.id === next.id ? next : p));
    });
    if (!isDemoBoot) {
      saveProject(next).catch(() => {});
    }
  };

  const activeUndoStack = undoStackByProject[activeProject.id] || [];

  const handleUndoEntities = () => {
    const stack = undoStackByProject[activeProject.id] || [];
    if (stack.length === 0) return;
    const previousEntities = stack[stack.length - 1];
    setUndoStackByProject((prev) => ({
      ...prev,
      [activeProject.id]: (prev[activeProject.id] || []).slice(0, -1),
    }));
    updateActiveProject({ ...activeProject, entities: previousEntities }, { skipUndo: true });
  };

  // Global Cmd/Ctrl+Z shortcut when reviewing entities in MaskWorkbench (without hijacking text inputs)
  useEffect(() => {
    if (page !== 'app' || activeTab !== 'mask') return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (!(e.metaKey || e.ctrlKey) || e.shiftKey || e.key.toLowerCase() !== 'z') return;
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable)
      ) {
        return;
      }
      if ((undoStackByProject[activeProject.id]?.length || 0) === 0) return;
      e.preventDefault();
      handleUndoEntities();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  });

  const handleToggleMaskDates = (enabled: boolean) => {
    let nextProj: ProjectWorkspace = { ...activeProject, maskDates: enabled };
    if (enabled) {
      const docs = docsByProject[activeProject.id] || [];
      for (const d of docs) {
        if (d.plainText.trim()) {
          nextProj = runLayer1OnText(d.plainText, nextProj);
        }
      }
      // Also re-enable previously disabled 【日期*】 entries
      nextProj = {
        ...nextProj,
        entities: nextProj.entities.map((e) =>
          e.placeholder.startsWith('【日期') ? { ...e, enabled: true } : e
        ),
      };
    } else {
      nextProj = {
        ...nextProj,
        entities: nextProj.entities.map((e) =>
          e.placeholder.startsWith('【日期') ? { ...e, enabled: false } : e
        ),
      };
    }
    updateActiveProject(nextProj);
  };

  const updateGlossary = (next: ReusableGlossaryEntry[]) => {
    setGlossary(next);
    if (!isDemoBoot) {
      saveGlossary(next).catch(() => {});
    }
  };

  const runLayer1OnText = (plainText: string, proj: ProjectWorkspace): ProjectWorkspace => {
    const dets = detectLayer1(plainText, proj.entities, proj.customRules, {
      maskDates: Boolean(proj.maskDates),
    });
    const mergedEntities = syncDetectionsToEntities(dets, proj.entities);
    return { ...proj, entities: mergedEntities };
  };

  const handleAddDocuments = (newDocs: ParsedDocument[]) => {
    if (newDocs.length === 0) return;
    trackStart('mask');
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
    if (nextProj.entities.length > 0) {
      trackComplete('mask');
    }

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
      trackStart('mask');
      const nextProj = runLayer1OnText(nextText, activeProject);
      updateActiveProject(nextProj);
      if (nextProj.entities.length > 0) {
        trackComplete('mask');
      }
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

  const handleAddAliasToEntity = (entityId: string, alias: string) => {
    const clean = alias.trim();
    if (!clean) return;
    const nextEntities = activeProject.entities.map((e) => {
      if (e.id !== entityId) return e;
      if (e.canonical === clean || e.aliases.includes(clean)) return e;
      return { ...e, aliases: [...e.aliases, clean] };
    });
    updateActiveProject({ ...activeProject, entities: nextEntities });
  };

  const handleLoadDemo = () => {
    trackStart('demo');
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
    setLlmTextByProject((prev) => ({ ...prev, [demoProj.id]: DEMO_LLM_REPLY }));
    setRestoreOverridesByProject((prev) => ({ ...prev, [demoProj.id]: {} }));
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
    const t0 = performance.now();
    try {
      const aiDets = await localAiEngine.detect(text);
      const latestProj = projectsRef.current.find((p) => p.id === targetProjectId);
      if (!latestProj) return;
      const layer1Dets = detectLayer1(text, latestProj.entities, latestProj.customRules, {
        maskDates: Boolean(latestProj.maskDates),
      });
      const combined = resolveOverlaps([...layer1Dets, ...aiDets]);
      const nextEntities = syncDetectionsToEntities(combined, latestProj.entities);
      updateActiveProject({ ...latestProj, entities: nextEntities });
      trackComplete('ai_scan', performance.now() - t0);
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

  const handleRecordExcelSnapshot = (snapshot: ExcelNumericSnapshot) => {
    const pid = snapshot.projectId || activeProject.id;
    setExcelSnapshotsByProject((prev) => {
      const existing = (prev[pid] || []).filter((s) => s.snapshotId !== snapshot.snapshotId);
      return { ...prev, [pid]: [{ ...snapshot, projectId: pid }, ...existing].slice(0, 20) };
    });
  };

  const handleBulkImportEntities = (rawText: string, defaultCategory: EntityCategory) => {
    const parsed = parseBulkSensitiveTerms(rawText, defaultCategory);
    if (parsed.length === 0) return { addedCount: 0, mergedCount: 0 };
    const { entities, addedCount, mergedCount } = mergeBulkTermsIntoEntities(
      activeProject.entities,
      parsed
    );
    if (addedCount > 0 || mergedCount > 0) {
      updateActiveProject({ ...activeProject, entities });
    }
    return { addedCount, mergedCount };
  };

  const handleBulkImportGlossary = (rawText: string, defaultCategory: EntityCategory) => {
    const parsed = parseBulkSensitiveTerms(rawText, defaultCategory);
    if (parsed.length === 0) return { addedCount: 0, mergedCount: 0 };
    const { glossary: nextGlossary, addedCount, mergedCount } = mergeBulkTermsIntoGlossary(
      glossary,
      parsed
    );
    if (addedCount > 0 || mergedCount > 0) {
      updateGlossary(nextGlossary);
    }
    return { addedCount, mergedCount };
  };

  const handleImportDecryptedProject = (
    proj: ProjectWorkspace,
    excelSnapshots?: ExcelNumericSnapshot[]
  ) => {
    setProjects((prev) => [proj, ...prev]);
    setActiveProjectId(proj.id);
    if (excelSnapshots && excelSnapshots.length > 0) {
      setExcelSnapshotsByProject((prev) => ({
        ...prev,
        [proj.id]: excelSnapshots.map((s) => ({ ...s, projectId: proj.id })),
      }));
    }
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

  const handleUpdateGlossaryEntry = (
    id: string,
    canonical: string,
    aliases: string[],
    category: EntityCategory
  ) => {
    updateGlossary(
      glossary.map((g) =>
        g.id === id ? { ...g, canonical, aliases, category, updatedAt: Date.now() } : g
      )
    );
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
    try {
      sessionStorage.removeItem(SESSION_KEY);
    } catch {
      // ignore
    }
    const fresh = createEmptyProject('默认工作空间');
    setProjects([fresh]);
    setActiveProjectId(fresh.id);
    setDocsByProject({});
    setActiveDocByProject({});
    setGlossary([]);
    setLlmTextByProject({});
    setRestoreOverridesByProject({});
    setExcelSnapshotsByProject({});
    if (!isDemoBoot) saveProject(fresh).catch(() => {});
  };

  const toggleTheme = () => setTheme((prev) => (prev === 'daylight' ? 'dark' : 'daylight'));

  if (page === 'home') {
    return (
      <HomePage
        isOnline={isOnline}
        theme={theme}
        onToggleTheme={toggleTheme}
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
          <button
            type="button"
            className={`nav-seg-btn ${activeTab === 'hub' ? 'active' : ''}`}
            onClick={() => setActiveTab('hub')}
          >
            <span>AI 隐私盾</span>
            {hubPendingCount > 0 && <span className="nav-count warn">{hubPendingCount}</span>}
          </button>
        </nav>

        {/* Right: Offline Status, Theme Toggle & Auto Local AI Trigger */}
        <div className="topbar-right">
          {!isEmbedMode && (
            <>
              <div
                className="status-chip mono"
                title={
                  desktopBridge
                    ? '离线桌面客户端：物理断网锁已开启，0 埋点、0 静默外连；仅主动点击更新或下载模型时联网'
                    : '文档解析、识别、加密与还原均在本机浏览器完成，0 KB 上传服务器；原文仅暂存本标签页会话，关闭标签页即自动销毁'
                }
              >
                <span className="status-dot" />
                <span>
                  {desktopBridge
                    ? '离线客户端 · 物理断网'
                    : isOnline
                    ? '纯本地 · 关页即焚'
                    : '已断网 · 关页即焚'}
                </span>
              </div>
              {desktopBridge && otaState && (
                <button
                  type="button"
                  className={`btn btn-sm ${
                    otaState.status === 'ready'
                      ? 'btn-accent'
                      : otaState.status === 'available' || otaState.status === 'shell-update'
                      ? 'btn-primary'
                      : 'btn-ghost'
                  }`}
                  onClick={() => {
                    if (otaState.status === 'ready') {
                      desktopBridge.ota.reloadToLatest().catch(() => {});
                    } else {
                      setOtaModalOpen(true);
                    }
                  }}
                  title="检查或应用离线客户端签名增量热更新"
                >
                  <RefreshCw size={13} />
                  <span>
                    {otaState.status === 'ready'
                      ? '更新已就绪 · 点击刷新'
                      : otaState.status === 'downloading'
                      ? `更新 ${otaState.progress ?? 0}%`
                      : otaState.status === 'available'
                      ? '有新版本'
                      : '检查更新'}
                  </span>
                </button>
              )}
              <button
                type="button"
                className="icon-btn"
                title="关于 data-mask 与开源协议"
                aria-label="关于 data-mask"
                onClick={() => setAboutModalOpen(true)}
              >
                <Info size={15} />
              </button>
              <button
                type="button"
                className="icon-btn"
                title={theme === 'daylight' ? '切换至暗室深色主题' : '切换至晴空浅色主题'}
                aria-label={theme === 'daylight' ? '切换至深色主题' : '切换至浅色主题'}
                onClick={toggleTheme}
              >
                {theme === 'daylight' ? <Moon size={15} /> : <Sun size={15} />}
              </button>
            </>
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
            onAddAliasToEntity={handleAddAliasToEntity}
            onToggleMaskDates={handleToggleMaskDates}
            canUndo={activeUndoStack.length > 0}
            undoCount={activeUndoStack.length}
            onUndo={handleUndoEntities}
            onPromoteToGlossary={handlePromoteEntityToGlossary}
            onRunAiScan={handleRunAiScan}
            onOpenAiPanel={() => setAiPanelOpen(true)}
            onRecordExcelSnapshot={handleRecordExcelSnapshot}
            onBulkImportEntities={handleBulkImportEntities}
          />
        )}

        {activeTab === 'restore' && (
          <RestoreWorkbench
            project={activeProject}
            llmText={activeLlmText}
            onChangeLlmText={setActiveLlmText}
            acceptedOverrides={activeRestoreOverrides}
            onChangeAcceptedOverrides={setActiveRestoreOverrides}
            excelSnapshots={excelSnapshotsByProject[activeProject.id] || []}
          />
        )}

        {activeTab === 'vault' && (
          <ProjectVaultView
            projects={projects}
            activeProject={activeProject}
            glossary={glossary}
            activeExcelSnapshots={excelSnapshotsByProject[activeProject.id] || []}
            onSelectProject={setActiveProjectId}
            onCreateProject={handleCreateProject}
            onRenameProject={handleRenameProject}
            onDeleteProject={handleDeleteProject}
            onUpdateProject={updateActiveProject}
            onImportDecryptedProject={handleImportDecryptedProject}
            onAddGlossaryEntry={handleAddGlossaryEntry}
            onBulkImportGlossary={handleBulkImportGlossary}
            onUpdateGlossaryEntry={handleUpdateGlossaryEntry}
            onRemoveGlossaryEntry={handleRemoveGlossaryEntry}
            onPromoteProjectToGlossary={handlePromoteProjectToGlossary}
            onApplyGlossaryToActiveProject={handleApplyGlossaryToActiveProject}
            onImportGlossaryJson={handleImportGlossaryJson}
            onWipeAll={handleWipeAll}
          />
        )}

        {activeTab === 'hub' && <PrivacyHubView onPendingCountChange={setHubPendingCount} />}
      </main>

      <AboutModal open={aboutModalOpen} onClose={() => setAboutModalOpen(false)} />

      <AiModelPanel
        open={aiPanelOpen}
        onClose={() => setAiPanelOpen(false)}
        aiState={aiState}
        onRunScan={handleRunAiScan}
        canRunScan={Boolean(activeDoc?.plainText.trim())}
      />

      {desktopBridge && otaState && (
        <DesktopUpdateModal
          open={otaModalOpen}
          onClose={() => setOtaModalOpen(false)}
          otaState={otaState}
          onCheckNow={() => {
            desktopBridge.ota.checkForUpdates({ autoInstall: false }).catch(() => {});
          }}
          onDownloadAndInstall={() => {
            desktopBridge.ota.downloadAndInstall().catch(() => {});
          }}
          onReloadToLatest={() => {
            desktopBridge.ota.reloadToLatest().catch(() => {});
          }}
          onSetUpdateMode={(mode) => {
            desktopBridge.ota.setUpdateMode(mode).catch(() => {});
          }}
          onOpenShellDownload={() => {
            desktopBridge.ota.openShellDownload().catch(() => {});
          }}
        />
      )}
    </div>
  );
}
