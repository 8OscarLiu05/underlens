import { describe, expect, it } from 'vitest';
import { explainDecisionForCustomer } from '../customerExplain';
import { evaluateUnderwriting } from '../engine';
import { getSeedRules } from '../seedData';
import {
  bindPendingYesNoAnswer,
  computeNextDialogAction,
  createInitialDialogState,
  createInitialFacts,
  extractFactsFromUserText,
  mergeCustomerFacts,
} from '../stateMachine';

const RULES = getSeedRules();

function chat(turns: string[]) {
  let facts = createInitialFacts();
  let state = createInitialDialogState();
  let action = computeNextDialogAction({ productType: '健康险', facts, state, turnCount: 0, rules: RULES });
  state = createInitialDialogState();
  turns.forEach((text, i) => {
    facts = mergeCustomerFacts(facts, {
      ...extractFactsFromUserText(text, facts),
      ...bindPendingYesNoAnswer(text, state),
    });
    action = computeNextDialogAction({ productType: '健康险', facts, state, turnCount: i + 1, rules: RULES });
    state = action.nextState;
  });
  return { facts, action };
}

describe('客户一句一句回答', () => {
  const steps = ['想买保险', '35岁男', '公司职员', '身高175，体重70公斤', '不抽烟不喝酒', '身体健康，没有任何疾病'];

  it('没答全之前一直问剩下的，不提前说“已采集齐备”', () => {
    for (let n = 1; n < steps.length; n += 1) {
      const { action } = chat(steps.slice(0, n));
      expect(action.showConfirmCard, steps[n - 1]).toBe(false);
      expect(action.assistantPrompt, steps[n - 1]).toContain('既往病史');
    }
    const done = chat(steps);
    expect(done.action.showConfirmCard).toBe(true);
    expect(done.action.assistantPrompt).toContain('已采集齐备');
  });

  it('客户连续两次都没补充时收口，但说清楚还缺什么', () => {
    const { action } = chat(['35岁男，公司职员', '不知道', '不想说']);
    expect(action.showConfirmCard).toBe(true);
    expect(action.assistantPrompt).toContain('还有几项没有说到');
    expect(action.assistantPrompt).toContain('身高与体重');
    expect(action.assistantPrompt).not.toContain('已采集齐备');
  });

  it('信息没填全时，标准体的说明不能说“没有附加条件”', () => {
    const { facts } = chat(['35岁男，公司职员']);
    const decision = evaluateUnderwriting({ productType: '健康险', facts, rules: RULES });
    expect(decision.missingInfoHints[0]).toContain('有没有病史或正在用药');
    const explain = explainDecisionForCustomer(decision);
    expect(explain.meaning).toContain('还有信息没填全');
    expect(explain.meaning).not.toContain('没有附加条件');
  });

  it('“想买保险”“医生说血压高”不会被当成自己的职业', () => {
    for (const said of ['想买保险', '我妈想投保这个保险', '医生说我血压高', '上个月看了医生']) {
      expect(extractFactsFromUserText(said, createInitialFacts()).occupationClass, said).toBeUndefined();
    }
    expect(extractFactsFromUserText('我是医生', createInitialFacts()).occupationClass).toBe(3);
    expect(extractFactsFromUserText('我在保险公司上班', createInitialFacts()).occupationClass).toBe(2);
  });

  it('问到轮次上限时不再提问，但写明哪些还没问到', () => {
    const facts = mergeCustomerFacts(createInitialFacts(), { diseases: ['肺结节', '高血压'], age: 40 });
    const action = computeNextDialogAction({ productType: '健康险', facts, state: createInitialDialogState(), turnCount: 9, rules: RULES });
    expect(action.showConfirmCard).toBe(true);
    expect(action.assistantPrompt).toContain('「肺结节」');
    expect(action.assistantPrompt).toContain('收缩压');
    expect(action.assistantPrompt).not.toContain('已收集到足够');
  });
});
