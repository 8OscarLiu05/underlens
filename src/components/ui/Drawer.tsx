import type { ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { X } from 'lucide-react';
import { useDialog } from './useDialog';

interface DrawerProps {
  title: ReactNode;
  /** 标题下的一句说明 */
  note?: ReactNode;
  /** 标题右侧的操作 */
  actions?: ReactNode;
  /** 纸的宽度 */
  width?: number;
  label: string;
  onClose: () => void;
  /** 通常是一个 .drawer-body，需要底栏时再加 .drawer-foot */
  children: ReactNode;
}

/** 从右侧抽出的一张纸：所有编辑与详情都在这里进行 */
export function Drawer({
  title,
  note,
  actions,
  width = 860,
  label,
  onClose,
  children,
}: DrawerProps) {
  const panelRef = useDialog(onClose);

  // 挂到 body 上，避免被祖先的动画或裁剪困住
  return createPortal(
    <div
      className="overlay"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-label={label}
        tabIndex={-1}
        className="drawer"
        style={{ width: `min(calc(100% - 48 * var(--u)), calc(${width} * var(--u)))` }}
      >
        <div className="drawer-head">
          <div className="min-w-0">
            <h2 className="t-section">{title}</h2>
            {note && <p className="mt-1 text-note text-[var(--ink-2)]">{note}</p>}
          </div>
          <div className="flex shrink-0 items-center gap-3">
            {actions}
            <button type="button" onClick={onClose} aria-label="关闭" className="btn btn-icon">
              <X className="size-4.5" strokeWidth={1.9} />
            </button>
          </div>
        </div>
        {children}
      </div>
    </div>,
    document.body
  );
}
