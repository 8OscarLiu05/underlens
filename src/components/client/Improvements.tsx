import type { Improvement } from '@/core/improvement';
import { ConclusionBadge } from '../ConclusionBadge';

interface ImprovementsProps {
  rows: Improvement[];
  /** 还能试的就是这些；一项都没有时要说清楚试过了什么 */
  productType: string;
}

/** 身体指标真的变了以后，结论会怎么变。每一行都由规则引擎算出来 */
export function Improvements({ rows, productType }: ImprovementsProps) {
  if (rows.length === 0) {
    return (
      <p className="max-w-[42em] text-sub leading-[1.85]">
        体重、血压、血糖、抽烟喝酒、病情程度、确诊年数，凡是您填过、以后可能变的，都往好处试算了一遍，按现在的{productType}规则，结论不会更好。可以看看别的险种，或者请核保员看看有没有别的办法。
      </p>
    );
  }
  return (
    <ul className="border-t border-[var(--line)]">
      {rows.map((row) => (
        <li key={row.key} className="ladder-row">
          <p className="min-w-0 text-lede font-semibold">{row.when}</p>
          <div className="min-w-0">
            <ConclusionBadge conclusion={row.conclusion} />
            {(row.terms || row.needsReview) && (
              <p className="text-note text-[var(--ink-2)]">{[row.terms, row.needsReview && '还要核保员确认'].filter(Boolean).join('；')}</p>
            )}
          </div>
        </li>
      ))}
    </ul>
  );
}
