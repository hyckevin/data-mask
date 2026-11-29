/// <reference lib="webworker" />
import { env, pipeline } from '@huggingface/transformers';
import { cleanOrgCandidate } from './detector';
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

type WorkerRequest = InitRequest | DetectRequest | ClearCacheRequest;

interface TokenClassificationItem {
  entity?: string;
  entity_group?: string;
  score: number;
  index?: number;
  word: string;
}

let loadedPipeline: ((text: string, opts?: Record<string, unknown>) => Promise<TokenClassificationItem[]>) | null =
  null;
let loadedModelId: AiModelId | null = null;
let loadedDevice: 'webgpu' | 'wasm' = 'wasm';
let selectedMirror: 'hf-mirror' | 'hf' = 'hf-mirror';
let selectedLatencyMs: number | undefined;
let isVerified = false;

const MIRROR_HOSTS: Record<'hf-mirror' | 'hf', string> = {
  'hf-mirror': 'https://hf-mirror.com/',
  hf: 'https://huggingface.co/',
};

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
    // Single-threaded WASM works everywhere without requiring Cross-Origin-Isolated (SharedArrayBuffer)
    wasmBackend.numThreads = 1;
    wasmBackend.proxy = false;
    wasmBackend.wasmPaths = {
      mjs: `${wasmBase}ort-wasm-simd-threaded.jsep.js`,
      wasm: `${wasmBase}ort-wasm-simd-threaded.jsep.wasm`,
    };
  }
}

function mapLabelToCategory(rawLabel: string): EntityCategory | null {
  const clean = rawLabel.replace(/^[BI]-/i, '').toUpperCase();
  if (clean === 'ORG' || clean === 'ORGANIZATION' || clean === 'COMPANY') return 'org';
  if (
    clean === 'PER' ||
    clean === 'PERSON' ||
    clean === 'GIVENNAME' ||
    clean === 'SURNAME' ||
    clean === 'TITLE'
  ) {
    return 'person';
  }
  if (
    clean === 'LOC' ||
    clean === 'CITY' ||
    clean === 'STREET' ||
    clean === 'BUILDINGNUM' ||
    clean === 'EMAIL' ||
    clean === 'TELEPHONENUM' ||
    clean === 'IDCARDNUM' ||
    clean === 'PASSPORTNUM' ||
    clean === 'DRIVERLICENSENUM' ||
    clean === 'TAXNUM' ||
    clean === 'SOCIALNUM' ||
    clean === 'CREDITCARDNUMBER' ||
    clean === 'ZIPCODE'
  ) {
    return 'contact';
  }
  return null;
}

/**
 * Find exact substring in chunk allowing whitespace-insensitive matching for BERT WordPiece outputs.
 */
function locateInChunk(chunk: string, reconstructed: string, searchFrom: number): { start: number; end: number; exact: string } | null {
  const direct = chunk.indexOf(reconstructed, searchFrom);
  if (direct !== -1) {
    return { start: direct, end: direct + reconstructed.length, exact: reconstructed };
  }
  const directAny = chunk.indexOf(reconstructed);
  if (directAny !== -1) {
    return { start: directAny, end: directAny + reconstructed.length, exact: reconstructed };
  }
  // Compact whitespace comparison (BERT often inserts spaces around parentheses or CJK/Latin transitions)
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
  const cPos = compactChunk.indexOf(compactTarget);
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

  const groups: Array<{ category: EntityCategory; text: string; scoreSum: number; count: number; lastIdx: number }> = [];
  let current: { category: EntityCategory; text: string; scoreSum: number; count: number; lastIdx: number } | null = null;

  for (const tok of tokens) {
    const label = tok.entity || tok.entity_group || 'O';
    if (label === 'O' || tok.score < 0.6) {
      if (current) {
        groups.push(current);
        current = null;
      }
      continue;
    }

    const cat = mapLabelToCategory(label);
    if (!cat) {
      if (current) {
        groups.push(current);
        current = null;
      }
      continue;
    }

    const rawWord = (tok.word || '').trim();
    if (!rawWord || rawWord === '[UNK]' || rawWord === '[CLS]' || rawWord === '[SEP]') continue;
    const isSubword = rawWord.startsWith('##');
    const cleanWord = isSubword ? rawWord.slice(2) : rawWord;
    const tokIdx = typeof tok.index === 'number' ? tok.index : -1;
    const isAdjacent = current && (tokIdx === -1 || current.lastIdx === -1 || tokIdx <= current.lastIdx + 1);
    const isBegin = label.startsWith('B-') && !isSubword;

    // Merge consecutive tokens of same category (including adjacent CJK tokens even if mBERT occasionally repeats B-)
    const sameEntity =
      current &&
      current.category === cat &&
      isAdjacent &&
      (!isBegin || isSubword || (cat === 'org' && /^[\u4e00-\u9fa5（(）)]/.test(cleanWord)));

    if (sameEntity && current) {
      const needsSpace =
        !isSubword &&
        /[A-Za-z0-9]$/.test(current.text) &&
        /^[A-Za-z0-9]/.test(cleanWord);
      current.text += (needsSpace ? ' ' : '') + cleanWord;
      current.scoreSum += tok.score;
      current.count += 1;
      current.lastIdx = tokIdx;
    } else {
      if (current) groups.push(current);
      current = { category: cat, text: cleanWord, scoreSum: tok.score, count: 1, lastIdx: tokIdx };
    }
  }
  if (current) groups.push(current);

  const out: RawDetection[] = [];
  let searchFrom = 0;

  for (const g of groups) {
    const confidence = g.scoreSum / g.count;
    let text = g.text.trim();
    if (text.length < 2 || confidence < 0.68) continue;
    if (text.includes('【') || text.includes('】')) continue;

    // Skip single-city/country generic locations unless full address (e.g. standalone "北京"/"深圳"/"中国")
    if (g.category === 'contact' && text.length <= 3) continue;

    // Clean org prefixes cleanly
    if (g.category === 'org') {
      const { trimmed } = cleanOrgCandidate(text);
      text = trimmed;
      if (text.length < 3) continue;
    }

    const loc = locateInChunk(chunk, text, searchFrom);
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

function splitIntoChunks(text: string, maxLen = 360): Array<{ text: string; offset: number }> {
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
  const probeOne = async (mirror: 'hf-mirror' | 'hf') => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 2800);
    const t0 = performance.now();
    try {
      const url = `${MIRROR_HOSTS[mirror]}${modelId}/resolve/main/config.json`;
      const resp = await fetch(url, {
        method: 'GET',
        cache: 'no-store',
        signal: controller.signal,
      });
      if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
      const json = (await resp.json()) as { id2label?: Record<string, string> };
      if (!json || !json.id2label) throw new Error('Invalid config');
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

async function hasUsableWebGpuAdapter(): Promise<boolean> {
  try {
    const nav = navigator as Navigator & { gpu?: { requestAdapter: () => Promise<unknown | null> } };
    if (!nav?.gpu) return false;
    const adapter = await nav.gpu.requestAdapter();
    return Boolean(adapter);
  } catch {
    return false;
  }
}

async function verifyModelIntegrity(modelId: AiModelId): Promise<void> {
  self.postMessage({
    type: 'progress',
    status: 'verifying',
    progress: 96,
    file: '正在执行模型完整性与推理自检…',
  });

  if (typeof caches !== 'undefined') {
    try {
      const cache = await caches.open('transformers-cache');
      const keys = await cache.keys();
      const modelKeys = keys.filter((k) => k.url.includes(modelId));
      const onnxKey = modelKeys.find((k) => k.url.endsWith('.onnx'));
      if (onnxKey) {
        const resp = await cache.match(onnxKey);
        const lenHeader = resp?.headers.get('content-length');
        if (lenHeader) {
          const expectedBytes = Number(lenHeader);
          const buf = await resp!.clone().arrayBuffer();
          if (expectedBytes > 0 && buf.byteLength < expectedBytes) {
            await cache.delete(onnxKey);
            throw new Error(
              `检测到模型权重缓存不完整（已下载 ${Math.round(buf.byteLength / 1048576)}MB / 应为 ${Math.round(expectedBytes / 1048576)}MB），已自动清理，请重新点击启用。`
            );
          }
        }
      }
    } catch (e) {
      if (e instanceof Error && e.message.includes('不完整')) throw e;
    }
  }

  if (!loadedPipeline) throw new Error('模型管线未就绪');
  const smokeText = '张伟在北京星海科技有限公司工作。';
  const tokens = await loadedPipeline(smokeText, { ignore_labels: ['O'] });
  if (!Array.isArray(tokens)) {
    throw new Error('模型推理自检返回格式异常，权重文件可能已损坏。');
  }
  const hasValidScore = tokens.every((t) => typeof t.score === 'number' && Number.isFinite(t.score));
  if (!hasValidScore) {
    throw new Error('模型推理自检出现异常数值，请清理缓存后重新下载。');
  }
  isVerified = true;
}

async function ensureModelLoaded(modelId: AiModelId, mirrorMode: AiMirrorMode): Promise<void> {
  if (loadedPipeline && loadedModelId === modelId && isVerified) return;

  configureLocalOnnxWasm();

  if (mirrorMode === 'auto') {
    self.postMessage({
      type: 'progress',
      status: 'probing',
      progress: 4,
      file: '正在自动测速并匹配最快下载线路…',
    });
    const probe = await probeBestMirror(modelId);
    selectedMirror = probe.mirror;
    selectedLatencyMs = probe.latencyMs;
    self.postMessage({
      type: 'mirror_selected',
      activeMirror: selectedMirror,
      latencyMs: selectedLatencyMs,
    });
  } else {
    selectedMirror = mirrorMode;
    selectedLatencyMs = undefined;
    self.postMessage({
      type: 'mirror_selected',
      activeMirror: selectedMirror,
      latencyMs: undefined,
    });
  }

  env.allowLocalModels = false;
  env.useBrowserCache = true;
  env.remoteHost = MIRROR_HOSTS[selectedMirror];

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
    const isMainWeight = fileName.endsWith('.onnx');
    if (isMainWeight && typeof info.total === 'number' && info.total > 0) {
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

  const loadWithDevice = async (device: 'webgpu' | 'wasm') => {
    const pipe = await pipeline('token-classification', modelId, {
      dtype: 'q8',
      device,
      progress_callback: progressCallback,
    });
    loadedPipeline = pipe as unknown as typeof loadedPipeline;
    loadedModelId = modelId;
    loadedDevice = device;
  };

  const canUseWebGpu = await hasUsableWebGpuAdapter();
  if (canUseWebGpu) {
    try {
      await loadWithDevice('webgpu');
    } catch {
      await loadWithDevice('wasm');
    }
  } else {
    await loadWithDevice('wasm');
  }

  await verifyModelIntegrity(modelId);
}

self.onmessage = async (event: MessageEvent<WorkerRequest>) => {
  const msg = event.data;
  try {
    if (msg.type === 'clear_cache') {
      loadedPipeline = null;
      loadedModelId = null;
      isVerified = false;
      if (typeof caches !== 'undefined') {
        await caches.delete('transformers-cache');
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
      await ensureModelLoaded(msg.modelId, msg.mirrorMode);
      if (!loadedPipeline) throw new Error('本地模型尚未初始化');

      const chunks = splitIntoChunks(msg.text);
      const allDetections: RawDetection[] = [];

      for (let i = 0; i < chunks.length; i++) {
        const ch = chunks[i];
        self.postMessage({
          type: 'progress',
          status: 'running',
          progress: Math.round(((i + 0.3) / Math.max(1, chunks.length)) * 100),
          file: `本地分段识别 ${i + 1}/${chunks.length}`,
        });
        const tokens = await loadedPipeline(ch.text, { ignore_labels: ['O'] });
        const spans = reconstructSpansFromTokens(ch.text, ch.offset, tokens);
        allDetections.push(...spans);
      }

      self.postMessage({
        type: 'detect_done',
        requestId: msg.requestId,
        detections: allDetections,
        device: loadedDevice,
        verifiedAt: Date.now(),
      });
    }
  } catch (err) {
    const rawMsg = err instanceof Error ? err.message : String(err);
    const offlineHint =
      typeof navigator !== 'undefined' && !navigator.onLine
        ? '当前处于离线状态且本机尚未缓存模型，已自动使用本地规则引擎运行。联网完成一次缓存后即可永久断网使用。'
        : rawMsg.includes('不完整') || rawMsg.includes('自检')
        ? rawMsg
        : `本地 AI 初始化未完成：${rawMsg}（可点击重试，或继续使用零延迟规则引擎）`;

    self.postMessage({
      type: 'error',
      requestId: msg.requestId,
      message: offlineHint,
    });
  }
};
