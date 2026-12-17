import { useMemo, useState } from 'react';
import { ANSWERED, ASKING, computeAdminOverviewStats } from '@/core/adminHelpers';
import { awaitingReview, openExchange } from '@/core/caseExchange';
import type { CaseFeedback } from '@/core/feedback';
import type {
  DiseaseTreeRecord,
  ProductRecord,
  RuleRecord,
  UnderwritingCaseRecord,
} from '@/core/types';
import { ConclusionBadge } from '../ConclusionBadge';
import { OperationsBoard } from './OperationsBoard';
import { RuleIris } from './RuleIris';
import type { RuleLibrarySeed } from './RuleLibraryView';

interface AdminOverviewProps {
  rules: RuleRecord[];
  products: ProductRecord[];
  diseaseTrees: DiseaseTreeRecord[];
  cases: UnderwritingCaseRecord[];
  feedback: Record<string, CaseFeedback>;
  onNavigateTab: (tab: 'overview' | 'rules' | 'products' | 'cases') => void;
  onOpenRules: (seed: RuleLibrarySeed) => void;
  onInspectCase: (caseNo: string) => void;
}

type Highlight = { by: 'conclusion' | 'productType'; value: string } | null;

export function AdminOverview({
  rules,
  products,
  diseaseTrees,
  cases,
  feedback,
  onNavigateTab,
  onOpenRules,
  onInspectCase,
}: AdminOverviewProps) {
  const stats = computeAdminOverviewStats(rules, products, cases);
  // 客户刚补了资料的排最前，还在等客户的排最后
  const turn = (c: UnderwritingCaseRecord) => (awaitingReview(c) ? 0 : openExchange(c) ? 2 : 1);
  const pendingQueue = cases
    .filter((c) => c.reviewStatus === '待复核')
    .sort((a, b) => turn(a) - turn(b))
    .slice(0, 6);
  const [highlight, setHighlight] = useState<Highlight>(null);

  const focus = useMemo(
    () => (highlight ? (r: RuleRecord) => r[highlight.by] === highlight.value : null),
    [highlight]
  );

  return (
    <div className="rise">
      <section className="overview-hero grid grid-cols-[minmax(calc(280*var(--u)),1fr)_minmax(0,min(47vw,66vh))] items-center gap-x-[4vw]">
        <div className="max-w-[calc(600*var(--u))]">
          <h1 className="t-display text-[min(13vh,8.4vw)] !leading-none !tracking-[-0.045em]">
            {stats.enabledRules}
          </h1>
          <p className="mt-2 text-head font-semibold leading-[1.5]">
            <span className="whitespace-nowrap">条规则在岗，</span>
            <span className="whitespace-nowrap">一颗点就是一条</span>
          </p>
          <p className="mt-2.5 max-w-[25em] text-[var(--ink-2)]">
            从里到外，结论越来越重。指到哪颗看哪条，点一下就能去改。
            {stats.disabledRules > 0 && `空心的 ${stats.disabledRules} 条已停用。`}
            另有 {diseaseTrees.length} 种疾病追问树。
          </p>

          <ul className="mt-5" onPointerLeave={() => setHighlight(null)}>
            {stats.rulesByConclusion.map((item) => (
              <li key={item.label}>
                <button
                  type="button"
                  onPointerEnter={() => setHighlight({ by: 'conclusion', value: item.label })}
                  onFocus={() => setHighlight({ by: 'conclusion', value: item.label })}
                  onBlur={() => setHighlight(null)}
                  onClick={() => onOpenRules({ conclusion: item.label })}
                  title={`在规则库中查看全部${item.label}规则`}
                  className="legend-row"
                >
                  <ConclusionBadge conclusion={item.label} />
                  <span className="text-sub font-semibold">{item.count}</span>
                </button>
              </li>
            ))}
          </ul>
          <p
            className="mt-4 flex flex-wrap gap-x-5 gap-y-1 text-note"
            onPointerLeave={() => setHighlight(null)}
          >
            {stats.rulesByProductType.map((item) => (
              <button
                key={item.label}
                type="button"
                onPointerEnter={() => setHighlight({ by: 'productType', value: item.label })}
                onFocus={() => setHighlight({ by: 'productType', value: item.label })}
                onBlur={() => setHighlight(null)}
                onClick={() => onOpenRules({ productType: item.label })}
                className="link"
              >
                {item.label} {item.count}
              </button>
            ))}
          </p>
        </div>

        <RuleIris rules={rules} focus={focus} onOpenRule={(r) => onOpenRules({ query: r.ruleCode })} />
      </section>

      {/* 待复核案件队列 */}
      <section className="mt-[5vh] border-t-2 border-ink pt-5">
        <div className="flex flex-wrap items-baseline justify-between gap-x-8 gap-y-1">
          <h2 className="t-section">
            {stats.pendingReviewCases > 0
              ? `${stats.pendingReviewCases} 件案子等你复核`
              : '没有等你复核的案子'}
          </h2>
          <p className="text-note text-[var(--ink-2)]">
            累计留痕 {stats.totalCases} 件，建议转人工 {stats.transferHumanCases} 件，已复核{' '}
            {stats.totalCases - stats.pendingReviewCases} 件；在售产品 {stats.enabledProducts} /{' '}
            {stats.totalProducts} 款
          </p>
        </div>

        {pendingQueue.length === 0 ? (
          <p className="mt-3 text-[var(--ink-2)]">
            在「预核保」里完成一次试算，案子就会自动排到这里。
          </p>
        ) : (
          <div className="mt-2 overflow-x-auto">
            <table className="tbl">
              <thead>
                <tr>
                  <th>结论编号</th>
                  <th>客户</th>
                  <th>产品</th>
                  <th>自动结论</th>
                  <th>转人工</th>
                  <th>创建时间</th>
                  <th>
                    <span className="sr-only">操作</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {pendingQueue.map((c) => (
                  <tr key={c.caseNo}>
                    <td className="whitespace-nowrap">{c.caseNo}</td>
                    <td className="whitespace-nowrap">
                      <span className="font-semibold">{c.customerName}</span>
                      {c.customerPhoneMasked !== '-' && (
                        <span className="ml-2 text-note text-[var(--ink-2)]">
                          {c.customerPhoneMasked}
                        </span>
                      )}
                      {turn(c) !== 1 && (
                        <span className="block text-note text-[var(--ink-2)]">{turn(c) === 0 ? ANSWERED : ASKING}</span>
                      )}
                    </td>
                    <td>{c.productName}</td>
                    <td>
                      <ConclusionBadge conclusion={c.finalConclusion} />
                    </td>
                    <td>{c.transferToHuman ? '建议' : '不用'}</td>
                    <td className="whitespace-nowrap text-[var(--ink-2)]">{c.createdAt}</td>
                    <td className="text-right">
                      <button type="button" onClick={() => onInspectCase(c.caseNo)} className="link">
                        复核与导出
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <button type="button" onClick={() => onNavigateTab('cases')} className="btn btn-sm mt-6">
          看全部台账
        </button>
      </section>

      <OperationsBoard
        cases={cases}
        feedback={feedback}
        onInspectCase={onInspectCase}
        onOpenRule={(ruleCode) => onOpenRules({ query: ruleCode })}
      />
    </div>
  );
}
