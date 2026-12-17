import type { CaseFeedback } from '@/core/feedback';
import type { UnderwritingCaseRecord } from '@/core/types';
import { FeedbackForm } from '../client/FeedbackForm';
import { ConclusionBadge } from '../ConclusionBadge';

interface MyFeedbackProps {
  cases: UnderwritingCaseRecord[];
  feedback: Record<string, CaseFeedback>;
  onSave: (caseNo: string, feedback: CaseFeedback) => Promise<void>;
  onStart: () => void;
}

/** 每次试算都能评价，评过的随时可以改 */
export function MyFeedback({ cases, feedback, onSave, onStart }: MyFeedbackProps) {
  if (cases.length === 0) {
    return (
      <>
        <p className="text-[var(--ink-2)]">算过一次之后，就可以在这里评价。</p>
        <button type="button" className="btn btn-solid mt-7" onClick={onStart}>
          去算第一次
        </button>
      </>
    );
  }
  const rated = cases.filter((c) => feedback[c.caseNo]).length;
  return (
    <>
      <p className="text-[var(--ink-2)]">
        共 {cases.length} 次，评过 {rated} 次。评价只存在这台设备上，核保员在案件详情里看得到。
      </p>
      <ul className="mt-5 border-t-2 border-ink">
        {cases.map((c) => (
          <li key={c.caseNo} className="rate-row">
            <div>
              <p className="font-semibold">{c.productName}</p>
              <ConclusionBadge conclusion={c.finalConclusion} />
              <p className="text-note text-[var(--ink-2)]">{c.createdAt.slice(0, 16)}</p>
            </div>
            <FeedbackForm value={feedback[c.caseNo]} onSave={(f) => onSave(c.caseNo, f)} />
          </li>
        ))}
      </ul>
    </>
  );
}
