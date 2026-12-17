import { evaluateSingleRule } from './engine';
import { inferOccupationClass } from './normalizer';
import type { ConclusionType, CustomerFacts, RuleRecord } from './types';

export interface OccupationClassInfo {
  level: number;
  /** 一眼看懂的叫法，代替“几类” */
  title: string;
  /** 这一类怎么认 */
  meaning: string;
  /** 常见职业：每一个都必须能被 inferOccupationClass 换算成同一类（有测试保证） */
  examples: string[];
}

/**
 * 1–6 类职业的大白话说明。保险公司按工作时出意外的可能性分类，数字越大风险越高。
 * 分类沿用 normalizer 里已有的职业换算表，各家保险公司的职业分类表略有差别，正式投保以公司为准。
 */
export const OCCUPATION_CLASSES: OccupationClassInfo[] = [
  { level: 1, title: '办公室工作，或不上班', meaning: '基本在室内，不干体力活', examples: ['公司职员', '教师', '程序员', '学生', '退休', '家庭主妇'] },
  { level: 2, title: '常在外面跑、做小生意', meaning: '要外出走动，体力活不多', examples: ['销售', '个体经营', '房产中介', '记者', '导游', '农民'] },
  { level: 3, title: '现场服务、轻度操作', meaning: '长时间站着或在现场干活', examples: ['医生', '护士', '服务员', '理发师', '质检', '健身教练'] },
  { level: 4, title: '开车、体力活、操作机器', meaning: '有一定受伤风险', examples: ['出租车司机', '厨师', '工厂工人', '水电工', '保安', '装修工'] },
  { level: 5, title: '危险性较高的工作', meaning: '重型车辆、工地、明火或高温', examples: ['货车司机', '建筑工人', '外卖骑手', '快递员', '电焊工', '船员'] },
  { level: 6, title: '高危工作', meaning: '高空、井下、爆破、救援', examples: ['高空作业', '矿工', '消防员', '潜水员', '爆破工', '高压电工'] },
];

export function occupationInfo(level: number | undefined): OccupationClassInfo | undefined {
  return OCCUPATION_CLASSES.find((c) => c.level === level);
}

/** 客户写的职业换算成哪一类；认不出来返回 undefined，由客户自己挑最接近的一类 */
export function classifyOccupation(text: string): OccupationClassInfo | undefined {
  return occupationInfo(inferOccupationClass(text));
}

/** 卡片上怎么显示：优先写职业名称，类别放在后面当注脚 */
export function describeOccupation(facts: Pick<CustomerFacts, 'occupationClass' | 'occupationName'>): string {
  if (facts.occupationClass === undefined) return '';
  const name = facts.occupationName?.trim();
  // 名称和类别对不上时（如只改了类别）以类别为准，不显示过时的职业
  const implied = name ? inferOccupationClass(name) : undefined;
  const matches = implied === undefined || implied === facts.occupationClass;
  const useful = name && matches && !/^[1-6]\s*类/.test(name) ? name : occupationInfo(facts.occupationClass)?.title;
  return useful ?? `${facts.occupationClass} 类`;
}

/** 这一类职业在当前险种的规则里会怎样：只看职业规则，不受其他信息影响 */
export function occupationOutcome(
  level: number,
  productType: string,
  rules: RuleRecord[]
): ConclusionType | null {
  const facts: CustomerFacts = { occupationClass: level, diseases: [], rawAnomalies: [], treeAnswers: {} };
  const hit = rules
    .filter((r) => r.enabled && r.productType === productType)
    .filter((r) => [...r.andClauses, ...r.orClauses].every((c) => c.field === '职业类别'))
    .find((r) => evaluateSingleRule(r, facts).matched);
  return hit ? (hit.conclusion as ConclusionType) : null;
}

/** “1 到 4 类职业”改成一句看得懂的话；要短，首页说明最多只有几行 */
export function describeOccupationLimit(max: number): string {
  if (max >= 6) return '职业不限';
  return max >= 4 ? '高危职业不可投' : '体力活和高危职业不可投';
}
