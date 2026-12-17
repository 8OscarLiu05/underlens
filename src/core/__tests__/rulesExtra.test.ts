import { describe, expect, it } from 'vitest';
import { evaluateUnderwriting } from '../engine';
import {
  PROJECT_EXTRA_PRODUCTS,
  PROJECT_EXTRA_RULES,
  PROJECT_SEED_SETTING_KEY,
  PROJECT_SEED_VERSION,
  missingProjectRules,
  planProjectSeed,
} from '../projectSeed';
import {
  appendRuleChanges,
  buildRuleChange,
  diffRule,
  parseRuleChangeLog,
  RULE_CHANGE_LOG_KEY,
  RULE_CHANGE_LOG_LIMIT,
} from '../ruleChangeLog';
import rulesExtraRaw from '../../../data/rules_extra.json';
import { getSeedRules, SEED_PRODUCTS } from '../seedData';
import { mergeCustomerFacts } from '../stateMachine';
import type { AppSettingsMap, CustomerFacts } from '../types';

const SEED = getSeedRules();
const ALL = [...SEED, ...PROJECT_EXTRA_RULES];
const SETTINGS: AppSettingsMap = {
  offline_fallback_enabled: 'true',
  active_chat_provider_id: 'x',
  active_vision_provider_id: 'x',
  sales_card_json: '{}',
};

function facts(extra: Partial<CustomerFacts>): CustomerFacts {
  return mergeCustomerFacts(
    {
      diseases: [],
      rawAnomalies: [],
      treeAnswers: {},
      age: 50,
      gender: '女',
      heightCm: 160,
      weightKg: 55,
      occupationClass: 1,
      smoking: '否',
      drinking: '否',
    },
    extra
  );
}

describe('项目组补充规则', () => {
  it('全部条件都能解析，编号不与初始规则库冲突', () => {
    const seedCodes = new Set(SEED.map((r) => r.ruleCode));
    for (const r of PROJECT_EXTRA_RULES) {
      expect(r.andClauses.length + r.orClauses.length, r.ruleCode).toBeGreaterThan(0);
      expect(seedCodes.has(r.ruleCode), r.ruleCode).toBe(false);
      expect(r.description, r.ruleCode).toBeTruthy();
    }
  });

  it('高血压 1 级在服药、无并发症：健康险除外而不再转人工', () => {
    const f = facts({ diseases: ['高血压'], systolicBp: 150, diastolicBp: 95, onMedication: '是', hasComplications: '否' });
    const d = evaluateUnderwriting({ productType: '健康险', facts: f, rules: ALL });
    expect(d.finalConclusion).toBe('除外责任');
    expect(d.matchedRules.map((r) => r.ruleCode)).toContain('UW-PX-001');
    expect(d.transferToHuman).toBe(false);
  });

  it('只有舒张压超标的 2 级高血压也能命中加费', () => {
    const f = facts({ diseases: ['高血压'], systolicBp: 150, diastolicBp: 104, onMedication: '是', hasComplications: '否' });
    const d = evaluateUnderwriting({ productType: '健康险', facts: f, rules: ALL });
    expect(d.finalConclusion).toBe('加费承保');
    expect(d.extraRateTotal).toBe(20);
  });

  it('同一种病命中两条加费规则时只取最高，不重复累加', () => {
    const f = facts({ diseases: ['高血压'], systolicBp: 165, diastolicBp: 102, onMedication: '是', hasComplications: '否' });
    const d = evaluateUnderwriting({ productType: '健康险', facts: f, rules: ALL });
    expect(d.extraRateTotal).toBe(20);
    const kept = d.matchedRules.find((r) => r.conclusion === '加费承保');
    expect(kept?.overriddenRules?.some((s) => s.includes('同病种重复加费'))).toBe(true);
  });

  it('大模型算出的两位小数或算错的 BMI 统一按一位小数、以身高体重为准', () => {
    expect(facts({ heightCm: 162, weightKg: 52, bmi: 19.75 }).bmi).toBe(19.8);
    expect(facts({ heightCm: 170, weightKg: 68, bmi: 30 }).bmi).toBe(23.5);
    expect(facts({ heightCm: 180.5, weightKg: 94.5, bmi: 29 }).bmi).toBe(29);
  });

  it('不同疾病的加费照常累加（BMI 与高血压）', () => {
    const f = facts({
      diseases: ['高血压'],
      heightCm: 160,
      weightKg: 72,
      systolicBp: 165,
      diastolicBp: 102,
      onMedication: '是',
      hasComplications: '否',
    });
    const d = evaluateUnderwriting({ productType: '健康险', facts: f, rules: ALL });
    expect(d.extraRateTotal).toBe(35);
  });

  it('3 级高血压：健康险拒保，寿险延期 6 个月', () => {
    const f = facts({ diseases: ['高血压'], systolicBp: 185, diastolicBp: 112, hasComplications: '否' });
    expect(evaluateUnderwriting({ productType: '健康险', facts: f, rules: ALL }).finalConclusion).toBe('拒保');
    const life = evaluateUnderwriting({ productType: '寿险', facts: f, rules: ALL });
    expect(life.finalConclusion).toBe('延期承保');
    expect(life.deferMonthsMax).toBe(6);
  });
});

describe('防癌险', () => {
  it('新增一款防癌险产品，使用独立的产品编码', () => {
    expect(PROJECT_EXTRA_PRODUCTS.map((p) => p.productType)).toEqual(['防癌险']);
    expect(SEED_PRODUCTS.some((p) => p.code === PROJECT_EXTRA_PRODUCTS[0].code)).toBe(false);
  });

  it('高血压、脂肪肝等常见慢病标准体承保，不被转人工', () => {
    const f = facts({ diseases: ['高血压', '脂肪肝'], systolicBp: 150, diastolicBp: 95 });
    const d = evaluateUnderwriting({ productType: '防癌险', facts: f, rules: ALL });
    expect(d.finalConclusion).toBe('标准体承保');
    expect(d.transferToHuman).toBe(false);
  });

  it('乙肝除外原发性肝癌；恶性肿瘤病史拒保', () => {
    const hbv = evaluateUnderwriting({ productType: '防癌险', facts: facts({ diseases: ['乙肝'] }), rules: ALL });
    expect(hbv.finalConclusion).toBe('除外责任');
    expect(hbv.exclusionPartsText).toContain('原发性肝癌');
    const cancer = evaluateUnderwriting({ productType: '防癌险', facts: facts({ diseases: ['癌症史'] }), rules: ALL });
    expect(cancer.finalConclusion).toBe('拒保');
  });

  it('追问树病种走防癌险分支：乳腺结节 3 级稳定 → 除外乳腺恶性肿瘤', () => {
    const f = facts({ diseases: ['乳腺结节'], treeAnswers: { 乳腺结节: ['3 级', '是'] } });
    const d = evaluateUnderwriting({ productType: '防癌险', facts: f, rules: ALL });
    expect(d.finalConclusion).toBe('除外责任');
    expect(d.exclusionPartsText).toContain('乳腺恶性肿瘤');
  });
});

describe('启动补种与规则修改记录', () => {
  it('首次启动补入全部项目组规则和防癌险产品，并写一条修改记录；补过之后不再重复', () => {
    const plan = planProjectSeed({ rules: SEED, products: SEED_PRODUCTS, settings: SETTINGS });
    expect(plan?.rulesToAdd).toHaveLength(PROJECT_EXTRA_RULES.length);
    expect(plan?.productsToAdd).toHaveLength(1);
    expect(plan?.settingsPatch[PROJECT_SEED_SETTING_KEY]).toBe(PROJECT_SEED_VERSION);
    expect(parseRuleChangeLog(plan?.settingsPatch[RULE_CHANGE_LOG_KEY])[0].action).toBe('seed');

    const again = planProjectSeed({
      rules: ALL,
      products: [...SEED_PRODUCTS, ...PROJECT_EXTRA_PRODUCTS],
      settings: { ...SETTINGS, [PROJECT_SEED_SETTING_KEY]: PROJECT_SEED_VERSION },
    });
    expect(again).toBeNull();
  });

  it('核保师删掉的补充规则，在同一版本下不会被补回来', () => {
    const plan = planProjectSeed({
      rules: SEED,
      products: SEED_PRODUCTS,
      settings: { ...SETTINGS, [PROJECT_SEED_SETTING_KEY]: PROJECT_SEED_VERSION },
    });
    expect(plan).toBeNull();
  });

  it('升级时补入新版本才有的规则；旧规则只更新没人改过的，保留停用状态；改过的、删掉的都不动', () => {
    const toOld = (code: string) => {
      const latest = PROJECT_EXTRA_RULES.find((r) => r.ruleCode === code)!;
      const old = rulesExtraRaw.superseded.find((o) => o.rule_code === code)!;
      return { ...latest, conditionExpr: old.condition_expr, description: old.description };
    };
    const untouched = { ...toOld('UW-PX-108'), enabled: false };
    const edited = { ...toOld('UW-PX-104'), priority: 1 };
    const plan = planProjectSeed({
      rules: [...SEED, untouched, edited],
      products: SEED_PRODUCTS,
      settings: { ...SETTINGS, [PROJECT_SEED_SETTING_KEY]: '2026-12-14.1' },
    });
    // 旧版本里就有、现在库里没有的（如 UW-PX-001）是被删掉的，不补回
    const added = plan!.rulesToAdd.map((r) => r.ruleCode);
    expect(added).toEqual(rulesExtraRaw.rules.filter((r) => 'since' in r).map((r) => r.rule_code));
    expect(added).toContain('UW-PX-201');
    expect(added).not.toContain('UW-PX-001');
    expect(plan?.productsToAdd).toEqual([]);
    expect(plan?.rulesToUpdate.map((r) => r.ruleCode)).toEqual(['UW-PX-108']);
    expect(plan?.rulesToUpdate[0].enabled).toBe(false);
    expect(plan?.rulesToUpdate[0].conditionExpr).not.toContain('慢性阻塞性肺疾病');
    expect(parseRuleChangeLog(plan?.settingsPatch[RULE_CHANGE_LOG_KEY])[0].summary).toContain('UW-PX-108');
  });

  it('恢复初始规则库之后，能算出要补回哪些项目组规则', () => {
    expect(missingProjectRules(SEED)).toHaveLength(PROJECT_EXTRA_RULES.length);
    expect(missingProjectRules(ALL)).toEqual([]);
  });

  it('慢阻肺患者肺癌风险较高，防癌险除外肺癌而不是标准体承保', () => {
    const d = evaluateUnderwriting({ productType: '防癌险', facts: facts({ diseases: ['慢性阻塞性肺疾病'] }), rules: ALL });
    expect(d.finalConclusion).toBe('除外责任');
    expect(d.exclusionPartsText).toContain('肺恶性肿瘤');
  });

  it('修改规则时逐字段记下改前改后', () => {
    const before = SEED.find((r) => r.ruleCode === 'UW-CC-007')!;
    const after = { ...before, extraRate: 25, description: '调整后' };
    const changes = diffRule(before, after);
    expect(changes.map((c) => c.field)).toEqual(['加费比例', '核保描述']);
    expect(changes[0]).toMatchObject({ before: '15', after: '25' });

    const entry = buildRuleChange({ action: 'update', before, after });
    expect(entry.summary).toContain('UW-CC-007');
    expect(entry.changes).toHaveLength(2);
  });

  it('记录最多保留 300 条，最新的在最前', () => {
    let raw: string | undefined;
    for (let i = 0; i < RULE_CHANGE_LOG_LIMIT + 5; i += 1) {
      raw = appendRuleChanges(raw, [buildRuleChange({ action: 'reset', summary: `第 ${i} 次` })]);
    }
    const log = parseRuleChangeLog(raw);
    expect(log).toHaveLength(RULE_CHANGE_LOG_LIMIT);
    expect(log[0].summary).toBe(`第 ${RULE_CHANGE_LOG_LIMIT + 4} 次`);
  });
});
