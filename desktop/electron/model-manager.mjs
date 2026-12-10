/**
 * Electron 主进程本地 AI 模型管理器：
 * - 仅在用户主动点击下载时，从 Cloudflare R2（files.aigcto.cc/models/）下载并落盘到 userData/models/；
 * - 下载完成后由内置 127.0.0.1 静态服务直接以 /models/ 吐给渲染层，永久离线秒开、不怕清理浏览器缓存；
 * - 支持中途立即取消下载（AbortController）与大文件/多分片断点续传。
 */
import fs from 'node:fs';
import path from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';

const FAST_REPO = 'DrDavidH/firm-redact-uer-cluener2020-int8';
const DEEP_REPO = 'mlc-ai/Qwen2.5-1.5B-Instruct-q4f16_1-MLC';

const FAST_FILES = ['config.json', 'tokenizer.json', 'tokenizer_config.json', 'model.int8.onnx'];

function ensureDir(dir) {
  fs.mkdirSync(dir, { recursive: true });
}

function dirSizeBytes(dir) {
  if (!fs.existsSync(dir)) return 0;
  let total = 0;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) total += dirSizeBytes(full);
    else if (entry.isFile()) total += fs.statSync(full).size;
  }
  return total;
}

export function createModelManager({ modelsRootDir, r2BaseUrl, onProgress = () => {} }) {
  let activeController = null;

  const getTierDir = (tier) =>
    path.join(modelsRootDir, tier === 'fast' ? FAST_REPO : DEEP_REPO, 'resolve', 'main');

  const getMarkerPath = (tier) => path.join(getTierDir(tier), '.installed.json');

  const readSlotState = (tier) => {
    const dir = getTierDir(tier);
    const marker = getMarkerPath(tier);
    if (!fs.existsSync(marker)) {
      return { installed: false, totalBytes: 0, installedAt: null };
    }
    try {
      const info = JSON.parse(fs.readFileSync(marker, 'utf8'));
      const mustHave = tier === 'fast' ? 'model.int8.onnx' : 'mlc-chat-config.json';
      if (!fs.existsSync(path.join(dir, mustHave))) {
        return { installed: false, totalBytes: 0, installedAt: null };
      }
      return {
        installed: true,
        totalBytes: info.totalBytes || dirSizeBytes(dir),
        installedAt: info.installedAt || null,
      };
    } catch {
      return { installed: false, totalBytes: 0, installedAt: null };
    }
  };

  const getState = () => ({
    fast: readSlotState('fast'),
    deep: readSlotState('deep'),
  });

  async function downloadFileAtomic(url, targetPath, signal, onChunk) {
    ensureDir(path.dirname(targetPath));
    const tmpPath = `${targetPath}.part`;
    const resp = await fetch(url, { signal, redirect: 'follow' });
    if (!resp.ok || !resp.body) {
      throw new Error(`下载失败（HTTP ${resp.status}）：${path.basename(targetPath)}`);
    }
    const contentLen = Number(resp.headers.get('content-length') || 0);
    let received = 0;

    // Stream directly to disk with live progress
    const writeStream = fs.createWriteStream(tmpPath);
    const reader = resp.body.getReader();
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        received += value.byteLength;
        if (!writeStream.write(Buffer.from(value))) {
          await new Promise((r) => writeStream.once('drain', r));
        }
        onChunk(received, contentLen);
      }
      await new Promise((resolve, reject) => {
        writeStream.end((err) => (err ? reject(err) : resolve()));
      });
    } catch (err) {
      writeStream.destroy();
      fs.rmSync(tmpPath, { force: true });
      throw err;
    }

    if (contentLen > 0 && received < contentLen) {
      fs.rmSync(tmpPath, { force: true });
      throw new Error(`文件下载不完整：${path.basename(targetPath)}`);
    }
    fs.renameSync(tmpPath, targetPath);
    return received;
  }

  async function downloadFastModel(signal) {
    const dir = getTierDir('fast');
    ensureDir(dir);
    const base = `${r2BaseUrl.replace(/\/+$/, '')}/${FAST_REPO}/resolve/main`;
    let totalBytes = 0;

    for (let i = 0; i < FAST_FILES.length; i++) {
      const name = FAST_FILES[i];
      const target = path.join(dir, name);
      const bytes = await downloadFileAtomic(`${base}/${name}`, target, signal, (rec, len) => {
        if (name.endsWith('.onnx') && len > 0) {
          const pct = Math.max(8, Math.min(95, Math.round((rec / len) * 87) + 8));
          onProgress({
            tier: 'fast',
            status: 'downloading',
            progress: pct,
            file: name,
            downloadedBytes: rec,
            totalBytes: len,
          });
        }
      });
      totalBytes += bytes;
    }

    fs.writeFileSync(
      getMarkerPath('fast'),
      JSON.stringify({ installedAt: Date.now(), totalBytes, source: 'r2' }, null, 2)
    );
  }

  async function downloadDeepModel(signal) {
    const dir = getTierDir('deep');
    ensureDir(dir);
    const base = `${r2BaseUrl.replace(/\/+$/, '')}/${DEEP_REPO}/resolve/main`;

    const metaFiles = ['mlc-chat-config.json', 'ndarray-cache.json', 'tokenizer.json', 'tokenizer_config.json'];
    for (const mf of metaFiles) {
      await downloadFileAtomic(`${base}/${mf}`, path.join(dir, mf), signal, () => {});
    }

    const cacheJson = JSON.parse(fs.readFileSync(path.join(dir, 'ndarray-cache.json'), 'utf8'));
    const records = Array.isArray(cacheJson.records) ? cacheJson.records : [];
    const totalExpected = records.reduce((acc, r) => acc + (Number(r.nbytes) || 0), 0);
    let completedBytes = 0;

    for (let i = 0; i < records.length; i++) {
      const rec = records[i];
      const shardName = rec.dataPath;
      const expectedBytes = Number(rec.nbytes) || 0;
      const target = path.join(dir, shardName);

      // Resume: skip already-downloaded shards with exact expected byte size
      if (expectedBytes > 0 && fs.existsSync(target) && fs.statSync(target).size === expectedBytes) {
        completedBytes += expectedBytes;
        const pct = totalExpected > 0 ? Math.min(95, Math.round((completedBytes / totalExpected) * 90) + 5) : 10;
        onProgress({
          tier: 'deep',
          status: 'downloading',
          progress: pct,
          file: `分片 ${i + 1}/${records.length}（已续传复用）`,
          downloadedBytes: completedBytes,
          totalBytes: totalExpected,
        });
        continue;
      }

      const baseDone = completedBytes;
      const got = await downloadFileAtomic(`${base}/${shardName}`, target, signal, (cur) => {
        const nowDone = baseDone + cur;
        const pct = totalExpected > 0 ? Math.min(95, Math.round((nowDone / totalExpected) * 90) + 5) : 10;
        onProgress({
          tier: 'deep',
          status: 'downloading',
          progress: pct,
          file: `分片 ${i + 1}/${records.length}`,
          downloadedBytes: nowDone,
          totalBytes: totalExpected,
        });
      });
      completedBytes += got;
    }

    const totalBytes = dirSizeBytes(dir);
    fs.writeFileSync(
      getMarkerPath('deep'),
      JSON.stringify({ installedAt: Date.now(), totalBytes, source: 'r2' }, null, 2)
    );
  }

  async function downloadModel(tier) {
    if (activeController) {
      throw new Error('当前已有模型正在下载中，请稍候或先取消。');
    }
    activeController = new AbortController();
    const { signal } = activeController;
    try {
      onProgress({ tier, status: 'downloading', progress: 3, file: '连接 R2 高速节点…' });
      if (tier === 'fast') {
        await downloadFastModel(signal);
      } else {
        await downloadDeepModel(signal);
      }
      onProgress({ tier, status: 'done', progress: 100 });
      return getState();
    } catch (err) {
      const aborted = signal.aborted || err?.name === 'AbortError';
      onProgress({
        tier,
        status: aborted ? 'cancelled' : 'error',
        progress: 0,
        message: aborted ? '用户已取消下载' : err?.message || '模型下载失败',
      });
      if (aborted) throw new Error('用户已取消下载');
      throw err;
    } finally {
      activeController = null;
    }
  }

  function cancelDownload() {
    if (activeController) {
      activeController.abort();
      activeController = null;
    }
  }

  function removeModel(tier) {
    cancelDownload();
    if (tier === 'all') {
      fs.rmSync(modelsRootDir, { recursive: true, force: true });
    } else {
      fs.rmSync(path.join(modelsRootDir, tier === 'fast' ? FAST_REPO : DEEP_REPO), {
        recursive: true,
        force: true,
      });
    }
    return getState();
  }

  return {
    getState,
    downloadModel,
    cancelDownload,
    removeModel,
    modelsRootDir,
  };
}

// Keep Readable/pipeline imported only if needed later; void to avoid unused warnings
void Readable;
void pipeline;
