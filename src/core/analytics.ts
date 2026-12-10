/**
 * product-analytics · 全站统一 5 事件轻埋点封装（data-mask 专用）
 *
 * 严格遵循两条铁律：
 * 1. macOS 离线客户端（window.__APP_DESKTOP__.isDesktop）内 100% 静音，绝不外发任何统计请求；
 * 2. 网页端（datamask.aigcto.cc）开启 4 道防脏数据闸门（本地开发静音 / 站长免统计 / 爬虫拦截 / 去重防抖），
 *    只发送不含任何敏感原文与文件名的短标量属性，统一汇聚到 analytics-dashboard 产品数据页。
 */
import { isDesktopApp } from './desktopBridge';

const PROJECT_SLUG = 'data-mask';
const DL_BASE_URL = 'https://dl.aigcto.cc';
const IGNORE_KEY = 'umami.disabled';
const SOURCE_KEY = 'aigcto.pa.source';
const LOCAL_HOST_RE = /^(localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1\]|.*\.local)$/i;
const BOT_UA_RE =
  /HeadlessChrome|PhantomJS|Lighthouse|Playwright|Puppeteer|Baiduspider|Googlebot|Bingbot|Bytespider|GPTBot|ClaudeBot|OAI-SearchBot|YandexBot|Sogou|curl\/|python-requests|Go-http-client/i;
const MOBILE_UA_RE = /Android|iPhone|iPad|iPod|OpenHarmony|Mobile/i;

export const DESKTOP_RELEASE_VERSION = '1.0.0';

interface QueuedEvent {
  name: string;
  props: Record<string, string | number | boolean>;
}

const state = {
  initialized: false,
  source: '',
  sentOnce: Object.create(null) as Record<string, boolean>,
  lastSentAt: Object.create(null) as Record<string, number>,
  queue: [] as QueuedEvent[],
  flushTimer: null as number | null,
};

function isLocalEnv(): boolean {
  if (typeof window === 'undefined') return true;
  try {
    const loc = window.location;
    if (loc.protocol === 'file:') return true;
    return LOCAL_HOST_RE.test(loc.hostname || '');
  } catch {
    return true;
  }
}

function isIgnored(): boolean {
  try {
    return localStorage.getItem(IGNORE_KEY) === '1';
  } catch {
    return false;
  }
}

function syncIgnoreFromUrl() {
  if (typeof window === 'undefined') return;
  try {
    const loc = window.location;
    if (!loc.search) return;
    const qs = new URLSearchParams(loc.search);
    const v = qs.get('umami_ignore');
    if (v !== '1' && v !== '0') return;
    if (v === '1') localStorage.setItem(IGNORE_KEY, '1');
    else localStorage.removeItem(IGNORE_KEY);
    qs.delete('umami_ignore');
    const next = (loc.pathname || '/') + (qs.toString() ? `?${qs.toString()}` : '') + (loc.hash || '');
    window.history.replaceState(null, '', next);
  } catch {
    // ignore
  }
}

function resolveSource(): string {
  if (typeof window === 'undefined') return '';
  try {
    const qs = new URLSearchParams(window.location.search);
    const raw = qs.get('from') || qs.get('utm_source') || qs.get('ref') || '';
    const clean = raw
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9._-]/g, '')
      .slice(0, 32);
    if (clean) {
      sessionStorage.setItem(SOURCE_KEY, clean);
      return clean;
    }
    return (sessionStorage.getItem(SOURCE_KEY) || '').slice(0, 32);
  } catch {
    return '';
  }
}

function isAutomated(): boolean {
  if (typeof window === 'undefined') return true;
  try {
    const nav = window.navigator;
    if (nav.webdriver === true) return true;
    const ua = nav.userAgent || '';
    if (BOT_UA_RE.test(ua)) return true;
    if (window.outerWidth === 0 && window.outerHeight === 0) return true;
    if (!MOBILE_UA_RE.test(ua)) {
      const sw = window.screen?.width || 0;
      const sh = window.screen?.height || 0;
      const isEn = /^en(?:$|[-_])/i.test(nav.language || '');
      if (isEn && sw === 800 && sh === 600) return true;
      if (isEn && ((sw === 1280 && sh === 1280) || (sw === 1366 && sh === 1366))) return true;
    }
    return false;
  } catch {
    return false;
  }
}

function isSuppressed(): boolean {
  // Desktop offline client MUST NEVER emit any telemetry
  if (isDesktopApp()) return true;
  return isLocalEnv() || isIgnored() || isAutomated();
}

function cleanProps(input?: Record<string, string | number | boolean | undefined>): Record<string, string | number | boolean> {
  const out: Record<string, string | number | boolean> = { project: PROJECT_SLUG };
  if (state.source) out.source = state.source;
  if (!input) return out;
  for (const [k, v] of Object.entries(input)) {
    if (v === undefined || v === null || v === '') continue;
    if (typeof v === 'number' && Number.isFinite(v)) out[k] = v;
    else if (typeof v === 'boolean') out[k] = v;
    else out[k] = String(v).trim().slice(0, 64);
  }
  return out;
}

function flushQueue(): boolean {
  if (typeof window === 'undefined' || typeof window.umami?.track !== 'function') return false;
  while (state.queue.length > 0) {
    const item = state.queue.shift()!;
    try {
      window.umami.track(item.name, item.props);
    } catch {
      // ignore
    }
  }
  if (state.flushTimer !== null) {
    window.clearInterval(state.flushTimer);
    state.flushTimer = null;
  }
  return true;
}

function scheduleFlush() {
  if (typeof window === 'undefined' || state.flushTimer !== null) return;
  let tries = 0;
  state.flushTimer = window.setInterval(() => {
    tries += 1;
    if (flushQueue() || tries >= 20) {
      if (state.flushTimer !== null) {
        window.clearInterval(state.flushTimer);
        state.flushTimer = null;
      }
    }
  }, 250);
}

function send(
  eventName: string,
  props?: Record<string, string | number | boolean | undefined>,
  opts: { once?: boolean; debounceMs?: number; dedupeKey?: string } = {}
): boolean {
  if (isSuppressed()) return false;
  const dedupeKey = opts.dedupeKey || eventName;
  if (opts.once) {
    if (state.sentOnce[dedupeKey]) return false;
    state.sentOnce[dedupeKey] = true;
  }
  const debounceMs = opts.debounceMs ?? 1500;
  const now = Date.now();
  if (debounceMs > 0 && state.lastSentAt[dedupeKey] && now - state.lastSentAt[dedupeKey] < debounceMs) {
    return false;
  }
  state.lastSentAt[dedupeKey] = now;
  const payload = cleanProps(props);

  if (typeof window !== 'undefined' && typeof window.umami?.track === 'function') {
    try {
      window.umami.track(eventName, payload);
      return true;
    } catch {
      return false;
    }
  }
  if (state.queue.length < 30) {
    state.queue.push({ name: eventName, props: payload });
    scheduleFlush();
  }
  return true;
}

export function initAnalytics() {
  if (state.initialized || isDesktopApp()) return;
  state.initialized = true;
  syncIgnoreFromUrl();
  state.source = resolveSource();
  flushQueue();
}

export function trackStart(action: 'mask' | 'restore' | 'demo') {
  return send('tool_start', { action }, { once: true, dedupeKey: 'tool_start' });
}

export function trackComplete(action: 'mask' | 'restore' | 'ai_scan', durationMs?: number) {
  let duration_bucket: string | undefined;
  if (typeof durationMs === 'number' && Number.isFinite(durationMs) && durationMs >= 0) {
    duration_bucket = durationMs < 5000 ? '<5s' : durationMs <= 30000 ? '5-30s' : '>30s';
  }
  return send(
    'tool_complete',
    { action, duration_bucket },
    { debounceMs: 1500, dedupeKey: `tool_complete:${action}` }
  );
}

export function trackExport(format: 'copy' | 'md' | 'docx' | 'xlsx' | 'zip' | 'dmvault') {
  return send(
    'result_export',
    { format },
    { debounceMs: 1500, dedupeKey: `result_export:${format}` }
  );
}

export function trackDownload(opts: {
  platform: 'macos' | 'android' | 'windows';
  version?: string;
  mirror?: 'auto' | 'r2' | 'cn';
}) {
  const mirror = opts.mirror || 'auto';
  return send(
    'download_click',
    {
      platform: opts.platform,
      version: opts.version || DESKTOP_RELEASE_VERSION,
      mirror,
    },
    { debounceMs: 3000, dedupeKey: `download_click:${opts.platform}:${mirror}` }
  );
}

export function buildDownloadUrl(opts: {
  platform: 'macos' | 'android' | 'windows';
  mirror?: 'auto' | 'r2' | 'cn';
  version?: string;
}): string {
  const url = new URL(`${DL_BASE_URL}/d/${PROJECT_SLUG}/${opts.platform}`);
  if (opts.mirror && opts.mirror !== 'auto') url.searchParams.set('mirror', opts.mirror);
  if (opts.version) url.searchParams.set('v', opts.version);
  if (state.source) url.searchParams.set('from', state.source);
  return url.toString();
}
