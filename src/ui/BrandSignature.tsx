import { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { X } from 'lucide-react';
import wechatQrImg from '../assets/wechat-qr.jpg';
import { OPEN_SOURCE_ATTRIBUTIONS } from '../core/attributions';
import { getDesktopBridge } from '../core/desktopBridge';
import { BrandIcon } from './BrandIcon';

export const AUTHOR_GITHUB_URL = 'https://github.com/hyckevin/data-mask';

function GitHubGlyph({ size = 14 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <path d="M12 .5C5.65.5.5 5.65.5 12c0 5.08 3.29 9.39 7.86 10.91.58.11.79-.25.79-.56 0-.28-.01-1.02-.02-2-3.2.7-3.88-1.54-3.88-1.54-.52-1.33-1.28-1.68-1.28-1.68-1.05-.72.08-.7.08-.7 1.16.08 1.77 1.19 1.77 1.19 1.03 1.77 2.7 1.26 3.36.96.1-.75.4-1.26.73-1.55-2.55-.29-5.24-1.28-5.24-5.68 0-1.25.45-2.28 1.18-3.08-.12-.29-.51-1.46.11-3.04 0 0 .97-.31 3.16 1.18a10.9 10.9 0 0 1 2.88-.39c.98 0 1.96.13 2.88.39 2.19-1.49 3.16-1.18 3.16-1.18.62 1.58.23 2.75.11 3.04.74.8 1.18 1.83 1.18 3.08 0 4.41-2.69 5.39-5.25 5.67.41.36.78 1.06.78 2.14 0 1.55-.01 2.8-.01 3.18 0 .31.21.68.8.56A11.51 11.51 0 0 0 23.5 12C23.5 5.65 18.35.5 12 .5Z" />
    </svg>
  );
}

function WeChatGlyph({ size = 14 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <path d="M9.5 4C5.36 4 2 6.84 2 10.35c0 2.02 1.11 3.82 2.84 4.99l-.72 2.16 2.52-1.26c.89.25 1.85.39 2.86.39.32 0 .64-.02.95-.05-.21-.59-.33-1.22-.33-1.88 0-3.32 3.06-6.01 6.83-6.01.34 0 .68.02 1.01.07C17.24 6.02 13.72 4 9.5 4Zm-2.54 5.1a1.05 1.05 0 1 1 0-2.1 1.05 1.05 0 0 1 0 2.1Zm5.08 0a1.05 1.05 0 1 1 0-2.1 1.05 1.05 0 0 1 0 2.1Z" />
      <path d="M16.95 9.95c-3.18 0-5.75 2.13-5.75 4.76 0 2.63 2.57 4.76 5.75 4.76.72 0 1.41-.11 2.05-.31l1.95.98-.55-1.66c1.4-.87 2.3-2.24 2.3-3.77 0-2.63-2.57-4.76-5.75-4.76Zm-1.92 3.92a.88.88 0 1 1 0-1.76.88.88 0 0 1 0 1.76Zm3.84 0a.88.88 0 1 1 0-1.76.88.88 0 0 1 0 1.76Z" />
    </svg>
  );
}

interface BrandSignatureProps {
  variant?: 'footer' | 'modal';
}

export function BrandSignature({ variant = 'footer' }: BrandSignatureProps) {
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const popoverRef = useRef<HTMLDivElement | null>(null);
  const closeTimerRef = useRef<number | null>(null);
  const [qrOpen, setQrOpen] = useState(false);
  const [pinned, setPinned] = useState(false);
  const [pos, setPos] = useState<{ top: number; left: number; placement: 'top' | 'bottom' }>({
    top: 0,
    left: 0,
    placement: 'top',
  });

  const clearCloseTimer = useCallback(() => {
    if (closeTimerRef.current !== null) {
      window.clearTimeout(closeTimerRef.current);
      closeTimerRef.current = null;
    }
  }, []);

  const updatePosition = useCallback(() => {
    const el = triggerRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const cardWidth = 216;
    const cardHeight = 256;
    const gap = 10;
    const spaceAbove = rect.top;
    const placement: 'top' | 'bottom' = spaceAbove >= cardHeight + gap + 8 ? 'top' : 'bottom';
    const top = placement === 'top' ? rect.top - cardHeight - gap : rect.bottom + gap;
    const idealLeft = rect.left + rect.width / 2 - cardWidth / 2;
    const left = Math.max(12, Math.min(window.innerWidth - cardWidth - 12, idealLeft));
    setPos({ top, left, placement });
  }, []);

  const openQr = useCallback(() => {
    clearCloseTimer();
    updatePosition();
    setQrOpen(true);
  }, [clearCloseTimer, updatePosition]);

  const scheduleClose = useCallback(() => {
    if (pinned) return;
    clearCloseTimer();
    closeTimerRef.current = window.setTimeout(() => {
      setQrOpen(false);
    }, 150);
  }, [clearCloseTimer, pinned]);

  useEffect(() => {
    if (!qrOpen) return;
    const onResizeOrScroll = () => updatePosition();
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setPinned(false);
        setQrOpen(false);
      }
    };
    const onPointerDown = (e: MouseEvent) => {
      const target = e.target as Node | null;
      if (!target) return;
      if (triggerRef.current?.contains(target) || popoverRef.current?.contains(target)) return;
      setPinned(false);
      setQrOpen(false);
    };
    window.addEventListener('resize', onResizeOrScroll);
    window.addEventListener('scroll', onResizeOrScroll, true);
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('mousedown', onPointerDown);
    return () => {
      window.removeEventListener('resize', onResizeOrScroll);
      window.removeEventListener('scroll', onResizeOrScroll, true);
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('mousedown', onPointerDown);
    };
  }, [qrOpen, updatePosition]);

  useEffect(() => () => clearCloseTimer(), [clearCloseTimer]);

  return (
    <div className={`brand-sig ${variant === 'modal' ? 'brand-sig-modal' : 'brand-sig-footer'}`}>
      <div className="brand-sig-copy">
        <span>由</span>
        <span className="brand-sig-name">「黄凯文AI落地」</span>
        <span>免费开源</span>
        <span className="brand-sig-dot" aria-hidden="true">·</span>
        <span>专注企业 AI 落地</span>
      </div>

      <div className="brand-sig-links">
        <a
          href={AUTHOR_GITHUB_URL}
          target="_blank"
          rel="noreferrer"
          className="brand-sig-pill"
          title="访问 GitHub 开源仓库"
        >
          <GitHubGlyph size={13} />
          <span>GitHub</span>
        </a>

        <button
          ref={triggerRef}
          type="button"
          className={`brand-sig-pill brand-sig-wechat ${qrOpen ? 'active' : ''}`}
          aria-expanded={qrOpen}
          aria-haspopup="dialog"
          title="悬停或点击查看「黄凯文AI落地」微信公众号二维码"
          onMouseEnter={openQr}
          onMouseLeave={scheduleClose}
          onFocus={openQr}
          onBlur={scheduleClose}
          onClick={() => {
            if (qrOpen && pinned) {
              setPinned(false);
              setQrOpen(false);
            } else {
              setPinned(true);
              openQr();
            }
          }}
        >
          <WeChatGlyph size={14} />
          <span>微信公众号</span>
        </button>
      </div>

      {qrOpen &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            ref={popoverRef}
            className={`brand-qr-popover ${pos.placement === 'top' ? 'from-top' : 'from-bottom'}`}
            style={{ top: pos.top, left: pos.left }}
            role="dialog"
            aria-label="黄凯文AI落地微信公众号二维码"
            onMouseEnter={clearCloseTimer}
            onMouseLeave={scheduleClose}
          >
            <div className="brand-qr-frame">
              <img
                src={wechatQrImg}
                alt="黄凯文AI落地 微信公众号二维码"
                width={176}
                height={176}
              />
            </div>
            <div className="brand-qr-title">黄凯文AI落地</div>
            <div className="brand-qr-sub">微信扫码关注 · 专注企业 AI 落地</div>
          </div>,
          document.body
        )}
    </div>
  );
}

interface AboutModalProps {
  open: boolean;
  onClose: () => void;
}

export function AboutModal({ open, onClose }: AboutModalProps) {
  const desktopBridge = getDesktopBridge();

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div
      className="modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="关于 data-mask"
      onClick={onClose}
    >
      <div className="modal-panel" onClick={(e) => e.stopPropagation()}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
          <div style={{ display: 'inline-flex', alignItems: 'center', gap: 9 }}>
            <BrandIcon size={20} />
            <strong style={{ fontSize: 15.5 }}>关于 data-mask</strong>
            <span className="mono" style={{ fontSize: 11, color: 'var(--text-3)' }}>
              {desktopBridge ? `v0.9.3 · 桌面端 v${desktopBridge.shellVersion}` : 'v0.9.3'}
            </span>
          </div>
          <button type="button" className="icon-btn" aria-label="关闭" onClick={onClose}>
            <X size={16} />
          </button>
        </div>

        <p className="panel-card-desc" style={{ margin: 0 }}>
          纯本地零上传的职场文档脱敏与大模型结果一键还原工作台。所有文档解析、实体识别、加密字典与还原均在本机完成，支持断网验真。
        </p>
        <p className="panel-card-desc" style={{ margin: 0, fontSize: 12.5, color: 'var(--text-3)' }}>
          隐私与统计说明：在线网页版仅做匿名访问与脱敏 / 还原 / 导出次数统计（绝不采集文档内容、敏感词与文件名）；macOS 离线客户端与本地源码运行均为物理 0 外连、0 统计。
        </p>

        <div className="about-brand-card">
          <BrandSignature variant="modal" />
        </div>

        <div className="about-section-title">开源模型与核心组件致谢</div>
        <p className="panel-card-desc" style={{ margin: 0, fontSize: 12.5 }}>
          本地文档解析与离线中文 AI 能力基于以下开源模型与基础组件构建，均遵循各自开源协议：
        </p>

        <div className="attribution-list">
          {OPEN_SOURCE_ATTRIBUTIONS.map((item) => (
            <div key={item.name} className="attribution-item">
              <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
                <a href={item.url} target="_blank" rel="noreferrer" style={{ fontWeight: 600 }}>
                  {item.name}
                </a>
                <span className="mono" style={{ fontSize: 11, color: 'var(--text-3)' }}>
                  {item.license}
                </span>
              </div>
              <div style={{ color: 'var(--text-2)' }}>
                {item.role}
                {item.upstreamUrl && item.upstreamName && (
                  <>
                    {' · 上游：'}
                    <a href={item.upstreamUrl} target="_blank" rel="noreferrer">
                      {item.upstreamName}
                    </a>
                  </>
                )}
              </div>
              {item.note && <div style={{ color: 'var(--text-3)', lineHeight: 1.45 }}>{item.note}</div>}
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
