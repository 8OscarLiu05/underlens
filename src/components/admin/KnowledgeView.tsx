import { useMemo, useRef, useState } from 'react';
import {
  buildKnowledgeTopics,
  buildTalkScript,
  KNOWLEDGE_SYSTEMS,
  outcomesForTopic,
  searchTopics,
  TALK_CAUTIONS,
  treeQuestionsForTopic,
} from '@/core/knowledgeBase';
import type { DiseaseTreeRecord, RuleRecord, SalesCardConfig } from '@/core/types';
import { ConclusionBadge } from '../ConclusionBadge';
import { ReferenceList } from '../knowledge/ReferenceList';
import { TopicHandout } from '../knowledge/TopicHandout';
import { useCopyText } from '../knowledge/useCopyText';
import { SelectMenu } from '../ui/SelectMenu';
import type { RuleLibrarySeed } from './RuleLibraryView';

interface KnowledgeViewProps {
  rules: RuleRecord[];
  diseaseTrees: DiseaseTreeRecord[];
  salesCard: SalesCardConfig;
  onOpenRules: (seed: RuleLibrarySeed) => void;
}

const ALL_SYSTEMS = '全部系统';

/** 给核保员和销售用的医学知识库：左边找病，右边是能照着说的讲解词和内部参考 */
export function KnowledgeView({ rules, diseaseTrees, salesCard, onOpenRules }: KnowledgeViewProps) {
  const topics = useMemo(() => buildKnowledgeTopics(diseaseTrees), [diseaseTrees]);
  const [query, setQuery] = useState('');
  const [systemKey, setSystemKey] = useState('');
  const [activeName, setActiveName] = useState(topics[0].name);
  const [handoutOpen, setHandoutOpen] = useState(false);
  const headRef = useRef<HTMLDivElement | null>(null);

  /** 换一种病就从头看起，不停在上一篇翻到的位置 */
  const select = (name: string) => {
    setActiveName(name);
    headRef.current?.closest('.desk')?.scrollTo({ top: 0 });
  };

  const results = useMemo(() => searchTopics(topics, query, systemKey), [topics, query, systemKey]);
  const remembered = topics.find((t) => t.name === activeName) ?? topics[0];
  const topic = results.includes(remembered) ? remembered : results[0] ?? null;

  return (
    <div className="rise">
      <div ref={headRef} className="page-head">
        <div>
          <h1 className="t-title">医学知识库</h1>
          <p className="mt-1 text-[var(--ink-2)]">
            {topics.length} 种病和体检异常。客户问起时照着说，说法都有出处。
          </p>
        </div>
      </div>

      <div className="lore-desk">
        <div className="lore-index">
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            aria-label="搜索知识库"
            placeholder="搜病名、别名或指标"
            className="inp"
          />
          <SelectMenu
            value={systemKey}
            onChange={setSystemKey}
            aria-label="按身体系统筛选"
            className="mt-2"
            options={[
              { value: '', label: ALL_SYSTEMS },
              ...KNOWLEDGE_SYSTEMS.map((s) => ({ value: s.key, label: s.label })),
            ]}
          />
          {results.length === 0 ? (
            <p role="status" className="mt-4 text-[var(--ink-2)]">
              没有收录「{query.trim()}」，换个叫法或清空筛选再试。
            </p>
          ) : (
            <ul className="lore-index-list">
              {results.map((t) => (
                <li key={t.name}>
                  <button
                    type="button"
                    aria-current={t.name === topic?.name ? 'page' : undefined}
                    onClick={() => select(t.name)}
                    className="navitem lore-index-item"
                  >
                    <span className="dot" />
                    {t.name}
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>

        {topic && (
          <TopicDetail
            key={topic.name}
            topic={topic}
            rules={rules}
            diseaseTrees={diseaseTrees}
            onOpenRules={onOpenRules}
            onOpenHandout={() => setHandoutOpen(true)}
          />
        )}
      </div>

      {handoutOpen && topic && (
        <TopicHandout
          topic={topic}
          salesCard={salesCard}
          closeText="回到知识库"
          onClose={() => setHandoutOpen(false)}
        />
      )}
    </div>
  );
}

interface TopicDetailProps {
  topic: ReturnType<typeof buildKnowledgeTopics>[number];
  rules: RuleRecord[];
  diseaseTrees: DiseaseTreeRecord[];
  onOpenRules: (seed: RuleLibrarySeed) => void;
  onOpenHandout: () => void;
}

function TopicDetail({ topic, rules, diseaseTrees, onOpenRules, onOpenHandout }: TopicDetailProps) {
  const { copy, label } = useCopyText();
  const script = buildTalkScript(topic);
  const outcomes = useMemo(() => outcomesForTopic(topic, rules, diseaseTrees), [topic, rules, diseaseTrees]);
  const questions = treeQuestionsForTopic(topic, diseaseTrees);

  return (
    <article className="min-w-0">
      <div className="flex flex-wrap items-start justify-between gap-x-8 gap-y-4">
        <div className="min-w-0">
          <h2 className="t-title">{topic.name}</h2>
          <p className="mt-1.5 text-[var(--ink-2)]">
            {topic.system.label}
            {topic.aliases.length > 0 && `，也叫${topic.aliases.join('、')}`}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <button
            type="button"
            onClick={() => copy(script.map((p) => p.text).join('\n'))}
            className="btn btn-solid"
            aria-live="polite"
          >
            {label('复制讲解词')}
          </button>
          <button type="button" onClick={onOpenHandout} className="btn">
            打印讲解单
          </button>
        </div>
      </div>

      <section className="paper lore-script-card mt-6">
        <h3 className="t-section">可以这样跟客户说</h3>
        <dl className="lore-script mt-4">
          {script.map((part) => (
            <div key={part.title}>
              <dt>{part.title}</dt>
              <dd>{part.text}</dd>
            </div>
          ))}
        </dl>
      </section>

      <section className="mt-9">
        <h3 className="t-section">说的时候留意</h3>
        <ul className="mt-3 grid gap-x-8 gap-y-3 lg:grid-cols-3">
          {TALK_CAUTIONS.map((c) => (
            <li key={c.title} className="note">
              <span>
                <strong className="block font-semibold">{c.title}</strong>
                <span className="text-[var(--ink-2)]">{c.text}</span>
              </span>
            </li>
          ))}
        </ul>
      </section>

      <section className="mt-10">
        <div className="flex flex-wrap items-baseline gap-x-4 gap-y-1">
          <h3 className="t-section">各险种可能的结果</h3>
          <span className="text-note font-semibold text-alarm">内部参考，不要念给客户</span>
        </div>
        {outcomes.length === 0 ? (
          <p className="mt-3 max-w-[42em]">规则库里没有针对它的规则，遇到时由核保员判断。</p>
        ) : (
          <>
            <p className="mt-1.5 max-w-[46em] text-[var(--ink-2)]">
              实时取自当前启用的规则，从轻到重排列。落在哪一档，要看客户的检查结果和其他疾病。
            </p>
            <table className="tbl mt-3">
              <thead>
                <tr>
                  <th className="w-[6.5em]">险种</th>
                  <th>可能的结论</th>
                  <th>依据</th>
                </tr>
              </thead>
              <tbody>
                {outcomes.map((o) => (
                  <tr key={o.productType}>
                    <td className="whitespace-nowrap font-semibold">{o.productType}</td>
                    <td>
                      <span className="flex flex-wrap gap-x-6 gap-y-1">
                        {o.conclusions.map((c) => (
                          <ConclusionBadge key={c} conclusion={c} />
                        ))}
                      </span>
                    </td>
                    <td>
                      <span className="flex flex-wrap gap-x-4 gap-y-1">
                        {o.fromTree && <span className="whitespace-nowrap">追问树</span>}
                        {o.ruleQueries.map((q) => (
                          <button
                            key={q}
                            type="button"
                            title="去规则库查看"
                            onClick={() => onOpenRules({ query: q, productType: o.productType })}
                            className="link"
                          >
                            {o.ruleQueries.length === 1 && o.ruleCodes.length > 1 ? `${o.ruleCodes.length} 条规则` : q}
                          </button>
                        ))}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </>
        )}
      </section>

      {questions.length > 0 && (
        <details className="lore-more mt-8">
          <summary>系统会追问的 {questions.length} 个问题</summary>
          <ol className="mt-3 max-w-[46em] list-decimal space-y-2.5 pl-6">
            {questions.map((q) => (
              <li key={q.question}>
                {q.question}
                <span className="block text-note text-[var(--ink-2)]">选项：{q.options.join(' / ')}</span>
              </li>
            ))}
          </ol>
        </details>
      )}

      {topic.missingImpact && (
        <section className="mt-9 max-w-[46em]">
          <h3 className="text-sub font-semibold">资料不全会怎样</h3>
          <p className="mt-1.5">{topic.missingImpact}</p>
        </section>
      )}

      <footer className="mt-9 border-t border-[var(--line)] pt-5">
        <ReferenceList references={topic.references} checkedAt={topic.checkedAt} />
        <p className="mt-2 max-w-[56em] text-note text-[var(--ink-2)]">
          {topic.origin === 'course' ? '病情说明来自课程作业材料；' : '病情说明由项目组编写并对照公开页面核对；'}
          核保关注点、资料清单与讲解衔接语是课程作业的模拟口径，不代表任何保险公司的正式规定。
        </p>
      </footer>
    </article>
  );
}
