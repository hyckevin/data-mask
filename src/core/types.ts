export type EntityCategory = 'org' | 'person' | 'proj' | 'money' | 'contact';

export type EntitySource = 'rule' | 'heuristic' | 'ai' | 'manual' | 'glossary';

export interface EntityEntry {
  id: string;
  category: EntityCategory;
  canonical: string;
  aliases: string[];
  placeholder: string;
  enabled: boolean;
  source: EntitySource;
  /** Optional custom numeric value for money entries */
  numericValue?: number;
}

/** Global cross-project reusable dictionary entry (reuses canonical + aliases, assigns fresh isolated placeholders per project) */
export interface ReusableGlossaryEntry {
  id: string;
  category: EntityCategory;
  canonical: string;
  aliases: string[];
  note?: string;
  updatedAt: number;
}

export interface MoneyScaleConfig {
  enabled: boolean;
  factor: number;
}

export interface CustomWordRule {
  id: string;
  term: string;
  category: EntityCategory;
  placeholder?: string;
}

export interface DocHistoryRecord {
  id: string;
  fileName: string;
  kind: DocumentKind;
  entityCount: number;
  updatedAt: number;
}

export interface ProjectWorkspace {
  id: string;
  name: string;
  createdAt: number;
  updatedAt: number;
  entities: EntityEntry[];
  moneyScale: MoneyScaleConfig;
  customRules: CustomWordRule[];
  antiDriftHeader: boolean;
  /** Optional custom template for the LLM anti-drift instruction header */
  antiDriftTemplate?: string;
  /** Optional: detect & mask specific calendar dates (YYYY年MM月DD日 / YYYY-MM-DD), default false */
  maskDates?: boolean;
  docHistory: DocHistoryRecord[];
}

export interface TextSpan {
  start: number;
  end: number;
  text: string;
  category: EntityCategory;
  entityId: string;
  placeholder: string;
  source: EntitySource;
  confidence?: number;
  /** Effective display replacement (may be scaled money or placeholder) */
  replacement: string;
}

export interface RawDetection {
  start: number;
  end: number;
  text: string;
  category: EntityCategory;
  source: EntitySource;
  confidence: number;
}

export type RestoreMatchKind = 'exact' | 'fuzzy' | 'money_scaled' | 'leftover';

export interface RestoreOverride {
  accepted: boolean;
  /** Optional custom replacement text chosen by the user (another entity, alias, or free text) */
  customText?: string;
}

export interface RestoreMatch {
  id: string;
  start: number;
  end: number;
  matchedText: string;
  originalText: string;
  entityId: string;
  category: EntityCategory;
  placeholder: string;
  kind: RestoreMatchKind;
  accepted: boolean;
  /** Effective output text after applying accepted / customText */
  effectiveText: string;
  /** True when user manually edited or swapped this span's replacement */
  isCustomEdited?: boolean;
  reason?: string;
}

export interface RestoreResult {
  matches: RestoreMatch[];
  restoredText: string;
  exactCount: number;
  fuzzyCount: number;
  scaledMoneyCount: number;
  leftoverTokens: string[];
}

export type DocumentKind = 'text' | 'docx' | 'xlsx' | 'pdf';

export interface SheetPreview {
  name: string;
  rows: string[][];
  totalRows: number;
  totalCols: number;
  /** Row/col keys (`${rowIdx}:${colIdx}`) whose Excel number format is percentage or date/time and must not be scaled */
  nonScalableCells?: Record<string, true>;
}

export interface HiddenAreaReport {
  cleanedCount: number;
  cleanedSources: string[];
  mediaCount: number;
  chartCount: number;
  drawingCount: number;
}

export interface ExcelNumericSnapshot {
  snapshotId: string;
  projectId: string;
  factor: number;
  /** Keyed by `${sheetIndex}!${cellRef}` (e.g. "0!C4") so Sheet name masking never breaks lookup */
  cells: Record<string, { originalRaw: string; scaledValue: string }>;
  sheetNames?: string[];
  maskedSheetNames?: string[];
  updatedAt: number;
}

export interface ParsedDocument {
  id: string;
  fileName: string;
  kind: DocumentKind;
  plainText: string;
  rawBuffer?: ArrayBuffer;
  sheets?: SheetPreview[];
  pageCount?: number;
  hiddenReport?: HiddenAreaReport;
  importWarnings?: string[];
  createdAt: number;
}

export type AiModelId =
  | 'DrDavidH/firm-redact-uer-cluener2020-int8'
  | 'mlc-ai/Qwen2.5-1.5B-Instruct-q4f16_1-MLC';

export type AiModelTier = 'fast' | 'deep';

export type AiMirrorMode = 'auto' | 'hf-mirror' | 'hf';

export interface VerifiedModelRecord {
  verifiedAt: number;
  device: 'webgpu' | 'wasm';
}

export interface AiEngineState {
  status: 'idle' | 'probing' | 'downloading' | 'loading' | 'verifying' | 'ready' | 'running' | 'error';
  modelId: AiModelId;
  tier: AiModelTier;
  mirrorMode: AiMirrorMode;
  activeMirror?: 'hf-mirror' | 'hf' | 'bundled' | 'r2' | 'cache';
  mirrorLatencyMs?: number;
  device: 'webgpu' | 'wasm' | 'unknown';
  webgpuAvailable: boolean | null;
  webgpuF16: boolean;
  autoScanOnImport: boolean;
  progress: number;
  progressFile?: string;
  message: string;
  cached: boolean;
  verified: boolean;
  verifiedAt?: number;
  verifiedModels: Partial<Record<AiModelId, VerifiedModelRecord>>;
}

export const CATEGORY_META: Record<
  EntityCategory,
  { label: string; shortLabel: string; tokenPrefix: string; colorVar: string; bgVar: string }
> = {
  org: {
    label: '公司 / 机构',
    shortLabel: '公司',
    tokenPrefix: '公司',
    colorVar: 'var(--ent-org)',
    bgVar: 'var(--ent-org-bg)',
  },
  person: {
    label: '人名 / 联系人',
    shortLabel: '人名',
    tokenPrefix: '高管',
    colorVar: 'var(--ent-person)',
    bgVar: 'var(--ent-person-bg)',
  },
  proj: {
    label: '项目 / 代号',
    shortLabel: '项目',
    tokenPrefix: '项目',
    colorVar: 'var(--ent-proj)',
    bgVar: 'var(--ent-proj-bg)',
  },
  money: {
    label: '金额 / 财务数',
    shortLabel: '金额',
    tokenPrefix: '金额',
    colorVar: 'var(--ent-money)',
    bgVar: 'var(--ent-money-bg)',
  },
  contact: {
    label: '联系 / 证件 / 地址',
    shortLabel: '联系',
    tokenPrefix: '联络',
    colorVar: 'var(--ent-contact)',
    bgVar: 'var(--ent-contact-bg)',
  },
};
