import { formatGroupsToDsl, parseConditionExpr } from './dsl';
import { formatLocalDateTime } from './localTime';
import type { DslClause, RuleRecord } from './types';

export interface RulePackJson {
  format: 'underlens-rule-pack';
  schemaVersion: string;
  exportedAt: string;
  totalRules: number;
  rules: RuleRecord[];
}

export interface JsonRuleImportResult {
  rules: RuleRecord[];
  errors: Array<{ index: number; message: string }>;
}

/**
 * 将当前规则库导出为可独立保存与热替换的结构化 JSON 规则包
 */
export function exportRulesToJsonPack(rules: RuleRecord[]): string {
  const payload: RulePackJson = {
    format: 'underlens-rule-pack',
    schemaVersion: '1.0.0',
    exportedAt: new Date().toISOString(),
    totalRules: rules.length,
    rules,
  };
  return JSON.stringify(payload, null, 2);
}

/**
 * 解析导入的 JSON 规则包（兼容 underlens-rule-pack、data/rules_cleaned.json 及纯规则数组）
 */
export function parseRulesFromJsonText(rawText: string): JsonRuleImportResult {
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawText);
  } catch (err) {
    return {
      rules: [],
      errors: [
        {
          index: 0,
          message: `JSON 格式解析失败：${err instanceof Error ? err.message : String(err)}`,
        },
      ],
    };
  }

  let rawList: unknown[] | null = null;
  if (Array.isArray(parsed)) {
    rawList = parsed;
  } else if (parsed && typeof parsed === 'object' && Array.isArray((parsed as { rules?: unknown }).rules)) {
    rawList = (parsed as { rules: unknown[] }).rules;
  }

  if (!rawList || rawList.length === 0) {
    return {
      rules: [],
      errors: [{ index: 0, message: '未在 JSON 中找到有效的 rules 规则数组' }],
    };
  }

  const now = formatLocalDateTime();
  const rules: RuleRecord[] = [];
  const errors: Array<{ index: number; message: string }> = [];

  rawList.forEach((item, idx) => {
    if (!item || typeof item !== 'object') {
      errors.push({ index: idx + 1, message: '规则条目不是合法对象' });
      return;
    }
    const obj = item as Record<string, unknown>;
    const ruleCode = String(obj.ruleCode ?? obj.rule_code ?? `UW-JSON-${String(idx + 1).padStart(3, '0')}`).trim();
    const ruleName = String(obj.ruleName ?? obj.rule_name ?? '').trim();
    const productType = String(obj.productType ?? obj.product_type ?? '').trim();
    const ruleType = String(obj.ruleType ?? obj.rule_type ?? '核保规则').trim() || '核保规则';
    const conclusion = String(obj.conclusion ?? '').trim();
    const priority = Number(obj.priority ?? 10);

    if (!ruleName || !productType || !conclusion) {
      errors.push({
        index: idx + 1,
        message: `规则 ${ruleCode} 缺少必填字段（ruleName / productType / conclusion）`,
      });
      return;
    }
    if (Number.isNaN(priority)) {
      errors.push({ index: idx + 1, message: `规则 ${ruleCode} 的优先级不是数字` });
      return;
    }

    try {
      let andClauses: DslClause[] = [];
      let orClauses: DslClause[] = [];
      let conditionExpr = String(obj.conditionExpr ?? obj.condition_expr ?? '').trim();

      if (Array.isArray(obj.andClauses) || Array.isArray(obj.orClauses)) {
        andClauses = (obj.andClauses as DslClause[]) || [];
        orClauses = (obj.orClauses as DslClause[]) || [];
        if (!conditionExpr) {
          conditionExpr = formatGroupsToDsl(andClauses, orClauses);
        }
      } else if (obj.condition_ast && typeof obj.condition_ast === 'object') {
        const ast = obj.condition_ast as { logic?: string; clauses?: DslClause[] };
        const clauses = Array.isArray(ast.clauses) ? ast.clauses : [];
        if (ast.logic === 'OR') orClauses = clauses;
        else andClauses = clauses;
        if (!conditionExpr) {
          conditionExpr = formatGroupsToDsl(andClauses, orClauses);
        }
      } else if (conditionExpr) {
        const parsedCond = parseConditionExpr(conditionExpr);
        andClauses = parsedCond.andClauses;
        orClauses = parsedCond.orClauses;
      } else {
        throw new Error('缺少触发条件（conditionExpr 或 andClauses/orClauses）');
      }

      if (andClauses.length === 0 && orClauses.length === 0) {
        throw new Error('规则至少需要配置 1 条有效触发条件');
      }

      const rawExtraRate = obj.extraRate ?? obj.extra_rate;
      const extraRate =
        rawExtraRate === null || rawExtraRate === undefined || rawExtraRate === ''
          ? null
          : Number(rawExtraRate);
      const rawDefer = obj.deferMonths ?? obj.defer_months;
      const deferMonths =
        rawDefer === null || rawDefer === undefined || rawDefer === ''
          ? null
          : Math.round(Number(rawDefer));

      rules.push({
        ruleCode,
        source: String(obj.source ?? 'json_import'),
        sourceExcelRow:
          obj.sourceExcelRow !== undefined
            ? (obj.sourceExcelRow as number | null)
            : (obj.source_excel_row as number | null) ?? null,
        ruleName,
        productType,
        ruleType,
        priority,
        conditionExpr,
        andClauses,
        orClauses,
        conclusion,
        extraRate: extraRate !== null && !Number.isNaN(extraRate) ? extraRate : null,
        exclusionParts: String(obj.exclusionParts ?? obj.exclusion_parts ?? '').trim(),
        deferMonths: deferMonths !== null && !Number.isNaN(deferMonths) ? deferMonths : null,
        description: String(obj.description ?? ruleName).trim(),
        enabled: obj.enabled !== false,
        updatedAt: now,
      });
    } catch (err) {
      errors.push({
        index: idx + 1,
        message: `规则 ${ruleCode} 校验失败：${err instanceof Error ? err.message : String(err)}`,
      });
    }
  });

  return { rules, errors };
}
