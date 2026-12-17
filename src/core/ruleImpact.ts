import { COMMON_DISEASES } from './diseaseVocabulary';
import { getFieldSchema } from './dsl';
import { evaluateUnderwriting } from './engine';
import { normalizeCustomerFacts, normalizeDiseaseName } from './normalizer';
import { formatTermsLine } from './policyTerms';
import { MEDICAL_KNOWLEDGE } from './seedData';
import type { CustomerFacts, DiseaseTreeRecord, RuleRecord, UnderwritingCaseRecord, UnderwritingDecision } from './types';

/**
 * 改规则先看影响：保存前，把台账里的旧案件、常见病、以及卡在规则门槛两边的客户，
 * 用改前和改后的规则各算一遍，列出结论会变的。只试算，不改动任何旧案件。
 */
export interface ImpactRow {
  key: string;
  who: string;
  before: string;
  after: string;
  /** 来自台账的案件才有 */
  caseNo?: string;
}

export interface RuleImpact {
  cases: ImpactRow[];
  samples: ImpactRow[];
  checkedCases: number;
  checkedSamples: number;
}

/** 由“字段 → 填的值”拼出一份客户信息；规则编辑页的“试一试”也用它 */
export function factsFromFields(values: Record<string, string>): CustomerFacts {
  const facts: CustomerFacts = { diseases: [], rawAnomalies: [], treeAnswers: {} };
  const num: Record<string, keyof CustomerFacts> = {
    年龄: 'age',
    职业类别: 'occupationClass',
    BMI: 'bmi',
    伤残等级: 'disabilityGrade',
    病情等级: 'diseaseGrade',
    确诊年数: 'diagnosisYears',
    收缩压: 'systolicBp',
    舒张压: 'diastolicBp',
    'TI-RADS分级': 'tiRadsGrade',
    结节最大径: 'noduleMaxDiameterMm',
    空腹血糖: 'fastingGlucose',
  };
  const text: Record<string, keyof CustomerFacts> = {
    爱好: 'hobby',
    是否怀孕: 'isPregnant',
    孕期并发症: 'pregnancyComplications',
    病情程度: 'diseaseSeverity',
    是否服药: 'onMedication',
    是否有并发症: 'hasComplications',
    乙肝状态: 'hbvStatus',
    肝功能正常: 'liverFunctionNormal',
  };
  for (const [field, raw] of Object.entries(values)) {
    const value = raw.trim();
    if (!value) continue;
    if (field === '疾病') facts.diseases = value.split(/[，,、\s]+/).filter(Boolean);
    else if (num[field]) Object.assign(facts, { [num[field]]: Number(value) });
    else if (text[field]) Object.assign(facts, { [text[field]]: value });
  }
  return facts;
}

/** 除了要看的那一项，其余都健康的成年人 */
const HEALTHY: CustomerFacts = {
  age: 35,
  gender: '男',
  occupationClass: 1,
  heightCm: 172,
  weightKg: 66,
  smoking: '否',
  drinking: '否',
  hasMedicalHistory: false,
  diseases: [],
  rawAnomalies: [],
  treeAnswers: {},
};

const withBase = (facts: CustomerFacts): CustomerFacts => {
  const given = Object.fromEntries(Object.entries(facts).filter(([, v]) => v !== undefined));
  const base = { ...HEALTHY, ...given } as CustomerFacts;
  // 直接给了 BMI 时不能再用身高体重，否则会被算回去
  if (facts.bmi !== undefined) {
    base.heightCm = undefined;
    base.weightKg = undefined;
  }
  if (base.diseases.length > 0) base.hasMedicalHistory = true;
  if (base.isPregnant === '是') base.gender = '女';
  return base;
};

const step = (field: string) => (field === 'BMI' || field === '空腹血糖' ? 0.1 : 1);
const round1 = (n: number) => Math.round(n * 10) / 10;

/** 照着一条规则造几位客户：刚好命中的（条件都是“大于等于、小于等于、等于”，取门槛值就成立），以及每个数值门槛两边各差一点的 */
function probesOfRule(rule: RuleRecord): Array<{ who: string; facts: CustomerFacts }> {
  const and = rule.andClauses.filter((c) => String(c.value).trim());
  const or = rule.orClauses.filter((c) => String(c.value).trim());
  const variants = or.length > 0 ? or.map((c) => [...and, c]) : [and];
  const probes: Array<{ who: string; facts: CustomerFacts }> = [];
  for (const clauses of variants) {
    const base: Record<string, string> = {};
    for (const c of clauses) base[c.field] = String(c.value);
    const push = (values: Record<string, string>) => {
      const who = Object.entries(values)
        .map(([f, v]) => (f === '疾病' ? `有${v}` : `${f} ${v}`))
        .join('，');
      if (who) probes.push({ who, facts: withBase(factsFromFields(values)) });
    };
    push(base);
    for (const c of clauses) {
      if (getFieldSchema(c.field)?.type !== 'number') continue;
      for (const delta of [-1, 0, 1]) push({ ...base, [c.field]: String(round1(Number(c.value) + delta * step(c.field))) });
    }
  }
  return probes;
}

const describe = (d: UnderwritingDecision) => {
  const terms = formatTermsLine({
    extraRateInfo: d.extraRateInfo,
    exclusionParts: d.exclusionPartsText,
    deferMonthsInfo: d.deferMonthsInfo,
  });
  return [d.finalConclusion, terms, d.transferToHuman && d.finalConclusion !== '转人工' ? '待核保员确认' : '']
    .filter(Boolean)
    .join('，');
};

const COMMON = Array.from(new Set([...COMMON_DISEASES, ...MEDICAL_KNOWLEDGE.map((k) => k.name)].map(normalizeDiseaseName)));

export function previewRuleImpact(params: {
  /** 改之前的规则；新建时没有 */
  before?: RuleRecord;
  /** 改之后的规则；删除时没有 */
  after?: RuleRecord;
  rules: RuleRecord[];
  cases: UnderwritingCaseRecord[];
  diseaseTrees?: DiseaseTreeRecord[];
}): RuleImpact {
  const { before, after, rules, cases, diseaseTrees } = params;
  const types = new Set([before?.productType, after?.productType].filter((t): t is string => Boolean(t)));
  const code = before?.ruleCode ?? after?.ruleCode;
  const nextRules = rules.filter((r) => r.ruleCode !== code);
  if (after) nextRules.push(after);

  const impact: RuleImpact = { cases: [], samples: [], checkedCases: 0, checkedSamples: 0 };
  for (const productType of types) {
    const oldSet = rules.filter((r) => r.productType === productType);
    const newSet = nextRules.filter((r) => r.productType === productType);
    const compare = (facts: CustomerFacts) => {
      const run = (set: RuleRecord[]) => describe(evaluateUnderwriting({ productType, facts, rules: set, diseaseTrees }));
      const pair = { before: run(oldSet), after: run(newSet) };
      return pair.before === pair.after ? null : pair;
    };

    for (const c of cases) {
      if (c.productType !== productType) continue;
      impact.checkedCases += 1;
      const pair = compare(c.facts);
      if (pair) impact.cases.push({ key: c.caseNo, who: `${c.customerName}，${c.productName}`, caseNo: c.caseNo, ...pair });
    }

    const seen = new Set<string>();
    const samples = [
      ...COMMON.map((d) => ({ who: `有${d}`, facts: withBase({ diseases: [d], rawAnomalies: [], treeAnswers: {} }) })),
      ...[before, after].flatMap((r) => (r && r.productType === productType ? probesOfRule(r) : [])),
    ];
    for (const s of samples) {
      const key = `${productType}|${JSON.stringify(normalizeCustomerFacts(s.facts))}`;
      if (seen.has(key)) continue;
      seen.add(key);
      impact.checkedSamples += 1;
      const pair = compare(s.facts);
      if (pair) impact.samples.push({ key, who: types.size > 1 ? `${productType}，${s.who}` : s.who, ...pair });
    }
  }
  return impact;
}

/** 写进修改记录的一句话 */
export function describeImpact(impact: RuleImpact): string {
  if (impact.cases.length === 0 && impact.samples.length === 0) return '试算没有发现结论变化';
  const parts = [
    impact.cases.length > 0 && `${impact.cases.length} 件旧案件`,
    impact.samples.length > 0 && `${impact.samples.length} 种常见情况`,
  ].filter(Boolean);
  return `按新规则重算，${parts.join('、')}的结论会变`;
}
