import { formatLocalDateTime } from './localTime';

/** 复查提醒：到了日子在「消息通知」里提醒，也能导进手机日历 */
export interface Reminder {
  id: string;
  caseNo: string;
  sessionId: string;
  productName: string;
  /** 到时候要做什么 */
  what: string;
  /** YYYY-MM-DD */
  due: string;
  createdAt: string;
}

export const REMINDERS_KEY = 'recheck_reminders';
export const REMINDER_MONTHS = [1, 3, 6, 12];

/** 往后推几个月；月底没有对应的日子就取那个月最后一天 */
export function addMonths(from: Date, months: number): Date {
  const d = new Date(from.getTime());
  const day = d.getDate();
  d.setDate(1);
  d.setMonth(d.getMonth() + months);
  d.setDate(Math.min(day, new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate()));
  return d;
}

export const toDateText = (d: Date): string => formatLocalDateTime(d).slice(0, 10);

export function parseReminders(raw: string | undefined): Reminder[] {
  try {
    const list = JSON.parse(raw || '[]');
    return Array.isArray(list) ? list.filter((r) => r && typeof r.id === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(r.due)) : [];
  } catch {
    return [];
  }
}

/** 一次咨询只留一个提醒，再设就是改日子 */
export function upsertReminder(list: Reminder[], next: Reminder): Reminder[] {
  return [...list.filter((r) => r.sessionId !== next.sessionId), next].sort((a, b) => a.due.localeCompare(b.due));
}

const escapeIcs = (text: string) => text.replace(/[\;,]/g, (c) => `\\${c}`).replace(/\r?\n/g, '\\n');

/** 一行超过 75 字节要折行，否则有的日历会丢掉后半句 */
function foldLine(line: string): string {
  const encoder = new TextEncoder();
  const out: string[] = [];
  let current = '';
  for (const ch of line) {
    if (encoder.encode(current + ch).length > (out.length === 0 ? 75 : 74)) {
      out.push(current);
      current = '';
    }
    current += ch;
  }
  return [...out, current].join('\r\n ');
}

/** 生成日历文件：手机、Outlook、电脑日历都能打开。不写病名，日历可能被别人看到 */
export function buildReminderIcs(r: Reminder, now = new Date()): string {
  const day = r.due.replace(/-/g, '');
  const next = toDateText(new Date(new Date(`${r.due}T00:00:00`).getTime() + 26 * 3600_000)).replace(/-/g, '');
  return [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//UnderLens//Recheck Reminder//ZH',
    'CALSCALE:GREGORIAN',
    'BEGIN:VEVENT',
    `UID:${r.id}@underlens.local`,
    `DTSTAMP:${now.toISOString().replace(/[-:]/g, '').slice(0, 15)}Z`,
    `DTSTART;VALUE=DATE:${day}`,
    `DTEND;VALUE=DATE:${next}`,
    `SUMMARY:${escapeIcs(`复查后再算一次《${r.productName}》`)}`,
    `DESCRIPTION:${escapeIcs(`带上新的检查结果，打开核镜，在“我的 → 复查提醒”里接着算。编号 ${r.caseNo}。`)}`,
    'BEGIN:VALARM',
    'ACTION:DISPLAY',
    `DESCRIPTION:${escapeIcs('复查提醒')}`,
    'TRIGGER:PT9H',
    'END:VALARM',
    'END:VEVENT',
    'END:VCALENDAR',
    '',
  ]
    .map(foldLine)
    .join('\r\n');
}
