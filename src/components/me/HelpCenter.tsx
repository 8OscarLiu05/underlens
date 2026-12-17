import { HELP_TOPICS } from '@/core/serviceTexts';
import type { SalesCardConfig } from '@/core/types';
import { useCopyText } from '../ui/useCopyText';

function Contact({ label, value }: { label: string; value: string }) {
  const { copy, label: copyLabel } = useCopyText();
  return (
    <p className="flex flex-wrap items-baseline gap-x-4">
      <span>
        {label} {value}
      </span>
      <button type="button" className="link text-note" onClick={() => copy(value)}>
        {copyLabel(`复制${label}`)}
      </button>
    </p>
  );
}

export function HelpCenter({ salesCard }: { salesCard: SalesCardConfig }) {
  return (
    <div className="max-w-[44em]">
      <div className="border-t-2 border-ink">
        {HELP_TOPICS.map((t) => (
          <details key={t.title} className="faq">
            <summary>{t.title}</summary>
            {t.body.map((p) => (
              <p key={p} className="mt-1.5 leading-[1.85]">
                {p}
              </p>
            ))}
          </details>
        ))}
      </div>
      <h2 className="t-section mt-11">找人问</h2>
      <p className="mt-2 text-[var(--ink-2)]">投保和资料的问题，问您的保险规划师：</p>
      <div className="mt-3 leading-[1.9]">
        <p className="font-semibold">
          {salesCard.name}，{salesCard.title}
        </p>
        <p>{salesCard.company}</p>
        <Contact label="电话" value={salesCard.phone} />
        <Contact label="微信" value={salesCard.wechat} />
      </div>
      <p className="mt-4 text-note text-[var(--ink-2)]">
        这是意见书上附的那张名片，导出意见书时可以改。已经买了的保单有问题，请打保单上印的客服电话。
      </p>
    </div>
  );
}
