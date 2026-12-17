import { compareFacts, CUSTOMER_ACTOR, reviseCase } from './caseRevision';
import { collectRuleDiseaseNames } from './diseaseMentions';
import { evaluateUnderwriting } from './engine';
import { formatLocalDateTime } from './localTime';
import { getAutoTerms } from './policyTerms';
import { extractFactsFromUserText, mergeCustomerFacts } from './stateMachine';
import type { CaseExchange, CustomerFacts, DiseaseTreeRecord, RuleRecord, UnderwritingCaseRecord } from './types';

/**
 * 补资料往来（核保照会）：核保员写清要补什么，客户在「我的」里逐条答复，
 * 信息有变就由规则引擎重新核保，再回到核保员手里。来往都记在案件里，报告里也看得到。
 */

/** 还在等客户答复的那一次；同一时间最多一次 */
export function openExchange(record: UnderwritingCaseRecord): CaseExchange | undefined {
  return record.audit?.exchanges?.find((e) => !e.reply && !e.withdrawnAt);
}

/** 客户已经答复、核保员还没复核 */
export function awaitingReview(record: UnderwritingCaseRecord): boolean {
  const last = record.audit?.exchanges?.at(-1);
  return Boolean(last?.reply) && record.reviewStatus === '待复核';
}

/** 可以请客户补的内容：先是系统判断时缺的信息，再是这些病正式投保要带的资料 */
export function suggestAskItems(params: {
  record: UnderwritingCaseRecord;
  rules: RuleRecord[];
  diseaseTrees: DiseaseTreeRecord[];
}): string[] {
  const { record, rules, diseaseTrees } = params;
  const live = evaluateUnderwriting({ productType: record.productType, facts: record.facts, rules, diseaseTrees });
  const missing = live.transferItems
    .filter((t) => t.kind === 'missing_info')
    .map((t) => t.text.split('，')[0].replace(/^「(.+?)」缺少/, '$1的情况：'));
  const docs = live.requiredDocsSummary.flatMap((d) => d.docs);
  return Array.from(new Set([...missing, ...docs])).slice(0, 10);
}

/** 案件没有审核信息（很早以前的记录）时给一份空的，往来才有地方记 */
const auditOf = (record: UnderwritingCaseRecord) =>
  record.audit ?? { qaSummary: [], riskPoints: [], missingItems: [], transferItems: [] };

export function askCustomer(
  record: UnderwritingCaseRecord,
  ask: { items: string[]; note: string; by: string; at?: string }
): UnderwritingCaseRecord {
  const at = ask.at ?? formatLocalDateTime();
  const audit = auditOf(record);
  const exchange: CaseExchange = {
    id: `${(audit.exchanges?.length ?? 0) + 1}`,
    items: ask.items.map((i) => i.trim()).filter(Boolean),
    note: ask.note.trim(),
    by: ask.by.trim() || '核保员',
    askedAt: at,
  };
  // 不动更新时间：它代表最近一次复核或改资料，通知里要用
  return { ...record, audit: { ...audit, exchanges: [...(audit.exchanges ?? []), exchange] } };
}

/**
 * 客户在答复里写的“148/94，在吃药，没有并发症”，用本机抽取认成健康信息，填进表里给客户核对。
 * 姓名、手机号不从这里改。
 */
export function factsFromAnswers(answers: string[], note: string, facts: CustomerFacts, rules: RuleRecord[]): CustomerFacts {
  const known = collectRuleDiseaseNames(rules);
  return [...answers, note].filter((t) => t.trim()).reduce((current, text) => {
    const { customerName: _name, customerPhone: _phone, ...patch } = extractFactsFromUserText(text, current, known);
    return mergeCustomerFacts(current, patch);
  }, facts);
}

const replaceOpen = (record: UnderwritingCaseRecord, patch: Partial<CaseExchange>) => {
  const open = openExchange(record);
  return (record.audit?.exchanges ?? []).map((e) => (e === open ? { ...e, ...patch } : e));
};

/** 发错了或者不用补了 */
export function withdrawAsk(record: UnderwritingCaseRecord, at = formatLocalDateTime()): UnderwritingCaseRecord {
  return { ...record, audit: { ...auditOf(record), exchanges: replaceOpen(record, { withdrawnAt: at }) } };
}

/**
 * 客户答复。改了信息就重新核保并留痕；只写了文字、没改信息时结论不变。
 * 两种情况都退回待复核，原来的人工改判针对旧资料，恢复成系统的结论。
 */
export function answerExchange(params: {
  record: UnderwritingCaseRecord;
  answers: string[];
  note: string;
  /** 识别过的体检报告文件名，原文件不保存 */
  reports: string[];
  facts: CustomerFacts;
  rules: RuleRecord[];
  diseaseTrees: DiseaseTreeRecord[];
  at?: string;
}): UnderwritingCaseRecord {
  const { record, facts, rules, diseaseTrees } = params;
  const at = params.at ?? formatLocalDateTime();
  const changed = compareFacts(record.facts, facts).length;
  const base: UnderwritingCaseRecord =
    changed > 0
      ? reviseCase({ record, facts, rules, diseaseTrees, by: CUSTOMER_ACTOR, reason: '按核保员的要求补充资料', at })
      : {
          ...record,
          ...getAutoTerms(record),
          finalConclusion: record.autoConclusion,
          reviewStatus: '待复核',
          reviewNote: '',
          updatedAt: at,
        };
  return {
    ...base,
    audit: {
      ...auditOf(base),
      exchanges: replaceOpen(record, {
        reply: { at, answers: params.answers.map((a) => a.trim()), note: params.note.trim(), reports: params.reports, changed },
      }),
    },
  };
}
