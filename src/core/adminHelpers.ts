import { awaitingReview, openExchange } from './caseExchange';
import type { ProductRecord, RuleRecord, UnderwritingCaseRecord } from './types';

/** 台账按复核状态筛选时，补资料的两种进度也能单独挑出来 */
export const ASKING = '等客户补资料';
export const ANSWERED = '客户已补资料';

export interface RuleFilterCriteria {
  query: string;
  productType: string;
  ruleType: string;
  conclusion: string;
  status: 'all' | 'enabled' | 'disabled';
}

export interface CaseFilterCriteria {
  query: string;
  conclusion: string;
  reviewStatus: string;
  transferOnly: 'all' | 'yes' | 'no';
}

export interface AdminOverviewStats {
  totalRules: number;
  enabledRules: number;
  disabledRules: number;
  totalProducts: number;
  enabledProducts: number;
  totalCases: number;
  pendingReviewCases: number;
  transferHumanCases: number;
  rulesByProductType: Array<{ label: string; count: number }>;
  rulesByConclusion: Array<{ label: string; count: number }>;
  casesByConclusion: Array<{ label: string; count: number }>;
}

/**
 * 为新建核保规则生成递增且唯一的 UW-CC-xxx 编号
 */
export function generateNextRuleCode(existingRules: RuleRecord[]): string {
  let maxNum = 0;
  for (const r of existingRules) {
    const m = /^UW-CC-(\d+)$/.exec(r.ruleCode);
    if (m) {
      const n = Number(m[1]);
      if (n > maxNum) maxNum = n;
    }
  }
  return `UW-CC-${String(maxNum + 1).padStart(3, '0')}`;
}

/**
 * 多维检索并按优先级升序排序规则列表
 */
export function filterRules(rules: RuleRecord[], criteria: RuleFilterCriteria): RuleRecord[] {
  const q = criteria.query.trim().toLowerCase();
  return rules
    .filter((r) => {
      if (criteria.productType && criteria.productType !== '全部' && r.productType !== criteria.productType) {
        return false;
      }
      if (criteria.ruleType && criteria.ruleType !== '全部' && r.ruleType !== criteria.ruleType) {
        return false;
      }
      if (criteria.conclusion && criteria.conclusion !== '全部' && r.conclusion !== criteria.conclusion) {
        return false;
      }
      if (criteria.status === 'enabled' && !r.enabled) return false;
      if (criteria.status === 'disabled' && r.enabled) return false;
      if (q) {
        const hay = `${r.ruleCode} ${r.ruleName} ${r.conditionExpr} ${r.description} ${r.exclusionParts}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    })
    .sort((a, b) => a.priority - b.priority || a.ruleCode.localeCompare(b.ruleCode));
}

/**
 * 多维检索核保结论台账
 */
export function filterCases(
  cases: UnderwritingCaseRecord[],
  criteria: CaseFilterCriteria
): UnderwritingCaseRecord[] {
  const q = criteria.query.trim().toLowerCase();
  return cases.filter((c) => {
    if (criteria.conclusion && criteria.conclusion !== '全部' && c.finalConclusion !== criteria.conclusion) {
      return false;
    }
    if (criteria.reviewStatus === ASKING) {
      if (!openExchange(c)) return false;
    } else if (criteria.reviewStatus === ANSWERED) {
      if (!awaitingReview(c)) return false;
    } else if (criteria.reviewStatus && criteria.reviewStatus !== '全部' && c.reviewStatus !== criteria.reviewStatus) {
      return false;
    }
    if (criteria.transferOnly === 'yes' && !c.transferToHuman) return false;
    if (criteria.transferOnly === 'no' && c.transferToHuman) return false;
    if (q) {
      const hay = `${c.caseNo} ${c.sessionId} ${c.customerName} ${c.productName} ${c.productCode} ${c.factsSummary} ${c.matchedRuleCodes}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });
}

function countByOrdered(items: string[], preferredOrder: string[]): Array<{ label: string; count: number }> {
  const map = new Map<string, number>();
  for (const k of preferredOrder) map.set(k, 0);
  for (const item of items) {
    map.set(item, (map.get(item) || 0) + 1);
  }
  return Array.from(map.entries())
    .filter(([, count]) => count > 0 || preferredOrder.includes(''))
    .map(([label, count]) => ({ label, count }));
}

/**
 * 聚合计算核保后台概览指标
 */
export function computeAdminOverviewStats(
  rules: RuleRecord[],
  products: ProductRecord[],
  cases: UnderwritingCaseRecord[]
): AdminOverviewStats {
  const enabledRules = rules.filter((r) => r.enabled).length;
  const enabledProducts = products.filter((p) => p.enabled).length;
  const pendingReviewCases = cases.filter((c) => c.reviewStatus === '待复核').length;
  const transferHumanCases = cases.filter((c) => c.transferToHuman).length;

  return {
    totalRules: rules.length,
    enabledRules,
    disabledRules: rules.length - enabledRules,
    totalProducts: products.length,
    enabledProducts,
    totalCases: cases.length,
    pendingReviewCases,
    transferHumanCases,
    rulesByProductType: countByOrdered(
      rules.map((r) => r.productType),
      ['健康险', '重疾险', '寿险', '意外险']
    ),
    rulesByConclusion: countByOrdered(
      rules.map((r) => r.conclusion),
      ['拒保', '延期承保', '除外责任', '加费承保', '标准体承保']
    ),
    casesByConclusion: countByOrdered(
      cases.map((c) => c.finalConclusion),
      ['标准体承保', '加费承保', '除外责任', '延期承保', '拒保', '转人工']
    ),
  };
}
