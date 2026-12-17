import { CUSTOMER_ACTOR } from './caseRevision';
import { formatLocalDateTime } from './localTime';
import { formatTermsLine } from './policyTerms';
import { addMonths, type Reminder } from './reminders';
import type { UnderwritingCaseRecord } from './types';

/**
 * 给客户的消息。全部由台账里真实发生的事推出来，没有另外编写或定时群发的内容：
 * 转给核保员、核保员请补资料、核保员复核、核保员改了资料、延期的时间到了、自己设的复查提醒到了。
 */
export interface Notice {
  id: string;
  title: string;
  text: string;
  at: string;
  sessionId: string;
  caseNo: string;
  /** 点开能直接做的事 */
  action?: 'supplement' | 'recheck';
}

export const NOTICES_READ_KEY = 'notices_read';

export function buildNotices(cases: UnderwritingCaseRecord[], now = new Date(), reminders: Reminder[] = []): Notice[] {
  const notices: Notice[] = [];
  const latest = new Map<string, UnderwritingCaseRecord>();
  for (const c of [...cases].sort((a, b) => a.createdAt.localeCompare(b.createdAt) || (a.id ?? 0) - (b.id ?? 0))) {
    latest.set(c.sessionId, c);
  }

  for (const c of cases) {
    const about = `《${c.productName}》，编号 ${c.caseNo}`;
    const outcome = [c.finalConclusion, formatTermsLine(c)].filter(Boolean).join('，');

    for (const e of c.audit?.exchanges ?? []) {
      if (e.withdrawnAt) continue;
      notices.push({
        id: `${c.caseNo}:ask:${e.id}`,
        title: e.reply ? '您已补充资料' : '核保员请您补资料',
        text: e.reply
          ? `${about}。已在 ${e.reply.at.slice(0, 16)} 交给核保员${c.reviewStatus === '待复核' ? '，等复核结果' : ''}。`
          : `${about}。要补的有：${e.items.join('；')}。${e.note}`,
        at: e.askedAt,
        sessionId: c.sessionId,
        caseNo: c.caseNo,
        action: e.reply ? undefined : 'supplement',
      });
    }

    (c.audit?.revisions ?? []).forEach((r, i) => {
      // 客户自己补的资料不用再通知自己
      if (r.by === CUSTOMER_ACTOR) return;
      const changed = r.changes.map((x) => `${x.label}：${x.before} → ${x.after}`).join('；');
      notices.push({
        id: `${c.caseNo}:revise:${i}`,
        title: '核保员更正了您的资料',
        text: `${about}。${changed ? `${changed}。` : ''}结论：${r.conclusionBefore} → ${r.conclusionAfter}。`,
        at: r.at,
        sessionId: c.sessionId,
        caseNo: c.caseNo,
      });
    });

    if (c.reviewStatus !== '待复核') {
      const changed = c.finalConclusion !== c.autoConclusion;
      const answered = (c.audit?.exchanges ?? []).filter((e) => e.reply).length;
      notices.push({
        // 核保员又改了结论或条款、或者客户补资料后再次复核，都算一条新消息
        id: `${c.caseNo}:review:${c.reviewStatus}:${c.finalConclusion}:${c.extraRateInfo}:${c.exclusionParts}:${c.deferMonthsInfo}${answered > 0 ? `:${answered}` : ''}`,
        title: changed ? '核保员调整了结论' : '核保员复核完了',
        text: `${about}。${changed ? `系统原来给的是${c.autoConclusion}，现在是${outcome}。` : `结论是${outcome}。`}`,
        at: c.updatedAt,
        sessionId: c.sessionId,
        caseNo: c.caseNo,
      });
    } else if (c.transferToHuman && latest.get(c.sessionId) === c) {
      notices.push({
        id: `${c.caseNo}:transfer`,
        title: '已转给核保员',
        text: `${about}。需要核保员看过资料才能定，有结果会在这里告诉您。`,
        at: c.createdAt,
        sessionId: c.sessionId,
        caseNo: c.caseNo,
      });
    }

    const months = /(\d+)\s*个月/.exec(c.deferMonthsInfo)?.[1];
    // 客户自己定过复查日子的，按那个日子提醒，不说两遍
    if (months && latest.get(c.sessionId) === c && !reminders.some((r) => r.sessionId === c.sessionId)) {
      const due = addMonths(new Date(c.createdAt.replace(' ', 'T')), Number(months));
      if (due <= now) {
        notices.push({
          id: `${c.caseNo}:due`,
          title: '延期的时间到了',
          text: `${about}。当时建议 ${months} 个月后再申请，现在可以带上复查结果重新算一次。`,
          at: formatLocalDateTime(due),
          sessionId: c.sessionId,
          caseNo: c.caseNo,
        });
      }
    }
  }
  for (const r of reminders) {
    if (new Date(`${r.due}T00:00:00`) > now) continue;
    notices.push({
      id: `reminder:${r.id}`,
      title: '该复查了',
      text: `《${r.productName}》，编号 ${r.caseNo}。${r.what}`,
      at: `${r.due} 00:00:00`,
      sessionId: r.sessionId,
      caseNo: r.caseNo,
      action: 'recheck',
    });
  }
  return notices.sort((a, b) => b.at.localeCompare(a.at));
}

export function parseReadNotices(raw: string | undefined): Set<string> {
  try {
    const list = JSON.parse(raw || '[]');
    return new Set(Array.isArray(list) ? list.map(String) : []);
  } catch {
    return new Set();
  }
}
