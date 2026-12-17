import extraRaw from '../../data/rules_extra.json';
import { parseConditionExpr } from './dsl';
import { appendRuleChanges, buildRuleChange, RULE_CHANGE_LOG_KEY } from './ruleChangeLog';
import type { AppSettingsMap, ProductRecord, RuleRecord } from './types';

/**
 * 项目组补充的规则与产品（data/rules_extra.json）。
 * 不并进老师的初始规则库：每个版本启动时处理一次（记在设置 project_seed_version）：
 * 第一次启动补入全部条目；升级时只补入这个版本新增的条目（since 晚于上次补过的版本），
 * 并把内容仍与旧版完全一致的规则更新到新版。核保师删除或修改过的规则都不会被覆盖。
 * 后台「恢复初始规则库」会把老师的规则和项目组规则一并恢复，避免防癌险没有规则可用。
 */
interface RawExtraRule {
  rule_code: string;
  rule_name: string;
  product_type: string;
  rule_type: string;
  priority: number;
  condition_expr: string;
  conclusion: string;
  extra_rate: number | null;
  exclusion_parts: string;
  defer_months: number | null;
  description: string;
  /** 从哪个版本开始有的；早期条目没有写，按最早版本算 */
  since?: string;
}

export const PROJECT_SEED_VERSION: string = extraRaw.seed_version;
export const PROJECT_SEED_SETTING_KEY = 'project_seed_version';

const FIRST_SEED_VERSION = '2026-12-14.1';
const RAW_RULES = extraRaw.rules as RawExtraRule[];
const SINCE = new Map(RAW_RULES.map((r) => [r.rule_code, r.since ?? FIRST_SEED_VERSION]));

export const PROJECT_EXTRA_RULES: RuleRecord[] = RAW_RULES.map((r) => {
  const { andClauses, orClauses } = parseConditionExpr(r.condition_expr);
  return {
    ruleCode: r.rule_code,
    source: 'project_supplement',
    sourceExcelRow: null,
    ruleName: r.rule_name,
    productType: r.product_type,
    ruleType: r.rule_type,
    priority: r.priority,
    conditionExpr: r.condition_expr,
    andClauses,
    orClauses,
    conclusion: r.conclusion,
    extraRate: r.extra_rate,
    exclusionParts: r.exclusion_parts || '',
    deferMonths: r.defer_months,
    description: r.description,
    enabled: true,
    updatedAt: `${(r.since ?? FIRST_SEED_VERSION).slice(0, 10)} 12:00:00`,
  };
});

export const PROJECT_EXTRA_PRODUCTS: ProductRecord[] = extraRaw.products as ProductRecord[];

/** 历次发布过的旧文本：库里的规则与其中一条完全一致，说明没人改过，可以安全更新 */
const SUPERSEDED: { rule_code: string; condition_expr: string; description: string }[] = extraRaw.superseded;

function isUntouchedOldVersion(current: RuleRecord, latest: RuleRecord): boolean {
  return (
    current.ruleName === latest.ruleName &&
    current.productType === latest.productType &&
    current.priority === latest.priority &&
    current.conclusion === latest.conclusion &&
    (current.extraRate ?? null) === (latest.extraRate ?? null) &&
    (current.exclusionParts || '') === (latest.exclusionParts || '') &&
    (current.deferMonths ?? null) === (latest.deferMonths ?? null) &&
    SUPERSEDED.some(
      (o) =>
        o.rule_code === current.ruleCode &&
        o.condition_expr === current.conditionExpr &&
        o.description === current.description
    )
  );
}

/** 库里缺少的项目组规则（恢复初始规则库之后可以补回） */
export function missingProjectRules(rules: RuleRecord[]): RuleRecord[] {
  const codes = new Set(rules.map((r) => r.ruleCode));
  return PROJECT_EXTRA_RULES.filter((r) => !codes.has(r.ruleCode));
}

export interface ProjectSeedPlan {
  rulesToAdd: RuleRecord[];
  /** 升级到新版的规则（沿用库里的启用/停用状态） */
  rulesToUpdate: RuleRecord[];
  productsToAdd: ProductRecord[];
  /** 本次补种后要写回的设置（版本号与一条修改记录） */
  settingsPatch: Partial<AppSettingsMap>;
}

/** 算出需要补入的规则与产品；已补过当前版本则返回 null */
export function planProjectSeed(params: {
  rules: RuleRecord[];
  products: ProductRecord[];
  settings: AppSettingsMap;
}): ProjectSeedPlan | null {
  if (params.settings[PROJECT_SEED_SETTING_KEY] === PROJECT_SEED_VERSION) return null;
  const currentByCode = new Map(params.rules.map((r) => [r.ruleCode, r]));
  const productIds = new Set(params.products.map((p) => p.id));
  // 以前补过的版本里就有、现在库里缺少的编号，是核保师主动删掉的，不再补回；只补之后才新增的
  const seededVersion = params.settings[PROJECT_SEED_SETTING_KEY];
  const isFirstSeed = !seededVersion;
  const rulesToAdd = PROJECT_EXTRA_RULES.filter(
    (r) => !currentByCode.has(r.ruleCode) && (!seededVersion || SINCE.get(r.ruleCode)! > seededVersion)
  );
  const rulesToUpdate = PROJECT_EXTRA_RULES.flatMap((latest) => {
    const current = currentByCode.get(latest.ruleCode);
    return current && isUntouchedOldVersion(current, latest) ? [{ ...latest, enabled: current.enabled }] : [];
  });
  const productsToAdd = isFirstSeed ? PROJECT_EXTRA_PRODUCTS.filter((p) => !productIds.has(p.id)) : [];
  const settingsPatch: Partial<AppSettingsMap> = { [PROJECT_SEED_SETTING_KEY]: PROJECT_SEED_VERSION };
  const parts = [
    rulesToAdd.length > 0 ? `补充项目组规则 ${rulesToAdd.length} 条` : '',
    rulesToUpdate.length > 0 ? `更新项目组规则 ${rulesToUpdate.map((r) => r.ruleCode).join('、')}` : '',
    productsToAdd.length > 0 ? `补充产品 ${productsToAdd.map((p) => `「${p.name}」`).join('')}` : '',
  ].filter(Boolean);
  if (parts.length > 0) {
    settingsPatch[RULE_CHANGE_LOG_KEY] = appendRuleChanges(params.settings[RULE_CHANGE_LOG_KEY], [
      buildRuleChange({
        action: 'seed',
        operator: '系统（项目组补充数据）',
        summary: `${parts.join('；')}（版本 ${PROJECT_SEED_VERSION}）`,
      }),
    ]);
  }
  return { rulesToAdd, rulesToUpdate, productsToAdd, settingsPatch };
}
