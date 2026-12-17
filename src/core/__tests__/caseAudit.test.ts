import { describe, expect, it } from 'vitest';
import { buildQaSummary, diffFacts, packAudit, unpackAudit } from '../caseAudit';
import { customerRuleDescription } from '../customerExplain';
import { evaluateUnderwriting } from '../engine';
import { PROJECT_EXTRA_RULES } from '../projectSeed';
import { buildUnderwritingCaseRecord } from '../reportContract';
import { buildReportSections, hasAuditSupplements, renderReportHtml } from '../reportDocument';
import { getSeedRules, SEED_PRODUCTS } from '../seedData';
import { createInitialFacts, mergeCustomerFacts } from '../stateMachine';
import type { CustomerFacts, MessageRecord, UnderwritingCaseRecord } from '../types';

const RULES = [...getSeedRules(), ...PROJECT_EXTRA_RULES];
const LIFE = SEED_PRODUCTS.find((p) => p.code === 'LIFE-004')!;

/** 按“助手问 → 客户答”的顺序造一段对话，factChanges 与界面里一样由前后要素对比得出 */
function talk(turns: Array<{ ask: string; tree?: [string, string]; say: string; file?: string; got: Partial<CustomerFacts> }>) {
  let facts = createInitialFacts();
  const messages: MessageRecord[] = [];
  const push = (role: 'user' | 'assistant', content: string, meta: MessageRecord['meta']) =>
    messages.push({ id: `M${messages.length}`, sessionId: 'S', role, content, meta, createdAt: '2026-12-16 10:00:00' });
  push('assistant', turns[0].ask, {});
  turns.forEach((t, i) => {
    push('user', t.say, t.file ? { attachmentName: t.file } : {});
    const next = mergeCustomerFacts(facts, t.got);
    const following = turns[i + 1];
    push('assistant', following?.ask ?? '已采集齐备', {
      factChanges: diffFacts(facts, next),
      activeDiseaseTree: following?.tree?.[0],
      activeTreeQuestion: following?.tree?.[1],
    });
    facts = next;
  });
  return { facts, messages };
}

function makeRecord(facts: CustomerFacts, messages: MessageRecord[], productType = '寿险'): UnderwritingCaseRecord {
  const decision = evaluateUnderwriting({ productType, facts, rules: RULES });
  return buildUnderwritingCaseRecord({ caseNo: 'UW-1', sessionId: 'S', taskId: 'T', product: { ...LIFE, productType }, facts, decision, messages, createdAt: '2026-12-16 10:00:00' });
}
const BASE: Partial<CustomerFacts> = { age: 38, gender: '男', occupationClass: 1, heightCm: 182, weightKg: 93, smoking: '否', drinking: '否' };
const titles = (r: UnderwritingCaseRecord) => buildReportSections(r, { includeSignoff: true }).map((s) => s.title);

describe('问答摘要', () => {
  it('只留采集到健康信息的问答；基本资料没触发规则就不写', () => {
    const { facts, messages } = talk([
      { ask: '您好，请说明情况', say: '38岁男，公司职员', got: BASE },
      { ask: '请补充一下被保人的：**既往病史或正在用药情况**？', say: '有高血压，在吃药', got: { diseases: ['高血压'], onMedication: '是' } },
      { ask: '请补充一下：**收缩压、舒张压、是否有并发症**？', say: '160，100，没有并发症', got: { systolicBp: 160, diastolicBp: 100, hasComplications: '否' } },
    ]);
    const qa = makeRecord(facts, messages).audit!.qaSummary;
    expect(qa).toHaveLength(2);
    expect(qa[0]).toEqual({ question: '既往病史或正在用药情况', answer: '有高血压，在吃药', collected: ['疾病: 高血压', '服药: 服药'] });
    expect(qa[1].collected).toEqual(['等级: 2', '收缩压: 160', '舒张压: 100', '并发症: 否']);
  });

  it('客户更正过的以最后一次为准并注明；确认卡片上的修改单独列出', () => {
    const { facts, messages } = talk([
      { ask: '您好', say: '高血压，血压150/95', got: { ...BASE, diseases: ['高血压'], systolicBp: 150, diastolicBp: 95 } },
      { ask: '还有吗', say: '说错了，是165/95', got: { systolicBp: 165, diseaseGrade: 2 } },
    ]);
    const final = mergeCustomerFacts(facts, { hasComplications: '否' });
    const qa = buildQaSummary(messages, final, evaluateUnderwriting({ productType: '寿险', facts: final, rules: RULES }));
    expect(qa[1].collected).toContain('收缩压: 165（原为 150，已更正）');
    expect(qa[2]).toMatchObject({ question: '确认卡片核对', collected: ['并发症: 否'] });
  });

  it('陆续说出的病只写这一轮新增的，撤掉的单独写明', () => {
    const first = talk([
      { ask: '您好', say: '有高血压', got: { ...BASE, diseases: ['高血压'] } },
      { ask: '还有吗', say: '还有糖尿病', got: { diseases: ['糖尿病'] } },
      { ask: '还有吗', say: '不是糖尿病，是高血脂', got: { diseases: ['高血脂'], removedDiseases: ['糖尿病'] } },
    ]);
    const qa = makeRecord(first.facts, first.messages).audit!.qaSummary;
    expect(qa.map((q) => q.collected)).toEqual([['疾病: 高血压'], ['疾病: 糖尿病'], ['疾病: 高血脂', '撤掉疾病: 糖尿病']]);
  });

  it('追问树用原题；上传报告写明来源', () => {
    const { facts, messages } = talk([
      { ask: '您好', say: '有肺结节', got: { ...BASE, diseases: ['肺结节'] } },
      { ask: 'x', tree: ['肺结节', 'CT 报告中最大结节的直径是？'], say: '6–8 毫米', got: { treeAnswers: { 肺结节: ['6–8 毫米'] } } },
      { ask: 'x', say: '已上传体检报告', file: 'a.pdf', got: { rawAnomalies: ['胰腺回声增强'] } },
    ]);
    const qa = makeRecord(facts, messages).audit!.qaSummary;
    expect(qa[1].question).toBe('「肺结节」CT 报告中最大结节的直径是？');
    expect(qa[2].question).toBe('上传体检报告');
  });
});

describe('核保审核报告', () => {
  const teacher = () =>
    talk([{ ask: '您好', say: '高血压160/100，服药，无并发症', got: { ...BASE, diseases: ['高血压'], systolicBp: 160, diastolicBp: 100, onMedication: '是', hasComplications: '否' } }]);

  it('保留 17 个主表字段与 4 列规则详情，老师示例的结论、加费、转人工一致', () => {
    const { facts, messages } = teacher();
    const [main, rules] = buildReportSections(makeRecord(facts, messages), { includeSignoff: true });
    const labels = main.rows.flatMap((r) => (r.length === 4 ? [r[0], r[2]] : [r[0]]));
    expect(labels).toEqual(['结论编号', '核保结论', '用户姓名', '手机号', '咨询产品', '产品编码', '会话ID', '任务ID', '核保要素', '除外部位', '加费信息', '延期月数', '是否转人工', '工单号', '创建时间', '核保规则', '免责声明']);
    const value = (l: string) => main.rows.flatMap((r) => (r[0] === l ? [r[1]] : r[2] === l ? [r[3]] : []))[0];
    expect([value('核保结论'), value('加费信息'), value('是否转人工')]).toEqual(['加费承保', '加费比例: 20%', '否']);
    expect(value('核保要素')).toBe('年龄: 38，性别: 男性，疾病: 高血压，职业类别: 1，身高: 182cm，体重: 93kg，BMI: 28.1，吸烟: 否，饮酒: 否，等级: 2，收缩压: 160，舒张压: 100，服药: 服药，并发症: 否');
    expect(rules.kind === 'table' && rules.columns.map((c) => c.title)).toEqual(['规则ID', '规则名称', '核保描述', '命中要素']);
  });

  it('没有缺失信息、不转人工时，不出现对应小节', () => {
    const { facts, messages } = teacher();
    expect(titles(makeRecord(facts, messages))).toEqual(['核保详情', '核保规则详情', '风险点标注', '问答摘要']);
  });

  it('缺信息与转人工时分别列出；复核取消转人工后改为系统提示', () => {
    const { facts, messages } = talk([{ ask: '您好', say: '有高血压', got: { ...BASE, diseases: ['高血压'] } }]);
    const record = makeRecord(facts, messages);
    const section = buildReportSections(record, { includeSignoff: true }).find((s) => s.title === '缺失信息与转人工原因')!;
    expect(section.rows.map((r) => r[0])).toEqual(['缺失信息', '转人工原因']);
    expect(section.rows[0][1]).toContain('收缩压、舒张压');
    const reviewed = { ...record, reviewStatus: '人工调整', transferToHuman: false, finalConclusion: '标准体承保', reviewNote: '已核实', reviewerName: '甲' };
    expect(buildReportSections(reviewed, { includeSignoff: true }).flatMap((s) => s.rows.map((r) => r[0]))).toContain('系统提示');
    expect(titles(reviewed)).toContain('人工复核签注');
    const only = { ...record, audit: { ...record.audit!, missingItems: [] } };
    expect(titles(only)).toContain('转人工原因');
  });

  it('旧案件没有审核补充信息时，仍按原模板输出', () => {
    const { facts, messages } = teacher();
    const { audit: _drop, ...old } = makeRecord(facts, messages);
    expect(titles(old)).toEqual(['核保详情', '核保规则详情']);
  });

  it('导出的 HTML 与预览同源，并转义客户输入', () => {
    const { facts, messages } = talk([{ ask: '您好', say: '<img src=x>有高血压', got: { ...BASE, diseases: ['高血压'] } }]);
    const html = renderReportHtml(makeRecord(facts, messages), { includeSignoff: true });
    expect(html).toContain('&lt;img src=x&gt;有高血压');
    expect(html).not.toContain('<img src=x>');
    for (const t of ['核保详情', '核保规则详情', '风险点标注', '缺失信息与转人工原因', '问答摘要']) expect(html).toContain(`<h2>${t}</h2>`);
  });

  it('桌面端随 facts 存取审核信息，取出后不残留在核保要素里', () => {
    const { facts, messages } = teacher();
    const record = makeRecord(facts, messages);
    const packed = JSON.parse(JSON.stringify(packAudit(record))) as UnderwritingCaseRecord;
    expect(packed.audit).toBeUndefined();
    const back = unpackAudit(packed);
    expect(back.audit).toEqual(JSON.parse(JSON.stringify(record.audit)));
    expect(Object.keys(back.facts)).not.toContain('__audit');
  });

  it('取消勾选审核补充时，预览与导出 HTML 严格只保留原 17+4 模板（可选含复核签注）', () => {
    const { facts, messages } = talk([{ ask: '您好', say: '有高血压', got: { ...BASE, diseases: ['高血压'] } }]);
    const record = makeRecord(facts, messages);
    expect(hasAuditSupplements(record)).toBe(true);
    expect(buildReportSections(record, { includeSignoff: false, includeAudit: false }).map((s) => s.title)).toEqual([
      '核保详情',
      '核保规则详情',
    ]);
    const html = renderReportHtml(record, { includeSignoff: false, includeAudit: false });
    expect(html).toContain('<h2>核保详情</h2>');
    expect(html).toContain('<h2>核保规则详情</h2>');
    expect(html).not.toContain('<h2>风险点标注</h2>');
    expect(html).not.toContain('<h2>问答摘要</h2>');
    const { audit: _drop, ...legacy } = record;
    expect(hasAuditSupplements({ ...legacy, transferToHuman: false })).toBe(false);
  });

  it('给客户看的规则说明不带内部口径说明', () => {
    expect(customerRuleDescription({ description: '除外高血压及其并发症。处理方式为项目组的模拟口径。' })).toBe('除外高血压及其并发症。');
  });
});
