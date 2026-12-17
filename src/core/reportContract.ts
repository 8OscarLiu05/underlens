import { buildCaseAudit } from './caseAudit';
import { listFactEntries } from './factEntries';
import { formatLocalDateTime } from './localTime';
import { maskPhoneNumber, normalizeCustomerFacts } from './normalizer';
import {
  MANDATORY_DISCLAIMER,
  type CustomerFacts,
  type MatchedRuleDetail,
  type MessageRecord,
  type ProductRecord,
  type UnderwritingCaseRecord,
  type UnderwritingDecision,
} from './types';

/**
 * 规则命中证据的统一文字：命中要素 + 被取代的同病种笼统规则（若有）。
 * 17+4 报告「命中要素」列、核保复核页与咨询单导出共用，保证三处口径一致。
 */
export function formatHitEvidence(hit: MatchedRuleDetail, sep = '，'): string {
  const facts = hit.hitFacts.length > 0 ? hit.hitFacts.join(sep) : '-';
  if (!hit.overriddenRules || hit.overriddenRules.length === 0) return facts;
  return `${facts}；已取代 ${hit.overriddenRules.join('、')}`;
}

/** 存进台账和会话的资料不留完整手机号 */
export function maskFactsPhone(facts: CustomerFacts): CustomerFacts {
  return facts.customerPhone ? { ...facts, customerPhone: maskPhoneNumber(facts.customerPhone) } : facts;
}

/**
 * 1:1 对齐《核保结论报告模版.pdf》的「核保要素」拼接格式
 * 示例：年龄: 38，性别: 男性，疾病: 高血压，职业类别: 1，身高: 182cm，体重: 93kg，收缩压: 160，舒张压: 100
 */
export function formatFactsSummary(rawFacts: CustomerFacts): string {
  const f = normalizeCustomerFacts(rawFacts);
  const entries = listFactEntries(f).map((e) => `${e.label}: ${e.value}`);
  // 模板里疾病排在年龄、性别之后
  const lead = [f.age !== undefined, Boolean(f.gender)].filter(Boolean).length;
  // 没问到和没有病是两回事，不能写成“无疾病”
  const disease = f.diseases.join('、') || (f.hasMedicalHistory === false ? '无疾病' : '未提供');
  return [...entries.slice(0, lead), `疾病: ${disease}`, ...entries.slice(lead)].join('，');
}

/**
 * 构建 100% 满足《核保结论报告模版.pdf》17 主表字段 + 4 列规则详情子表契约的核保案件记录
 */
export function buildUnderwritingCaseRecord(params: {
  caseNo: string;
  sessionId: string;
  taskId: string;
  product: Pick<ProductRecord, 'name' | 'code' | 'productType'>;
  facts: CustomerFacts;
  decision: UnderwritingDecision;
  /** 本次会话的对话，用来整理报告里的问答摘要 */
  messages?: MessageRecord[];
  createdAt?: string;
}): UnderwritingCaseRecord {
  const { caseNo, sessionId, taskId, product, decision } = params;
  const facts = maskFactsPhone(normalizeCustomerFacts(params.facts));
  const ts = params.createdAt || formatLocalDateTime();
  const matchedCodes =
    decision.matchedRules.length > 0
      ? decision.matchedRules.map((r) => r.ruleCode).join('、')
      : '-';

  return {
    id: null,
    caseNo,
    sessionId,
    taskId,
    customerName: facts.customerName?.trim() || '匿名客户',
    customerPhoneMasked: maskPhoneNumber(facts.customerPhone),
    productName: product.name,
    productCode: product.code,
    productType: product.productType,
    autoConclusion: decision.autoConclusion,
    finalConclusion: decision.finalConclusion,
    factsSummary: formatFactsSummary(facts),
    facts,
    exclusionParts: decision.exclusionPartsText || '-',
    extraRateInfo: decision.extraRateInfo || '-',
    deferMonthsInfo: decision.deferMonthsInfo || '-',
    transferToHuman: decision.transferToHuman,
    workOrderNo: '-',
    matchedRuleCodes: matchedCodes,
    matchedRules: decision.matchedRules,
    unmatchedAnomalies: decision.unmatchedAnomalies,
    audit: buildCaseAudit(params.messages || [], facts, decision),
    disclaimer: MANDATORY_DISCLAIMER,
    reviewStatus: '待复核',
    reviewerName: '',
    reviewNote: '',
    createdAt: ts,
    updatedAt: ts,
  };
}
