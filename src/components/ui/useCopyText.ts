import { useEffect, useRef, useState } from 'react';

/** 手机用局域网地址打开时不是 https，浏览器不提供剪贴板接口，退回到老办法 */
function copyBySelection(text: string): boolean {
  const before = document.activeElement as HTMLElement | null;
  const box = document.createElement('textarea');
  box.value = text;
  box.style.position = 'fixed';
  box.style.opacity = '0';
  document.body.append(box);
  box.select();
  const ok = document.execCommand('copy');
  box.remove();
  before?.focus?.({ preventScroll: true });
  return ok;
}

/** 复制并短暂显示结果；浏览器不给剪贴板权限时如实提示 */
export function useCopyText() {
  const [state, setState] = useState<'idle' | 'done' | 'failed'>('idle');
  const timer = useRef(0);
  useEffect(() => () => window.clearTimeout(timer.current), []);

  const copy = async (text: string) => {
    const ok = navigator.clipboard
      ? await navigator.clipboard.writeText(text).then(() => true, () => false)
      : copyBySelection(text);
    setState(ok ? 'done' : 'failed');
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setState('idle'), 2200);
  };

  return { copy, label: (idle: string) => (state === 'done' ? '已复制' : state === 'failed' ? '没能复制，请手动选取' : idle) };
}
