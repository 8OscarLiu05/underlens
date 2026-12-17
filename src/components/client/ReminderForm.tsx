import { useState } from 'react';
import { formatLocalDateTime } from '@/core/localTime';
import { addMonths, buildReminderIcs, REMINDER_MONTHS, toDateText, type Reminder } from '@/core/reminders';
import type { UnderwritingCaseRecord } from '@/core/types';
import { useSaveFile } from '../ui/useSaveFile';

/** 下载成日历文件，手机和电脑的日历都能打开 */
export function CalendarButton({ reminder }: { reminder: Reminder }) {
  const { save, savedName } = useSaveFile();
  return (
    <>
      <button
        type="button"
        className="link text-note"
        onClick={() => save(buildReminderIcs(reminder), `复查提醒-${reminder.due}.ics`, 'text/calendar;charset=utf-8')}
      >
        放进日历
      </button>
      {savedName && (
        <span role="status" className="text-note text-[var(--ink-2)]">
          已存成 {savedName}，打开它就能加进日历
        </span>
      )}
    </>
  );
}

interface ReminderFormProps {
  record: UnderwritingCaseRecord;
  /** 这次咨询已经设过的提醒 */
  current?: Reminder;
  onSave: (reminder: Reminder) => Promise<void>;
  onRemove: (id: string) => Promise<void>;
}

/** 定一个日子，到时在「消息通知」里提醒带着复查结果再算 */
export function ReminderForm({ record, current, onSave, onRemove }: ReminderFormProps) {
  const [editing, setEditing] = useState(false);
  const defer = Number(/(\d+)\s*个月/.exec(record.deferMonthsInfo)?.[1]) || 3;
  const after = (months: number) => toDateText(addMonths(new Date(), months));
  const [due, setDue] = useState(() => current?.due ?? after(defer));
  const choices = Array.from(new Set([...REMINDER_MONTHS, defer])).sort((a, b) => a - b);

  if (current && !editing) {
    return (
      <div>
        <p>
          <strong className="font-semibold">{current.due}</strong> 提醒您复查后再算一次。
        </p>
        <p className="mt-1 flex flex-wrap items-center gap-x-5 gap-y-1">
          <CalendarButton reminder={current} />
          <button type="button" className="link text-note" onClick={() => setEditing(true)}>
            改日子
          </button>
          <button type="button" className="link text-note" onClick={() => void onRemove(current.id)}>
            不用提醒了
          </button>
        </p>
      </div>
    );
  }
  const tomorrow = toDateText(new Date(Date.now() + 86_400_000));
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-3">
      {choices.map((m) => (
        <button key={m} type="button" className="tag" aria-pressed={due === after(m)} onClick={() => setDue(after(m))}>
          {m === 12 ? '一年后' : `${m} 个月后`}
        </button>
      ))}
      <input
        type="date"
        value={due}
        min={tomorrow}
        aria-label="提醒的日子"
        onChange={(e) => setDue(e.target.value)}
        className="inp !w-auto"
      />
      <button
        type="button"
        className="btn btn-sm btn-solid"
        disabled={!due || due < tomorrow}
        onClick={async () => {
          await onSave({
            id: `${record.caseNo}-${due}`,
            caseNo: record.caseNo,
            sessionId: record.sessionId,
            productName: record.productName,
            what: `上次的参考结论是${record.finalConclusion}。带上新的检查结果，再算一次。`,
            due,
            createdAt: formatLocalDateTime(),
          });
          setEditing(false);
        }}
      >
        到时提醒我
      </button>
      {editing && (
        <button type="button" className="link text-note" onClick={() => setEditing(false)}>
          不改了
        </button>
      )}
    </div>
  );
}
