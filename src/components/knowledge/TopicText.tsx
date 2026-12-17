import { splitLead, splitMeasures } from '@/core/knowledgeBase';

/** 带单位的数值加粗，方便对照自己的报告单 */
export function MeasureText({ text }: { text: string }) {
  return splitMeasures(text).map((part, i) =>
    part.measure ? (
      <strong key={i} className="font-bold">
        {part.text}
      </strong>
    ) : (
      part.text
    )
  );
}

/** 科普正文：第一句放大作导语，其余按正文排 */
export function TopicSummary({ summary }: { summary: string }) {
  const { lead, rest } = splitLead(summary);
  return (
    <>
      <p className="topic-lead">
        <MeasureText text={lead} />
      </p>
      {rest && (
        <p className="mt-4 max-w-[36em] text-lede leading-[1.95] [text-wrap:pretty]">
          <MeasureText text={rest} />
        </p>
      )}
    </>
  );
}
