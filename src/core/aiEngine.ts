import { getDesktopBridge } from './desktopBridge';
import type {
  AiEngineState,
  AiMirrorMode,
  AiModelId,
  AiModelTier,
  RawDetection,
  VerifiedModelRecord,
} from './types';

export interface AiModelOption {
  id: AiModelId;
  tier: AiModelTier;
  shortBadge: string;
  name: string;
  sizeLabel: string;
  speedLabel: string;
  focus: string;
  requiresWebGpu: boolean;
}

export const FAST_AI_MODEL_ID: AiModelId = 'DrDavidH/firm-redact-uer-cluener2020-int8';
export const DEEP_AI_MODEL_ID: AiModelId = 'mlc-ai/Qwen2.5-1.5B-Instruct-q4f16_1-MLC';

export const AI_MODELS: AiModelOption[] = [
  {
    id: FAST_AI_MODEL_ID,
    tier: 'fast',
    shortBadge: '轻快档',
    name: '中文商业专精版（推荐）',
    sizeLabel: '约 98 MB · 仅首次缓存',
    speedLabel: '所有电脑通用 · 秒级扫描',
    focus: '专为中文商业文稿优化，补抓裸人名、无后缀商业简称（如红杉资本、高盛、腾讯）与完整办公地址',
    requiresWebGpu: false,
  },
  {
    id: DEEP_AI_MODEL_ID,
    tier: 'deep',
    shortBadge: '深度档',
    name: '本地中文大模型增强版',
    sizeLabel: '约 840 MB · 支持断点续传',
    speedLabel: '需显卡硬件加速 · 深度理解语境',
    focus: '在你的电脑本地运行中文大模型，擅长识破隐蔽项目代号与复杂商法指代，内置原文逐字核验防编造',
    requiresWebGpu: true,
  },
];

export function getModelOption(modelId: AiModelId): AiModelOption {
  return AI_MODELS.find((m) => m.id === modelId) || AI_MODELS[0];
}

const VERIFY_MAP_STORAGE_KEY = 'data-mask-ai-verified-v2';
const PREF_STORAGE_KEY = 'data-mask-ai-pref-v2';

interface StoredAiPrefs {
  modelId?: AiModelId;
  mirrorMode?: AiMirrorMode;
  autoScanOnImport?: boolean;
}

function readVerifiedMap(): Partial<Record<AiModelId, VerifiedModelRecord>> {
  try {
    const raw = localStorage.getItem(VERIFY_MAP_STORAGE_KEY);
    if (!raw) return {};
    return JSON.parse(raw) as Partial<Record<AiModelId, VerifiedModelRecord>>;
  } catch {
    return {};
  }
}

function writeVerifiedMap(map: Partial<Record<AiModelId, VerifiedModelRecord>>) {
  try {
    localStorage.setItem(VERIFY_MAP_STORAGE_KEY, JSON.stringify(map));
  } catch {
    // ignore
  }
}

function readPrefs(): StoredAiPrefs {
  try {
    const raw = localStorage.getItem(PREF_STORAGE_KEY);
    if (!raw) return {};
    return JSON.parse(raw) as StoredAiPrefs;
  } catch {
    return {};
  }
}

function writePrefs(prefs: StoredAiPrefs) {
  try {
    localStorage.setItem(PREF_STORAGE_KEY, JSON.stringify(prefs));
  } catch {
    // ignore
  }
}

type StateListener = (state: AiEngineState) => void;

export class LocalAiEngine {
  private worker: Worker | null = null;
  private listeners = new Set<StateListener>();
  private pending = new Map<
    string,
    { resolve: (val: unknown) => void; reject: (err: Error) => void }
  >();
  private activeDetectRequestId: string | null = null;
  private state: AiEngineState;

  constructor() {
    const prefs = typeof window !== 'undefined' ? readPrefs() : {};
    const validIds = new Set<AiModelId>(AI_MODELS.map((m) => m.id));
    const initialModel: AiModelId =
      prefs.modelId && validIds.has(prefs.modelId) ? prefs.modelId : FAST_AI_MODEL_ID;
    const mirrorMode: AiMirrorMode = prefs.mirrorMode || 'auto';
    const autoScanOnImport = prefs.autoScanOnImport ?? true;
    const verifiedModels = typeof window !== 'undefined' ? readVerifiedMap() : {};
    const meta = verifiedModels[initialModel];
    const opt = getModelOption(initialModel);

    this.state = {
      status: 'idle',
      modelId: initialModel,
      tier: opt.tier,
      mirrorMode,
      device: meta?.device || 'unknown',
      webgpuAvailable: null,
      webgpuF16: false,
      autoScanOnImport,
      progress: meta ? 100 : 0,
      cached: Boolean(meta),
      verified: Boolean(meta),
      verifiedAt: meta?.verifiedAt,
      verifiedModels,
      message: meta
        ? `${opt.shortBadge}已缓存并通过自检（点击扫描或导入文档即可离线运行）`
        : `未开启（${opt.shortBadge} ${opt.sizeLabel}，首次自动选最快线路缓存，完成后断网可用）`,
    };

    if (typeof window !== 'undefined') {
      void this.detectWebGpuSupport();
    }
  }

  private async detectWebGpuSupport() {
    try {
      const nav = navigator as Navigator & {
        gpu?: {
          requestAdapter: () => Promise<{ features?: { has: (f: string) => boolean } } | null>;
        };
      };
      if (!nav?.gpu) {
        this.emit({ webgpuAvailable: false, webgpuF16: false });
        return;
      }
      const adapter = await nav.gpu.requestAdapter();
      const available = Boolean(adapter);
      const webgpuF16 = Boolean(adapter?.features && adapter.features.has('shader-f16'));
      this.emit({ webgpuAvailable: available, webgpuF16 });
    } catch {
      this.emit({ webgpuAvailable: false, webgpuF16: false });
    }
  }

  getState(): AiEngineState {
    return { ...this.state, verifiedModels: { ...this.state.verifiedModels } };
  }

  subscribe(listener: StateListener): () => void {
    this.listeners.add(listener);
    listener(this.getState());
    return () => {
      this.listeners.delete(listener);
    };
  }

  private emit(patch: Partial<AiEngineState>) {
    this.state = { ...this.state, ...patch };
    const snap = this.getState();
    for (const fn of this.listeners) fn(snap);
  }

  setAutoScanOnImport(enabled: boolean) {
    writePrefs({
      modelId: this.state.modelId,
      mirrorMode: this.state.mirrorMode,
      autoScanOnImport: enabled,
    });
    this.emit({ autoScanOnImport: enabled });
  }

  setConfig(modelId: AiModelId, mirrorMode: AiMirrorMode) {
    const changedModel = modelId !== this.state.modelId;
    const opt = getModelOption(modelId);
    const meta = this.state.verifiedModels[modelId];
    writePrefs({
      modelId,
      mirrorMode,
      autoScanOnImport: this.state.autoScanOnImport,
    });
    this.emit({
      modelId,
      tier: opt.tier,
      mirrorMode,
      ...(changedModel
        ? {
            status: 'idle',
            device: meta?.device || 'unknown',
            progress: meta ? 100 : 0,
            cached: Boolean(meta),
            verified: Boolean(meta),
            verifiedAt: meta?.verifiedAt,
            message: meta
              ? `${opt.shortBadge}已在本机缓存并通过校验，点击即可离线扫描`
              : `已切换至${opt.shortBadge}（${opt.sizeLabel}），点击开启后将自动测速缓存并校验`,
          }
        : {}),
    });
  }

  cancelScan() {
    if (this.worker && this.activeDetectRequestId) {
      this.worker.postMessage({ type: 'cancel', requestId: this.activeDetectRequestId });
      this.emit({
        message: '正在中止当前扫描（当前分段结束后停止）…',
      });
    }
  }

  /** Abort an ongoing model probe/download/verify and cleanly reset worker */
  cancelDownload() {
    const desktop = getDesktopBridge();
    if (desktop?.models) {
      desktop.models.cancelDownload().catch(() => {});
    }
    if (this.worker) {
      this.worker.terminate();
      this.worker = null;
    }
    for (const [, req] of this.pending) {
      req.reject(new Error('用户已取消下载'));
    }
    this.pending.clear();
    this.activeDetectRequestId = null;
    const opt = getModelOption(this.state.modelId);
    const meta = this.state.verifiedModels[this.state.modelId];
    this.emit({
      status: 'idle',
      progress: meta ? 100 : 0,
      progressFile: '',
      cached: Boolean(meta),
      verified: Boolean(meta),
      message: meta
        ? `${opt.shortBadge}已在本机缓存，随时可离线扫描`
        : '已取消下载，你可继续使用规则模式，或随时重新开启。',
    });
  }

  private ensureWorker(): Worker {
    if (this.worker) return this.worker;
    const worker = new Worker(new URL('./aiWorker.ts', import.meta.url), {
      type: 'module',
    });
    worker.onmessage = (event: MessageEvent) => {
      const data = event.data;

      if (data.type === 'mirror_selected') {
        const label =
          data.activeMirror === 'cache'
            ? '本机已缓存模型'
            : data.activeMirror === 'r2'
            ? 'R2 全球加速节点'
            : data.activeMirror === 'bundled'
            ? '本站高速节点'
            : data.activeMirror === 'hf-mirror'
            ? '国内加速线路'
            : '官方线路';
        const ms = data.latencyMs ? `（${data.latencyMs}ms）` : '';
        this.emit({
          activeMirror: data.activeMirror,
          mirrorLatencyMs: data.latencyMs,
          message:
            data.activeMirror === 'cache'
              ? '命中本机已缓存模型，正在离线快速载入…'
              : `已接入${label}${ms}，正在下载并缓存到浏览器本地…`,
        });
        return;
      }

      if (data.type === 'progress') {
        const opt = getModelOption(this.state.modelId);
        let msg = data.file || '';
        if (data.status === 'probing') {
          msg = '正在自动检测网络环境，匹配最快下载线路…';
        } else if (data.status === 'verifying') {
          msg = '下载完成，正在执行文件完整性与本地推理自检…';
        } else if (data.status === 'running') {
          msg = `${data.file || `${opt.shortBadge}扫描中（${data.progress}%）`}`;
        } else if (this.state.activeMirror === 'cache') {
          msg = data.file || `正在从本机缓存载入${opt.shortBadge}（${data.progress}%）`;
        } else {
          const mirrorTag =
            this.state.activeMirror === 'r2'
              ? 'R2 全球加速节点'
              : this.state.activeMirror === 'bundled'
              ? '本站高速节点'
              : this.state.activeMirror === 'hf-mirror'
              ? '国内加速线路'
              : this.state.activeMirror === 'hf'
              ? '官方线路'
              : '最优线路';
          const sizeDetail = data.file ? ` · ${data.file}` : '';
          msg = `正在缓存${opt.shortBadge}至本机（${data.progress}%${sizeDetail} · ${mirrorTag}）`;
        }
        this.emit({
          status: data.status,
          progress: data.progress ?? 0,
          progressFile: data.file || '',
          message: msg,
        });
        return;
      }

      if (data.type === 'init_done') {
        const req = this.pending.get(data.requestId);
        this.pending.delete(data.requestId);
        const device: 'webgpu' | 'wasm' = data.device === 'webgpu' ? 'webgpu' : 'wasm';
        const verifiedAt = data.verifiedAt || Date.now();
        const modelId = (data.modelId || this.state.modelId) as AiModelId;
        const opt = getModelOption(modelId);
        const nextMap: Partial<Record<AiModelId, VerifiedModelRecord>> = {
          ...this.state.verifiedModels,
          [modelId]: { verifiedAt, device },
        };
        writeVerifiedMap(nextMap);
        this.emit({
          status: 'ready',
          device,
          progress: 100,
          cached: true,
          verified: true,
          verifiedAt,
          verifiedModels: nextMap,
          message: `${opt.shortBadge}已校验就绪（${device === 'webgpu' ? 'WebGPU 加速' : '本地 WASM'} · 断网可用 · 0 KB 出网）`,
        });
        req?.resolve(true);
        return;
      }

      if (data.type === 'detect_done') {
        const req = this.pending.get(data.requestId);
        this.pending.delete(data.requestId);
        if (this.activeDetectRequestId === data.requestId) {
          this.activeDetectRequestId = null;
        }
        const device: 'webgpu' | 'wasm' = data.device === 'webgpu' ? 'webgpu' : 'wasm';
        const verifiedAt = data.verifiedAt || this.state.verifiedAt || Date.now();
        const modelId = (data.modelId || this.state.modelId) as AiModelId;
        const opt = getModelOption(modelId);
        const nextMap: Partial<Record<AiModelId, VerifiedModelRecord>> = {
          ...this.state.verifiedModels,
          [modelId]: { verifiedAt, device },
        };
        writeVerifiedMap(nextMap);
        const count = data.detections?.length || 0;
        this.emit({
          status: 'ready',
          device,
          progress: 100,
          cached: true,
          verified: true,
          verifiedAt,
          verifiedModels: nextMap,
          message: data.cancelled
            ? `${opt.shortBadge}扫描已手动停止（已保留已扫描段检出的 ${count} 处候选）`
            : `${opt.shortBadge}扫描完成，共检出 ${count} 处候选实体`,
        });
        req?.resolve(data.detections as RawDetection[]);
        return;
      }

      if (data.type === 'cache_cleared') {
        const req = this.pending.get(data.requestId);
        this.pending.delete(data.requestId);
        writeVerifiedMap({});
        this.emit({
          status: 'idle',
          progress: 0,
          cached: false,
          verified: false,
          verifiedAt: undefined,
          verifiedModels: {},
          message: '已清理本机全部模型缓存，下次启用将重新自动选源并校验',
        });
        req?.resolve(true);
        return;
      }

      if (data.type === 'error') {
        const req = this.pending.get(data.requestId);
        this.pending.delete(data.requestId);
        if (this.activeDetectRequestId === data.requestId) {
          this.activeDetectRequestId = null;
        }
        const rawMsg = String(data.message || '本地模型执行出错');
        const friendlyMsg =
          /cors|failed to fetch|networkerror|load failed|timeout/i.test(rawMsg)
            ? '当前网络暂时无法直连模型下载线路，你可先继续使用基础规则模式，或展开下方「高级选项」切换下载线路后重试。'
            : rawMsg;
        this.emit({
          status: 'error',
          message: friendlyMsg,
        });
        req?.reject(new Error(friendlyMsg));
      }
    };

    worker.onerror = (err) => {
      this.activeDetectRequestId = null;
      this.emit({
        status: 'error',
        message: `本地推理线程异常：${err.message || '请刷新重试'}`,
      });
    };

    this.worker = worker;
    return worker;
  }

  private async ensureDesktopModelOnDisk(): Promise<void> {
    const desktop = getDesktopBridge();
    if (!desktop?.models) return;
    const opt = getModelOption(this.state.modelId);
    const modelsState = await desktop.models.getState();
    if (modelsState[opt.tier]?.installed) return;

    this.emit({
      status: 'downloading',
      activeMirror: 'r2',
      progress: 4,
      message: `正在从 R2 高速节点下载${opt.shortBadge}到本机应用目录…`,
    });

    const unsub = desktop.models.onProgress((p) => {
      if (p.tier !== opt.tier) return;
      if (p.status === 'downloading') {
        const mbDetail =
          p.downloadedBytes && p.totalBytes
            ? ` · ${Math.round(p.downloadedBytes / 1048576)} / ${Math.round(p.totalBytes / 1048576)} MB`
            : p.file
            ? ` · ${p.file}`
            : '';
        this.emit({
          status: 'downloading',
          activeMirror: 'r2',
          progress: Math.max(5, Math.min(92, p.progress)),
          message: `正在从 R2 高速节点下载${opt.shortBadge}（${p.progress}%${mbDetail}）`,
        });
      }
    });

    try {
      await desktop.models.downloadModel(opt.tier);
    } finally {
      unsub();
    }
  }

  async init(): Promise<void> {
    try {
      await this.ensureDesktopModelOnDisk();
    } catch (err) {
      const msg = err instanceof Error ? err.message : '模型下载中断';
      if (msg.includes('取消')) {
        this.emit({ status: 'idle', progress: 0, message: '已取消下载，可继续使用规则模式。' });
        return;
      }
      this.emit({ status: 'error', message: msg });
      throw err;
    }

    const worker = this.ensureWorker();
    const requestId = `req_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    this.emit({
      status: 'probing',
      progress: 2,
      message: '正在载入本地 AI 引擎并执行自检…',
    });

    await new Promise<void>((resolve, reject) => {
      this.pending.set(requestId, {
        resolve: () => resolve(),
        reject,
      });
      worker.postMessage({
        type: 'init',
        requestId,
        modelId: this.state.modelId,
        mirrorMode: this.state.mirrorMode,
      });
    });
  }

  async detect(text: string): Promise<RawDetection[]> {
    if (!text.trim()) return [];
    await this.ensureDesktopModelOnDisk();
    const worker = this.ensureWorker();
    const requestId = `req_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    this.activeDetectRequestId = requestId;
    const opt = getModelOption(this.state.modelId);
    this.emit({
      status: this.state.verified ? 'running' : 'probing',
      progress: 5,
      message: this.state.verified
        ? `${opt.shortBadge}正在浏览器本地扫描文档…`
        : `首次启用${opt.shortBadge}：正在自动测速选源并缓存模型…`,
    });

    return new Promise<RawDetection[]>((resolve, reject) => {
      this.pending.set(requestId, {
        resolve: (val) => resolve(val as RawDetection[]),
        reject,
      });
      worker.postMessage({
        type: 'detect',
        requestId,
        text,
        modelId: this.state.modelId,
        mirrorMode: this.state.mirrorMode,
      });
    });
  }

  async clearCache(): Promise<void> {
    const desktop = getDesktopBridge();
    if (desktop?.models) {
      await desktop.models.removeModel('all').catch(() => {});
    }
    const worker = this.ensureWorker();
    const requestId = `req_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    await new Promise<void>((resolve, reject) => {
      this.pending.set(requestId, {
        resolve: () => resolve(),
        reject,
      });
      worker.postMessage({ type: 'clear_cache', requestId });
    });
  }
}

export const localAiEngine = new LocalAiEngine();
