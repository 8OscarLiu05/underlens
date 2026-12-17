import { describe, expect, it } from 'vitest';
import { filterRules } from '../adminHelpers';
import { evaluateUnderwriting } from '../engine';
import {
  buildKnowledgeTopics,
  buildTalkScript,
  findTopic,
  KNOWLEDGE_SYSTEMS,
  outcomesForTopic,
  searchTopics,
  splitLead,
  splitMeasures,
  topicToShareText,
  treeQuestionsForTopic,
} from '../knowledgeBase';
import { PROJECT_EXTRA_RULES } from '../projectSeed';
import { getSeedRules, MEDICAL_KNOWLEDGE, SEED_DISEASE_TREES } from '../seedData';

const RULES = [...getSeedRules(), ...PROJECT_EXTRA_RULES];
const TOPICS = buildKnowledgeTopics();
const topic = (name: string) => TOPICS.find((t) => t.name === name)!;

describe('医学知识库：归类与内容', () => {
  it('知识库每条都能浏览，且正文、资料清单、出处齐全', () => {
    expect(TOPICS.map((t) => t.name).sort()).toEqual(MEDICAL_KNOWLEDGE.map((e) => e.name).sort());
    for (const t of TOPICS) {
      expect(t.summary, t.name).toBeTruthy();
      expect(t.docs.length, t.name).toBeGreaterThan(0);
      expect(t.references.length, t.name).toBeGreaterThan(0);
      expect(t.glyph, t.name).toHaveLength(1);
    }
  });

  it('数据里的每个细分类都归到了某一大类，没有漏下的', () => {
    const mapped = new Set(KNOWLEDGE_SYSTEMS.flatMap((s) => s.categories));
    const used = [
      ...MEDICAL_KNOWLEDGE.map((e) => e.category),
      ...SEED_DISEASE_TREES.map((t) => t.category),
    ].filter((c): c is string => Boolean(c));
    expect(used.filter((c) => !mapped.has(c))).toEqual([]);
    for (const s of KNOWLEDGE_SYSTEMS) expect(TOPICS.some((t) => t.system.key === s.key), s.label).toBe(true);
  });

  it('切分正文只改排版，不增删一个字', () => {
    for (const t of TOPICS) {
      const { lead, rest } = splitLead(t.summary);
      expect(lead + rest).toBe(t.summary);
      expect(splitMeasures(t.summary).map((p) => p.text).join('')).toBe(t.summary);
    }
    expect(splitMeasures(topic('高血压').summary).filter((p) => p.measure).map((p) => p.text.trim())).toEqual([
      '≥140 mmHg',
      '≥90 mmHg',
    ]);
  });
});

describe('医学知识库：检索', () => {
  it.each([
    ['痛风', '高尿酸血症'],
    ['甲亢', '甲状腺功能亢进'],
    ['乙型肝炎', '乙肝'],
    ['血压高', '高血压'],
    ['copd', '慢性阻塞性肺疾病'],
    ['TI-RADS', '甲状腺结节'],
  ])('搜「%s」第一条是「%s」', (query, name) => {
    expect(searchTopics(TOPICS, query)[0]?.name).toBe(name);
  });

  it('空检索返回全部，可按类别收窄，搜不到就是空', () => {
    expect(searchTopics(TOPICS, '  ')).toHaveLength(TOPICS.length);
    expect(searchTopics(TOPICS, '', 'lung').every((t) => t.system.key === 'lung')).toBe(true);
    expect(searchTopics(TOPICS, '梅尼埃病')).toEqual([]);
  });

  it('确认卡片里的病名能对上科普，没收录的不硬凑', () => {
    expect(findTopic(TOPICS, '痛风')?.name).toBe('高尿酸血症');
    expect(findTopic(TOPICS, '脂肪肝')?.name).toBe('脂肪肝');
    expect(findTopic(TOPICS, '梅尼埃病')).toBeUndefined();
  });
});

describe('医学知识库：讲解词', () => {
  it('每一句病情说明都是知识库原文，结尾固定说明不承诺结果', () => {
    for (const t of TOPICS) {
      const parts = buildTalkScript(t);
      for (const s of parts[0].text.match(/[^。]+。?/g)!) expect(t.summary, t.name).toContain(s);
      const all = parts.map((p) => p.text).join('');
      for (const item of [...t.focus, ...t.docs]) expect(all, t.name).toContain(item);
      expect(parts.at(-1)!.text).toContain('以核保结论为准');
    }
  });

  it('给客户的文字版不带规则编号和内部结论', () => {
    for (const t of TOPICS) {
      const text = topicToShareText(t);
      expect(text, t.name).not.toMatch(/UW-|DT-|拒保/);
      expect(text).toContain('不能代替医生诊断');
    }
  });
});

describe('医学知识库：各险种可能的结果', () => {
  it('停用或修改规则后，这里跟着变', () => {
    const before = outcomesForTopic(topic('脂肪肝'), RULES).find((o) => o.productType === '健康险')!;
    expect(before.conclusions).toEqual(['除外责任', '延期承保']);
    const disabled = RULES.map((r) => (before.ruleCodes.includes(r.ruleCode) ? { ...r, enabled: false } : r));
    expect(outcomesForTopic(topic('脂肪肝'), disabled).some((o) => o.productType === '健康险')).toBe(false);
  });

  it('有追问树的病以追问树为准，不再列出被它取代的笼统规则', () => {
    const lung = outcomesForTopic(topic('肺结节'), RULES).find((o) => o.productType === '健康险')!;
    expect(lung.fromTree).toBe(true);
    expect(lung.conclusions).not.toContain('拒保');
  });

  it('只写血压、没写病名的规则也算在高血压里', () => {
    const life = outcomesForTopic(topic('高血压'), RULES).find((o) => o.productType === '寿险')!;
    expect(life.ruleCodes).toContain('UW-CC-665');
  });

  it('引擎实际给出的结论，都在列出的范围内', () => {
    for (const t of TOPICS) {
      const listed = outcomesForTopic(t, RULES);
      for (const productType of ['寿险', '重疾险', '健康险', '防癌险', '意外险']) {
        const decision = evaluateUnderwriting({
          productType,
          rules: RULES,
          facts: {
            age: 40, gender: '男', heightCm: 172, weightKg: 66, occupationClass: 1, smoking: '否', drinking: '否',
            diseases: [t.name], rawAnomalies: [], treeAnswers: {},
          },
        });
        const own = decision.matchedRules.filter((r) => r.ruleSource === 'rule_base').map((r) => r.conclusion);
        const tree = listed.find((o) => o.productType === productType);
        // 追问还没答完时引擎先用笼统规则兜底，答完后由追问树取代，这里列的是答完后的范围
        if (tree?.fromTree) continue;
        for (const c of own) expect(tree?.conclusions, `${t.name} ${productType}`).toContain(c);
      }
    }
  });

  it('「去规则库看」带过去的词，能把列出的规则全部搜出来', () => {
    for (const t of TOPICS) {
      for (const o of outcomesForTopic(t, RULES)) {
        if (o.ruleCodes.length === 0) continue;
        const found = o.ruleQueries.flatMap((query) =>
          filterRules(RULES, {
            query, productType: o.productType, ruleType: '全部', conclusion: '全部', status: 'all',
          }).map((r) => r.ruleCode)
        );
        expect(found, `${t.name} ${o.productType} 搜「${o.ruleQueries.join('、')}」`).toEqual(expect.arrayContaining(o.ruleCodes));
      }
    }
  });

  it('追问清单按顺序列出且不重复', () => {
    const questions = treeQuestionsForTopic(topic('高尿酸血症')).map((q) => q.question);
    expect(questions[0]).toContain('痛风发作');
    expect(new Set(questions).size).toBe(questions.length);
    expect(treeQuestionsForTopic(topic('高血脂'))).toEqual([]);
  });
});
