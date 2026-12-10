export type DesktopUpdateMode = 'manual' | 'realtime';

export interface DesktopOtaState {
  status:
    | 'idle'
    | 'checking'
    | 'up-to-date'
    | 'available'
    | 'downloading'
    | 'ready'
    | 'shell-update'
    | 'error';
  updateMode: DesktopUpdateMode;
  shellVersion: string;
  currentWebVersion: string;
  latestWebVersion?: string | null;
  progress?: number;
  downloadedFiles?: number;
  totalFiles?: number;
  notes?: string;
  error?: string | null;
  lastCheckedAt?: number | null;
  shellUpdate?: {
    version: string;
    notes?: string;
    dmgUrl?: string;
    dmgSize?: number;
  } | null;
}

export interface DesktopModelSlotState {
  installed: boolean;
  totalBytes: number;
  installedAt?: number | null;
}

export interface DesktopModelsState {
  fast: DesktopModelSlotState;
  deep: DesktopModelSlotState;
}

export interface DesktopModelProgress {
  tier: 'fast' | 'deep';
  status: 'downloading' | 'done' | 'cancelled' | 'error';
  progress: number;
  file?: string;
  downloadedBytes?: number;
  totalBytes?: number;
  message?: string;
}

export interface AppDesktopBridge {
  isDesktop: boolean;
  platform: string;
  shellVersion: string;
  ota: {
    getState: () => Promise<DesktopOtaState>;
    checkForUpdates: (opts?: { autoInstall?: boolean }) => Promise<DesktopOtaState>;
    downloadAndInstall: () => Promise<DesktopOtaState>;
    setUpdateMode: (mode: DesktopUpdateMode) => Promise<DesktopOtaState>;
    markHealthy: () => Promise<DesktopOtaState>;
    reloadToLatest: () => Promise<DesktopOtaState>;
    openShellDownload: () => Promise<void>;
    onStateChange: (listener: (state: DesktopOtaState) => void) => () => void;
  };
  models: {
    getState: () => Promise<DesktopModelsState>;
    downloadModel: (tier: 'fast' | 'deep') => Promise<DesktopModelsState>;
    cancelDownload: () => Promise<void>;
    removeModel: (tier: 'fast' | 'deep' | 'all') => Promise<DesktopModelsState>;
    onProgress: (listener: (progress: DesktopModelProgress) => void) => () => void;
  };
}

declare global {
  interface Window {
    __APP_DESKTOP__?: AppDesktopBridge;
    umami?: {
      track: (eventName: string, props?: Record<string, string | number | boolean>) => void;
    };
  }
}

export function getDesktopBridge(): AppDesktopBridge | null {
  if (typeof window === 'undefined') return null;
  return window.__APP_DESKTOP__?.isDesktop ? window.__APP_DESKTOP__ : null;
}

export function isDesktopApp(): boolean {
  return Boolean(getDesktopBridge());
}
