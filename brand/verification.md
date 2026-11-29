# data-mask VI 规范包验收记录（verification.md）

## 1. 验收基本面

| 项目 | 记录值 |
|---|---|
| 项目与规范 | `data-mask` · 钛灰精密仪（Matte Titanium） |
| 文档版本与状态 | `v1.0.0` · `approved` |
| 验收日期 | `2026-11-29` |
| 构建产物 SHA-256 | `5be3ce8575e275a1a0e069f91e7b389d5e73f12d616af80a5ce0a95998ec43ab` |
| 验收环境 | macOS · Python 3.13.2 · Pandoc 3.9.0.2 · Node v24.21.0 · 无头 Chromium（`browse`） |
| 验收视口宽度 | 桌面 `1440×900` · 窄屏 `390×844` |

---

## 2. 构建链与结构检查

| 检查项 | 结果 | 证据与说明 |
|---|---|---|
| 连续两次构建字节一致性 | 通过 | `python3 brand/build-styleguide.py brand` 连续两次输出完全一致的 SHA-256：`5be3ce8575e275a1a0e069f91e7b389d5e73f12d616af80a5ce0a95998ec43ab`。 |
| `--check` 一致性校验 | 通过 | `python3 brand/build-styleguide.py brand --check` 退出码 `0`。 |
| 契约、预览与 Token 结构 | 通过 | 30 组组件契约、5 套页面模式双向 1:1 配对；首个 `:root` 包含全部核心 12 槽位（含 `--motion-level: L1`）与完整四段 `@token` 注释；8 份源文件全部内嵌并带 SHA-256。 |
| 合并经典脚本语法校验 | 通过 | 构建器内置 `node --check` 通过。 |
| 广告拦截敏感类名/ID 排查 | 通过 | 扫描 `vi.css`、`src/guide.css`、`src/previews.html`、`src/controls.js`，`ad` / `ads` / `banner` / `sponsor` / `promo` / `popup` 命中数均为 `0`。 |

---

## 3. 浏览器结构、离线与控件部件扫描

| 检查项 | 视口 / 状态 | 结果 | 实测输出摘要 |
|---|---|---|---|
| `scripts/check-guide.js` | `1440×900` | 通过 | `structurePassed: true`，`duplicateIds: []`，`external: []`，`missingNames: []`，`brokenImages: []`，`horizontalOverflow: false`，`components: 30`，`sources: 8`。 |
| `scripts/check-guide.js` | `390×844` | 通过 | 首轮测出 `--max-width` 1080px 样本条与 `.dm-sidebar` 盒模型溢出；修复 `vi.css` 盒模型与 `@token value` 后复测 `structurePassed: true`，`horizontalOverflow: false`。 |
| `scripts/check-control-parts.js` | 闭合态 & 下拉展开态 & 模态框打开态 | 通过 | 零报错（无普通字体字符充当箭头，自定义 `[data-csel]` 均具备可见几何 SVG 折线图标）；已人工核对 `<details>` 源码区展开指示与 `<input type="search">` 系统边界。 |
| 离线零外部请求验证 | `file://` 本地加载 | 通过 | `browse network` 仅记录 `GET file:///.../brand/styleguide.html`（`200`，`594904B`），外部请求数为 `0`；`browse console --errors` 控制台报错为 `0`。 |

---

## 4. 交互、键盘、焦点与状态恢复实测

| 控件族 / 场景 | 结果 | 实测证据 |
|---|---|---|
| 按钮 hover / 禁用态 | 通过 | 主按钮悬停前 `backgroundColor` 为 `rgb(236, 238, 241)`，悬停触发过渡变为 `rgb(250, 251, 251)`（趋近 `#FFFFFF`）；禁用按钮 `opacity: 0.45` 且不响应点击。 |
| 输入框 hover + focus 共存 | 通过 | 聚焦 `#pv-inp-normal` 并同时将指针悬停其上时，外层 `.dm-input-wrap` 计算样式保持 `outlineStyle: solid`、`outlineColor: rgb(217, 119, 54)`（`--accent`），焦点环未被悬停覆盖。 |
| 自定义 Select（单选 / 可搜索） | 通过 | 点击 `.csel-trigger` 展开（`aria-expanded="true"`）→ 选中「标准结构保留」回填 `data-value="balanced"` → 点击 `.csel-clear` 恢复占位；可搜索变体输入「金额」筛选剩 `1` 项，按 `Escape` 收起且焦点精确回到 `.csel-trigger`。 |
| 分段切换与拨动开关 | 通过 | 点击分段按钮同步切换 `aria-pressed="true"` 并更新状态文本；点击带读数开关 `aria-checked` 在 `true`/`false` 间切换并联动读数文案。 |
| 表单报错零跳动与恢复 | 通过 | 空提交前 `.dm-field-msg` 实测高度 `18px`，触发报错后高度仍为 `18px`（零位移跳动），填入合法名称重提后自动清除错误态并恢复提示。 |
| 标签页键盘漫游与手风琴 | 通过 | `pv-tab-1` 聚焦后按 `ArrowRight` 切换至 `pv-tab-2` 并自动转移焦点且显示对应面板；单开手风琴点击第二项自动收起第一项。 |
| 模态框与抽屉打开 / Esc / 回焦 | 通过 | 打开 `#pv-modal-std` 与 `#pv-drawer-r` 后按 `Escape`，弹层隐藏且 `document.activeElement` 精确归还至各自原触发按钮。 |
| Toast / 可关闭标签 / 规范检索 | 通过 | 触发 Toast 呈现于 `#dm-toast-region` 且点「关闭」立即销毁；可关闭标签支持隐藏与一键恢复；规范检索输入 `--accent` 返回命中列表并可清空恢复。 |

---

## 5. WCAG 2.1 Level AA 对比度实测表

参考标准：W3C WCAG 2.1 Level AA（2018-06-05，2026-11-29 核对）。由本机 sRGB 相对亮度脚本逐项实测：

| 前景 Token（色值） | 背景 Token（色值） | 实测对比度 | 判定与使用边界 |
|---|---|---|---|
| `--text` (`#F2F3F5`) | `--bg` (`#131416`) | `16.60:1` | 通过 AAA |
| `--text` (`#F2F3F5`) | `--surface` (`#1B1D20`) | `15.21:1` | 通过 AAA |
| `--text` (`#F2F3F5`) | `--surface-2` (`#23262A`) | `13.68:1` | 通过 AAA |
| `--cta-text` (`#131416`) | `--cta-bg` (`#ECEEF1`) | `15.86:1` | 通过 AAA（主操作按钮） |
| `--text-muted` (`#9298A1`) | `--bg` / `--surface` / `--surface-2` | `6.34:1` / `5.81:1` / `5.23:1` | 全部通过 AA（≥4.5:1） |
| `--accent` / `--ent-org` (`#D97736`) | `--bg` / `--surface` / `--surface-2` | `5.83:1` / `5.34:1` / `4.81:1` | 全部通过 AA（≥4.5:1） |
| `--trust` / `--ent-money` (`#58A482`) | `--bg` / `--surface` / `--surface-2` | `6.19:1` / `5.67:1` / `5.10:1` | 全部通过 AA（≥4.5:1） |
| `--ent-person` (`#7DA1C4`) | `--bg` / `--surface` / `--surface-2` | `6.82:1` / `6.25:1` / `5.62:1` | 全部通过 AA（≥4.5:1） |
| `--ent-proj` (`#A394C7`) | `--bg` / `--surface` / `--surface-2` | `6.69:1` / `6.13:1` / `5.51:1` | 全部通过 AA（≥4.5:1） |
| `--ent-contact` / `--state-danger` (`#C98282`) | `--bg` / `--surface` / `--surface-2` | `6.14:1` / `5.63:1` / `5.06:1` | 全部通过 AA（≥4.5:1） |
| `--border-control` (`#686F7A`) | `--bg` / `--surface` | `3.79:1` / `3.48:1` | 通过 SC 1.4.11 非文字对比度（≥3.0:1） |
| `--text-faint` (`#5E646E`) | `--bg` / `--surface` | `3.09:1` / `2.83:1` | **受限项**：低于 4.5:1，仅限禁用态与纯装饰编号，规范已明文禁止用于可读正文与提示。 |

---

## 6. 不适用项、已知局限与未验证范围

- **浅色页面主题**：不适用。本规范明确声明暗室钛灰单主题，仅 `favicon.svg` 适配浏览器明暗标签栏。
- **页面级演出动效**：不适用（未启用）。本规范锁定 `L1` 克制档，仅交付控件级与微进场过渡，不含滚动视差或开屏序列。
- **未验证的真实设备与跨系统项**：
  1. 本次窄屏验收基于桌面无头 Chromium 的 `390×844` 视口模拟，尚未在 iOS Safari / Android Chrome 真机触控屏上复测。
  2. 尚未在真实 macOS VoiceOver / Windows NVDA 读屏软件中进行语音逐项通读。
  3. 本规范为纯离线包，未在 Windows 实体机上核对 Microsoft YaHei / Consolas 的系统字体渲染差异。
