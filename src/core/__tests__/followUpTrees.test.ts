import { describe, expect, it } from 'vitest';
import { evaluateUnderwriting, resolveDiseaseTreeOutcome } from '../engine';
import { formatFactsSummary } from '../reportContract';
import { getSeedRules, SEED_DISEASE_TREES } from '../seedData';
import {
  computeNextDialogAction,
  createInitialDialogState,
  extractFactsFromUserText,
  GENERIC_FOLLOW_UP_OPTIONS,
  mergeCustomerFacts,
  OCCUPATION_QUICK_OPTIONS,
} from '../stateMachine';
import type { CustomerFacts, DiseaseTreeNode } from '../types';

const ALL_RULES = getSeedRules();
const EXTRA_TREES = SEED_DISEASE_TREES.filter((t) => t.disease_id.startsWith('DT-X'));

function base(extra: Partial<CustomerFacts>): CustomerFacts {
  return mergeCustomerFacts(
    {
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
    },
    extra
  );
}

/** 走遍一棵树的所有叶子，返回每条路径 */
function allPaths(node: DiseaseTreeNode, prefix: string[] = []): string[][] {
  return node.options.flatMap((opt) => {
    const path = [...prefix, opt.label];
    if (opt.results) return [path];
    if (opt.next) return allPaths(opt.next, path);
    return [];
  });
}

describe('项目组补充的高频病追问树', () => {
  it('共 8 棵，每条路径都能走到四个险种的结论', () => {
    expect(EXTRA_TREES.map((t) => t.name)).toEqual([
      '高尿酸血症', '乳腺结节', '肺结节', '胆囊息肉', '胆结石', '肾结石', '甲状腺功能亢进', '哮喘',
    ]);
    for (const tree of EXTRA_TREES) {
      for (const path of allPaths(tree.tree!)) {
        const resolved = resolveDiseaseTreeOutcome(tree, path);
        expect(resolved.completed, `${tree.name}：${path.join(' → ')}`).toBe(true);
        for (const product of ['寿险', '重疾险', '健康险', '防癌险'] as const) {
          expect(resolved.outcomeMap?.[product]?.conclusion, `${tree.name} ${product}`).toBeTruthy();
        }
      }
    }
  });

  it('客户说痛风，投寿险时先追问是否发作过，而不是直接转人工', () => {
    const facts = base({ diseases: ['高尿酸血症'] });
    const action = computeNextDialogAction({
      productType: '寿险',
      facts,
      state: createInitialDialogState(),
      turnCount: 1,
      rules: ALL_RULES,
    });
    expect(action.activeDiseaseTree).toBe('高尿酸血症');
    expect(action.quickOptions).toContain('是');
  });

  it('痛风发作过、无肾损害、近一年发作少于 2 次：健康险除外、重疾险加费、寿险标体', () => {
    const answers = ['是', '否', '是'];
    const facts = base({ diseases: ['高尿酸血症'], treeAnswers: { 高尿酸血症: answers } });
    const health = evaluateUnderwriting({ productType: '健康险', facts, rules: ALL_RULES });
    const ci = evaluateUnderwriting({ productType: '重疾险', facts, rules: ALL_RULES });
    const life = evaluateUnderwriting({ productType: '寿险', facts, rules: ALL_RULES });
    expect(health.finalConclusion).toBe('除外责任');
    expect(health.exclusionPartsText).toContain('痛风');
    expect(ci.finalConclusion).toBe('加费承保');
    expect(life.finalConclusion).toBe('标准体承保');
    expect(life.transferToHuman).toBe(false);
  });

  it('肺结节 6–8 毫米且稳定 2 年：不再一律拒保，重疾险改为除外肺恶性肿瘤', () => {
    const facts = base({ diseases: ['肺结节'], treeAnswers: { 肺结节: ['6–8 毫米', '是'] } });
    const ci = evaluateUnderwriting({ productType: '重疾险', facts, rules: ALL_RULES });
    expect(ci.finalConclusion).toBe('除外责任');
    expect(ci.exclusionPartsText).toContain('肺恶性肿瘤');
    expect(ci.matchedRules.map((r) => r.ruleCode)).not.toContain('UW-CC-049');
  });
});

describe('语音识别后的口语说法也能离线解析', () => {
  it('qwen3-asr-flash 实测转写结果：年龄、性别、退休、身高、体重、烟酒、血压、服药、结节分级全部解析', () => {
    const text =
      '我今年58岁，女的，已经退休了，身高一米六，体重130斤，不抽烟不喝酒，有高血压，吃着药，血压155、95，还有甲状腺结节，TI-RADS三级。';
    const patch = extractFactsFromUserText(text, base({}));
    expect(patch).toMatchObject({
      age: 58,
      gender: '女',
      occupationClass: 1,
      heightCm: 160,
      weightKg: 65,
      smoking: '否',
      drinking: '否',
      systolicBp: 155,
      diastolicBp: 95,
      onMedication: '是',
    });
    expect(patch.diseases).toEqual(expect.arrayContaining(['高血压', '甲状腺结节']));
  });

  it('一米七五、1米68 都换算成厘米', () => {
    expect(extractFactsFromUserText('身高一米七五', base({})).heightCm).toBe(175);
    expect(extractFactsFromUserText('1米68', base({})).heightCm).toBe(168);
  });
});

describe('问职业时用大白话和快捷按钮', () => {
  it('每个职业快捷按钮都能换算出职业类别，“退休”按 1 类', () => {
    const expected = [1, 1, 1, 2, 4, 4];
    OCCUPATION_QUICK_OPTIONS.forEach((option, i) => {
      expect(extractFactsFromUserText(option, base({})).occupationClass, option).toBe(expected[i]);
    });
  });

  it('只差职业没问时给出职业按钮，提问里不出现“职业类别”这种行话', () => {
    const facts = { ...base({ hasMedicalHistory: false }), occupationClass: undefined };
    const action = computeNextDialogAction({
      productType: '寿险',
      facts,
      state: createInitialDialogState(),
      turnCount: 1,
      rules: ALL_RULES,
    });
    expect(action.quickOptions).toEqual(OCCUPATION_QUICK_OPTIONS);
    expect(action.assistantPrompt).toContain('不用知道是几类');
  });
});

describe('通用追问模板', () => {
  it('没有专属追问树、也没有细分规则的病，统一追问确诊时间、治疗和复查情况，只问一次', () => {
    const facts = base({ diseases: ['颈椎病'] });
    const first = computeNextDialogAction({
      productType: '健康险',
      facts,
      state: createInitialDialogState(),
      turnCount: 1,
      rules: ALL_RULES,
    });
    expect(first.assistantPrompt).toContain('确诊多久');
    expect(first.quickOptions).toEqual(GENERIC_FOLLOW_UP_OPTIONS);

    const second = computeNextDialogAction({
      productType: '健康险',
      facts,
      state: first.nextState,
      turnCount: 2,
      rules: ALL_RULES,
    });
    expect(second.assistantPrompt).not.toContain('确诊多久');
  });

  it('自由回答和每个快捷回答都能解析出对应字段', () => {
    expect(extractFactsFromUserText('确诊 3 年了，一直在吃药，上个月复查正常', base({}))).toMatchObject({
      diagnosisYears: 3,
      onMedication: '是',
      recentCheckNormal: '是',
    });
    expect(extractFactsFromUserText(GENERIC_FOLLOW_UP_OPTIONS[0], base({}))).toMatchObject({
      diagnosisYears: 0,
      onMedication: '是',
      recentCheckNormal: '是',
    });
    expect(extractFactsFromUserText(GENERIC_FOLLOW_UP_OPTIONS[1], base({}))).toMatchObject({
      diagnosisYears: 1,
      onMedication: '否',
      recentCheckNormal: '是',
    });
    expect(extractFactsFromUserText(GENERIC_FOLLOW_UP_OPTIONS[2], base({}))).toMatchObject({
      diagnosisYears: 1,
      onMedication: '是',
      recentCheckNormal: '是',
    });
    expect(extractFactsFromUserText(GENERIC_FOLLOW_UP_OPTIONS[3], base({}))).toMatchObject({
      recentCheckNormal: '否',
    });
  });

  it('核保要素摘要带上确诊年数与近期复查，供核保员参考', () => {
    const summary = formatFactsSummary(base({ diseases: ['颈椎病'], diagnosisYears: 0, recentCheckNormal: '是' }));
    expect(summary).toContain('确诊年数: 不到1年');
    expect(summary).toContain('近期复查: 正常');
  });

  it('没联网时也能认出中文数字分级与正在怀孕', () => {
    expect(extractFactsFromUserText('甲状腺结节TI-RADS三级', base({})).tiRadsGrade).toBe(3);
    expect(extractFactsFromUserText('甲状腺结节4a级', base({})).tiRadsGrade).toBe(4);
    expect(extractFactsFromUserText('高血压二级', base({})).diseaseGrade).toBe(2);
    expect(extractFactsFromUserText('一级亲属有甲状腺结节', base({})).tiRadsGrade).toBeUndefined();
    for (const said of ['怀孕5个月，没有并发症', '现在怀孕五个月了', '怀孕了', '孕20周']) {
      expect(extractFactsFromUserText(said, base({})).isPregnant, said).toBe('是');
    }
    for (const said of ['没有怀孕', '以前怀孕过', '没怀孕']) {
      expect(extractFactsFromUserText(said, base({})).isPregnant, said).toBeUndefined();
    }
  });
});
