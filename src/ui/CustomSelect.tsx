import { useEffect, useRef, useState } from 'react';
import { Check, ChevronDown, Plus } from 'lucide-react';

export interface SelectOption {
  value: string;
  label: string;
  meta?: string;
  colorDot?: string;
}

interface CustomSelectProps {
  value: string;
  options: SelectOption[];
  onChange: (value: string) => void;
  ariaLabel: string;
  minWidth?: number;
  maxWidth?: number;
  size?: 'md' | 'sm';
  placement?: 'auto' | 'up' | 'down';
  footerAction?: {
    label: string;
    onClick: () => void;
  };
}

/**
 * Custom Matte Titanium dropdown control — completely replaces native browser <select>
 * with keyboard navigation, click-outside dismissal, automatic viewport dropup, and crisp L1 detent layering.
 */
export function CustomSelect({
  value,
  options,
  onChange,
  ariaLabel,
  minWidth = 110,
  maxWidth = 240,
  size = 'md',
  placement = 'auto',
  footerAction,
}: CustomSelectProps) {
  const [open, setOpen] = useState(false);
  const [dropUp, setDropUp] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);

  const selected = options.find((o) => o.value === value) || options[0];

  const handleToggle = () => {
    setOpen((prev) => {
      const next = !prev;
      if (next) {
        if (placement === 'up') {
          setDropUp(true);
        } else if (placement === 'down') {
          setDropUp(false);
        } else if (rootRef.current) {
          const rect = rootRef.current.getBoundingClientRect();
          const spaceBelow = window.innerHeight - rect.bottom;
          const spaceAbove = rect.top;
          setDropUp(spaceBelow < 240 && spaceAbove > spaceBelow);
        }
      }
      return next;
    });
  };

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (e: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [open]);

  return (
    <div
      ref={rootRef}
      className={`csel ${size === 'sm' ? 'csel-sm' : ''} ${open ? 'open' : ''}`}
      style={{ minWidth, maxWidth }}
    >
      <button
        type="button"
        className="csel-trigger"
        aria-label={ariaLabel}
        aria-haspopup="listbox"
        aria-expanded={open}
        onClick={handleToggle}
      >
        <span className="csel-value">
          {selected?.colorDot && (
            <span className="csel-dot" style={{ background: selected.colorDot }} />
          )}
          <span className="csel-label">{selected?.label || '请选择'}</span>
        </span>
        <ChevronDown size={14} className="csel-chevron" />
      </button>

      {open && (
        <div className={`csel-menu ${dropUp ? 'dropup' : ''}`} role="listbox" aria-label={ariaLabel}>
          <div className="csel-list">
            {options.map((opt) => {
              const active = opt.value === value;
              return (
                <button
                  key={opt.value}
                  type="button"
                  role="option"
                  aria-selected={active}
                  className={`csel-opt ${active ? 'active' : ''}`}
                  onClick={() => {
                    onChange(opt.value);
                    setOpen(false);
                  }}
                >
                  <span className="csel-opt-main">
                    {opt.colorDot && (
                      <span className="csel-dot" style={{ background: opt.colorDot }} />
                    )}
                    <span className="csel-opt-label">{opt.label}</span>
                  </span>
                  <span className="csel-opt-right">
                    {opt.meta && <span className="csel-opt-meta mono">{opt.meta}</span>}
                    {active && <Check size={13} color="var(--accent)" />}
                  </span>
                </button>
              );
            })}
          </div>

          {footerAction && (
            <div className="csel-footer">
              <button
                type="button"
                className="csel-footer-btn"
                onClick={() => {
                  setOpen(false);
                  footerAction.onClick();
                }}
              >
                <Plus size={13} />
                <span>{footerAction.label}</span>
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
