import { describe, expect, it } from 'vitest';
import { detectDiseases } from '../diseaseMentions';
import { evaluateUnderwriting } from '../engine';
import { formatHitEvidence } from '../reportContract';
import { PROJECT_EXTRA_RULES } from '../projectSeed';
import { getSeedRules } from '../seedData';
import {
  bindPendingYesNoAnswer,
  computeNextDialogAction,
  createInitialDialogState,
  mergeCustomerFacts,
} from '../stateMachine';
import type { CustomerFacts } from '../types';

const ALL_RULES = getSeedRules();

function baseFacts(extra: Partial<CustomerFacts>): CustomerFacts {
  return {
    diseases: [],
    rawAnomalies: [],
    treeAnswers: {},
    age: 35,
    gender: '男',
    heightCm: 175,
    weightKg: 70,
    occupationClass: 2,
    smoking: '否',
    drinking: '否',
    ...extra,
  };
}

describe('同病种具体规则优先于笼统规则', () => {
  it('甲状腺结节 TI-RADS 3 级 8mm：健康险以 UW-CC-003 除外为准，UW-CC-278 拒保被取代并留痕', () => {
    const decision = evaluateUnderwriting({
      productType: '健康险',
      facts: baseFacts({ diseases: ['甲状腺结节'], tiRadsGrade: 3, noduleMaxDiameterMm: 8 }),
      rules: ALL_RULES,
    });
    const codes = decision.matchedRules.map((r) => r.ruleCode);
    expect(codes).toContain('UW-CC-003');
    expect(codes).not.toContain('UW-CC-278');
    expect(decision.finalConclusion).toBe('除外责任');

    const specific = decision.matchedRules.find((r) => r.ruleCode === 'UW-CC-003');
    expect(specific?.overriddenRules?.some((s) => s.startsWith('UW-CC-278'))).toBe(true);
    expect(formatHitEvidence(specific!)).toContain('已取代 UW-CC-278');
    expect(formatHitEvidence(specific!)).toContain('只看病名的笼统规则');
  });

  it('没有命中任何具体规则时，笼统规则照常兜底（结节 15mm 超出 3 级除外档位 → 拒保）', () => {
    const decision = evaluateUnderwriting({
      productType: '健康险',
      facts: baseFacts({ diseases: ['甲状腺结节'], tiRadsGrade: 3, noduleMaxDiameterMm: 15 }),
      rules: ALL_RULES,
    });
    expect(decision.matchedRules.map((r) => r.ruleCode)).toContain('UW-CC-278');
    expect(decision.finalConclusion).toBe('拒保');
  });

  it('不同疾病之间仍取最严结论：甲状腺结节被取代后，另一种病的拒保照常生效', () => {
    const decision = evaluateUnderwriting({
      productType: '健康险',
      facts: baseFacts({
        diseases: ['甲状腺结节', '慢性阻塞性肺疾病'],
        tiRadsGrade: 3,
        noduleMaxDiameterMm: 8,
      }),
      rules: ALL_RULES,
    });
    expect(decision.matchedRules.map((r) => r.ruleCode)).not.toContain('UW-CC-278');
    expect(decision.finalConclusion).toBe('拒保');
  });

  it('没有被取代时，命中要素文字与原来一致', () => {
    const decision = evaluateUnderwriting({
      productType: '健康险',
      facts: baseFacts({ heightCm: 160, weightKg: 70 }),
      rules: ALL_RULES,
    });
    const bmiHit = decision.matchedRules.find((r) => r.hitFacts.some((f) => f.startsWith('BMI=')));
    expect(bmiHit).toBeDefined();
    expect(bmiHit!.overriddenRules).toBeUndefined();
    expect(formatHitEvidence(bmiHit!)).toBe(bmiHit!.hitFacts.join('，'));
  });
});

describe('补充病灶细节不再被当成新病名', () => {
  it('已登记甲状腺结节后说“最大结节8毫米”“两个结节”，不新增疾病', () => {
    expect(detectDiseases('TI-RADS 3级，最大结节8毫米', [], ['甲状腺结节'])).toEqual([]);
    expect(detectDiseases('有两个结节，都是3级', [], ['甲状腺结节'])).toEqual([]);
    expect(detectDiseases('其中最大的结节6mm', [], ['甲状腺结节'])).toEqual([]);
  });

  it('首次提到的具体病名照常识别', () => {
    expect(detectDiseases('体检查出甲状腺结节')).toContain('甲状腺结节');
  });
});

describe('单独追问是/否时，简短答复落到对应槽位', () => {
  const hypertensionFacts = mergeCustomerFacts(baseFacts({}), {
    diseases: ['高血压'],
    systolicBp: 150,
    diastolicBp: 95,
    onMedication: '是',
  });

  it('追问「是否有并发症」时挂上待答槽位，回答“否”后落为 hasComplications=否', () => {
    const action = computeNextDialogAction({
      productType: '健康险',
      facts: hypertensionFacts,
      state: createInitialDialogState(),
      turnCount: 1,
      // 在服药的 1 级高血压只有项目组补充规则区分并发症；只用老师规则库时，问并发症不影响结论，不会问
      rules: [...ALL_RULES, ...PROJECT_EXTRA_RULES],
    });
    expect(action.quickOptions).toEqual(['是', '否']);
    expect(action.nextState.pendingYesNoSlot).toBe('是否有并发症');

    expect(bindPendingYesNoAnswer('否', action.nextState)).toEqual({ hasComplications: '否' });
    expect(bindPendingYesNoAnswer('没有。', action.nextState)).toEqual({ hasComplications: '否' });
    expect(bindPendingYesNoAnswer('有', action.nextState)).toEqual({ hasComplications: '是' });
  });

  it('带其他内容的句子或没有待答槽位时不落位', () => {
    expect(bindPendingYesNoAnswer('否，不过我还有糖尿病', { pendingYesNoSlot: '是否有并发症' })).toEqual({});
    expect(bindPendingYesNoAnswer('否', { pendingYesNoSlot: null })).toEqual({});
    expect(bindPendingYesNoAnswer('正常', { pendingYesNoSlot: '是否有并发症' })).toEqual({});
    expect(bindPendingYesNoAnswer('正常', { pendingYesNoSlot: '肝功能正常' })).toEqual({ liverFunctionNormal: '是' });
  });

  it('答完后下一轮不再追问并发症，待答槽位被清空', () => {
    const answered = mergeCustomerFacts(hypertensionFacts, { hasComplications: '否' });
    const action = computeNextDialogAction({
      productType: '健康险',
      facts: answered,
      state: { ...createInitialDialogState(), askedSlots: ['dis:是否有并发症'], pendingYesNoSlot: '是否有并发症' },
      turnCount: 2,
      rules: ALL_RULES,
    });
    expect(action.missingSlots).not.toContain('是否有并发症');
    expect(action.nextState.pendingYesNoSlot).toBeNull();
  });

  it('高血压 1 级在服药且无并发症：健康险没有对应档位，明确转人工而不是只提示缺信息', () => {
    const answered = mergeCustomerFacts(hypertensionFacts, { hasComplications: '否' });
    const decision = evaluateUnderwriting({ productType: '健康险', facts: answered, rules: ALL_RULES });
    expect(decision.transferToHuman).toBe(true);
    expect(decision.transferItems.map((t) => [t.kind, t.subject])).toEqual([['not_covered', '高血压']]);
    expect(decision.missingInfoHints.some((h) => h.includes('是否有并发症'))).toBe(false);
  });
});
