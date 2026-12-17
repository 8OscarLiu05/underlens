import { describe, expect, it } from 'vitest';
import { customerRuleTitle, explainDecisionForCustomer } from '../customerExplain';
import { evaluateUnderwriting } from '../engine';
import { PROJECT_EXTRA_RULES } from '../projectSeed';
import { getSeedRules } from '../seedData';
import { mergeCustomerFacts } from '../stateMachine';
import type { CustomerFacts, MatchedRuleDetail } from '../types';

const RULES = [...getSeedRules(), ...PROJECT_EXTRA_RULES];

function facts(extra: Partial<CustomerFacts>): CustomerFacts {
  return mergeCustomerFacts(
    {
      diseases: [],
      rawAnomalies: [],
      treeAnswers: {},
      age: 35,
      gender: '男',
      heightCm: 175,
      weightKg: 68,
      occupationClass: 1,
      smoking: '否',
      drinking: '否',
    },
    extra
  );
}

describe('把核保结论翻译成大白话', () => {
  it('标准体：可以按正常价格投保', () => {
    const d = evaluateUnderwriting({ productType: '寿险', facts: facts({}), rules: RULES });
    expect(explainDecisionForCustomer(d).meaning).toContain('正常价格');
  });

  it('加费 + 除外同时出现时两件事都说清楚', () => {
    const d = evaluateUnderwriting({
      productType: '健康险',
      facts: facts({ heightCm: 180.5, weightKg: 94.5, diseases: ['脂肪肝'], diseaseSeverity: '轻度' }),
      rules: RULES,
    });
    const text = explainDecisionForCustomer(d).meaning;
    expect(text).toContain('保费比标准价格高 15%');
    expect(text).toContain('脂肪肝及其并发症');
    expect(text).toContain('其他情况照常保障');
  });

  it('拒保：说明只是这一款产品，并给出换险种或人工评估的出路', () => {
    const d = evaluateUnderwriting({
      productType: '健康险',
      facts: facts({ diseases: ['甲状腺结节'], tiRadsGrade: 4 }),
      rules: RULES,
    });
    const e = explainDecisionForCustomer(d);
    expect(d.finalConclusion).toBe('拒保');
    expect(e.meaning).toContain('不代表其他保险都买不了');
    expect(e.nextStep).toContain('防癌险');
  });

  it('延期：写明多久后再申请，且说明延期不是拒绝', () => {
    const d = evaluateUnderwriting({
      productType: '寿险',
      facts: facts({ diseases: ['高血压'], systolicBp: 185, diastolicBp: 112, hasComplications: '否' }),
      rules: RULES,
    });
    const e = explainDecisionForCustomer(d);
    expect(e.meaning).toContain('6 个月后');
    expect(e.meaning).toContain('延期不是拒绝');
  });

  it('需要人工确认时去掉“建议转人工”套话，只留原因', () => {
    const d = evaluateUnderwriting({
      productType: '健康险',
      facts: facts({ diseases: ['胰腺回声增强'] }),
      rules: RULES,
    });
    const e = explainDecisionForCustomer(d);
    expect(e.needsReview).toBe(true);
    expect(e.reviewReasons.join('')).not.toMatch(/建议转人工/);
  });

  it('带英文或连字符的内部规则名，给客户看描述', () => {
    const hit = {
      ruleName: '甲状腺结节-thyroid nodule-医疗',
      description: '甲状腺结节-thyroid nodule-医疗',
    } as MatchedRuleDetail;
    expect(customerRuleTitle(hit)).toBe('甲状腺结节');
    expect(customerRuleTitle({ ruleName: '甲状腺结节TI-RADS3级除外规则', description: 'x' } as MatchedRuleDetail)).toBe(
      '甲状腺结节TI-RADS3级除外规则'
    );
    expect(customerRuleTitle({ ruleName: 'BMI偏高加费承保规则', description: 'x' } as MatchedRuleDetail)).toBe(
      'BMI偏高加费承保规则'
    );
  });
});
