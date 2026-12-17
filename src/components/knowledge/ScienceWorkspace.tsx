import { useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import { Volume2 } from 'lucide-react';
import {
  buildKnowledgeTopics,
  KNOWLEDGE_DISCLAIMER,
  KNOWLEDGE_SYSTEMS,
  searchTopics,
  type KnowledgeTopic,
} from '@/core/knowledgeBase';
import type { DiseaseTreeRecord, SalesCardConfig } from '@/core/types';
import { getKnowledgePalette } from '../plate/palettes';
import { Plate } from '../plate/Plate';
import { warmPlates, type PlateHole } from '../plate/plateEngine';
import { ReferenceList } from './ReferenceList';
import { TopicHandout } from './TopicHandout';
import { TopicSummary } from './TopicText';
import { useReadAloud } from '../ui/useReadAloud';
import { SPEAK_FAILED_TEXT } from '@/services/voice';

interface ScienceWorkspaceProps {
  diseaseTrees: DiseaseTreeRecord[];
  salesCard: SalesCardConfig;
}

/** 与首页一致：「看这一篇」圆钮所占的位置，圆点会绕着它排布 */
const OPEN_HOLE: PlateHole = { x: -0.8, y: 0.4, r: 0.165 };
/** 鼠标划过别的条目去点圆钮时不应误切，停留片刻才算想看 */
const HOVER_INTENT_MS = 110;

/** 图里的字从哪来：病名里带着就说病名，否则说所属的身体系统 */
function explainGlyph(topic: KnowledgeTopic): string {
  const word = [topic.name, topic.system.label].find((w) => w.includes(topic.glyph));
  return word ? `是「${topic.glyph}」，${word}的${topic.glyph}` : `是「${topic.glyph}」，这一类讲${topic.system.label}`;
}

/** 给客户看的医学科普：左边挑，右边的图跟着变；点开后左边是正文，右边是要准备的资料 */
export function ScienceWorkspace({ diseaseTrees, salesCard }: ScienceWorkspaceProps) {
  const topics = useMemo(() => buildKnowledgeTopics(diseaseTrees), [diseaseTrees]);
  const [query, setQuery] = useState('');
  const [systemKey, setSystemKey] = useState<string | null>(null);
  const [activeName, setActiveName] = useState(topics[0].name);
  const [reading, setReading] = useState(false);
  const [handoutOpen, setHandoutOpen] = useState(false);
  const [answerShown, setAnswerShown] = useState(false);
  const hoverTimer = useRef(0);
  const listRef = useRef<HTMLUListElement | null>(null);
  const titleRef = useRef<HTMLHeadingElement | null>(null);
  /** 刚从一篇里返回、还没定位过。只定位一次，否则鼠标划过别的条目也会触发，列表会自己一路滚下去 */
  const returning = useRef(false);

  const deferredQuery = useDeferredValue(query);
  const results = useMemo(() => searchTopics(topics, deferredQuery, systemKey), [topics, deferredQuery, systemKey]);

  const remembered = topics.find((t) => t.name === activeName) ?? topics[0];
  // 挑选时图要对应列表里看得见的一条；阅读时不受筛选影响
  const active = reading || results.includes(remembered) ? remembered : results[0] ?? null;
  const shown = active ?? remembered;
  const palette = getKnowledgePalette(shown.system.key);

  const siblings = useMemo(() => topics.filter((t) => t.system.key === shown.system.key), [topics, shown.system.key]);
  const others = siblings.filter((t) => t.name !== shown.name);

  const { supported, speaking, failed, toggle } = useReadAloud(`${shown.name}。${shown.summary}`);

  useEffect(() => () => window.clearTimeout(hoverTimer.current), []);
  useEffect(() => setAnswerShown(false), [shown.name]);
  useEffect(() => warmPlates([...new Set(topics.map((t) => t.glyph))], OPEN_HOLE), [topics]);

  // 翻开一篇时把焦点交给标题，读屏从标题念起；返回时让刚看过的那条留在视野里
  useEffect(() => {
    if (reading) {
      returning.current = true;
      titleRef.current?.focus({ preventScroll: true });
      titleRef.current?.closest('.stage')?.scrollTo({ top: 0 });
    } else if (returning.current) {
      returning.current = false;
      listRef.current?.querySelector('[aria-current]')?.scrollIntoView({ block: 'center' });
    }
  }, [reading, shown.name]);

  // 换了分类或搜索词，列表回到开头；选中的那条在下面看不见时，再滚到它
  useEffect(() => {
    const list = listRef.current;
    if (!list) return;
    list.scrollTop = 0;
    const current = list.querySelector('[aria-current]')?.getBoundingClientRect();
    const box = list.getBoundingClientRect();
    if (current && current.bottom > box.bottom) list.scrollTop = current.top - box.top - box.height / 2;
  }, [deferredQuery, systemKey]);

  useEffect(() => {
    if (!reading || handoutOpen) return;
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setReading(false);
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [reading, handoutOpen]);

  const schedulePreview = (topic: KnowledgeTopic) => {
    window.clearTimeout(hoverTimer.current);
    hoverTimer.current = window.setTimeout(() => setActiveName(topic.name), HOVER_INTENT_MS);
  };
  const open = (topic: KnowledgeTopic) => {
    window.clearTimeout(hoverTimer.current);
    setActiveName(topic.name);
    setReading(true);
  };

  return (
    <div
      className="stage"
      data-stage={reading ? 'read' : 'pick'}
      style={{ '--stage-ground': palette.ground } as React.CSSProperties}
    >
      <div className="stage-field" style={{ backgroundColor: palette.ground }} />
      <div className="stage-plate">
        <Plate
          palette={palette}
          glyph={active ? shown.glyph : null}
          hole={reading || !active ? null : OPEN_HOLE}
          lens
          label={active ? `点阵图，图里藏着一个「${shown.glyph}」字` : '点阵图，没有找到对应的科普'}
        />
        <button
          type="button"
          disabled={reading || !active}
          onClick={() => active && open(active)}
          className="disc stage-start"
          style={{
            left: `${(1 + OPEN_HOLE.x - OPEN_HOLE.r) * 50}%`,
            top: `${(1 + OPEN_HOLE.y - OPEN_HOLE.r) * 50}%`,
            width: `${OPEN_HOLE.r * 100}%`,
            height: `${OPEN_HOLE.r * 100}%`,
          }}
        >
          看这一篇
        </button>
      </div>

      {!reading && (
        <>
          <section className="lore-browse">
            <h1 className="t-display lore-title">
              先看懂，
              <br />
              再决定。
            </h1>
            <p className="lore-intro">
              {topics.length} 种常见病和体检异常，用大白话讲清楚，每篇都有出处。随便看，不留记录。
            </p>

            <form
              role="search"
              className="lore-search"
              onSubmit={(e) => {
                e.preventDefault();
                if (active) open(active);
              }}
            >
              <input
                type="search"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                aria-label="搜索科普"
                placeholder="搜病名或报告上的词，如 尿酸高"
                className="inp"
              />
            </form>

            <div role="group" aria-label="按身体系统筛选" className="picker-filters lore-filters">
              {[{ key: null, label: '全部' }, ...KNOWLEDGE_SYSTEMS].map((s) => (
                <button
                  key={s.label}
                  type="button"
                  aria-pressed={systemKey === s.key}
                  onClick={() => setSystemKey(s.key)}
                  className="picker-filter"
                >
                  {s.label}
                </button>
              ))}
            </div>

            {results.length === 0 ? (
              <p role="status" className="lore-list !ml-0 py-4">
                还没有收录「{deferredQuery.trim()}」{systemKey && '，或者它不在这一类里'}。换个叫法试试，也可以直接问核保员。
              </p>
            ) : (
              <ul ref={listRef} className="lore-list">
                {results.map((topic) => (
                  <li key={topic.name}>
                    <button
                      type="button"
                      aria-current={topic.name === active?.name || undefined}
                      onPointerEnter={() => schedulePreview(topic)}
                      onPointerLeave={() => window.clearTimeout(hoverTimer.current)}
                      onFocus={() => setActiveName(topic.name)}
                      onClick={() => open(topic)}
                      className="picker-item lore-item"
                    >
                      <span className="picker-name">{topic.name}</span>
                      <small>{topic.system.label}</small>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </section>
          {active && (
            <button type="button" onClick={() => setAnswerShown((v) => !v)} className="picker-riddle link">
              {answerShown ? explainGlyph(active) : '看见图里的字了吗？'}
            </button>
          )}
        </>
      )}

      {reading && (
        <>
          <article key={shown.name} className="lore-read">
            <div className="rise">
              <button type="button" onClick={() => setReading(false)} className="link">
                回到全部科普
              </button>
              <h1 ref={titleRef} tabIndex={-1} className="t-display lore-name">
                {shown.name}
              </h1>
              {shown.aliases.length > 0 && (
                <p className="mt-2.5 text-[var(--ink-2)]">也叫：{shown.aliases.join('、')}</p>
              )}
              <div className="mt-7">
                <TopicSummary summary={shown.summary} />
              </div>

              {shown.focus.length > 0 && (
                <section className="mt-10">
                  <h2 className="t-section">投保时主要看这几项</h2>
                  <ul className="topic-points mt-2">
                    {shown.focus.map((f) => (
                      <li key={f}>{f}</li>
                    ))}
                  </ul>
                </section>
              )}

              {others.length > 0 && (
                <section className="mt-10">
                  <h2 className="t-section">{shown.system.label}还有这些</h2>
                  <p className="mt-3 flex flex-wrap gap-x-6 gap-y-2 text-item">
                    {others.map((t) => (
                      <button key={t.name} type="button" onClick={() => setActiveName(t.name)} className="link">
                        {t.name}
                      </button>
                    ))}
                  </p>
                </section>
              )}

              <footer className="mt-10 border-t border-[var(--line)] pb-12 pt-5">
                <ReferenceList references={shown.references} checkedAt={shown.checkedAt} />
                <p className="mt-3 max-w-[46em] text-note text-[var(--ink-2)]">{KNOWLEDGE_DISCLAIMER}</p>
              </footer>
            </div>
          </article>

          <aside key={`${shown.name}-side`} aria-label="投保前可以准备的资料" className="lore-side">
            <div className="lore-side-scroll rise">
              <h2 className="t-section">投保前可以准备</h2>
              <ul className="topic-points mt-2">
                {shown.docs.map((d) => (
                  <li key={d}>{d}</li>
                ))}
              </ul>
              {shown.missingImpact && (
                <p className="mt-4 text-note leading-[1.8]">
                  <strong className="font-semibold">资料不全的影响：</strong>
                  {shown.missingImpact}
                </p>
              )}
            </div>
            <div className="flex flex-wrap items-center gap-x-5 gap-y-3 pb-7 pt-4">
              <button type="button" onClick={() => setHandoutOpen(true)} className="btn btn-solid">
                打印讲解单
              </button>
              {supported && (
                <button
                  type="button"
                  onClick={toggle}
                  aria-pressed={speaking}
                  className="link inline-flex items-center gap-1"
                >
                  <Volume2 className="size-4" strokeWidth={1.8} />
                  {speaking ? '停止朗读' : '读给我听'}
                </button>
              )}
              {failed && (
                <p role="alert" className="note text-note">
                  {SPEAK_FAILED_TEXT}
                </p>
              )}
            </div>
          </aside>
        </>
      )}

      {handoutOpen && (
        <TopicHandout
          topic={shown}
          salesCard={salesCard}
          closeText="回到科普"
          onClose={() => setHandoutOpen(false)}
        />
      )}
    </div>
  );
}
