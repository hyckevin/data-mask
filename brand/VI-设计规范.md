---
title: data-mask VI 设计规范（钛灰精密仪 · Matte Titanium）
version: 1.0.0
status: approved
date: 2026-11-29
---

# data-mask VI 设计规范（钛灰精密仪 · Matte Titanium）

## 使用入口、范围与事实源

本规范服务 **data-mask**（纯浏览器本地零上传通用文档脱敏与大模型结果一键还原工作台），适用于桌面优先的 Web 应用（主验收宽度 1440px），并完整兼容 390px 窄屏与离线单页环境。

- **已覆盖范围**：工作台外壳、双栏审校与还原界面、项目工作区与列表、详情与规则配置、本地导入导出、基础与复合控件、状态反馈、L1 克制动效与可达性底线。
- **不覆盖范围**：原生移动 App 控件、大屏可视化展演、营销投放物料、高饱和度娱乐化视觉。
- **暗室单主题声明**：本规范默认采用暗室钛灰主题，不含浅色模式切换，以保持私密工作台低眩光一致体验；`favicon.svg` 独立适配浏览器明暗标签栏。

### 新人最短工作路径

1. **确认任务** → 核对需求是否属于工作台、列表、详情、设置或状态页范畴。
2. **选页面模式** → 从 §14 选择对应骨架，不自行发明导航或分栏顺序。
3. **组合组件** → 直接复用 §8 契约与 `vi.css` / `src/controls.js` 的共享实现。
4. **绑定语义 Token** → 仅消费语义层与组件层变量，禁止在业务样式中直接写死十六进制色或 `--p-*` 原始变量。
5. **补齐状态** → 覆盖 hover、focus、active、disabled、readonly、loading、empty、error 与无权限受限态。
6. **多维验收** → 在 1440px 与 390px 宽度下执行键盘可达性、焦点回焦、对比度与断网加载验收。
7. **记录变更** → 若涉及规则或 Token 调整，按 §15 更新源头并重建 `styleguide.html`。

### 权限与边界分级

- **可直接做**：使用既有页面模式、组合既有控件、绑定语义 Token、补充符合 §11 规范的界面文案。
- **须先评审**：新增实体分类色、新增基础控件、调整间距密度档、引入新断点或跨模块布局模式。
- **禁止自行扩展**：业务 CSS 中发明平行色值/圆角/阴影/z-index、使用原生 `<select>`、以普通字体字符充当下拉箭头、擅自升级为 L2/L3 常驻演出动画、或把真实业务字段与客户名写进 VI 规范包。

### 单一事实源

| 决策 | 唯一事实源 | 修改后动作 |
|---|---|---|
| 意图、语义、使用边界、模式与治理 | `VI-设计规范.md` | 同步实现与预览，运行构建器重建 |
| 原始/语义/组件 Token 与共享组件样式 | `vi.css` | 核对受影响契约与对比度，重建 |
| 共享控件行为与真实 DOM 预览 | `src/` | 复验交互、键盘与状态恢复，重建 |
| 品牌图形与标签栏明暗适配 | `favicon.svg` | 核对多尺寸展示，重建 |
| 人类阅读与验收产物 | `styleguide.html`（自动生成） | 禁止手改；发现偏差一律回溯源头 |

业务项目单向消费本规范包；包内严禁引用真实业务记录、客户名称、接口路径或权限实现。治理角色由「产品负责人」「设计维护人」「前端维护人」共同承担（具体人员姓名待团队排期指定，不提前虚构）。

---

## 0. 设计精神

**一句话方向：钛灰精密仪（Matte Titanium）——以徕卡相机与博朗工业仪表的沉静机械质感，让每一次文档脱敏与还原都像操作一台可离线验真的精密光学仪器。**

1. **低眩光暗室与物理分层优先**
   - **解决的问题**：长时间核对合同、表格与实体映射时，高反差纯白底刺眼，而无层级的纯黑底又会让信息糊成一团。
   - **禁止做法**：禁止引入纯白页面背景、大面积霓虹发光投影或超过 3 层的嵌套卡片。
   - **冲突优先级**：可读性对比度（AA ≥4.5:1）高于低饱和质感；物理层级清晰度高于装饰性留白。
   - **对应项**：`--bg`、`--bg-recess`、`--surface`、`--surface-2`、`--rim`、`#component-card`。
2. **唯一信号橙纪律，拒绝赛博闪烁**
   - **解决的问题**：脱敏工作台同时存在大量实体标注、状态与操作，若随处滥用高饱和色，用户将无法分辨真正需要人工复核的风险点。
   - **禁止做法**：禁止单屏内信号橙铺色超过 8% 面积；禁止将信号橙用于普通信息标签或次级按钮铺底；禁止任何脉冲呼吸动画。
   - **冲突优先级**：危险阻断（`--state-danger`）> 人工复核警示（`--accent`）> 主操作按钮（`--cta-bg` 铝银）> 实体分类色。
   - **对应项**：`--accent`、`--cta-bg`、`--trust`、`--ent-*`、`#component-tag`。
3. **机械卡位反馈，零演出干扰**
   - **解决的问题**：严肃的隐私保护工具需要让用户确信「点下去就生效」，而不是用花哨弹跳动画消耗注意力。
   - **禁止做法**：禁止弹性回弹曲线、禁止悬停放大超过 1.02、禁止非加载类的常驻循环动画。
   - **冲突优先级**：焦点可见性与零布局跳动优先于一切视觉过渡。
   - **对应项**：`--motion-level`（L1）、`--ease`、`--duration-fast`、`--duration-base`、§7 动效规范。

---

## 1. 品牌标识

### 1.1 标准组合

标准横排组合为「24×24 精密叠片图标 + 10px 间距 + `data-mask` 小写字标（`--font-display`，字重 600，字距 `-0.02em`）」。中文语境下如需副标题，以「纯本地文档脱敏工作台」置于次级说明位，不与英文主标拼接为混合字标。

### 1.2 安全区与最小尺寸

- **安全区**：图标四周保留不小于图标宽度 25% 的净空（24px 图标四周留白 ≥6px），严禁紧贴边框、文字或其他操作图标。
- **最小尺寸**：浏览器标签栏与紧凑行内引用最小 16×16px；顶栏标准尺寸 22×22px 至 24×24px；文档封面或空态引导最大 96×96px。

### 1.3 变体与禁用

- **主标（暗室默认）**：底板 `#1B1D20`、后层信号橙叠片 `#D97736`、前层铝银叠片 `#ECEEF1`。
- **浅底适配（浏览器浅色标签栏）**：底板 `#ECEEF1`、后层深信号橙 `#BD6226`、前层钛灰 `#1B1D20`（由 `favicon.svg` 内 `prefers-color-scheme: light` 自动切换）。
- **单色 / 反白**：仅在黑白打印审计页或单色水印中使用 `#F2F3F5` / `#131416` 轮廓版。
- **禁用行为**：禁止拉伸变形、更改双叠片相对偏移角度、为图标叠加霓虹外发光、或替换非本色板内的颜色。

### 1.4 品牌图标 / Favicon

图标灵感源自「真数据与影子层叠」的机械叠片结构：后方右上偏移的信号橙矩形代表受保护的敏感原文层，前方左下压覆的铝银矩形代表对外交付的脱敏影子层。三种角色颜色全部取自本规范色板（底色 `--surface` / `--cta-bg`，强调层 `--accent` / `--accent-strong`，主层 `--cta-bg` / `--surface`），无臆造色。

原始 SVG 源码位于 `favicon.svg`（下方「完整源文件」区由构建器原样展示，不在此手抄第二份）。引用方式为 `<link rel="icon" type="image/svg+xml" href="favicon.svg">`。

<div class="guide-icon-board">
  <div class="guide-icon-panel is-dark">
    <div class="guide-vlabel">暗室背景（#131416）· 多尺寸实渲染</div>
    <div class="guide-icon-sizes">
      <div class="guide-icon-cell"><img src="favicon.svg" width="16" height="16" alt="16px 图标"><span>16px</span></div>
      <div class="guide-icon-cell"><img src="favicon.svg" width="32" height="32" alt="32px 图标"><span>32px</span></div>
      <div class="guide-icon-cell"><img src="favicon.svg" width="64" height="64" alt="64px 图标"><span>64px</span></div>
      <div class="guide-icon-cell"><img src="favicon.svg" width="96" height="96" alt="96px 图标"><span>96px</span></div>
    </div>
    <div class="guide-tab-mock" style="background:#1B1D20;border-color:#2D3137;color:#F2F3F5;">
      <img src="favicon.svg" width="16" height="16" alt="暗色标签栏图标">
      <span>data-mask — 本地工作台</span>
    </div>
  </div>
  <div class="guide-icon-panel is-light">
    <div class="guide-vlabel" style="color:#454A54;">浅色标签栏模拟（#ECEEF1）· prefers-color-scheme: light</div>
    <div class="guide-icon-sizes">
      <div class="guide-icon-cell"><svg width="16" height="16" viewBox="0 0 32 32" aria-label="16px 浅色图标"><rect width="32" height="32" rx="6" fill="#ECEEF1"/><rect x="12" y="6" width="14" height="16" rx="2.5" fill="#BD6226"/><rect x="6" y="10" width="14" height="16" rx="2.5" fill="#1B1D20"/></svg><span>16px</span></div>
      <div class="guide-icon-cell"><svg width="32" height="32" viewBox="0 0 32 32" aria-label="32px 浅色图标"><rect width="32" height="32" rx="6" fill="#ECEEF1"/><rect x="12" y="6" width="14" height="16" rx="2.5" fill="#BD6226"/><rect x="6" y="10" width="14" height="16" rx="2.5" fill="#1B1D20"/></svg><span>32px</span></div>
      <div class="guide-icon-cell"><svg width="64" height="64" viewBox="0 0 32 32" aria-label="64px 浅色图标"><rect width="32" height="32" rx="6" fill="#ECEEF1"/><rect x="12" y="6" width="14" height="16" rx="2.5" fill="#BD6226"/><rect x="6" y="10" width="14" height="16" rx="2.5" fill="#1B1D20"/></svg><span>64px</span></div>
      <div class="guide-icon-cell"><svg width="96" height="96" viewBox="0 0 32 32" aria-label="96px 浅色图标"><rect width="32" height="32" rx="6" fill="#ECEEF1"/><rect x="12" y="6" width="14" height="16" rx="2.5" fill="#BD6226"/><rect x="6" y="10" width="14" height="16" rx="2.5" fill="#1B1D20"/></svg><span>96px</span></div>
    </div>
    <div class="guide-tab-mock" style="background:#FFFFFF;border-color:#C7CCD4;color:#1B1D20;">
      <svg width="16" height="16" viewBox="0 0 32 32" aria-hidden="true"><rect width="32" height="32" rx="6" fill="#ECEEF1"/><rect x="12" y="6" width="14" height="16" rx="2.5" fill="#BD6226"/><rect x="6" y="10" width="14" height="16" rx="2.5" fill="#1B1D20"/></svg>
      <span>data-mask — 本地工作台</span>
    </div>
  </div>
</div>

---

## 2. 色彩系统

色彩按「原始色板（`--p-*`）→ 语义层（核心 12 槽位 + 扩展槽位）→ 组件/实体层」三层组织。全部准确色值与解析结果见下方自动生成的「完整 Token 与实际效果」区，本节仅规定语义分工、用量纪律、对比度底线与扩展插入规则。

### 2.1 暗室层级与用量纪律

- **中性表面占 88% 以上面积**：凹槽底盘（`--bg-recess`）< 页面主底（`--bg`）< 沉降副栏（`--surface-recess`）< 一阶卡片（`--surface`）< 二阶工具条/表头（`--surface-2`）< 悬停反馈（`--surface-hover`）。
- **铝银主操作（`--cta-bg` / `--cta-text`）**：用于全页最高优先级主 CTA，每屏主操作区仅允许 1 个铝银实心主按钮，与暗室形成 15.86:1 的清晰锚点。
- **信号橙（`--accent`）**：全屏面积严格控制在 ≤8%，仅用于焦点环、当前激活态指示线、需人工复核的模糊匹配芯片、以及第一类实体（机构）。
- **信任绿（`--trust` / `--state-success`）**：专用于本地离线安全状态点、精确还原校验标记与成功反馈，不与品牌强调色混用。

### 2.2 对比度实测底线（WCAG 2.1 AA）

- `--text` 于 `--bg` 实测 **16.60:1**，于 `--surface` **15.21:1**，于 `--surface-2` **13.68:1**（均达 AAA）。
- `--text-muted` 于 `--bg` **6.34:1**，于 `--surface` **5.81:1**，于 `--surface-2` **5.23:1**（全部达 AA）。
- `--cta-text` 于 `--cta-bg` **15.86:1**（AAA）。
- `--accent` 与全部 5 类实体色（`--ent-org`、`--ent-person`、`--ent-proj`、`--ent-money`、`--ent-contact`）在 `--surface` 上实测 **5.34:1 至 6.25:1**，在 `--surface-2` 上实测 **4.81:1 至 5.62:1**（全部达 AA）。
- `--border-control`（交互表单边框）于 `--surface` 实测 **3.48:1**、于 `--bg` **3.79:1**（满足 WCAG 2.1 SC 1.4.11 非文字对比度 ≥3.0:1）。
- `--text-faint` 于 `--surface` 为 **2.83:1**，**仅允许用于禁用态与纯装饰序号**，严禁承载任何可读正文、表单说明或必填提示。

### 2.3 实体分类色与图表序列及第 N+1 个插入规则

默认 5 类实体色同时作为统计图表的固定分类色序（同屏分类建议上限 5 类，极限上限 8 类；超过 8 类合并为「其他」并用 `--text-muted` 渲染）：

1. 序号 1 · 机构 / 公司：`--ent-org` + `--ent-org-bg`（占位前缀 `[ORG-nn]`）
2. 序号 2 · 人名 / 角色：`--ent-person` + `--ent-person-bg`（占位前缀 `[PER-nn]`）
3. 序号 3 · 项目 / 产品：`--ent-proj` + `--ent-proj-bg`（占位前缀 `[PRJ-nn]`）
4. 序号 4 · 金额 / 指标：`--ent-money` + `--ent-money-bg`（占位前缀 `[AMT-nn]`）
5. 序号 5 · 联系方式 / 证件：`--ent-contact` + `--ent-contact-bg`（占位前缀 `[CNT-nn]`）

- **非颜色区分要求**：所有实体芯片必须同步展示等宽分类前缀（如 `[ORG-01]`）；图表系列同步使用线型（实线/虚线/点划线）或标记形状（圆/方/三角/菱形）辅助区分，确保色觉障碍用户仍可完整判读。
- **第 N+1 个分类色插入规则（扩展至 6–8 类时）**：
  1. 在 HSL 色环的空隙段取色（现有 5 色色相约位于 24°、210°、258°、153°、0°），优先按顺序插入 **52°（黄铜赭）→ 185°（氧化青）→ 320°（灰梅紫）**，保证与邻近色相间隔 **≥30°**。
  2. 饱和度锁死在 **32%–50%** 区间，保持矿石低饱和工业质感，禁止荧光色。
  3. 明度锁死在 **62%–72%** 区间，并必须在 `--surface-2` 上通过 **≥4.5:1** 实测对比度；对应底纹统一取同色相 **12% 不透明度**。

---

## 3. 字体系统

| 角色 | Token | 字体栈策略与分工 |
|---|---|---|
| 展示与标题 | `--font-display` | 优先本机已安装的 Space Grotesk / Noto Sans SC，离线回退至 PingFang SC（macOS）/ Microsoft YaHei（Windows）/ 系统无衬线；负责页面主标题、卡片标题与品牌字标。 |
| 正文与控件 | `--font-body` | 优先 Inter / Noto Sans SC，离线回退系统无衬线栈；负责全部界面控件、表格文本与审校正文。 |
| 等宽与数据 | `--font-mono` | 优先 JetBrains Mono，离线回退 SFMono-Regular / Menlo / Consolas / monospace；强制配合 `font-variant-numeric: tabular-nums`，用于实体占位符、文件名、版本号、日期与计数。 |

- **离线与许可边界**：正式规范包与离线交付物**严禁依赖 Google Fonts 等外部字体 CDN**，确保断网零请求。若后续随桌面端或内网包打包 `.woff2`，Space Grotesk、Inter、JetBrains Mono 与 Noto Sans SC 均采用 SIL Open Font License 1.1（允许商用与嵌入）。
- **跨系统外观差异说明**：在未安装上述开源字体的离线环境中，macOS 将自动回退至苹方（PingFang SC）与 SF Mono，Windows 回退至微软雅黑与 Consolas；行高与字宽存在轻微系统级差异，组件宽度已预留弹性空间避免截断。

---

## 4. 字号层级

| 层级 | Token | 推荐字重 | 行高 Token | 典型用途 |
|---|---|---|---|---|
| 展示大标 | `--text-display` | `--weight-semibold` | `--lh-tight` | 独立欢迎页与品牌概览主标 |
| 一级标题 | `--text-2xl` | `--weight-semibold` | `--lh-tight` | 页面主标题与规范大章标题 |
| 二级标题 | `--text-xl` | `--weight-semibold` | `--lh-snug` | 区块标题与工作台子区头 |
| 三级标题 | `--text-lg` | `--weight-semibold` | `--lh-snug` | 卡片头、模态框与抽屉标题 |
| 标准正文 | `--text-md` | `--weight-regular` | `--lh-base` / `--lh-prose` | 审校文档正文、手风琴标题与说明段 |
| 控件文字 | `--text-sm` | `--weight-medium` | `--lh-snug` | 按钮、输入框、表格单元、侧栏与导航项 |
| 辅助与代码 | `--text-xs` | `--weight-regular` | `--lh-snug` | 表头、表单提示、面包屑、角标与等宽编号 |

<div class="guide-type-board" aria-label="字号层级实渲染样本">
  <div class="guide-type-row"><span class="guide-type-meta">--text-display / 600</span><div style="font-family:var(--font-display);font-size:var(--text-display);font-weight:var(--weight-semibold);line-height:var(--lh-tight);letter-spacing:-0.03em;">真数据留本机</div></div>
  <div class="guide-type-row"><span class="guide-type-meta">--text-2xl / 600</span><div style="font-family:var(--font-display);font-size:var(--text-2xl);font-weight:var(--weight-semibold);line-height:var(--lh-tight);">项目脱敏与还原工作台</div></div>
  <div class="guide-type-row"><span class="guide-type-meta">--text-xl / 600</span><div style="font-family:var(--font-display);font-size:var(--text-xl);font-weight:var(--weight-semibold);line-height:var(--lh-snug);">实体映射校准与别名归一</div></div>
  <div class="guide-type-row"><span class="guide-type-meta">--text-lg / 600</span><div style="font-family:var(--font-display);font-size:var(--text-lg);font-weight:var(--weight-semibold);line-height:var(--lh-snug);">工作区字典配置</div></div>
  <div class="guide-type-row"><span class="guide-type-meta">--text-md / 400</span><div style="font-size:var(--text-md);line-height:var(--lh-base);">所有文档解析、敏感实体替换与映射存储均在当前浏览器本地执行，不向远端发送任何报文。</div></div>
  <div class="guide-type-row"><span class="guide-type-meta">--text-sm / 500</span><div style="font-size:var(--text-sm);font-weight:var(--weight-medium);line-height:var(--lh-snug);">控件标签 · 表格数据 · 导航项 · 辅助说明文案</div></div>
  <div class="guide-type-row"><span class="guide-type-meta">--text-xs / mono</span><div class="dm-mono" style="font-size:var(--text-xs);color:var(--text-muted);">[ORG-01] · 2026-11-29 14:20 · 18 处实体 · 0 KB 上传</div></div>
</div>

---

## 5. 间距、网格与通用布局

- **基准步进**：采用 4px 原子网格（`--space-1` 至 `--space-8`），页面内容最大宽度锁定 `--max-width`（1080px），工作台主容器内边距 20px–24px。
- **固定区域阅读顺序**：顶栏导航（品牌 + 视图切换 + 离线状态 + 主动作）→ 左侧项目工作区侧栏（`--sidebar-w`，窄屏自动堆叠至上方）→ 工作区页头（面包屑 + 标题 + 区域动作）→ 主工作区（双栏审校或数据表）→ 全局反馈层（Toast / 抽屉 / 模态框）。
- **允许布局组合**：
  - **主辅双栏**（`1.25fr : 0.85fr`）：用于「文档正文审校 + 右侧映射字典」。
  - **侧栏 + 列表主区**：用于项目工作区文档列表与筛选表格。
  - **单栏分节表单**：用于规则与加密设置页（表单最大行宽 ≤680px）。
- **禁止组合**：禁止三栏以上等宽密集数据表并排；禁止在模态框内部再嵌套多列工作台；表格或横向标签栏仅允许在自身容器内局部 `overflow-x: auto`，**严禁出现整页级横向溢出**。

---

## 6. 描边、圆角、尺寸与层级

- **圆角克制阶梯**：实体芯片与内嵌按钮用 `--radius-xs`（3px）；按钮、输入框与下拉触发器用 `--radius-sm`（4px）；卡片、工作台壳体、弹窗与抽屉统一用 `--radius`（6px）；文件拖拽区用 `--radius-lg`（10px）；状态点、角标与开关用 `--radius-pill`。禁止业务端擅自使用 16px–24px 泡泡圆角破坏工业精密感。
- **控件高度与点击目标**：常规输入/按钮高度 `--ctrl-h-md`（40px）；紧凑工具条按钮 `--ctrl-h-sm`（32px）；所有可点击图标按钮在窄屏下保证 ≥32×32px 命中区且相邻间距 ≥8px。
- **描边与顶部倒角高光**：卡片外框 1px `--border` + 顶部 1px inset `--rim` 模拟阳极氧化金属倒角；表单输入与选择控件统一采用 1px `--border-control` 满足 WCAG 3:1 边界可见。
- **阴影与 Z-index 层级**：阴影仅分两档（轻浮起 `--shadow-sm` 与双层主壳/弹窗 `--shadow`），遮罩固定 `--scrim`；层级严格遵循 `--z-sticky`（40）< `--z-dropdown`（120）< `--z-drawer`（220）< `--z-modal`（320）< `--z-toast`（420）。
- **文本选区**：全站 `::selection` 使用 `--accent-soft` 底纹配 `--text` 主字，保证选中审校段落时对比清晰。

---

## 7. 动效与状态反馈

- **动效档位声明**：`--motion-level: L1`（克制档）。**选档理由**：data-mask 是严肃的本地文档脱敏与审校生产力工具，用户进入页面是为了准确核对并完成任务，而非观赏演出；因此仅准入瞬时状态反馈、机械卡位切换与轻度进场，严禁常驻装饰动画。
- **动效基调**：**机械卡位、短促干脆、零回弹、零常驻演出**。
- **已实现控件参数**：快速反馈 `--duration-fast`（170ms）、基准过渡 `--duration-base`（210ms）、弹层过渡 `--duration-slow`（280ms），统一缓动 `--ease`（`cubic-bezier(0.16, 1, 0.3, 1)`）。按钮按下位移限定 `translateY(1px)`（≤2px，严格落入 L1 上限）。
- **页面级演出排除声明**：滚动视差、开屏序列、背景粒子等页面级演出不在本规范范围内（不支持 / 未启用）。
- **无障碍降级**：在 `@media (prefers-reduced-motion: reduce)` 下关闭全部状态过渡，仅保留低速加载旋转器提示处理中，全部功能与状态边界完整保留。

### 7.1 交互反馈覆盖清单（全量可操作元素）

| 可操作元素 | hover | active | focus-visible |
|---|---|---|---|
| 主按钮 / 次按钮 / 幽灵 / 危险 / 图标按钮 | 底色或边框提亮（170ms） | 机械下压 `translateY(1px)` | 2px `--accent` 外框（offset 2px），不被 hover 覆盖 |
| 品牌标与文字/导航链接 | 字色提至 `--text`，行内下划线转为 `--accent` | 保持可点击响应，无位移抖动 | 2px `--accent` 外框 |
| 文本输入 / 搜索 / 文本域 / 下拉触发器 | 边框提亮至 `--text-muted` | 展开菜单或聚焦光标 | 2px `--accent` 外框 + 边框同步变橙 |
| 分段切换 / 拨动开关 / 单选 / 复选 | 边框或字色提亮 | 滑块/圆点机械切换（170ms） | 2px `--accent` 外框 |
| 标签页 / 手风琴触发器 / 侧栏项 / 表格排序 | 字色或底色提亮 | 橙色下划线 `scaleX` / `+` 旋 45° / 即时排序 | 2px `--accent` 外框 |
| 卡片 / 映射行 / 实体芯片 / 可关闭标签 | 边框提亮或底色切至 `--surface-2` | 激活态追加 2px 橙左条或立即移除 | 可点子项具备 2px `--accent` 外框 |

### 7.2 L1 动效实时预览（可在 styleguide 现场触发）

<div class="guide-motion-board" aria-label="L1 克制动效实时预览台">
  <div class="guide-motion-card">
    <div class="guide-vlabel">L1 · 机械卡位进场（210ms · --ease）</div>
    <div class="guide-motion-stage">
      <span id="guide-m-detent" class="guide-motion-chip">[ORG-01] 叠片切换</span>
    </div>
    <button type="button" class="dm-btn dm-btn-secondary dm-btn-sm" data-replay-motion="guide-m-detent">重放进场卡位</button>
  </div>
  <div class="guide-motion-card">
    <div class="guide-vlabel">L1 · 按钮下压反馈（170ms · ≤1px）</div>
    <div class="guide-motion-stage">
      <button type="button" class="dm-btn dm-btn-primary dm-btn-sm">按住体验下压</button>
      <button type="button" class="dm-btn dm-btn-ghost dm-btn-sm">悬停对比</button>
    </div>
    <span class="guide-vlabel">hover 提亮 · active 下压 1px · 无缩放</span>
  </div>
  <div class="guide-motion-card">
    <div class="guide-vlabel">L1 · 拨动开关与加载态（唯一循环态）</div>
    <div class="guide-motion-stage">
      <button type="button" class="dm-switch" role="switch" aria-checked="true" aria-label="动效台测试开关" data-switch></button>
      <span class="dm-spin" aria-hidden="true"></span>
    </div>
    <span class="guide-vlabel">仅加载器允许循环旋转，零装饰脉冲</span>
  </div>
</div>

---

## 8. 基础控件契约

所有控件均遵循 `spec-package.md` 十项固定字段，预览与产品共享 `vi.css` 与 `src/controls.js`。

### 按钮 {#component-button}

| 字段 | 契约 |
|---|---|
| 名称与摘要 | 触发页面动作、提交表单或执行本地脱敏/导出命令的基础操作控件。 |
| 用途与禁用场景 | 用于即时动作与状态变更；页面跳转与锚点导航必须使用文字链接契约，严禁伪装成按钮；单屏主操作区仅限 1 个主按钮。 |
| 结构 | 可选前置 16px 图标 + 动词短句文案（图标按钮仅保留 16px 图标并强制配置 `aria-label`）。 |
| 变体 | `primary` 铝银主操作、`secondary` 钛灰次操作、`ghost` 线框幽灵操作、`danger` 危险确认操作、`icon` 方形图标按钮、`primary-small` 紧凑 32px 主操作。 |
| 状态矩阵 | `default` 正常静止可点击；`hover` 鼠标移入提亮底色或边框，保持可读且可点击；`focus` 键盘聚焦显示 2px 信号橙外框且不被悬停覆盖；`active` 按下时机械下压 1px，松开恢复；`loading` 点击异步任务时显示加载旋转器并设 aria-busy，完成后自动恢复原文案；`disabled` 透明度降至 0.45 且禁止鼠标手型与按压反馈，条件满足后移除禁用属性恢复。 |
| 属性表 | `type`（button/submit，默认 button，必选）；`disabled`（boolean，默认 false）；`aria-busy`（boolean，与 disabled 互斥）；`aria-label`（string，图标按钮必选）。 |
| 设计变量绑定 | `--cta-bg`、`--cta-bg-hover`、`--cta-text`、`--surface-2`、`--surface-hover`、`--border-control`、`--state-danger`、`--danger-soft`、`--ctrl-h-md`、`--ctrl-h-sm`、`--radius-sm`、`--duration-fast`、`--ease`。 |
| 设计—代码映射 | `.dm-btn`、`.dm-btn-primary`、`.dm-btn-secondary`、`.dm-btn-ghost`、`.dm-btn-danger`、`.dm-btn-icon`、`.dm-btn-sm`、`.is-loading`。 |
| 无障碍要求 | 原生 `<button>` 语义；支持 Tab 聚焦与 Enter/Space 触发；纯图标按钮必须提供清晰 `aria-label`。 |
| 负责人与变更记录 | 维护角色：设计维护人 / 前端维护人 · 组件版本 1.0.0 · 2026-11-29 首次定稿。 |

### 文字链接 {#component-link}

| 字段 | 契约 |
|---|---|
| 名称与摘要 | 承担路由跳转、锚点定位与辅助文档查看的导航型文字元素。 |
| 用途与禁用场景 | 与按钮严格分开；严禁用链接承载删除、保存、切换开关等状态变更操作。 |
| 结构 | 文本内容，可选末尾 12px 指向图标；行内链接默认保留下划线，导航链接以橙色底线标记当前页。 |
| 变体 | `inline` 正文行内链接、`nav` 顶栏导航链接、`muted` 次级辅助链接。 |
| 状态矩阵 | `default` 常态可点击；`hover` 悬停提亮字色与下划线，可点击；`focus` 键盘聚焦呈现 2px 信号橙外框；`current` 当前激活导航项呈现 2px 信号橙底线且标记 aria-current，切换路由后恢复；`disabled` 标记不可用并移除交互，权限恢复后可点。 |
| 属性表 | `href`（string，必选）；`aria-current`（page/false，导航变体使用）；`aria-disabled`（boolean，与可聚焦互斥）。 |
| 设计变量绑定 | `--accent`、`--text`、`--text-muted`、`--text-faint`、`--border-strong`、`--duration-fast`、`--ease`。 |
| 设计—代码映射 | `.dm-link`、`.dm-link-nav`、`.dm-link-muted`、`[aria-current="page"]`。 |
| 无障碍要求 | 使用原生 `<a>`；正文链接不单纯依赖颜色，保留可见下划线；禁用态同时设 `tabindex="-1"`。 |
| 负责人与变更记录 | 维护角色：设计维护人 / 前端维护人 · 组件版本 1.0.0 · 2026-11-29 首次定稿。 |

### 文本输入与搜索 {#component-input}

| 字段 | 契约 |
|---|---|
| 名称与摘要 | 单行文本录入、关键词筛选与本地加密口令输入控件。 |
| 用途与禁用场景 | 用于短文本、实体规则名、检索词与口令；超过两行的多行内容须改用文本域契约。 |
| 结构 | 外层凹槽容器（`.dm-input-wrap`）+ 可选前置图标/前缀 + 原生 `<input>` + 可选清除/显隐按钮/后缀。 |
| 变体 | `text` 标准单行输入、`search` 带前置检索图标与一键清空、`password` 带显隐切换的本地口令输入、`with-affix` 带等宽前后缀提示。 |
| 状态矩阵 | `default` 凹槽暗底配 3:1 钛灰边框，可录入；`hover` 悬停边框提亮至 --text-muted；`focus` 聚焦时边框与外框同步切换信号橙，鼠标移入不覆盖焦点；`readonly` 切换为虚线边框与次要字色，仅可选择复制，解除只读恢复；`error` 边框与焦点环切至危险砖红并设 aria-invalid，修正输入后恢复；`disabled` 降透明度至 0.48 且禁交互，解除后恢复。 |
| 属性表 | `type`（text/password，默认 text）；`placeholder`（string）；`readonly` / `disabled`（boolean，互斥）；`aria-invalid`（boolean）。 |
| 设计变量绑定 | `--bg-recess`、`--bg`、`--border-control`、`--border-strong`、`--accent`、`--state-danger`、`--text`、`--text-muted`、`--ctrl-h-md`、`--radius-sm`。 |
| 设计—代码映射 | `.dm-input-wrap`、`.dm-input`、`.dm-input-affix`、`.dm-input-action`、`[data-clear-input]`、`[data-toggle-password]`。 |
| 无障碍要求 | 必配显式 `<label for>` 或 `aria-label`；内置清除与显隐按钮支持键盘 Tab 与 Enter 操作且有清晰名称。 |
| 负责人与变更记录 | 维护角色：设计维护人 / 前端维护人 · 组件版本 1.0.0 · 2026-11-29 首次定稿。 |

### 文本域 {#component-textarea}

| 字段 | 契约 |
|---|---|
| 名称与摘要 | 多行自由文本录入区，用于自定义别名清单、粘贴待还原结果与备注说明。 |
| 用途与禁用场景 | 适用于 2 行以上输入；单行短词条与口令不得使用文本域。 |
| 结构 | 凹槽外框（`.dm-textarea-box`）+ 纵向可拉伸 `<textarea>` + 可选底部等宽实时字数统计栏。 |
| 变体 | `standard` 常规多行文本域、`with-counter` 带实时字数上限计数。 |
| 状态矩阵 | `default` 正常可输入与纵向拉伸；`hover` 边框提亮至 --text-muted；`focus` 呈现信号橙边框与 2px 外框；`readonly` 虚线边框仅允许选取复制；`error` 危险砖红边框与 aria-invalid，修改合规后恢复；`disabled` 透明降级并禁止编辑。 |
| 属性表 | `rows`（number，默认 3）；`maxlength`（number，计数变体必选）；`readonly` / `disabled`（boolean）。 |
| 设计变量绑定 | `--bg-recess`、`--border-control`、`--accent`、`--state-danger`、`--text`、`--text-muted`、`--font-mono`、`--lh-base`。 |
| 设计—代码映射 | `.dm-textarea-box`、`.dm-textarea`、`.dm-textarea-foot`、`[data-counter-input]`。 |
| 无障碍要求 | 关联 `<label for>`；字数统计使用可读等宽字体，报错时与提示文本建立可见对照。 |
| 负责人与变更记录 | 维护角色：设计维护人 / 前端维护人 · 组件版本 1.0.0 · 2026-11-29 首次定稿。 |

### 自定义下拉选择 {#component-select}

| 字段 | 契约 |
|---|---|
| 名称与摘要 | 单选与可检索枚举选择控件，完整控制暗室下拉面板外观与键盘交互。 |
| 用途与禁用场景 | 用于 4 项以上策略或类别选择；**严禁使用原生 `<select>`**，严禁用普通字体字符替代几何折线箭头；2–3 项互斥模式优先使用精密分段切换。 |
| 结构 | 触发按钮（`.csel-trigger`，含当前值、可选清除键、12×12 几何 SVG 折线）+ 浮起面板（`.csel-menu`，可选搜索框 + `role="listbox"` 选项列表 + 勾选 SVG）。 |
| 变体 | `single` 单选可清除下拉、`searchable` 面板内嵌实时检索过滤下拉。 |
| 状态矩阵 | `default` 闭合态展示当前值或占位提示；`hover` 悬停提亮边框与底色；`focus` 聚焦显示 2px 信号橙外框；`expanded` 点击或按方向键展开浮起面板且折线旋转 180°，按 Esc 或点外部收起并回焦；`selected` 已选项带信号橙浅底与勾选 SVG，点击清除键可还原占位；`error` 边框切为危险砖红，选中合法项自动恢复；`disabled` 触发器禁用不可展开。 |
| 属性表 | `data-csel`（必选初始化钩子）；`data-placeholder`（string）；`data-value`（string）；`aria-expanded`（true/false）。 |
| 设计变量绑定 | `--bg-recess`、`--surface`、`--surface-hover`、`--border-control`、`--border-strong`、`--accent`、`--accent-soft`、`--state-danger`、`--shadow-sm`、`--z-dropdown`。 |
| 设计—代码映射 | `.dm-select`、`[data-csel]`、`.csel-trigger`、`.csel-chevron`、`.csel-clear`、`.csel-menu`、`.csel-option`。 |
| 无障碍要求 | 触发器设 `aria-haspopup="listbox"` 与 `aria-expanded`；完整支持 ArrowUp/ArrowDown/Enter/Escape 键盘选值与回焦；勾选与清除均提供可见图形与名称。 |
| 负责人与变更记录 | 维护角色：设计维护人 / 前端维护人 · 组件版本 1.0.0 · 2026-11-29 首次定稿。 |

### 单选与分段切换 {#component-radio}

| 字段 | 契约 |
|---|---|
| 名称与摘要 | 在 2–4 个互斥项中完成单选或切换工作台审校/还原模式。 |
| 用途与禁用场景 | 表单内导出格式选择用标准单选组；工具栏高频模式切换用精密分段切换；超过 5 项改用自定义下拉选择。 |
| 结构 | 单选组为 18px 圆形选框 + 标签；分段切换为凹槽外轨（`.dm-segmented`）+ 内嵌滑块按钮（带 5px 指示点）。 |
| 变体 | `group` 标准圆形单选组、`segmented` 钛灰精密卡位分段切换。 |
| 状态矩阵 | `default` 未选中常态可点击；`hover` 边框或字色提亮；`focus` 呈现 2px 信号橙外框；`selected` 单选圆心或分段圆点亮起信号橙，分段按钮浮起为 --surface-2；`disabled` 降透明度且不可切换。 |
| 属性表 | `name`（string，单选组必选）；`checked` / `aria-pressed`（boolean）；`disabled`（boolean）。 |
| 设计变量绑定 | `--bg-recess`、`--surface-2`、`--border`、`--border-control`、`--accent`、`--rim`、`--duration-fast`。 |
| 设计—代码映射 | `.dm-choice-group`、`.dm-choice`、`.dm-segmented`、`.dm-seg-btn`、`[data-segmented]`。 |
| 无障碍要求 | 单选组包裹 `role="radiogroup"` 与 `aria-label`；分段按钮用 `aria-pressed` 暴露当前激活态并支持键盘切换。 |
| 负责人与变更记录 | 维护角色：设计维护人 / 前端维护人 · 组件版本 1.0.0 · 2026-11-29 首次定稿。 |

### 复选框 {#component-checkbox}

| 字段 | 契约 |
|---|---|
| 名称与摘要 | 独立布尔勾选项或表格多行批量选择的勾选控件。 |
| 用途与禁用场景 | 用于多选或表单提交型布尔开关；若开关点击后立即生效（无需保存按钮），应优先使用拨动开关。 |
| 结构 | 18×18px 微圆角凹槽方框 + 勾形/横杠状态标识 + 文字标签。 |
| 变体 | `single` 独立复选框、`indeterminate` 表格全选半选态。 |
| 状态矩阵 | `default` 未选中凹槽方框；`hover` 边框提亮；`focus` 2px 信号橙外框；`selected` 填充信号橙并显示深色勾选；`indeterminate` 填充信号橙并显示居中短横，点击后切换全选或清空；`disabled` 透明降级不可操作。 |
| 属性表 | `checked`（boolean）；`indeterminate`（boolean，由 `data-indeterminate` 或脚本设置）；`disabled`（boolean）。 |
| 设计变量绑定 | `--bg-recess`、`--border-control`、`--accent`、`--cta-text`、`--radius-xs`、`--duration-fast`。 |
| 设计—代码映射 | `.dm-choice input[type="checkbox"]`、`[data-indeterminate="true"]`。 |
| 无障碍要求 | 使用原生 `<input type="checkbox">` 包裹于 `<label>`，支持 Space 切换，半选态同步语义状态。 |
| 负责人与变更记录 | 维护角色：设计维护人 / 前端维护人 · 组件版本 1.0.0 · 2026-11-29 首次定稿。 |

### 开关 {#component-switch}

| 字段 | 契约 |
|---|---|
| 名称与摘要 | 博朗仪表风格的即时启停拨动开关，用于同比例缩放、别名归一等实时规则开关。 |
| 用途与禁用场景 | 仅用于点击后立即生效的二态设置；需要用户点「保存」才提交的表单项应使用复选框。 |
| 结构 | 40×22px 胶囊凹槽轨道 + 15px 金属圆形拨块；带参数变体包裹于 `.dm-switch-row` 内并附等宽数值读数。 |
| 变体 | `standard` 独立拨动开关、`with-meta` 带参数读数与状态说明行。 |
| 状态矩阵 | `default` 关闭态拨块居左呈中性灰；`hover` 轨道边框提亮；`focus` 2px 信号橙外框；`selected` 开启态拨块右移 18px 并亮起信号橙，点击可再次关闭；`disabled` 透明降级不可切换。 |
| 属性表 | `role="switch"`（必选）；`aria-checked`（true/false，必选）；`data-switch`（脚本钩子）；`disabled`（boolean）。 |
| 设计变量绑定 | `--bg-recess`、`--surface-recess`、`--border-control`、`--accent`、`--accent-soft`、`--text-muted`、`--duration-fast`。 |
| 设计—代码映射 | `.dm-switch`、`.dm-switch-row`、`[data-switch]`、`[aria-checked="true"]`。 |
| 无障碍要求 | 原生 `<button role="switch">`；支持 Space/Enter 切换；必须配置 `aria-label` 或关联标题。 |
| 负责人与变更记录 | 维护角色：设计维护人 / 前端维护人 · 组件版本 1.0.0 · 2026-11-29 首次定稿。 |

### 表单布局 {#component-form}

| 字段 | 契约 |
|---|---|
| 名称与摘要 | 规定标签位置、必填标记与固定高度校验提示位的表单编排规范。 |
| 用途与禁用场景 | 用于创建工作区、编辑词库与列表筛选条；禁止在错误出现时才动态插入 DOM 行导致按钮跳动。 |
| 结构 | 纵向字段组（label + 控件 + 固定 18px `.dm-field-msg` 预留位）或横向筛选表单条。 |
| 变体 | `vertical` 纵向标准表单、`inline-filter` 列表顶部行内筛选条。 |
| 状态矩阵 | `default` 预留位展示中性辅助说明；`error` 校验不通过时切换为砖红纠错建议（含下一步操作）并聚焦首错控件，不引起布局跳动；`success` 修正后恢复中性或成功确认提示。 |
| 属性表 | `novalidate`（boolean，自定义校验时启用）；`data-demo-form`（示例校验钩子）；`data-required-input`（必填项标记）。 |
| 设计变量绑定 | `--space-3`、`--text-xs`、`--text`、`--text-muted`、`--accent`、`--state-danger`。 |
| 设计—代码映射 | `.dm-form`、`.dm-form-inline`、`.dm-field`、`.dm-label`、`.dm-required`、`.dm-field-msg`。 |
| 无障碍要求 | 必填星号设 `aria-hidden="true"` 并在报错文案明确提示；报错后自动将焦点移回首个出错字段。 |
| 负责人与变更记录 | 维护角色：设计维护人 / 前端维护人 · 组件版本 1.0.0 · 2026-11-29 首次定稿。 |

### 本地文件导入区 {#component-upload}

| 字段 | 契约 |
|---|---|
| 名称与摘要 | 纯本地拖放与选择文档入口，强化「仅在浏览器内存解析、零上传」的安全感知。 |
| 用途与禁用场景 | 仅用于导入本地 `.docx` / `.xlsx` / `.pdf` / `.md` / `.txt` 文档；严禁在文案中使用「上传至云端」等违背零上传红线的表述。 |
| 结构 | 1.5px 虚线凹槽区 + 导入图标 + 支持格式说明 + 本地操作按钮。 |
| 变体 | `dropzone` 标准拖放区、`compact` 工作区内紧凑追加条。 |
| 状态矩阵 | `default` 虚线边框待拖放；`hover` 鼠标悬停或文件拖入时边框亮起信号橙并叠 6% 浅底；`focus` 内部按钮聚焦呈现 2px 信号橙外框；`error` 格式不支持或加密文件触发砖红边框与可恢复指引，重选文件即恢复；`disabled` 队列满或锁定态降透明不可点。 |
| 属性表 | `accept`（支持扩展名列表）；`multiple`（boolean）；`disabled`（boolean）。 |
| 设计变量绑定 | `--bg-recess`、`--border-control`、`--accent`、`--state-danger`、`--danger-soft`、`--radius-lg`、`--radius-sm`。 |
| 设计—代码映射 | `.dm-upload`、`.dm-upload-compact`、`.is-dragover`、`.is-error`、`.is-disabled`。 |
| 无障碍要求 | 触发按钮使用原生 `<button>`；系统文件选择器边界清晰标注，错误说明直接可读。 |
| 负责人与变更记录 | 维护角色：设计维护人 / 前端维护人 · 组件版本 1.0.0 · 2026-11-29 首次定稿。 |

### 顶栏导航 {#component-navbar}

| 字段 | 契约 |
|---|---|
| 名称与摘要 | 工作台顶层导航外壳，聚合品牌标识、一级视图切换、本地离线绿点与首要导入动作。 |
| 用途与禁用场景 | 每页仅保留 1 条主顶栏；禁止在顶栏堆叠超过 5 个导航项或塞入复杂搜索过滤条。 |
| 结构 | 左侧品牌组合（图标 + `data-mask`）+ 中部一级导航链接 + 右侧离线状态胶囊与主按钮。 |
| 变体 | `workspace` 标准工作台顶栏。 |
| 状态矩阵 | `default` 暗室底色配发丝底线；`hover` 导航项悬停提亮至 --text；`focus` 品牌标、导航项与按钮均具 2px 信号橙焦点环；`current` 当前视图项底部亮起 2px 信号橙指示线。 |
| 属性表 | `aria-label`（string，必选）；`aria-current`（page，当前视图项必选）。 |
| 设计变量绑定 | `--bg`、`--line-soft`、`--text`、`--text-muted`、`--accent`、`--trust`、`--z-sticky`。 |
| 设计—代码映射 | `.dm-navbar`、`.dm-brand`、`.dm-nav-list`、`.dm-link-nav`。 |
| 无障碍要求 | 使用 `<nav aria-label>`；品牌图标提供清晰 `alt` 文本；窄屏下折行不溢出。 |
| 负责人与变更记录 | 维护角色：设计维护人 / 前端维护人 · 组件版本 1.0.0 · 2026-11-29 首次定稿。 |

### 侧栏 {#component-sidebar}

| 字段 | 契约 |
|---|---|
| 名称与摘要 | 项目工作区与全局配置侧边导航，提供项目级隔离切换与文档数量角标。 |
| 用途与禁用场景 | 用于多项目切换与二级分类导航；单页简单工具无需强加空白侧栏；窄屏下自动转为全宽顶部栏。 |
| 结构 | 沉降副栏容器 + 大写等宽分组标题 + 导航项按钮（含右侧等宽计数角标）。 |
| 变体 | `expanded` 232px 标准展开侧栏、`compact` 64px 折叠图标侧栏。 |
| 状态矩阵 | `default` 次要文字静态排布；`hover` 悬停切至 --surface-2 与高对比字色；`focus` 2px 信号橙外框；`current` 当前激活项目带 2px 左侧信号橙竖条与 --surface-2 底色。 |
| 属性表 | `aria-current`（page，当前选中项必选）；`is-compact`（折叠类，折叠项须配 `aria-label`）。 |
| 设计变量绑定 | `--sidebar-w`、`--surface-recess`、`--surface-2`、`--border`、`--accent`、`--text`、`--text-muted`。 |
| 设计—代码映射 | `.dm-sidebar`、`.dm-sidebar.is-compact`、`.dm-sidebar-group`、`.dm-sidebar-item`。 |
| 无障碍要求 | 使用 `<aside aria-label>`；折叠态每项必须含 `aria-label`；支持 Tab 顺序穿越。 |
| 负责人与变更记录 | 维护角色：设计维护人 / 前端维护人 · 组件版本 1.0.0 · 2026-11-29 首次定稿。 |

### 面包屑 {#component-breadcrumb}

| 字段 | 契约 |
|---|---|
| 名称与摘要 | 标示工作区与文档审校详情的层级隶属路径。 |
| 用途与禁用场景 | 用于两级及以上深层详情页；一级主视图不强制显示单层无意义面包屑；最后一项代表当前页不可点击。 |
| 结构 | `<nav>` + `<ol>` 有序列表，以 `/` 分隔符连接上级链接与末级当前文本。 |
| 变体 | `standard` 标准路径面包屑。 |
| 状态矩阵 | `default` 上级项呈次要文字色；`hover` 悬停提亮并出现下划线；`focus` 呈现 2px 信号橙外框；`current` 末级项使用主文字色与中等字重，不可点。 |
| 属性表 | `aria-label`（string，必选）；`aria-current="page"`（末级项必选）。 |
| 设计变量绑定 | `--text-xs`、`--text`、`--text-muted`、`--accent`。 |
| 设计—代码映射 | `.dm-breadcrumb`、`[aria-current="page"]`。 |
| 无障碍要求 | 分隔符 `/` 设 `aria-hidden="true"` 避免读屏冗读。 |
| 负责人与变更记录 | 维护角色：设计维护人 / 前端维护人 · 组件版本 1.0.0 · 2026-11-29 首次定稿。 |

### 分页 {#component-pagination}

| 字段 | 契约 |
|---|---|
| 名称与摘要 | 长列表与大字典的多页分段浏览控制条。 |
| 用途与禁用场景 | 数据超过单页阈值时显示；**总页数仅 1 页时必须隐藏**，不展示孤立的「1」页按钮。 |
| 结构 | 上一页按钮 + 等宽页码按钮组 + 下一页按钮。 |
| 变体 | `standard` 标准紧凑页码条。 |
| 状态矩阵 | `default` 钛灰等宽页码按钮；`hover` 悬停提亮底色与边框；`focus` 2px 信号橙外框；`current` 当前页切为铝银高对比底色并设 aria-current="page"；`disabled` 首末页边界按钮降透明并禁用。 |
| 属性表 | `data-pagination`（钩子）；`data-page`（页码）；`aria-current`（page）；`disabled`（boolean）。 |
| 设计变量绑定 | `--surface-2`、`--surface-hover`、`--border-control`、`--cta-bg`、`--cta-text`、`--font-mono`。 |
| 设计—代码映射 | `.dm-pagination`、`.dm-page-btn`、`[data-pagination]`。 |
| 无障碍要求 | 包裹于 `<nav aria-label>`；当前页设 `aria-current="page"`；上下页具完整可读名称。 |
| 负责人与变更记录 | 维护角色：设计维护人 / 前端维护人 · 组件版本 1.0.0 · 2026-11-29 首次定稿。 |

### 标签页 {#component-tabs}

| 字段 | 契约 |
|---|---|
| 名称与摘要 | 同层级内容分组切换控件，用于识别引擎分节或审校子视图切换。 |
| 用途与禁用场景 | 用于同页内不刷新跳转的内容分组；顶层主导航请用顶栏链接，不宜用标签页替代。 |
| 结构 | 底部发丝线标签栏（`role="tablist"`）+ 底部 2px 信号橙滑条标签项 + 对应内容面板（`role="tabpanel"`）。 |
| 变体 | `underline` 精密信号橙下划线展开标签、`segmented` 工具条内嵌分段标签。 |
| 状态矩阵 | `default` 未选中次要字色；`hover` 悬停提亮至 --text；`focus` 2px 信号橙内缩焦点框；`selected` 下方 2px 信号橙线由左展开并展示对应面板；`disabled` 降透明且键盘方向键自动跳过。 |
| 属性表 | `data-tabs`（钩子）；`aria-selected`（true/false）；`aria-controls`（关联面板 ID）；`disabled`（boolean）。 |
| 设计变量绑定 | `--line-soft`、`--accent`、`--text`、`--text-muted`、`--duration-base`、`--ease`。 |
| 设计—代码映射 | `.dm-tabs-list`、`.dm-tab`、`.dm-tab-panel`、`[data-tabs]`。 |
| 无障碍要求 | 遵循 WAI-ARIA Tabs 模式：方向键 ArrowLeft/ArrowRight/Home/End 在可用项间漫游切换并自动转移焦点。 |
| 负责人与变更记录 | 维护角色：设计维护人 / 前端维护人 · 组件版本 1.0.0 · 2026-11-29 首次定稿。 |

### 数据表格 {#component-table}

| 字段 | 契约 |
|---|---|
| 名称与摘要 | 高密度结构化数据展示，用于项目文档清单、实体字典审计与命中统计。 |
| 用途与禁用场景 | 适用于可对比、可排序的多列记录；单条键值摘要请用描述列表，双列精简映射请用列表控件。 |
| 结构 | 横向滚动包裹容器（`.dm-table-wrap`）+ `--surface-2` 表头 + 实体/数值数据行（等宽数值右对齐）。 |
| 变体 | `standard` 可排序常规数据表、`selectable` 支持行选择高亮与表内空态。 |
| 状态矩阵 | `default` 清晰分隔行且数值列右对齐；`hover` 整行提亮至 --surface-2；`selected` 勾选行叠加 --accent-soft 柔和底纹，取消勾选恢复；`empty` 无匹配记录时合并全列展示局部空态并给出筛选恢复建议。 |
| 属性表 | `data-sort-table`（可排序列头钩子）；`aria-sort`（ascending/descending）；`.is-num`（右对齐等宽数值列）。 |
| 设计变量绑定 | `--surface`、`--surface-2`、`--border`、`--line-soft`、`--accent-soft`、`--font-mono`。 |
| 设计—代码映射 | `.dm-table-wrap`、`.dm-table`、`.dm-sort-btn`、`.is-selected`、`.is-num`。 |
| 无障碍要求 | 原生 `<table>`/`<thead>`/`<th>` 结构；可排序表头以原生 `<button>` 触发并同步 `aria-sort`；窄屏在 `.dm-table-wrap` 内局部滚动。 |
| 负责人与变更记录 | 维护角色：设计维护人 / 前端维护人 · 组件版本 1.0.0 · 2026-11-29 首次定稿。 |

### 双层叠片卡片 {#component-card}

| 字段 | 契约 |
|---|---|
| 名称与摘要 | 承载信息分组与主工作区外壳的容器组件，含标志性 Z 轴双层机械底盘。 |
| 用途与禁用场景 | 普通信息块使用标准卡片；每页仅核心工作台或重点机制演示使用 1 处双层底盘卡片，禁止满屏滥用底盘造成视觉噪点。 |
| 结构 | 标准卡片含头/体/脚三段；底盘变体增加外层 8px 偏移凹槽底盘（`.dm-chassis-under`）与左上 9px 信号橙校准角标（`.dm-chassis-tick`）。 |
| 变体 | `standard` 一阶机械卡片、`chassis` Z 轴双层叠片底盘卡片。 |
| 状态矩阵 | `default` 一阶面板配顶部金属高光与轻阴影；`hover` 可交互卡片悬停时外框提亮至 --border-strong，无大幅位移。 |
| 属性表 | `.dm-card-interactive`（可悬停强调外框修饰类）。 |
| 设计变量绑定 | `--surface`、`--surface-2`、`--bg-recess`、`--border`、`--border-strong`、`--line-soft`、`--accent`、`--shadow`、`--shadow-sm`。 |
| 设计—代码映射 | `.dm-card`、`.dm-card-head`、`.dm-card-body`、`.dm-card-foot`、`.dm-chassis-stage`、`.dm-chassis-under`、`.dm-chassis-tick`。 |
| 无障碍要求 | 纯装饰底盘与角标必须设 `aria-hidden="true"`；卡片容器使用语义 `<article>` 或 `<section>`。 |
| 负责人与变更记录 | 维护角色：设计维护人 / 前端维护人 · 组件版本 1.0.0 · 2026-11-29 首次定稿。 |

### 列表 {#component-list}

| 字段 | 契约 |
|---|---|
| 名称与摘要 | 轻量级纵向条目容器，专用于双栏工作台右侧实体映射对照与紧凑操作清单。 |
| 用途与禁用场景 | 用于 2–3 要素的紧凑条目；需要多列对齐与排序时改用数据表格。 |
| 结构 | 顶部发丝线 `<ul>` + 水平对齐条目行（左侧主信息 + 右侧等宽占位符或紧凑操作按钮）。 |
| 变体 | `mapping` 实体映射对照列表、`action` 带行内操作按钮清单。 |
| 状态矩阵 | `default` 发丝底线分隔；`hover` 悬停切至 --surface-2；`selected` 联动高亮或选中行追加 2px 信号橙左竖条。 |
| 属性表 | `.is-active`（当前联动或选中行状态类）。 |
| 设计变量绑定 | `--line-soft`、`--surface-2`、`--accent`、`--font-mono`、`--radius-xs`。 |
| 设计—代码映射 | `.dm-list`、`.dm-list-row`、`.is-active`。 |
| 无障碍要求 | 使用语义 `<ul>`/`<li>`；内部操作按钮独立可聚焦。 |
| 负责人与变更记录 | 维护角色：设计维护人 / 前端维护人 · 组件版本 1.0.0 · 2026-11-29 首次定稿。 |

### 标签 {#component-tag}

| 字段 | 契约 |
|---|---|
| 名称与摘要 | 承载 5 类克制实体高亮标注与可移除筛选/别名芯片。 |
| 用途与禁用场景 | 实体标注必须遵循 §2.3 固定 5 色并附等宽编号，禁止为同类实体临时编色；系统运行状态提示改用徽章与状态点。 |
| 结构 | 3px 微圆角柔和底纹 + 1.5px 分类色底边 + 实体原文 + 等宽占位码（可关闭变体附移除按钮）。 |
| 变体 | `entity-org` 机构实体、`entity-person` 人名实体、`entity-proj` 项目实体、`entity-money` 金额实体、`entity-contact` 联系实体、`closable` 可移除标签。 |
| 状态矩阵 | `default` 柔和 12% 底纹配高对比分类文字；`hover` 可交互关闭键悬停响应；`focus` 关闭按钮聚焦呈 2px 信号橙外框，点击隐藏且可通过恢复操作重建。 |
| 属性表 | `data-dismiss-target`（移除目标选择器）；`aria-label`（关闭键必选）。 |
| 设计变量绑定 | `--ent-org`、`--ent-person`、`--ent-proj`、`--ent-money`、`--ent-contact` 及其 `-bg` 变体、`--radius-xs`、`--font-mono`。 |
| 设计—代码映射 | `.dm-tag`、`.dm-tag-org`、`.dm-tag-person`、`.dm-tag-proj`、`.dm-tag-money`、`.dm-tag-contact`、`.dm-tag-close`。 |
| 无障碍要求 | 全部 5 类实体色对比度均 ≥5.0:1，且以 `[ORG-01]` 等前缀提供非颜色编码；关闭键使用原生 `<button aria-label>`。 |
| 负责人与变更记录 | 维护角色：设计维护人 / 前端维护人 · 组件版本 1.0.0 · 2026-11-29 首次定稿。 |

### 徽章与状态点 {#component-badge}

| 字段 | 契约 |
|---|---|
| 名称与摘要 | 表达本地离线安全态、待复核警示、阻断异常与侧栏数量计数的紧凑指示件。 |
| 用途与禁用场景 | 用于不可直接点击的状态指示；可交互筛选条件请用标签或按钮；同屏建议不超过 3 种状态色。 |
| 结构 | 6px 实心圆点 + 简短状态词，或全圆角等宽数字计数角标。 |
| 变体 | `status-local` 本地安全绿态、`status-warn` 信号橙复核态、`status-danger` 砖红异常态、`counter` 等宽计数角标。 |
| 状态矩阵 | `default` 静态高对比只读指示，不附带常驻呼吸闪烁动画。 |
| 属性表 | 状态词文本（必选，禁止仅用孤立色点不配文字说明）。 |
| 设计变量绑定 | `--trust`、`--trust-soft`、`--accent`、`--accent-soft`、`--state-danger`、`--danger-soft`、`--surface-hover`、`--font-mono`。 |
| 设计—代码映射 | `.dm-status`、`.dm-status-local`、`.dm-status-warn`、`.dm-status-danger`、`.dm-dot`、`.dm-counter`。 |
| 无障碍要求 | 装饰圆点设 `aria-hidden="true"`，语义完整由紧随的中文状态词承担。 |
| 负责人与变更记录 | 维护角色：设计维护人 / 前端维护人 · 组件版本 1.0.0 · 2026-11-29 首次定稿。 |

### 描述列表 {#component-descriptions}

| 字段 | 契约 |
|---|---|
| 名称与摘要 | 文档元信息、字典版本与审校统计的键值对只读摘要区。 |
| 用途与禁用场景 | 用于详情页头部或抽屉内的只读属性展示；可编辑属性须改用表单布局。 |
| 结构 | 自适应多列 `<dl>` 栅格，每项为次要字色 `<dt>` 标签 + 主字色 `<dd>` 键值。 |
| 变体 | `horizontal` 无框开放栅格、`bordered` 凹槽描边摘要块。 |
| 状态矩阵 | `default` 静态只读对齐展示，数值与时间采用等宽数字。 |
| 属性表 | `.dm-desc-bordered`（可选边框修饰类）。 |
| 设计变量绑定 | `--surface-recess`、`--border`、`--text-xs`、`--text-sm`、`--text`、`--text-muted`、`--space-3`。 |
| 设计—代码映射 | `.dm-desc`、`.dm-desc-bordered`、`.dm-desc-item`。 |
| 无障碍要求 | 使用原生 `<dl>` / `<dt>` / `<dd>` 语义结构，确保读屏正确成对播报键值。 |
| 负责人与变更记录 | 维护角色：设计维护人 / 前端维护人 · 组件版本 1.0.0 · 2026-11-29 首次定稿。 |

### 头像与标识徽记 {#component-avatar}

| 字段 | 契约 |
|---|---|
| 名称与摘要 | 工作区代号、本地加密库与支持文档格式的紧凑方形机械徽记。 |
| 用途与禁用场景 | 采用 4px 微圆角方形保持精密仪气质，不用于大幅装饰插图。 |
| 结构 | 34×34px `--surface-2` 方形容器 + 1–3 位等宽字符或 16px 线性图标，支持轻微负边距叠放组。 |
| 变体 | `text` 文字代号徽记、`icon` 线性图标徽记、`group` 叠放徽记组。 |
| 状态矩阵 | `default` 静态识别展示，叠放组以 2px 表面隔断线保持边缘清晰。 |
| 属性表 | `aria-label`（图标变体必选）。 |
| 设计变量绑定 | `--surface-2`、`--surface`、`--border-strong`、`--text`、`--radius-sm`、`--font-mono`。 |
| 设计—代码映射 | `.dm-avatar`、`.dm-avatar-group`。 |
| 无障碍要求 | 纯图标徽记提供 `aria-label`，内部 SVG 设 `aria-hidden="true"`。 |
| 负责人与变更记录 | 维护角色：设计维护人 / 前端维护人 · 组件版本 1.0.0 · 2026-11-29 首次定稿。 |

### 折叠面板 {#component-accordion}

| 字段 | 契约 |
|---|---|
| 名称与摘要 | 常见问题、规则分层说明与长说明文档的按需展开收起容器。 |
| 用途与禁用场景 | 用于非同时必读的补充说明；核心主流程步骤不得折叠藏起。 |
| 结构 | 发丝线分隔列表 + 全宽触发按钮（标题 + 16px 线性 `+` SVG 图标）+ 折叠内容面板。 |
| 变体 | `single` 单开手风琴模式、`multi` 多项可同时展开模式。 |
| 状态矩阵 | `default` 收起态呈现 + 图标；`hover` 标题提亮；`focus` 2px 信号橙焦点框；`expanded` 点击展开内容且 + 顺滑旋转 45° 变信号橙，再点收起恢复；`disabled` 禁用条目降透明不可展开。 |
| 属性表 | `data-accordion`（single/multi，必选）；`aria-expanded`（true/false）；`aria-controls`（面板 ID）；`disabled`（boolean）。 |
| 设计变量绑定 | `--line-soft`、`--text`、`--text-muted`、`--accent`、`--duration-base`、`--ease`。 |
| 设计—代码映射 | `.dm-accordion`、`.dm-acc-item`、`.dm-acc-trigger`、`.dm-acc-icon`、`.dm-acc-panel`、`[data-accordion]`。 |
| 无障碍要求 | 触发器采用原生 `<button>` 并同步 `aria-expanded` 与 `aria-controls`；图标使用几何 SVG 而非字符符号。 |
| 负责人与变更记录 | 维护角色：设计维护人 / 前端维护人 · 组件版本 1.0.0 · 2026-11-29 首次定稿。 |

### 提示条 {#component-alert}

| 字段 | 契约 |
|---|---|
| 名称与摘要 | 页面或卡片内嵌的状态通告、人工复核提醒与文件解析阻断说明。 |
| 用途与禁用场景 | 用于与当前视图持久关联的重要上下文提示；短暂操作成功确认应改用 Toast。 |
| 结构 | 3px 左侧语义色竖条 + 低饱和对应浅底 + 明确说明与下一步指引文案 + 可选关闭或恢复动作按钮。 |
| 变体 | `info` 信息说明、`success` 本地校验成功、`warning` 人工复核警示、`danger` 解析错误阻断。 |
| 状态矩阵 | `default` 常驻内嵌提示；`dismissible` 允许用户点击关闭按钮隐藏，并支持在演示中恢复验证。 |
| 属性表 | `role`（note/status/alert，按紧急程度区分）；`data-dismiss-target`（可关闭变体使用）。 |
| 设计变量绑定 | `--ent-person`、`--info-soft`、`--trust`、`--trust-soft`、`--accent`、`--accent-soft`、`--state-danger`、`--danger-soft`、`--radius-sm`。 |
| 设计—代码映射 | `.dm-alert`、`.dm-alert-info`、`.dm-alert-success`、`.dm-alert-warning`、`.dm-alert-danger`。 |
| 无障碍要求 | 阻断错误使用 `role="alert"`，状态提醒使用 `role="status"`；不仅靠色条区分，文案首句即点明结果与恢复动作。 |
| 负责人与变更记录 | 维护角色：设计维护人 / 前端维护人 · 组件版本 1.0.0 · 2026-11-29 首次定稿。 |

### 全局提示 Toast {#component-toast}

| 字段 | 契约 |
|---|---|
| 名称与摘要 | 右下角非阻塞式瞬时操作反馈浮层，告知用户复制、保存或校验结果。 |
| 用途与禁用场景 | 仅用于 1–2 句短结果反馈（3.5 秒自动消失并可手动关闭）；需要用户做决策或输入信息的场景必须改用模态框。 |
| 结构 | 固定右下角 `aria-live="polite"` 容器 + 3px 左侧语义色条卡片 + 结果文案 + 关闭按钮。 |
| 变体 | `success` 成功反馈、`warning` 警示提醒、`danger` 失败提示。 |
| 状态矩阵 | `default` 未触发时区域静默不占位；`active` 点击触发后呈现浮层，可手动点关闭或等待自动退出恢复。 |
| 属性表 | `data-toast-tone`（success/warning/danger）；`data-toast-msg`（string）。 |
| 设计变量绑定 | `--surface-2`、`--border-strong`、`--trust`、`--accent`、`--state-danger`、`--shadow`、`--z-toast`。 |
| 设计—代码映射 | `.dm-toast-region`、`.dm-toast`、`.dm-toast-warning`、`.dm-toast-danger`。 |
| 无障碍要求 | 容器设 `aria-live="polite"`；每条浮层带键盘可聚焦的「关闭」按钮。 |
| 负责人与变更记录 | 维护角色：设计维护人 / 前端维护人 · 组件版本 1.0.0 · 2026-11-29 首次定稿。 |

### 模态框与二次确认 {#component-modal}

| 字段 | 契约 |
|---|---|
| 名称与摘要 | 中断型任务对话与不可逆危险操作的二次确认弹窗。 |
| 用途与禁用场景 | 用于加密导出配置与销毁字典等高风险确认；常规详情浏览优先用侧边抽屉，严禁模态框叠模态框。 |
| 结构 | `--scrim` 暗室遮罩（从深灰基色派生）+ 460px 上限机械面板（头 + 体 + 脚双按钮）。 |
| 变体 | `standard` 常规模态框、`confirm-danger` 不可逆危险确认框（确认键用危险变体，默认焦点落安全取消侧）。 |
| 状态矩阵 | `default` 闭合隐藏不干扰页面 Tab 序；`expanded` 打开后显示遮罩并启用 Tab 焦点循环，按 Esc、点遮罩或点关闭后立即退出并将焦点精确归还给原触发按钮。 |
| 属性表 | `data-open-dialog`（目标 ID）；`data-close-dialog`（关闭钩子）；`role`（dialog/alertdialog）；`aria-modal="true"`。 |
| 设计变量绑定 | `--scrim`、`--surface`、`--surface-2`、`--border-strong`、`--state-danger`、`--shadow`、`--z-modal`。 |
| 设计—代码映射 | `.dm-overlay`、`.dm-modal`、`[data-open-dialog]`、`[data-close-dialog]`。 |
| 无障碍要求 | 完整实现焦点陷阱、Esc 关闭、遮罩点击关闭与退出回焦；危险确认使用 `role="alertdialog"` 并关联 `aria-labelledby`。 |
| 负责人与变更记录 | 维护角色：设计维护人 / 前端维护人 · 组件版本 1.0.0 · 2026-11-29 首次定稿。 |

### 侧边抽屉 {#component-drawer}

| 字段 | 契约 |
|---|---|
| 名称与摘要 | 右侧滑出式详情与规则编辑面板，在不离开当前审校上下文的前提下展示完整映射信息。 |
| 用途与禁用场景 | 用于实体别名详情、多轮历史记录与复杂规则配置；简短二次确认请用模态框。 |
| 结构 | `--scrim` 遮罩 + 420px 右侧贴边全高面板（固定头 + 可滚动主体 + 固定底脚）。 |
| 变体 | `right` 右侧滑出详情抽屉。 |
| 状态矩阵 | `default` 闭合隐藏；`expanded` 打开后聚焦首个可操作控件，支持 Esc、点遮罩与按钮关闭并回焦原触发器。 |
| 属性表 | `data-open-dialog` / `data-close-dialog`；`role="dialog"`；`aria-modal="true"`。 |
| 设计变量绑定 | `--scrim`、`--surface`、`--border-strong`、`--shadow`、`--z-drawer`。 |
| 设计—代码映射 | `.dm-drawer-overlay`、`.dm-drawer`、`.dm-drawer-body`。 |
| 无障碍要求 | 与模态框共享同一套焦点陷阱、Esc 关闭与回焦逻辑。 |
| 负责人与变更记录 | 维护角色：设计维护人 / 前端维护人 · 组件版本 1.0.0 · 2026-11-29 首次定稿。 |

### 空态 {#component-empty}

| 字段 | 契约 |
|---|---|
| 名称与摘要 | 工作区无文档或筛选无命中时的两档引导占位组件。 |
| 用途与禁用场景 | 严禁只写「暂无数据」三个字；整页空态必须给出清晰下一步主按钮，表格与小区块内使用局部单行空态。 |
| 结构 | 整页档含 32px 线框图标 + 状态标题 + 引导说明 + 主操作按钮；局部档为单行紧凑引导文字。 |
| 变体 | `page` 整页空态、`inline` 表内/区块局部空态。 |
| 状态矩阵 | `default` 静态居中或行内展示，点击引导主按钮进入导入或重置筛选恢复有数态。 |
| 属性表 | `.dm-empty-inline`（局部单行修饰类）。 |
| 设计变量绑定 | `--bg-recess`、`--border-strong`、`--line-soft`、`--text`、`--text-muted`、`--radius`。 |
| 设计—代码映射 | `.dm-empty`、`.dm-empty-inline`。 |
| 无障碍要求 | 装饰图标设 `aria-hidden="true"`；主按钮使用清晰的「动词 + 对象」文案。 |
| 负责人与变更记录 | 维护角色：设计维护人 / 前端维护人 · 组件版本 1.0.0 · 2026-11-29 首次定稿。 |

### 加载、进度与骨架屏 {#component-loading}

| 字段 | 契约 |
|---|---|
| 名称与摘要 | 本地文档解析、可选轻量模型加载与面板占位反馈组件。 |
| 用途与禁用场景 | 已知百分比时优先用确定性进度条；短时解析用旋转器；结构占位用静止低对比骨架屏（严禁高频刺眼闪光）。 |
| 结构 | 16px 双色环旋转器、6px 凹槽轨道进度条与圆角矩形骨架条。 |
| 变体 | `spinner` 内联加载旋转器、`progress` 确定性百分比进度条、`skeleton` 静止结构骨架。 |
| 状态矩阵 | `loading` 加载进行中展示对应指示（L1 档下仅旋转器允许持续动画），任务结束或出错时无缝切换至正文或错误恢复态。 |
| 属性表 | `role="progressbar"`、`aria-valuenow`、`aria-valuemin`、`aria-valuemax`（进度条必选）。 |
| 设计变量绑定 | `--border-strong`、`--accent`、`--bg-recess`、`--surface-2`、`--line-soft`、`--duration-base`。 |
| 设计—代码映射 | `.dm-spin`、`.dm-progress`、`.dm-progress-bar`、`.dm-skeleton`。 |
| 无障碍要求 | 旋转器装饰圈设 `aria-hidden="true"` 并配可读说明文；进度条声明完整 ARIA 进度属性；reduced-motion 下降低旋转速率。 |
| 负责人与变更记录 | 维护角色：设计维护人 / 前端维护人 · 组件版本 1.0.0 · 2026-11-29 首次定稿。 |

### 工具提示 {#component-tooltip}

| 字段 | 契约 |
|---|---|
| 名称与摘要 | 面向图标按钮、规则参数与快捷键的轻量化补充说明气泡。 |
| 用途与禁用场景 | 仅放 1 句纯文本解释；不得承载链接、按钮或表单（交互内容改用抽屉或模态框）。 |
| 结构 | 触发包裹层（`.dm-tooltip-wrap`）+ 绝对定位浮起气泡（`.dm-tooltip`）。 |
| 变体 | `top` 顶部弹出提示、`bottom` 底部弹出提示。 |
| 状态矩阵 | `default` 常态透明隐藏；`hover` 鼠标移入触发器后 170ms 渐显，移出隐藏；`focus` 键盘 Tab 聚焦触发器时同步显现，失焦隐藏。 |
| 属性表 | `role="tooltip"`、`id` 与触发器 `aria-describedby` 一一关联。 |
| 设计变量绑定 | `--surface-2`、`--border-strong`、`--text`、`--shadow-sm`、`--z-dropdown`、`--duration-fast`。 |
| 设计—代码映射 | `.dm-tooltip-wrap`、`.dm-tooltip`、`.dm-tooltip-top`、`.dm-tooltip-bottom`。 |
| 无障碍要求 | 同时支持鼠标悬停与键盘聚焦显现；触发器必须通过 `aria-describedby` 关联气泡文本。 |
| 负责人与变更记录 | 维护角色：设计维护人 / 前端维护人 · 组件版本 1.0.0 · 2026-11-29 首次定稿。 |

---

## 9. 复合组件与构成原子

### 9a. 产品类型对应组件（工具后台 / 生产力工作台档）

按 `组件总表.md` §2，data-mask 主体属于 **② 工具后台 / 管理系统** 叠加 **⑥ 生产力工作台** 密度画像：

- 外壳组合（顶栏 `#component-navbar` + 侧栏 `#component-sidebar`）、双层审校工作台底盘（`#component-card` + `#pattern-workbench`）、筛选与批量操作条（`#component-form` + `#pattern-list`）、数据表格全套（`#component-table`）、映射清单与抽屉详情（`#component-list` + `#component-drawer`）、两档空态（`#component-empty`）、危险二次确认（`#component-modal`）均已在 §8 与 §14 完整定义并可交互验证。
- 统计图表若后续在审计概览页引入，强制复用 §2.3 的 5–8 色固定序列、等宽数字轴标、实/虚线非颜色编码、以及系列隐藏后的图例淡化反馈。

### 9b. 六样构成原子（推导总表外长尾组件）

1. **容器分层**：共 4 阶暗室表面——凹槽底盘（`--bg-recess` + `--line-soft`，无阴影）→ 页面画布（`--bg`）→ 一阶卡片/面板（`--surface` + `--border` + 顶部 `--rim` + `--shadow-sm`）→ 二阶工具栏/浮起弹层（`--surface-2` + `--border-strong` + `--shadow`）。
2. **分隔策略**：**边框优先、微色差辅助、留白收口**。同级面板之间用 1px `--border`；面板内行项用 1px `--line-soft`；主副栏并列时辅以 `--surface` 与 `--surface-recess` 4% 亮度差；禁止用大块彩色横条分隔。
3. **密度档**：分两档——**标准工作台档**（内边距 16px–20px，控件高 40px，行高 1.65）与**紧凑列表/工具条档**（内边距 10px–12px，控件高 32px，行高 1.45）；文档正文审校特例使用 `--lh-prose`（2.05）给实体芯片留出上下呼吸空间。
4. **状态表达法**：任何新交互件统一套用——hover 提亮边框或切 `--surface-hover`；focus 外置 2px `--accent` 焦点环且不被 hover 覆盖；selected 以 `--accent-soft` 底纹或 2px 信号橙左/底边标识；disabled 整体 0.45 透明度 + `not-allowed`；error 以 `--state-danger` 边框 + 固定高度文案提示。
5. **强调层级**：主动作唯一用铝银高对比（`--cta-bg` / `--cta-text`）；次动作与局部工具用钛灰带框（`--surface-2` + `--border-control`）；弱操作与取消用透明线框（ghost）或次级文字（`--text-muted`）。
6. **数据元素**：数字、文件名、占位编号、时间戳一律使用 `--font-mono` + `tabular-nums`，表格数字右对齐；进度类统一 6px `--bg-recess` 轨道 + `--accent` 填充；多类别严格按 §2.3 固定序列取色。

> **长尾推导实证（以总表未列的「脱敏规则流程画布」为例）**：画布底面套原子 1 凹槽 `--bg-recess` 配微细网格点；规则节点套一阶卡片（`--surface` + `--border` + `--rim`），节点标题区套 `--surface-2`；节点间距与端口套标准 4px 网格与 1px `--border-strong` 连接线；节点悬停/选中/报错全套原子 4（选中加 2px `--accent` 外框，报错切 `--state-danger`）；不同规则类型端口色直接按 §2.3 序列取用；画布右上执行按钮套原子 5 铝银主操作。六处设计决策零臆造，全部可由本节原子直接闭环推出。

---

## 10. 响应式、可达性与验收宽度

- **核心验收宽度**：桌面标准宽度 **1440px**、中等折叠断点 **820px**、窄屏验收宽度 **390px**。
- **断点行为**：≤820px 时 `.dm-shell` 侧栏与主区由双列转为单列堆叠，`.dm-wb-grid` 文档审校与映射字典由左右并排转为上下堆叠，表格与横向标签在自身包裹层内局部横向滚动，整页严禁横向溢出。
- **采用的可达性标准**：依据 W3C WCAG 2.1 Level AA（2018-06-05 发布，2026-11-29 核对）执行——常规文字对比度 ≥4.5:1、交互控件边框与状态图形 ≥3.0:1、全键盘 Tab/Arrow/Esc 可达与弹层回焦、所有控件具备可访问名称、支持 `prefers-reduced-motion: reduce`。本轮验收基于桌面端无头 Chromium 模拟 1440px 与 390px 视口，真机触控与 VoiceOver 实测记为未覆盖项（详见 `verification.md`）。

---

## 11. 内容、文案与格式

- **语气与顺序**：冷静、精准、无营销夸饰。提示信息遵循「结果结论 → 原因 → 下一步可执行动作」顺序；严格区分已核实事实（如「本地已识别 18 处」）与待人工复核建议（如「疑似模糊改写，建议核对」）。
- **按钮文案**：统一「动词 + 对象」，如「导入文档」「复制脱敏版」「确认销毁」；禁止含糊的「确定」「好的」「提交」。
- **错误与危险确认**：错误必须告知恢复路径（正例：`解析失败：文件受密码保护，请解除保护后重新选择`；反例：`系统错误 500`）。成功反馈标明结果落点（正例：`已导出加密字典至本机下载目录`；反例：`操作成功`）。
- **格式统一**：中文正文一律使用全角标点 `，。：；！？「」（）……——`，中英文及数字之间留一个半角空格；日期 `YYYY-MM-DD`、时间 `HH:mm`（24 小时制）、大数字带千分位（`1,280`）、文件大小保留 1 位小数（`2.4 MB`）。

---

## 12. Do 与 Don't

- **Do**：用铝银按钮（`--cta-bg`）承担唯一主操作，把信号橙（`--accent`）留给焦点、激活刻度与待复核风险。
- **Don't**：把整页主按钮都染成亮橙色，导致人工复核警示失去视觉警觉度。
- **Do**：用自定义 `[data-csel]` 下拉与几何 SVG 折线图标保证跨系统暗室一致性。
- **Don't**：直接使用原生 `<select>` 或用普通文字 `▾` 充当下拉箭头。
- **Do**：在表单字段下方预留固定 18px 提示位，确保校验报错时不引起按钮跳动。
- **Don't**：出错时才动态插入提示节点导致整表单上下抖动。
- **Do**：所有实体标注同步呈现颜色下划线与 `[ORG-01]` 等宽分类前缀。
- **Don't**：仅靠背景颜色区分机构、人名与金额。

---

## 13. Token 使用与扩展

`vi.css` 是全部 Token 数值的唯一事实源，本文档不维护第二份手写数值表。下方的「完整 Token 与实际效果」区由 `build-styleguide.py` 自动从 `vi.css` 抽取并渲染真实色块、字体、字阶、间距、圆角、阴影与动效参数。

- **消费纪律**：业务代码仅消费核心 12 槽位（`--bg`、`--surface`、`--text`、`--text-muted`、`--border`、`--accent`、`--font-display`、`--font-body`、`--radius`、`--max-width`、`--ease`、`--motion-level`）、标准扩展槽位与语义/组件变量，**严禁直接引用 `--p-*` 原始色板**。
- **预留与扩展**：如需新增第 6–8 类实体色，必须先按 §2.3 规则校验对比度并通过评审后写入 `vi.css` 首个 `:root` 块且补齐四段 `@token` 注释，严禁散落在业务样式文件中。

---

## 14. 通用页面模式

以下 5 套模式覆盖 data-mask 全部核心使用场景，均使用通用占位数据，不含真实业务记录或路由实现。营销站价格表、电商结算、社区信息流与日程日历模式不适用于纯本地文档脱敏工作台范围，故不纳入本规范。

### 双栏脱敏与还原工作台 {#pattern-workbench}

- **标准结构**：顶栏（品牌 + 导航 + 离线绿点）→ 左侧项目侧栏 + 右侧双层叠片底盘工作台（顶部工具条含文件名、脱敏/还原精密分段切换、主导出按钮；主体 1.25:0.85 双栏呈现审校文档与映射字典）。
- **允许变体**：单文档审校模式可收起左侧项目侧栏以扩大正文视野。
- **禁止组合**：禁止在双栏工作台内部再嵌套第二套侧栏或双层顶栏。
- **断点表现**：≤820px 时侧栏堆叠于上方，映射字典顺延至文档正文下方。

### 项目工作区与文档列表页 {#pattern-list}

- **标准结构**：顶栏 + 左侧状态/工作区侧栏 + 主区（行内筛选条 → 选中态批量操作条 → 可排序数据表格 → 分页条）。
- **允许变体**：未勾选行时隐藏批量操作条；单页时自动隐藏分页条。
- **禁止组合**：禁止将批量删除按钮放进普通筛选行内与筛选按钮混排。
- **断点表现**：≤820px 时数据表格在包裹容器内局部横向滚动，整页无溢出。

### 文档审校与映射详情页 {#pattern-detail}

- **标准结构**：面包屑路径 → 详情头部卡片（文档名 + 导出摘要/进入还原动作）→ 凹槽描述列表（引擎、实体数、待复核数）→ 复核提示条与明细区。
- **允许变体**：复杂别名明细可通过右侧抽屉承接，不跳转破坏上下文。
- **禁止组合**：禁止在详情页省略面包屑返回入口。
- **断点表现**：描述列表自动回落为 1–2 列栅格。

### 规则词库与本地加密设置页 {#pattern-settings}

- **标准结构**：单栏卡片（页头 + 离线安全标识）→ 精密拨动开关分组行 → 底部独立砖红危险操作区（清空数据须接二次确认弹窗）。
- **允许变体**：规则较多时可在顶部增加下划线标签页分组。
- **禁止组合**：禁止将「清空全部本地数据」等不可逆操作与常规开关按钮并排无视觉区隔。
- **断点表现**：开关行保持左文案右开关结构，操作按钮自动换行不挤压。

### 通用系统状态骨架 {#pattern-states}

- **标准结构**：集中规范四类跨页通用异常与边界态——整页空态（图标 + 指引 + 主按钮）、加载骨架态（L1 旋转器 + 低对比静止骨架）、错误恢复态（砖红提示条 + 重试动作）、无权限受限态（本地加密锁定解释 + 输入口令解锁 / 返回工作区恢复路径）。
- **允许变体**：表格或子列表内采用单行局部空态替代整页空态。
- **禁止组合**：禁止展示无恢复按钮的死胡同错误页或空白白屏。
- **断点表现**：各状态卡片全宽自适应，无横向溢出。

---

## 15. 治理、版本与迁移

- **角色分工**：产品负责人确认适用范围与优先级；设计维护人评审 Token、色彩扩展与组件一致性；前端维护人维护 `vi.css`、`src/` 与构建验收链；业务贡献者通过变更提议反馈新需求，不直接手改生成产物。
- **变更审批与例外**：新增 Token、状态或组件须提交「变更原因 + 对比度/L1 档位影响 + 预览验证」后合入源头并重建；临时项目例外须登记过期日期，不得回流污染通用包。
- **语义化版本**：整包统一版本管理（组件不独立发版）。`Patch`（1.0.x）用于样式修复与文档勘误，不改契约；`Minor`（1.x.0）用于向后兼容的新增组件或扩展槽位；`Major`（x.0.0）用于破坏性类名或 Token 重命名，必须同步附旧→新映射表、受影响清单、迁移步骤与至少一个迭代的过渡期。

---

## 16. 提交前硬门槛与记录

每次修改本规范包源头后，必须通过以下全部硬门槛并更新 `verification.md`，未全部通过不得标记正式完成：

1. 运行 `python3 brand/build-styleguide.py brand` 两次，产物 SHA-256 字节完全一致；`--check` 退出码为 0。
2. 全部 30 组组件契约与 5 套页面模式双向配对零缺失；全部 Token 均带四段 `@token` 注释且核心 12 槽位位于首个 `:root`。
3. 合并脚本通过 `node --check`；离线断网（阻断全部外部网络请求）重载无报错、无外部资源依赖、无重复 ID、无缺失可访问名称。
4. 运行 `check-guide.js` 与 `check-control-parts.js` 零结构错误；在 1440px 与 390px 宽度下无页面级横向溢出。
5. 覆盖所有可操作控件族的真实交互、hover/focus 共存、键盘操作与弹层回焦、状态恢复与 `prefers-reduced-motion` 检查。

---

## 资料来源

- **选定方向原型**：`docs/vi-explore/c.html`（`data-mask` VI 探索第二轮 Direction C · 钛灰精密仪，本地项目文件，读取日期：2026-11-29）。本次完整继承其暗室钛灰底板、信号橙强调色、铝银主按钮、5 类矿石实体色、精密叠片图标与机械卡位动效语言，并新增满足 WCAG 3:1 的交互控件边框变量 `--border-control` 与完整 30 组组件契约。
- **规范与编写标准**：`vi-design` 技能参考文档 `token-schema.md`、`spec-package.md`、`completeness-checklist.md`、`组件总表.md`、`vi-authoring-standard.md`（v1.0.0，读取日期：2026-11-29）。
- **无障碍对比度与交互标准**：W3C Web Content Accessibility Guidelines (WCAG) 2.1 Level AA（2018-06-05 推荐标准，参考核对日期：2026-11-29），所有对比度数值均由本机计算脚本实测得出。
- **字体授权参考**：Space Grotesk、Inter、JetBrains Mono、Noto Sans SC 均遵循 SIL Open Font License 1.1（核对日期：2026-11-29）；本离线规范包不依赖任何外部字体 CDN。
