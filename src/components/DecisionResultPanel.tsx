import { useEffect, useRef, useState, type UIEvent } from 'react';
import { ArrowUpRight, Volume2 } from 'lucide-react';
import { customerRuleDescription, customerRuleTitle, explainDecisionForCustomer } from '@/core/customerExplain';
import { isSpeechSynthesisSupported, speak, stopSpeaking } from '@/services/voice';
import type { UnderwritingCaseRecord, UnderwritingDecision } from '@/core/types';
import { ConclusionBadge } from './ConclusionBadge';

interface DecisionResultPanelProps {
  productName: string;
  decision: UnderwritingDecision;
  savedCase: UnderwritingCaseRecord | null;
  onOpenExport: () => void;
  onBackToEdit: () => void;
  onRestart: () => void;
  onJumpToAdminCases?: () => void;
}

/** 大字标题两字或三字一行，读起来像盖章 */
function splitTitle(conclusion: string): string[] {
  if (conclusion.length <= 3) return [conclusion];
  const at = Math.ceil(conclusion.length / 2);
  return [conclusion.slice(0, at), conclusion.slice(at)];
}

export function DecisionResultPanel({
  productName,
  decision,
  savedCase,
  onOpenExport,
  onBackToEdit,
  onRestart,
  onJumpToAdminCases,
}: DecisionResultPanelProps) {
  const detailRef = useRef<HTMLDivElement | null>(null);
  const [activeChapter, setActiveChapter] = useState<string | null>(null);
  const [inDetail, setInDetail] = useState(false);
  const [scrolled, setScrolled] = useState(false);
  const title = splitTitle(decision.finalConclusion);
  const leadRule =
    decision.matchedRules.find((r) => r.conclusion === decision.finalConclusion) ??
    decision.matchedRules[0];

  const explain = explainDecisionForCustomer(decision);
  const [speaking, setSpeaking] = useState(false);
  useEffect(() => () => stopSpeaking(), []);
  const toggleSpeak = () => {
    if (speaking) {
      stopSpeaking();
      setSpeaking(false);
      return;
    }
    setSpeaking(true);
    const review =
      explain.needsReview && explain.reviewReasons.length > 0
        ? `还需要核保员确认：${explain.reviewReasons.join('；')}。`
        : '';
    speak(`${productName}的参考结论：${decision.finalConclusion}。${explain.meaning}${review}下一步：${explain.nextStep}`, () =>
      setSpeaking(false)
    );
  };
  const hasRate = decision.extraRateTotal !== null || decision.extraRateInfo !== '-';
  const hasExclusion = decision.exclusionPartsText !== '-' && decision.exclusionPartsText.trim() !== '';
  const hasDefer = decision.deferMonthsInfo !== '-' && decision.deferMonthsInfo.trim() !== '';

  const chapters = [
    { id: 'basis', label: '为什么是这个结论', shown: true },
    { id: 'science', label: `${decision.popCards.length} 篇科普`, shown: decision.popCards.length > 0 },
    {
      id: 'docs',
      label: `${decision.requiredDocsSummary.length} 份资料清单`,
      shown: decision.requiredDocsSummary.length > 0,
    },
  ].filter((c) => c.shown);

  const openChapter = (id: string) => {
    detailRef.current?.querySelector(`[data-chapter="${id}"]`)?.scrollIntoView({
      behavior: 'smooth',
      block: 'start',
    });
  };

  // 目录随阅读位置点亮：取顶边已越过视口上三分之一的最后一章；滚入详情区时点亮顶栏遮罩
  const handleScroll = (e: UIEvent<HTMLDivElement>) => {
    const box = e.currentTarget.getBoundingClientRect();
    const detailTop = detailRef.current?.getBoundingClientRect().top ?? Infinity;
    const headerHeight = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--header')) || 72;
    setInDetail(detailTop <= box.top + headerHeight + 2);
    // 一离开顶部就垫上遮罩，避免结论海报的文字滑到透明顶栏下面与导航重叠
    setScrolled(e.currentTarget.scrollTop > 2);
    const passed = [...e.currentTarget.querySelectorAll<HTMLElement>('[data-chapter]')].filter(
      (el) => el.getBoundingClientRect().top < box.top + box.height / 3
    );
    setActiveChapter(passed.at(-1)?.dataset.chapter ?? null);
  };

  return (
    <div className="verdict" onScroll={handleScroll}>
      <div
        className="verdict-top-veil"
        data-scrolled={scrolled || undefined}
        data-stuck={inDetail || undefined}
      />
      {/* 第一屏：只说结论 */}
      <section className="verdict-poster">
        <p className="rise flex flex-wrap gap-x-3">
          <span>{productName}的参考结论</span>
          {savedCase && (
            <span className="whitespace-nowrap text-[var(--ink-2)]">编号 {savedCase.caseNo}</span>
          )}
        </p>
        <h1
          className={`t-display verdict-title rise ${
            decision.finalConclusion.length <= 2 ? 'verdict-title-short' : ''
          }`}
        >
          {title.map((line) => (
            <span key={line} className="block">
              {line}
            </span>
          ))}
        </h1>

        {/* 先用一句大白话说清“对你意味着什么”，专业条款放在下面 */}
        <p className="verdict-meaning rise">{explain.meaning}</p>

        {(hasRate || hasExclusion || hasDefer || leadRule) && (
          <dl className="verdict-terms rise">
            {hasRate && (
              <>
                <dt>加费</dt>
                <dd>{decision.extraRateTotal !== null ? `${decision.extraRateTotal}%` : decision.extraRateInfo}</dd>
              </>
            )}
            {hasExclusion && (
              <>
                <dt>除外</dt>
                <dd>{decision.exclusionPartsText}</dd>
              </>
            )}
            {hasDefer && (
              <>
                <dt>延期</dt>
                <dd>{decision.deferMonthsInfo}</dd>
              </>
            )}
            {leadRule && (
              <>
                <dt>依据</dt>
                <dd>
                  <button
                    type="button"
                    title={leadRule.ruleName}
                    onClick={() => openChapter('basis')}
                    className="verdict-basis"
                  >
                    {customerRuleTitle(leadRule)}
                    {decision.matchedRules.length > 1 && `等 ${decision.matchedRules.length} 条`}
                  </button>
                </dd>
              </>
            )}
          </dl>
        )}

        {explain.needsReview && decision.finalConclusion !== '转人工' && (
          <p className="verdict-reason rise">
            <strong className="font-semibold">以上是初步结论，还需要核保员确认：</strong>
            {explain.reviewReasons.length > 0 ? `${explain.reviewReasons.join('；')}。` : ''}
          </p>
        )}
        {decision.finalConclusion === '转人工' && explain.reviewReasons.length > 0 && (
          <p className="verdict-reason rise">
            <strong className="font-semibold">原因：</strong>
            {explain.reviewReasons.join('；')}。
          </p>
        )}
        <p className="verdict-next rise">
          <strong className="font-semibold">下一步：</strong>
          {explain.nextStep}
        </p>

        <div className="rise mt-[2.4vh] flex flex-wrap items-center gap-x-3.5 gap-y-3">
          <button type="button" onClick={onOpenExport} className="btn btn-solid">
            导出咨询单
          </button>
          <button type="button" onClick={onBackToEdit} className="btn">
            修订要素
          </button>
          <button type="button" onClick={onRestart} className="link">
            再算一款
          </button>
          {isSpeechSynthesisSupported() && (
            <button
              type="button"
              onClick={toggleSpeak}
              aria-pressed={speaking}
              className="link inline-flex items-center gap-1"
            >
              <Volume2 className="size-4" strokeWidth={1.8} />
              {speaking ? '停止朗读' : '读给我听'}
            </button>
          )}
        </div>
      </section>

      {/* 往下翻：为什么、是什么、带什么 */}
      <div ref={detailRef} className="verdict-detail">
        <div className="verdict-index">
          {chapters.map((c) => (
            <button
              key={c.id}
              type="button"
              aria-current={activeChapter === c.id ? 'page' : undefined}
              onClick={() => openChapter(c.id)}
              className="navitem"
            >
              <span className="dot" />
              {c.label}
            </button>
          ))}
          <p className="ml-auto hidden max-w-[34em] text-right text-fine leading-[1.55] text-[var(--ink-2)] [text-wrap:balance] lg:block">
            {decision.disclaimer}
          </p>
        </div>

        <section data-chapter="basis" className="chapter">
          <div>
            <h2 className="t-title">为什么是这个结论</h2>
            <p className="mt-4 max-w-[16em] text-[var(--ink-2)]">
              每一条都写明了原因；点开“核保依据”能看到规则编号和触发它的具体信息。
            </p>
            {savedCase && onJumpToAdminCases && (
              <button type="button" onClick={onJumpToAdminCases} className="link mt-5">
                已入台账，去核保工作台复核
              </button>
            )}
          </div>
          <div>
            {decision.matchedRules.length === 0 ? (
              <p className="max-w-[34em] text-sub leading-[1.85]">
                {decision.transferToHuman
                  ? '规则库里没有能直接套用的规则，还不能认定符合标准体条件，需要核保员来判断。'
                  : '没有触发任何加费、除外、延期或拒保规则，当前核心指标满足该产品的标准体承保条件。'}
              </p>
            ) : (
              <ul>
                {decision.matchedRules.map((hit) => (
                  <li
                    key={`${hit.ruleCode}-${hit.ruleName}`}
                    className="border-b border-[var(--line)] py-6 first:pt-0"
                  >
                    <div className="flex flex-wrap items-baseline justify-between gap-x-6 gap-y-1">
                      <h3 className="text-sub font-semibold">{customerRuleTitle(hit)}</h3>
                      <ConclusionBadge conclusion={hit.conclusion} />
                    </div>
                    {hit.description && hit.description !== customerRuleTitle(hit) && (
                      <p className="mt-1.5 max-w-[42em]">{customerRuleDescription(hit)}</p>
                    )}
                    <details className="verdict-evidence mt-2 text-note text-[var(--ink-2)]">
                      <summary>核保依据</summary>
                      <p className="mt-1.5">
                        {hit.ruleCode}「{hit.ruleName}」，
                        {hit.ruleSource === 'disease_tree' ? '来自精细追问树' : '来自通用规则库'}，因{' '}
                        {hit.hitFacts.join('、')} 命中
                      </p>
                      {hit.overriddenRules && hit.overriddenRules.length > 0 && (
                        <p className="mt-1">
                          已取代：{hit.overriddenRules.join('、')}
                        </p>
                      )}
                    </details>
                  </li>
                ))}
              </ul>
            )}

            {decision.missingInfoHints.length > 0 && (
              <div className="pt-7">
                <h3 className="text-lede font-semibold">还缺这些信息</h3>
                <ul className="mt-2 max-w-[42em] list-disc space-y-1 pl-5">
                  {decision.missingInfoHints.map((hint) => (
                    <li key={hint}>{hint}</li>
                  ))}
                </ul>
              </div>
            )}
          </div>
        </section>

        {decision.popCards.length > 0 && (
          <section data-chapter="science" className="chapter">
            <div>
              <h2 className="t-title">这些指标是什么意思</h2>
              <p className="mt-4 max-w-[16em] text-[var(--ink-2)]">
                给不学医的人看的解释，每篇都标了出处和更新时间。
              </p>
            </div>
            <div className="space-y-12">
              {decision.popCards.map((card) => (
                <article key={card.diseaseName}>
                  <div className="flex items-baseline gap-4">
                    <h3 className="t-section">{card.diseaseName}</h3>
                    <span className="text-note text-[var(--ink-2)]">{card.category}</span>
                  </div>
                  <p className="mt-3 max-w-[38em] text-lede leading-[1.9]">{card.summary}</p>
                  {card.keyPoints && card.keyPoints.length > 0 && (
                    <p className="mt-3 max-w-[38em] leading-[1.8]">
                      <strong className="font-semibold">核保主要看：</strong>
                      {card.keyPoints.join('、')}
                    </p>
                  )}
                  {card.references && card.references.length > 0 ? (
                    <ul className="mt-3 space-y-1 text-note text-[var(--ink-2)]">
                      {card.references.map((ref) => (
                        <li key={ref.name} className="flex flex-wrap items-baseline gap-x-3">
                          <span>
                            {ref.link_type === 'article' ? '科普出处' : '相关指南'}：{ref.name}
                            {ref.reviewed && `（${ref.reviewed.replace('-', ' 年 ').replace(' 0', ' ')} 月更新）`}
                          </span>
                          {ref.url && (
                            <a
                              href={ref.url}
                              target="_blank"
                              rel="noreferrer"
                              className="link inline-flex items-center gap-0.5 text-ink"
                            >
                              {ref.link_type === 'article' ? '查看原文' : '查看题录'}
                              <ArrowUpRight className="size-4" strokeWidth={1.8} />
                            </a>
                          )}
                        </li>
                      ))}
                      <li>
                        出处核对日期：{card.updatedAt}。相关指南只核对了名称与刊期，供进一步查阅。
                      </li>
                    </ul>
                  ) : (
                    <p className="mt-3 flex flex-wrap gap-x-5 gap-y-1 text-note text-[var(--ink-2)]">
                      <span>参考来源：{card.authoritySource}</span>
                      {card.authorityUrl && (
                        <a
                          href={card.authorityUrl}
                          target="_blank"
                          rel="noreferrer"
                          className="link inline-flex items-center gap-0.5 text-ink"
                        >
                          查看出处
                          <ArrowUpRight className="size-4" strokeWidth={1.8} />
                        </a>
                      )}
                      <span>数据更新：{card.updatedAt}</span>
                    </p>
                  )}
                </article>
              ))}
            </div>
          </section>
        )}

        {decision.requiredDocsSummary.length > 0 && (
          <section data-chapter="docs" className="chapter">
            <div>
              <h2 className="t-title">正式投保要带什么</h2>
              <p className="mt-4 max-w-[16em] text-[var(--ink-2)]">
                资料越全，核保越快。缺了会怎样，也一并写明。
              </p>
            </div>
            <div className="space-y-12">
              {decision.requiredDocsSummary.map((item) => (
                <div key={item.disease}>
                  <h3 className="t-section">{item.disease}</h3>
                  <ul className="mt-3 max-w-[42em] list-disc space-y-1.5 pl-5 text-lede leading-[1.75]">
                    {item.docs.map((doc) => (
                      <li key={doc}>{doc}</li>
                    ))}
                  </ul>
                  {item.missingImpact && (
                    <p className="mt-4 max-w-[42em] text-[var(--ink-2)]">
                      <strong className="font-semibold text-ink">资料不全的影响：</strong>
                      {item.missingImpact}
                    </p>
                  )}
                </div>
              ))}
            </div>
          </section>
        )}

        {/* 强制免责声明 */}
        <p className="mt-4 border-t border-[var(--line)] px-[var(--gutter)] py-8 text-note text-[var(--ink-2)]">
          <strong className="font-semibold">合规免责声明：</strong>
          {decision.disclaimer}
        </p>
      </div>
    </div>
  );
}
