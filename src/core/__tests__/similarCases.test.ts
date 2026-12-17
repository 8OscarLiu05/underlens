import { describe, expect, it } from 'vitest';
import { evaluateUnderwriting } from '../engine';
import { PROJECT_EXTRA_PRODUCTS, PROJECT_EXTRA_RULES } from '../projectSeed';
import { buildUnderwritingCaseRecord } from '../reportContract';
import { getSeedRules, SEED_DISEASE_TREES, SEED_PRODUCTS } from '../seedData';
import { buildRuleLadders, compareProducts, describeClauses, findPastCases } from '../similarCases';
import type { CustomerFacts, UnderwritingCaseRecord } from '../types';

const rules = [...getSeedRules(), ...PROJECT_EXTRA_RULES];
const products = [...SEED_PRODUCTS, ...PROJECT_EXTRA_PRODUCTS];
const life = products.find((p) => p.code === 'LIFE-004')!;
const base: CustomerFacts = {
  age: 38, gender: '男', occupationClass: 1, heightCm: 172, weightKg: 66, smoking: '否', drinking: '否',
  hasMedicalHistory: true, diseases: [], rawAnomalies: [], treeAnswers: {},
};

describe('同样的情况换产品', () => {
  it('每一款的结论都等于规则引擎直接算的结果，且不含当前产品', () => {
    const facts = { ...base, diseases: ['肝内囊肿'] };
    const list = compareProducts({ facts, products, currentProductId: life.id, rules });
    expect(list).toHaveLength(products.filter((p) => p.enabled).length - 1);
    for (const row of list) {
      expect(row.conclusion).toBe(evaluateUnderwriting({ productType: row.product.productType, facts, rules }).finalConclusion);
    }
  });

  it('寿险转人工的病，在别的险种有明确结论时排在前面', () => {
    // 胰腺回声增强只有意外险写了规则，其余险种留给核保员判断
    const facts = { ...base, diseases: ['胰腺回声增强'] };
    expect(evaluateUnderwriting({ productType: '寿险', facts, rules }).finalConclusion).toBe('转人工');
    expect(compareProducts({ facts, products, currentProductId: life.id, rules })[0].needsReview).toBe(false);
  });

  it('年龄超出可投范围的产品会说明，并排到最后', () => {
    const list = compareProducts({ facts: { ...base, age: 90 }, products, currentProductId: life.id, rules });
    expect(list.at(-1)!.outOfRange).toBe(true);
    expect(list.at(-1)!.note).toContain('岁可投');
  });
});

describe('同一种病的规则档位', () => {
  it('健康险高血压列出多档，客户所在的那一档与引擎命中一致', () => {
    const facts = { ...base, diseases: ['高血压'], systolicBp: 150, diastolicBp: 95, onMedication: '否' as const, hasComplications: '否' as const };
    const ladder = buildRuleLadders({ facts, productType: '健康险', rules }).find((l) => l.subject === '高血压')!;
    expect(ladder.steps.length).toBeGreaterThan(1);
    const here = ladder.steps.filter((s) => s.current);
    expect(here.length).toBeGreaterThan(0);
    expect(here.map((s) => s.conclusion)).toContain(evaluateUnderwriting({ productType: '健康险', facts, rules }).finalConclusion);
  });

  it('规则条件写成大白话，不出现“大于等于”', () => {
    const text = describeClauses(rules.find((r) => r.ruleCode === 'UW-CC-001')!.andClauses);
    expect(text).toContain('收缩压 140–159');
    expect(text).toContain('没有服药');
    expect(text).not.toMatch(/大于等于|且/);
  });

  it('每种有追问树的病都能列出档位，答完追问后恰好落在其中一档', () => {
    for (const tree of SEED_DISEASE_TREES.filter((t) => t.tree)) {
      const facts = { ...base, diseases: [tree.name] };
      const steps = buildRuleLadders({ facts, productType: '健康险', rules }).find((l) => l.subject === tree.name)?.steps ?? [];
      expect(steps.length, tree.name).toBeGreaterThan(1);
      expect(steps.some((s) => s.current), tree.name).toBe(false);
    }
  });

  it('全部规则都能写成大白话', () => {
    for (const r of rules) {
      const text = describeClauses([...r.andClauses, ...r.orClauses]);
      expect(text).not.toMatch(/undefined|NaN|大于等于|小于等于/);
    }
  });
});

describe('复核过的类似旧案', () => {
  const makeCase = (over: Partial<UnderwritingCaseRecord>, facts: CustomerFacts): UnderwritingCaseRecord => ({
    ...buildUnderwritingCaseRecord({
      caseNo: 'UW-1', sessionId: 'SES-old', taskId: 'T', product: life, facts,
      decision: evaluateUnderwriting({ productType: '寿险', facts, rules }),
    }),
    reviewStatus: '已确认',
    ...over,
  });
  const facts = { ...base, customerName: '王小明', customerPhone: '13800001234', diseases: ['肝内囊肿'] };
  const find = (cases: UnderwritingCaseRecord[]) => findPastCases({ facts, productType: '寿险', sessionId: 'SES-now', cases });

  it('不露出姓名、手机号和具体年龄', () => {
    const text = JSON.stringify(find([makeCase({}, facts)]));
    expect(text).toContain('30 多岁');
    expect(text).not.toMatch(/王小明|1380|38 ?岁/);
  });

  it('待复核、别的险种、没有共同疾病、同一次咨询的都不算', () => {
    expect(find([makeCase({ reviewStatus: '待复核' }, facts)])).toEqual([]);
    expect(find([makeCase({ productType: '健康险' }, facts)])).toEqual([]);
    expect(find([makeCase({}, { ...facts, diseases: ['痛风'] })])).toEqual([]);
    expect(find([makeCase({ sessionId: 'SES-now' }, facts)])).toEqual([]);
  });
});
