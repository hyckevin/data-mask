import { copyFileSync, existsSync, mkdirSync, readdirSync } from 'node:fs';
import { join, resolve } from 'node:path';

const root = resolve(import.meta.dirname, '..');
const pnpmDir = join(root, 'node_modules', '.pnpm');
let ortDist = join(root, 'node_modules', 'onnxruntime-web', 'dist');

if (!existsSync(ortDist) && existsSync(pnpmDir)) {
  const match = readdirSync(pnpmDir).find((d) => d.startsWith('onnxruntime-web@'));
  if (match) {
    ortDist = join(pnpmDir, match, 'node_modules', 'onnxruntime-web', 'dist');
  }
}

const outDir = join(root, 'public', 'ort');
mkdirSync(outDir, { recursive: true });

const files = [
  ['ort-wasm-simd-threaded.jsep.mjs', 'ort-wasm-simd-threaded.jsep.js'],
  ['ort-wasm-simd-threaded.jsep.wasm', 'ort-wasm-simd-threaded.jsep.wasm'],
];

for (const [srcName, dstName] of files) {
  const src = join(ortDist, srcName);
  const dst = join(outDir, dstName);
  if (!existsSync(src)) {
    throw new Error(`Missing ONNX Runtime Web asset: ${src}`);
  }
  copyFileSync(src, dst);
}

// Ensure WebLLM Qwen2.5-1.5B WebGPU runtime WASM libs are staged locally (~5.9 MB each)
const mlcDir = join(root, 'public', 'mlc');
mkdirSync(mlcDir, { recursive: true });
const mlcBase = 'https://raw.githubusercontent.com/mlc-ai/binary-mlc-llm-libs/main/web-llm-models/v0_2_87/base';
const mlcLibs = [
  'Qwen2-1.5B-Instruct-q4f16_1_cs1k-webgpu.wasm',
  'Qwen2-1.5B-Instruct-q4f32_1_cs1k-webgpu.wasm',
];

for (const lib of mlcLibs) {
  const dst = join(mlcDir, lib);
  if (existsSync(dst)) continue;
  const resp = await fetch(`${mlcBase}/${lib}`);
  if (!resp.ok) {
    throw new Error(`Failed to fetch WebLLM runtime lib ${lib}: HTTP ${resp.status}`);
  }
  const { writeFileSync } = await import('node:fs');
  writeFileSync(dst, Buffer.from(await resp.arrayBuffer()));
}
