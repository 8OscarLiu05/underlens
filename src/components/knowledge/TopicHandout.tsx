import { useState } from 'react';
import { KNOWLEDGE_DISCLAIMER, topicToShareText, type KnowledgeTopic } from '@/core/knowledgeBase';
import type { SalesCardConfig } from '@/core/types';
import { getKnowledgePalette } from '../plate/palettes';
import { Plate } from '../plate/Plate';
import { PaperDesk } from '../ui/PaperDesk';
import { MeasureText } from './TopicText';
import { useCopyText } from './useCopyText';

interface TopicHandoutProps {
  topic: KnowledgeTopic;
  salesCard: SalesCardConfig;
  closeText: string;
  onClose: () => void;
}

/** 一页纸的讲解单：讲完可以打印或发给客户，只有科普、资料和出处，不含内部规则 */
export function TopicHandout({ topic, salesCard, closeText, onClose }: TopicHandoutProps) {
  const palette = getKnowledgePalette(topic.system.key);
  const [includeDocs, setIncludeDocs] = useState(true);
  const [includeCard, setIncludeCard] = useState(true);
  const { copy, label } = useCopyText();

  const shareText = [
    topicToShareText(topic, { includeDocs }),
    includeCard && `${salesCard.name}，${salesCard.title}（${salesCard.company}）\n电话 ${salesCard.phone}，微信 ${salesCard.wechat}`,
  ]
    .filter(Boolean)
    .join('\n\n');

  const options = [
    { label: '要准备的资料', checked: includeDocs, onChange: setIncludeDocs },
    { label: '附上我的名片', checked: includeCard, onChange: setIncludeCard },
  ];

  return (
    <PaperDesk
      ground={palette.ground}
      title="讲解单"
      note="讲完递给客户的一页纸，只有科普、资料和出处，不含内部规则。"
      closeText={closeText}
      onClose={onClose}
      controls={
        <>
          <div className="mt-6 flex min-h-0 flex-1 flex-col gap-3.5 overflow-y-auto pr-2">
            {options.map((opt) => (
              <label key={opt.label} className="flex w-fit items-center gap-3 text-item">
                <input
                  type="checkbox"
                  className="tick"
                  checked={opt.checked}
                  onChange={(e) => opt.onChange(e.target.checked)}
                />
                {opt.label}
              </label>
            ))}
          </div>
          <div className="mt-4 flex shrink-0 flex-col items-start gap-2.5 border-t border-[var(--line)] pt-5">
            <button type="button" onClick={() => window.print()} className="btn btn-solid">
              打印或存为 PDF
            </button>
            <button type="button" onClick={() => copy(shareText)} className="btn" aria-live="polite">
              {label('复制文字版')}
            </button>
          </div>
        </>
      }
    >
      <article className="print-report-sheet paper mx-auto max-w-[calc(794*var(--u))] px-[clamp(28px,4vw,64px)] pb-15 pt-13 text-body leading-[1.75] print:[zoom:0.8]">
        <header className="flex items-start justify-between gap-6 border-b-2 border-ink pb-7">
          <div className="min-w-0">
            <p className="font-serif text-sub font-black">核镜 UnderLens</p>
            <h1 className="t-display mt-8 text-[clamp(26px,3.1vw,38px)]">{topic.name}</h1>
            {topic.aliases.length > 0 && (
              <p className="mt-2 text-note text-[var(--ink-2)]">也叫：{topic.aliases.join('、')}</p>
            )}
          </div>
          <div className="aspect-square w-[clamp(110px,12vw,168px)] shrink-0">
            <Plate
              palette={palette}
              glyph={topic.glyph}
              grain={1.7}
              minRatio={4}
              label={`点阵图，图里是「${topic.glyph}」字`}
            />
          </div>
        </header>

        <p className="mt-7 text-lede leading-[1.95]">
          <MeasureText text={topic.summary} />
        </p>

        {topic.focus.length > 0 && (
          <section className="print-keep-together mt-9 print:mt-7">
            <h2 className="t-section">投保时主要看这几项</h2>
            <ul className="topic-points mt-2 !max-w-none">
              {topic.focus.map((f) => (
                <li key={f}>{f}</li>
              ))}
            </ul>
          </section>
        )}

        {includeDocs && (
          <section className="print-keep-together mt-9 print:mt-7">
            <h2 className="t-section">投保前可以准备</h2>
            <ul className="topic-points mt-2 !max-w-none">
              {topic.docs.map((d) => (
                <li key={d}>{d}</li>
              ))}
            </ul>
          </section>
        )}

        <section className="mt-9 border-t print:mt-7 border-[var(--line)] pt-4 text-note text-[var(--ink-2)]">
          <ul className="space-y-1">
            {topic.references.map((ref) => (
              <li key={ref.name}>
                {ref.link_type === 'article' ? '科普出处' : '相关指南'}：{ref.name}
              </li>
            ))}
            <li>出处核对日期：{topic.checkedAt}</li>
          </ul>
          <p className="mt-3">{KNOWLEDGE_DISCLAIMER}</p>
        </section>

        {includeCard && (
          <div
            className="print-keep-together mt-8 flex flex-wrap items-end justify-between gap-x-8 gap-y-3 px-7 py-6 [print-color-adjust:exact]"
            style={{ backgroundColor: palette.ground }}
          >
            <div>
              <p className="font-serif text-[calc(26*var(--u))] font-black leading-tight">{salesCard.name}</p>
              <p className="mt-1.5">
                {salesCard.title}，{salesCard.company}
              </p>
            </div>
            <div className="text-right">
              <p>电话 {salesCard.phone}</p>
              <p>微信 {salesCard.wechat}</p>
            </div>
          </div>
        )}
      </article>
    </PaperDesk>
  );
}
