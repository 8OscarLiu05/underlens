import type { RuleRecord } from './types';

/**
 * 规则修改记录：谁在什么时候改了哪条规则、改前改后是什么。
 * 存在通用设置表的 rule_change_log 键里（浏览器版 localStorage / 桌面版 SQLite app_settings），
 * 不新增数据库表，桌面端无需改 Rust 即可使用。
 */
export type RuleChangeAction = 'create' | 'update' | 'delete' | 'enable' | 'disable' | 'import' | 'replace' | 'reset' | 'seed';

export interface RuleFieldChange {
  field: string;
  before: string;
  after: string;
}

export interface RuleChangeEntry {
  id: string;
  at: string;
  action: RuleChangeAction;
  operator: string;
  ruleCode?: string;
  ruleName?: string;
  productType?: string;
  summary: string;
  changes?: RuleFieldChange[];
  /** 按新规则试算，谁的结论会变 */
  impact?: string;
}

export const RULE_CHANGE_LOG_KEY = 'rule_change_log';
export const RULE_CHANGE_LOG_LIMIT = 300;

export const RULE_CHANGE_ACTION_LABEL: Record<RuleChangeAction, string> = {
  create: '新建',
  update: '修改',
  delete: '删除',
  enable: '启用',
  disable: '停用',
  import: 'Excel/JSON 合并导入',
  replace: '整库替换',
  reset: '重置为初始规则库',
  seed: '补充项目组规则',
};

const TRACKED_FIELDS: Array<[keyof RuleRecord, string]> = [
  ['ruleName', '规则名称'],
  ['productType', '适用产品'],
  ['ruleType', '规则类型'],
  ['priority', '优先级'],
  ['conditionExpr', '命中条件'],
  ['conclusion', '核保结论'],
  ['extraRate', '加费比例'],
  ['exclusionParts', '除外部位'],
  ['deferMonths', '延期月数'],
  ['description', '核保描述'],
  ['enabled', '启用状态'],
];

function show(value: unknown): string {
  if (value === null || value === undefined || value === '') return '-';
  if (typeof value === 'boolean') return value ? '启用' : '停用';
  return String(value);
}

/** 逐字段比较两版规则，只列出真正变了的字段 */
export function diffRule(before: RuleRecord | undefined, after: RuleRecord | undefined): RuleFieldChange[] {
  const changes: RuleFieldChange[] = [];
  for (const [field, label] of TRACKED_FIELDS) {
    const b = before ? show(before[field]) : '-';
    const a = after ? show(after[field]) : '-';
    if (b !== a) changes.push({ field: label, before: b, after: a });
  }
  return changes;
}

function stamp(date = new Date()): string {
  const p = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${p(date.getMonth() + 1)}-${p(date.getDate())} ${p(date.getHours())}:${p(date.getMinutes())}:${p(date.getSeconds())}`;
}

export function buildRuleChange(params: {
  action: RuleChangeAction;
  before?: RuleRecord;
  after?: RuleRecord;
  summary?: string;
  operator?: string;
  at?: Date;
  impact?: string;
}): RuleChangeEntry {
  const { action, before, after } = params;
  const rule = after || before;
  const changes = action === 'create' || action === 'update' ? diffRule(before, after) : undefined;
  const label = RULE_CHANGE_ACTION_LABEL[action];
  return {
    id: `RCL-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
    at: stamp(params.at),
    action,
    operator: params.operator || '核保师（本机）',
    ruleCode: rule?.ruleCode,
    ruleName: rule?.ruleName,
    productType: rule?.productType,
    summary:
      params.summary ||
      (rule
        ? `${label}规则 ${rule.ruleCode}「${rule.ruleName}」${changes && changes.length > 0 ? `（${changes.map((c) => c.field).join('、')}）` : ''}`
        : label),
    ...(changes ? { changes } : {}),
    ...(params.impact ? { impact: params.impact } : {}),
  };
}

export function parseRuleChangeLog(raw: string | undefined): RuleChangeEntry[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as RuleChangeEntry[]) : [];
  } catch {
    return [];
  }
}

/** 新记录排在最前，超过上限时丢弃最旧的 */
export function appendRuleChanges(raw: string | undefined, entries: RuleChangeEntry[]): string {
  const next = [...entries, ...parseRuleChangeLog(raw)].slice(0, RULE_CHANGE_LOG_LIMIT);
  return JSON.stringify(next);
}

/** 规则库版本号：按修改次数与最后修改时间生成，便于说明“为什么同一个客户前后结论不同” */
export function ruleLibraryVersion(log: RuleChangeEntry[]): string {
  if (log.length === 0) return 'v1（初始规则库）';
  return `v${log.length + 1}（最后修改 ${log[0].at}）`;
}
