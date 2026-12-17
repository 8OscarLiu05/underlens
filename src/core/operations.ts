import { awaitingReview, openExchange } from './caseExchange';
import type { CaseFeedback } from './feedback';
import { toDateText } from './reminders';
import type { UnderwritingCaseRecord } from './types';

/** 运营看板：全部由本机台账现算，没有预置数字 */
export interface OperationsStats {
  total: number;
  /** 规则引擎直接给出结论、不用人看的 */
  auto: number;
  reviewed: number;
  /** 复核过的案件里，核保员改了系统结论的 */
  adjusted: number;
  ratings: number;
  /** 平均几颗星；没有评价时为 null */
  averageScore: number | null;
  waitingCustomer: UnderwritingCaseRecord[];
  answered: UnderwritingCaseRecord[];
  /** 最近两周，每天有哪些案件 */
  days: Array<{ date: string; cases: UnderwritingCaseRecord[] }>;
  transferReasons: Array<{ subject: string; count: number }>;
  /** 命中后被核保员改判最多的规则，值得回头看看 */
  disputedRules: Array<{ ruleCode: string; ruleName: string; hits: number; adjusted: number }>;
  badTags: Array<{ tag: string; count: number }>;
}

const top = (counts: Map<string, number>, n: number) =>
  [...counts].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], 'zh')).slice(0, n);

const NEGATIVE_TAGS = ['问得太多', '看不懂', '结论和预期不一样'];

export function computeOperations(
  cases: UnderwritingCaseRecord[],
  feedback: Record<string, CaseFeedback>,
  now = new Date(),
  dayCount = 14
): OperationsStats {
  const reviewed = cases.filter((c) => c.reviewStatus !== '待复核');
  const scores = cases.map((c) => feedback[c.caseNo]).filter((f): f is CaseFeedback => Boolean(f));

  const reasons = new Map<string, number>();
  const rules = new Map<string, { ruleName: string; hits: number; adjusted: number }>();
  const tags = new Map<string, number>();
  for (const c of cases) {
    if (c.transferToHuman) {
      for (const subject of new Set((c.audit?.transferItems ?? []).map((t) => t.subject))) {
        reasons.set(subject, (reasons.get(subject) ?? 0) + 1);
      }
    }
    for (const hit of c.matchedRules) {
      const row = rules.get(hit.ruleCode) ?? { ruleName: hit.ruleName, hits: 0, adjusted: 0 };
      row.hits += 1;
      if (c.reviewStatus === '人工调整') row.adjusted += 1;
      rules.set(hit.ruleCode, row);
    }
  }
  for (const f of scores) for (const t of f.tags) if (NEGATIVE_TAGS.includes(t)) tags.set(t, (tags.get(t) ?? 0) + 1);

  const days = Array.from({ length: dayCount }, (_, i) => {
    const date = toDateText(new Date(now.getFullYear(), now.getMonth(), now.getDate() - (dayCount - 1 - i)));
    return { date, cases: cases.filter((c) => c.createdAt.startsWith(date)).sort((a, b) => a.createdAt.localeCompare(b.createdAt)) };
  });

  return {
    total: cases.length,
    auto: cases.filter((c) => !c.transferToHuman).length,
    reviewed: reviewed.length,
    adjusted: reviewed.filter((c) => c.reviewStatus === '人工调整').length,
    ratings: scores.length,
    averageScore: scores.length > 0 ? Math.round((scores.reduce((s, f) => s + f.score, 0) / scores.length) * 10) / 10 : null,
    waitingCustomer: cases.filter((c) => openExchange(c)),
    answered: cases.filter(awaitingReview),
    days,
    transferReasons: top(reasons, 5).map(([subject, count]) => ({ subject, count })),
    disputedRules: [...rules]
      .filter(([, r]) => r.adjusted > 0)
      .sort((a, b) => b[1].adjusted - a[1].adjusted || b[1].hits - a[1].hits)
      .slice(0, 5)
      .map(([ruleCode, r]) => ({ ruleCode, ...r })),
    badTags: top(tags, 3).map(([tag, count]) => ({ tag, count })),
  };
}
