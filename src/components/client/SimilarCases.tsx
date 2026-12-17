import type { PastCaseHint, ProductComparison, RuleLadder } from '@/core/similarCases';
import type { ProductRecord } from '@/core/types';
import { ConclusionBadge } from '../ConclusionBadge';

export interface SimilarData {
  products: ProductComparison[];
  ladders: RuleLadder[];
  past: PastCaseHint[];
}

interface SimilarCasesProps extends SimilarData {
  productType: string;
  onTryProduct: (product: ProductRecord) => void;
}

/** 类似情况对比：换产品、换档位、看旧案。数据都来自规则引擎和本机台账 */
export function SimilarCases({ products, ladders, past, productType, onTryProduct }: SimilarCasesProps) {
  return (
    <div className="space-y-12">
      {products.length > 0 && (
        <div>
          <h3 className="t-section">同样的情况，换别的产品</h3>
          <ul className="mt-3 border-t border-[var(--line)]">
            {products.map((row) => (
              <li key={row.product.id} className="compare-row">
                <div className="min-w-0">
                  <p className="font-semibold">{row.product.name}</p>
                  <p className="text-note text-[var(--ink-2)]">{row.product.productType}</p>
                </div>
                <div className="min-w-0">
                  <ConclusionBadge conclusion={row.conclusion} />
                  {(row.terms || row.note) && (
                    <p className="text-note text-[var(--ink-2)]">{[row.terms.replace(/。$/, ''), row.note].filter(Boolean).join('；')}</p>
                  )}
                </div>
                <button type="button" className="link text-note" onClick={() => onTryProduct(row.product)}>
                  换这款算
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}

      {ladders.map((ladder) => (
        <div key={ladder.subject}>
          <h3 className="t-section">
            {ladder.subject}在{productType}里怎么分档
          </h3>
          <ul className="mt-3 border-t border-[var(--line)]">
            {ladder.steps.map((step) => (
              <li key={`${step.when}-${step.conclusion}-${step.terms}`} className="ladder-row" data-current={step.current || undefined}>
                <p className="min-w-0">
                  {step.when}
                  {step.current && <strong className="ladder-here">您在这一档</strong>}
                </p>
                <div className="min-w-0">
                  <ConclusionBadge conclusion={step.conclusion} />
                  {step.terms && <p className="text-note text-[var(--ink-2)]">{step.terms}</p>}
                </div>
              </li>
            ))}
          </ul>
        </div>
      ))}

      <div>
        <h3 className="t-section">核保员看过的类似案件</h3>
        {past.length === 0 ? (
          <p className="mt-3 max-w-[42em] text-[var(--ink-2)]">
            这台设备上还没有。以后核保员复核过相同险种、相同疾病的案件，会隐去姓名显示在这里。
          </p>
        ) : (
          <ul className="mt-3 border-t border-[var(--line)]">
            {past.map((c) => (
              <li key={c.caseNo} className="ladder-row">
                <p className="min-w-0">
                  {c.who}，同样有{c.shared.join('、')}
                  <span className="block text-note text-[var(--ink-2)]">
                    {c.productName}，{c.reviewed}
                  </span>
                </p>
                <div className="min-w-0">
                  <ConclusionBadge conclusion={c.conclusion} />
                  {c.terms && <p className="text-note text-[var(--ink-2)]">{c.terms}</p>}
                </div>
              </li>
            ))}
          </ul>
        )}
      </div>

      <p className="max-w-[42em] text-note text-[var(--ink-2)]">
        对比只供参考。请按真实情况填写，为了换一档结论改动健康信息，会影响以后理赔。
      </p>
    </div>
  );
}
