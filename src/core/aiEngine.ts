import type { AiEngineState, AiMirrorMode, AiModelId, RawDetection } from './types';

export const AI_MODELS: Array<{
  id: AiModelId;
  name: string;
  sizeLabel: string;
  focus: string;
}> = [
  {
    id: 'Xenova/bert-base-multilingual-cased-ner-hrl',
    name: '中文职场实体模型（多语 NER）',
    sizeLabel: '约 170 MB · q8 量化',
    focus: '专长识别规则漏抓的中文公司/机构（ORG）、人名（PER）与地点（LOC）',
  },
  {
    id: 'CheezOne/pii-detector-cjk-small',
    name: 'CJK 个人隐私模型（PII Small）',
    sizeLabel: '约 219 MB · q8 量化',
    focus: '中日韩姓名、地址、头衔与证件号细粒度识别',
  },
];

type StateListener = (state: AiEngineState) => void;

export class LocalAiEngine {
  private worker: Worker | null = null;
  private listeners = new Set<StateListener>();
  private pending = new Map<
    string,
    { resolve: (val: unknown) => void; reject: (err: Error) => void }
  >();
  private state: AiEngineState = {
    status: 'idle',
    modelId: 'Xenova/bert-base-multilingual-cased-ner-hrl',
    mirror: 'hf-mirror',
    device: 'unknown',
    progress: 0,
    message: '未加载（点击启用后在浏览器本地缓存，缓存后支持完全断网）',
    cached: false,
  };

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

  setConfig(modelId: AiModelId, mirror: AiMirrorMode) {
    const changedModel = modelId !== this.state.modelId;
    this.emit({
      modelId,
      mirror,
      ...(changedModel
        ? {
            status: 'idle',
            progress: 0,
            cached: false,
            message: '已切换模型，点击「初始化本地 AI」开始在浏览器缓存并加载',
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
      if (data.type === 'progress') {
        this.emit({
          status: data.status,
          progress: data.progress ?? 0,
          progressFile: data.file || '',
          message:
            data.status === 'running'
              ? `本地推理中（${data.file || `${data.progress}%`}）`
              : `正在缓存至浏览器本地（${data.progress}%）${data.file ? ` · ${data.file}` : ''}`,
        });
        return;
      }

      if (data.type === 'init_done') {
        const req = this.pending.get(data.requestId);
        this.pending.delete(data.requestId);
        this.emit({
          status: 'ready',
          device: data.device || 'wasm',
          progress: 100,
          cached: true,
          message: `本地模型已就绪（${(data.device || 'wasm').toUpperCase()} · 断网可用 · 0 KB 出网）`,
        });
        req?.resolve(true);
        return;
      }

      if (data.type === 'detect_done') {
        const req = this.pending.get(data.requestId);
        this.pending.delete(data.requestId);
        this.emit({
          status: 'ready',
          device: data.device || this.state.device,
          progress: 100,
          cached: true,
          message: `本地 AI 深度扫描完成（检出 ${data.detections?.length || 0} 处候选实体 · 0 KB 出网）`,
        });
        req?.resolve(data.detections as RawDetection[]);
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
        message: `Web Worker 启动异常：${err.message || '请检查浏览器支持'}`,
      });
    };

    this.worker = worker;
    return worker;
  }

  async init(): Promise<void> {
    const worker = this.ensureWorker();
    const requestId = `req_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    this.emit({
      status: 'downloading',
      progress: 1,
      message: '正在连接本地缓存 / 镜像拉取量化 ONNX 权重…',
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
        mirror: this.state.mirror,
      });
    });
  }

  async detect(text: string): Promise<RawDetection[]> {
    if (!text.trim()) return [];
    const worker = this.ensureWorker();
    const requestId = `req_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    this.emit({
      status: 'running',
      progress: 5,
      message: '本地中文 AI 模型正在浏览器线程内扫描文档…',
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
        mirror: this.state.mirror,
      });
    });
  }

  dispose() {
    this.worker?.terminate();
    this.worker = null;
    this.pending.clear();
  }
}

export const localAiEngine = new LocalAiEngine();
