import { evaluateClause, getFactValueForField } from './clauseEval';
import { normalizeDiseaseName } from './normalizer';
import type { CustomerFacts, DslClause, RuleRecord } from './types';

/**
 * 规则与疾病的关联。
 *
 * 规则库里有两种写法：一种写明「疾病 患有 X」，另一种只写指标（如「收缩压≥160 或 舒张压≥100」）。
 * 只看规则里有没有「疾病」字段，会把第二种规则命中的疾病误判成“没有规则覆盖”，
 * 所以这里统一给出「一条规则针对哪些疾病」，供裁决、缺失信息判断和报告共用。
 */

/** 能明确指向某种疾病的指标字段。结节最大径、服药、并发症等多种病都会用到，不能单独指向某一种病 */
export const INDICATOR_DISEASES: Record<string, string[]> = {
  收缩压: ['高血压'],
  舒张压: ['高血压'],
  空腹血糖: ['糖尿病', '1型糖尿病', '空腹血糖受损'],
  'TI-RADS分级': ['甲状腺结节'],
  乙肝状态: ['乙肝', '乙肝病毒携带者'],
  是否怀孕: ['妊娠'],
  孕期并发症: ['妊娠'],
};

/** 某种疾病对应的指标字段，报告里列客户实际数据时用 */
export function indicatorFieldsOf(disease: string): string[] {
  const fields = Object.keys(INDICATOR_DISEASES).filter((f) => INDICATOR_DISEASES[f].includes(disease));
  return disease === '高血压' ? ['病情等级', ...fields] : fields;
}

type RuleClauses = Pick<RuleRecord, 'andClauses' | 'orClauses'>;

function diseaseClauseValue(clause: DslClause): string | null {
  return clause.field === '疾病' && clause.operator === '患有' ? normalizeDiseaseName(String(clause.value)) : null;
}

function diseasesFromClauses(clauses: DslClause[]): string[] {
  return clauses.map(diseaseClauseValue).filter((d): d is string => Boolean(d));
}

function diseasesFromIndicators(clauses: DslClause[]): string[] {
  return clauses.flatMap((c) => INDICATOR_DISEASES[c.field] || []);
}

/** 这条规则针对的疾病：写明了疾病就以疾病为准，否则由指标推断 */
export function diseasesTargetedByRule(rule: RuleClauses): string[] {
  const clauses = [...(rule.andClauses || []), ...(rule.orClauses || [])];
  const explicit = diseasesFromClauses(clauses);
  return Array.from(new Set(explicit.length > 0 ? explicit : diseasesFromIndicators(clauses)));
}

/**
 * 规则命中后，实际关联到客户的哪些疾病。
 * 只认真正成立的条件：「A 或 B」的规则因 A 命中时，不算覆盖了 B。
 */
export function diseasesHitByRule(rule: RuleClauses, facts: CustomerFacts): string[] {
  const held = [...(rule.andClauses || []), ...(rule.orClauses || [])].filter(
    (c) => evaluateClause(c, facts).matched
  );
  const explicit = diseasesFromClauses(held);
  if (explicit.length > 0) return Array.from(new Set(explicit));

  const inferred = Array.from(new Set(diseasesFromIndicators(held)));
  const declared = inferred.filter((d) => facts.diseases.includes(d));
  // 客户没有告知这种病、只有指标异常时，归到该指标的首要疾病
  return declared.length > 0 ? declared : inferred.slice(0, 1);
}

export interface RuleOpenState {
  /** matched：已成立；open：还缺信息，补充后可能成立；closed：已知信息已经排除了这条规则 */
  state: 'matched' | 'open' | 'closed';
  /** open 时还缺哪些字段 */
  missingFields: string[];
}

/** 用已知信息判断一条规则是成立、已排除，还是缺信息无法判断 */
export function assessRule(rule: RuleClauses, facts: CustomerFacts): RuleOpenState {
  const missing = new Set<string>();
  const isUnknown = (c: DslClause) => {
    const value = getFactValueForField(facts, c.field);
    return value === undefined || value === null || value === '';
  };

  for (const clause of rule.andClauses || []) {
    if (isUnknown(clause)) missing.add(clause.field);
    else if (!evaluateClause(clause, facts).matched) return { state: 'closed', missingFields: [] };
  }

  const orClauses = rule.orClauses || [];
  if (orClauses.length > 0 && !orClauses.some((c) => evaluateClause(c, facts).matched)) {
    const unknown = orClauses.filter(isUnknown);
    if (unknown.length === 0) return { state: 'closed', missingFields: [] };
    for (const c of unknown) missing.add(c.field);
  }

  return missing.size > 0 ? { state: 'open', missingFields: Array.from(missing) } : { state: 'matched', missingFields: [] };
}

/**
 * 血压分级由血压自动算出：缺血压时提示补血压，不单独提示缺分级；
 * 血压已知却没有分级，说明血压在正常范围（如服药后控制良好），不算缺信息
 */
export function simplifyMissingFields(fields: string[], disease: string, facts: CustomerFacts): string[] {
  const set = new Set(fields);
  if (disease === '高血压' && set.delete('病情等级')) {
    if (facts.systolicBp === undefined) set.add('收缩压');
    if (facts.diastolicBp === undefined) set.add('舒张压');
  }
  return Array.from(set);
}
