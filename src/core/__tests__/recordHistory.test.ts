import { describe, expect, it } from 'vitest';
import { buildConsultDocument, consultDocumentToText } from '../consultDocument';
import { evaluateUnderwriting, resolveDiseaseTreeOutcome } from '../engine';
import { renderFormBody, renderFormHtml } from '../formDocument';
import { listHealthCells, listProfileCells } from '../formFacts';
import { decisionFromRecord, groupRecords } from '../recordHistory';
import { buildUnderwritingCaseRecord } from '../reportContract';
import { getSeedRules, SEED_DISEASE_TREES, SEED_PRODUCTS } from '../seedData';
import { answerTree, listTreeForms } from '../treeForm';
import type { CustomerFacts } from '../types';

const rules = getSeedRules();
const product = SEED_PRODUCTS.find((p) => p.code === 'LIFE-004')!;
const facts: CustomerFacts = {
  age: 38, gender: '男', occupationClass: 1, occupationName: '教师', heightCm: 182, weightKg: 93, smoking: '否', drinking: '否',
  hasMedicalHistory: true, diseases: ['高血压'], systolicBp: 160, diastolicBp: 100, rawAnomalies: [], treeAnswers: {},
};
const card = { name: '林', title: '顾问', company: '瑞泰', phone: '1', wechat: 'w', slogan: 's' };
const make = (sessionId: string, caseNo: string, createdAt: string, f = facts) =>
  buildUnderwritingCaseRecord({
    caseNo, sessionId, taskId: 'T', product, facts: f, createdAt,
    decision: evaluateUnderwriting({ productType: '寿险', facts: f, rules }),
  });

describe('我的记录', () => {
  it('同一次咨询算多次归在一起，写明每次改了什么；最近的在前', () => {
    const groups = groupRecords([
      make('A', 'UW-1', '2026-12-16 10:00:00'),
      make('B', 'UW-2', '2026-12-16 10:30:00'),
      make('A', 'UW-3', '2026-12-16 11:00:00', { ...facts, systolicBp: 150, diastolicBp: 95 }),
    ]);
    expect(groups.map((g) => g.sessionId)).toEqual(['A', 'B']);
    expect(groups[0].attempts.map((a) => [a.record.caseNo, a.round])).toEqual([['UW-3', 2], ['UW-1', 1]]);
    expect(groups[0].attempts[0].changes).toContainEqual({ label: '收缩压', before: '160', after: '150' });
    expect(groups[0].attempts[1].changes).toEqual([]);
  });

  it('核保员改判后，重新导出的意见书以改判为准，不再引用原来的规则', () => {
    const reviewed = {
      ...make('A', 'UW-1', '2026-12-16 10:00:00'),
      finalConclusion: '除外责任', exclusionParts: '高血压及其并发症', extraRateInfo: '-', reviewStatus: '人工调整',
    };
    const d = decisionFromRecord(reviewed, rules, SEED_DISEASE_TREES);
    expect(d).toMatchObject({ finalConclusion: '除外责任', exclusionPartsText: '高血压及其并发症', extraRateTotal: null, matchedRules: [] });
  });
});

describe('咨询意见书', () => {
  const decision = evaluateUnderwriting({ productType: '寿险', facts, rules });
  const build = (conclusion = true) =>
    buildConsultDocument({
      caseNo: 'UW-1', createdAt: '2026-12-16 10:00:00', product, facts: { ...facts, customerName: '<b>甲</b>' }, decision, salesCard: card,
      include: { conclusion, science: true, docs: true, salesCard: true },
    });

  it('资料逐格列出并带单位，没提供的写明“未提供”', () => {
    const value = (list: Array<{ label: string; value: string }>, l: string) => list.find((c) => c.label === l)?.value;
    expect(value(listProfileCells(facts), '年龄')).toBe('38 周岁');
    expect(value(listProfileCells(facts), '职业')).toBe('教师（1 类）');
    expect(value(listHealthCells(facts), '收缩压')).toBe('160 mmHg');
    expect(value(listProfileCells({ ...facts, age: undefined }), '年龄')).toBe('未提供');
    expect(value(listHealthCells({ ...facts, diseases: [], hasMedicalHistory: undefined }), '既往病史')).toBe('未提供');
  });

  it('预览与导出同一份正文，转义客户输入，不出现规则编号', () => {
    const html = renderFormHtml(build(), 'x');
    expect(html).toContain(renderFormBody(build()));
    expect(html).toContain('&lt;b&gt;甲&lt;/b&gt;');
    expect(html).toContain('加费比例: 20%');
    expect(html).not.toMatch(/UW-CC-/);
    expect(html).toContain('不是保险合同');
  });

  it('不展示结论时，页面和文字版都不泄露结论', () => {
    const doc = build(false);
    for (const out of [renderFormBody(doc), consultDocumentToText(doc)]) expect(out).not.toMatch(/加费承保|20%|参考结论/);
  });
});

describe('在表上直接回答追问', () => {
  it('一路选第一个选项都能走到结论；改前面的题会清掉后面的', () => {
    for (const tree of SEED_DISEASE_TREES.filter((t) => t.tree)) {
      let f: CustomerFacts = { ...facts, diseases: [tree.name], treeAnswers: {} };
      for (let i = 0; i < 8; i += 1) {
        const [form] = listTreeForms(f, SEED_DISEASE_TREES);
        const at = form.levels.findIndex((l) => !l.value);
        if (at < 0) break;
        f = { ...f, treeAnswers: answerTree(f, form, at, form.levels[at].options[0]) };
      }
      const [form] = listTreeForms(f, SEED_DISEASE_TREES);
      expect(form.levels.every((l) => l.value), tree.name).toBe(true);
      expect(resolveDiseaseTreeOutcome(tree, f.treeAnswers[form.disease]).completed, tree.name).toBe(true);
      expect(answerTree(f, form, 0, form.levels[0].options[1])[form.disease]).toHaveLength(1);
    }
  });
});
