import { evaluateSingleRule, evaluateUnderwriting } from './engine';
import { normalizeCustomerFacts, normalizeDiseaseName } from './normalizer';
import { formatTermsLine } from './policyTerms';
import { CONCLUSION_SEVERITY } from './riskAssessment';
import { diseasesTargetedByRule } from './ruleAssociation';
import { SEED_DISEASE_TREES } from './seedData';
import type {
  ConclusionType,
  CustomerFacts,
  DiseaseOutcomeMap,
  DiseaseTreeNode,
  DiseaseTreeRecord,
  DslClause,
  ProductRecord,
  RuleRecord,
  UnderwritingCaseRecord,
} from './types';

/**
 * 类似情况对比。三种参照全部来自真实数据，不编造案例：
 *  1. 同样的信息换别的产品，由同一个规则引擎再算一遍；
 *  2. 同一种病在这个险种的规则里分哪几档；
 *  3. 本机台账里核保员已经复核过的类似案件（隐去身份信息）。
 * 只作参照，不改变本次结论。
 */

const severity = (c: string) => CONCLUSION_SEVERITY[c as ConclusionType] ?? 0;

/** 能买到（哪怕有附加条件）排前面，要等人工或买不了的排后面 */
export interface ProductComparison {
  product: ProductRecord;
  conclusion: ConclusionType;
  /** 加费、除外、延期的具体内容，没有为空 */
  terms: string;
  /** 一句话说明：为什么转人工，或年龄不在可投范围 */
  note: string;
  needsReview: boolean;
  /** 年龄超出该产品的可投范围，结论仅供了解 */
  outOfRange: boolean;
}

export function compareProducts(params: {
  facts: CustomerFacts;
  products: ProductRecord[];
  currentProductId: string;
  rules: RuleRecord[];
  diseaseTrees?: DiseaseTreeRecord[];
}): ProductComparison[] {
  const facts = normalizeCustomerFacts(params.facts);
  return params.products
    .filter((p) => p.enabled && p.id !== params.currentProductId)
    .map((product): ProductComparison => {
      const d = evaluateUnderwriting({
        productType: product.productType,
        facts,
        rules: params.rules,
        diseaseTrees: params.diseaseTrees,
      });
      const outOfRange = facts.age !== undefined && (facts.age < product.ageMin || facts.age > product.ageMax);
      return {
        product,
        conclusion: d.finalConclusion,
        terms: formatTermsLine({
          extraRateInfo: d.extraRateInfo,
          exclusionParts: d.exclusionPartsText,
          deferMonthsInfo: d.deferMonthsInfo,
        }),
        note: outOfRange
          ? `这款产品 ${product.ageMin} 到 ${product.ageMax} 岁可投`
          : d.transferToHuman
            ? customerTransferReason(d.transferItems)
            : '',
        needsReview: d.transferToHuman,
        outOfRange,
      };
    })
    .sort(
      (a, b) =>
        Number(a.outOfRange) - Number(b.outOfRange) ||
        severity(a.conclusion) - severity(b.conclusion) ||
        Number(a.needsReview) - Number(b.needsReview)
    );
}

function customerTransferReason(items: Array<{ kind: string; subject: string }>): string {
  const first = items[0];
  if (!first) return '需要核保员确认';
  if (first.kind === 'missing_info') return `「${first.subject}」的信息还不全`;
  if (first.kind === 'unlisted') return `规则里没写「${first.subject}」`;
  return '需要核保员确认';
}

/** 规则里的一档 */
export interface RuleStep {
  when: string;
  conclusion: string;
  terms: string;
  /** 客户现在就在这一档 */
  current: boolean;
}

export interface RuleLadder {
  subject: string;
  steps: RuleStep[];
}

const UNITS: Record<string, string> = { 年龄: ' 岁', 结节最大径: ' 毫米', 确诊年数: ' 年', 病情等级: ' 级', 'TI-RADS分级': ' 级' };
const YES_NO_TEXT: Record<string, [string, string]> = {
  是否服药: ['在服药', '没有服药'],
  是否有并发症: ['有并发症', '没有并发症'],
  肝功能正常: ['肝功能正常', '肝功能异常'],
  是否怀孕: ['怀孕', '没有怀孕'],
  孕期并发症: ['有孕期并发症', '没有孕期并发症'],
};

/** 把规则条件写成大白话：「收缩压大于等于140 且 小于等于159」→「收缩压 140–159」 */
export function describeClauses(clauses: DslClause[], joiner = '，'): string {
  const byField = new Map<string, DslClause[]>();
  for (const c of clauses) byField.set(c.field, [...(byField.get(c.field) || []), c]);
  return Array.from(byField)
    // 分级由血压算出，写了血压数值就不再重复分级
    .filter(([field]) => field !== '疾病' && !(field === '病情等级' && byField.has('收缩压')))
    .map(([field, list]) => {
      const unit = UNITS[field] ?? '';
      const label = field === '病情等级' ? '血压' : field === '病情程度' ? '病情' : field;
      const low = list.find((c) => c.operator === '大于等于')?.value;
      const high = list.find((c) => c.operator === '小于等于')?.value;
      const same = list.find((c) => c.operator === '等于')?.value;
      if (same !== undefined) return YES_NO_TEXT[field]?.[same === '是' ? 0 : 1] ?? `${label} ${same}${unit}`;
      if (low !== undefined && high !== undefined) return `${label} ${low}–${high}${unit}`;
      if (low !== undefined) return `${label} ${low}${unit} 或更高`;
      return `${label}不超过 ${high}${unit}`;
    })
    .join(joiner);
}

function ruleTerms(rule: RuleRecord): string {
  if (rule.conclusion === '加费承保') return rule.extraRate ? `${rule.extraRate}%` : '比例由核保员定';
  if (rule.conclusion === '除外责任') return rule.exclusionParts || '';
  if (rule.conclusion === '延期承保') return rule.deferMonths ? `${rule.deferMonths} 个月` : '';
  return '';
}

const ONLY_NAME = '只要有这种病';

function stepOfRule(rule: RuleRecord, facts: CustomerFacts, siblings: number): RuleStep {
  const when = [describeClauses(rule.andClauses), describeClauses(rule.orClauses, '，或')].filter(Boolean).join('，');
  return {
    when: when || (siblings > 1 ? '不符合上面任何一档时' : ONLY_NAME),
    conclusion: rule.conclusion,
    terms: ruleTerms(rule),
    current: evaluateSingleRule(rule, facts).matched,
  };
}

const TREE_KEYS: Record<string, keyof DiseaseOutcomeMap> = { 寿险: '寿险', 重疾险: '重疾险', 健康险: '健康险', 防癌险: '防癌险' };

/** 沿追问树走到每个结论；老师材料里“按照现症处理”的跳转分支与现症分支重复，不再列一遍 */
function stepsOfTree(tree: DiseaseTreeRecord, key: keyof DiseaseOutcomeMap, facts: CustomerFacts): RuleStep[] {
  const answers = facts.treeAnswers[tree.name] || facts.treeAnswers[normalizeDiseaseName(tree.name)] || [];
  const steps: RuleStep[] = [];
  const walk = (node: DiseaseTreeNode, path: Array<{ question: string; answer: string }>) => {
    for (const option of node.options) {
      const next = [...path, { question: node.question.replace(/[？?。；\s]+$/, ''), answer: option.label }];
      const outcome = option.results?.[key];
      if (outcome) {
        steps.push({
          when: next.map((p) => `${p.question}：${p.answer}`).join('；'),
          conclusion: outcome.conclusion,
          terms: outcome.exclusion_note,
          current: answers.length === next.length && next.every((p, i) => p.answer === answers[i]),
        });
      } else if (option.next) {
        walk(option.next, next);
      }
    }
  };
  if (tree.tree) walk(tree.tree, []);
  return steps;
}

function dedupe(steps: RuleStep[]): RuleStep[] {
  const seen = new Map<string, RuleStep>();
  for (const s of steps) {
    const key = `${s.when}|${s.conclusion}|${s.terms}`;
    const prev = seen.get(key);
    if (prev) prev.current ||= s.current;
    else seen.set(key, { ...s });
  }
  return Array.from(seen.values());
}

/** 客户的每种病（以及体重）在这个险种的规则里分哪几档；规则只写了病名、没有分档的不列 */
export function buildRuleLadders(params: {
  facts: CustomerFacts;
  productType: string;
  rules: RuleRecord[];
  diseaseTrees?: DiseaseTreeRecord[];
}): RuleLadder[] {
  const facts = normalizeCustomerFacts(params.facts);
  const trees = params.diseaseTrees || SEED_DISEASE_TREES;
  const active = params.rules.filter((r) => r.enabled && r.productType === params.productType);
  const ladders: RuleLadder[] = [];

  for (const disease of facts.diseases) {
    const key = TREE_KEYS[params.productType];
    const tree = key && trees.find((t) => normalizeDiseaseName(t.name) === disease && t.has_decision_tree);
    let steps: RuleStep[];
    if (tree) {
      steps = stepsOfTree(tree, key, facts);
    } else {
      const related = active.filter((r) => diseasesTargetedByRule(r).includes(disease));
      const detailed = related.filter((r) => [...r.andClauses, ...r.orClauses].some((c) => c.field !== '疾病'));
      const nameOnly = related.filter((r) => !detailed.includes(r));
      steps = [...detailed, ...nameOnly].map((r) => stepOfRule(r, facts, related.length));
      // 落在具体的一档里时，“不符合上面任何一档”不再算当前位置，与裁决口径一致
      if (steps.slice(0, detailed.length).some((s) => s.current)) {
        steps.slice(detailed.length).forEach((s) => (s.current = false));
      }
    }
    const unique = dedupe(steps);
    const last = unique.filter((s) => s.when.startsWith('不符合'));
    const rest = unique.filter((s) => !s.when.startsWith('不符合')).sort((a, b) => severity(a.conclusion) - severity(b.conclusion));
    if (unique.length > 1 || (unique.length === 1 && unique[0].when !== ONLY_NAME)) ladders.push({ subject: disease, steps: [...rest, ...last] });
  }

  if (facts.bmi !== undefined && facts.bmi >= 24) {
    const steps = dedupe(
      active
        .filter((r) => [...r.andClauses, ...r.orClauses].every((c) => c.field === 'BMI'))
        .map((r) => stepOfRule(r, facts, 1))
    );
    if (steps.length > 1) ladders.push({ subject: '体重（BMI）', steps });
  }
  return ladders;
}

/** 隐去身份后的一件旧案：只有年龄段、共同的疾病和结论 */
export interface PastCaseHint {
  caseNo: string;
  who: string;
  shared: string[];
  productName: string;
  conclusion: string;
  terms: string;
  reviewed: string;
}

function ageBand(age: number | undefined): string {
  return age === undefined ? '' : `${Math.floor(age / 10) * 10} 多岁`;
}

/** 本机台账里同险种、有相同疾病、而且核保员已经复核过的案件，最多 3 件；同一次咨询的不算 */
export function findPastCases(params: {
  facts: CustomerFacts;
  productType: string;
  sessionId: string;
  cases: UnderwritingCaseRecord[];
}): PastCaseHint[] {
  const mine = new Set(normalizeCustomerFacts(params.facts).diseases);
  if (mine.size === 0) return [];
  return params.cases
    .filter((c) => c.sessionId !== params.sessionId && c.productType === params.productType && c.reviewStatus !== '待复核')
    .map((c) => ({ c, shared: (c.facts.diseases || []).map(normalizeDiseaseName).filter((d) => mine.has(d)) }))
    .filter(({ shared }) => shared.length > 0)
    .sort((a, b) => b.shared.length - a.shared.length || b.c.createdAt.localeCompare(a.c.createdAt))
    .slice(0, 3)
    .map(({ c, shared }) => ({
      caseNo: c.caseNo,
      who: [ageBand(c.facts.age), c.facts.gender === '男' ? '男性' : c.facts.gender === '女' ? '女性' : ''].filter(Boolean).join('，') || '一位客户',
      shared,
      productName: c.productName,
      conclusion: c.finalConclusion,
      terms: formatTermsLine(c),
      reviewed: c.reviewStatus === '人工调整' ? '核保员调整后的结论' : '核保员已确认',
    }));
}
