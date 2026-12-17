import { describe, expect, it } from 'vitest';
import { parseConditionExpr } from '../dsl';
import { evaluateUnderwriting } from '../engine';
import { PROJECT_EXTRA_RULES } from '../projectSeed';
import { assessRule, diseasesHitByRule, diseasesTargetedByRule } from '../ruleAssociation';
import { getSeedRules } from '../seedData';
import { mergeCustomerFacts } from '../stateMachine';
import type { CustomerFacts, RuleRecord } from '../types';

const SEED = getSeedRules();
const ALL = [...SEED, ...PROJECT_EXTRA_RULES];

function facts(extra: Partial<CustomerFacts>): CustomerFacts {
  return mergeCustomerFacts(
    { diseases: [], rawAnomalies: [], treeAnswers: {}, age: 40, gender: '男', occupationClass: 1, heightCm: 175, weightKg: 66, smoking: '否', drinking: '否', hasMedicalHistory: false },
    extra
  );
}
function rule(code: string, productType: string, expr: string, conclusion: string, extra: Partial<RuleRecord> = {}): RuleRecord {
  return { ...SEED[0], ruleCode: code, ruleName: code, productType, conditionExpr: expr, ...parseConditionExpr(expr), conclusion, extraRate: null, exclusionParts: '', deferMonths: null, description: code, priority: 5, enabled: true, ...extra };
}
const judge = (productType: string, f: Partial<CustomerFacts>, rules = ALL) =>
  evaluateUnderwriting({ productType, facts: facts(f), rules });

describe('老师课程示例：定期寿险家庭版 高血压 160/100', () => {
  const teacherCase: Partial<CustomerFacts> = {
    age: 38, gender: '男', occupationClass: 1, heightCm: 182, weightKg: 93,
    diseases: ['高血压'], systolicBp: 160, diastolicBp: 100, onMedication: '是', hasComplications: '否',
  };

  it.each([['只有老师规则库', SEED], ['含项目组补充规则', ALL]])('%s：加费 20%，不转人工', (_n, rules) => {
    const d = judge('寿险', teacherCase, rules as RuleRecord[]);
    expect(d.finalConclusion).toBe('加费承保');
    expect(d.extraRateTotal).toBe(20);
    expect(d.transferToHuman).toBe(false);
    expect(d.transferReasons).toEqual([]);
    expect(d.matchedRules.map((r) => r.ruleName)).toEqual(['高血压核保规则']);
    expect(d.matchedRules[0].relatedDiseases).toEqual(['高血压']);
    expect(d.riskPoints.find((p) => p.subject === '高血压')).toMatchObject({
      status: '已确认', outcome: '加费承保 20%', data: expect.arrayContaining(['收缩压: 160', '舒张压: 100']),
    });
  });

  it('另有独立的转人工依据时仍然转人工，但原因只写真正的依据', () => {
    const d = judge('寿险', { ...teacherCase, diseases: ['高血压', '梅尼埃病'] });
    expect(d.finalConclusion).toBe('加费承保');
    expect(d.transferToHuman).toBe(true);
    expect(d.transferItems.map((t) => [t.kind, t.subject])).toEqual([['unlisted', '梅尼埃病']]);
    expect(d.transferReasons.join()).not.toContain('高血压');
  });
});

describe('规则与疾病的关联', () => {
  it('写明疾病的以疾病为准，只写指标的由指标推断，与疾病无关的为空', () => {
    expect(diseasesTargetedByRule(parseConditionExpr('收缩压大于等于160 或 舒张压大于等于100'))).toEqual(['高血压']);
    expect(diseasesTargetedByRule(parseConditionExpr('疾病患有甲状腺结节 且 结节最大径小于等于10'))).toEqual(['甲状腺结节']);
    expect(diseasesTargetedByRule(parseConditionExpr('BMI大于等于33'))).toEqual([]);
    expect(diseasesTargetedByRule(parseConditionExpr('年龄大于等于66'))).toEqual([]);
  });

  it('“A 或 B”的规则因 A 命中时，不算覆盖 B', () => {
    const r = parseConditionExpr('疾病患有脂肪肝 或 疾病患有冠心病');
    expect(diseasesHitByRule(r, facts({ diseases: ['脂肪肝', '高血压'] }))).toEqual(['脂肪肝']);
  });

  it('区分：成立、已被排除、缺信息', () => {
    const r = parseConditionExpr('疾病患有高血压 且 病情等级等于2 且 是否有并发症等于否');
    expect(assessRule(r, facts({ diseases: ['高血压'], systolicBp: 165, hasComplications: '否' })).state).toBe('matched');
    expect(assessRule(r, facts({ diseases: ['高血压'], systolicBp: 150 })).state).toBe('closed');
    expect(assessRule(r, facts({ diseases: ['高血压'], systolicBp: 165 }))).toEqual({ state: 'open', missingFields: ['是否有并发症'] });
  });

  it('核保师新增的只写空腹血糖的规则，命中后同样算覆盖糖尿病', () => {
    const custom = rule('T-GLU', '意外险', '空腹血糖大于等于7', '加费承保', { extraRate: 10 });
    const d = judge('意外险', { diseases: ['糖尿病'], fastingGlucose: 8 }, [...SEED, custom]);
    expect(d.matchedRules.map((r) => r.ruleCode)).toEqual(['T-GLU']);
    expect(d.transferToHuman).toBe(false);
  });

  it('只写指标的规则也参与同病种加费去重', () => {
    const custom = rule('T-BP', '健康险', '收缩压大于等于160', '加费承保', { extraRate: 30 });
    const d = judge('健康险', { diseases: ['高血压'], systolicBp: 165, diastolicBp: 102, onMedication: '是', hasComplications: '否' }, [...ALL, custom]);
    expect(d.extraRateTotal).toBe(30);
  });
});

describe('转人工原因分得清', () => {
  it('缺信息：列出缺什么；结论不能是标准体', () => {
    const d = judge('寿险', { diseases: ['高血压'] });
    expect(d.finalConclusion).toBe('转人工');
    expect(d.transferItems[0].kind).toBe('missing_info');
    expect(d.missingItems[0]).toContain('收缩压');
  });

  it('有规则但不在自动档位，与规则库没有收录，说法不同', () => {
    expect(judge('意外险', { diseases: ['高血压'], systolicBp: 150, diastolicBp: 95 }, SEED).transferItems[0].kind).toBe('not_covered');
    expect(judge('意外险', { diseases: ['梅尼埃病'] }).transferItems[0].kind).toBe('unlisted');
  });

  it('吃药后血压正常的高血压，不提示缺少血压', () => {
    const normal: Partial<CustomerFacts> = { diseases: ['高血压'], systolicBp: 128, diastolicBp: 80, onMedication: '是', hasComplications: '否' };
    const d = judge('寿险', normal, [...SEED, ...PROJECT_EXTRA_RULES.filter((r) => r.ruleCode <= 'UW-PX-108')]);
    expect(d.transferItems.map((t) => t.kind)).toEqual(['not_covered']);
    expect(d.missingItems).toEqual([]);
    // 项目组补充后，控制良好的高血压有自己的一档
    expect(judge('寿险', normal).finalConclusion).toBe('标准体承保');
  });

  it('只凭病名命中笼统规则、还缺分级信息时，结论标为暂定', () => {
    const d = judge('健康险', { diseases: ['甲状腺结节'], tiRadsGrade: 3 });
    expect(d.finalConclusion).toBe('拒保');
    expect(d.transferItems[0]).toMatchObject({ kind: 'missing_info', subject: '甲状腺结节' });
    expect(d.riskPoints[0].status).toBe('待确认');
    const full = judge('健康险', { diseases: ['甲状腺结节'], tiRadsGrade: 3, noduleMaxDiameterMm: 8 });
    expect(full.finalConclusion).toBe('除外责任');
    expect(full.transferToHuman).toBe(false);
  });

  it('血压、血糖明显异常但没告知疾病：不能直接标准体', () => {
    const bp = judge('健康险', { systolicBp: 170, diastolicBp: 110 });
    expect(bp.finalConclusion).toBe('转人工');
    expect(bp.transferItems[0].kind).toBe('unexplained_indicator');
    expect(judge('健康险', { fastingGlucose: 11 }).transferItems[0].subject).toBe('糖尿病');
    // 寿险规则只看血压数值，没告知疾病也能直接判定
    const life = judge('寿险', { systolicBp: 165, diastolicBp: 95 });
    expect(life.extraRateTotal).toBe(20);
    expect(life.transferToHuman).toBe(false);
    // 防癌险对高血压本来就按标准体，不必为此转人工
    expect(judge('防癌险', { systolicBp: 165, diastolicBp: 95 }).finalConclusion).toBe('标准体承保');
    expect(judge('健康险', { systolicBp: 128, diastolicBp: 82, fastingGlucose: 5.2 }).finalConclusion).toBe('标准体承保');
  });

  it('BMI 落在两档规则之间时转人工，低于起点则正常承保', () => {
    expect(judge('健康险', { heightCm: undefined, weightKg: undefined, bmi: 32.5 }, SEED).transferItems[0]).toMatchObject({ kind: 'not_covered', subject: 'BMI' });
    expect(judge('健康险', { heightCm: undefined, weightKg: undefined, bmi: 32.5 }).extraRateTotal).toBe(20);
    expect(judge('健康险', { heightCm: undefined, weightKg: undefined, bmi: 32 }).extraRateTotal).toBe(15);
    expect(judge('健康险', { heightCm: undefined, weightKg: undefined, bmi: 26 }).finalConclusion).toBe('标准体承保');
  });

  it('规则本身要求转人工时写明是哪条规则', () => {
    const d = judge('寿险', { diseases: ['痔疮'] }, [...SEED.filter((r) => !r.conditionExpr.includes('痔疮')), rule('T-MAN', '寿险', '疾病患有痔疮', '转人工')]);
    expect(d.transferItems.map((t) => t.kind)).toEqual(['rule_requires']);
    expect(d.transferReasons[0]).toContain('T-MAN');
  });

  it('同一种病命中结论不同的规则：按最严处理并写明取舍', () => {
    const d = judge('寿险', { diseases: ['高血压'], systolicBp: 185, diastolicBp: 112, onMedication: '是', hasComplications: '否' });
    expect(d.finalConclusion).toBe('延期承保');
    expect(d.riskPoints[0].note).toContain('按最严格的“延期承保”处理');
    expect(d.transferToHuman).toBe(false);
  });

  it('寿险“乙肝”能对上规则库的“乙型病毒性肝炎”', () => {
    const d = judge('寿险', { diseases: ['乙肝'] });
    expect(d.finalConclusion).toBe('延期承保');
    expect(d.transferItems).toEqual([]);
  });
});

describe('全部规则不再自相矛盾', () => {
  it('任何一条单疾病规则命中后，不会再说这种病没有覆盖；标准体不会同时转人工', () => {
    for (const product of ['寿险', '重疾险', '健康险', '意外险', '防癌险']) {
      const diseases = new Set(ALL.filter((r) => r.productType === product).flatMap(diseasesTargetedByRule));
      for (const disease of diseases) {
        const d = judge(product, { diseases: [disease] });
        const covered = new Set(d.matchedRules.flatMap((r) => r.relatedDiseases || []));
        for (const t of d.transferItems) {
          if (covered.has(t.subject)) expect(['missing_info', 'rule_requires'], `${product} ${disease}`).toContain(t.kind);
        }
        if (d.finalConclusion === '标准体承保') expect(d.transferToHuman, `${product} ${disease}`).toBe(false);
        if (d.transferToHuman) expect(d.transferReasons.length, `${product} ${disease}`).toBeGreaterThan(0);
      }
    }
  });
});
