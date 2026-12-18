import type { EntityEntry, HiddenAreaReport, MoneyScaleConfig, TextSpan } from '../core/types';

export type ProtectionMode = 'confirm' | 'auto' | 'paused';

export type SupportedClientId = 'claude-code' | 'cursor' | 'antigravity' | 'codex';

export interface HubConfig {
  enabled: boolean;
  mode: ProtectionMode;
  vaultDir: string;
  protectedExtensions: string[];
  protectedDirs: string[];
  allowDirs: string[];
  defaultProjectName: string;
  hubPort: number;
}

export type TicketStatus = 'pending' | 'approved' | 'rejected';

export interface ApprovalTicket {
  ticketId: string;
  status: TicketStatus;
  client: string;
  sessionId?: string;
  projectName: string;
  filePath: string;
  fileName: string;
  fileKind: 'text' | 'docx' | 'xlsx' | 'pdf';
  /** Original plaintext kept strictly locally ONLY while status === 'pending'; scrubbed immediately on approve/reject */
  originalText?: string;
  maskedText: string;
  entities: EntityEntry[];
  spans: TextSpan[];
  moneyScale: MoneyScaleConfig;
  maskDates: boolean;
  hiddenReport?: HiddenAreaReport;
  importWarnings?: string[];
  rejectReason?: string;
  createdAt: number;
  resolvedAt?: number;
}

export type AuditStatus =
  | 'masked_approved'
  | 'masked_auto'
  | 'blocked_pending'
  | 'rejected'
  | 'direct_unmasked'
  | 'restored_to_file';

export interface AuditRecord {
  id: string;
  timestamp: number;
  client: string;
  tool: string;
  sessionId?: string;
  filePath: string;
  displayName: string;
  status: AuditStatus;
  entityCount?: number;
  hiddenCleanedCount?: number;
  projectName?: string;
  ticketId?: string;
  detail?: string;
}

export interface VaultEntry {
  vaultId: string;
  ext: string;
  sizeBytes: number;
  updatedAt: number;
  /** Real file path is kept internal; never exposed to model via list_vault_files */
  realPath?: string;
}

export interface ClientConnectorStatus {
  id: SupportedClientId;
  name: string;
  installed: boolean;
  supportsHook: boolean;
  configPath: string;
  note: string;
}
