import { useState, type MouseEvent, type ReactNode } from 'react';
import { ArrowUpRight } from 'lucide-react';
import { openOnDesktop, watchOpened } from '@/services/openPage';
import { isTauriRuntime } from '@/services/repository';
import { useCopyText } from './useCopyText';

interface LinkOutProps {
  href: string;
  children: ReactNode;
}

/** 通往外部网页的链接。新页面没弹出来时不装作没事，把网址和别的打开办法亮出来 */
export function LinkOut({ href, children }: LinkOutProps) {
  const [stuck, setStuck] = useState(false);
  const { copy, label } = useCopyText();
  const desktop = isTauriRuntime();

  const handleClick = async (e: MouseEvent<HTMLAnchorElement>) => {
    // Ctrl、Shift 点击是在后台打开，本页本来就留在前面
    if (e.ctrlKey || e.metaKey || e.shiftKey) return;
    if (desktop) {
      e.preventDefault();
      setStuck(!(await openOnDesktop(href, '出处原文')));
      return;
    }
    setStuck(!(await watchOpened()));
  };

  return (
    <>
      <a
        href={href}
        target="_blank"
        rel="noreferrer"
        onClick={handleClick}
        className="link inline-flex items-center gap-0.5 text-ink"
      >
        {children}
        <ArrowUpRight className="size-4" strokeWidth={1.8} />
      </a>
      {stuck && (
        <span role="status" className="link-stuck rise">
          <span>没看到新页面？可能是被拦下了，用下面的网址也能打开：</span>
          <span className="link-stuck-url">{href}</span>
          <span className="flex flex-wrap gap-x-5 gap-y-1">
            <button type="button" className="link" onClick={() => copy(href)}>
              {label('复制网址')}
            </button>
            {!desktop && (
              <a href={href} rel="noreferrer" className="link">
                在本页打开
              </a>
            )}
            <button type="button" className="link" onClick={() => setStuck(false)}>
              知道了
            </button>
          </span>
        </span>
      )}
    </>
  );
}
