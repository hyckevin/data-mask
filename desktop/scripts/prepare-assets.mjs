#!/usr/bin/env node
/**
 * Build offline desktop frontend bundle (VITE_DESKTOP_OFFLINE=1, ZERO Umami script)
 * + cross-platform Privacy Hub bundle (dist-hub -> desktop/staged/hub),
 * slim duplicate WASM (and keep q4f32 on Windows x64),
 * and generate builtin-manifest.json for file-level SHA-256 delta OTA reuse.
 */
import { execSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const desktopDir = path.resolve(__dirname, '..');
const rootDir = path.resolve(desktopDir, '..');
const distDir = path.join(rootDir, 'dist');
const distHubDir = path.join(rootDir, 'dist-hub');
const stagedWebDir = path.join(desktopDir, 'staged', 'web');
const stagedHubDir = path.join(desktopDir, 'staged', 'hub');
const rootPkg = JSON.parse(fs.readFileSync(path.join(rootDir, 'package.json'), 'utf8'));
const desktopPkg = JSON.parse(fs.readFileSync(path.join(desktopDir, 'package.json'), 'utf8'));
const isWinTarget = process.argv.includes('--win') || process.platform === 'win32';

console.log(`1/5 Building pure-offline web bundle (target=${isWinTarget ? 'win-x64' : 'mac-arm64'})...`);
execSync('pnpm run build', {
  cwd: rootDir,
  stdio: 'inherit',
  env: {
    ...process.env,
    VITE_DESKTOP_OFFLINE: '1',
    VITE_UMAMI_WEBSITE_ID: '',
  },
});

console.log('2/5 Building cross-platform Privacy Hub (MCP + Hook + Local API)...');
execSync('pnpm run build:hub', {
  cwd: rootDir,
  stdio: 'inherit',
});

console.log('3/5 Copying dist/ -> desktop/staged/web/ and dist-hub/ -> desktop/staged/hub/...');
fs.rmSync(stagedWebDir, { recursive: true, force: true });
fs.mkdirSync(stagedWebDir, { recursive: true });
fs.cpSync(distDir, stagedWebDir, { recursive: true });

fs.rmSync(stagedHubDir, { recursive: true, force: true });
fs.mkdirSync(stagedHubDir, { recursive: true });
fs.cpSync(distHubDir, stagedHubDir, { recursive: true });

// Purity check: zero Umami script in desktop offline HTML
const indexHtml = fs.readFileSync(path.join(stagedWebDir, 'index.html'), 'utf8');
if (indexHtml.includes('/_a/script.js') || indexHtml.includes('umami')) {
  throw new Error('Offline purity failed: analytics script found in desktop staged index.html!');
}

console.log('4/5 Slimming duplicate WASM artifacts...');
const assetsDir = path.join(stagedWebDir, 'assets');
if (fs.existsSync(assetsDir)) {
  for (const name of fs.readdirSync(assetsDir)) {
    // ort/ already holds ort-wasm-simd-threaded.jsep.wasm; remove duplicate copy in assets/ if present
    if (/^ort-wasm-.*\.wasm$/i.test(name) && fs.existsSync(path.join(stagedWebDir, 'ort', 'ort-wasm-simd-threaded.jsep.wasm'))) {
      const dupPath = path.join(assetsDir, name);
      const sz = fs.statSync(dupPath).size;
      fs.rmSync(dupPath, { force: true });
      console.log(`   - Removed duplicate ${name} (${(sz / 1048576).toFixed(1)} MB)`);
    }
  }
}
// Apple Silicon (M1-M4) supports WebGPU shader-f16 natively; keep q4f32 on Windows x64 for broader GPU support
if (!isWinTarget) {
  const unusedF32 = path.join(stagedWebDir, 'mlc', 'Qwen2-1.5B-Instruct-q4f32_1_cs1k-webgpu.wasm');
  if (fs.existsSync(unusedF32)) {
    const sz = fs.statSync(unusedF32).size;
    fs.rmSync(unusedF32, { force: true });
    console.log(`   - Removed unused Apple Silicon f32 wasm (${(sz / 1048576).toFixed(1)} MB)`);
  }
} else {
  console.log('   - Preserved q4f32 WebGPU wasm for Windows x64 compatibility');
}

console.log('5/5 Generating builtin-manifest.json...');
const files = [];
function walk(dir, prefix = '') {
  const entries = fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name));
  for (const ent of entries) {
    if (ent.name === '.DS_Store' || ent.name === 'builtin-manifest.json') continue;
    const rel = prefix ? `${prefix}/${ent.name}` : ent.name;
    const full = path.join(dir, ent.name);
    if (ent.isDirectory()) walk(full, rel);
    else if (ent.isFile()) {
      const buf = fs.readFileSync(full);
      files.push({
        path: rel,
        sha256: createHash('sha256').update(buf).digest('hex'),
        size: buf.length,
      });
    }
  }
}
walk(stagedWebDir);

const webHash = createHash('sha256')
  .update(files.map((f) => `${f.path}:${f.sha256}`).join('\n'))
  .digest('hex')
  .slice(0, 12);

const totalBytes = files.reduce((s, f) => s + f.size, 0);
const builtinManifest = {
  schema: 1,
  app: 'data-mask',
  shellVersion: desktopPkg.version,
  webVersion: rootPkg.version || '1.0.0',
  webHash,
  fileCount: files.length,
  totalBytes,
  generatedAt: new Date().toISOString(),
  files,
};

fs.writeFileSync(
  path.join(stagedWebDir, 'builtin-manifest.json'),
  JSON.stringify(builtinManifest, null, 2) + '\n',
  'utf8'
);

console.log(
  `✓ Staged offline desktop web (${files.length} files, ${(totalBytes / 1048576).toFixed(2)} MB, webHash=${webHash}) + Privacy Hub bundle`
);
