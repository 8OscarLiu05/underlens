import { describe, expect, it } from 'vitest';
import { evaluateUnderwriting, findKnowledgeEntry } from '../engine';
import { collectRuleDiseaseNames } from '../diseaseMentions';
import { MEDICAL_KNOWLEDGE, SEED_DISEASE_TREES, getSeedRules } from '../seedData';
import type { CustomerFacts } from '../types';

const ALL_RULES = getSeedRules();
const RULE_DISEASES = new Set(collectRuleDiseaseNames(ALL_RULES));

function facts(extra: Partial<CustomerFacts>): CustomerFacts {
  return {
    diseases: [],
    rawAnomalies: [],
    treeAnswers: {},
    age: 40,
    gender: '男',
    heightCm: 172,
    weightKg: 66,
    occupationClass: 1,
    smoking: '否',
    drinking: '否',
    ...extra,
  };
}

describe('医学知识库', () => {
  it('每条带正文的记录都有科普、核保关注点、资料清单、缺资料影响和至少一条出处', () => {
    const full = MEDICAL_KNOWLEDGE.filter((e) => !e.references_only);
    expect(full.length).toBe(42);
    for (const e of full) {
      expect(e.summary, e.name).toBeTruthy();
      expect(e.underwriting_focus?.length, e.name).toBeGreaterThan(0);
      expect(e.required_docs?.length, e.name).toBeGreaterThan(0);
      expect(e.missing_impact, e.name).toBeTruthy();
      expect(e.references.length, e.name).toBeGreaterThan(0);
    }
  });

  it('科普出处都是真正的正文页，不用站内检索页凑数；指南只标为题录', () => {
    for (const e of MEDICAL_KNOWLEDGE) {
      for (const ref of e.references) {
        const label = `${e.name}：${ref.name}`;
        if (!ref.url) {
          expect(ref.link_type, label).toBeUndefined();
          continue;
        }
        expect(ref.url, label).not.toMatch(/search/i);
        expect(ref.checked_at, label).toBeTruthy();
        if (ref.link_type === 'article') {
          expect(ref.url, label).toMatch(/^https:\/\/www\.(msdmanuals\.cn|who\.int|mayoclinic\.org)\//);
        } else {
          expect(ref.link_type, label).toBe('record');
        }
      }
    }
  });

  it('带正文的记录至少有一条正文出处，同一条记录里出处不重名', () => {
    for (const e of MEDICAL_KNOWLEDGE.filter((x) => !x.references_only)) {
      expect(e.references.some((r) => r.link_type === 'article'), e.name).toBe(true);
      expect(new Set(e.references.map((r) => r.name)).size, e.name).toBe(e.references.length);
    }
  });

  it('每棵追问树的结论页出处不重复，且不再出现查不到的指南名称', () => {
    const notFound = ['上尿路梗阻与肾积水诊疗共识', '心电图诊断标准专家共识', '心律失常诊疗指南', '腹部超声检查规范指南'];
    for (const tree of SEED_DISEASE_TREES) {
      const decision = evaluateUnderwriting({ productType: '寿险', facts: facts({ diseases: [tree.name] }), rules: ALL_RULES });
      const names = decision.popCards.find((c) => c.diseaseName === tree.name)?.references?.map((r) => r.name) || [];
      expect(names, tree.name).toContain(tree.authority_source);
      expect(new Set(names).size, tree.name).toBe(names.length);
      for (const bad of notFound) expect(names.join(), tree.name).not.toContain(bad);
    }
  });

  it('知识库病名都能对上规则库或追问树里的病名（别名除外）', () => {
    const treeNames = new Set(SEED_DISEASE_TREES.map((t) => t.name));
    const unmatched = MEDICAL_KNOWLEDGE.map((e) => e.name).filter(
      (n) => !RULE_DISEASES.has(n) && !treeNames.has(n) && !['BMI偏高', '胰腺回声增强', 'QRS时限增宽'].includes(n)
    );
    expect(unmatched).toEqual([]);
  });

  it('客户说“痛风”时结论页有科普卡、核保关注点和资料清单', () => {
    expect(findKnowledgeEntry('痛风')?.name).toBe('高尿酸血症');
    const decision = evaluateUnderwriting({
      productType: '健康险',
      facts: facts({ diseases: ['高尿酸血症'] }),
      rules: ALL_RULES,
    });
    const card = decision.popCards.find((c) => c.diseaseName === '高尿酸血症');
    expect(card).toBeDefined();
    expect(card!.keyPoints).toContain('血尿酸数值');
    expect(card!.authorityUrl).toMatch(/msdmanuals\.cn/);
    expect(decision.requiredDocsSummary.some((d) => d.disease === '高尿酸血症')).toBe(true);
  });

  it('追问树疾病保留老师材料里的正文，同时补上可点开的出处', () => {
    const decision = evaluateUnderwriting({
      productType: '寿险',
      facts: facts({ diseases: ['支气管扩张'] }),
      rules: ALL_RULES,
    });
    const card = decision.popCards.find((c) => c.diseaseName === '支气管扩张');
    const tree = SEED_DISEASE_TREES.find((t) => t.name === '支气管扩张');
    expect(card?.summary).toBe(tree?.definition);
    expect(card?.references?.some((r) => r.url?.includes('msdmanuals.cn'))).toBe(true);
    expect(card?.references?.some((r) => r.name === tree?.authority_source)).toBe(true);
  });
});
