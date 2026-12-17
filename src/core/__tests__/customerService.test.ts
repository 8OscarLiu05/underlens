import { describe, expect, it } from 'vitest';
import { mayUseRemote, needsConsent, parseConsent } from '../consent';
import { listOpenConsults } from '../consultSessions';
import { evaluateUnderwriting } from '../engine';
import { parseFeedback } from '../feedback';
import { buildNotices, parseReadNotices } from '../notices';
import { PROJECT_EXTRA_RULES } from '../projectSeed';
import { buildUnderwritingCaseRecord } from '../reportContract';
import { getSeedRules } from '../seedData';
import { createInitialDialogState, createInitialFacts, extractFactsFromUserText, mergeCustomerFacts } from '../stateMachine';
import type { CustomerFacts, SessionRecord, UnderwritingCaseRecord } from '../types';

const RULES = [...getSeedRules(), ...PROJECT_EXTRA_RULES];
const product = { name: '安心健康保2024', code: 'HEALTH-001', productType: '健康险' };

function makeCase(facts: Partial<CustomerFacts>, patch: Partial<UnderwritingCaseRecord> = {}): UnderwritingCaseRecord {
  const full = mergeCustomerFacts(createInitialFacts(), {
    age: 35, gender: '男', occupationClass: 1, heightCm: 172, weightKg: 66, smoking: '否', drinking: '否', ...facts,
  });
  const decision = evaluateUnderwriting({ productType: '健康险', facts: full, rules: RULES });
  return {
    ...buildUnderwritingCaseRecord({ caseNo: 'UW-1', sessionId: 'S1', taskId: 'T1', product, facts: full, decision, createdAt: '2026-06-10 09:00:00' }),
    id: 1,
    ...patch,
  };
}

const session = (patch: Partial<SessionRecord>): SessionRecord => ({
  id: 'S1', productCode: 'HEALTH-001', productName: '安心健康保2024', productType: '健康险', customerName: '匿名客户', customerPhone: '',
  status: 'collecting', turnCount: 2, facts: createInitialFacts(), state: createInitialDialogState(),
  createdAt: '2026-12-17 09:00:00', updatedAt: '2026-12-17 09:05:00', ...patch,
});

describe('没聊完的咨询', () => {
  it('只列说过话、没结论、没删除的，最近的在前', () => {
    const list = listOpenConsults(
      [
        session({ id: 'A' }),
        session({ id: 'B', updatedAt: '2026-12-17 10:00:00' }),
        session({ id: 'C', turnCount: 0 }),
        session({ id: 'D', status: 'deleted' }),
        session({ id: 'E' }),
      ],
      [{ sessionId: 'E' }]
    );
    expect(list.map((s) => s.id)).toEqual(['B', 'A']);
  });
});

describe('消息通知', () => {
  const now = new Date('2026-06-11T10:00:00');

  it('没有需要告诉客户的事，就没有消息', () => {
    expect(buildNotices([makeCase({ hasMedicalHistory: false })], now)).toEqual([]);
  });

  it('转人工先告知一条，核保员复核后换成结果；改判写明前后', () => {
    const pending = makeCase({ diseases: ['甲状腺结节'] });
    expect(pending.transferToHuman).toBe(true);
    expect(buildNotices([pending], now).map((n) => n.title)).toEqual(['已转给核保员']);

    const done = { ...pending, reviewStatus: '人工调整', finalConclusion: '除外责任', exclusionParts: '甲状腺疾病', updatedAt: '2026-06-11 09:00:00' };
    const [notice] = buildNotices([done], now);
    expect(notice.title).toBe('核保员调整了结论');
    expect(notice.text).toContain(`系统原来给的是${pending.autoConclusion}`);
    expect(notice.text).toContain('除外责任');
    expect(notice.at).toBe('2026-06-11 09:00:00');
  });

  it('核保员再次改判会产生新的消息编号；同一结果不会', () => {
    const c = makeCase({ hasMedicalHistory: false }, { reviewStatus: '已确认' });
    const id = (x: UnderwritingCaseRecord) => buildNotices([x], now)[0].id;
    expect(id({ ...c, updatedAt: '2026-06-12 08:00:00', reviewNote: '补一句说明' })).toBe(id(c));
    expect(id({ ...c, reviewStatus: '人工调整', finalConclusion: '延期承保', deferMonthsInfo: '延期: 6个月' })).not.toBe(id(c));
  });

  it('延期到了日子才提醒，同一次咨询后来又算过就不再提醒', () => {
    const c = makeCase({ hasMedicalHistory: false }, { finalConclusion: '延期承保', autoConclusion: '延期承保', deferMonthsInfo: '延期: 6个月' });
    const due = (cases: UnderwritingCaseRecord[], day: string) =>
      buildNotices(cases, new Date(`${day}T12:00:00`)).filter((n) => n.title === '延期的时间到了');
    expect(due([c], '2026-12-09')).toHaveLength(0);
    expect(due([c], '2026-12-10')[0].at).toBe('2026-12-10 09:00:00');
    expect(due([c, makeCase({}, { id: 2, caseNo: 'UW-2', createdAt: '2026-12-01 09:00:00' })], '2026-12-20')).toHaveLength(0);
    const monthEnd = { ...c, createdAt: '2026-08-31 09:00:00' };
    expect(due([monthEnd], '2027-02-28')).toHaveLength(1);
  });

  it('核保员改了资料，逐项写明', () => {
    const c = makeCase({ hasMedicalHistory: false });
    c.audit!.revisions = [
      { at: '2026-06-10 15:00:00', by: '王审核', reason: '客户来电', changes: [{ label: '体重', before: '66kg', after: '88kg' }], conclusionBefore: '标准体承保', conclusionAfter: '加费承保' },
    ];
    const [notice] = buildNotices([c], now);
    expect(notice.text).toContain('体重：66kg → 88kg');
    expect(notice.text).toContain('标准体承保 → 加费承保');
  });

  it('已读记录损坏时当作没读过', () => {
    expect(parseReadNotices('坏的').size).toBe(0);
    expect(parseReadNotices('["a"]').has('a')).toBe(true);
  });
});

describe('评价', () => {
  it('只认 1 到 5 分，坏数据不影响其他', () => {
    const all = parseFeedback('{"UW-1":{"score":5,"at":"x"},"UW-2":{"score":9},"UW-3":null}');
    expect(Object.keys(all)).toEqual(['UW-1']);
    expect(all['UW-1'].tags).toEqual([]);
    expect(parseFeedback('[]')).toEqual({});
    expect(parseFeedback(undefined)).toEqual({});
  });
});

describe('健康信息同意', () => {
  const QWEN = ['dashscope.aliyuncs.com'];
  it('没同意过就要问；没接模型时只问一件事', () => {
    expect(needsConsent(null, [])).toBe(true);
    const local = parseConsent('{"remote":null,"remoteHost":"","at":"2026-12-17"}');
    expect(needsConsent(local, [])).toBe(false);
    expect(needsConsent(local, QWEN)).toBe(true);
    expect(mayUseRemote(local, QWEN)).toBe(false);
  });
  it('拒绝发送就只在本机识别，不反复追问；换了模型服务要重新问', () => {
    const no = parseConsent('{"remote":false,"remoteHost":"dashscope.aliyuncs.com","at":"2026-12-17"}');
    expect(needsConsent(no, QWEN)).toBe(false);
    expect(mayUseRemote(no, QWEN)).toBe(false);
    const yes = parseConsent('{"remote":true,"remoteHost":"dashscope.aliyuncs.com","at":"2026-12-17"}');
    expect(mayUseRemote(yes, QWEN)).toBe(true);
    expect(mayUseRemote(yes, ['api.deepseek.com'])).toBe(false);
    expect(needsConsent(yes, ['api.deepseek.com'])).toBe(true);
  });
  it('撤回后等于没同意过', () => {
    expect(parseConsent('')).toBeNull();
    expect(parseConsent('坏的')).toBeNull();
  });
});

describe('手机号不留明文', () => {
  it('对话里说的手机号在本机就能认出来', () => {
    expect(extractFactsFromUserText('我叫老王，电话13800138000', createInitialFacts()).customerPhone).toBe('13800138000');
    expect(extractFactsFromUserText('编号 2138001380001', createInitialFacts()).customerPhone).toBeUndefined();
  });
  it('存进台账的资料里只有脱敏后的号码，重新打开再存也不变', () => {
    const c = makeCase({ customerPhone: '13800138000', hasMedicalHistory: false });
    expect(JSON.stringify(c)).not.toContain('13800138000');
    expect(c.customerPhoneMasked).toBe('138****8000');
    expect(makeCase(c.facts).customerPhoneMasked).toBe('138****8000');
  });
});

describe('核保要素里的疾病', () => {
  it('没问到写“未提供”，明确说没有才写“无疾病”', () => {
    expect(makeCase({}).factsSummary).toContain('疾病: 未提供');
    expect(makeCase({ hasMedicalHistory: false }).factsSummary).toContain('疾病: 无疾病');
  });
});

describe('口语里的公分', () => {
  it('身高、结节说“公分”也认得', () => {
    expect(extractFactsFromUserText('35岁男，175公分70公斤', createInitialFacts())).toMatchObject({ heightCm: 175, weightKg: 70 });
    expect(extractFactsFromUserText('甲状腺结节1.2公分', createInitialFacts()).noduleMaxDiameterMm).toBe(12);
  });
});
