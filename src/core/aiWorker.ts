/// <reference lib="webworker" />
import { env, pipeline } from '@huggingface/transformers';
import { cleanAiEntity, extractValidatedLlmDetections } from './detector';
import type { AiMirrorMode, AiModelId, EntityCategory, RawDetection } from './types';

interface InitRequest {
  type: 'init';
  requestId: string;
  modelId: AiModelId;
  mirrorMode: AiMirrorMode;
}

interface DetectRequest {
  type: 'detect';
  requestId: string;
  text: string;
  modelId: AiModelId;
  mirrorMode: AiMirrorMode;
}

interface ClearCacheRequest {
  type: 'clear_cache';
  requestId: string;
}

interface CancelRequest {
  type: 'cancel';
  requestId: string;
}

type WorkerRequest = InitRequest | DetectRequest | ClearCacheRequest | CancelRequest;

interface TokenClassificationItem {
  entity?: string;
  entity_group?: string;
  score: number;
  index?: number;
  word: string;
}

type FastNerPipeline = ((input: string, opts?: Record<string, unknown>) => Promise<TokenClassificationItem[]>) & {
  dispose?: () => Promise<void>;
};

interface MlcEngineLike {
  chat: {
    completions: {
      create: (req: Record<string, unknown>) => Promise<{
        choices?: Array<{ message?: { content?: string | null } }>;
      }>;
    };
  };
  unload: () => Promise<void>;
}

const FAST_MODEL_ID: AiModelId = 'DrDavidH/firm-redact-uer-cluener2020-int8';
const DEEP_MODEL_ID: AiModelId = 'mlc-ai/Qwen2.5-1.5B-Instruct-q4f16_1-MLC';

let loadedNerPipeline: FastNerPipeline | null = null;
let loadedMlcEngine: MlcEngineLike | null = null;
let loadedModelId: AiModelId | null = null;
let loadedDevice: 'webgpu' | 'wasm' = 'wasm';
let selectedMirror: 'hf-mirror' | 'hf' | 'bundled' | 'r2' | 'cache' = 'bundled';
let selectedLatencyMs: number | undefined;
let isVerified = false;
const cancelledRequests = new Set<string>();

const R2_MODELS_BASE = 'https://files.aigcto.cc/models/';

const MIRROR_HOSTS: Record<'hf-mirror' | 'hf', string> = {
  'hf-mirror': 'https://hf-mirror.com/',
  hf: 'https://huggingface.co/',
};

const LLM_SYSTEM_PROMPT = `你是命名实体提取专家。请从给定中文文本中完整找出所有机构/公司、人名、项目代号、具体地址，按原文逐字提取并仅输出 JSON。不要漏掉任何公司简称、英文人名、高校、投资机构或行动代号。

示例输入：
上周王磊和 Sarah 在北京国贸大酒店会见了红杉和华为团队，推进「猎鹰计划」，客户为星辰科技。
示例输出：
{"org":["红杉","华为","星辰科技"],"person":["王磊","Sarah"],"proj":["猎鹰计划"],"contact":["北京国贸大酒店"]}`;

function configureLocalOnnxWasm() {
  const origin = typeof self !== 'undefined' && self.location ? self.location.origin : '';
  const wasmBase = origin ? `${origin}/ort/` : '/ort/';
  const wasmBackend = env.backends?.onnx?.wasm as
    | {
        numThreads?: number;
        proxy?: boolean;
        wasmPaths?: string | { mjs?: string; wasm?: string };
      }
    | undefined;
  if (wasmBackend) {
    wasmBackend.numThreads = 1;
    wasmBackend.proxy = false;
    wasmBackend.wasmPaths = {
      mjs: `${wasmBase}ort-wasm-simd-threaded.jsep.js`,
      wasm: `${wasmBase}ort-wasm-simd-threaded.jsep.wasm`,
    };
  }
}

function mapLabelToCategory(rawLabel: string): EntityCategory | null {
  const clean = rawLabel.replace(/^[BIES]-/i, '').toUpperCase();
  if (clean === 'ORG' || clean === 'ORGANIZATION' || clean === 'COMPANY' || clean === 'GOVERNMENT') {
    return 'org';
  }
  if (clean === 'PER' || clean === 'PERSON' || clean === 'NAME') {
    return 'person';
  }
  if (clean === 'ADDRESS' || clean === 'LOC' || clean === 'FAC') {
    return 'contact';
  }
  return null;
}

function locateInChunk(
  chunk: string,
  reconstructed: string,
  searchFrom: number
): { start: number; end: number; exact: string } | null {
  const direct = chunk.indexOf(reconstructed, searchFrom);
  if (direct !== -1) {
    return { start: direct, end: direct + reconstructed.length, exact: reconstructed };
  }
  const directAny = chunk.indexOf(reconstructed);
  if (directAny !== -1) {
    return { start: directAny, end: directAny + reconstructed.length, exact: reconstructed };
  }
  const compactTarget = reconstructed.replace(/\s+/g, '');
  if (compactTarget.length < 2) return null;
  let compactChunk = '';
  const origIdxMap: number[] = [];
  for (let i = 0; i < chunk.length; i++) {
    if (!/\s/.test(chunk[i])) {
      compactChunk += chunk[i];
      origIdxMap.push(i);
    }
  }
  const cPos = compactChunk.toLowerCase().indexOf(compactTarget.toLowerCase());
  if (cPos === -1) return null;
  const start = origIdxMap[cPos];
  const end = origIdxMap[cPos + compactTarget.length - 1] + 1;
  return { start, end, exact: chunk.slice(start, end) };
}

function reconstructSpansFromTokens(
  chunk: string,
  chunkOffset: number,
  tokens: TokenClassificationItem[]
): RawDetection[] {
  if (!Array.isArray(tokens) || tokens.length === 0) return [];

  const groups: Array<{
    category: EntityCategory;
    text: string;
    scoreSum: number;
    count: number;
    lastIdx: number;
  }> = [];
  let current: {
    category: EntityCategory;
    text: string;
    scoreSum: number;
    count: number;
    lastIdx: number;
  } | null = null;

  const flush = () => {
    if (current) {
      groups.push(current);
      current = null;
    }
  };

  for (const tok of tokens) {
    const label = tok.entity || tok.entity_group || 'O';
    if (label === 'O' || label === '[PAD]' || tok.score < 0.58) {
      flush();
      continue;
    }

    const cat = mapLabelToCategory(label);
    if (!cat) {
      flush();
      continue;
    }

    const rawWord = (tok.word || '').trim();
    if (!rawWord || rawWord === '[UNK]' || rawWord === '[CLS]' || rawWord === '[SEP]') continue;
    const isSubword = rawWord.startsWith('##');
    const cleanWord = isSubword ? rawWord.slice(2) : rawWord;
    const tokIdx = typeof tok.index === 'number' ? tok.index : -1;
    const isAdjacent =
      current && (tokIdx === -1 || current.lastIdx === -1 || tokIdx <= current.lastIdx + 1);

    const prefixMatch = label.match(/^([BIES])-/i);
    const prefix = prefixMatch ? prefixMatch[1].toUpperCase() : 'B';

    if (prefix === 'S' && !isSubword) {
      flush();
      groups.push({ category: cat, text: cleanWord, scoreSum: tok.score, count: 1, lastIdx: tokIdx });
      continue;
    }

    const canMerge =
      current &&
      current.category === cat &&
      isAdjacent &&
      (prefix === 'I' || prefix === 'E' || isSubword);

    if (canMerge && current) {
      const needsSpace =
        !isSubword &&
        /[A-Za-z0-9]$/.test(current.text) &&
        /^[A-Za-z0-9]/.test(cleanWord);
      current.text += (needsSpace ? ' ' : '') + cleanWord;
      current.scoreSum += tok.score;
      current.count += 1;
      current.lastIdx = tokIdx;
      if (prefix === 'E') flush();
    } else {
      flush();
      current = { category: cat, text: cleanWord, scoreSum: tok.score, count: 1, lastIdx: tokIdx };
    }
  }
  flush();

  const out: RawDetection[] = [];
  let searchFrom = 0;

  for (const g of groups) {
    const confidence = g.scoreSum / g.count;
    if (confidence < 0.65) continue;

    const cleaned = cleanAiEntity(g.text, g.category);
    if (!cleaned) continue;

    const loc = locateInChunk(chunk, cleaned, searchFrom);
    if (!loc) continue;

    out.push({
      start: chunkOffset + loc.start,
      end: chunkOffset + loc.end,
      text: loc.exact,
      category: g.category,
      source: 'ai',
      confidence,
    });
    searchFrom = loc.end;
  }

  return out;
}

function splitIntoChunks(text: string, maxLen: number): Array<{ text: string; offset: number }> {
  const chunks: Array<{ text: string; offset: number }> = [];
  let cursor = 0;
  while (cursor < text.length) {
    let end = Math.min(text.length, cursor + maxLen);
    if (end < text.length) {
      const slice = text.slice(cursor, end);
      const breakIdx = Math.max(
        slice.lastIndexOf('\n'),
        slice.lastIndexOf('。'),
        slice.lastIndexOf('；'),
        slice.lastIndexOf('. ')
      );
      if (breakIdx > maxLen * 0.45) {
        end = cursor + breakIdx + 1;
      }
    }
    const piece = text.slice(cursor, end);
    if (piece.trim().length > 0) {
      chunks.push({ text: piece, offset: cursor });
    }
    cursor = end;
  }
  return chunks;
}

async function probeBestMirror(
  modelId: AiModelId
): Promise<{ mirror: 'hf-mirror' | 'hf'; latencyMs: number }> {
  const probeFile = modelId === DEEP_MODEL_ID ? 'mlc-chat-config.json' : 'config.json';
  const probeOne = async (mirror: 'hf-mirror' | 'hf') => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 3200);
    const t0 = performance.now();
    try {
      const url = `${MIRROR_HOSTS[mirror]}${modelId}/resolve/main/${probeFile}`;
      const resp = await fetch(url, {
        method: 'GET',
        cache: 'no-store',
        signal: controller.signal,
      });
      if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
      const json = (await resp.json()) as Record<string, unknown>;
      if (!json || typeof json !== 'object') throw new Error('Invalid config');
      return { mirror, latencyMs: Math.max(1, Math.round(performance.now() - t0)) };
    } finally {
      clearTimeout(timer);
    }
  };

  try {
    return await Promise.any([probeOne('hf-mirror'), probeOne('hf')]);
  } catch {
    return { mirror: 'hf', latencyMs: 0 };
  }
}

async function probeWebGpuCapability(): Promise<{ available: boolean; hasF16: boolean }> {
  try {
    const nav = navigator as Navigator & {
      gpu?: {
        requestAdapter: () => Promise<{ features?: { has: (f: string) => boolean } } | null>;
      };
    };
    if (!nav?.gpu) return { available: false, hasF16: false };
    const adapter = await nav.gpu.requestAdapter();
    if (!adapter) return { available: false, hasF16: false };
    const hasF16 = Boolean(adapter.features && adapter.features.has('shader-f16'));
    return { available: true, hasF16 };
  } catch {
    return { available: false, hasF16: false };
  }
}

async function disposeAllEngines() {
  if (loadedNerPipeline && typeof loadedNerPipeline.dispose === 'function') {
    try {
      await loadedNerPipeline.dispose();
    } catch {
      // ignore
    }
  }
  if (loadedMlcEngine) {
    try {
      await loadedMlcEngine.unload();
    } catch {
      // ignore
    }
  }
  loadedNerPipeline = null;
  loadedMlcEngine = null;
  loadedModelId = null;
  isVerified = false;
}

async function verifyFastNerModel(modelId: AiModelId): Promise<void> {
  self.postMessage({
    type: 'progress',
    status: 'verifying',
    progress: 96,
    file: '正在执行文件完整度校验与本地推理自检…',
  });

  if (typeof caches !== 'undefined') {
    try {
      const cache = await caches.open('transformers-cache');
      const keys = await cache.keys();
      const onnxKey = keys.find((k) => k.url.includes(modelId) && k.url.endsWith('.onnx'));
      if (onnxKey) {
        const resp = await cache.match(onnxKey);
        const lenHeader = resp?.headers.get('content-length');
        const expectedBytes = lenHeader ? Number(lenHeader) : 0;
        if (resp && expectedBytes > 0) {
          const blob = await resp.clone().blob();
          if (blob.size < expectedBytes) {
            await cache.delete(onnxKey);
            throw new Error(
              `检测到模型权重缓存不完整（已下载 ${Math.round(blob.size / 1048576)}MB / 应为 ${Math.round(expectedBytes / 1048576)}MB），已自动清理，请重新点击启用。`
            );
          }
        }
      }
    } catch (e) {
      if (e instanceof Error && e.message.includes('不完整')) throw e;
    }
  }

  if (!loadedNerPipeline) throw new Error('中文专精模型管线未就绪');
  const tokens = await loadedNerPipeline('张伟在上海星海科技有限公司与高盛开会。', {
    ignore_labels: ['O', '[PAD]'],
  });
  if (!Array.isArray(tokens)) {
    throw new Error('中文专精模型自检返回格式异常，权重可能已损坏。');
  }
  const hasValidScore = tokens.every((t) => typeof t.score === 'number' && Number.isFinite(t.score));
  if (!hasValidScore) {
    throw new Error('模型推理自检出现异常数值，请清理缓存后重新下载。');
  }
  isVerified = true;
}

async function verifyDeepLlmModel(): Promise<void> {
  self.postMessage({
    type: 'progress',
    status: 'verifying',
    progress: 96,
    file: '正在执行本地 Qwen2.5 推理自检…',
  });
  if (!loadedMlcEngine) throw new Error('本地 Qwen2.5 引擎未就绪');
  const res = await loadedMlcEngine.chat.completions.create({
    messages: [
      { role: 'system', content: '提取人名和机构，仅返回 JSON：{"org":[],"person":[]}' },
      { role: 'user', content: '张伟在高盛工作。' },
    ],
    temperature: 0,
    max_tokens: 64,
  });
  const content = res.choices?.[0]?.message?.content?.trim() || '';
  if (!content || !content.includes('{')) {
    throw new Error('本地 Qwen2.5 大模型自检返回异常，请清理缓存后重试。');
  }
  isVerified = true;
}

/**
 * Check browser Cache API first to see if this model is ALREADY cached under any host
 * (e.g. huggingface.co, hf-mirror.com, or our own /models/ origin).
 * Locking onto the already-cached remoteHost prevents re-downloading 98 MB when mirror probing changes!
 */
async function findCachedRemoteHost(modelId: AiModelId, cacheName: string): Promise<string | null> {
  if (typeof caches === 'undefined') return null;
  try {
    const cache = await caches.open(cacheName);
    const keys = await cache.keys();
    const marker = `${modelId}/resolve/main/`;
    if (cacheName === 'transformers-cache') {
      const onnxKey = keys.find((k) => k.url.includes(marker) && k.url.endsWith('.onnx'));
      if (!onnxKey) return null;
      const idx = onnxKey.url.indexOf(modelId);
      if (idx <= 0) return null;
      const hostPrefix = onnxKey.url.slice(0, idx);
      // Confirm config.json is also cached under the same host prefix
      const hasConfig = keys.some((k) => k.url.startsWith(`${hostPrefix}${marker}config.json`));
      if (!hasConfig) return null;
      return hostPrefix;
    }
    // WebLLM cache check
    const hit = keys.find((k) => k.url.includes(modelId));
    if (!hit) return null;
    const idx = hit.url.indexOf(modelId);
    return idx > 0 ? hit.url.slice(0, idx) : null;
  } catch {
    return null;
  }
}

async function probeBundledLocalModel(modelId: AiModelId, probeFile: string): Promise<string | null> {
  const origin = typeof self !== 'undefined' && self.location ? self.location.origin : '';
  if (!origin || origin === 'null') return null;
  try {
    const resp = await fetch(`${origin}/models/${modelId}/resolve/main/${probeFile}`, {
      method: 'GET',
      cache: 'no-store',
    });
    if (!resp.ok) return null;
    const json = (await resp.json()) as Record<string, unknown>;
    if (!json || typeof json !== 'object') return null;
    return `${origin}/models/`;
  } catch {
    return null;
  }
}

async function probeR2Model(modelId: AiModelId, probeFile: string): Promise<string | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 3500);
  try {
    const resp = await fetch(`${R2_MODELS_BASE}${modelId}/resolve/main/${probeFile}`, {
      method: 'GET',
      cache: 'no-store',
      signal: controller.signal,
    });
    if (!resp.ok) return null;
    const json = (await resp.json()) as Record<string, unknown>;
    if (!json || typeof json !== 'object') return null;
    return R2_MODELS_BASE;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

async function ensureModelLoaded(modelId: AiModelId, mirrorMode: AiMirrorMode): Promise<void> {
  if (
    loadedModelId === modelId &&
    isVerified &&
    ((modelId === FAST_MODEL_ID && loadedNerPipeline) ||
      (modelId === DEEP_MODEL_ID && loadedMlcEngine))
  ) {
    return;
  }

  if (loadedModelId && loadedModelId !== modelId) {
    await disposeAllEngines();
  }

  const gpuCap = await probeWebGpuCapability();
  if (modelId === DEEP_MODEL_ID && !gpuCap.available) {
    throw new Error(
      '当前浏览器或显卡不支持 WebGPU，无法运行本地 Qwen2.5-1.5B 大模型。请切换使用「轻快档（98 MB 中文商业专精引擎）」，所有电脑通用。'
    );
  }

  const probeFile = modelId === DEEP_MODEL_ID ? 'mlc-chat-config.json' : 'config.json';
  const originHost = typeof self !== 'undefined' && self.location ? self.location.hostname : '';
  const isLocalLoopback = originHost === '127.0.0.1' || originHost === 'localhost';

  // 1. In Desktop / loopback mode, prefer local disk /models/ FIRST (permanently downloaded by Electron main process!)
  //    On Web, check Browser Cache API FIRST so existing users never re-download!
  let resolvedRemoteHost: string | null = null;

  if (isLocalLoopback) {
    const localDiskBase = await probeBundledLocalModel(modelId, probeFile);
    if (localDiskBase) {
      resolvedRemoteHost = localDiskBase;
      selectedMirror = 'cache';
      selectedLatencyMs = undefined;
      self.postMessage({ type: 'mirror_selected', activeMirror: 'cache', latencyMs: undefined });
      self.postMessage({
        type: 'progress',
        status: 'downloading',
        progress: 25,
        file: '命中本机磁盘已下载模型，正在离线载入…',
      });
    }
  }

  if (!resolvedRemoteHost) {
    const cachedHost =
      modelId === FAST_MODEL_ID
        ? await findCachedRemoteHost(modelId, 'transformers-cache')
        : await findCachedRemoteHost(modelId, 'webllm/model');

    if (cachedHost) {
      resolvedRemoteHost = cachedHost;
      selectedMirror = 'cache';
      selectedLatencyMs = undefined;
      self.postMessage({
        type: 'mirror_selected',
        activeMirror: 'cache',
        latencyMs: undefined,
      });
      self.postMessage({
        type: 'progress',
        status: 'downloading',
        progress: 25,
        file: '命中本机已缓存模型，正在离线载入…',
      });
    }
  }

  if (!resolvedRemoteHost) {
    // 2. Web or uncached: try Cloudflare R2 edge mirror first (zero egress, fast worldwide)
    const r2Base = isLocalLoopback ? null : await probeR2Model(modelId, probeFile);
    if (r2Base) {
      resolvedRemoteHost = r2Base;
      selectedMirror = 'r2';
      selectedLatencyMs = undefined;
      self.postMessage({
        type: 'mirror_selected',
        activeMirror: 'r2',
        latencyMs: undefined,
      });
      self.postMessage({
        type: 'progress',
        status: 'downloading',
        progress: 12,
        file: '已接入 R2 全球加速节点，正在缓存至本机浏览器…',
      });
    } else {
      // 3. Fallback to same-origin /models/ (bundled on origin server)
      const bundledModelsBase = await probeBundledLocalModel(modelId, probeFile);
      if (bundledModelsBase) {
        resolvedRemoteHost = bundledModelsBase;
        selectedMirror = 'bundled';
        selectedLatencyMs = undefined;
        self.postMessage({
          type: 'mirror_selected',
          activeMirror: 'bundled',
          latencyMs: undefined,
        });
        self.postMessage({
          type: 'progress',
          status: 'downloading',
          progress: 12,
          file: '已接入本站高速节点，正在缓存至本机浏览器…',
        });
      } else if (mirrorMode === 'auto') {
        self.postMessage({
          type: 'progress',
          status: 'probing',
          progress: 4,
          file: '正在自动测速并匹配最快下载线路…',
        });
        const probe = await probeBestMirror(modelId);
        selectedMirror = probe.mirror;
        selectedLatencyMs = probe.latencyMs;
        resolvedRemoteHost = MIRROR_HOSTS[probe.mirror];
        self.postMessage({
          type: 'mirror_selected',
          activeMirror: selectedMirror,
          latencyMs: selectedLatencyMs,
        });
      } else {
        selectedMirror = mirrorMode;
        selectedLatencyMs = undefined;
        resolvedRemoteHost = MIRROR_HOSTS[mirrorMode];
        self.postMessage({
          type: 'mirror_selected',
          activeMirror: selectedMirror,
          latencyMs: undefined,
        });
      }
    }
  }

  if (modelId === FAST_MODEL_ID) {
    configureLocalOnnxWasm();
    env.allowLocalModels = false;
    env.useBrowserCache = true;
    env.remoteHost = resolvedRemoteHost ?? MIRROR_HOSTS.hf;

    let onnxTotal = 0;
    let onnxLoaded = 0;

    const progressCallback = (info: {
      status?: string;
      progress?: number;
      file?: string;
      loaded?: number;
      total?: number;
    }) => {
      const fileName = info.file || '';
      if (fileName.endsWith('.onnx') && typeof info.total === 'number' && info.total > 0) {
        onnxTotal = info.total;
        onnxLoaded = typeof info.loaded === 'number' ? info.loaded : onnxLoaded;
        const pct = Math.max(8, Math.min(94, Math.round((onnxLoaded / onnxTotal) * 86) + 8));
        self.postMessage({
          type: 'progress',
          status: 'downloading',
          progress: pct,
          file: `${Math.round(onnxLoaded / 1048576)} / ${Math.round(onnxTotal / 1048576)} MB`,
        });
      } else if (onnxTotal === 0 && info.status === 'progress') {
        self.postMessage({
          type: 'progress',
          status: 'downloading',
          progress: 6,
          file: fileName,
        });
      }
    };

    const pipe = await pipeline('token-classification', modelId, {
      subfolder: '',
      model_file_name: 'model.int8',
      dtype: 'fp32',
      device: 'wasm',
      progress_callback: progressCallback,
    } as Record<string, unknown>);

    loadedNerPipeline = pipe as unknown as FastNerPipeline;
    loadedModelId = modelId;
    loadedDevice = 'wasm';
    await verifyFastNerModel(modelId);
    return;
  }

  // Deep Tier: WebLLM sharded Qwen2.5-1.5B-Instruct (30 shards, ~840 MB, WebGPU)
  const webllm = await import('@mlc-ai/web-llm');
  const origin = typeof self !== 'undefined' && self.location ? self.location.origin : '';
  const variant = gpuCap.hasF16
    ? {
        id: 'Qwen2.5-1.5B-Instruct-q4f16_1-MLC',
        repo: 'mlc-ai/Qwen2.5-1.5B-Instruct-q4f16_1-MLC',
        wasm: 'Qwen2-1.5B-Instruct-q4f16_1_cs1k-webgpu.wasm',
        vram: 1630,
      }
    : {
        id: 'Qwen2.5-1.5B-Instruct-q4f32_1-MLC',
        repo: 'mlc-ai/Qwen2.5-1.5B-Instruct-q4f32_1-MLC',
        wasm: 'Qwen2-1.5B-Instruct-q4f32_1_cs1k-webgpu.wasm',
        vram: 1889,
      };

  const modelUrl = `${resolvedRemoteHost ?? MIRROR_HOSTS.hf}${variant.repo}`;
  const modelLibUrl = `${origin}/mlc/${variant.wasm}`;

  const engine = await webllm.CreateMLCEngine(variant.id, {
    appConfig: {
      model_list: [
        {
          model: modelUrl,
          model_id: variant.id,
          model_lib: modelLibUrl,
          low_resource_required: true,
          vram_required_MB: variant.vram,
          overrides: {
            context_window_size: 4096,
          },
        },
      ],
    },
    initProgressCallback: (report: { progress?: number; text?: string }) => {
      const rawPct = typeof report.progress === 'number' ? report.progress : 0;
      const pct = Math.max(8, Math.min(94, Math.round(rawPct * 86) + 8));
      const shardMatch = report.text?.match(/\[(\d+\/\d+)\]/);
      const mbMatch = report.text?.match(/(\d+\s*MB\s*fetched)/i);
      const detail = shardMatch
        ? `分片 ${shardMatch[1]}${mbMatch ? ` · ${mbMatch[1].replace(/\s*fetched/i, '')}` : ''}`
        : report.text?.includes('Loading model from cache')
        ? '正在从本机缓存载入显存…'
        : report.text?.includes('GPU shader')
        ? '正在编译 WebGPU 显卡着色器…'
        : `${Math.round(rawPct * 100)}%`;

      self.postMessage({
        type: 'progress',
        status: 'downloading',
        progress: pct,
        file: detail,
      });
    },
  });

  loadedMlcEngine = engine as unknown as MlcEngineLike;
  loadedModelId = modelId;
  loadedDevice = 'webgpu';
  await verifyDeepLlmModel();
}

self.onmessage = async (event: MessageEvent<WorkerRequest>) => {
  const msg = event.data;
  try {
    if (msg.type === 'cancel') {
      cancelledRequests.add(msg.requestId);
      return;
    }

    if (msg.type === 'clear_cache') {
      await disposeAllEngines();
      if (typeof caches !== 'undefined') {
        await caches.delete('transformers-cache');
        await caches.delete('webllm/model');
        await caches.delete('webllm/config');
        await caches.delete('webllm/wasm');
      }
      self.postMessage({ type: 'cache_cleared', requestId: msg.requestId });
      return;
    }

    if (msg.type === 'init') {
      await ensureModelLoaded(msg.modelId, msg.mirrorMode);
      self.postMessage({
        type: 'init_done',
        requestId: msg.requestId,
        modelId: loadedModelId,
        device: loadedDevice,
        activeMirror: selectedMirror,
        latencyMs: selectedLatencyMs,
        verifiedAt: Date.now(),
      });
      return;
    }

    if (msg.type === 'detect') {
      cancelledRequests.delete(msg.requestId);
      await ensureModelLoaded(msg.modelId, msg.mirrorMode);

      const isDeep = msg.modelId === DEEP_MODEL_ID;
      const chunks = splitIntoChunks(msg.text, isDeep ? 280 : 380);
      const allDetections: RawDetection[] = [];
      let cancelled = false;

      for (let i = 0; i < chunks.length; i++) {
        if (cancelledRequests.has(msg.requestId)) {
          cancelled = true;
          break;
        }
        const ch = chunks[i];
        self.postMessage({
          type: 'progress',
          status: 'running',
          progress: Math.max(5, Math.round(((i + 0.25) / Math.max(1, chunks.length)) * 100)),
          file: isDeep
            ? `本地 Qwen2.5 深度理解 ${i + 1}/${chunks.length} 段`
            : `中文专精模型扫描 ${i + 1}/${chunks.length} 段`,
        });

        if (isDeep) {
          if (!loadedMlcEngine) throw new Error('本地 Qwen2.5 引擎未就绪');
          const res = await loadedMlcEngine.chat.completions.create({
            messages: [
              { role: 'system', content: LLM_SYSTEM_PROMPT },
              { role: 'user', content: `请提取以下文本中的敏感实体：\n${ch.text}` },
            ],
            temperature: 0,
            max_tokens: 512,
          });
          const rawJson = res.choices?.[0]?.message?.content || '';
          const verified = extractValidatedLlmDetections(ch.text, ch.offset, rawJson);
          allDetections.push(...verified);
        } else {
          if (!loadedNerPipeline) throw new Error('中文专精模型未就绪');
          const tokens = await loadedNerPipeline(ch.text, {
            ignore_labels: ['O', '[PAD]'],
          });
          const spans = reconstructSpansFromTokens(ch.text, ch.offset, tokens);
          allDetections.push(...spans);
        }
      }

      cancelledRequests.delete(msg.requestId);
      self.postMessage({
        type: 'detect_done',
        requestId: msg.requestId,
        modelId: loadedModelId,
        detections: allDetections,
        device: loadedDevice,
        cancelled,
        verifiedAt: Date.now(),
      });
    }
  } catch (err) {
    const rawMsg = err instanceof Error ? err.message : String(err);
    const offlineHint =
      typeof navigator !== 'undefined' && !navigator.onLine
        ? '当前处于离线状态且本机尚未缓存该档位模型，已继续使用零延迟规则引擎。联网完成一次缓存后即可永久断网使用。'
        : rawMsg.includes('不完整') || rawMsg.includes('自检') || rawMsg.includes('WebGPU')
        ? rawMsg
        : `本地 AI 初始化未完成：${rawMsg}（可点击重试，或切回轻快档 / 规则引擎）`;

    self.postMessage({
      type: 'error',
      requestId: msg.requestId,
      message: offlineHint,
    });
  }
};
