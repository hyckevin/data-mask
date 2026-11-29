/// <reference lib="webworker" />
import { env, pipeline } from '@huggingface/transformers';
import type { AiMirrorMode, AiModelId, EntityCategory, RawDetection } from './types';

interface InitRequest {
  type: 'init';
  requestId: string;
  modelId: AiModelId;
  mirror: AiMirrorMode;
}

interface DetectRequest {
  type: 'detect';
  requestId: string;
  text: string;
  modelId: AiModelId;
  mirror: AiMirrorMode;
}

type WorkerRequest = InitRequest | DetectRequest;

interface TokenClassificationItem {
  entity?: string;
  entity_group?: string;
  score: number;
  index?: number;
  word: string;
  start?: number | null;
  end?: number | null;
}

// Keep single loaded pipeline in worker memory
let loadedPipeline: ((text: string, opts?: Record<string, unknown>) => Promise<TokenClassificationItem[]>) | null =
  null;
let loadedModelId: AiModelId | null = null;
let loadedDevice: 'webgpu' | 'wasm' = 'wasm';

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
 * Reconstruct clean character spans from raw BIO tokens in a text chunk.
 * Handles BERT WordPiece (`##` continuations) and CJK adjacent token merging cleanly.
 */
function reconstructSpansFromTokens(
  chunk: string,
  chunkOffset: number,
  tokens: TokenClassificationItem[]
): RawDetection[] {
  if (!Array.isArray(tokens) || tokens.length === 0) return [];

  const groups: Array<{ category: EntityCategory; text: string; scoreSum: number; count: number }> = [];
  let current: { category: EntityCategory; text: string; scoreSum: number; count: number } | null = null;

  for (const tok of tokens) {
    const label = tok.entity || tok.entity_group || 'O';
    if (label === 'O' || tok.score < 0.65) {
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
    const isBegin = label.startsWith('B-') && !isSubword;

    if (current && current.category === cat && (!isBegin || isSubword)) {
      const needsSpace =
        !isSubword &&
        /[A-Za-z0-9]$/.test(current.text) &&
        /^[A-Za-z0-9]/.test(cleanWord);
      current.text += (needsSpace ? ' ' : '') + cleanWord;
      current.scoreSum += tok.score;
      current.count += 1;
    } else {
      if (current) groups.push(current);
      current = { category: cat, text: cleanWord, scoreSum: tok.score, count: 1 };
    }
  }
  if (current) groups.push(current);

  const out: RawDetection[] = [];
  let searchFrom = 0;

  for (const g of groups) {
    const confidence = g.scoreSum / g.count;
    const text = g.text.trim();
    if (text.length < 2 || confidence < 0.72) continue;
    if (text.includes('【') || text.includes('】')) continue;

    // Locate exact substring offset inside chunk
    let pos = chunk.indexOf(text, searchFrom);
    if (pos === -1) pos = chunk.indexOf(text);
    if (pos === -1) continue;

    out.push({
      start: chunkOffset + pos,
      end: chunkOffset + pos + text.length,
      text,
      category: g.category,
      source: 'ai',
      confidence,
    });
    searchFrom = pos + text.length;
  }

  return out;
}

/** Split long documents along paragraph / sentence boundaries into ~360-char chunks */
function splitIntoChunks(text: string, maxLen = 360): Array<{ text: string; offset: number }> {
  const chunks: Array<{ text: string; offset: number }> = [];
  let cursor = 0;
  while (cursor < text.length) {
    let end = Math.min(text.length, cursor + maxLen);
    if (end < text.length) {
      // Prefer breaking on newline or Chinese/English punctuation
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

async function ensureModelLoaded(modelId: AiModelId, mirror: AiMirrorMode): Promise<void> {
  if (loadedPipeline && loadedModelId === modelId) return;

  env.allowLocalModels = false;
  env.useBrowserCache = true;
  env.remoteHost = mirror === 'hf-mirror' ? 'https://hf-mirror.com/' : 'https://huggingface.co/';

  const hasWebGpu = typeof navigator !== 'undefined' && 'gpu' in navigator;

  const progressCallback = (info: { status?: string; progress?: number; file?: string }) => {
    self.postMessage({
      type: 'progress',
      status: info.status === 'ready' ? 'loading' : 'downloading',
      progress: typeof info.progress === 'number' ? Math.round(info.progress) : 0,
      file: info.file || '',
    });
  };

  // Try WebGPU first if available, gracefully fall back to WASM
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

  if (hasWebGpu) {
    try {
      await loadWithDevice('webgpu');
      return;
    } catch {
      // Fallback seamlessly to WASM
    }
  }
  await loadWithDevice('wasm');
}

self.onmessage = async (event: MessageEvent<WorkerRequest>) => {
  const msg = event.data;
  try {
    if (msg.type === 'init') {
      await ensureModelLoaded(msg.modelId, msg.mirror);
      self.postMessage({
        type: 'init_done',
        requestId: msg.requestId,
        modelId: loadedModelId,
        device: loadedDevice,
      });
      return;
    }

    if (msg.type === 'detect') {
      await ensureModelLoaded(msg.modelId, msg.mirror);
      if (!loadedPipeline) throw new Error('本地模型尚未初始化');

      const chunks = splitIntoChunks(msg.text);
      const allDetections: RawDetection[] = [];

      for (let i = 0; i < chunks.length; i++) {
        const ch = chunks[i];
        self.postMessage({
          type: 'progress',
          status: 'running',
          progress: Math.round(((i + 0.3) / Math.max(1, chunks.length)) * 100),
          file: `本地推理分段 ${i + 1}/${chunks.length}`,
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
      });
    }
  } catch (err) {
    const rawMsg = err instanceof Error ? err.message : String(err);
    const offlineHint =
      typeof navigator !== 'undefined' && !navigator.onLine
        ? '当前处于离线状态且该模型尚未缓存到浏览器。恢复网络首次缓存后即可永久断网运行。'
        : `本地模型加载或推理失败：${rawMsg}（可尝试切换国内镜像源 hf-mirror）`;

    self.postMessage({
      type: 'error',
      requestId: msg.requestId,
      message: offlineHint,
    });
  }
};
