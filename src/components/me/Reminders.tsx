import { useState } from 'react';
import { groupRecords } from '@/core/recordHistory';
import { toDateText, type Reminder } from '@/core/reminders';
import type { UnderwritingCaseRecord } from '@/core/types';
import { CalendarButton, ReminderForm } from '../client/ReminderForm';

interface RemindersProps {
  cases: UnderwritingCaseRecord[];
  reminders: Reminder[];
  onSave: (reminder: Reminder) => Promise<void>;
  onRemove: (id: string) => Promise<void>;
  onEditAgain: (record: UnderwritingCaseRecord) => void;
  onStart: () => void;
}

function daysText(due: string): string {
  const days = Math.round((Date.parse(due) - Date.parse(toDateText(new Date()))) / 86_400_000);
  if (days > 0) return `还有 ${days} 天`;
  return days === 0 ? '就是今天' : `过了 ${-days} 天`;
}

/** 复查提醒：到日子在消息里说一声，也能放进手机日历 */
export function Reminders({ cases, reminders, onSave, onRemove, onEditAgain, onStart }: RemindersProps) {
  const groups = groupRecords(cases);
  const latest = new Map(groups.map((g) => [g.sessionId, g.attempts[0].record]));
  const open = groups.filter((g) => !reminders.some((r) => r.sessionId === g.sessionId)).map((g) => g.attempts[0].record);
  const [adding, setAdding] = useState<string | null>(null);
  const today = toDateText(new Date());

  return (
    <>
      <p className="max-w-[42em] text-[var(--ink-2)]">
        被延期，或者打算把指标调好了再来，就定个日子。到时这里会提醒您带上新的检查结果再算一次。
        {cases.length > 0 && '只有打开核镜时才看得到，怕忘了可以放进手机日历。'}
      </p>
      {cases.length === 0 && (
        <button type="button" className="btn btn-solid mt-7" onClick={onStart}>
          先去算一次
        </button>
      )}

      {reminders.length > 0 && (
        <ul className="mt-6 border-t-2 border-ink">
          {reminders.map((r) => {
            const record = latest.get(r.sessionId);
            const due = r.due <= today;
            return (
              <li key={r.id} className="open-row">
                <div className="min-w-0">
                  <p className="text-lede font-semibold">{r.due}</p>
                  <p className="flex items-center gap-2 text-note text-[var(--ink-2)]">
                    <span className={due ? 'dot dot-on' : 'dot'} aria-hidden="true" />
                    {daysText(r.due)}
                  </p>
                </div>
                <div className="min-w-0">
                  <p className="font-semibold">{r.productName}</p>
                  <p className="text-note leading-[1.7] text-[var(--ink-2)]">{r.what}</p>
                </div>
                <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
                  {record && (
                    <button type="button" className={due ? 'btn btn-sm btn-solid' : 'btn btn-sm'} onClick={() => onEditAgain(record)}>
                      改信息再算
                    </button>
                  )}
                  <CalendarButton reminder={r} />
                  <button type="button" className="link text-note" onClick={() => void onRemove(r.id)}>
                    {due ? '办好了' : '取消提醒'}
                  </button>
                </div>
              </li>
            );
          })}
        </ul>
      )}

      {open.length > 0 && (
        <section className="record-group">
          <h2 className="t-section">{reminders.length > 0 ? '还可以给这些定日子' : '给哪一次定日子'}</h2>
          <ul className="mt-3 border-t-2 border-ink">
            {open.map((record) => (
              <li key={record.caseNo} className="border-b border-[var(--line)] py-4">
                <div className="flex flex-wrap items-baseline justify-between gap-x-6 gap-y-1">
                  <p>
                    <span className="font-semibold">{record.productName}</span>
                    <span className="ml-3 text-note text-[var(--ink-2)]">
                      {record.createdAt.slice(0, 10)} 算的，{record.finalConclusion}
                    </span>
                  </p>
                  {adding !== record.caseNo && (
                    <button type="button" className="link text-note" onClick={() => setAdding(record.caseNo)}>
                      定个日子
                    </button>
                  )}
                </div>
                {adding === record.caseNo && (
                  <div className="rise mt-4">
                    <ReminderForm record={record} onSave={onSave} onRemove={onRemove} />
                  </div>
                )}
              </li>
            ))}
          </ul>
        </section>
      )}
    </>
  );
}
