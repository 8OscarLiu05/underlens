import { describe, expect, it } from 'vitest';
import { ANSWERED, ASKING, filterCases } from '../adminHelpers';
import { answerExchange, askCustomer, awaitingReview, factsFromAnswers, openExchange, suggestAskItems, withdrawAsk } from '../caseExchange';
import { compareFacts, CUSTOMER_ACTOR } from '../caseRevision';
import { evaluateUnderwriting } from '../engine';
import { buildFamilyMatrix, missingBasics, parseFamily, upsertMember } from '../family';
import { findImprovements } from '../improvement';
import { buildNotices } from '../notices';
import { computeOperations } from '../operations';
import { PROJECT_EXTRA_RULES } from '../projectSeed';
import { addMonths, buildReminderIcs, parseReminders, toDateText, upsertReminder, type Reminder } from '../reminders';
import { buildUnderwritingCaseRecord } from '../reportContract';
import { buildReportSections } from '../reportDocument';
import { appendRuleChanges, buildRuleChange, parseRuleChangeLog } from '../ruleChangeLog';
import { describeImpact, previewRuleImpact } from '../ruleImpact';
import { getSeedRules, SEED_DISEASE_TREES, SEED_PRODUCTS } from '../seedData';
import type { CustomerFacts, UnderwritingCaseRecord } from '../types';

const rules = [...getSeedRules(), ...PROJECT_EXTRA_RULES];
const trees = SEED_DISEASE_TREES;
const HEALTHY: CustomerFacts = {
  age: 38, gender: '男', occupationName: '公司职员', occupationClass: 1, heightCm: 172, weightKg: 66,
  smoking: '否', drinking: '否', hasMedicalHistory: false, diseases: [], rawAnomalies: [], treeAnswers: {},
};
let serial = 0;
function makeCase(facts: Partial<CustomerFacts>, productType = '寿险', at = '2026-12-10 09:00:00'): UnderwritingCaseRecord {
  const full = { ...HEALTHY, ...facts };
  const decision = evaluateUnderwriting({ productType, facts: full, rules, diseaseTrees: trees });
  serial += 1;
  return {
    ...buildUnderwritingCaseRecord({
      caseNo: `UW-${serial}`, sessionId: `S-${serial}`, taskId: 'T', product: { name: `${productType}产品`, code: productType, productType },
      facts: full, decision, createdAt: at,
    }),
    id: serial,
  };
}
const BP: Partial<CustomerFacts> = { diseases: ['高血压'], systolicBp: 165, diastolicBp: 102, hasComplications: '否', onMedication: '是' };

describe('补资料往来', () => {
  const asked = askCustomer(makeCase({ diseases: ['高血压'] }), { items: ['血压数值', ' '], note: '三个月内的', by: '张核保员', at: '2026-12-11 10:00:00' });

  it('建议的内容来自系统缺的信息和资料清单', () => {
    const items = suggestAskItems({ record: makeCase({ diseases: ['高血压'] }), rules, diseaseTrees: trees });
    expect(items.length).toBeGreaterThan(1);
    expect(items[0]).toMatch(/^高血压的情况：.*收缩压/);
  });
  it('发出后客户收到通知；空白项不发；可以撤回', () => {
    expect(openExchange(asked)?.items).toEqual(['血压数值']);
    const [notice] = buildNotices([asked]).filter((n) => n.action === 'supplement');
    expect(notice.title).toBe('核保员请您补资料');
    expect(notice.text).toContain('血压数值');
    const back = withdrawAsk(asked, '2026-12-11 11:00:00');
    expect(openExchange(back)).toBeUndefined();
    expect(buildNotices([back]).some((n) => n.action === 'supplement')).toBe(false);
  });
  it('客户改了信息：规则引擎重算、留痕、退回待复核；不再通知客户“资料被改”', () => {
    const done = answerExchange({
      record: asked, answers: ['165/102'], note: '', reports: ['复查.pdf'], facts: { ...asked.facts, ...BP } as CustomerFacts, rules, diseaseTrees: trees, at: '2026-12-12 08:00:00',
    });
    const direct = evaluateUnderwriting({ productType: '寿险', facts: done.facts, rules, diseaseTrees: trees });
    expect(done.finalConclusion).toBe(direct.finalConclusion);
    expect(done.audit!.revisions!.at(-1)!.by).toBe(CUSTOMER_ACTOR);
    expect(done.audit!.exchanges![0].reply).toMatchObject({ answers: ['165/102'], reports: ['复查.pdf'] });
    expect(done.audit!.exchanges![0].reply!.changed).toBeGreaterThan(0);
    expect(awaitingReview(done)).toBe(true);
    const titles = buildNotices([done]).map((n) => n.title);
    expect(titles).toContain('您已补充资料');
    expect(titles).not.toContain('核保员更正了您的资料');
    expect(JSON.stringify(buildReportSections(done, { includeSignoff: true }))).toContain('165/102');
  });
  it('台账能单独挑出“等客户补”和“客户已补”', () => {
    const done = answerExchange({ record: asked, answers: ['165/102'], note: '', reports: [], facts: asked.facts, rules, diseaseTrees: trees });
    const pick = (reviewStatus: string) =>
      filterCases([asked, { ...done, caseNo: 'UW-DONE' }], { query: '', conclusion: '全部', reviewStatus, transferOnly: 'all' }).map((c) => c.caseNo);
    expect(pick(ASKING)).toEqual([asked.caseNo]);
    expect(pick(ANSWERED)).toEqual(['UW-DONE']);
  });
  it('写在答复里的话能认成健康信息，姓名和手机号不动', () => {
    const next = factsFromAnswers(['148/94，在吃药，没有并发症', '没做过'], '电话13900139000', asked.facts, rules);
    expect(next).toMatchObject({ systolicBp: 148, diastolicBp: 94, diseaseGrade: 1, onMedication: '是', hasComplications: '否' });
    expect(next.customerPhone).toBe(asked.facts.customerPhone);
    // 更正血压后，旧的分级作废
    expect(factsFromAnswers(['最近是 125/80'], '', { ...asked.facts, ...BP } as CustomerFacts, rules).diseaseGrade).toBeUndefined();
    expect(compareFacts(asked.facts, factsFromAnswers(['没有新检查', '没做过'], '', asked.facts, rules))).toEqual([]);
  });
  it('补完资料后再次复核，哪怕结论没变也是一条新消息', () => {
    const confirm = (c: UnderwritingCaseRecord) => ({ ...c, reviewStatus: '已确认' });
    const reviewId = (c: UnderwritingCaseRecord) => buildNotices([c]).find((n) => n.title.startsWith('核保员复核'))!.id;
    const done = answerExchange({ record: asked, answers: ['没有新检查'], note: '', reports: [], facts: asked.facts, rules, diseaseTrees: trees });
    expect(reviewId(confirm(done))).not.toBe(reviewId(confirm(asked)));
    expect(buildNotices([confirm(done)]).find((n) => n.title === '您已补充资料')!.text).not.toContain('等复核结果');
  });
  it('只写文字不改信息：结论不变，人工改判退回系统结论', () => {
    const reviewed = { ...asked, reviewStatus: '人工调整', finalConclusion: '拒保' };
    const done = answerExchange({ record: reviewed, answers: ['没有新检查'], note: '', reports: [], facts: reviewed.facts, rules, diseaseTrees: trees });
    expect(done.finalConclusion).toBe(reviewed.autoConclusion);
    expect(done.reviewStatus).toBe('待复核');
    expect(done.audit!.revisions ?? []).toHaveLength(0);
    expect(done.audit!.exchanges![0].reply!.changed).toBe(0);
  });
});

describe('以后怎样会更好', () => {
  const severity = { 标准体承保: 0, 加费承保: 1, 除外责任: 2, 转人工: 3, 延期承保: 4, 拒保: 5 } as Record<string, number>;
  it('血压、体重往下降，每一行都比现在好，而且和引擎直接算的一致', () => {
    const facts = { ...HEALTHY, ...BP, weightKg: 93 } as CustomerFacts;
    const bp = findImprovements({ facts, productType: '寿险', rules, diseaseTrees: trees });
    expect(bp.map((r) => [r.when, r.conclusion])).toEqual([['血压稳定在 159/99 以内', '标准体承保']]);
    const now = evaluateUnderwriting({ productType: '重疾险', facts, rules, diseaseTrees: trees });
    const rows = findImprovements({ facts, productType: '重疾险', rules, diseaseTrees: trees });
    expect(rows.length).toBeGreaterThan(1);
    for (const r of rows) expect(severity[r.conclusion]).toBeLessThanOrEqual(severity[now.finalConclusion]);
    const kg = /降到 (\d+) 公斤/.exec(rows.find((r) => r.key.startsWith('weight'))!.when)![1];
    const direct = evaluateUnderwriting({ productType: '重疾险', facts: { ...facts, weightKg: Number(kg), bmi: undefined }, rules, diseaseTrees: trees });
    expect(rows.find((r) => r.when.includes(`${kg} 公斤`))!.conclusion).toBe(direct.finalConclusion);
  });
  it('已经是标准体、或者靠调理改变不了的，不硬凑', () => {
    expect(findImprovements({ facts: HEALTHY, productType: '寿险', rules })).toEqual([]);
    expect(findImprovements({ facts: { ...HEALTHY, diseases: ['甲状腺癌'] }, productType: '意外险', rules })).toEqual([]);
  });
  it('不拿改不了的事做文章：病名、并发症、职业从不出现', () => {
    const rows = findImprovements({ facts: { ...HEALTHY, ...BP, hasComplications: '是', occupationClass: 5 } as CustomerFacts, productType: '寿险', rules });
    expect(rows.map((r) => r.when).join()).not.toMatch(/并发症|职业|没有高血压/);
  });
  it('整套试算不卡：一次不超过一秒', () => {
    const t = performance.now();
    findImprovements({ facts: { ...HEALTHY, ...BP, weightKg: 110, fastingGlucose: 9, smoking: '是', drinking: '是', diagnosisYears: 2 } as CustomerFacts, productType: '健康险', rules });
    expect(performance.now() - t).toBeLessThan(1000);
  });
});

describe('复查提醒', () => {
  const r: Reminder = { id: 'R1', caseNo: 'UW-1', sessionId: 'S', productName: '安心健康保2024', what: '带上新的检查结果再算一次。', due: '2027-03-17', createdAt: '2026-12-17 09:00:00' };
  it('月底往后推不会跳月', () => expect(toDateText(addMonths(new Date(2027, 0, 31), 1))).toBe('2027-02-28'));
  it('到了日子才提醒', () => {
    expect(buildNotices([], new Date(2027, 2, 16), [r])).toEqual([]);
    expect(buildNotices([], new Date(2027, 2, 17, 8), [r])[0]).toMatchObject({ title: '该复查了', action: 'recheck' });
  });
  it('日历文件格式正确，折行不超过 75 字节，不写病名', () => {
    const ics = buildReminderIcs({ ...r, productName: '守护重疾保终身版，含特别约定' });
    expect(ics).toContain('DTSTART;VALUE=DATE:20270317');
    expect(ics).toContain('DTEND;VALUE=DATE:20270318');
    for (const line of ics.split('\r\n')) expect(new TextEncoder().encode(line).length).toBeLessThanOrEqual(75);
    expect(ics.endsWith('END:VCALENDAR\r\n')).toBe(true);
  });
  it('被延期又自己定过日子的，只按自己定的提醒', () => {
    const c = { ...makeCase({}, '寿险', '2026-01-10 09:00:00'), deferMonthsInfo: '6个月' };
    expect(buildNotices([c], new Date(2026, 11, 17)).map((n) => n.title)).toEqual(['延期的时间到了']);
    expect(buildNotices([c], new Date(2026, 11, 17), [{ ...r, sessionId: c.sessionId, due: '2026-12-01' }]).map((n) => n.title)).toEqual(['该复查了']);
  });
  it('一次咨询只留一个提醒，再设就是改日子', () => {
    const list = upsertReminder([r], { ...r, id: 'R2', due: '2027-06-17' });
    expect(list.map((x) => x.due)).toEqual(['2027-06-17']);
    expect(upsertReminder(list, { ...r, id: 'R3', sessionId: 'T', due: '2027-01-01' }).map((x) => x.id)).toEqual(['R3', 'R2']);
  });
  it('坏数据不影响打开', () => expect(parseReminders('{"a":1}')).toEqual([]));
});

describe('家人档案', () => {
  it('同一称呼只留一份；手机号不存明文；坏数据当作没有', () => {
    const a = upsertMember([], { id: '1', relation: '妈妈', facts: { ...HEALTHY, customerPhone: '13800138000' }, savedAt: 'x' });
    const b = upsertMember(a, { id: '2', relation: ' 妈妈 ', facts: { ...HEALTHY, age: 62 }, savedAt: 'y' });
    expect(b).toHaveLength(1);
    expect(b[0].facts.age).toBe(62);
    expect(JSON.stringify(a)).not.toContain('13800138000');
    expect(parseFamily('坏的')).toEqual([]);
  });
  it('全家对比每一格都等于引擎直接算的结果；信息不全会说缺什么', () => {
    const family = [
      { id: '1', relation: '爸爸', facts: { ...HEALTHY, age: 63, ...BP } as CustomerFacts, savedAt: '' },
      { id: '2', relation: '女儿', facts: { diseases: [], rawAnomalies: [], treeAnswers: {}, age: 8 }, savedAt: '' },
    ];
    const rows = buildFamilyMatrix({ family, products: SEED_PRODUCTS, rules, diseaseTrees: trees });
    for (const p of SEED_PRODUCTS) {
      const direct = evaluateUnderwriting({ productType: p.productType, facts: family[0].facts, rules, diseaseTrees: trees });
      expect(rows[0].cells.get(p.id)!.conclusion).toBe(direct.finalConclusion);
    }
    expect(rows[1].missing).toContain('职业');
    expect(missingBasics(HEALTHY)).toEqual([]);
  });
});

describe('改规则先看影响', () => {
  const rule = rules.find((r) => r.ruleCode === 'UW-CC-276')!;
  const old = makeCase({ diseases: ['甲状腺结节'], tiRadsGrade: 2 });
  it('没有改动就没有影响', () => {
    const impact = previewRuleImpact({ before: rule, after: rule, rules, cases: [old], diseaseTrees: trees });
    expect(impact.cases).toEqual([]);
    expect(impact.samples).toEqual([]);
    expect(impact.checkedCases).toBe(1);
  });
  it('改结论、停用、删除都能看出旧案件会变；别的险种不受影响', () => {
    const other = makeCase({ diseases: ['甲状腺结节'] }, '意外险');
    for (const after of [{ ...rule, conclusion: '标准体承保' as const }, { ...rule, enabled: false }, undefined]) {
      const impact = previewRuleImpact({ before: rule, after, rules, cases: [old, other], diseaseTrees: trees });
      expect(impact.cases.map((c) => c.caseNo)).toEqual([old.caseNo]);
      expect(impact.cases[0].before).toContain('拒保');
    }
  });
  it('影响写进规则修改记录，读回来还在', () => {
    const after = { ...rule, enabled: false };
    const impact = describeImpact(previewRuleImpact({ before: rule, after, rules, cases: [old], diseaseTrees: trees }));
    expect(impact).toContain('1 件旧案件');
    const raw = appendRuleChanges(undefined, [buildRuleChange({ action: 'disable', before: rule, after, impact })]);
    expect(parseRuleChangeLog(raw)[0].impact).toBe(impact);
  });
  it('挪动数值门槛时，卡在中间的客户会被列出来', () => {
    const bmi = rules.find((r) => r.ruleCode === 'UW-CC-017')!;
    const value = Number(bmi.andClauses[0].value);
    const after = { ...bmi, andClauses: [{ ...bmi.andClauses[0], value: value + 3 }] };
    const impact = previewRuleImpact({ before: bmi, after, rules, cases: [], diseaseTrees: trees });
    expect(impact.samples.some((s) => s.who.includes(`BMI ${value}`))).toBe(true);
  });
});

describe('运营看板', () => {
  it('比率、平均分、每日案件都由台账现算', () => {
    const a = makeCase({}, '寿险', '2026-12-16 09:00:00');
    const b = { ...makeCase({ diseases: ['甲状腺结节'] }, '寿险', '2026-12-17 09:00:00'), reviewStatus: '人工调整', finalConclusion: '除外责任' };
    const s = computeOperations([a, b], { [a.caseNo]: { score: 4, tags: [], text: '', at: '' }, [b.caseNo]: { score: 1, tags: ['看不懂'], text: '', at: '' } }, new Date(2026, 11, 17, 12));
    expect(s).toMatchObject({ total: 2, reviewed: 1, adjusted: 1, ratings: 2, averageScore: 2.5 });
    expect(s.days).toHaveLength(14);
    expect(s.days.at(-1)).toMatchObject({ date: '2026-12-17' });
    expect(s.days.at(-1)!.cases).toHaveLength(1);
    expect(s.disputedRules[0].adjusted).toBe(1);
    expect(s.badTags).toEqual([{ tag: '看不懂', count: 1 }]);
    expect(computeOperations([], {}).averageScore).toBeNull();
  });
});
