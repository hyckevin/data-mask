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
