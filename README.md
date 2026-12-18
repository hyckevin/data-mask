# data-mask

| 字段 | 内容 |
| :--- | :--- |
| **作者** | Kevin（黄凯文AI落地） |
| **版本** | v1.0.0 |
| **开源协议** | [MIT](./LICENSE) |
| **更新日期** | 2026-12-18 |
| **迭代次数** | 21 |

- **在线网页版（即开即用 / 禁装 `.exe` 环境兜底）**：[https://datamask.aigcto.cc](https://datamask.aigcto.cc)
- **Windows 离线桌面客户端（x64 免管理员安装包 / 绿色便携版 `.exe`）**：[立即下载](https://dl.aigcto.cc/d/data-mask/windows)
- **macOS 离线桌面客户端（Apple Silicon `.dmg`）**：[立即下载](https://dl.aigcto.cc/d/data-mask/macos)

## 简介
`data-mask` 是一款「一核四端」纯本地零上传职场文档隐私脱敏与还原工作台：覆盖 **Windows / macOS 双平台离线桌面客户端**、**在线网页版**，并内置**跨平台本地 MCP 隐私盾**（支持 Claude Code、Cursor、Antigravity、Codex 等 AI 工具接入统一开关、脱敏前后人工确认放行门与上下文文件审计台）。支持纯文本 / Markdown、Word（`.docx`）、Excel（`.xlsx`）和文字版 PDF（`.pdf`）的敏感实体识别、隐蔽区清洗与可逆还原，全流程零上传，支持断网验真。

### 隐私与统计透明说明
- **文档内容 100% 本地处理**：无论在线网页版、macOS 离线客户端还是本地源码运行，原文、文档解析、映射字典、脱敏结果与还原结果均绝不上传任何服务器。
- **匿名统计边界**：在线网页版（`datamask.aigcto.cc`）仅采集不含任何文档内容、敏感词与文件名的匿名访问及功能次数统计（开始脱敏、完成、导出、下载点击）；**macOS 离线客户端（物理断网拦截）与本地源码运行均为 0 外连、0 统计**。

### 快速启动
- **Windows 离线客户端（x64 · 免管理员权限安装 / 绿色便携版）**：
  - 官方下载（安装版，推荐）：[立即下载](https://dl.aigcto.cc/d/data-mask/windows)（备用线路：[国内镜像](https://dl.aigcto.cc/d/data-mask/windows?mirror=cn)）
  - 当前安装包：`data-mask-1.1.0-x64-setup.exe`（88 MB，免管理员权限安装，SHA-256：`c1dd49183a0830a0c8807d6dac2fd1ef6482e039f2412231e7b21e8c88404929`）
  - 单文件绿色便携版：[data-mask-1.1.0-x64-portable.exe](https://files.aigcto.cc/releases/data-mask/1.1.0/data-mask-1.1.0-x64-portable.exe)（88 MB，免安装双击即用，SHA-256：`26c6d6ae8ca857e7f1f8833f033eb0042d767250fcd20bad3aa0188c452735b1`）
  - 首次打开如遇 Windows SmartScreen 蓝色提示「Windows 已保护你的电脑」，点击 **「更多信息 → 仍要运行」** 即可（个人开源免费软件未购商业 EV 签名证书）；若公司电脑严禁运行未签名 `.exe`，可直接使用网页版断网运行。
- **macOS 离线客户端（Apple Silicon）**：
  - 官方下载（全球加速）：[立即下载](https://dl.aigcto.cc/d/data-mask/macos)（下载慢可切换 [备用线路](https://dl.aigcto.cc/d/data-mask/macos?mirror=cn)）
  - 当前安装包：`data-mask-1.1.0-arm64.dmg`（110 MB，SHA-256：`5efa49f34c62e988216d80e4762e60a36d8aac5b72e35bafe8fcd11db7cfcf7e`）
  - 特性：内置 `127.0.0.1:48329` 本地静态服务、物理零外连防火墙（0 埋点、0 静默联网）与跨平台 **AI 隐私盾中枢**（MCP + 薄 Hook + 人工对比放行门 + 上下文文件审计台），支持 Ed25519 签名增量热更新与 R2 按需下载永久落盘的本地 AI 模型。

> [!NOTE]
> **首次打开提示「无法验证开发者」或「已损坏，无法打开」怎么办？**
>
> **安装包完好无损。** 本项目为个人免费开源软件，暂未向苹果缴纳每年 \$99 的开发者公证年费，通过浏览器下载时会触发 macOS 首次安全拦截（仅首次安装需操作一次，后续更新均走客户端内 Ed25519 签名热更新，不再弹窗）。
>
> **方法一（推荐，无需命令行）：**
> 1. 打开 `.dmg` 将 `data-mask.app` 拖入 **「应用程序（Applications）」**，双击一次后点弹窗里的 **「完成 / 取消」**（切勿点移到废纸篓）；
> 2. 打开 macOS **「系统设置 → 隐私与安全性」**，滑到底部找到 `data-mask` 的拦截记录，点击 **「仍要打开」** 并输入锁屏密码即可。
>
> **方法二（若个别系统版本未显示「仍要打开」按钮）：**
> 打开系统自带的 **「终端（Terminal）」**，粘贴执行下方命令清除浏览器下载隔离标记后即可正常双击打开：
>
> ```bash
> xattr -cr /Applications/data-mask.app
> ```
- **从源码本地启动**：
  ```bash
  pnpm install
  pnpm dev
  ```
  浏览器访问 `http://127.0.0.1:5173`（也可打开 `http://127.0.0.1:5173/?demo=1` 体验虚构尽调样例）。
- **macOS 双击快捷脚本**：双击根目录 [启动.command](./启动.command)、[演示.command](./演示.command)、[停止.command](./停止.command)（首次如遇系统安全拦截，右键 → 打开）。
- **跨平台本地 AI 隐私盾（CLI & MCP Server）**：
  ```bash
  pnpm run build:hub
  node dist-hub/cli.mjs connect claude-code   # 也支持 cursor / antigravity / codex
  node dist-hub/cli.mjs serve                 # 启动本机 127.0.0.1:48329 隐私中枢（桌面客户端已内置）
  ```
- **测试样例**：`samples/` 目录内置 3 份完全虚构的职场测试文件（`.md` / `.docx` / `.xlsx`），可直接拖入工作台体验保排版脱敏与还原。

## 推荐场景
- 职场个人需要用外部大模型（ChatGPT、Claude、Gemini、Kimi 等）辅助分析或润色含公司敏感信息的合同、纪要、方案与预算表格。
- 同一项目下有多份资料需要反复问大模型，希望跨文档、多轮对话共用同一套脱敏代号、别名合并规则与金额等比缩放系数。
- 需要可视化核对脱敏结果、划词补标、一键还原大模型输出，并自动标黄提示被大模型写歪的变形代号防止漏还原。
- 需要把项目映射字典用密码加密导出（`.dmvault`），在换设备时本地解密恢复。

## 禁用场景
- 不适用于需要原位改写复杂扫描件 PDF 排版并还原为原版 PDF 的场景（当前版本文字版 PDF 默认转结构化 Markdown 脱敏，不支持纯图片扫描件 OCR）。
- 不适用于企业级全员无感 API 流量拦截或后端网关（本工具为个人交互式本地工作台，不代理网络流量）。
- 不可替代专业法律合规审查：即使替换了直接实体名，若上下文特征过于独特仍可能被推断身份，发送前须人工复核。

## 依赖
- 运行环境：Node.js（推荐 v20+）与 `pnpm`，核心前端基于 React 19 + TypeScript + Vite 6 构建。
- 纯浏览器本地解析：Word / Excel 保排版处理依赖 `jszip` + 浏览器原生 XML DOM；文字版 PDF 提取依赖 `pdfjs-dist`（本地打包 Worker，不走外网 CDN）；加密备份使用浏览器原生 Web Crypto（`PBKDF2` + `AES-256-GCM`）。
- 可选两级本地中文 AI 引擎：
  - **轻快档（默认推荐）**：基于 `@huggingface/transformers` 在独立 Web Worker 中离线运行约 98 MB 简体中文商业专精模型（CLUENER2020 量化版），所有设备通用、秒级扫描；
  - **深度档（WebGPU 本地大模型）**：基于 `@mlc-ai/web-llm` 分片流式加载约 840 MB 的 `Qwen2.5-1.5B` 本地大模型（30 分片支持续传，运行库本地托管），附严格原文逐字回查防编造护栏，缓存后支持完全断网运行。

### 开源协议与使用边界
- 本项目以 [MIT License](./LICENSE) 永久免费开源，欢迎提交 Issue 与 Pull Request；不承接个人零散免费定制或终身运维承诺。

### 开源模型与组件致谢
| 名称 | 用途 | 开源协议 / 出处 |
| :--- | :--- | :--- |
| [Qwen/Qwen2.5-1.5B-Instruct](https://huggingface.co/Qwen/Qwen2.5-1.5B-Instruct) & [MLC 量化版](https://huggingface.co/mlc-ai/Qwen2.5-1.5B-Instruct-q4f16_1-MLC) | 深度档本地大模型 | **Apache-2.0** |
| [DrDavidH/firm-redact-uer-cluener2020-int8](https://huggingface.co/DrDavidH/firm-redact-uer-cluener2020-int8) | 轻快档中文商业专精引擎 | 上游权重 [uer/roberta-base-finetuned-cluener2020-chinese](https://huggingface.co/uer/roberta-base-finetuned-cluener2020-chinese) 未单独附 LICENSE（训练框架 [UER-py](https://github.com/dbiir/UER-py) 为 Apache-2.0，数据集 [CLUENER2020](https://github.com/CLUEbenchmark/CLUENER2020)） |
| `@huggingface/transformers` / `@mlc-ai/web-llm` / `pdfjs-dist` / `jszip` | 浏览器本地推理与文档解析 | Apache-2.0 / MIT |
