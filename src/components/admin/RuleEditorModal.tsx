import { useMemo, useState } from 'react';
import {
  extractReferencedFields,
  formatGroupsToDsl,
  formatRuleHumanSummary,
  getFieldSchema,
} from '@/core/dsl';
import { evaluateSingleRule } from '@/core/engine';
import { FIELD_SCHEMA } from '@/core/seedData';
import type { CustomerFacts, DslClause, DslOperator, RuleRecord } from '@/core/types';
import { Drawer } from '../ui/Drawer';

interface RuleEditorModalProps {
  open: boolean;
  initialRule: RuleRecord;
  isNew: boolean;
  onClose: () => void;
  onSave: (rule: RuleRecord) => Promise<void>;
}

const PRODUCT_TYPES = ['健康险', '重疾险', '寿险', '意外险', '防癌险'] as const;
const RULE_TYPES = ['核保规则', '投保规则'] as const;
const CONCLUSIONS = ['标准体承保', '加费承保', '除外责任', '延期承保', '拒保', '转人工'] as const;

function buildDefaultClause(): DslClause {
  return { field: '疾病', operator: '患有', value: '', value_type: 'disease_list' };
}

function buildTestFactsFromMap(testValues: Record<string, string>): CustomerFacts {
  const facts: CustomerFacts = {
    diseases: [],
    rawAnomalies: [],
    treeAnswers: {},
  };

  for (const [field, raw] of Object.entries(testValues)) {
    const val = raw.trim();
    if (!val) continue;
    switch (field) {
      case '年龄':
        facts.age = Number(val);
        break;
      case '职业类别':
        facts.occupationClass = Number(val);
        break;
      case 'BMI':
        facts.bmi = Number(val);
        break;
      case '爱好':
        facts.hobby = val;
        break;
      case '伤残等级':
        facts.disabilityGrade = Number(val);
        break;
      case '是否怀孕':
        facts.isPregnant = val as '是' | '否';
        break;
      case '孕期并发症':
        facts.pregnancyComplications = val as '是' | '否';
        break;
      case '疾病':
        facts.diseases = val.split(/[，,、\s]+/).filter(Boolean);
        break;
      case '病情等级':
        facts.diseaseGrade = Number(val);
        break;
      case '病情程度':
        facts.diseaseSeverity = val;
        break;
      case '是否服药':
        facts.onMedication = val as '是' | '否';
        break;
      case '是否有并发症':
        facts.hasComplications = val as '是' | '否';
        break;
      case '确诊年数':
        facts.diagnosisYears = Number(val);
        break;
      case '收缩压':
        facts.systolicBp = Number(val);
        break;
      case '舒张压':
        facts.diastolicBp = Number(val);
        break;
      case 'TI-RADS分级':
        facts.tiRadsGrade = Number(val);
        break;
      case '结节最大径':
        facts.noduleMaxDiameterMm = Number(val);
        break;
      case '空腹血糖':
        facts.fastingGlucose = Number(val);
        break;
      case '乙肝状态':
        facts.hbvStatus = val;
        break;
      case '肝功能正常':
        facts.liverFunctionNormal = val as '是' | '否';
        break;
      default:
        break;
    }
  }
  return facts;
}

export function RuleEditorModal({
  open,
  initialRule,
  isNew,
  onClose,
  onSave,
}: RuleEditorModalProps) {
  const [draft, setDraft] = useState<RuleRecord>(() => ({
    ...initialRule,
    andClauses: [...(initialRule.andClauses || [])],
    orClauses: [...(initialRule.orClauses || [])],
  }));
  const [testValues, setTestValues] = useState<Record<string, string>>({});
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const validAndClauses = useMemo(
    () => draft.andClauses.filter((c) => c.field && String(c.value).trim() !== ''),
    [draft.andClauses]
  );
  const validOrClauses = useMemo(
    () => draft.orClauses.filter((c) => c.field && String(c.value).trim() !== ''),
    [draft.orClauses]
  );

  const referencedFields = useMemo(
    () => extractReferencedFields(validAndClauses, validOrClauses),
    [validAndClauses, validOrClauses]
  );

  const humanSummary = useMemo(
    () => formatRuleHumanSummary(validAndClauses, validOrClauses),
    [validAndClauses, validOrClauses]
  );

  const dslPreview = useMemo(
    () => formatGroupsToDsl(validAndClauses, validOrClauses),
    [validAndClauses, validOrClauses]
  );

  const selfTestResult = useMemo(() => {
    if (validAndClauses.length === 0 && validOrClauses.length === 0) {
      return null;
    }
    const testFacts = buildTestFactsFromMap(testValues);
    return evaluateSingleRule(
      { andClauses: validAndClauses, orClauses: validOrClauses },
      testFacts
    );
  }, [validAndClauses, validOrClauses, testValues]);

  if (!open) return null;

  const updateClause = (
    group: 'andClauses' | 'orClauses',
    index: number,
    patch: Partial<DslClause>
  ) => {
    setDraft((prev) => {
      const list = [...prev[group]];
      const current = list[index];
      let next: DslClause = { ...current, ...patch };
      // 字段变更时自动切换为该字段合法的默认运算符与值类型
      if (patch.field && patch.field !== current.field) {
        const schema = getFieldSchema(patch.field);
        if (schema) {
          next = {
            field: schema.name,
            operator: schema.operators[0],
            value: schema.values?.[0] ?? '',
            value_type: schema.type,
          };
        }
      }
      list[index] = next;
      return { ...prev, [group]: list };
    });
  };

  const addClause = (group: 'andClauses' | 'orClauses') => {
    setDraft((prev) => ({ ...prev, [group]: [...prev[group], buildDefaultClause()] }));
  };

  const removeClause = (group: 'andClauses' | 'orClauses', index: number) => {
    setDraft((prev) => ({
      ...prev,
      [group]: prev[group].filter((_, i) => i !== index),
    }));
  };

  const handleSave = async () => {
    setErrorMsg(null);
    if (!draft.ruleName.trim()) {
      setErrorMsg('请填写规则名称');
      return;
    }
    if (validAndClauses.length === 0 && validOrClauses.length === 0) {
      setErrorMsg('请在 AND 条件组或 OR 条件组中至少配置 1 条有效触发条件');
      return;
    }

    // 数值字段强制规范为 number
    const normalizeClauseList = (list: DslClause[]): DslClause[] =>
      list.map((c) => {
        const schema = getFieldSchema(c.field);
        if (schema?.type === 'number') {
          const n = Number(c.value);
          if (Number.isNaN(n)) {
            throw new Error(`字段「${c.field}」的比较值「${c.value}」不是有效数字`);
          }
          return { ...c, value: n, value_type: 'number' };
        }
        return { ...c, value: String(c.value).trim(), value_type: schema?.type };
      });

    try {
      const cleanAnd = normalizeClauseList(validAndClauses);
      const cleanOr = normalizeClauseList(validOrClauses);
      const conditionExpr = formatGroupsToDsl(cleanAnd, cleanOr);

      setSaving(true);
      await onSave({
        ...draft,
        ruleName: draft.ruleName.trim(),
        andClauses: cleanAnd,
        orClauses: cleanOr,
        conditionExpr,
        extraRate: draft.conclusion === '加费承保' ? draft.extraRate : null,
        exclusionParts: draft.conclusion === '除外责任' ? draft.exclusionParts.trim() : '',
        deferMonths: draft.conclusion === '延期承保' ? draft.deferMonths : null,
        description: draft.description.trim() || draft.ruleName.trim(),
      });
      onClose();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  };

  const renderClauseRow = (
    group: 'andClauses' | 'orClauses',
    clause: DslClause,
    idx: number
  ) => {
    const schema = getFieldSchema(clause.field);
    const operators: DslOperator[] = schema?.operators || ['等于', '大于等于', '小于等于', '患有'];
    const no = idx + 1;

    return (
      <div
        key={`${group}-${idx}`}
        className="grid grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)_minmax(0,1.1fr)_auto] items-end gap-x-4"
      >
        <select
          value={clause.field}
          onChange={(e) => updateClause(group, idx, { field: e.target.value })}
          aria-label={`第 ${no} 条条件的字段`}
          className="inp"
        >
          {FIELD_SCHEMA.map((f) => (
            <option key={f.name} value={f.name}>
              {f.name}（{f.category}）
            </option>
          ))}
        </select>

        <select
          value={clause.operator}
          onChange={(e) =>
            updateClause(group, idx, { operator: e.target.value as DslOperator })
          }
          aria-label={`第 ${no} 条条件的运算符`}
          className="inp"
        >
          {operators.map((op) => (
            <option key={op} value={op}>
              {op}
            </option>
          ))}
        </select>

        {schema?.values && schema.values.length > 0 ? (
          <select
            value={String(clause.value)}
            onChange={(e) => updateClause(group, idx, { value: e.target.value })}
            aria-label={`第 ${no} 条条件的比较值`}
            className="inp"
          >
            <option value="">请选择</option>
            {schema.values.map((v) => (
              <option key={v} value={v}>
                {v}
              </option>
            ))}
          </select>
        ) : (
          <input
            type={schema?.type === 'number' ? 'number' : 'text'}
            step={schema?.type === 'number' ? 'any' : undefined}
            value={String(clause.value)}
            onChange={(e) => updateClause(group, idx, { value: e.target.value })}
            placeholder={schema?.type === 'number' ? `数值 (${schema.unit || ''})` : '输入标准值'}
            aria-label={`第 ${no} 条条件的比较值`}
            className="inp"
          />
        )}

        <button
          type="button"
          onClick={() => removeClause(group, idx)}
          aria-label={`移除第 ${no} 条条件`}
          className="link flex h-[calc(42*var(--u))] items-center text-alarm"
        >
          移除
        </button>
      </div>
    );
  };

  return (
    <Drawer
      width={1120}
      label="规则编辑"
      title={isNew ? '新建规则' : `编辑规则 ${draft.ruleCode}`}
      note="保存后立即对前台生效"
      onClose={onClose}
    >
      <div className="drawer-body">
        <div className="grid grid-cols-1 gap-x-14 gap-y-12 min-[1140px]:grid-cols-[minmax(0,7fr)_minmax(0,5fr)]">
          {/* 左栏：基本信息与触发条件 */}
          <div className="min-w-0 space-y-12">
            <section>
              <h3 className="mb-5 text-lede font-semibold">基本信息</h3>
              <div className="grid grid-cols-2 gap-x-8 gap-y-6">
                <label className="box">
                  <span>规则编号</span>
                  <input
                    type="text"
                    value={draft.ruleCode}
                    disabled={!isNew}
                    onChange={(e) => setDraft({ ...draft, ruleCode: e.target.value })}
                    className="inp"
                  />
                </label>
                <label className="box">
                  <span>规则名称 *</span>
                  <input
                    type="text"
                    value={draft.ruleName}
                    onChange={(e) => setDraft({ ...draft, ruleName: e.target.value })}
                    placeholder="如：高血压加费承保规则"
                    className="inp"
                  />
                </label>
                <label className="box">
                  <span>适用产品类型 *</span>
                  <select
                    value={draft.productType}
                    onChange={(e) => setDraft({ ...draft, productType: e.target.value })}
                    className="inp"
                  >
                    {PRODUCT_TYPES.map((t) => (
                      <option key={t} value={t}>
                        {t}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="box">
                  <span>规则类型</span>
                  <select
                    value={draft.ruleType}
                    onChange={(e) => setDraft({ ...draft, ruleType: e.target.value })}
                    className="inp"
                  >
                    {RULE_TYPES.map((t) => (
                      <option key={t} value={t}>
                        {t}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="box">
                  <span>优先级（数字越小越优先）</span>
                  <input
                    type="number"
                    min={1}
                    max={999}
                    value={draft.priority}
                    onChange={(e) => {
                      const num = Number(e.target.value);
                      setDraft({
                        ...draft,
                        priority: e.target.value === '' || Number.isNaN(num) ? 10 : Math.max(1, num),
                      });
                    }}
                    className="inp"
                  />
                </label>
                <label className="box">
                  <span>核保结论 *</span>
                  <select
                    value={draft.conclusion}
                    onChange={(e) => setDraft({ ...draft, conclusion: e.target.value })}
                    className="inp"
                  >
                    {CONCLUSIONS.map((c) => (
                      <option key={c} value={c}>
                        {c}
                      </option>
                    ))}
                  </select>
                </label>

                {/* 结论动态参数 */}
                {draft.conclusion === '加费承保' && (
                  <label className="box">
                    <span>加费比例 (%)</span>
                    <input
                      type="number"
                      min={0}
                      max={500}
                      step="1"
                      value={draft.extraRate ?? ''}
                      onChange={(e) =>
                        setDraft({
                          ...draft,
                          extraRate: e.target.value === '' ? null : Number(e.target.value),
                        })
                      }
                      placeholder="如 20 表示加费 20%"
                      className="inp"
                    />
                  </label>
                )}
                {draft.conclusion === '除外责任' && (
                  <label className="box">
                    <span>除外部位（逗号分隔）</span>
                    <input
                      type="text"
                      value={draft.exclusionParts}
                      onChange={(e) => setDraft({ ...draft, exclusionParts: e.target.value })}
                      placeholder="如：脂肪肝及其并发症"
                      className="inp"
                    />
                  </label>
                )}
                {draft.conclusion === '延期承保' && (
                  <label className="box">
                    <span>延期月数</span>
                    <input
                      type="number"
                      min={1}
                      max={120}
                      value={draft.deferMonths ?? ''}
                      onChange={(e) =>
                        setDraft({
                          ...draft,
                          deferMonths: e.target.value === '' ? null : Number(e.target.value),
                        })
                      }
                      placeholder="如 6 表示延期 6 个月"
                      className="inp"
                    />
                  </label>
                )}
              </div>
            </section>

            <section>
              <h3 className="text-lede font-semibold">触发条件</h3>
              <p className="mt-1 text-note text-[var(--ink-2)]">
                两组都填时，需要同时成立才算命中
              </p>

              {/* AND 条件组 */}
              <div className="mt-6">
                <div className="mb-3 flex items-baseline justify-between gap-4">
                  <span className="font-medium">
                    全部满足（AND）
                    <span className="ml-2 text-note font-normal text-[var(--ink-2)]">
                      {draft.andClauses.length} 条
                    </span>
                  </span>
                  <button type="button" onClick={() => addClause('andClauses')} className="link">
                    添加条件
                  </button>
                </div>
                {draft.andClauses.length === 0 ? (
                  <p className="text-[var(--ink-2)]">未配置 AND 条件，可以只用 OR 组</p>
                ) : (
                  <div className="space-y-4">
                    {draft.andClauses.map((cl, idx) => renderClauseRow('andClauses', cl, idx))}
                  </div>
                )}
              </div>

              {/* OR 条件组 */}
              <div className="mt-9">
                <div className="mb-3 flex items-baseline justify-between gap-4">
                  <span className="font-medium">
                    任一满足（OR，可留空）
                    <span className="ml-2 text-note font-normal text-[var(--ink-2)]">
                      {draft.orClauses.length} 条
                    </span>
                  </span>
                  <button type="button" onClick={() => addClause('orClauses')} className="link">
                    添加条件
                  </button>
                </div>
                {draft.orClauses.length === 0 ? (
                  <p className="text-[var(--ink-2)]">未启用 OR 条件组</p>
                ) : (
                  <div className="space-y-4">
                    {draft.orClauses.map((cl, idx) => renderClauseRow('orClauses', cl, idx))}
                  </div>
                )}
              </div>
            </section>
          </div>

          {/* 右栏：规则含义、试一试、核保描述 */}
          <div className="min-w-0 space-y-12">
            <section>
              <h3 className="text-lede font-semibold">这条规则的意思是</h3>
              <p className="mt-3 font-serif text-head font-bold leading-[1.6]">{humanSummary}</p>
              {dslPreview && (
                <p className="mt-3 break-all text-note text-[var(--ink-2)]">
                  条件原文：{dslPreview}
                </p>
              )}
            </section>

            <section>
              <h3 className="text-lede font-semibold">试一试</h3>
              {referencedFields.length > 0 ? (
                <>
                  <p className="mt-1 text-note text-[var(--ink-2)]">
                    这条规则用到 {referencedFields.length} 个字段，填上样本值看会不会命中，只测试本规则
                  </p>
                  <div className="mt-5 grid grid-cols-2 gap-x-8 gap-y-5">
                    {referencedFields.map((field) => {
                      const schema = getFieldSchema(field);
                      return (
                        <label key={field} className="box">
                          <span>{field}</span>
                          {schema?.values && schema.values.length > 0 ? (
                            <select
                              value={testValues[field] || ''}
                              onChange={(e) =>
                                setTestValues((prev) => ({ ...prev, [field]: e.target.value }))
                              }
                              className="inp"
                            >
                              <option value="">不填</option>
                              {schema.values.map((v) => (
                                <option key={v} value={v}>
                                  {v}
                                </option>
                              ))}
                            </select>
                          ) : (
                            <input
                              type={schema?.type === 'number' ? 'number' : 'text'}
                              step="any"
                              value={testValues[field] || ''}
                              onChange={(e) =>
                                setTestValues((prev) => ({ ...prev, [field]: e.target.value }))
                              }
                              placeholder={field === '疾病' ? '如 高血压' : '输入测试值'}
                              className="inp"
                            />
                          )}
                        </label>
                      );
                    })}
                  </div>

                  {selfTestResult && (
                    <div className="mt-6" role="status">
                      {selfTestResult.matched ? (
                        <>
                          <p className="note" data-ok="true">
                            命中，结论为{draft.conclusion}
                          </p>
                          {selfTestResult.hitFacts.length > 0 && (
                            <p className="mt-1 pl-5 text-note text-[var(--ink-2)]">
                              命中要素：{selfTestResult.hitFacts.join('，')}
                            </p>
                          )}
                        </>
                      ) : (
                        <p className="flex items-center gap-2.5">
                          <span className="dot" aria-hidden="true" />
                          {Object.values(testValues).some((v) => v.trim())
                            ? '这组数值不会命中'
                            : '填上数值，这里会告诉你结果'}
                        </p>
                      )}
                    </div>
                  )}
                </>
              ) : (
                <p className="mt-2 text-[var(--ink-2)]">先在左边填好触发条件，这里就能试了</p>
              )}
            </section>

            <section>
              <label className="box">
                <span className="text-lede font-semibold text-[var(--color-ink)]">核保描述</span>
                <span className="mt-1 text-note">会出现在客户看到的依据和 PDF 报告里</span>
                <textarea
                  rows={4}
                  value={draft.description}
                  onChange={(e) => setDraft({ ...draft, description: e.target.value })}
                  placeholder="例如：BMI在27到32之间，加费承保，加费比例15%。"
                  className="inp mt-2"
                />
              </label>
            </section>
          </div>
        </div>
      </div>

      <div className="drawer-foot">
        {errorMsg ? (
          <p className="note" data-ok="false" role="alert">
            {errorMsg}
          </p>
        ) : (
          <span />
        )}
        <div className="flex shrink-0 items-center gap-3">
          <button type="button" onClick={onClose} className="btn">
            取消
          </button>
          <button type="button" disabled={saving} onClick={handleSave} className="btn btn-solid">
            保存并立即生效
          </button>
        </div>
      </div>
    </Drawer>
  );
}
