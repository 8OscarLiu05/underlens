import { compareFacts } from './caseRevision';
import { evaluateUnderwriting } from './engine';
import type { CaseRevision, DiseaseTreeRecord, RuleRecord, UnderwritingCaseRecord, UnderwritingDecision } from './types';

/** 同一次咨询里的一次试算 */
export interface RecordAttempt {
  record: UnderwritingCaseRecord;
  /** 这次咨询里的第几次 */
  round: number;
  /** 和上一次相比改了什么；第一次为空 */
  changes: CaseRevision['changes'];
}

/** 一次咨询：同一款产品可以改信息算很多次 */
export interface RecordGroup {
  sessionId: string;
  productName: string;
  productCode: string;
  customerName: string;
  /** 从新到旧 */
  attempts: RecordAttempt[];
}

/** 按咨询归组，最近算过的排前面 */
export function groupRecords(cases: UnderwritingCaseRecord[]): RecordGroup[] {
  const byTime = [...cases].sort((a, b) => a.createdAt.localeCompare(b.createdAt) || (a.id ?? 0) - (b.id ?? 0));
  const groups = new Map<string, UnderwritingCaseRecord[]>();
  for (const c of byTime) groups.set(c.sessionId, [...(groups.get(c.sessionId) || []), c]);
  return Array.from(groups.entries())
    .map(([sessionId, list]) => ({
      sessionId,
      productName: list.at(-1)!.productName,
      productCode: list.at(-1)!.productCode,
      customerName: list.at(-1)!.customerName,
      attempts: list
        .map((record, i) => ({
          record,
          round: i + 1,
          changes: i === 0 ? [] : compareFacts(list[i - 1].facts, record.facts),
        }))
        .reverse(),
    }))
    .sort((a, b) => b.attempts[0].record.createdAt.localeCompare(a.attempts[0].record.createdAt));
}

/**
 * 由台账记录还原结论，用来重新导出意见书。
 * 结论、条款、命中规则一律以台账为准（含核保员调整后的结果），只有科普和资料清单按疾病重新取。
 */
export function decisionFromRecord(
  record: UnderwritingCaseRecord,
  rules: RuleRecord[],
  diseaseTrees: DiseaseTreeRecord[]
): UnderwritingDecision {
  const live = evaluateUnderwriting({ productType: record.productType, facts: record.facts, rules, diseaseTrees });
  const transferItems = record.transferToHuman ? (record.audit?.transferItems ?? []) : [];
  const rate = /(\d+(?:\.\d+)?)\s*%/.exec(record.extraRateInfo)?.[1];
  const months = /(\d+)\s*个月/.exec(record.deferMonthsInfo)?.[1];
  return {
    ...live,
    finalConclusion: record.finalConclusion as UnderwritingDecision['finalConclusion'],
    autoConclusion: record.autoConclusion as UnderwritingDecision['autoConclusion'],
    transferToHuman: record.transferToHuman,
    transferItems,
    transferReasons: transferItems.map((t) => t.text),
    extraRateTotal: rate ? Number(rate) : null,
    extraRateInfo: record.extraRateInfo,
    exclusionPartsList: record.exclusionParts === '-' ? [] : record.exclusionParts.split('；'),
    exclusionPartsText: record.exclusionParts,
    deferMonthsMax: months ? Number(months) : null,
    deferMonthsInfo: record.deferMonthsInfo,
    // 人工改判后，系统命中的规则不再是结论的依据
    matchedRules: record.finalConclusion === record.autoConclusion ? record.matchedRules : [],
    disclaimer: record.disclaimer,
  };
}
