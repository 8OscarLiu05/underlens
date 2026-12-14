import { useEffect, useState } from 'react';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { isTauriRuntime } from '@/services/repository';

/**
 * 桌面端融合式自绘窗口控制按钮（最小化 / 最大化还原 / 关闭）。
 * 仅在 Tauri 桌面运行时显示，遵循「圆的可按，方的是纸」视觉语言。
 */
export function WindowControls() {
  const isTauri = isTauriRuntime();
  const [maximized, setMaximized] = useState(false);

  useEffect(() => {
    if (!isTauri) return;
    let active = true;
    const win = getCurrentWindow();

    const syncMaximized = () => {
      win
        .isMaximized()
        .then((val) => {
          if (active) setMaximized(val);
        })
        .catch(() => {});
    };

    syncMaximized();
    let unlisten: (() => void) | undefined;
    win
      .onResized(() => {
        syncMaximized();
      })
      .then((fn) => {
        if (active) unlisten = fn;
        else fn();
      })
      .catch(() => {});

    return () => {
      active = false;
      unlisten?.();
    };
  }, [isTauri]);

  if (!isTauri) return null;

  const handleMinimize = () => {
    getCurrentWindow().minimize().catch(() => {});
  };

  const handleToggleMaximize = () => {
    getCurrentWindow().toggleMaximize().catch(() => {});
  };

  const handleClose = () => {
    getCurrentWindow().close().catch(() => {});
  };

  return (
    <div className="win-controls pointer-events-auto" role="group" aria-label="窗口控制">
      <button
        type="button"
        onClick={handleMinimize}
        title="最小化"
        aria-label="最小化窗口"
        className="win-btn"
      >
        <svg viewBox="0 0 12 12" aria-hidden="true">
          <path d="M2 6h8" />
        </svg>
      </button>
      <button
        type="button"
        onClick={handleToggleMaximize}
        title={maximized ? '向下还原' : '最大化'}
        aria-label={maximized ? '还原窗口' : '最大化窗口'}
        className="win-btn"
      >
        {maximized ? (
          <svg viewBox="0 0 12 12" aria-hidden="true">
            <rect x="2.2" y="3.8" width="6" height="6" rx="0.8" />
            <path d="M4.2 3.8V2.6a0.8 0.8 0 0 1 0.8-0.8h4.4a0.8 0.8 0 0 1 0.8 0.8V7a0.8 0.8 0 0 1-0.8 0.8H8.2" />
          </svg>
        ) : (
          <svg viewBox="0 0 12 12" aria-hidden="true">
            <rect x="2.2" y="2.2" width="7.6" height="7.6" rx="0.9" />
          </svg>
        )}
      </button>
      <button
        type="button"
        onClick={handleClose}
        title="关闭"
        aria-label="关闭窗口"
        className="win-btn win-btn-close"
      >
        <svg viewBox="0 0 12 12" aria-hidden="true">
          <path d="M2.6 2.6l6.8 6.8M9.4 2.6l-6.8 6.8" />
        </svg>
      </button>
    </div>
  );
}
