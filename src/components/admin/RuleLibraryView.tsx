import { useEffect, useMemo, useRef, useState } from 'react';
import { filterRules, generateNextRuleCode } from '@/core/adminHelpers';
import { formatRuleHumanSummary } from '@/core/dsl';
import {
  exportRulesToExcelBytes,
  parseRulesFromExcelBuffer,
  reconcileImportedRules,
} from '@/core/excelCodec';
import { exportRulesToJsonPack, parseRulesFromJsonText } from '@/core/jsonRuleCodec';
import { formatLocalDateTime } from '@/core/localTime';
import { missingProjectRules, PROJECT_EXTRA_RULES } from '@/core/projectSeed';
import type { RuleChangeEntry } from '@/core/ruleChangeLog';
import { describeImpact, previewRuleImpact } from '@/core/ruleImpact';
import { getSeedRules } from '@/core/seedData';
import type { DiseaseTreeRecord, RuleRecord, UnderwritingCaseRecord } from '@/core/types';
import { RuleChangeLogDrawer } from './RuleChangeLogDrawer';
import { ConclusionBadge } from '../ConclusionBadge';
import { ConfirmDialog } from '../ui/ConfirmDialog';
import { SelectMenu } from '../ui/SelectMenu';
import { saveFile } from '../ui/useSaveFile';
import { RuleEditorModal } from './RuleEditorModal';

/** 从概览跳进来时预先带上的筛选条件 */
export interface RuleLibrarySeed {
  query?: string;
  productType?: string;
  conclusion?: string;
}

interface RuleLibraryViewProps {
  rules: RuleRecord[];
  seed?: RuleLibrarySeed;
  /** 台账与追问树，用来试算改规则的影响 */
  cases: UnderwritingCaseRecord[];
  diseaseTrees: DiseaseTreeRecord[];
  /** 返回一句话：谁的结论会变 */
  onSaveRule: (rule: RuleRecord) => Promise<string>;
  onToggleRule: (ruleCode: string, enabled: boolean) => Promise<string>;
  onDeleteRule: (ruleCode: string) => Promise<void>;
  onImportMerge: (rules: RuleRecord[]) => Promise<void>;
  onReplaceAll: (rules: RuleRecord[]) => Promise<void>;
  onResetSeed: () => Promise<void>;
  changeLog?: RuleChangeEntry[];
}

const PAGE_SIZE = 20;
const INITIAL_RULES = `老师的 ${getSeedRules().length} 条规则和 ${PROJECT_EXTRA_RULES.length} 条项目组规则`;

export function RuleLibraryView({
  rules,
  seed = {},
  cases,
  diseaseTrees,
  onSaveRule,
  onToggleRule,
  onDeleteRule,
  onImportMerge,
  onReplaceAll,
  onResetSeed,
  changeLog = [],
}: RuleLibraryViewProps) {
  const [logOpen, setLogOpen] = useState(false);
  const [query, setQuery] = useState(seed.query ?? '');
  const [productType, setProductType] = useState(seed.productType ?? '全部');
  const [ruleType, setRuleType] = useState('全部');
  const [conclusion, setConclusion] = useState(seed.conclusion ?? '全部');
  const [status, setStatus] = useState<'all' | 'enabled' | 'disabled'>('all');
  const [page, setPage] = useState(1);

  const [editorRule, setEditorRule] = useState<RuleRecord | null>(null);
  const [editorIsNew, setEditorIsNew] = useState(false);

  const [importMode, setImportMode] = useState<'merge' | 'replace'>('merge');
  const [feedback, setFeedback] = useState<{ ok: boolean; text: string; undo?: { rule: RuleRecord; enabled: boolean } } | null>(null);
  const [pendingConfirm, setPendingConfirm] = useState<
    | { kind: 'reset' }
    | { kind: 'delete'; rule: RuleRecord }
    | null
  >(null);

  const handleToggle = async (rule: RuleRecord, enabled: boolean) => {
    const impact = await onToggleRule(rule.ruleCode, enabled);
    setFeedback({
      ok: true,
      text: `规则 ${rule.ruleCode} 已${enabled ? '启用' : '停用'}。${impact}。`,
      undo: { rule, enabled: !enabled },
    });
  };
  const deleteImpact = useMemo(
    () =>
      pendingConfirm?.kind === 'delete'
        ? describeImpact(previewRuleImpact({ before: pendingConfirm.rule, rules, cases, diseaseTrees }))
        : '',
    [pendingConfirm, rules, cases, diseaseTrees]
  );

  const excelInputRef = useRef<HTMLInputElement | null>(null);
  const jsonInputRef = useRef<HTMLInputElement | null>(null);

  // 纯界面状态：「导入导出」面板是否展开
  const [ioOpen, setIoOpen] = useState(false);
  const ioRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!ioOpen) return;
    const handlePointerDown = (e: MouseEvent) => {
      if (!ioRef.current?.contains(e.target as Node)) setIoOpen(false);
    };
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setIoOpen(false);
    };
    document.addEventListener('mousedown', handlePointerDown);
    window.addEventListener('keydown', handleKey);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      window.removeEventListener('keydown', handleKey);
    };
  }, [ioOpen]);

  const filtered = useMemo(
    () => filterRules(rules, { query, productType, ruleType, conclusion, status }),
    [rules, query, productType, ruleType, conclusion, status]
  );

  const totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const safePage = Math.min(page, totalPages);
  const pageRows = filtered.slice((safePage - 1) * PAGE_SIZE, safePage * PAGE_SIZE);

  const missingExtra = useMemo(() => missingProjectRules(rules), [rules]);
  const handleRestoreExtra = async () => {
    setIoOpen(false);
    const count = missingExtra.length;
    await onImportMerge(missingExtra);
    setFeedback({ ok: true, text: `已补回 ${count} 条项目组补充规则。` });
  };

  const handleCreateRule = () => {
    setEditorIsNew(true);
    setEditorRule({
      ruleCode: generateNextRuleCode(rules),
      source: 'custom',
      sourceExcelRow: null,
      ruleName: '',
      productType: '健康险',
      ruleType: '核保规则',
      priority: 10,
      conditionExpr: '',
      andClauses: [{ field: '疾病', operator: '患有', value: '', value_type: 'disease_list' }],
      orClauses: [],
      conclusion: '加费承保',
      extraRate: 15,
      exclusionParts: '',
      deferMonths: null,
      description: '',
      enabled: true,
      updatedAt: '',
    });
  };

  const handleExportExcel = () => {
    const bytes = exportRulesToExcelBytes(filtered);
    saveFile(
      new Uint8Array(bytes),
      `underlens_rules_${formatLocalDateTime().slice(0, 10)}.xlsx`,
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
    );
    setFeedback({ ok: true, text: `已按标准 10 列模板导出 ${filtered.length} 条规则 Excel。` });
  };

  const handleExportJson = () => {
    const text = exportRulesToJsonPack(rules);
    saveFile(text, `underlens_rule_pack_${formatLocalDateTime().slice(0, 10)}.json`, 'application/json;charset=utf-8');
    setFeedback({ ok: true, text: `已导出全量 ${rules.length} 条结构化 JSON 规则包。` });
  };

  const handleExcelFile = async (file: File | undefined) => {
    if (!file) return;
    try {
      const buf = await file.arrayBuffer();
      const res = parseRulesFromExcelBuffer(buf, 'UW-XLS');
      if (res.rules.length === 0) {
        setFeedback({
          ok: false,
          text: `Excel 导入失败：${res.errors.map((e) => `第${e.rowNumber}行 ${e.message}`).slice(0, 3).join('；')}`,
        });
        return;
      }
      const merged = reconcileImportedRules(rules, res.rules);
      if (importMode === 'replace') {
        await onReplaceAll(merged.rules);
      } else {
        await onImportMerge(merged.rules);
      }
      const collapsedNote =
        merged.collapsed > 0 ? `，合并文件内重复 ${merged.collapsed} 行` : '';
      const errNote =
        res.errors.length > 0 ? `（跳过 ${res.errors.length} 行错误，首条：第${res.errors[0].rowNumber}行 ${res.errors[0].message}）` : '';
      setFeedback({
        ok: true,
        text: `Excel ${importMode === 'replace' ? '整库替换' : '增量导入'}成功：更新 ${merged.updated} 条，新增 ${merged.added} 条${collapsedNote}${errNote}`,
      });
    } catch (err) {
      setFeedback({ ok: false, text: `读取 Excel 异常：${err instanceof Error ? err.message : String(err)}` });
    } finally {
      if (excelInputRef.current) excelInputRef.current.value = '';
    }
  };

  const handleJsonFile = async (file: File | undefined) => {
    if (!file) return;
    try {
      const text = await file.text();
      const res = parseRulesFromJsonText(text);
      if (res.rules.length === 0) {
        setFeedback({
          ok: false,
          text: `JSON 热替换失败：${res.errors[0]?.message || '无有效规则'}`,
        });
        return;
      }
      if (importMode === 'replace') {
        await onReplaceAll(res.rules);
      } else {
        await onImportMerge(res.rules);
      }
      setFeedback({
        ok: true,
        text: `JSON ${importMode === 'replace' ? '整库热替换' : '增量合并'}成功：应用 ${res.rules.length} 条规则，前台已即时生效。`,
      });
    } catch (err) {
      setFeedback({ ok: false, text: `读取 JSON 异常：${err instanceof Error ? err.message : String(err)}` });
    } finally {
      if (jsonInputRef.current) jsonInputRef.current.value = '';
    }
  };

  return (
    <div className="rise">
      <div className="page-head">
        <div>
          <h1 className="t-title">规则库</h1>
          <p className="mt-1.5 text-[var(--ink-2)]">
            共 {rules.length} 条，当前筛出 {filtered.length} 条
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <button type="button" onClick={() => setLogOpen(true)} className="btn">
            修改记录{changeLog.length > 0 ? ` ${changeLog.length}` : ''}
          </button>
          <div ref={ioRef} className="relative">
            <button
              type="button"
              aria-expanded={ioOpen}
              aria-controls="rule-io-panel"
              onClick={() => setIoOpen((v) => !v)}
              className="btn"
            >
              导入导出
            </button>

            {ioOpen && (
              <div
                id="rule-io-panel"
                role="group"
                aria-label="导入导出"
                className="paper absolute right-0 top-full z-30 mt-3 w-86 p-6 text-body"
              >
                <fieldset className="m-0 border-0 p-0">
                  <legend className="mb-2 p-0 text-note text-[var(--ink-2)]">导入方式</legend>
                  <label className="flex items-start gap-3 py-1.5 leading-snug">
                    <input
                      type="radio"
                      name="rule-import-mode"
                      className="tick mt-0.5"
                      checked={importMode === 'merge'}
                      onChange={() => setImportMode('merge')}
                    />
                    <span>增量合并：更新已有的，补上新增的</span>
                  </label>
                  <label className="flex items-start gap-3 py-1.5 leading-snug">
                    <input
                      type="radio"
                      name="rule-import-mode"
                      className="tick mt-0.5"
                      checked={importMode === 'replace'}
                      onChange={() => setImportMode('replace')}
                    />
                    <span>整库覆盖：用文件替换全部规则</span>
                  </label>
                </fieldset>

                <div className="mt-4 space-y-4 border-t border-[var(--line)] pt-4">
                  <div>
                    <button
                      type="button"
                      className="link text-left"
                      onClick={() => {
                        excelInputRef.current?.click();
                        setIoOpen(false);
                      }}
                    >
                      导入 Excel
                    </button>
                    <p className="text-note leading-snug text-[var(--ink-2)]">
                      按标准 10 列模板读取
                    </p>
                  </div>
                  <div>
                    <button
                      type="button"
                      className="link text-left"
                      onClick={() => {
                        handleExportExcel();
                        setIoOpen(false);
                      }}
                    >
                      导出 Excel
                    </button>
                    <p className="text-note leading-snug text-[var(--ink-2)]">
                      标准 10 列模板，导出当前筛出的规则
                    </p>
                  </div>
                  <div>
                    <button
                      type="button"
                      className="link text-left"
                      onClick={() => {
                        jsonInputRef.current?.click();
                        setIoOpen(false);
                      }}
                    >
                      导入 JSON
                    </button>
                    <p className="text-note leading-snug text-[var(--ink-2)]">读取完整规则包</p>
                  </div>
                  <div>
                    <button
                      type="button"
                      className="link text-left"
                      onClick={() => {
                        handleExportJson();
                        setIoOpen(false);
                      }}
                    >
                      导出 JSON
                    </button>
                    <p className="text-note leading-snug text-[var(--ink-2)]">
                      完整规则包，含全部规则
                    </p>
                  </div>
                </div>

                <div className="mt-4 border-t border-[var(--line)] pt-4">
                  <button
                    type="button"
                    className="link text-left text-alarm"
                    onClick={() => {
                      setIoOpen(false);
                      setPendingConfirm({ kind: 'reset' });
                    }}
                  >
                    恢复为初始规则库
                  </button>
                  {missingExtra.length > 0 && (
                    <button type="button" className="link mt-2 block text-left" onClick={handleRestoreExtra}>
                      补回 {missingExtra.length} 条项目组补充规则
                    </button>
                  )}
                </div>
              </div>
            )}
          </div>

          <button type="button" onClick={handleCreateRule} className="btn btn-solid">
            新建规则
          </button>
        </div>
      </div>

      {logOpen && <RuleChangeLogDrawer entries={changeLog} onClose={() => setLogOpen(false)} />}

      <input
        ref={excelInputRef}
        type="file"
        accept=".xlsx,.xls"
        className="hidden"
        aria-label="选择要导入的 Excel 文件"
        onChange={(e) => handleExcelFile(e.target.files?.[0])}
      />
      <input
        ref={jsonInputRef}
        type="file"
        accept=".json"
        className="hidden"
        aria-label="选择要导入的 JSON 文件"
        onChange={(e) => handleJsonFile(e.target.files?.[0])}
      />

      {feedback && (
        <div className="mb-6 flex items-baseline justify-between gap-6">
          <p className="note" data-ok={feedback.ok} role="status">
            {feedback.text}
          </p>
          <span className="flex shrink-0 gap-5">
            {feedback.undo && (
              <button type="button" onClick={() => void handleToggle(feedback.undo!.rule, feedback.undo!.enabled)} className="link">
                撤回
              </button>
            )}
            <button type="button" onClick={() => setFeedback(null)} className="link">
              知道了
            </button>
          </span>
        </div>
      )}

      <div className="mb-5 flex flex-wrap items-end gap-x-8 gap-y-4">
        <div className="min-w-48 flex-1">
          <input
            type="text"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setPage(1);
            }}
            placeholder="搜编号、名称、条件或描述"
            aria-label="搜索规则"
            className="inp text-lede"
          />
        </div>

        <SelectMenu
          value={productType}
          options={[
            { value: '全部', label: '全部险种' },
            { value: '健康险', label: '健康险' },
            { value: '重疾险', label: '重疾险' },
            { value: '寿险', label: '寿险' },
            { value: '意外险', label: '意外险' },
            { value: '防癌险', label: '防癌险' },
          ]}
          onChange={(val) => {
            setProductType(val);
            setPage(1);
          }}
          aria-label="按险种筛选"
          className="!w-auto"
        />

        <SelectMenu
          value={ruleType}
          options={[
            { value: '全部', label: '全部规则类型' },
            { value: '核保规则', label: '核保规则' },
            { value: '投保规则', label: '投保规则' },
          ]}
          onChange={(val) => {
            setRuleType(val);
            setPage(1);
          }}
          aria-label="按规则类型筛选"
          className="!w-auto"
        />

        <SelectMenu
          value={conclusion}
          options={[
            { value: '全部', label: '全部核保结论' },
            { value: '标准体承保', label: '标准体承保' },
            { value: '加费承保', label: '加费承保' },
            { value: '除外责任', label: '除外责任' },
            { value: '延期承保', label: '延期承保' },
            { value: '拒保', label: '拒保' },
            { value: '转人工', label: '转人工' },
          ]}
          onChange={(val) => {
            setConclusion(val);
            setPage(1);
          }}
          aria-label="按核保结论筛选"
          className="!w-auto"
        />

        <SelectMenu
          value={status}
          options={[
            { value: 'all', label: '全部状态' },
            { value: 'enabled', label: '仅已启用' },
            { value: 'disabled', label: '仅已停用' },
          ]}
          onChange={(val) => {
            setStatus(val as 'all' | 'enabled' | 'disabled');
            setPage(1);
          }}
          aria-label="按状态筛选"
          className="!w-auto"
        />
      </div>

      <div className="overflow-x-auto">
        <table className="tbl table-fixed">
          <colgroup>
            <col className="w-[104px] min-[1260px]:w-28" />
            <col className="w-[22%]" />
            <col className="w-[118px] min-[1260px]:w-34" />
            <col className="hidden w-18 min-[1260px]:table-column" />
            <col className="w-[82px] min-[1260px]:w-24" />
            <col />
            <col className="w-[92px] min-[1260px]:w-26" />
            <col className="w-[88px] min-[1260px]:w-24" />
          </colgroup>
          <thead>
            <tr>
              <th>编号</th>
              <th>规则名称</th>
              <th>核保结论</th>
              <th className="hidden text-center min-[1260px]:table-cell">优先级</th>
              <th>险种</th>
              <th>触发条件</th>
              <th>状态</th>
              <th>
                <span className="sr-only">操作</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {pageRows.length === 0 ? (
              <tr className="tbl-empty">
                <td colSpan={8}>
                  <p className="py-12 text-center text-[var(--ink-2)]">
                    没有符合条件的规则，换个关键词或清空筛选试试
                  </p>
                </td>
              </tr>
            ) : (
              pageRows.map((r) => {
                const summary = formatRuleHumanSummary(r.andClauses, r.orClauses);
                return (
                  <tr key={r.ruleCode} className={r.enabled ? undefined : 'text-[var(--ink-2)]'}>
                    <td className="whitespace-nowrap">
                      <div>{r.ruleCode}</div>
                      <div className="text-fine text-[var(--ink-2)] min-[1260px]:hidden">
                        优先级 {r.priority}
                      </div>
                    </td>
                    <td>
                      <div className="line-clamp-2 font-semibold" title={r.ruleName}>
                        {r.ruleName}
                      </div>
                      <div
                        className="line-clamp-1 text-note text-[var(--ink-2)]"
                        title={r.description}
                      >
                        {r.description}
                      </div>
                    </td>
                    <td>
                      <ConclusionBadge conclusion={r.conclusion} />
                      {r.extraRate !== null && (
                        <div className="text-note text-[var(--ink-2)]">加费 {r.extraRate}%</div>
                      )}
                      {r.exclusionParts && (
                        <div
                          className="line-clamp-1 text-note text-[var(--ink-2)]"
                          title={r.exclusionParts}
                        >
                          除外：{r.exclusionParts}
                        </div>
                      )}
                      {r.deferMonths != null && (
                        <div className="text-note text-[var(--ink-2)]">
                          延期 {r.deferMonths} 个月
                        </div>
                      )}
                    </td>
                    <td className="hidden text-center min-[1260px]:table-cell">{r.priority}</td>
                    <td className="whitespace-nowrap">
                      {r.productType}
                      <div className="text-note text-[var(--ink-2)]">{r.ruleType}</div>
                    </td>
                    <td>
                      <div className="line-clamp-2 break-all" title={r.conditionExpr}>
                        {r.conditionExpr}
                      </div>
                      <div className="line-clamp-1 text-note text-[var(--ink-2)]" title={summary}>
                        {summary}
                      </div>
                    </td>
                    <td className="whitespace-nowrap">
                      <button
                        type="button"
                        role="switch"
                        aria-checked={r.enabled}
                        onClick={() => void handleToggle(r, !r.enabled)}
                        className="switch"
                      >
                        {r.enabled ? '启用' : '停用'}
                      </button>
                    </td>
                    <td className="whitespace-nowrap text-right">
                      <button
                        type="button"
                        onClick={() => {
                          setEditorIsNew(false);
                          setEditorRule(r);
                        }}
                        className="link"
                      >
                        编辑
                      </button>
                      <button
                        type="button"
                        onClick={() => setPendingConfirm({ kind: 'delete', rule: r })}
                        className="link ml-4 text-alarm"
                      >
                        删除
                      </button>
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>

      <div className="mt-6 flex flex-wrap items-center justify-between gap-4">
        <span className="text-[var(--ink-2)]">
          第 {safePage} / {totalPages} 页，本页 {pageRows.length} 条
        </span>
        <div className="flex items-center gap-3">
          <button
            type="button"
            disabled={safePage <= 1}
            onClick={() => setPage((p) => Math.max(1, p - 1))}
            className="btn btn-sm"
          >
            上一页
          </button>
          <button
            type="button"
            disabled={safePage >= totalPages}
            onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
            className="btn btn-sm"
          >
            下一页
          </button>
        </div>
      </div>

      {editorRule && (
        <RuleEditorModal
          open={true}
          initialRule={editorRule}
          isNew={editorIsNew}
          rules={rules}
          cases={cases}
          diseaseTrees={diseaseTrees}
          onClose={() => setEditorRule(null)}
          onSave={async (saved) => {
            const impact = await onSaveRule(saved);
            setFeedback({
              ok: true,
              text: `规则 ${saved.ruleCode}（${saved.ruleName}）已保存并即时生效。${impact}。`,
            });
          }}
        />
      )}

      <ConfirmDialog
        open={Boolean(pendingConfirm)}
        title={pendingConfirm?.kind === 'reset' ? '恢复初始规则库' : '删除核保规则'}
        description={
          pendingConfirm?.kind === 'reset'
            ? `确认把规则库恢复为初始状态（${INITIAL_RULES}）吗？所有手工修改、新增和导入的规则都会被清除。`
            : pendingConfirm?.kind === 'delete'
              ? `确认删除规则 ${pendingConfirm.rule.ruleCode}（${pendingConfirm.rule.ruleName}）吗？删除后立即生效。${deleteImpact}。`
              : ''
        }
        confirmText={pendingConfirm?.kind === 'reset' ? '确认恢复' : '确认删除'}
        danger
        onConfirm={async () => {
          if (!pendingConfirm) return;
          const action = pendingConfirm;
          setPendingConfirm(null);
          if (action.kind === 'reset') {
            await onResetSeed();
            setFeedback({ ok: true, text: `已恢复为初始规则库（${INITIAL_RULES}）。` });
          } else {
            await onDeleteRule(action.rule.ruleCode);
            setFeedback({
              ok: true,
              text: `已删除规则 ${action.rule.ruleCode}（${action.rule.ruleName}）。`,
            });
          }
        }}
        onCancel={() => setPendingConfirm(null)}
      />
    </div>
  );
}
