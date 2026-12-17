import { useState } from 'react';
import { Star } from 'lucide-react';
import { FEEDBACK_MAX_TEXT, FEEDBACK_TAGS, SCORE_LABELS, type CaseFeedback } from '@/core/feedback';
import { formatLocalDateTime } from '@/core/localTime';

interface FeedbackFormProps {
  value?: CaseFeedback;
  onSave: (feedback: CaseFeedback) => Promise<void>;
}

export function Stars({ score }: { score: number }) {
  return (
    <span role="img" aria-label={`${score} 分，${SCORE_LABELS[score - 1]}`} className="inline-flex gap-0.5">
      {SCORE_LABELS.map((label, i) => (
        <Star key={label} aria-hidden="true" className="size-4" strokeWidth={1.6} fill={i < score ? 'currentColor' : 'none'} />
      ))}
    </span>
  );
}

/** 给这一次试算打分；评过的先显示结果，想改再点开 */
export function FeedbackForm({ value, onSave }: FeedbackFormProps) {
  const [editing, setEditing] = useState(false);
  const [score, setScore] = useState(value?.score ?? 0);
  const [tags, setTags] = useState<string[]>(value?.tags ?? []);
  const [text, setText] = useState(value?.text ?? '');

  if (value && !editing) {
    return (
      <div className="leading-[1.8]">
        <p className="flex flex-wrap items-center gap-x-3">
          <Stars score={value.score} />
          <span className="font-semibold">{SCORE_LABELS[value.score - 1]}</span>
          <span className="text-note text-[var(--ink-2)]">{value.at.slice(0, 16)}</span>
        </p>
        {value.tags.length > 0 && <p>{value.tags.join('、')}</p>}
        {value.text && <p className="[overflow-wrap:anywhere]">{value.text}</p>}
        <button type="button" className="link mt-1 text-note" onClick={() => setEditing(true)}>
          改评价
        </button>
      </div>
    );
  }

  return (
    <div>
      <div role="radiogroup" aria-label="满意程度" className="flex flex-wrap items-center gap-1">
        {SCORE_LABELS.map((label, i) => (
          <button
            key={label}
            type="button"
            role="radio"
            aria-checked={score === i + 1}
            aria-label={label}
            title={label}
            onClick={() => setScore(i + 1)}
            className="star"
          >
            <Star className="size-7" strokeWidth={1.4} fill={i < score ? 'currentColor' : 'none'} />
          </button>
        ))}
        <span className="ml-2 text-[var(--ink-2)]">{score > 0 ? SCORE_LABELS[score - 1] : '点一颗星'}</span>
      </div>
      {score > 0 && (
        <div className="rise mt-4">
          <div role="group" aria-label="哪里好，哪里不好" className="flex flex-wrap gap-2">
            {FEEDBACK_TAGS.map((tag) => (
              <button
                key={tag}
                type="button"
                aria-pressed={tags.includes(tag)}
                onClick={() => setTags((prev) => (prev.includes(tag) ? prev.filter((t) => t !== tag) : [...prev, tag]))}
                className="tag"
              >
                {tag}
              </button>
            ))}
          </div>
          <textarea
            rows={2}
            value={text}
            maxLength={FEEDBACK_MAX_TEXT}
            aria-label="想说的话"
            placeholder="还想说点什么（可以不写）"
            onChange={(e) => setText(e.target.value)}
            className="inp mt-4 w-full max-w-[34em]"
          />
          <div className="mt-4 flex items-center gap-5">
            <button
              type="button"
              className="btn btn-sm btn-solid"
              onClick={async () => {
                await onSave({ score, tags, text: text.trim(), at: formatLocalDateTime() });
                setEditing(false);
              }}
            >
              提交评价
            </button>
            {value && (
              <button type="button" className="link" onClick={() => setEditing(false)}>
                不改了
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
