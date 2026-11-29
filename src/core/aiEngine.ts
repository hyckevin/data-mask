import type { AiEngineState, AiMirrorMode, AiModelId, RawDetection } from './types';

export const AI_MODELS: Array<{
  id: AiModelId;
  name: string;
  sizeLabel: string;
  focus: string;
}> = [
  {
    id: 'Xenova/bert-base-multilingual-cased-ner-hrl',
    name: '中文职场文档增强引擎（默认推荐）',
    sizeLabel: '约 170 MB · 仅首次缓存',
    focus: '自动补抓规则漏掉的中文公司、人名与机构名称',
  },
  {
    id: 'CheezOne/pii-detector-cjk-small',
    name: '精细个人隐私引擎（备用）',
    sizeLabel: '约 219 MB · 仅首次缓存',
    focus: '强化中日韩姓名、住址、头衔与证件类隐私识别',
  },
];

const VERIFY_STORAGE_KEY = 'data-mask-ai-verified-v1';

interface VerifiedCacheMeta {
  modelId: AiModelId;
  verifiedAt: number;
  device: 'webgpu' | 'wasm';
}

function readVerifiedMeta(modelId: AiModelId): VerifiedCacheMeta | null {
  try {
    const raw = localStorage.getItem(VERIFY_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as VerifiedCacheMeta;
    return parsed.modelId === modelId ? parsed : null;
  } catch {
    return null;
  }
}

function writeVerifiedMeta(meta: VerifiedCacheMeta | null) {
  try {
    if (!meta) localStorage.removeItem(VERIFY_STORAGE_KEY);
    else localStorage.setItem(VERIFY_STORAGE_KEY, JSON.stringify(meta));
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
  private state: AiEngineState;

  constructor() {
    const defaultModel: AiModelId = 'Xenova/bert-base-multilingual-cased-ner-hrl';
    const meta = typeof window !== 'undefined' ? readVerifiedMeta(defaultModel) : null;
    this.state = {
      status: 'idle',
      modelId: defaultModel,
      mirrorMode: 'auto',
      device: meta?.device || 'unknown',
      progress: meta ? 100 : 0,
      cached: Boolean(meta),
      verified: Boolean(meta),
      verifiedAt: meta?.verifiedAt,
      message: meta
        ? '本机已缓存并通过完整性自检（点击扫描即可离线运行）'
        : '未开启（开启时自动选最快线路缓存至本机，完成后断网可用）',
    };
  }

  getState(): AiEngineState {
    return { ...this.state };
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

  setConfig(modelId: AiModelId, mirrorMode: AiMirrorMode) {
    const changedModel = modelId !== this.state.modelId;
    const meta = readVerifiedMeta(modelId);
    this.emit({
      modelId,
      mirrorMode,
      ...(changedModel
        ? {
            status: 'idle',
            progress: meta ? 100 : 0,
            cached: Boolean(meta),
            verified: Boolean(meta),
            verifiedAt: meta?.verifiedAt,
            message: meta
              ? '该引擎已在本机缓存并通过校验，点击即可启用'
              : '已切换识别引擎，点击开启后将自动测速缓存并校验',
          }
        : {}),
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
        const label = data.activeMirror === 'hf-mirror' ? '国内加速线路' : '官方线路';
        const ms = data.latencyMs ? `（${data.latencyMs}ms）` : '';
        this.emit({
          activeMirror: data.activeMirror,
          mirrorLatencyMs: data.latencyMs,
          message: `已自动选择${label}${ms}，正在下载并缓存到浏览器本地…`,
        });
        return;
      }

      if (data.type === 'progress') {
        let msg = data.file || '';
        if (data.status === 'probing') {
          msg = '正在自动检测网络环境，匹配最快下载线路…';
        } else if (data.status === 'verifying') {
          msg = '下载完成，正在执行文件完整性与本地推理自检…';
        } else if (data.status === 'running') {
          msg = `本地中文 AI 扫描中（${data.file || `${data.progress}%`}）`;
        } else {
          const mirrorTag =
            this.state.activeMirror === 'hf-mirror'
              ? '国内加速线路'
              : this.state.activeMirror === 'hf'
              ? '官方线路'
              : '最优线路';
          msg = `正在缓存至本机（${data.progress}% · ${mirrorTag}）`;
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
        writeVerifiedMeta({ modelId: this.state.modelId, verifiedAt, device });
        this.emit({
          status: 'ready',
          device,
          progress: 100,
          cached: true,
          verified: true,
          verifiedAt,
          message: '本地中文 AI 已校验就绪（完整无损 · 断网可用 · 0 KB 出网）',
        });
        req?.resolve(true);
        return;
      }

      if (data.type === 'detect_done') {
        const req = this.pending.get(data.requestId);
        this.pending.delete(data.requestId);
        const device: 'webgpu' | 'wasm' = data.device === 'webgpu' ? 'webgpu' : 'wasm';
        const verifiedAt = data.verifiedAt || this.state.verifiedAt || Date.now();
        writeVerifiedMeta({ modelId: this.state.modelId, verifiedAt, device });
        this.emit({
          status: 'ready',
          device,
          progress: 100,
          cached: true,
          verified: true,
          verifiedAt,
          message: `本地 AI 深度扫描完成，额外检出 ${data.detections?.length || 0} 处候选实体`,
        });
        req?.resolve(data.detections as RawDetection[]);
        return;
      }

      if (data.type === 'cache_cleared') {
        const req = this.pending.get(data.requestId);
        this.pending.delete(data.requestId);
        writeVerifiedMeta(null);
        this.emit({
          status: 'idle',
          progress: 0,
          cached: false,
          verified: false,
          verifiedAt: undefined,
          message: '已清理本机模型缓存，下次启用将重新自动选源并校验',
        });
        req?.resolve(true);
        return;
      }

      if (data.type === 'error') {
        const req = this.pending.get(data.requestId);
        this.pending.delete(data.requestId);
        this.emit({
          status: 'error',
          message: data.message || '本地模型执行出错',
        });
        req?.reject(new Error(data.message || '本地模型执行出错'));
      }
    };

    worker.onerror = (err) => {
      this.emit({
        status: 'error',
        message: `本地推理线程异常：${err.message || '请刷新重试'}`,
      });
    };

    this.worker = worker;
    return worker;
  }

  async init(): Promise<void> {
    const worker = this.ensureWorker();
    const requestId = `req_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    this.emit({
      status: 'probing',
      progress: 2,
      message: '正在自动检测网络环境，匹配最快下载线路…',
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
    const worker = this.ensureWorker();
    const requestId = `req_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    this.emit({
      status: this.state.verified ? 'running' : 'probing',
      progress: 5,
      message: this.state.verified
        ? '本地中文 AI 正在浏览器内扫描文档…'
        : '首次启用：正在自动测速选源并缓存模型…',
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
