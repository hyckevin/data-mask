import { useState } from 'react';
import { ArrowRight, Check, ChevronDown, Copy, Download, Moon, Sparkles, Sun, Terminal, X } from 'lucide-react';
import { buildDownloadUrl, DESKTOP_RELEASE_VERSION, trackDownload } from '../core/analytics';
import { isDesktopApp } from '../core/desktopBridge';
import { BrandIcon } from './BrandIcon';
import { AboutModal, AUTHOR_GITHUB_URL, BrandSignature } from './BrandSignature';

const MAC_FIX_CMD = 'xattr -cr /Applications/data-mask.app';
const WIN_PORTABLE_URL =
  'https://files.aigcto.cc/releases/data-mask/1.1.0/data-mask-1.1.0-x64-portable.exe';
const CLI_HUB_CMD =
  'pnpm run build:hub && node dist-hub/cli.mjs connect claude-code';
const RELEASE_CHECKSUMS = {
  winSetup: 'c1dd49183a0830a0c8807d6dac2fd1ef6482e039f2412231e7b21e8c88404929',
  winPortable: '26c6d6ae8ca857e7f1f8833f033eb0042d767250fcd20bad3aa0188c452735b1',
  macDmg: '5efa49f34c62e988216d80e4762e60a36d8aac5b72e35bafe8fcd11db7cfcf7e',
} as const;

interface HomePageProps {
  onEnterWorkbench: () => void;
  onLaunchDemo: () => void;
  isOnline: boolean;
  theme: 'dark' | 'daylight';
  onToggleTheme: () => void;
}

const DEMO_ENTITIES = [
  { id: 'org', orig: '星海智造科技有限公司', alias: '星海智造', token: '【公司A】', cat: 'org' },
  { id: 'proj', orig: '北极星二期', alias: '', token: '【项目A】', cat: 'proj' },
  { id: 'person', orig: '陈明远', alias: '', token: '【高管A】', cat: 'person' },
  { id: 'money', orig: '¥1,280 万', alias: '', token: '【金额1】', scaled: '¥1,920 万', cat: 'money' },
  { id: 'contact', orig: 'chen@xinghai.example', alias: '', token: '【联络1】', cat: 'contact' },
] as const;

const LAYERS = [
  {
    id: 'review',
    label: '双栏审校',
    title: '划词即补标，点击去误标',
    desc: '所有修改实时同步至本项目映射表，系列文档共用同一套代号，跨文件永不串号。',
    demoTitle: '多文档共享队列 · 实时同步',
    items: [
      { left: '合作备忘_北极星.docx', right: '星海智造科技有限公司 → 【公司A】' },
      { left: '项目预算表.xlsx', right: '沿用本项目 【公司A】 · 公式自动重算' },
      { left: '尽调访谈纪要.md', right: '划选「星海」→ 自动归入 【公司A】 别名' },
    ],
  },
  {
    id: 'glossary',
    label: '可复用词库与缩放',
    title: '沉淀常用别名，金额等比不失真',
    desc: '常用公司与同事名单一键存入全局词库，新项目导入即复用别名规则并重编独立代号；财务数字按本地系数等比缩放，大模型照常算比例。',
    demoTitle: '双层字典结构 · 隔离又省力',
    items: [
      { left: '全局常用词库', right: '星海智造科技有限公司 + 星海智造（复用别名）' },
      { left: '本项目独立编号', right: '自动分配 【公司A】，与其它项目彻底隔离' },
      { left: '本地等比系数 ×1.50', right: '¥1,280 万 → ¥1,920 万（同比占比不变）' },
    ],
  },
  {
    id: 'restore',
    label: '容错一键还原',
    title: '大模型写歪代号，也能标黄找回',
    desc: '导出自带防呆指令头；贴回回复或改写后的文档时精准项绿标回填，被改歪的代号标黄待审，单击即补回。',
    demoTitle: '还原防漏扫描 · 精准 + 模糊',
    items: [
      { left: '【公司A】 / ¥1,920 万', right: '精准回填 → 星海智造科技有限公司 / ¥1,280 万' },
      { left: '公司 A / [公司B] / A项目', right: '标黄提醒变形代号 → 单击一键补回' },
      { left: '未知残留【公司Z】', right: '自动告警，防止带着代号发给客户' },
    ],
  },
];

const FAQS = [
  {
    q: '如何确认文件真的没有上传到任何服务器？',
    a: '所有文档解析、敏感词识别、本地中文 AI 推理、映射字典存储与加密备份全在你的浏览器内存中完成。首次缓存模型后直接断开网络，全部功能照常运行。',
  },
  {
    q: 'Windows / macOS 离线客户端首次打开被系统安全提示拦截怎么办？',
    a: '并非安装包损坏。因为本项目为个人免费开源软件，暂未向苹果或商业 CA 缴纳高额年度代码签名费：Windows 首次双击如弹「Windows 已保护你的电脑」，点「更多信息 → 仍要运行」即可（也提供免管理员权限的绿色便携版）；macOS 拖入「应用程序」双击取消后，打开「系统设置 → 隐私与安全性」滑到底部点「仍要打开」即可（仅首次需要，后续走内置 Ed25519 签名热更新不再提示）。',
    cmd: MAC_FIX_CMD,
  },
  {
    q: '能不能把 data-mask 接进 Claude Code、Cursor、Codex 或 Antigravity？',
    a: '支持！Windows / macOS 离线桌面客户端已内置跨平台「AI 隐私盾」（标准 MCP + 毫秒级薄 Hook）：支持统一开关启停、脱敏前后在本地核对确认后才放行进 AI 上下文，并在审计台实时列出 AI 读过哪些文件、哪些经过脱敏。',
  },
  {
    q: '一个项目有多份 Word / Excel / 纪要，怎么避免代号串号？',
    a: '将同一系列的多份文件直接拖入同一个「项目空间」，它们共享同一份实时映射表与等比系数，支持批量打包导出脱敏文件；跨项目的高频公司与人员名单可沉淀进「全局常用词库」，新项目一键导入复用别名并重新独立编号。',
  },
  {
    q: '换电脑怎么办？本地字典会丢吗？',
    a: '映射表按项目隔离保存在你的浏览器本地保险箱中（文档原文关闭标签页即自动销毁，不留硬盘痕迹）。换设备时可设置密码导出一份加密备份文件（.dmvault），在新电脑输入同一密码即可恢复，也可随时一键清空本机数据。',
  },
];

export function HomePage({ onEnterWorkbench, onLaunchDemo, isOnline, theme, onToggleTheme }: HomePageProps) {
  const [deckMode, setDeckMode] = useState<'mask' | 'restore'>('mask');
  const [scaleOn, setScaleOn] = useState(true);
  const [hoveredId, setHoveredId] = useState<string | null>(null);
  const [fuzzyConfirmed, setFuzzyConfirmed] = useState(false);
  const [activeLayer, setActiveLayer] = useState(0);
  const [openFaq, setOpenFaq] = useState<number | null>(0);
  const [showCredits, setShowCredits] = useState(false);
  const [showMacHelp, setShowMacHelp] = useState(false);
  const isWindowsVisitor =
    typeof navigator !== 'undefined' && /Windows/i.test(navigator.userAgent || '');
  const [helpOs, setHelpOs] = useState<'windows' | 'macos'>(() =>
    isWindowsVisitor ? 'windows' : 'macos'
  );
  const [cmdCopied, setCmdCopied] = useState(false);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const desktopMode = isDesktopApp();
  const primaryPlatform: 'windows' | 'macos' = isWindowsVisitor ? 'windows' : 'macos';
  const secondaryPlatform: 'windows' | 'macos' = isWindowsVisitor ? 'macos' : 'windows';
  const primaryUrl = buildDownloadUrl({ platform: primaryPlatform, mirror: 'auto' });
  const primaryCnUrl = buildDownloadUrl({ platform: primaryPlatform, mirror: 'cn' });
  const secondaryUrl = buildDownloadUrl({ platform: secondaryPlatform, mirror: 'auto' });
  const winPrimaryUrl = buildDownloadUrl({ platform: 'windows', mirror: 'auto' });
  const winCnUrl = buildDownloadUrl({ platform: 'windows', mirror: 'cn' });
  const macPrimaryUrl = buildDownloadUrl({ platform: 'macos', mirror: 'auto' });
  const macCnUrl = buildDownloadUrl({ platform: 'macos', mirror: 'cn' });

  const copyTextWithKey = (key: string, text: string) => {
    navigator.clipboard?.writeText(text).catch(() => {});
    setCopiedKey(key);
    window.setTimeout(() => {
      setCopiedKey((curr) => (curr === key ? null : curr));
    }, 1800);
  };

  const copyMacFixCmd = () => {
    navigator.clipboard?.writeText(MAC_FIX_CMD).catch(() => {});
    setCmdCopied(true);
    window.setTimeout(() => setCmdCopied(false), 1800);
  };

  const moneyDisplay = scaleOn ? '¥1,920 万' : '【金额1】';

  return (
    <div className="app-shell">
      {/* Minimal Sticky Topbar */}
      <header className="topbar">
        <div className="topbar-left">
          <div className="brand-mark">
            <BrandIcon size={24} />
            <span>data-mask</span>
          </div>
        </div>

        <nav style={{ display: 'flex', alignItems: 'center', gap: 26, fontSize: 13.5, color: 'var(--text-2)' }}>
          <a href="#preview">工作台</a>
          <a href="#layers">机制</a>
          {!desktopMode && <a href="#download">下载客户端</a>}
          <a href="#faq">问答</a>
        </nav>

        <div className="topbar-right">
          <div className="status-chip mono">
            <span className="status-dot" />
            <span>{isOnline ? '纯本地 · 0 KB 出网' : '已断网运行'}</span>
          </div>
          <button
            type="button"
            className="icon-btn"
            title={theme === 'daylight' ? '切换至暗室深色主题' : '切换至晴空浅色主题'}
            aria-label={theme === 'daylight' ? '切换至深色主题' : '切换至浅色主题'}
            onClick={onToggleTheme}
          >
            {theme === 'daylight' ? <Moon size={15} /> : <Sun size={15} />}
          </button>
          <button type="button" className="btn btn-primary btn-sm" onClick={onEnterWorkbench}>
            进入工作台
          </button>
        </div>
      </header>

      <main className="home-wrap">
        {/* 1. Editorial Hero + Interactive Mini Workbench */}
        <section className="home-hero" id="preview">
          <h1 className="home-h1">
            真数据留本机，
            <br />
            <span className="em">影子</span>交给大模型。
          </h1>
          <p className="home-sub">Word · Excel · PDF 纯本地脱敏，大模型回复一键还原。</p>

          <div className="home-cta-row">
            <button type="button" className="btn btn-primary btn-lg" onClick={onEnterWorkbench}>
              <span>进入工作台</span>
              <ArrowRight size={16} />
            </button>
            <button type="button" className="btn btn-ghost btn-lg" onClick={onLaunchDemo}>
              <Sparkles size={15} color="var(--accent)" />
              <span>载入虚构样例体验</span>
            </button>
            {!desktopMode && (
              <a
                href={primaryUrl}
                className="btn btn-ghost btn-lg"
                style={{ textDecoration: 'none' }}
                onClick={() =>
                  trackDownload({
                    platform: primaryPlatform,
                    version: DESKTOP_RELEASE_VERSION,
                    mirror: 'auto',
                  })
                }
              >
                <Download size={15} color="var(--trust)" />
                <span>
                  {primaryPlatform === 'windows' ? '下载 Windows 离线客户端' : '下载 macOS 离线客户端'}
                </span>
              </a>
            )}
          </div>
          {!desktopMode && (
            <div className="home-dl-meta">
              <span>
                {primaryPlatform === 'windows'
                  ? 'Windows x64 独立离线版（免管理员安装 · 物理断网 + 内置 AI 隐私盾 MCP）'
                  : 'Apple Silicon 独立离线版（物理断网锁 + 免重装热更新 + 内置 AI 隐私盾 MCP）'}
              </span>
              <span aria-hidden="true">·</span>
              <a
                href={secondaryUrl}
                className="home-inline-link"
                onClick={() =>
                  trackDownload({
                    platform: secondaryPlatform,
                    version: DESKTOP_RELEASE_VERSION,
                    mirror: 'auto',
                  })
                }
              >
                {secondaryPlatform === 'windows' ? '下载 Windows 版 (.exe)' : '下载 macOS 版 (.dmg)'}
              </a>
              <span aria-hidden="true">·</span>
              <a href="#download" className="home-inline-link">
                全部版本与绿色便携版
              </a>
              <span aria-hidden="true">·</span>
              <a
                href={primaryCnUrl}
                className="home-inline-link"
                onClick={() =>
                  trackDownload({
                    platform: primaryPlatform,
                    version: DESKTOP_RELEASE_VERSION,
                    mirror: 'cn',
                  })
                }
              >
                下载慢？切换备用线路
              </a>
              <span aria-hidden="true">·</span>
              <button
                type="button"
                className="home-inline-link"
                onClick={() => {
                  setHelpOs(primaryPlatform);
                  setShowMacHelp(true);
                }}
              >
                首次打开被拦截？看 2 步解决方法
              </button>
            </div>
          )}

          {/* Interactive Dual-Layer Preview */}
          <div className={`home-deck-wrap ${deckMode === 'restore' ? 'restored' : ''}`}>
            <div className="home-deck-shadow" aria-hidden="true" />
            <div className="home-deck">
              <div className="home-deck-top">
                <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                  <span className="mono" style={{ fontSize: 12.5, color: 'var(--text)' }}>
                    合作备忘_北极星.docx
                  </span>
                  <span className="mono" style={{ fontSize: 11.5, color: 'var(--trust)' }}>
                    本地中文 AI · 0 KB 出网
                  </span>
                </div>

                <div className="nav-seg" role="tablist" aria-label="演示模式切换">
                  <button
                    type="button"
                    role="tab"
                    aria-selected={deckMode === 'mask'}
                    className={`nav-seg-btn ${deckMode === 'mask' ? 'active' : ''}`}
                    onClick={() => setDeckMode('mask')}
                  >
                    脱敏审校
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={deckMode === 'restore'}
                    className={`nav-seg-btn ${deckMode === 'restore' ? 'active' : ''}`}
                    onClick={() => setDeckMode('restore')}
                  >
                    一键还原
                  </button>
                </div>
              </div>

              <div className="home-deck-grid">
                <div className="home-deck-left">
                  {deckMode === 'mask' ? (
                    <p style={{ margin: 0 }}>
                      向
                      <span
                        className={`ent-mark ent-org ${hoveredId === 'org' ? 'linked' : ''}`}
                        onMouseEnter={() => setHoveredId('org')}
                        onMouseLeave={() => setHoveredId(null)}
                      >
                        星海智造科技有限公司
                        <span className="ent-mark-tag">【公司A】</span>
                      </span>
                      采购核心模组，代号
                      <span
                        className={`ent-mark ent-proj ${hoveredId === 'proj' ? 'linked' : ''}`}
                        onMouseEnter={() => setHoveredId('proj')}
                        onMouseLeave={() => setHoveredId(null)}
                      >
                        北极星二期
                        <span className="ent-mark-tag">【项目A】</span>
                      </span>
                      ，由
                      <span
                        className={`ent-mark ent-person ${hoveredId === 'person' ? 'linked' : ''}`}
                        onMouseEnter={() => setHoveredId('person')}
                        onMouseLeave={() => setHoveredId(null)}
                      >
                        陈明远
                        <span className="ent-mark-tag">【高管A】</span>
                      </span>
                      牵头，首期报价
                      <span
                        className={`ent-mark ent-money ${hoveredId === 'money' ? 'linked' : ''}`}
                        onMouseEnter={() => setHoveredId('money')}
                        onMouseLeave={() => setHoveredId(null)}
                      >
                        ¥1,280 万
                        <span className="ent-mark-tag">{moneyDisplay}</span>
                      </span>
                      ，联络
                      <span
                        className={`ent-mark ent-contact ${hoveredId === 'contact' ? 'linked' : ''}`}
                        onMouseEnter={() => setHoveredId('contact')}
                        onMouseLeave={() => setHoveredId(null)}
                      >
                        chen@xinghai.example
                        <span className="ent-mark-tag">【联络1】</span>
                      </span>
                      。
                    </p>
                  ) : (
                    <p style={{ margin: 0 }}>
                      建议要求
                      <span className="restore-exact">星海智造科技有限公司</span>
                      在首期款 <span className="restore-exact">¥1,280 万</span> 支付前补充良率验收条款；由
                      <span className="restore-exact">陈明远</span> 书面确认
                      <span className="restore-exact">北极星二期</span> 交付基准日，并明确{' '}
                      <button
                        type="button"
                        className={`restore-fuzzy ${fuzzyConfirmed ? 'confirmed' : ''}`}
                        onClick={() => setFuzzyConfirmed((v) => !v)}
                      >
                        <span>{fuzzyConfirmed ? '星海智造科技有限公司' : '公司 A'}</span>
                        <span className="restore-fuzzy-hint">
                          {fuzzyConfirmed ? '已补回 ✓' : '→ 确认补回?'}
                        </span>
                      </button>{' '}
                      的二期扩容费用不得单方面上调。
                    </p>
                  )}
                </div>

                <div className="home-deck-right">
                  {DEMO_ENTITIES.map((item) => (
                    <div
                      key={item.id}
                      className={`home-map-row ent-${item.cat} ${hoveredId === item.id ? 'linked' : ''}`}
                      onMouseEnter={() => setHoveredId(item.id)}
                      onMouseLeave={() => setHoveredId(null)}
                    >
                      <span style={{ color: 'var(--text)', fontWeight: 500 }}>
                        {item.orig}
                        {item.alias && (
                          <span style={{ fontSize: 11.5, color: 'var(--text-3)', marginLeft: 6 }}>
                            + {item.alias}
                          </span>
                        )}
                      </span>
                      <span className="mono" style={{ fontSize: 12, color: 'var(--ent-color)' }}>
                        {item.id === 'money' ? moneyDisplay : item.token}
                      </span>
                    </div>
                  ))}

                  <div
                    style={{
                      marginTop: 6,
                      paddingTop: 10,
                      borderTop: '1px solid var(--line-soft)',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      gap: 10,
                    }}
                  >
                    <label className="switch-label" style={{ fontSize: 12.5, color: 'var(--text-2)' }}>
                      <input
                        type="checkbox"
                        className="toggle-switch"
                        checked={scaleOn}
                        onChange={(e) => setScaleOn(e.target.checked)}
                      />
                      <span>金额等比缩放 ×1.50</span>
                    </label>
                    <button type="button" className="btn btn-primary btn-sm" onClick={onLaunchDemo}>
                      打开完整演示
                    </button>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* 2. Three Hairline Principles */}
        <section className="home-principles">
          <div className="home-principle">
            <div className="home-principle-no">01</div>
            <h3>保排版原位替换</h3>
            <p>Word 保留字体与表格且不漏底层拆词，Excel 保留公式并支持等比缩放。</p>
          </div>
          <div className="home-principle">
            <div className="home-principle-no">02</div>
            <h3>双层可复用字典</h3>
            <p>项目内多文档共享编号不串号；高频实体沉淀进全局词库，新项目一键复用。</p>
          </div>
          <div className="home-principle">
            <div className="home-principle-no">03</div>
            <h3>离线 AI + 容错还原</h3>
            <p>自动选源缓存中文模型并做完整性校验；大模型写歪代号自动标黄单击补回。</p>
          </div>
        </section>

        {/* 3. Three Layered Mechanisms */}
        <section className="home-sec" id="layers">
          <div className="home-sec-head">
            <h2 className="home-sec-title">三层工作机制</h2>
            <div className="nav-seg" role="tablist">
              {LAYERS.map((l, idx) => (
                <button
                  key={l.id}
                  type="button"
                  role="tab"
                  aria-selected={activeLayer === idx}
                  className={`nav-seg-btn ${activeLayer === idx ? 'active' : ''}`}
                  onClick={() => setActiveLayer(idx)}
                >
                  {l.label}
                </button>
              ))}
            </div>
          </div>

          <div className="home-layer-grid">
            <div>
              <h3 style={{ fontFamily: 'var(--font-display)', fontSize: 20, margin: '0 0 12px' }}>
                {LAYERS[activeLayer].title}
              </h3>
              <p style={{ fontSize: 14.5, color: 'var(--text-2)', lineHeight: 1.8, margin: '0 0 22px' }}>
                {LAYERS[activeLayer].desc}
              </p>
              <button type="button" className="btn btn-ghost" onClick={onEnterWorkbench}>
                立即在工作台使用
              </button>
            </div>

            <div className="home-layer-card">
              <div
                className="mono"
                style={{
                  fontSize: 11.5,
                  color: 'var(--accent)',
                  marginBottom: 14,
                  letterSpacing: '0.04em',
                }}
              >
                {LAYERS[activeLayer].demoTitle}
              </div>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                {LAYERS[activeLayer].items.map((it) => (
                  <div
                    key={it.left}
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      gap: 12,
                      padding: '11px 14px',
                      borderRadius: 4,
                      background: 'var(--bg-recess)',
                      border: '1px solid var(--line-soft)',
                      fontSize: 13,
                      flexWrap: 'wrap',
                    }}
                  >
                    <span style={{ color: 'var(--text)', fontWeight: 500 }}>{it.left}</span>
                    <span className="mono" style={{ color: 'var(--trust)', fontSize: 12 }}>
                      <Check size={12} style={{ marginRight: 5, verticalAlign: '-1px' }} />
                      {it.right}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </section>

        {/* 4. Dedicated Offline Clients & AI Privacy Shield Download Center */}
        {!desktopMode && (
          <section className="home-sec" id="download">
            <div className="home-sec-head">
              <div>
                <h2 className="home-sec-title">离线客户端下载中心</h2>
                <p style={{ margin: '6px 0 0', fontSize: 13.5, color: 'var(--text-2)' }}>
                  物理断网锁（0 外连、0 统计）· 本地 AI 模型永久落盘 · 内置跨平台 AI 隐私盾（MCP + 人工放行门）
                </p>
              </div>
              <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
                <span className="home-dl-badge">当前版本 v{DESKTOP_RELEASE_VERSION}</span>
                <button
                  type="button"
                  className="btn btn-ghost btn-sm"
                  onClick={() => {
                    setHelpOs(primaryPlatform);
                    setShowMacHelp(true);
                  }}
                >
                  首次打开被拦截？看 2 步解决方法
                </button>
              </div>
            </div>

            <div className="home-dl-grid">
              {/* Card 1: Windows (Setup + Single-File Portable) */}
              <div className={`home-dl-card ${isWindowsVisitor ? 'featured' : ''}`}>
                <div className="home-dl-card-head">
                  <div>
                    <h3 className="home-dl-card-title">Windows 离线版（x64）</h3>
                    <div className="mono" style={{ fontSize: 11.5, color: 'var(--text-3)', marginTop: 3 }}>
                      Windows 10 / 11 · 免管理员权限
                    </div>
                  </div>
                  <span className={`home-dl-badge ${isWindowsVisitor ? 'accent' : ''}`}>
                    {isWindowsVisitor ? '当前系统推荐' : '88 MB'}
                  </span>
                </div>

                <p className="home-dl-desc">
                  提供<strong>常规安装版</strong>与<strong>单文件绿色便携版</strong>（免安装、拷进 U 盘双击即用），均内置物理断网锁、Ed25519 签名热更新与 AI 隐私盾。
                </p>

                <div className="home-dl-actions">
                  <a
                    href={winPrimaryUrl}
                    className="btn btn-primary"
                    onClick={() =>
                      trackDownload({
                        platform: 'windows',
                        version: DESKTOP_RELEASE_VERSION,
                        mirror: 'auto',
                      })
                    }
                  >
                    <Download size={15} />
                    <span>下载 Windows 安装版（Setup · 88 MB）</span>
                  </a>
                  <a
                    href={WIN_PORTABLE_URL}
                    className="btn btn-ghost"
                    onClick={() =>
                      trackDownload({
                        platform: 'windows',
                        version: DESKTOP_RELEASE_VERSION,
                        mirror: 'r2',
                      })
                    }
                  >
                    <Download size={14} color="var(--accent)" />
                    <span>下载单文件绿色便携版（Portable · 88 MB）</span>
                  </a>
                </div>

                <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', fontSize: 12 }}>
                  <a
                    href={winCnUrl}
                    className="home-inline-link"
                    onClick={() =>
                      trackDownload({
                        platform: 'windows',
                        version: DESKTOP_RELEASE_VERSION,
                        mirror: 'cn',
                      })
                    }
                  >
                    备用线路
                  </a>
                  <button
                    type="button"
                    className="home-inline-link"
                    onClick={() => {
                      setHelpOs('windows');
                      setShowMacHelp(true);
                    }}
                  >
                    SmartScreen 2 步放行
                  </button>
                </div>

                <div className="home-dl-sha mono">
                  <div className="home-dl-sha-row">
                    <span className="home-dl-sha-code" title={RELEASE_CHECKSUMS.winSetup}>
                      安装版 SHA-256: {RELEASE_CHECKSUMS.winSetup.slice(0, 14)}…
                    </span>
                    <button
                      type="button"
                      className="home-inline-link"
                      onClick={() => copyTextWithKey('winSetup', RELEASE_CHECKSUMS.winSetup)}
                    >
                      {copiedKey === 'winSetup' ? '已复制' : '复制'}
                    </button>
                  </div>
                  <div className="home-dl-sha-row">
                    <span className="home-dl-sha-code" title={RELEASE_CHECKSUMS.winPortable}>
                      绿色版 SHA-256: {RELEASE_CHECKSUMS.winPortable.slice(0, 14)}…
                    </span>
                    <button
                      type="button"
                      className="home-inline-link"
                      onClick={() => copyTextWithKey('winPortable', RELEASE_CHECKSUMS.winPortable)}
                    >
                      {copiedKey === 'winPortable' ? '已复制' : '复制'}
                    </button>
                  </div>
                </div>
              </div>

              {/* Card 2: macOS Apple Silicon */}
              <div className={`home-dl-card ${!isWindowsVisitor ? 'featured' : ''}`}>
                <div className="home-dl-card-head">
                  <div>
                    <h3 className="home-dl-card-title">macOS 离线版（Apple Silicon）</h3>
                    <div className="mono" style={{ fontSize: 11.5, color: 'var(--text-3)', marginTop: 3 }}>
                      M1 / M2 / M3 / M4 · .dmg
                    </div>
                  </div>
                  <span className={`home-dl-badge ${!isWindowsVisitor ? 'accent' : ''}`}>
                    {!isWindowsVisitor ? '当前系统推荐' : '110 MB'}
                  </span>
                </div>

                <p className="home-dl-desc">
                  专为 Apple Silicon 优化，支持 WebGPU 深度档本地大模型永久落盘缓存与 Ed25519 增量热更新，首次打开后永久免拦截。
                </p>

                <div className="home-dl-actions">
                  <a
                    href={macPrimaryUrl}
                    className="btn btn-primary"
                    onClick={() =>
                      trackDownload({
                        platform: 'macos',
                        version: DESKTOP_RELEASE_VERSION,
                        mirror: 'auto',
                      })
                    }
                  >
                    <Download size={15} />
                    <span>下载 macOS 离线版（.dmg · 110 MB）</span>
                  </a>
                </div>

                <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', fontSize: 12 }}>
                  <a
                    href={macCnUrl}
                    className="home-inline-link"
                    onClick={() =>
                      trackDownload({
                        platform: 'macos',
                        version: DESKTOP_RELEASE_VERSION,
                        mirror: 'cn',
                      })
                    }
                  >
                    备用线路
                  </a>
                  <button
                    type="button"
                    className="home-inline-link"
                    onClick={() => {
                      setHelpOs('macos');
                      setShowMacHelp(true);
                    }}
                  >
                    macOS 首次拦截 2 步放行
                  </button>
                </div>

                <div className="home-dl-sha mono">
                  <div className="home-dl-sha-row">
                    <span className="home-dl-sha-code" title={RELEASE_CHECKSUMS.macDmg}>
                      DMG SHA-256: {RELEASE_CHECKSUMS.macDmg.slice(0, 14)}…
                    </span>
                    <button
                      type="button"
                      className="home-inline-link"
                      onClick={() => copyTextWithKey('macDmg', RELEASE_CHECKSUMS.macDmg)}
                    >
                      {copiedKey === 'macDmg' ? '已复制' : '复制'}
                    </button>
                  </div>
                </div>
              </div>

              {/* Card 3: Cross-Client AI Privacy Shield & Web Fallback */}
              <div className="home-dl-card">
                <div className="home-dl-card-head">
                  <div>
                    <h3 className="home-dl-card-title">AI 工具接入 &amp; 网页兜底</h3>
                    <div className="mono" style={{ fontSize: 11.5, color: 'var(--text-3)', marginTop: 3 }}>
                      MCP · Claude / Cursor / Codex / AGY
                    </div>
                  </div>
                  <span className="home-dl-badge">全平台</span>
                </div>

                <p className="home-dl-desc">
                  左侧 Windows / macOS 桌面版均已内置「AI 隐私盾」一键接入；开发者也可直接用开源 CLI 接进任意 AI 客户端。公司电脑禁装 <code>.exe</code> 时，直接用当前网页版同样纯本地。
                </p>

                <div className="home-dl-actions">
                  <button type="button" className="btn btn-ghost" onClick={onEnterWorkbench}>
                    <ArrowRight size={14} />
                    <span>直接使用纯本地网页工作台</span>
                  </button>
                  <button
                    type="button"
                    className="btn btn-subtle"
                    onClick={() => copyTextWithKey('cli', CLI_HUB_CMD)}
                  >
                    {copiedKey === 'cli' ? <Check size={14} color="var(--trust)" /> : <Copy size={14} />}
                    <span>{copiedKey === 'cli' ? '已复制 CLI 接入命令' : '复制开源 CLI / MCP 启动命令'}</span>
                  </button>
                </div>

                <div className="home-dl-sha mono">
                  <div className="home-dl-sha-row">
                    <span className="home-dl-sha-code" title={CLI_HUB_CMD}>
                      {CLI_HUB_CMD}
                    </span>
                    <a
                      href={AUTHOR_GITHUB_URL}
                      target="_blank"
                      rel="noreferrer"
                      className="home-inline-link"
                    >
                      GitHub
                    </a>
                  </div>
                </div>
              </div>
            </div>
          </section>
        )}

        {/* 5. Concise FAQ */}
        <section className="home-sec" id="faq" style={{ borderBottom: 0 }}>
          <h2 className="home-sec-title" style={{ marginBottom: 16 }}>
            常见问题
          </h2>
          {FAQS.map((item, idx) => {
            const isOpen = openFaq === idx;
            return (
              <div key={item.q} className="home-faq-item">
                <button
                  type="button"
                  className="home-faq-trigger"
                  aria-expanded={isOpen}
                  onClick={() => setOpenFaq(isOpen ? null : idx)}
                >
                  <span>{item.q}</span>
                  <ChevronDown
                    size={16}
                    color="var(--accent)"
                    style={{
                      transform: isOpen ? 'rotate(180deg)' : 'rotate(0deg)',
                      transition: 'transform 180ms var(--ease)',
                      flexShrink: 0,
                    }}
                  />
                </button>
                {isOpen && (
                  <div className="home-faq-body">
                    <p style={{ margin: 0 }}>{item.a}</p>
                    {'cmd' in item && item.cmd && (
                      <div className="mac-cmd-box" style={{ marginTop: 12 }}>
                        <code className="mono">{item.cmd}</code>
                        <button
                          type="button"
                          className="btn btn-ghost btn-sm"
                          onClick={copyMacFixCmd}
                        >
                          {cmdCopied ? <Check size={13} color="var(--trust)" /> : <Copy size={13} />}
                          <span>{cmdCopied ? '已复制' : '复制命令'}</span>
                        </button>
                      </div>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </section>

        {/* 5. Restrained Two-Row Footer */}
        <footer className="home-footer">
          <div className="home-footer-top">
            <div style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
              <BrandIcon size={18} />
              <span style={{ color: 'var(--text-2)', fontWeight: 500 }}>data-mask</span>
              <span>· 纯本地零上传职场文档脱敏工作台</span>
            </div>
            <div style={{ display: 'flex', gap: 14, flexWrap: 'wrap' }}>
              <button type="button" className="btn btn-subtle btn-sm" onClick={() => setShowCredits(true)}>
                关于与开源协议
              </button>
              <button type="button" className="btn btn-subtle btn-sm" onClick={onEnterWorkbench}>
                打开工作台
              </button>
              <button type="button" className="btn btn-subtle btn-sm" onClick={onLaunchDemo}>
                虚构样例演示
              </button>
            </div>
          </div>
          <BrandSignature variant="footer" />
        </footer>
      </main>

      <AboutModal open={showCredits} onClose={() => setShowCredits(false)} />

      {showMacHelp && (
        <div
          className="modal-backdrop"
          role="dialog"
          aria-modal="true"
          aria-label="macOS 首次打开提示已损坏解决方法"
          onClick={() => setShowMacHelp(false)}
        >
          <div className="modal-panel" onClick={(e) => e.stopPropagation()}>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
              <div style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
                <Terminal size={16} color="var(--accent)" />
                <strong style={{ fontSize: 15.5 }}>首次打开被系统拦截怎么办？</strong>
              </div>
              <button
                type="button"
                className="icon-btn"
                aria-label="关闭"
                onClick={() => setShowMacHelp(false)}
              >
                <X size={16} />
              </button>
            </div>

            <div className="nav-seg" role="tablist" aria-label="选择操作系统">
              <button
                type="button"
                role="tab"
                aria-selected={helpOs === 'windows'}
                className={`nav-seg-btn ${helpOs === 'windows' ? 'active' : ''}`}
                onClick={() => setHelpOs('windows')}
              >
                Windows（SmartScreen）
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={helpOs === 'macos'}
                className={`nav-seg-btn ${helpOs === 'macos' ? 'active' : ''}`}
                onClick={() => setHelpOs('macos')}
              >
                macOS（Apple Silicon）
              </button>
            </div>

            {helpOs === 'windows' ? (
              <>
                <div className="mac-help-callout">
                  <strong>安装包完好无损。</strong>
                  本项目为个人免费开源软件，暂未购买每年数百美元的商业 EV 代码签名证书，Windows 浏览器下载的未签名安装包会触发首次 SmartScreen 蓝色提醒；完整源码已在 GitHub 公开可审查。
                </div>
                <ol className="mac-help-steps">
                  <li>
                    双击下载的 <code>data-mask-setup.exe</code>（或单文件绿色便携版 <code>portable.exe</code>，均无需管理员权限），出现蓝色提示「Windows 已保护你的电脑」时，点击文字链接 <strong>「更多信息」</strong>；
                  </li>
                  <li>
                    在下方展开的按钮中点击 <strong>「仍要运行」</strong> 即可完成启动。如公司电脑策略严格禁止运行未签名 <code>.exe</code>，可直接使用当前网页版（同样纯本地、拔网线可跑）。
                  </li>
                </ol>
              </>
            ) : (
              <>
                <div className="mac-help-callout">
                  <strong>安装包完好无损。</strong>
                  本项目为个人免费开源软件，暂未向苹果缴纳每年 $99 的开发者公证年费；浏览器下载的未公证应用会被 macOS 触发首次安全提示（「无法验证开发者」或「已损坏」），完整源码已在 GitHub 公开可审查。
                </div>

                <div style={{ fontSize: 13, fontWeight: 600, color: 'var(--text-1)' }}>
                  方法一（推荐 · 无需命令行）
                </div>
                <ol className="mac-help-steps">
                  <li>
                    打开 <code>.dmg</code> 将 <code>data-mask.app</code> 拖入 <strong>「应用程序（Applications）」</strong>，双击一次后点弹窗里的 <strong>「完成 / 取消」</strong>（切勿点移到废纸篓）；
                  </li>
                  <li>
                    打开 macOS <strong>「系统设置 → 隐私与安全性」</strong>，拉到最底部找到 <code>data-mask</code> 的拦截记录，点击 <strong>「仍要打开」</strong> 并输入锁屏密码即可。
                  </li>
                </ol>

                <div style={{ fontSize: 13, fontWeight: 600, color: 'var(--text-1)', paddingTop: 2 }}>
                  方法二（若系统设置未出现「仍要打开」按钮）
                </div>
                <p className="panel-card-desc" style={{ margin: 0, fontSize: 12.5 }}>
                  按 <code>⌘ + 空格</code> 打开系统自带的 <strong>「终端（Terminal）」</strong>，复制粘贴下面一行命令并回车，清除浏览器下载隔离标记后即可正常双击打开：
                </p>

                <div className="mac-cmd-box">
                  <code className="mono">{MAC_FIX_CMD}</code>
                  <button type="button" className="btn btn-primary btn-sm" onClick={copyMacFixCmd}>
                    {cmdCopied ? <Check size={13} /> : <Copy size={13} />}
                    <span>{cmdCopied ? '已复制' : '一键复制'}</span>
                  </button>
                </div>
              </>
            )}

            <p className="panel-card-desc" style={{ margin: 0, fontSize: 12 }}>
              仅首次安装需要操作一次；后续版本更新均通过客户端内 Ed25519 签名热更新完成，不再触发系统拦截。
            </p>

            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10, paddingTop: 4 }}>
              <a
                href={AUTHOR_GITHUB_URL}
                target="_blank"
                rel="noreferrer"
                className="home-inline-link"
                style={{ fontSize: 12.5 }}
              >
                前往 GitHub 查看开源源码
              </a>
              <button type="button" className="btn btn-ghost btn-sm" onClick={() => setShowMacHelp(false)}>
                知道了
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
