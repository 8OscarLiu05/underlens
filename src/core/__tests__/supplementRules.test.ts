import { describe, expect, it } from 'vitest';
import rulesExtraRaw from '../../../data/rules_extra.json';
import { collectRuleDiseaseNames, detectDiseases } from '../diseaseMentions';
import { COMMON_DISEASES } from '../diseaseVocabulary';
import { evaluateUnderwriting } from '../engine';
import { normalizeDiseaseName } from '../normalizer';
import { PROJECT_EXTRA_RULES } from '../projectSeed';
import { diseasesTargetedByRule } from '../ruleAssociation';
import { getSeedRules, MEDICAL_KNOWLEDGE, SEED_DISEASE_TREES } from '../seedData';
import { mergeCustomerFacts } from '../stateMachine';
import type { CustomerFacts, RuleRecord } from '../types';

const SEED = getSeedRules();
const ALL = [...SEED, ...PROJECT_EXTRA_RULES];
const PRODUCTS = ['寿险', '重疾险', '健康险', '防癌险', '意外险'];
const NEW = rulesExtraRaw.rules.filter((r) => 'since' in r) as Array<(typeof rulesExtraRaw.rules)[number] & { since: string; basis: string }>;

/** 规则表误填在疾病列的生活习惯，走是否吸烟 / 是否饮酒，不当疾病 */
const LIFESTYLE = ['吸烟', '饮酒'];
/** 有意留给核保员判断的，见 rules_extra.json 的 left_to_underwriter */
const LEFT: Record<string, string[]> = {
  寿险: ['胰腺回声增强', 'QRS时限增宽', '癌症家族史', '肿瘤家族史'],
  重疾险: ['胰腺回声增强', 'QRS时限增宽', '癌症家族史', '肿瘤家族史'],
  健康险: ['胰腺回声增强', 'QRS时限增宽', '癌症家族史', '肿瘤家族史'],
  防癌险: ['胰腺回声增强', '癌症家族史', '肿瘤家族史'],
  意外险: [],
};

function facts(extra: Partial<CustomerFacts>): CustomerFacts {
  return mergeCustomerFacts(
    { diseases: [], rawAnomalies: [], treeAnswers: {}, age: 35, gender: '男', occupationClass: 1, heightCm: 172, weightKg: 66, smoking: '否', drinking: '否', hasMedicalHistory: true },
    extra
  );
}
const judge = (productType: string, f: Partial<CustomerFacts>, rules = ALL) => evaluateUnderwriting({ productType, facts: facts(f), rules });
const isNameOnly = (r: RuleRecord) => [...r.andClauses, ...r.orClauses].every((c) => c.field === '疾病');

const DISEASES = Array.from(
  new Set(
    [
      ...ALL.flatMap(diseasesTargetedByRule),
      ...SEED_DISEASE_TREES.map((t) => t.name),
      ...COMMON_DISEASES,
      ...MEDICAL_KNOWLEDGE.map((k) => k.name),
    ].map(normalizeDiseaseName)
  )
).filter((d) => d && !LIFESTYLE.includes(d));

describe('补充规则把空档补齐', () => {
  it('五个险种里，每种病要么有规则、要么在“留给核保员”的名单里', () => {
    const wrong: string[] = [];
    for (const productType of PRODUCTS) {
      for (const d of DISEASES) {
        const kinds = judge(productType, { diseases: [d] }).transferItems.map((t) => t.kind);
        const unlisted = kinds.includes('unlisted');
        if (unlisted !== LEFT[productType].includes(d)) wrong.push(`${productType} ${d}：${kinds.join('、') || '有结论'}`);
      }
    }
    expect(wrong).toEqual([]);
  });

  it('信息填全之后，不会再出现“有规则却不在任何一档”', () => {
    const wrong: string[] = [];
    const check = (productType: string, f: Partial<CustomerFacts>) => {
      const d = judge(productType, f);
      if (d.transferItems.some((t) => t.kind === 'not_covered')) wrong.push(`${productType} ${JSON.stringify(f)}`);
    };
    for (const p of PRODUCTS) {
      for (const [systolicBp, diastolicBp] of [[118, 76], [139, 89], [140, 88], [150, 95], [159, 99], [160, 98], [150, 104], [165, 102], [185, 112]]) {
        for (const hasComplications of ['是', '否'] as const) {
          for (const onMedication of ['是', '否'] as const) check(p, { diseases: ['高血压'], systolicBp, diastolicBp, hasComplications, onMedication });
        }
      }
      for (const diseaseSeverity of ['轻度', '中度', '重度']) check(p, { diseases: ['脂肪肝'], diseaseSeverity });
      for (const diagnosisYears of [1, 5, 6, 12]) check(p, { diseases: ['癌症史'], diagnosisYears });
      for (let bmi = 15; bmi <= 45; bmi += 0.1) check(p, { heightCm: undefined, weightKg: undefined, bmi: Math.round(bmi * 10) / 10 });
    }
    expect(wrong).toEqual([]);
  });

  it('同一险种同一种病，只写病名的规则不重复：不与老师规则撞，也不自相重复', () => {
    const wrong: string[] = [];
    for (const productType of PRODUCTS) {
      const teacher = new Set(SEED.filter((r) => r.productType === productType && isNameOnly(r)).flatMap(diseasesTargetedByRule));
      const seen = new Map<string, string>();
      for (const r of PROJECT_EXTRA_RULES.filter((x) => x.productType === productType && isNameOnly(x))) {
        for (const d of diseasesTargetedByRule(r)) {
          if (teacher.has(d)) wrong.push(`${r.ruleCode} ${d} 老师已有`);
          if (seen.has(d)) wrong.push(`${r.ruleCode} ${d} 与 ${seen.get(d)} 重复`);
          seen.set(d, r.ruleCode);
        }
      }
    }
    expect(wrong).toEqual([]);
  });

  it('老师规则已经给出结论的情况，补充后只会不变；只有高血压有并发症从严', () => {
    const changed: string[] = [];
    for (const productType of PRODUCTS) {
      for (const d of DISEASES) {
        const before = judge(productType, { diseases: [d] }, SEED);
        if (before.transferToHuman || before.matchedRules.length === 0) continue;
        const after = judge(productType, { diseases: [d] });
        if (after.finalConclusion !== before.finalConclusion || after.extraRateTotal !== before.extraRateTotal) changed.push(`${productType} ${d}`);
      }
    }
    expect(changed).toEqual([]);
  });

  it('每条新规则都写明依据和口径，需要条款内容的不留空', () => {
    for (const r of NEW) {
      expect(['老师材料', '公开医学资料', '项目组口径'], r.rule_code).toContain(r.basis);
      expect(r.description, r.rule_code).toMatch(r.basis === '老师材料' ? /老师.*项目组据此补充。$/ : /处理方式为项目组的模拟口径。$/);
      if (r.conclusion === '除外责任') expect(r.exclusion_parts, r.rule_code).toBeTruthy();
      if (r.conclusion === '加费承保') expect(r.extra_rate, r.rule_code).toBeGreaterThan(0);
    }
  });

  it('恶性肿瘤在防癌险里没有一种会按标准体承保', () => {
    for (const d of ['除甲癌外的恶性肿瘤', '癌症史', '白血病', '转移瘤', '乳腺癌', '甲状腺癌', '软骨肉瘤', '神经胶质瘤', '髓母细胞瘤', '复发性黑色素瘤', '卡波西肉瘤']) {
      expect(judge('防癌险', { diseases: [d] }).finalConclusion, d).toBe('拒保');
    }
  });
});

describe('补充规则的几处口径', () => {
  it('意外险：常见病正常承保，会直接造成事故的病除外相应事故', () => {
    for (const d of ['甲状腺结节', '糖尿病', '脂肪肝', '乙肝', '胃溃疡', '过敏性鼻炎']) {
      const r = judge('意外险', { diseases: [d] });
      expect([r.finalConclusion, r.transferToHuman], d).toEqual(['标准体承保', false]);
    }
    expect(judge('意外险', { diseases: ['癫痫'] }).exclusionPartsText).toContain('抽搐');
    expect(judge('意外险', { diseases: ['抑郁症'] }).exclusionPartsText).toBe(judge('意外险', { diseases: ['精神疾病'] }).exclusionPartsText);
  });

  it('右束支传导阻滞按单独的规则判断；多束支仍按老师规则拒保', () => {
    for (const name of ['右束支传导阻滞', '完全右束支传导阻滞', '不完全右束支传导阻滞']) {
      for (const p of PRODUCTS) {
        const expected = p === '健康险' && name !== '不完全右束支传导阻滞' ? '除外责任' : '标准体承保';
        const decision = judge(p, { diseases: [name] });
        expect(decision.finalConclusion, `${p} ${name}`).toBe(expected);
        expect(decision.transferToHuman, `${p} ${name}`).toBe(false);
      }
    }
    expect(judge('健康险', { diseases: ['束支传导阻滞'] }).finalConclusion).toBe('拒保');
  });

  it('意外险高血压：160/100 以下正常承保，达到后仍按老师规则加费 20%', () => {
    expect(judge('意外险', { diseases: ['高血压'], systolicBp: 159, diastolicBp: 99 }).finalConclusion).toBe('标准体承保');
    expect(judge('意外险', { diseases: ['高血压'], systolicBp: 160, diastolicBp: 90 }).extraRateTotal).toBe(20);
  });

  it('“高血压家族史”说的是家人：本人血压超标仍要核实，不会因此放过', () => {
    const d = judge('健康险', { diseases: ['高血压家族史'], systolicBp: 170, diastolicBp: 105 });
    expect(d.finalConclusion).toBe('转人工');
    expect(d.transferItems.map((t) => t.kind)).toEqual(['unexplained_indicator']);
    expect(judge('健康险', { diseases: ['高血压家族史'] }).finalConclusion).toBe('标准体承保');
  });

  it('体检单上的异常：意外险写明不影响的不再转人工，其他险种仍转人工', () => {
    const rawAnomalies = ['胰腺回声增强', 'QRS时限增宽'];
    const accident = judge('意外险', { rawAnomalies });
    expect([accident.finalConclusion, accident.transferToHuman]).toEqual(['标准体承保', false]);
    expect(accident.riskPoints.filter((p) => p.outcome === '不影响结论').map((p) => p.subject)).toEqual(rawAnomalies);
    const health = judge('健康险', { rawAnomalies });
    expect(health.finalConclusion).toBe('转人工');
    expect(health.unmatchedAnomalies).toEqual(rawAnomalies);
  });
});

describe('补充规则里的病名在对话里能听懂', () => {
  const known = collectRuleDiseaseNames(ALL);

  it('说“我有X”只认出 X；说“没有X”不记录', () => {
    const wrong: string[] = [];
    for (const name of DISEASES.filter((d) => known.includes(d))) {
      const said = detectDiseases(`我有${name}`, known).map(normalizeDiseaseName);
      if (said.join('|') !== name) wrong.push(`${name} -> ${said.join('、')}`);
      const denied = detectDiseases(`没有${name}`, known);
      if (denied.length > 0) wrong.push(`没有${name} -> ${denied.join('、')}`);
    }
    expect(wrong).toEqual([]);
  });

  it('更长、更具体的病名不会被新补的短病名截断', () => {
    for (const [text, expected] of [
      ['我有缺铁性贫血', ['缺铁性贫血']],
      ['我有地中海贫血', ['地中海贫血']],
      ['我有慢性萎缩性胃炎', ['萎缩性胃炎']],
      ['我有过敏性鼻炎', ['过敏性鼻炎']],
      ['家族有高血压史', ['高血压家族史']],
    ] as Array<[string, string[]]>) {
      expect(detectDiseases(text, known), text).toEqual(expected);
    }
  });
});
