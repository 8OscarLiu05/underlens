import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { AiRemoteModel } from '@/core/types';

interface ModelComboBoxProps {
  value: string;
  onChange: (value: string) => void;
  models: AiRemoteModel[];
  placeholder?: string;
  /** 看报告模型优先将常见多模态模型排在前面（仍展示全部模型） */
  preferVision?: boolean;
  /** 弹出面板与触发器的水平对齐方式（右列建议用 right，向左延展避免右侧截断） */
  menuAlign?: 'left' | 'right';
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
const MENU_MAX_H = 340;
const MIN_OPEN_SPACE = 220;

const VISION_HINT_RE =
  /(?:vl|vision|4o|4\.1|gpt-5|gemini|claude-(?:3|4|sonnet|opus|haiku)|qvq|glm-4(?:\.\d)?v|internvl|pixtral|omni|multimodal)/i;

/**
 * 纸面可搜索模型选择框：
 * 支持直接手输精确 Model ID，也能在拉取 /models 后展开象牙纸面浮层按关键字搜索点选。
 */
export function ModelComboBox({
  value,
  onChange,
  models,
  placeholder,
  preferVision = false,
  menuAlign = 'left',
  'aria-label': ariaLabel,
}: ModelComboBoxProps) {
  const [open, setOpen] = useState(false);
  const [filter, setFilter] = useState('');
  const [activeIndex, setActiveIndex] = useState(0);
  const [pos, setPos] = useState<MenuPosition | null>(null);

  const anchorRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const searchRef = useRef<HTMLInputElement | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);
  const optionRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const listboxId = useId();

  const orderedModels = useMemo(() => {
    if (!preferVision) return models;
    return [...models].sort((a, b) => {
      const av = VISION_HINT_RE.test(a.id) ? 0 : 1;
      const bv = VISION_HINT_RE.test(b.id) ? 0 : 1;
      if (av !== bv) return av - bv;
      return a.id.toLowerCase().localeCompare(b.id.toLowerCase());
    });
  }, [models, preferVision]);

  const filteredModels = useMemo(() => {
    const q = filter.trim().toLowerCase();
    if (!q) return orderedModels;
    return orderedModels.filter(
      (m) =>
        m.id.toLowerCase().includes(q) ||
        (m.ownedBy ? m.ownedBy.toLowerCase().includes(q) : false)
    );
  }, [orderedModels, filter]);

  // 仅当网关返回多个不同 ownedBy（有区分价值）时才展示右侧归属列，避免中转站重复刷屏挤占模型 ID 宽度
  const showOwnedBy = useMemo(() => {
    const owners = new Set(
      models.map((m) => (m.ownedBy || '').trim().toLowerCase()).filter(Boolean)
    );
    return owners.size > 1;
  }, [models]);

  const computePosition = () => {
    const anchor = anchorRef.current;
    if (!anchor) return;
    const rect = anchor.getBoundingClientRect();
    const vw = window.innerWidth;
    const vh = window.innerHeight;

    if (rect.bottom < 0 || rect.top > vh || rect.right < 0 || rect.left > vw) {
      setOpen(false);
      return;
    }

    const spaceBelow = Math.max(0, vh - rect.bottom - VIEWPORT_PAD - MENU_GAP);
    const spaceAbove = Math.max(0, rect.top - VIEWPORT_PAD - MENU_GAP);
    const openUp = spaceBelow < MIN_OPEN_SPACE && spaceAbove > spaceBelow;
    const availableHeight = openUp ? spaceAbove : spaceBelow;
    const maxHeight = Math.max(140, Math.min(MENU_MAX_H, availableHeight));

    const minWidth = Math.min(Math.max(rect.width, 360), vw - VIEWPORT_PAD * 2);

    if (menuAlign === 'right') {
      const rightOffset = Math.max(VIEWPORT_PAD, vw - rect.right);
      const maxWidth = Math.max(minWidth, Math.min(520, vw - rightOffset - VIEWPORT_PAD));
      setPos({
        ...(openUp ? { bottom: vh - rect.top + MENU_GAP } : { top: rect.bottom + MENU_GAP }),
        right: rightOffset,
        minWidth,
        maxWidth,
        maxHeight,
        placement: openUp ? 'top' : 'bottom',
      });
    } else {
      const leftOffset = Math.min(
        Math.max(VIEWPORT_PAD, rect.left),
        Math.max(VIEWPORT_PAD, vw - minWidth - VIEWPORT_PAD)
      );
      const maxWidth = Math.max(minWidth, Math.min(520, vw - leftOffset - VIEWPORT_PAD));
      setPos({
        ...(openUp ? { bottom: vh - rect.top + MENU_GAP } : { top: rect.bottom + MENU_GAP }),
        left: leftOffset,
        minWidth,
        maxWidth,
        maxHeight,
        placement: openUp ? 'top' : 'bottom',
      });
    }
  };

  useLayoutEffect(() => {
    if (!open) return;
    computePosition();
  }, [open, filteredModels.length, menuAlign]);

  useEffect(() => {
    if (!open) return;
    const idx = filteredModels.findIndex((m) => m.id === value);
    setActiveIndex(idx >= 0 ? idx : filteredModels.length > 0 ? 0 : -1);
  }, [open, filter, filteredModels.length]);

  useEffect(() => {
    if (!open || activeIndex < 0) return;
    const el = optionRefs.current[activeIndex];
    if (el) el.scrollIntoView({ block: 'nearest' });
  }, [open, activeIndex]);

  useEffect(() => {
    if (models.length === 0 && open) {
      setOpen(false);
    }
  }, [models.length, open]);

  useEffect(() => {
    if (!open) return;

    const handlePointerDown = (e: MouseEvent) => {
      const target = e.target as Node;
      if (anchorRef.current?.contains(target) || menuRef.current?.contains(target)) {
        return;
      }
      setOpen(false);
    };

    const handleScrollOrResize = (e: Event) => {
      if (e.type === 'scroll' && menuRef.current?.contains(e.target as Node)) return;
      computePosition();
    };

    // 捕获阶段拦截 Esc，避免在 Drawer 内收起模型列表时误关抽屉
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopImmediatePropagation();
        setOpen(false);
        inputRef.current?.focus({ preventScroll: true });
        return;
      }
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        if (filteredModels.length === 0) return;
        e.preventDefault();
        e.stopImmediatePropagation();
        const dir = e.key === 'ArrowDown' ? 1 : -1;
        setActiveIndex((prev) => (prev + dir + filteredModels.length) % filteredModels.length);
        return;
      }
      if (e.key === 'Enter' && document.activeElement === searchRef.current) {
        const chosen = filteredModels[activeIndex];
        if (chosen) {
          e.preventDefault();
          e.stopImmediatePropagation();
          onChange(chosen.id);
          setOpen(false);
          inputRef.current?.focus({ preventScroll: true });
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
  }, [open, activeIndex, filteredModels, onChange]);

  const openMenu = (focusSearch: boolean) => {
    if (models.length === 0) return;
    setFilter('');
    setOpen(true);
    if (focusSearch) {
      requestAnimationFrame(() => searchRef.current?.focus({ preventScroll: true }));
    }
  };

  const handleSelect = (id: string) => {
    onChange(id);
    setOpen(false);
    inputRef.current?.focus({ preventScroll: true });
  };

  return (
    <>
      <div ref={anchorRef} className="relative flex items-center">
        <input
          ref={inputRef}
          type="text"
          role="combobox"
          aria-expanded={open}
          aria-controls={open ? listboxId : undefined}
          aria-label={ariaLabel}
          value={value}
          title={value || undefined}
          onChange={(e) => {
            onChange(e.target.value);
            if (open) setFilter(e.target.value);
          }}
          onKeyDown={(e) => {
            if (e.key === 'ArrowDown' && !open && models.length > 0) {
              e.preventDefault();
              openMenu(true);
            }
          }}
          placeholder={placeholder}
          className={`inp ${models.length > 0 ? 'pr-9' : ''}`}
        />
        {models.length > 0 && (
          <button
            type="button"
            aria-label={open ? '收起已拉取模型列表' : '从已拉取模型中选择'}
            aria-expanded={open}
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => (open ? setOpen(false) : openMenu(true))}
            className="model-combo-toggle"
          >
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
        )}
      </div>

      {open &&
        pos &&
        createPortal(
          <div
            ref={menuRef}
            id={listboxId}
            role="listbox"
            aria-label={ariaLabel}
            data-placement={pos.placement}
            className="select-menu model-combo-menu"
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
            <div className="model-combo-search-wrap">
              <input
                ref={searchRef}
                type="text"
                value={filter}
                onChange={(e) => setFilter(e.target.value)}
                placeholder={`筛选模型（共 ${models.length} 个）`}
                className="model-combo-search"
              />
            </div>
            <div className="model-combo-list">
              {filteredModels.length === 0 ? (
                <div className="px-[calc(15*var(--u))] py-[calc(12*var(--u))] text-note text-[var(--ink-2)]">
                  没找到匹配的模型，可直接关闭后手动填写
                </div>
              ) : (
                filteredModels.map((model, idx) => {
                  const selected = model.id === value;
                  const active = idx === activeIndex;
                  return (
                    <button
                      key={model.id}
                      ref={(el) => {
                        optionRefs.current[idx] = el;
                      }}
                      type="button"
                      role="option"
                      aria-selected={selected}
                      data-active={active || undefined}
                      onMouseEnter={() => setActiveIndex(idx)}
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={() => handleSelect(model.id)}
                      className="select-opt"
                    >
                      <span
                        aria-hidden="true"
                        className={selected ? 'select-mark is-on' : 'select-mark'}
                      />
                      <span className="select-opt-label font-mono text-note" title={model.id}>
                        {model.id}
                      </span>
                      {showOwnedBy && model.ownedBy && (
                        <span
                          className="select-opt-hint max-w-[calc(96*var(--u))] truncate"
                          title={model.ownedBy}
                        >
                          {model.ownedBy}
                        </span>
                      )}
                    </button>
                  );
                })
              )}
            </div>
          </div>,
          document.body
        )}
    </>
  );
}
