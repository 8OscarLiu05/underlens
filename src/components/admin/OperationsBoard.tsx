import { useMemo, useState } from 'react';
import type { CaseFeedback } from '@/core/feedback';
import { computeOperations } from '@/core/operations';
import type { UnderwritingCaseRecord } from '@/core/types';
import { getConclusionPlate } from '../plate/palettes';

interface OperationsBoardProps {
  cases: UnderwritingCaseRecord[];
  feedback: Record<string, CaseFeedback>;
  onInspectCase: (caseNo: string) => void;
  onOpenRule: (ruleCode: string) => void;
}

/** 点里写着字：延期和转人工的颜色接近，不能只靠颜色认 */
function CaseDot({ conclusion }: { conclusion: string }) {
  const { dot, glyph } = getConclusionPlate(conclusion);
  return (
    <span className="ops-mark" data-light={['加费承保', '除外责任'].includes(conclusion) || undefined} style={{ backgroundColor: dot }}>
      {glyph}
    </span>
  );
}

const CONCLUSIONS = ['标准体承保', '加费承保', '除外责任', '转人工', '延期承保', '拒保'];
/** 一天超过这么多件，只画这么多颗，余下的写数字 */
const MAX_DOTS = 14;

/** 运营看板：一颗点就是一件案子；所有数字都由本机台账现算 */
export function OperationsBoard({ cases, feedback, onInspectCase, onOpenRule }: OperationsBoardProps) {
  const ops = useMemo(() => computeOperations(cases, feedback), [cases, feedback]);
  const [hover, setHover] = useState<UnderwritingCaseRecord | null>(null);
  if (cases.length === 0) return null;

  const recent = ops.days.flatMap((d) => d.cases);
  const figures = [
    {
      label: '不用人看就有结论',
      value: `${ops.auto} / ${ops.total}`,
      note: ops.total > ops.auto ? `另外 ${ops.total - ops.auto} 件转了人工` : '没有转人工的',
    },
    {
      label: '复核时改了系统结论',
      value: ops.reviewed > 0 ? `${ops.adjusted} / ${ops.reviewed}` : '-',
      note: ops.reviewed > 0 ? '改得多，规则就该调了' : '还没有复核过的',
    },
    {
      label: '客户打分',
      value: ops.averageScore === null ? '-' : `${ops.averageScore} 星`,
      note:
        ops.ratings > 0
          ? [`${ops.ratings} 次评价`, ...ops.badTags.map((t) => `${t.count} 次说${t.tag}`)].join('，')
          : '还没有人评价',
    },
    {
      label: '等客户补资料',
      value: `${ops.waitingCustomer.length} 件`,
      note: ops.answered.length > 0 ? `${ops.answered.length} 件已补，等你复核` : '没有新补上来的',
    },
  ];

  return (
    <section className="mt-[6vh] border-t-2 border-ink pt-5">
      <div className="flex flex-wrap items-baseline justify-between gap-x-8 gap-y-1">
        <h2 className="t-section">这段时间办得怎么样</h2>
        <p className="text-note text-[var(--ink-2)]">都由这台设备上的台账现算</p>
      </div>

      <dl className="ops-figures">
        {figures.map((f) => (
          <div key={f.label}>
            <dt className="text-note text-[var(--ink-2)]">{f.label}</dt>
            <dd className="text-head font-semibold">{f.value}</dd>
            <dd className="text-note text-[var(--ink-2)]">{f.note}</dd>
          </div>
        ))}
      </dl>

      <div className="ops-grid">
        <div className="min-w-0">
          <h3 className="font-semibold">最近两周，每天收了什么</h3>
          <p className="text-note text-[var(--ink-2)]" aria-live="polite">
            {hover
              ? `${hover.createdAt.slice(5, 16)}，${hover.customerName}，${hover.productName}，${hover.finalConclusion}`
              : recent.length > 0
                ? '一颗点就是一件，点一下打开。'
                : '这两周没有新案子。'}
          </p>
          <ol className="ops-days" onPointerLeave={() => setHover(null)}>
            {ops.days.map((d, i) => (
              <li key={d.date}>
                {d.cases.length > MAX_DOTS && <span className="text-fine">+{d.cases.length - MAX_DOTS}</span>}
                <div className="ops-stack">
                  {d.cases.slice(0, MAX_DOTS).map((c) => (
                    <button
                      key={c.caseNo}
                      type="button"
                      aria-label={`${d.date}，${c.customerName}，${c.productName}，${c.finalConclusion}，打开`}
                      onPointerEnter={() => setHover(c)}
                      onFocus={() => setHover(c)}
                      onBlur={() => setHover(null)}
                      onClick={() => onInspectCase(c.caseNo)}
                      className="ops-dot"
                    >
                      <CaseDot conclusion={c.finalConclusion} />
                    </button>
                  ))}
                </div>
                <time dateTime={d.date} data-quiet={i % 2 === 0 || undefined}>
                  {i === ops.days.length - 1 ? '今天' : d.date.slice(5).replace('-', '/')}
                </time>
              </li>
            ))}
          </ol>
          {recent.length > 0 && (
            <p className="mt-3 flex flex-wrap gap-x-6 gap-y-1 text-note">
              {CONCLUSIONS.filter((c) => recent.some((r) => r.finalConclusion === c)).map((c) => (
                <span key={c} className="inline-flex items-center gap-2">
                  <CaseDot conclusion={c} />
                  {c} {recent.filter((r) => r.finalConclusion === c).length}
                </span>
              ))}
            </p>
          )}
        </div>

        <div className="min-w-0 space-y-8">
          <div>
            <h3 className="font-semibold">为什么转人工</h3>
            {ops.transferReasons.length === 0 ? (
              <p className="mt-1 text-[var(--ink-2)]">没有转人工的，或者旧案件没记原因。</p>
            ) : (
              <ul className="mt-1">
                {ops.transferReasons.map((r) => (
                  <li key={r.subject} className="flex justify-between gap-4 border-b border-[var(--line)] py-1.5">
                    <span className="min-w-0">{r.subject}</span>
                    <span className="font-semibold">{r.count}</span>
                  </li>
                ))}
              </ul>
            )}
          </div>
          <div>
            <h3 className="font-semibold">常被改判的规则</h3>
            {ops.disputedRules.length === 0 ? (
              <p className="mt-1 text-[var(--ink-2)]">还没有。核保员改过系统结论的案件，命中的规则会列在这里。</p>
            ) : (
              <ul className="mt-1">
                {ops.disputedRules.map((r) => (
                  <li key={r.ruleCode} className="flex items-baseline justify-between gap-4 border-b border-[var(--line)] py-1.5">
                    <button type="button" className="link min-w-0 !whitespace-normal text-left" title={r.ruleCode} onClick={() => onOpenRule(r.ruleCode)}>
                      {r.ruleName}
                    </button>
                    <span className="whitespace-nowrap text-note">
                      命中 {r.hits} 次，改判 {r.adjusted} 次
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      </div>
    </section>
  );
}
