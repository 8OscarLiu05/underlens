import * as XLSX from 'xlsx';
import { formatClauseToDsl, formatGroupsToDsl, parseConditionExpr } from './dsl';
import { formatLocalDateTime } from './localTime';
import type { RuleRecord } from './types';

export const EXCEL_TEMPLATE_HEADERS = [
  '规则名称*',
  '适用产品类型*',
  '规则类型',
  '优先级',
  '命中条件*',
  '核保结论*',
  '加费比例(%)',
  '除外部位',
  '延期月数',
  '核保描述',
] as const;

export const EXCEL_TEMPLATE_HINTS = [
  '必填，规则名称',
  '必填，寿险/健康险/重疾险/意外险',
  '投保规则/核保规则',
  '数字，默认10，越小优先级越高',
  '必填，自然语言描述，多条件用"且"(AND)或"或"(OR)连接。如: 疾病患有高血压 且 病情等级等于3',
  '必填，标准体承保/加费承保/除外责任/延期承保/拒保',
  '加费承保时填写，如20表示20%',
  '除外责任时填写，逗号分隔，如: 左肾,右肾',
  '延期承保时填写，月数',
  '核保描述，展示给用户的说明文字',
] as const;

export interface ExcelImportResult {
  rules: RuleRecord[];
  errors: Array<{ rowNumber: number; message: string }>;
  skippedHintRows: number;
}

/**
 * 将规则列表导出为与 rule_template_规则模版.xlsx 1:1 字段对齐的二进制工作簿
 */
export function exportRulesToExcelBytes(rules: RuleRecord[]): Uint8Array {
  const aoa: Array<Array<string | number>> = [
    [...EXCEL_TEMPLATE_HEADERS],
    [...EXCEL_TEMPLATE_HINTS],
  ];

  for (const r of rules) {
    const expr = r.conditionExpr || formatGroupsToDsl(r.andClauses, r.orClauses);
    aoa.push([
      r.ruleName,
      r.productType,
      r.ruleType || '核保规则',
      r.priority ?? 10,
      expr,
      r.conclusion,
      r.extraRate ?? '',
      r.exclusionParts || '',
      r.deferMonths ?? '',
      r.description || '',
    ]);
  }

  const ws = XLSX.utils.aoa_to_sheet(aoa);
  ws['!cols'] = [
    { wch: 36 },
    { wch: 14 },
    { wch: 12 },
    { wch: 10 },
    { wch: 44 },
    { wch: 14 },
    { wch: 14 },
    { wch: 26 },
    { wch: 12 },
    { wch: 44 },
  ];
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, '规则导入模板');
  const out = XLSX.write(wb, { type: 'array', bookType: 'xlsx' }) as ArrayBuffer;
  return new Uint8Array(out);
}

/**
 * 解析按 rule_template_规则模版.xlsx 填写的 Excel 文件并严格校验每条 DSL
 */
export function parseRulesFromExcelBuffer(
  buffer: ArrayBuffer | Uint8Array,
  codePrefix = 'UW-IMP'
): ExcelImportResult {
  const wb = XLSX.read(buffer, { type: 'array' });
  const firstSheet = wb.SheetNames[0];
  if (!firstSheet) {
    return {
      rules: [],
      errors: [{ rowNumber: 1, message: 'Excel 工作簿不含任何工作表' }],
      skippedHintRows: 0,
    };
  }

  const ws = wb.Sheets[firstSheet];
  const rows = XLSX.utils.sheet_to_json<Array<string | number | undefined>>(ws, {
    header: 1,
    defval: '',
  });

  if (rows.length < 2) {
    return {
      rules: [],
      errors: [{ rowNumber: 1, message: '表格缺少数据行' }],
      skippedHintRows: 0,
    };
  }

  const now = formatLocalDateTime();
  const rules: RuleRecord[] = [];
  const errors: Array<{ rowNumber: number; message: string }> = [];
  let skippedHintRows = 0;
  let seq = 0;

  for (let i = 1; i < rows.length; i += 1) {
    const rowNumber = i + 1;
    const row = rows[i];
    if (!row || row.every((c) => String(c ?? '').trim() === '')) {
      continue;
    }

    const ruleName = String(row[0] ?? '').trim();
    const productType = String(row[1] ?? '').trim();
    const ruleType = String(row[2] ?? '核保规则').trim() || '核保规则';
    const rawPriority = String(row[3] ?? '').trim();
    const conditionExpr = String(row[4] ?? '').trim();
    const conclusion = String(row[5] ?? '').trim();
    const rawExtraRate = String(row[6] ?? '').trim().replace(/%$/, '');
    const exclusionParts = String(row[7] ?? '').trim();
    const rawDeferMonths = String(row[8] ?? '').trim();
    const description = String(row[9] ?? '').trim();

    // 自动跳过第 2 行模板填写说明
    if (ruleName.startsWith('必填') || productType.startsWith('必填')) {
      skippedHintRows += 1;
      continue;
    }

    if (!ruleName || !productType || !conditionExpr || !conclusion) {
      errors.push({
        rowNumber,
        message: '缺少必填字段（规则名称* / 适用产品类型* / 命中条件* / 核保结论*）',
      });
      continue;
    }

    try {
      const { andClauses, orClauses } = parseConditionExpr(conditionExpr);
      const priority = rawPriority ? Number(rawPriority) : 10;
      const extraRate = rawExtraRate ? Number(rawExtraRate) : null;
      const deferMonths = rawDeferMonths ? Math.round(Number(rawDeferMonths)) : null;

      if (Number.isNaN(priority)) {
        throw new Error(`优先级不是有效数字：${rawPriority}`);
      }
      if (extraRate !== null && Number.isNaN(extraRate)) {
        throw new Error(`加费比例不是有效数字：${rawExtraRate}`);
      }
      if (deferMonths !== null && Number.isNaN(deferMonths)) {
        throw new Error(`延期月数不是有效数字：${rawDeferMonths}`);
      }

      seq += 1;
      rules.push({
        ruleCode: `${codePrefix}-${String(seq).padStart(3, '0')}`,
        source: 'excel_import',
        sourceExcelRow: rowNumber,
        ruleName,
        productType,
        ruleType,
        priority,
        conditionExpr,
        andClauses,
        orClauses,
        conclusion,
        extraRate,
        exclusionParts,
        deferMonths,
        description: description || ruleName,
        enabled: true,
        updatedAt: now,
      });
    } catch (err) {
      errors.push({
        rowNumber,
        message: err instanceof Error ? err.message : String(err),
      });
    }
  }

  return { rules, errors, skippedHintRows };
}

export interface ReconciledImport {
  rules: RuleRecord[];
  updated: number;
  added: number;
  /** 文件内险种、条件、结论完全相同而被后一行覆盖的行数 */
  collapsed: number;
}

/**
 * 将 Excel 导入的规则与现有规则库对应起来。
 * 10 列模板没有规则编号，若直接按新编号写入，同一条规则会重复存在，加费比例也会重复累加。
 * 依次按「险种+条件+结论」「险种+条件」「险种+名称」匹配；匹配到的沿用原编号、来源与启停状态。
 */
export function reconcileImportedRules(
  existing: RuleRecord[],
  incoming: RuleRecord[],
  codePrefix = 'UW-XLS'
): ReconciledImport {
  const conditionKey = (r: RuleRecord): string => {
    const and = r.andClauses.map(formatClauseToDsl).sort();
    const or = r.orClauses.map(formatClauseToDsl).sort();
    return JSON.stringify([r.productType, and, or]);
  };
  const fullKey = (r: RuleRecord): string => JSON.stringify([conditionKey(r), r.conclusion]);
  const nameKey = (r: RuleRecord): string => JSON.stringify([r.productType, r.ruleName]);

  const unique = new Map<string, RuleRecord>();
  for (const r of incoming) unique.set(fullKey(r), r);
  const rows = Array.from(unique.values());

  // 每条现有规则只能被匹配一次；先完成最精确的一轮，再放宽条件
  const matched = new Map<RuleRecord, RuleRecord>();
  const claimed = new Set<string>();
  for (const keyOf of [fullKey, conditionKey, nameKey]) {
    const index = new Map<string, RuleRecord>();
    for (const r of existing) {
      if (!claimed.has(r.ruleCode) && !index.has(keyOf(r))) index.set(keyOf(r), r);
    }
    for (const row of rows) {
      if (matched.has(row)) continue;
      const target = index.get(keyOf(row));
      if (target && !claimed.has(target.ruleCode)) {
        matched.set(row, target);
        claimed.add(target.ruleCode);
      }
    }
  }

  // 新规则接着现有最大编号往后排，避免覆盖此前导入的其他规则
  let seq = 0;
  for (const r of existing) {
    if (!r.ruleCode.startsWith(`${codePrefix}-`)) continue;
    const n = Number(r.ruleCode.slice(codePrefix.length + 1));
    if (Number.isInteger(n) && n > seq) seq = n;
  }

  const rules = rows.map((row) => {
    const target = matched.get(row);
    if (target) {
      return {
        ...row,
        ruleCode: target.ruleCode,
        source: target.source,
        sourceExcelRow: target.sourceExcelRow,
        enabled: target.enabled,
      };
    }
    seq += 1;
    return { ...row, ruleCode: `${codePrefix}-${String(seq).padStart(3, '0')}` };
  });

  return {
    rules,
    updated: matched.size,
    added: rows.length - matched.size,
    collapsed: incoming.length - rows.length,
  };
}
