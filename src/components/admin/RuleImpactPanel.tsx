import { useEffect, useState } from 'react';
import { previewRuleImpact, type ImpactRow, type RuleImpact } from '@/core/ruleImpact';
import type { DiseaseTreeRecord, RuleRecord, UnderwritingCaseRecord } from '@/core/types';

interface RuleImpactPanelProps {
  before?: RuleRecord;
  /** 整理好的草稿；条件还没填好时为 null */
  after: RuleRecord | null;
  rules: RuleRecord[];
  cases: UnderwritingCaseRecord[];
  diseaseTrees: DiseaseTreeRecord[];
}

const SHOWN = 6;
const WAIT_MS = 350;

/** 影响结论的字段；改名称、描述不用重算 */
const signature = (r?: RuleRecord | null) =>
  r &&
  JSON.stringify([r.productType, r.priority, r.enabled, r.andClauses, r.orClauses, r.conclusion, r.extraRate, r.exclusionParts, r.deferMonths]);

function ImpactList({ title, rows }: { title: string; rows: ImpactRow[] }) {
  const [all, setAll] = useState(false);
  const shown = all ? rows : rows.slice(0, SHOWN);
  return (
    <div className="mt-5">
      <p className="font-semibold">{title}</p>
      <ul className="mt-1 border-t border-[var(--line)]">
        {shown.map((r) => (
          <li key={r.key} className="border-b border-[var(--line)] py-2 leading-[1.6]">
            <p>{r.who}</p>
            <p className="text-note text-[var(--ink-2)]">
              {r.before} → <span className="font-semibold text-[var(--color-ink)]">{r.after}</span>
            </p>
          </li>
        ))}
      </ul>
      {rows.length > SHOWN && (
        <button type="button" className="link mt-2 text-note" onClick={() => setAll((v) => !v)}>
          {all ? '收起' : `还有 ${rows.length - SHOWN} 条，全部看`}
        </button>
      )}
    </div>
  );
}

/** 保存前先算一遍：旧案件和常见情况里，谁的结论会变 */
export function RuleImpactPanel({ before, after, rules, cases, diseaseTrees }: RuleImpactPanelProps) {
  const [impact, setImpact] = useState<RuleImpact | null>(null);
  const key = signature(after);
  const same = Boolean(before) && key === signature(before);

  useEffect(() => {
    setImpact(null);
    if (!after || same) return;
    const timer = window.setTimeout(() => setImpact(previewRuleImpact({ before, after, rules, cases, diseaseTrees })), WAIT_MS);
    return () => window.clearTimeout(timer);
    // 只在影响结论的字段变了时重算
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, same]);

  return (
    <section>
      <h3 className="text-lede font-semibold">改了会影响谁</h3>
      <div aria-live="polite">
        {!after ? (
          <p className="mt-2 text-[var(--ink-2)]">先在左边填好触发条件，这里会告诉你谁的结论会变</p>
        ) : same ? (
          <p className="mt-2 text-[var(--ink-2)]">条件和结论还没改，谁都不受影响</p>
        ) : !impact ? (
          <p className="mt-2 text-[var(--ink-2)]">正在用新旧两版规则各算一遍…</p>
        ) : (
          <>
            <p className="mt-1 text-note text-[var(--ink-2)]">
              拿台账里 {impact.checkedCases} 件同险种的旧案件、{impact.checkedSamples} 种常见情况，用新旧两版规则各算了一遍。只试算，旧案件不会被改。
            </p>
            {impact.cases.length + impact.samples.length === 0 && (
              <p className="note mt-4" data-ok="true">
                没有发现结论变化。可能是别的规则更重，把它盖住了。
              </p>
            )}
            {impact.cases.length > 0 && <ImpactList title={`${impact.cases.length} 件旧案件的结论会变`} rows={impact.cases} />}
            {impact.samples.length > 0 && <ImpactList title={`${impact.samples.length} 种常见情况的结论会变`} rows={impact.samples} />}
          </>
        )}
      </div>
    </section>
  );
}
