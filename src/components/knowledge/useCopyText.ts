import { useEffect, useRef, useState } from 'react';

/** 复制并短暂显示结果；浏览器不给剪贴板权限时如实提示 */
export function useCopyText() {
  const [state, setState] = useState<'idle' | 'done' | 'failed'>('idle');
  const timer = useRef(0);
  useEffect(() => () => window.clearTimeout(timer.current), []);

  const copy = async (text: string) => {
    const next = await navigator.clipboard.writeText(text).then(
      () => 'done' as const,
      () => 'failed' as const
    );
    setState(next);
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setState('idle'), 2200);
  };

  return { copy, label: (idle: string) => (state === 'done' ? '已复制' : state === 'failed' ? '没能复制，请手动选取' : idle) };
}
