/**
 * data-mask macOS 离线桌面客户端主进程：
 * 1. 仅绑定 127.0.0.1（优先固定端口 48329 保障 IndexedDB 项目字典跨重启持久不丢，冲突回退随机端口）
 * 2. /models/* 优先直读 userData/models/（用户主动从 R2 下载落盘的永久离线模型），其余优先读 OTA live/ 并兜底内置 web/
 * 3. 渲染层严格物理断网拦截器：放行且仅放行 127.0.0.1 / localhost / data: / blob: / file:，外网请求 100% 物理阻断；
 *    唯一的联网入口是主进程内的「主动检查更新（Ed25519 验签）」和「主动下载模型（R2 公开桶）」！
 */
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { app, BrowserWindow, ipcMain, Notification, session, shell } from 'electron';
import { createModelManager } from './model-manager.mjs';
import { createOtaManager } from './ota.mjs';
import {
  DEFAULT_UPDATE_MODE,
  MODELS_R2_BASE_URL,
  OTA_MANIFEST_URL,
  OTA_ORIGIN,
  OTA_PUBLIC_KEY_PEM,
  SHELL_DOWNLOAD_FALLBACK_URL,
  TRUSTED_EXTERNAL_PREFIXES,
} from './ota-config.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const APP_TITLE = 'data-mask · 纯本地文档脱敏工作台';
const PREFERRED_PORT = 48329;
const REALTIME_INTERVAL_MS = 30 * 60 * 1000;

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.webp': 'image/webp',
  '.woff2': 'font/woff2',
  '.wasm': 'application/wasm',
  '.onnx': 'application/octet-stream',
  '.bin': 'application/octet-stream',
};

let mainWindow = null;
let server = null;
let serverUrl = '';
let activeWebDir = '';
let builtinWebDir = '';
let builtinHubDir = '';
let hubApiHandler = null;
let modelsRootDir = '';
let otaManager = null;
let modelManager = null;
let realtimeBootTimer = null;
let realtimePollTimer = null;

function resolveBuiltinWebDir() {
  return app.isPackaged
    ? path.join(process.resourcesPath, 'web')
    : path.resolve(__dirname, '../staged/web');
}

function resolveBuiltinHubDir() {
  if (app.isPackaged) {
    return path.join(process.resourcesPath, 'hub');
  }
  const staged = path.resolve(__dirname, '../staged/hub');
  if (fs.existsSync(path.join(staged, 'http-api.mjs'))) return staged;
  return path.resolve(__dirname, '../../dist-hub');
}

async function loadPrivacyHubHandler() {
  const apiPath = path.join(builtinHubDir, 'http-api.mjs');
  if (!fs.existsSync(apiPath)) return null;
  try {
    const mod = await import(pathToFileURL(apiPath).href);
    return typeof mod.handleHubApiRequest === 'function' ? mod.handleHubApiRequest : null;
  } catch {
    return null;
  }
}

function formatOtaStatus(raw) {
  const phaseMap = {
    idle: 'idle',
    checking: 'checking',
    up_to_date: 'up-to-date',
    available: 'available',
    downloading: 'downloading',
    ready_to_reload: 'ready',
    shell_available: 'shell-update',
    error: 'error',
  };
  const done = raw.progress?.completed ?? 0;
  const total = raw.progress?.total ?? 0;
  const percent = total > 0 ? Math.min(100, Math.round((done / total) * 100)) : 0;

  return {
    status: phaseMap[raw.phase] || 'idle',
    updateMode: raw.updateMode || 'manual',
    shellVersion: raw.shellVersion || app.getVersion(),
    currentWebVersion: raw.activeWebVersion || app.getVersion(),
    latestWebVersion: raw.hotUpdateAvailable?.version || null,
    progress: percent,
    downloadedFiles: done,
    totalFiles: total,
    notes: raw.hotUpdateAvailable?.notes || raw.shellUpdate?.notes || '',
    error: raw.phase === 'error' ? raw.message || '检查更新失败' : null,
    lastCheckedAt: raw.lastCheckedAt || null,
    shellUpdate: raw.shellUpdate || null,
  };
}

function resolveStaticTarget(rel) {
  // 1. User-downloaded local AI models in userData/models/
  if (rel.startsWith('models/')) {
    const modelRel = rel.slice('models/'.length);
    const userModelFile = path.join(modelsRootDir, modelRel);
    if (fs.existsSync(userModelFile) && fs.statSync(userModelFile).isFile()) {
      return userModelFile;
    }
    return null;
  }

  // 2. Active OTA live web dir -> fallback to builtin web dir -> SPA index.html
  const primary = path.join(activeWebDir, rel);
  if (fs.existsSync(primary) && fs.statSync(primary).isFile()) return primary;

  const fallback = path.join(builtinWebDir, rel);
  if (fs.existsSync(fallback) && fs.statSync(fallback).isFile()) return fallback;

  const indexPrimary = path.join(activeWebDir, 'index.html');
  if (fs.existsSync(indexPrimary)) return indexPrimary;
  return path.join(builtinWebDir, 'index.html');
}

function listenOnPort(httpServer, port) {
  return new Promise((resolve, reject) => {
    const onError = (err) => {
      httpServer.off('listening', onListening);
      reject(err);
    };
    const onListening = () => {
      httpServer.off('error', onError);
      const addr = httpServer.address();
      resolve(`http://127.0.0.1:${addr.port}`);
    };
    httpServer.once('error', onError);
    httpServer.once('listening', onListening);
    httpServer.listen(port, '127.0.0.1');
  });
}

async function startStaticServer() {
  server = http.createServer(async (req, res) => {
    const urlPath = decodeURIComponent((req.url || '/').split('?')[0]);

    // 0. Built-in local Privacy Hub API (/api/hub/*) on 127.0.0.1:48329
    if (urlPath.startsWith('/api/hub') && hubApiHandler) {
      const handled = await hubApiHandler(req, res, {
        hubCliPath: path.join(builtinHubDir, 'cli.mjs'),
        hookRunnerPath: path.join(builtinHubDir, 'hook-runner.mjs'),
        onTicketCreated: (ticket) => {
          try {
            if (Notification.isSupported()) {
              new Notification({
                title: 'data-mask AI 隐私盾 · 待确认放行',
                body: `${ticket.client} 请求读取「${ticket.fileName}」，请核对脱敏前后对比后放行。`,
              }).show();
            }
          } catch {
            // ignore notification failure
          }
        },
      });
      if (handled) return;
    }

    const rel = urlPath === '/' ? 'index.html' : urlPath.replace(/^\/+/, '');
    if (rel.includes('..')) {
      res.writeHead(403);
      res.end('Forbidden');
      return;
    }

    const target = resolveStaticTarget(rel);
    if (!target || !fs.existsSync(target)) {
      res.writeHead(404);
      res.end('Not Found');
      return;
    }

    const stat = fs.statSync(target);
    const ext = path.extname(target).toLowerCase();
    res.writeHead(200, {
      'Content-Type': MIME[ext] || 'application/octet-stream',
      'Content-Length': stat.size,
      'Accept-Ranges': 'bytes',
      'Cache-Control': ext === '.html' ? 'no-cache' : 'public, max-age=3600',
    });
    if (req.method === 'HEAD') {
      res.end();
      return;
    }
    fs.createReadStream(target).pipe(res);
  });

  try {
    serverUrl = await listenOnPort(server, PREFERRED_PORT);
  } catch {
    serverUrl = await listenOnPort(server, 0);
  }
  return serverUrl;
}

/**
 * 渲染层绝对零外连防火墙：
 * 渲染进程只能访问 127.0.0.1 / localhost 与本机协议，一切外部域名（包括任何埋点或第三方接口）物理阻断。
 * OTA 验签与 R2 模型下载均由主进程受控执行，且默认仅响应用户主动点击。
 */
function installStrictOfflineFirewall() {
  session.defaultSession.webRequest.onBeforeRequest((details, callback) => {
    const url = details.url;
    if (
      url.startsWith('http://127.0.0.1') ||
      url.startsWith('http://localhost') ||
      url.startsWith('devtools://') ||
      url.startsWith('file://') ||
      url.startsWith('data:') ||
      url.startsWith('blob:')
    ) {
      callback({ cancel: false });
      return;
    }
    callback({ cancel: true });
  });
}

function syncRealtimePolling() {
  if (realtimeBootTimer) {
    clearTimeout(realtimeBootTimer);
    realtimeBootTimer = null;
  }
  if (realtimePollTimer) {
    clearInterval(realtimePollTimer);
    realtimePollTimer = null;
  }
  if (!otaManager || otaManager.getStatus().updateMode !== 'realtime') return;

  realtimeBootTimer = setTimeout(() => {
    otaManager.checkNow({ autoInstall: true }).catch(() => {});
  }, 2500);
  realtimePollTimer = setInterval(() => {
    otaManager.checkNow({ autoInstall: true }).catch(() => {});
  }, REALTIME_INTERVAL_MS);
}

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1320,
    height: 840,
    minWidth: 960,
    minHeight: 640,
    title: APP_TITLE,
    backgroundColor: '#1D2025',
    webPreferences: {
      preload: path.join(__dirname, 'preload.mjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
    },
  });

  mainWindow.loadURL(serverUrl);
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    // Allow explicit user clicks on open-source attribution links or official download links to open in default browser
    if (
      url.startsWith('https://huggingface.co/') ||
      url.startsWith('https://github.com/') ||
      url.startsWith('https://www.xiaohongshu.com/') ||
      TRUSTED_EXTERNAL_PREFIXES.some((p) => url.startsWith(p))
    ) {
      shell.openExternal(url);
    }
    return { action: 'deny' };
  });
}

app.whenReady().then(async () => {
  builtinWebDir = resolveBuiltinWebDir();
  builtinHubDir = resolveBuiltinHubDir();
  hubApiHandler = await loadPrivacyHubHandler();
  modelsRootDir = path.join(app.getPath('userData'), 'models');

  otaManager = createOtaManager({
    shellVersion: app.getVersion(),
    builtinWebDir,
    otaDir: path.join(app.getPath('userData'), 'ota'),
    manifestUrl: OTA_MANIFEST_URL,
    filesBaseUrl: `${OTA_ORIGIN}/ota/web/`,
    publicKeyPem: OTA_PUBLIC_KEY_PEM,
    trustedOrigin: OTA_ORIGIN,
    trustedShellPrefixes: TRUSTED_EXTERNAL_PREFIXES,
    defaultUpdateMode: DEFAULT_UPDATE_MODE,
    onStatusChange: (raw) => {
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send('ota:state', formatOtaStatus(raw));
      }
    },
  });

  modelManager = createModelManager({
    modelsRootDir,
    r2BaseUrl: MODELS_R2_BASE_URL,
    onProgress: (payload) => {
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send('models:progress', payload);
      }
    },
  });

  activeWebDir = otaManager.getActiveWebDir();

  installStrictOfflineFirewall();
  await startStaticServer();
  createWindow();
  syncRealtimePolling();

  // OTA IPC
  ipcMain.handle('ota:getState', () => formatOtaStatus(otaManager.getStatus()));
  ipcMain.handle('ota:check', async (_, opts) => formatOtaStatus(await otaManager.checkNow(opts)));
  ipcMain.handle('ota:downloadAndInstall', async () => {
    await otaManager.installHotUpdate();
    return formatOtaStatus(otaManager.getStatus());
  });
  ipcMain.handle('ota:setUpdateMode', (_, mode) => {
    const next = otaManager.setUpdateMode(mode);
    syncRealtimePolling();
    return formatOtaStatus(next);
  });
  ipcMain.handle('ota:markHealthy', () => formatOtaStatus(otaManager.markHealthy()));
  ipcMain.handle('ota:reloadToLatest', () => {
    activeWebDir = otaManager.getActiveWebDir();
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.loadURL(`${serverUrl}/?v=${Date.now()}`);
    }
    return formatOtaStatus(otaManager.getStatus());
  });
  ipcMain.handle('ota:openShellDownload', () => {
    const rawUrl = otaManager.getStatus().shellUpdate?.dmgUrl || SHELL_DOWNLOAD_FALLBACK_URL;
    if (TRUSTED_EXTERNAL_PREFIXES.some((p) => rawUrl.startsWith(p))) {
      shell.openExternal(rawUrl);
    } else {
      shell.openExternal(SHELL_DOWNLOAD_FALLBACK_URL);
    }
  });

  // Models IPC (user-initiated R2 download to local userData/models)
  ipcMain.handle('models:getState', () => modelManager.getState());
  ipcMain.handle('models:download', (_, tier) => modelManager.downloadModel(tier));
  ipcMain.handle('models:cancel', () => modelManager.cancelDownload());
  ipcMain.handle('models:remove', (_, tier) => modelManager.removeModel(tier));
});

app.on('activate', () => {
  if (BrowserWindow.getAllWindows().length === 0 && serverUrl) {
    createWindow();
  }
});

app.on('window-all-closed', () => {
  if (modelManager) modelManager.cancelDownload();
  if (server) server.close();
  app.quit();
});
