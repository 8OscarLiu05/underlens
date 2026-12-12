import { createPortal } from 'react-dom';
import { useDialog } from './useDialog';

interface ConfirmDialogProps {
  open: boolean;
  title: string;
  description: string;
  confirmText?: string;
  cancelText?: string;
  danger?: boolean;
  busy?: boolean;
  onConfirm: () => void | Promise<void>;
  onCancel: () => void;
}

/** 统一确认浮层：方纸承字、圆钮落槌，替代浏览器原生白灰 confirm 弹窗 */
export function ConfirmDialog({
  open,
  title,
  description,
  confirmText = '确认',
  cancelText = '取消',
  danger = false,
  busy = false,
  onConfirm,
  onCancel,
}: ConfirmDialogProps) {
  if (!open) return null;
  return (
    <ConfirmDialogBody
      title={title}
      description={description}
      confirmText={confirmText}
      cancelText={cancelText}
      danger={danger}
      busy={busy}
      onConfirm={onConfirm}
      onCancel={onCancel}
    />
  );
}

function ConfirmDialogBody({
  title,
  description,
  confirmText,
  cancelText,
  danger,
  busy,
  onConfirm,
  onCancel,
}: Omit<ConfirmDialogProps, 'open'>) {
  const panelRef = useDialog(onCancel);

  return createPortal(
    <div
      className="confirm-overlay"
      onClick={(e) => {
        if (e.target === e.currentTarget && !busy) onCancel();
      }}
    >
      <div
        ref={panelRef}
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="confirm-dialog-title"
        aria-describedby="confirm-dialog-desc"
        tabIndex={-1}
        className="confirm-box"
        data-danger={danger || undefined}
      >
        <h2 id="confirm-dialog-title" className="t-section">
          {title}
        </h2>
        <p id="confirm-dialog-desc" className="mt-3 text-body leading-[1.75] text-[var(--ink-2)]">
          {description}
        </p>
        <div className="mt-7 flex items-center justify-end gap-3">
          <button type="button" disabled={busy} onClick={onCancel} className="btn">
            {cancelText}
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={onConfirm}
            className={`btn ${danger ? 'btn-alarm' : 'btn-solid'}`}
          >
            {busy ? '处理中…' : confirmText}
          </button>
        </div>
      </div>
    </div>,
    document.body
  );
}
