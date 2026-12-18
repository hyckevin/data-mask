import { generateSafeScaleFactor, nextPlaceholder } from './masker';
import type { EntityEntry, ExcelNumericSnapshot, ProjectWorkspace, ReusableGlossaryEntry } from './types';

const DB_NAME = 'data-mask-local-vault';
const DB_VERSION = 2;
const STORE_PROJECTS = 'projects';
const STORE_GLOSSARY = 'glossary';
const FALLBACK_KEY = 'data-mask-projects-fallback-v1';
const GLOSSARY_FALLBACK_KEY = 'data-mask-glossary-fallback-v1';

export function createEmptyProject(name: string): ProjectWorkspace {
  const now = Date.now();
  return {
    id: `proj_${now.toString(36)}_${Math.random().toString(36).slice(2, 7)}`,
    name: name.trim() || '默认工作空间',
    createdAt: now,
    updatedAt: now,
    entities: [],
    moneyScale: {
      enabled: true,
      factor: generateSafeScaleFactor(),
    },
    customRules: [],
    antiDriftHeader: true,
    maskDates: false,
    docHistory: [],
  };
}

function openVaultDb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === 'undefined') return Promise.resolve(null);
  return new Promise((resolve) => {
    try {
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE_PROJECTS)) {
          db.createObjectStore(STORE_PROJECTS, { keyPath: 'id' });
        }
        if (!db.objectStoreNames.contains(STORE_GLOSSARY)) {
          db.createObjectStore(STORE_GLOSSARY, { keyPath: 'id' });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

export async function loadAllProjects(): Promise<ProjectWorkspace[]> {
  const db = await openVaultDb();
  if (!db) {
    try {
      const raw = localStorage.getItem(FALLBACK_KEY);
      return raw ? (JSON.parse(raw) as ProjectWorkspace[]) : [];
    } catch {
      return [];
    }
  }
  return new Promise((resolve) => {
    const tx = db.transaction(STORE_PROJECTS, 'readonly');
    const req = tx.objectStore(STORE_PROJECTS).getAll();
    req.onsuccess = () => {
      const list = (req.result as ProjectWorkspace[]).sort((a, b) => b.updatedAt - a.updatedAt);
      resolve(list);
    };
    req.onerror = () => resolve([]);
  });
}

export async function saveProject(project: ProjectWorkspace): Promise<void> {
  // Enforce 1A privacy rule: never persist raw Excel numeric snapshots into IndexedDB / localStorage
  const sanitized = { ...(project as ProjectWorkspace & { _sessionExcelSnapshots?: unknown }) };
  delete sanitized._sessionExcelSnapshots;
  const updated: ProjectWorkspace = { ...sanitized, updatedAt: Date.now() };
  const db = await openVaultDb();
  if (!db) {
    const list = await loadAllProjects();
    const next = list.filter((p) => p.id !== updated.id);
    next.unshift(updated);
    localStorage.setItem(FALLBACK_KEY, JSON.stringify(next));
    return;
  }
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE_PROJECTS, 'readwrite');
    tx.objectStore(STORE_PROJECTS).put(updated);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

export async function deleteProject(projectId: string): Promise<void> {
  const db = await openVaultDb();
  if (!db) {
    const list = await loadAllProjects();
    localStorage.setItem(
      FALLBACK_KEY,
      JSON.stringify(list.filter((p) => p.id !== projectId))
    );
    return;
  }
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE_PROJECTS, 'readwrite');
    tx.objectStore(STORE_PROJECTS).delete(projectId);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

/* ==================== Global Reusable Glossary (Cross-Project Dictionary) ==================== */

export async function loadGlossary(): Promise<ReusableGlossaryEntry[]> {
  const db = await openVaultDb();
  if (!db) {
    try {
      const raw = localStorage.getItem(GLOSSARY_FALLBACK_KEY);
      return raw ? (JSON.parse(raw) as ReusableGlossaryEntry[]) : [];
    } catch {
      return [];
    }
  }
  return new Promise((resolve) => {
    const tx = db.transaction(STORE_GLOSSARY, 'readonly');
    const req = tx.objectStore(STORE_GLOSSARY).getAll();
    req.onsuccess = () => {
      const list = (req.result as ReusableGlossaryEntry[]).sort((a, b) => b.updatedAt - a.updatedAt);
      resolve(list);
    };
    req.onerror = () => resolve([]);
  });
}

export async function saveGlossary(entries: ReusableGlossaryEntry[]): Promise<void> {
  const db = await openVaultDb();
  if (!db) {
    try {
      localStorage.setItem(GLOSSARY_FALLBACK_KEY, JSON.stringify(entries));
    } catch {
      // ignore
    }
    return;
  }
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE_GLOSSARY, 'readwrite');
    const store = tx.objectStore(STORE_GLOSSARY);
    store.clear();
    for (const item of entries) {
      store.put(item);
    }
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

/** Promote one or more project entities (including merged aliases) into the global reusable glossary */
export function mergeEntitiesIntoGlossary(
  glossary: ReusableGlossaryEntry[],
  entities: EntityEntry[]
): ReusableGlossaryEntry[] {
  const next = glossary.map((g) => ({ ...g, aliases: [...g.aliases] }));
  const now = Date.now();

  for (const ent of entities) {
    const cleanCanonical = ent.canonical.trim();
    if (!cleanCanonical) continue;
    const existingIdx = next.findIndex(
      (g) => g.canonical === cleanCanonical || g.aliases.includes(cleanCanonical)
    );
    if (existingIdx !== -1) {
      const target = next[existingIdx];
      const mergedAliases = new Set([...target.aliases, ...ent.aliases]);
      mergedAliases.delete(target.canonical);
      target.aliases = [...mergedAliases];
      target.updatedAt = now;
    } else {
      next.unshift({
        id: `gl_${now.toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
        category: ent.category,
        canonical: cleanCanonical,
        aliases: [...ent.aliases],
        updatedAt: now,
      });
    }
  }
  return next;
}

/**
 * Apply global reusable glossary entries into a target project.
 * Reuses canonical + aliases while generating fresh isolated placeholders for the target project!
 */
export function applyGlossaryToProject(
  project: ProjectWorkspace,
  glossaryItems: ReusableGlossaryEntry[]
): { project: ProjectWorkspace; addedCount: number } {
  const nextEntities = project.entities.map((e) => ({ ...e, aliases: [...e.aliases] }));
  let addedCount = 0;

  for (const g of glossaryItems) {
    const existing = nextEntities.find(
      (e) => e.canonical === g.canonical || e.aliases.includes(g.canonical)
    );
    if (existing) {
      const mergedAliases = new Set([...existing.aliases, ...g.aliases]);
      mergedAliases.delete(existing.canonical);
      existing.aliases = [...mergedAliases];
      continue;
    }

    const entry: EntityEntry = {
      id: `ent_gl_${Math.random().toString(36).slice(2, 10)}`,
      category: g.category,
      canonical: g.canonical,
      aliases: [...g.aliases],
      placeholder: nextPlaceholder(g.category, nextEntities),
      enabled: true,
      source: 'glossary',
    };
    nextEntities.push(entry);
    addedCount += 1;
  }

  return {
    project: { ...project, entities: nextEntities, updatedAt: Date.now() },
    addedCount,
  };
}

export async function wipeAllLocalVaultData(): Promise<void> {
  try {
    localStorage.removeItem(FALLBACK_KEY);
    localStorage.removeItem(GLOSSARY_FALLBACK_KEY);
  } catch {
    // ignore
  }
  const db = await openVaultDb();
  if (!db) return;
  await new Promise<void>((resolve) => {
    const tx = db.transaction([STORE_PROJECTS, STORE_GLOSSARY], 'readwrite');
    tx.objectStore(STORE_PROJECTS).clear();
    tx.objectStore(STORE_GLOSSARY).clear();
    tx.oncomplete = () => resolve();
    tx.onerror = () => resolve();
  });
}

/* ==================== Web Crypto PBKDF2 + AES-GCM Encrypted Vault Export / Import ==================== */

interface EncryptedVaultEnvelope {
  format: 'data-mask-vault-v1';
  kdf: 'PBKDF2-SHA256';
  iterations: number;
  cipher: 'AES-256-GCM';
  exportedAt: string;
  salt: string;
  iv: string;
  ciphertext: string;
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

function base64ToBytes(b64: string): Uint8Array<ArrayBuffer> {
  const binary = atob(b64);
  const buffer = new ArrayBuffer(binary.length);
  const out = new Uint8Array(buffer);
  for (let i = 0; i < binary.length; i++) {
    out[i] = binary.charCodeAt(i);
  }
  return out;
}

async function deriveAesKey(
  password: string,
  salt: Uint8Array<ArrayBuffer>,
  iterations: number
): Promise<CryptoKey> {
  const enc = new TextEncoder();
  const baseKey = await crypto.subtle.importKey('raw', enc.encode(password), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey(
    { name: 'PBKDF2', salt, iterations, hash: 'SHA-256' },
    baseKey,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt']
  );
}

export async function exportEncryptedVault(
  project: ProjectWorkspace,
  password: string,
  excelSnapshots?: ExcelNumericSnapshot[]
): Promise<string> {
  if (!password || password.length < 4) {
    throw new Error('加密密码至少需要 4 位字符');
  }
  const iterations = 120000;
  const salt = new Uint8Array(new ArrayBuffer(16));
  const iv = new Uint8Array(new ArrayBuffer(12));
  crypto.getRandomValues(salt);
  crypto.getRandomValues(iv);

  const key = await deriveAesKey(password, salt, iterations);
  const payload =
    excelSnapshots && excelSnapshots.length > 0
      ? { ...project, _sessionExcelSnapshots: excelSnapshots }
      : project;
  const plainBytes = new TextEncoder().encode(JSON.stringify(payload));
  const cipherBuf = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, plainBytes);

  const envelope: EncryptedVaultEnvelope = {
    format: 'data-mask-vault-v1',
    kdf: 'PBKDF2-SHA256',
    iterations,
    cipher: 'AES-256-GCM',
    exportedAt: new Date().toISOString(),
    salt: bytesToBase64(salt),
    iv: bytesToBase64(iv),
    ciphertext: bytesToBase64(new Uint8Array(cipherBuf)),
  };
  return JSON.stringify(envelope, null, 2);
}

export async function importEncryptedVaultWithSnapshots(
  jsonText: string,
  password: string
): Promise<{ project: ProjectWorkspace; excelSnapshots: ExcelNumericSnapshot[] }> {
  let envelope: EncryptedVaultEnvelope;
  try {
    envelope = JSON.parse(jsonText) as EncryptedVaultEnvelope;
  } catch {
    throw new Error('文件格式无效，请选择 data-mask 导出的 .dmvault 备份文件');
  }
  if (envelope.format !== 'data-mask-vault-v1' || !envelope.salt || !envelope.iv || !envelope.ciphertext) {
    throw new Error('不支持的加密字典版本或文件已损坏');
  }

  const salt = base64ToBytes(envelope.salt);
  const iv = base64ToBytes(envelope.iv);
  const cipherBytes = base64ToBytes(envelope.ciphertext);
  const key = await deriveAesKey(password, salt, envelope.iterations || 120000);

  try {
    const plainBuf = await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, key, cipherBytes);
    const parsed = JSON.parse(new TextDecoder().decode(plainBuf)) as ProjectWorkspace & {
      _sessionExcelSnapshots?: ExcelNumericSnapshot[];
    };
    if (!parsed || !Array.isArray(parsed.entities)) {
      throw new Error('解密后的数据结构不完整');
    }
    const newId = `proj_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
    const rawSnapshots = Array.isArray(parsed._sessionExcelSnapshots) ? parsed._sessionExcelSnapshots : [];
    const excelSnapshots: ExcelNumericSnapshot[] = rawSnapshots
      .filter((s) => s && typeof s.snapshotId === 'string' && s.cells && typeof s.cells === 'object')
      .map((s) => ({ ...s, projectId: newId }));

    const cleanProject = { ...parsed };
    delete cleanProject._sessionExcelSnapshots;

    return {
      project: {
        ...cleanProject,
        id: newId,
        updatedAt: Date.now(),
      },
      excelSnapshots,
    };
  } catch {
    throw new Error('解密失败：密码错误或备份文件已被篡改');
  }
}

export async function importEncryptedVault(jsonText: string, password: string): Promise<ProjectWorkspace> {
  const { project } = await importEncryptedVaultWithSnapshots(jsonText, password);
  return project;
}
