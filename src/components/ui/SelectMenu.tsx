import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';

export interface SelectOption {
  value: string;
  label: string;
  /** 选项右侧的辅助说明（如字段所属分类） */
  hint?: string;
  /** 空值占位项（如“待问”“未填”“不填”），视觉上略淡 */
  muted?: boolean;
  disabled?: boolean;
}

interface SelectMenuProps {
  value: string;
  options: SelectOption[];
  onChange: (value: string) => void;
  /** line：确认卡横线内（右对齐）；inp：表单与筛选栏（左对齐） */
  variant?: 'inp' | 'line';
  /** 弹出面板与触发器的水平对齐方式 */
  menuAlign?: 'left' | 'right';
  /** 允许面板按选项内容自动略宽于触发器 */
  fitContent?: boolean;
  placeholder?: string;
  disabled?: boolean;
  className?: string;
  'aria-label'?: string;
}

interface MenuPosition {
  top?: number;
  bottom?: number;
  left?: number;
  right?: number;
  minWidth: number;
  maxWidth: number;
  maxHeight: number;
  placement: 'bottom' | 'top';
}

const VIEWPORT_PAD = 12;
const MENU_GAP = 4;
const MENU_MAX_H = 320;
const MIN_OPEN_SPACE = 240;

/** 统一的纸面下拉菜单：替代原生 <select> 弹窗，遵循「圆的可按，方的是纸」 */
export function SelectMenu({
  value,
  options,
  onChange,
  variant = 'inp',
  menuAlign,
  fitContent = false,
  placeholder = '请选择',
  disabled = false,
  className = '',
  'aria-label': ariaLabel,
}: SelectMenuProps) {
  const [open, setOpen] = useState(false);
  const [activeIndex, setActiveIndex] = useState(-1);
  const [pos, setPos] = useState<MenuPosition | null>(null);

  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);
  const optionRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const listboxId = useId();

  const resolvedAlign = menuAlign ?? (variant === 'line' ? 'right' : 'left');
  const selectedIndex = options.findIndex((opt) => opt.value === value);
  const selectedOption = selectedIndex >= 0 ? options[selectedIndex] : undefined;
  const isEmpty = value === '' || Boolean(selectedOption?.muted);

  const computePosition = () => {
    const trigger = triggerRef.current;
    if (!trigger) return;
    // 确认卡横线内（variant="line"）对齐整条 .ln 横线，视觉严丝合缝
    const anchor =
      variant === 'line' ? trigger.closest('.ln') ?? trigger : trigger;
    const rect = anchor.getBoundingClientRect();
    const vw = window.innerWidth;
    const vh = window.innerHeight;

    // 触发器已滚出可视区域时收起菜单
    if (rect.bottom < 0 || rect.top > vh || rect.right < 0 || rect.left > vw) {
      setOpen(false);
      return;
    }

    const spaceBelow = Math.max(0, vh - rect.bottom - VIEWPORT_PAD - MENU_GAP);
    const spaceAbove = Math.max(0, rect.top - VIEWPORT_PAD - MENU_GAP);
    const openUp = spaceBelow < MIN_OPEN_SPACE && spaceAbove > spaceBelow;
    const availableHeight = openUp ? spaceAbove : spaceBelow;
    const maxHeight = Math.max(110, Math.min(MENU_MAX_H, availableHeight));

    const minFloor = variant === 'line' ? 148 : 168;
    const minWidth = Math.min(Math.max(rect.width, minFloor), vw - VIEWPORT_PAD * 2);

    if (resolvedAlign === 'right') {
      const rightOffset = Math.max(VIEWPORT_PAD, vw - rect.right);
      const maxWidth = Math.max(minWidth, Math.min(380, vw - rightOffset - VIEWPORT_PAD));
      setPos({
        ...(openUp
          ? { bottom: vh - rect.top + MENU_GAP }
          : { top: rect.bottom + MENU_GAP }),
        right: rightOffset,
        minWidth,
        maxWidth: fitContent ? maxWidth : Math.max(minWidth, Math.min(360, maxWidth)),
        maxHeight,
        placement: openUp ? 'top' : 'bottom',
      });
    } else {
      const leftOffset = Math.min(
        Math.max(VIEWPORT_PAD, rect.left),
        Math.max(VIEWPORT_PAD, vw - minWidth - VIEWPORT_PAD)
      );
      const maxWidth = Math.max(minWidth, Math.min(380, vw - leftOffset - VIEWPORT_PAD));
      setPos({
        ...(openUp
          ? { bottom: vh - rect.top + MENU_GAP }
          : { top: rect.bottom + MENU_GAP }),
        left: leftOffset,
        minWidth,
        maxWidth: fitContent ? maxWidth : Math.max(minWidth, Math.min(360, maxWidth)),
        maxHeight,
        placement: openUp ? 'top' : 'bottom',
      });
    }
  };

  useLayoutEffect(() => {
    if (!open) return;
    computePosition();
  }, [open, options.length, resolvedAlign, variant, fitContent]);

  useEffect(() => {
    if (!open) return;
    const initialIdx =
      selectedIndex >= 0 && !options[selectedIndex]?.disabled
        ? selectedIndex
        : options.findIndex((o) => !o.disabled);
    setActiveIndex(initialIdx);
  }, [open]);

  // 展开或键盘移动高亮时，让当前选项滚动进菜单可视区
  useEffect(() => {
    if (!open || activeIndex < 0) return;
    const el = optionRefs.current[activeIndex];
    if (el) {
      el.scrollIntoView({ block: 'nearest' });
    }
  }, [open, activeIndex]);

  useEffect(() => {
    if (!open) return;

    const handlePointerDown = (e: MouseEvent) => {
      const target = e.target as Node;
      const enclosingLabel = triggerRef.current?.closest('label');
      if (
        triggerRef.current?.contains(target) ||
        menuRef.current?.contains(target) ||
        enclosingLabel?.contains(target)
      ) {
        return;
      }
      setOpen(false);
    };

    const handleScrollOrResize = (e: Event) => {
      if (e.type === 'scroll' && menuRef.current?.contains(e.target as Node)) return;
      computePosition();
    };

    // 在捕获阶段拦截 Esc，避免打开在 Drawer 内时一并把抽屉关掉
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopImmediatePropagation();
        setOpen(false);
        triggerRef.current?.focus({ preventScroll: true });
        return;
      }

      if (e.key === 'Tab') {
        setOpen(false);
        return;
      }

      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        e.stopImmediatePropagation();
        const dir = e.key === 'ArrowDown' ? 1 : -1;
        setActiveIndex((prev) => {
          const total = options.length;
          if (total === 0) return -1;
          let next = prev;
          for (let step = 0; step < total; step++) {
            next = (next + dir + total) % total;
            if (!options[next]?.disabled) return next;
          }
          return prev;
        });
        return;
      }

      if (e.key === 'Home') {
        e.preventDefault();
        e.stopImmediatePropagation();
        const first = options.findIndex((o) => !o.disabled);
        if (first >= 0) setActiveIndex(first);
        return;
      }

      if (e.key === 'End') {
        e.preventDefault();
        e.stopImmediatePropagation();
        for (let i = options.length - 1; i >= 0; i--) {
          if (!options[i]?.disabled) {
            setActiveIndex(i);
            break;
          }
        }
        return;
      }

      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        e.stopImmediatePropagation();
        const chosen = options[activeIndex];
        if (chosen && !chosen.disabled) {
          onChange(chosen.value);
          setOpen(false);
          triggerRef.current?.focus({ preventScroll: true });
        }
      }
    };

    document.addEventListener('mousedown', handlePointerDown);
    window.addEventListener('resize', handleScrollOrResize);
    window.addEventListener('scroll', handleScrollOrResize, true);
    window.addEventListener('keydown', handleKeyDown, true);

    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      window.removeEventListener('resize', handleScrollOrResize);
      window.removeEventListener('scroll', handleScrollOrResize, true);
      window.removeEventListener('keydown', handleKeyDown, true);
    };
  }, [open, activeIndex, options, onChange]);

  const handleTriggerKeyDown = (e: React.KeyboardEvent<HTMLButtonElement>) => {
    if (disabled || open) return;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp' || e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      setOpen(true);
    }
  };

  const handleSelect = (opt: SelectOption) => {
    if (opt.disabled) return;
    onChange(opt.value);
    setOpen(false);
    triggerRef.current?.focus({ preventScroll: true });
  };

  const triggerClass =
    variant === 'line'
      ? `select-trigger select-trigger-line ${isEmpty ? 'is-empty' : ''} ${className}`
      : `inp select-trigger select-trigger-inp ${isEmpty ? 'is-empty' : ''} ${className}`;

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        role="combobox"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={open ? listboxId : undefined}
        aria-label={ariaLabel}
        disabled={disabled}
        onClick={() => !disabled && setOpen((v) => !v)}
        onKeyDown={handleTriggerKeyDown}
        className={triggerClass.trim()}
      >
        <span className="select-trigger-text">{selectedOption ? selectedOption.label : placeholder}</span>
        <svg
          aria-hidden="true"
          viewBox="0 0 12 8"
          className="select-caret"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.7"
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          <path d="m1.5 1.5 4.5 4.5 4.5-4.5" />
        </svg>
      </button>

      {open &&
        pos &&
        createPortal(
          <div
            ref={menuRef}
            id={listboxId}
            role="listbox"
            aria-label={ariaLabel}
            data-placement={pos.placement}
            className="select-menu"
            style={{
              top: pos.top,
              bottom: pos.bottom,
              left: pos.left,
              right: pos.right,
              minWidth: pos.minWidth,
              maxWidth: pos.maxWidth,
              maxHeight: pos.maxHeight,
            }}
          >
            {options.map((opt, idx) => {
              const selected = opt.value === value;
              const active = idx === activeIndex;
              return (
                <button
                  key={`${opt.value}-${idx}`}
                  ref={(el) => {
                    optionRefs.current[idx] = el;
                  }}
                  type="button"
                  role="option"
                  aria-selected={selected}
                  disabled={opt.disabled}
                  data-active={active || undefined}
                  data-muted={opt.muted || undefined}
                  onMouseEnter={() => !opt.disabled && setActiveIndex(idx)}
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => handleSelect(opt)}
                  className="select-opt"
                >
                  <span aria-hidden="true" className={selected ? 'select-mark is-on' : 'select-mark'} />
                  <span className="select-opt-label">{opt.label}</span>
                  {opt.hint && <span className="select-opt-hint">{opt.hint}</span>}
                </button>
              );
            })}
          </div>,
          document.body
        )}
    </>
  );
}
