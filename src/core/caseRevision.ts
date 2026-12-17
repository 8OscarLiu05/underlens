import { factsToMap } from './caseAudit';
import { evaluateUnderwriting } from './engine';
import { normalizeCustomerFacts } from './normalizer';
import { formatLocalDateTime } from './localTime';
import { buildUnderwritingCaseRecord } from './reportContract';
import type { CaseRevision, CustomerFacts, DiseaseTreeRecord, RuleRecord, UnderwritingCaseRecord } from './types';

/** 客户自己补资料引起的改动，用这个名字留痕，和核保员改的区分开 */
export const CUSTOMER_ACTOR = '客户本人';

/** 改前改后逐项对比；没填过的写“未填” */
export function compareFacts(before: CustomerFacts, after: CustomerFacts): CaseRevision['changes'] {
  const prev = factsToMap(before);
  const next = factsToMap(after);
  return Array.from(new Set([...prev.keys(), ...next.keys()]))
    .filter((label) => prev.get(label) !== next.get(label))
    .map((label) => ({ label, before: prev.get(label) ?? '未填', after: next.get(label) ?? '未填' }));
}

/**
 * 核保员在后台改了客户信息、或客户按要求补了资料后，用规则引擎重新核保。
 * 编号、会话与创建时间不变；问答摘要是客户当时说的话，保持原样；改动单独留痕；
 * 旧的复核意见针对旧信息，所以退回待复核。
 */
export function reviseCase(params: {
  record: UnderwritingCaseRecord;
  facts: CustomerFacts;
  rules: RuleRecord[];
  diseaseTrees: DiseaseTreeRecord[];
  by: string;
  reason: string;
  at?: string;
}): UnderwritingCaseRecord {
  const { record, rules, diseaseTrees } = params;
  const facts = normalizeCustomerFacts(params.facts);
  const decision = evaluateUnderwriting({ productType: record.productType, facts, rules, diseaseTrees });
  const at = params.at ?? formatLocalDateTime();
  const fresh = buildUnderwritingCaseRecord({
    caseNo: record.caseNo,
    sessionId: record.sessionId,
    taskId: record.taskId,
    product: { name: record.productName, code: record.productCode, productType: record.productType },
    facts,
    decision,
    createdAt: record.createdAt,
  });
  const revision: CaseRevision = {
    at,
    by: params.by.trim() || '核保员',
    reason: params.reason.trim(),
    changes: compareFacts(record.facts, facts),
    conclusionBefore: record.finalConclusion,
    conclusionAfter: decision.finalConclusion,
  };
  return {
    ...fresh,
    id: record.id,
    workOrderNo: record.workOrderNo,
    audit: {
      ...fresh.audit!,
      qaSummary: record.audit?.qaSummary ?? [],
      revisions: [...(record.audit?.revisions ?? []), revision],
      exchanges: record.audit?.exchanges,
    },
    updatedAt: at,
  };
}
