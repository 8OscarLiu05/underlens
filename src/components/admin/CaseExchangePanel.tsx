import { useMemo, useState } from 'react';
import { openExchange, suggestAskItems } from '@/core/caseExchange';
import type { DiseaseTreeRecord, RuleRecord, UnderwritingCaseRecord } from '@/core/types';

export interface AskDraft {
  items: string[];
  note: string;
  by: string;
}

interface CaseExchangePanelProps {
  record: UnderwritingCaseRecord;
  rules: RuleRecord[];
  diseaseTrees: DiseaseTreeRecord[];
  reviewerName: string;
  onAsk: (ask: AskDraft) => Promise<void>;
  onWithdraw: () => Promise<void>;
}

/** 请客户补资料：勾清单发出去，客户在「我的 → 补资料」里答复，来往都留在案件里 */
export function CaseExchangePanel({ record, rules, diseaseTrees, reviewerName, onAsk, onWithdraw }: CaseExchangePanelProps) {
  const open = openExchange(record);
  const history = (record.audit?.exchanges ?? []).filter((e) => e !== open).reverse();
  const suggestions = useMemo(() => suggestAskItems({ record, rules, diseaseTrees }), [record, rules, diseaseTrees]);
  const [writing, setWriting] = useState(false);
  const [picked, setPicked] = useState<string[]>([]);
  const [extra, setExtra] = useState('');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const items = [...picked, ...extra.split(/\n|；/).map((s) => s.trim())].filter(Boolean);
  const run = async (action: () => Promise<void>) => {
    setBusy(true);
    setError('');
    try {
      await action();
      setWriting(false);
      setPicked([]);
      setExtra('');
      setNote('');
    } catch (err) {
      setError(`没能保存：${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="mt-12 border-t border-[var(--line)] pt-10">
      <div className="flex flex-wrap items-baseline justify-between gap-x-6 gap-y-1">
        <h3 className="t-section">补资料</h3>
        {!open && !writing && (
          <button type="button" className="link" onClick={() => setWriting(true)}>
            请客户补资料
          </button>
        )}
      </div>

      {open && (
        <div className="mt-4">
          <p className="note">等客户补，{open.askedAt.slice(0, 16)} 由{open.by}发出</p>
          <ol className="mt-3 list-decimal space-y-1 pl-5">
            {open.items.map((i) => (
              <li key={i}>{i}</li>
            ))}
          </ol>
          {open.note && <p className="mt-2 text-[var(--ink-2)]">{open.note}</p>}
          <button type="button" className="link mt-3" disabled={busy} onClick={() => void run(onWithdraw)}>
            不用补了，撤回
          </button>
        </div>
      )}

      {writing && !open && (
        <div className="rise mt-5">
          <p className="text-note text-[var(--ink-2)]">
            {suggestions.length > 0 ? '下面是系统判断时缺的信息，和这类情况正式投保要带的资料。一次列全，少让客户跑一趟。' : '把要补的写清楚，一行一项。'}
          </p>
          {suggestions.length > 0 && (
            <ul className="mt-3">
              {suggestions.map((s) => (
                <li key={s}>
                  <label className="flex items-start gap-3 py-1.5 leading-[1.6]">
                    <input
                      type="checkbox"
                      className="tick mt-0.5"
                      checked={picked.includes(s)}
                      onChange={(e) => setPicked((prev) => (e.target.checked ? [...prev, s] : prev.filter((p) => p !== s)))}
                    />
                    <span>{s}</span>
                  </label>
                </li>
              ))}
            </ul>
          )}
          <div className="mt-5 grid grid-cols-2 gap-x-8 gap-y-5">
            <label className="box">
              <span>清单外还要什么（一行一项）</span>
              <textarea rows={2} value={extra} onChange={(e) => setExtra(e.target.value)} className="inp" />
            </label>
            <label className="box">
              <span>对客户说一句（可以不写）</span>
              <textarea
                rows={2}
                value={note}
                onChange={(e) => setNote(e.target.value)}
                placeholder="如：要三个月内的检查结果"
                className="inp"
              />
            </label>
          </div>
          <div className="mt-5 flex flex-wrap items-center gap-x-5 gap-y-2">
            <button
              type="button"
              className="btn btn-solid"
              disabled={busy || items.length === 0}
              onClick={() => void run(() => onAsk({ items: Array.from(new Set(items)), note, by: reviewerName }))}
            >
              发给客户{items.length > 0 && `（${items.length} 项）`}
            </button>
            <button type="button" className="link" onClick={() => setWriting(false)}>
              取消
            </button>
          </div>
        </div>
      )}
      {error && (
        <p role="alert" className="note mt-3">
          {error}
        </p>
      )}

      {history.length > 0 ? (
        <ol className="mt-5 divide-y divide-[var(--line)] border-y border-[var(--line)]">
          {history.map((e) => (
            <li key={e.id} className="py-4">
              <p className="text-note text-[var(--ink-2)]">
                {e.askedAt.slice(0, 16)}，{e.by}请客户补 {e.items.length} 项
                {e.withdrawnAt ? `，${e.withdrawnAt.slice(0, 16)} 撤回` : e.reply && `，客户 ${e.reply.at.slice(0, 16)} 答复`}
              </p>
              <dl className="mt-2 grid grid-cols-[minmax(0,1fr)_minmax(0,1.2fr)] gap-x-6 gap-y-1">
                {e.items.map((item, i) => (
                  <div key={item} className="contents">
                    <dt className="text-[var(--ink-2)]">{item}</dt>
                    <dd className="[overflow-wrap:anywhere]">{e.reply ? e.reply.answers[i] || '没有写' : '-'}</dd>
                  </div>
                ))}
              </dl>
              {e.reply?.note && <p className="mt-2 [overflow-wrap:anywhere]">客户说：{e.reply.note}</p>}
              {e.reply && (
                <p className="mt-2 text-note text-[var(--ink-2)]">
                  {e.reply.reports.length > 0 && `识别了报告《${e.reply.reports.join('》《')}》。`}
                  {e.reply.changed > 0 ? `改了 ${e.reply.changed} 项核保信息，已由规则引擎重新核保。` : '核保信息没有变。'}
                </p>
              )}
            </li>
          ))}
        </ol>
      ) : (
        !open && !writing && <p className="mt-3 text-[var(--ink-2)]">资料够了就不用管。不够时列个清单，客户在“我的”里能看到。</p>
      )}
    </section>
  );
}
