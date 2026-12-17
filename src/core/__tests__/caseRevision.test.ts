import { describe, expect, it } from 'vitest';
import { packAudit, unpackAudit } from '../caseAudit';
import { reviseCase } from '../caseRevision';
import { evaluateUnderwriting } from '../engine';
import { buildUnderwritingCaseRecord } from '../reportContract';
import { getSeedRules, SEED_DISEASE_TREES, SEED_PRODUCTS } from '../seedData';
import type { CustomerFacts, MessageRecord } from '../types';

const rules = getSeedRules();
const product = SEED_PRODUCTS.find((p) => p.code === 'LIFE-004')!;
const facts: CustomerFacts = {
  customerName: '测试用户A', customerPhone: '13800000001',
  age: 38, gender: '男', occupationClass: 1, heightCm: 172, weightKg: 66, smoking: '否', drinking: '否',
  hasMedicalHistory: true, diseases: ['高血压'], systolicBp: 160, diastolicBp: 100, rawAnomalies: [], treeAnswers: {},
};
const messages: MessageRecord[] = [
  { id: '1', sessionId: 'S', role: 'user', content: '有高血压 160/100', meta: {}, createdAt: '' },
  { id: '2', sessionId: 'S', role: 'assistant', content: '好的', meta: { factChanges: [{ label: '收缩压', value: '160' }] }, createdAt: '' },
];
const original = {
  ...buildUnderwritingCaseRecord({
    caseNo: 'UW-1', sessionId: 'S', taskId: 'T', product, facts, messages, createdAt: '2026-12-16 10:00:00',
    decision: evaluateUnderwriting({ productType: '寿险', facts, rules }),
  }),
  id: 7, reviewStatus: '已确认', reviewNote: '同意', reviewerName: '张核保员', workOrderNo: 'WO-1',
};
const revise = (record: typeof original, next: CustomerFacts, reason = '复测血压') =>
  reviseCase({ record, facts: next, rules, diseaseTrees: SEED_DISEASE_TREES, by: '李核保员', reason, at: '2026-12-16 11:00:00' });

describe('后台修改客户信息后重新核保', () => {
  it('结论重新由规则引擎给出，编号和创建时间不变，旧复核意见作废', () => {
    expect(original.finalConclusion).toBe('加费承保');
    const next = revise(original, { ...facts, diseases: [], systolicBp: 120, diastolicBp: 80, hasMedicalHistory: false });
    expect(next.finalConclusion).toBe('标准体承保');
    expect(next).toMatchObject({ id: 7, caseNo: 'UW-1', createdAt: '2026-12-16 10:00:00', workOrderNo: 'WO-1', reviewStatus: '待复核', reviewNote: '' });
    expect(next.customerName).toBe('测试用户A');
    expect(next.extraRateInfo).toBe('-');
  });

  it('改了什么、谁改的、为什么、结论怎么变都留痕，客户原话不动', () => {
    const next = revise(original, { ...facts, systolicBp: 165 });
    expect(next.audit!.qaSummary).toEqual(original.audit!.qaSummary);
    expect(next.audit!.revisions).toEqual([
      {
        at: '2026-12-16 11:00:00', by: '李核保员', reason: '复测血压',
        changes: [{ label: '收缩压', before: '160', after: '165' }],
        conclusionBefore: '加费承保', conclusionAfter: '加费承保',
      },
    ]);
  });

  it('可以改很多次，每次都留着；桌面版打包再取出不丢', () => {
    const twice = revise(revise(original, { ...facts, systolicBp: 165 }) as typeof original, { ...facts, systolicBp: 170 });
    expect(twice.audit!.revisions).toHaveLength(2);
    expect(unpackAudit(packAudit(twice)).audit!.revisions).toHaveLength(2);
  });
});
