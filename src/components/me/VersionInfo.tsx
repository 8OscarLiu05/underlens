import { useState } from 'react';
import { PROJECT_SEED_VERSION } from '@/core/projectSeed';
import { MEDICAL_KNOWLEDGE_CHECKED_AT } from '@/core/seedData';
import { RELEASE_NOTES } from '@/core/serviceTexts';
import { APP_VERSION, checkForUpdate, type UpdateResult } from '@/services/version';

const RESULT_TEXT: Record<UpdateResult, string> = {
  latest: '已经是最新的了。',
  newer: '有新的一版，刷新页面就能用上。填过的资料不受影响。',
  desktop: '桌面版不联网检查更新，要用新安装包重新安装。资料会保留。',
  failed: '没能查到，可能是网络或启动程序的问题，过一会儿再试。',
};

export function VersionInfo({ ruleCount }: { ruleCount: number }) {
  const [state, setState] = useState<UpdateResult | 'checking' | null>(null);
  return (
    <div className="max-w-[44em]">
      <dl className="grid grid-cols-[auto_1fr] gap-x-6 gap-y-1.5">
        <dt className="text-[var(--ink-2)]">当前版本</dt>
        <dd className="font-semibold">{APP_VERSION}</dd>
        <dt className="text-[var(--ink-2)]">规则库</dt>
        <dd>
          {ruleCount} 条，内置规则更新于 {PROJECT_SEED_VERSION.slice(0, 10)}
        </dd>
        <dt className="text-[var(--ink-2)]">科普出处</dt>
        <dd>核对于 {MEDICAL_KNOWLEDGE_CHECKED_AT}</dd>
      </dl>
      <div className="mt-6 flex flex-wrap items-center gap-x-5 gap-y-3">
        <button
          type="button"
          className="btn"
          disabled={state === 'checking'}
          onClick={async () => {
            setState('checking');
            setState(await checkForUpdate());
          }}
        >
          {state === 'checking' ? '正在检查…' : '检查更新'}
        </button>
        {state === 'newer' && (
          <button type="button" className="btn btn-solid" onClick={() => window.location.reload()}>
            现在刷新
          </button>
        )}
        {state && state !== 'checking' && (
          <p role="status" className="note" data-ok={state !== 'failed' || undefined}>
            {RESULT_TEXT[state]}
          </p>
        )}
      </div>
      {RELEASE_NOTES.map((r) => (
        <section key={r.version} className="mt-10">
          <h2 className="text-sub font-semibold">
            {r.version} <span className="text-note font-normal text-[var(--ink-2)]">{r.date}</span>
          </h2>
          <ul className="mt-2 list-disc space-y-1 pl-5 leading-[1.8]">
            {r.items.map((i) => (
              <li key={i}>{i}</li>
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}
