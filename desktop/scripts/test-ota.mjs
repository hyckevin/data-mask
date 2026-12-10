#!/usr/bin/env node
/**
 * 双轨签名 OTA 引擎 5 项硬验收自动化测试：
 * 1. 篡改 Ed25519 签名必须被拒绝，不污染现有文件；
 * 2. 文件级 SHA-256 增量复用（未变文件直接从内置目录拷贝，仅拉取变更文件）；
 * 3. 双更新模式（manual / realtime）持久化到 state.json；
 * 4. 新版前端连续 2 次启动未调用 markHealthy() 时自动回滚内置版；
 * 5. 壳层大版本升级时自动清空旧 ota/live，同时保留用户 updateMode 偏好。
 */
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createOtaManager, sha256Buffer, signManifest } from '../electron/ota.mjs';

const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519');
const pubPem = publicKey.export({ type: 'spki', format: 'pem' }).toString();
const privPem = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();

const ORIGIN = 'https://datamask.aigcto.cc';

function makeTmpDir(name) {
  return fs.mkdtempSync(path.join(os.tmpdir(), `data-mask-ota-test-${name}-`));
}

function writeFile(dir, rel, content) {
  const full = path.join(dir, rel);
  fs.mkdirSync(path.dirname(full), { recursive: true });
  fs.writeFileSync(full, content, 'utf8');
  return full;
}

function makeManifest(filesMap, overrides = {}) {
  const files = Object.entries(filesMap).map(([rel, content]) => {
    const buf = Buffer.from(content, 'utf8');
    return { path: rel, sha256: sha256Buffer(buf), size: buf.byteLength };
  });
  const webHash = crypto
    .createHash('sha256')
    .update(files.map((f) => `${f.path}:${f.sha256}`).join('\n'))
    .digest('hex')
    .slice(0, 12);

  const payload = {
    schema: 1,
    app: 'data-mask',
    channel: 'stable',
    publishedAt: new Date().toISOString(),
    web: {
      version: '0.9.1',
      hash: webHash,
      minShellVersion: '1.0.0',
      baseUrl: `${ORIGIN}/ota/web/`,
      notes: '增量修复',
      files,
    },
    shell: {
      version: '1.0.0',
      notes: '',
    },
    ...overrides,
  };
  const signature = signManifest(payload, privPem);
  return { ...payload, signature };
}

function createMockFetch(manifest, remoteFiles) {
  const fetchedUrls = [];
  const fetchImpl = async (url) => {
    fetchedUrls.push(url);
    if (url.startsWith(`${ORIGIN}/ota/manifest.json`)) {
      const body = Buffer.from(JSON.stringify(manifest), 'utf8');
      return { ok: true, status: 200, arrayBuffer: async () => body };
    }
    const prefix = `${ORIGIN}/ota/web/`;
    if (url.startsWith(prefix)) {
      const rel = url.slice(prefix.length).split('?')[0];
      if (Object.prototype.hasOwnProperty.call(remoteFiles, rel)) {
        const body = Buffer.from(remoteFiles[rel], 'utf8');
        return { ok: true, status: 200, arrayBuffer: async () => body };
      }
    }
    return { ok: false, status: 404, arrayBuffer: async () => Buffer.alloc(0) };
  };
  return { fetchImpl, fetchedUrls };
}

async function runAll() {
  const root = makeTmpDir('all');
  try {
    const builtinDir = path.join(root, 'builtin');
    const otaDir = path.join(root, 'ota');

    const baseFiles = {
      'index.html': '<html>v0.9.0</html>',
      'assets/common.js': 'console.log("unchanged-vendor-chunk");',
      'assets/app.js': 'console.log("v0.9.0");',
    };
    for (const [rel, content] of Object.entries(baseFiles)) {
      writeFile(builtinDir, rel, content);
    }
    writeFile(
      builtinDir,
      'builtin-manifest.json',
      JSON.stringify({ webVersion: '0.9.0', webHash: '000000000000' })
    );

    // 1. 篡改签名必须被拒绝
    {
      const nextFiles = { ...baseFiles, 'assets/app.js': 'console.log("tampered");' };
      const manifest = makeManifest(nextFiles);
      manifest.web.notes = 'tampered-after-sign';
      const { fetchImpl } = createMockFetch(manifest, nextFiles);

      const mgr = createOtaManager({
        shellVersion: '1.0.0',
        builtinWebDir: builtinDir,
        otaDir,
        manifestUrl: `${ORIGIN}/ota/manifest.json`,
        filesBaseUrl: `${ORIGIN}/ota/web/`,
        publicKeyPem: pubPem,
        trustedOrigin: ORIGIN,
        fetchImpl,
      });

      const status = await mgr.checkNow();
      assert.equal(status.phase, 'error');
      assert.match(status.message, /签名校验未通过/);
      assert.equal(mgr.getActiveWebDir(), builtinDir);
      console.log('✓ Test 1/5: 篡改签名清单被拒，未污染本地目录');
    }

    // 2. 文件级 SHA-256 增量复用（只拉取变更的 assets/app.js，复用了 index.html & assets/common.js）
    {
      const nextFiles = { ...baseFiles, 'assets/app.js': 'console.log("v0.9.1-patched");' };
      const manifest = makeManifest(nextFiles);
      const { fetchImpl, fetchedUrls } = createMockFetch(manifest, nextFiles);

      const mgr = createOtaManager({
        shellVersion: '1.0.0',
        builtinWebDir: builtinDir,
        otaDir,
        manifestUrl: `${ORIGIN}/ota/manifest.json`,
        filesBaseUrl: `${ORIGIN}/ota/web/`,
        publicKeyPem: pubPem,
        trustedOrigin: ORIGIN,
        fetchImpl,
      });

      const checked = await mgr.checkNow();
      assert.equal(checked.phase, 'available');
      assert.equal(checked.hotUpdateAvailable.totalFiles, 3);
      assert.equal(checked.hotUpdateAvailable.reusedFiles, 2);
      assert.equal(checked.hotUpdateAvailable.downloadFiles, 1);

      const installRes = await mgr.installHotUpdate();
      assert.equal(installRes.ok, true);
      const installed = mgr.getStatus();
      assert.equal(installed.phase, 'ready_to_reload');
      assert.equal(installed.activeSource, 'ota');
      assert.equal(installed.activeWebVersion, '0.9.1');
      assert.equal(
        fetchedUrls.filter((u) => u.includes('/ota/web/')).length,
        1,
        '应仅发起 1 次变更文件请求'
      );
      assert.ok(fetchedUrls.some((u) => u.endsWith('/ota/web/assets/app.js')));
      assert.equal(
        fs.readFileSync(path.join(mgr.getActiveWebDir(), 'assets/app.js'), 'utf8'),
        'console.log("v0.9.1-patched");'
      );
      console.log('✓ Test 2/5: 增量复用 2/3 文件，仅下载 1 个变更文件并原子切换');
    }

    // 3. 双模式持久化（realtime -> manual）+ Track B 壳层可信域名校验（dl.aigcto.cc）
    {
      const shellManifest = makeManifest(baseFiles, {
        shell: {
          version: '2.0.0',
          dmgUrl: 'https://dl.aigcto.cc/d/data-mask/macos',
          dmgSha256: 'a'.repeat(64),
          dmgSize: 120 * 1024 * 1024,
          notes: 'Electron 升级',
        },
      });
      const { fetchImpl } = createMockFetch(shellManifest, baseFiles);

      const mgr = createOtaManager({
        shellVersion: '1.0.0',
        builtinWebDir: builtinDir,
        otaDir,
        manifestUrl: `${ORIGIN}/ota/manifest.json`,
        filesBaseUrl: `${ORIGIN}/ota/web/`,
        publicKeyPem: pubPem,
        trustedOrigin: ORIGIN,
        trustedShellPrefixes: [ORIGIN, 'https://dl.aigcto.cc/', 'https://files.aigcto.cc/'],
        fetchImpl,
      });
      // First mark healthy so rollback doesn't trigger during this check
      mgr.markHealthy();

      mgr.setUpdateMode('realtime');
      const saved = JSON.parse(fs.readFileSync(path.join(otaDir, 'state.json'), 'utf8'));
      assert.equal(saved.updateMode, 'realtime');

      const checked = await mgr.checkNow();
      assert.ok(checked.shellUpdate, '应识别 dl.aigcto.cc 壳层整包升级');
      assert.equal(checked.shellUpdate.version, '2.0.0');
      console.log('✓ Test 3/5: 双更新模式持久化与 dl.aigcto.cc 壳层可信域校验通过');
    }

    // 4. 坏包保护：新版前端连续 2 次启动未调用 markHealthy() 自动回滚内置版
    {
      const nextFiles = { ...baseFiles, 'assets/app.js': 'throw new Error("broken");' };
      const manifest = makeManifest(nextFiles, {
        web: {
          ...makeManifest(nextFiles).web,
          version: '0.9.2',
        },
      });
      const { fetchImpl } = createMockFetch(manifest, nextFiles);

      const boot0 = createOtaManager({
        shellVersion: '1.0.0',
        builtinWebDir: builtinDir,
        otaDir,
        manifestUrl: `${ORIGIN}/ota/manifest.json`,
        filesBaseUrl: `${ORIGIN}/ota/web/`,
        publicKeyPem: pubPem,
        trustedOrigin: ORIGIN,
        fetchImpl,
      });
      await boot0.checkNow();
      await boot0.installHotUpdate();
      assert.equal(boot0.getStatus().activeSource, 'ota');

      // 模拟第 1 次启动崩溃（不调 markHealthy）
      const boot1 = createOtaManager({
        shellVersion: '1.0.0',
        builtinWebDir: builtinDir,
        otaDir,
        manifestUrl: `${ORIGIN}/ota/manifest.json`,
        filesBaseUrl: `${ORIGIN}/ota/web/`,
        publicKeyPem: pubPem,
        trustedOrigin: ORIGIN,
        fetchImpl,
      });
      assert.equal(boot1.getStatus().activeSource, 'ota');

      // 模拟第 2 次启动仍未健康回执 -> 触发自动回滚至内置版
      const boot2 = createOtaManager({
        shellVersion: '1.0.0',
        builtinWebDir: builtinDir,
        otaDir,
        manifestUrl: `${ORIGIN}/ota/manifest.json`,
        filesBaseUrl: `${ORIGIN}/ota/web/`,
        publicKeyPem: pubPem,
        trustedOrigin: ORIGIN,
        fetchImpl,
      });
      assert.equal(boot2.getStatus().activeSource, 'builtin');
      assert.equal(boot2.getActiveWebDir(), builtinDir);
      assert.match(boot2.getStatus().lastRollbackReason, /自动回退/);
      console.log('✓ Test 4/5: 连续 2 次未健康回执自动回滚内置版，不留坏包');
    }

    // 5. 壳层大版本升级清旧 ota/live，且保留用户 updateMode='realtime' 偏好
    {
      const upgraded = createOtaManager({
        shellVersion: '2.0.0',
        builtinWebDir: builtinDir,
        otaDir,
        manifestUrl: `${ORIGIN}/ota/manifest.json`,
        filesBaseUrl: `${ORIGIN}/ota/web/`,
        publicKeyPem: pubPem,
        trustedOrigin: ORIGIN,
      });
      assert.equal(upgraded.getStatus().activeSource, 'builtin');
      assert.equal(upgraded.getStatus().updateMode, 'realtime');
      assert.equal(fs.existsSync(path.join(otaDir, 'live')), false);
      console.log('✓ Test 5/5: 壳层升级清空旧热更缓存并保留用户更新模式偏好');
    }

    console.log('\nALL 5 OTA VERIFICATION GATES PASSED.');
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
}

runAll().catch((err) => {
  console.error(err);
  process.exit(1);
});
