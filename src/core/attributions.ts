export interface OpenSourceAttribution {
  group: 'model' | 'library';
  name: string;
  role: string;
  license: string;
  url: string;
  upstreamName?: string;
  upstreamUrl?: string;
  note?: string;
}

/**
 * Single source of truth for open-source AI model & core library attributions and licenses.
 * Verified against upstream repositories on 2026-12-02.
 */
export const OPEN_SOURCE_ATTRIBUTIONS: OpenSourceAttribution[] = [
  {
    group: 'model',
    name: 'Qwen2.5-1.5B-Instruct（MLC WebGPU 量化版）',
    role: '深度档本地大模型',
    license: 'Apache-2.0',
    url: 'https://huggingface.co/mlc-ai/Qwen2.5-1.5B-Instruct-q4f16_1-MLC',
    upstreamName: 'Qwen/Qwen2.5-1.5B-Instruct',
    upstreamUrl: 'https://huggingface.co/Qwen/Qwen2.5-1.5B-Instruct',
    note: '原模型由通义千问团队按 Apache-2.0 开源，经 MLC-LLM 量化适配浏览器 WebGPU 本地推理。',
  },
  {
    group: 'model',
    name: 'firm-redact-uer-cluener2020-int8',
    role: '轻快档中文商业专精引擎',
    license: '上游权重未单独声明（框架 UER-py 为 Apache-2.0）',
    url: 'https://huggingface.co/DrDavidH/firm-redact-uer-cluener2020-int8',
    upstreamName: 'uer/roberta-base-finetuned-cluener2020-chinese',
    upstreamUrl: 'https://huggingface.co/uer/roberta-base-finetuned-cluener2020-chinese',
    note: '基于 UER-py（Apache-2.0）与 CLUENER2020 中文命名实体数据集微调的 ONNX INT8 量化版；仅用于浏览器本地推理。',
  },
  {
    group: 'library',
    name: 'Transformers.js (@huggingface/transformers)',
    role: '浏览器本地 ONNX 推理运行时',
    license: 'Apache-2.0',
    url: 'https://github.com/huggingface/transformers.js',
  },
  {
    group: 'library',
    name: 'WebLLM (@mlc-ai/web-llm)',
    role: '浏览器 WebGPU 本地大模型运行时',
    license: 'Apache-2.0',
    url: 'https://github.com/mlc-ai/web-llm',
  },
  {
    group: 'library',
    name: 'PDF.js (pdfjs-dist)',
    role: '纯本地文字版 PDF 解析',
    license: 'Apache-2.0',
    url: 'https://github.com/mozilla/pdf.js',
  },
  {
    group: 'library',
    name: 'JSZip',
    role: '纯本地 Word / Excel 保排版解包与重建',
    license: 'MIT',
    url: 'https://github.com/Stuk/jszip',
  },
];
