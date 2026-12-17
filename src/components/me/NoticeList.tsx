import { useEffect, useState } from 'react';
import type { Notice } from '@/core/notices';

interface NoticeListProps {
  notices: Notice[];
  read: Set<string>;
  onRead: (ids: string[]) => void;
  onOpen: (section: 'records' | 'supplement' | 'reminders') => void;
}

const ACTIONS = {
  supplement: { text: '去补资料', section: 'supplement' },
  recheck: { text: '去复查提醒里看', section: 'reminders' },
  none: { text: '去咨询记录里看', section: 'records' },
} as const;

/** 打开就算读过；这一次仍标出哪些是新的 */
export function NoticeList({ notices, read, onRead, onOpen }: NoticeListProps) {
  const [fresh] = useState(() => new Set(notices.filter((n) => !read.has(n.id)).map((n) => n.id)));
  useEffect(() => {
    if (fresh.size > 0) onRead(notices.map((n) => n.id));
    // 只在打开时记一次
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  if (notices.length === 0) {
    return (
      <p className="max-w-[38em] text-[var(--ink-2)]">
        现在没有消息。核保员复核完、请您补资料、改动了资料，或者延期和复查的日子到了，都会在这里告诉您。
      </p>
    );
  }
  return (
    <ul className="max-w-[46em] border-t-2 border-ink">
      {notices.map((n) => {
        const action = ACTIONS[n.action ?? 'none'];
        return (
          <li key={n.id} className="notice-row">
            <span className={fresh.has(n.id) ? 'dot dot-on' : 'dot'} />
            <div className="min-w-0">
              <p className="flex flex-wrap items-baseline gap-x-4">
                <span className="font-semibold">{n.title}</span>
                <span className="text-note text-[var(--ink-2)]">
                  {n.at.slice(0, n.at.endsWith('00:00:00') ? 10 : 16)}
                  {fresh.has(n.id) && '，新消息'}
                </span>
              </p>
              <p className="mt-0.5 leading-[1.75]">{n.text}</p>
              <button
                type="button"
                className={n.action === 'supplement' ? 'btn btn-sm btn-solid mt-2' : 'link mt-1 text-note'}
                onClick={() => onOpen(action.section)}
              >
                {action.text}
              </button>
            </div>
          </li>
        );
      })}
    </ul>
  );
}
