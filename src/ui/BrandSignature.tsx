import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { ExternalLink, X } from 'lucide-react';
import wechatQrImg from '../assets/wechat-qr.jpg';
import xiaohongshuQrImg from '../assets/xiaohongshu-qr.jpg';
import { OPEN_SOURCE_ATTRIBUTIONS } from '../core/attributions';
import { getDesktopBridge } from '../core/desktopBridge';
import { BrandIcon } from './BrandIcon';

export const AUTHOR_GITHUB_URL = 'https://github.com/hyckevin/data-mask';
export const AUTHOR_XHS_URL = 'https://www.xiaohongshu.com/user/profile/57ff17015e87e72e7114f265';
export const AUTHOR_XHS_ID = '647645317';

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

function XiaohongshuGlyph({ size = 14 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M4.5 5.25A2.25 2.25 0 0 1 6.75 3H18.5a1 1 0 0 1 1 1v15.5a1 1 0 0 1-1 1H6.75A2.25 2.25 0 0 1 4.5 18.25V5.25Z" />
      <path d="M4.5 17.25A2.25 2.25 0 0 1 6.75 15H19.5" />
      <path d="M9.5 3v6.5l2.25-1.45L14 9.5V3" fill="currentColor" stroke="none" />
    </svg>
  );
}

interface QrPillButtonProps {
  id: 'wechat' | 'xhs';
  activeId: 'wechat' | 'xhs' | null;
  pinnedId: 'wechat' | 'xhs' | null;
  onRequestOpen: (id: 'wechat' | 'xhs', pin?: boolean) => void;
  onScheduleClose: (id: 'wechat' | 'xhs') => void;
  onCancelClose: () => void;
  onForceClose: () => void;
  label: string;
  title: string;
  pillClassName: string;
  icon: ReactNode;
  qrSrc: string;
  qrAlt: string;
  cardTitle: string;
  cardSubtitle: string;
  profileUrl?: string;
  profileLabel?: string;
}

function QrPillButton({
  id,
  activeId,
  pinnedId,
  onRequestOpen,
  onScheduleClose,
  onCancelClose,
  onForceClose,
  label,
  title,
  pillClassName,
  icon,
  qrSrc,
  qrAlt,
  cardTitle,
  cardSubtitle,
  profileUrl,
  profileLabel,
}: QrPillButtonProps) {
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const popoverRef = useRef<HTMLDivElement | null>(null);
  const qrOpen = activeId === id;
  const isPinned = pinnedId === id;
  const [pos, setPos] = useState<{ top?: number; bottom?: number; left: number; placement: 'top' | 'bottom' }>({
    bottom: 0,
    left: 0,
    placement: 'top',
  });

  const updatePosition = useCallback(() => {
    const el = triggerRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const cardWidth = 216;
    const estHeight = profileUrl ? 312 : 272;
    const gap = 10;
    const spaceAbove = rect.top;
    const placement: 'top' | 'bottom' = spaceAbove >= estHeight + gap + 8 ? 'top' : 'bottom';
    const idealLeft = rect.left + rect.width / 2 - cardWidth / 2;
    const left = Math.max(12, Math.min(window.innerWidth - cardWidth - 12, idealLeft));
    if (placement === 'top') {
      setPos({ bottom: window.innerHeight - rect.top + gap, left, placement });
    } else {
      setPos({ top: rect.bottom + gap, left, placement });
    }
  }, [profileUrl]);

  useEffect(() => {
    if (!qrOpen) return;
    updatePosition();
    const onResizeOrScroll = () => updatePosition();
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onForceClose();
    };
    const onPointerDown = (e: MouseEvent) => {
      const target = e.target as Node | null;
      if (!target) return;
      if (triggerRef.current?.contains(target) || popoverRef.current?.contains(target)) return;
      onForceClose();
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
  }, [qrOpen, updatePosition, onForceClose]);

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        className={`brand-sig-pill ${pillClassName} ${qrOpen ? 'active' : ''}`}
        aria-expanded={qrOpen}
        aria-haspopup="dialog"
        title={title}
        onMouseEnter={() => {
          updatePosition();
          onRequestOpen(id, false);
        }}
        onMouseLeave={() => onScheduleClose(id)}
        onFocus={() => {
          updatePosition();
          onRequestOpen(id, false);
        }}
        onBlur={() => onScheduleClose(id)}
        onClick={() => {
          if (qrOpen && isPinned) {
            onForceClose();
          } else {
            updatePosition();
            onRequestOpen(id, true);
          }
        }}
      >
        {icon}
        <span>{label}</span>
      </button>

      {qrOpen &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            ref={popoverRef}
            className={`brand-qr-popover ${pos.placement === 'top' ? 'from-top' : 'from-bottom'}`}
            style={
              pos.placement === 'top'
                ? { bottom: pos.bottom, left: pos.left }
                : { top: pos.top, left: pos.left }
            }
            role="dialog"
            aria-label={qrAlt}
            onMouseEnter={onCancelClose}
            onMouseLeave={() => onScheduleClose(id)}
          >
            <div className="brand-qr-frame">
              <img src={qrSrc} alt={qrAlt} width={176} height={176} />
            </div>
            <div className="brand-qr-title">{cardTitle}</div>
            <div className="brand-qr-sub">{cardSubtitle}</div>
            {profileUrl && (
              <a
                href={profileUrl}
                target="_blank"
                rel="noreferrer"
                className="brand-qr-link"
              >
                <span>{profileLabel || '打开主页'}</span>
                <ExternalLink size={11} />
              </a>
            )}
          </div>,
          document.body
        )}
    </>
  );
}

interface BrandSignatureProps {
  variant?: 'footer' | 'modal';
}

export function BrandSignature({ variant = 'footer' }: BrandSignatureProps) {
  const [activeId, setActiveId] = useState<'wechat' | 'xhs' | null>(null);
  const [pinnedId, setPinnedId] = useState<'wechat' | 'xhs' | null>(null);
  const closeTimerRef = useRef<number | null>(null);

  const cancelClose = useCallback(() => {
    if (closeTimerRef.current !== null) {
      window.clearTimeout(closeTimerRef.current);
      closeTimerRef.current = null;
    }
  }, []);

  const requestOpen = useCallback(
    (id: 'wechat' | 'xhs', pin = false) => {
      cancelClose();
      setActiveId(id);
      if (pin) {
        setPinnedId(id);
      } else if (pinnedId && pinnedId !== id) {
        setPinnedId(null);
      }
    },
    [cancelClose, pinnedId]
  );

  const scheduleClose = useCallback(
    (id: 'wechat' | 'xhs') => {
      if (pinnedId === id) return;
      cancelClose();
      closeTimerRef.current = window.setTimeout(() => {
        setActiveId((cur) => (cur === id ? null : cur));
      }, 150);
    },
    [cancelClose, pinnedId]
  );

  const forceClose = useCallback(() => {
    cancelClose();
    setPinnedId(null);
    setActiveId(null);
  }, [cancelClose]);

  useEffect(() => () => cancelClose(), [cancelClose]);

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

        <QrPillButton
          id="wechat"
          activeId={activeId}
          pinnedId={pinnedId}
          onRequestOpen={requestOpen}
          onScheduleClose={scheduleClose}
          onCancelClose={cancelClose}
          onForceClose={forceClose}
          label="微信公众号"
          title="悬停或点击查看「黄凯文AI落地」微信公众号二维码"
          pillClassName="brand-sig-wechat"
          icon={<WeChatGlyph size={14} />}
          qrSrc={wechatQrImg}
          qrAlt="黄凯文AI落地 微信公众号二维码"
          cardTitle="黄凯文AI落地"
          cardSubtitle="微信扫码关注 · 专注企业 AI 落地"
        />

        <QrPillButton
          id="xhs"
          activeId={activeId}
          pinnedId={pinnedId}
          onRequestOpen={requestOpen}
          onScheduleClose={scheduleClose}
          onCancelClose={cancelClose}
          onForceClose={forceClose}
          label="小红书"
          title="悬停或点击查看「黄凯文AI落地」小红书主页二维码"
          pillClassName="brand-sig-xhs"
          icon={<XiaohongshuGlyph size={13.5} />}
          qrSrc={xiaohongshuQrImg}
          qrAlt="黄凯文AI落地 小红书二维码"
          cardTitle="黄凯文AI落地"
          cardSubtitle={`小红书扫码关注 · ID ${AUTHOR_XHS_ID}`}
          profileUrl={AUTHOR_XHS_URL}
          profileLabel="打开小红书主页"
        />
      </div>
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
              {desktopBridge ? `v0.9.4 · 桌面端 v${desktopBridge.shellVersion}` : 'v0.9.4'}
            </span>
          </div>
          <button type="button" className="icon-btn" aria-label="关闭" onClick={onClose}>
            <X size={16} />
          </button>
        </div>

        <p className="panel-card-desc" style={{ margin: 0 }}>
          纯本地零上传的职场文档脱敏与大模型结果一键还原工作台。所有文档解析、实体识别、加密字典与还原均在本机完成，支持断网验真。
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
