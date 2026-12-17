import { useEffect, useMemo, useRef, useState } from 'react';
import { factsFromAnswers, openExchange } from '@/core/caseExchange';
import { compareFacts } from '@/core/caseRevision';
import type { HealthConsent } from '@/core/consent';
import type { KnowledgeTopic } from '@/core/knowledgeBase';
import { maskPhonesInText } from '@/core/normalizer';
import { formatTermsLine } from '@/core/policyTerms';
import { mergeCustomerFacts } from '@/core/stateMachine';
import type { AiProviderProfile, CaseExchange, CustomerFacts, DiseaseTreeRecord, RuleRecord, UnderwritingCaseRecord } from '@/core/types';
import { extractExamReportWithProvider } from '@/services/aiClient';
import { parseUploadedExamFile } from '@/services/pdfExamParser';
import { FactsForm } from '../client/FactsForm';
import { useConsentGate } from '../client/useConsentGate';
import { ConclusionBadge } from '../ConclusionBadge';

export interface SupplementAnswer {
  answers: string[];
  note: string;
  reports: string[];
  facts: CustomerFacts;
}

interface SupplementsProps {
  cases: UnderwritingCaseRecord[];
  rules: RuleRecord[];
  diseaseTrees: DiseaseTreeRecord[];
  topics: KnowledgeTopic[];
  consent: HealthConsent | null;
  remoteProviders: AiProviderProfile[];
  visionProvider: AiProviderProfile | null;
  offlineFallbackEnabled: boolean;
  onSaveConsent: (remote: boolean | null, hosts: string[]) => Promise<void>;
  onAnswer: (record: UnderwritingCaseRecord, answer: SupplementAnswer) => Promise<void>;
}

/** 没交上去的草稿：切到别的页再回来还在，刷新页面就没了 */
const drafts = new Map<string, SupplementAnswer>();

function SupplementForm({ record, exchange, ...props }: SupplementsProps & { record: UnderwritingCaseRecord; exchange: CaseExchange }) {
  const { rules, diseaseTrees, topics, visionProvider, offlineFallbackEnabled, onAnswer } = props;
  const draftKey = `${record.caseNo}-${exchange.id}`;
  const draft = drafts.get(draftKey);
  const [answers, setAnswers] = useState<string[]>(() => draft?.answers ?? exchange.items.map(() => ''));
  const [note, setNote] = useState(draft?.note ?? '');
  const [reports, setReports] = useState<string[]>(draft?.reports ?? []);
  const [facts, setFacts] = useState(draft?.facts ?? record.facts);
  const [factsOpen, setFactsOpen] = useState(facts !== record.facts);
  useEffect(() => void drafts.set(draftKey, { answers, note, reports, facts }), [draftKey, answers, note, reports, facts]);
  const [busy, setBusy] = useState('');
  const [message, setMessage] = useState<{ ok: boolean; text: string; at: 'report' | 'submit' } | null>(null);
  /** 已经从哪些话里认过健康信息：话没变就不再认，客户改过的不会被覆盖 */
  const readText = useRef('');
  const fileRef = useRef<HTMLInputElement | null>(null);
  const { gate, dialog } = useConsentGate(props);
  const changes = useMemo(() => compareFacts(record.facts, facts), [record.facts, facts]);

  const readReport = async (file: File, remoteOk: boolean) => {
    setBusy(`正在识别《${file.name}》…`);
    setMessage(null);
    try {
      const parsed = await parseUploadedExamFile(file);
      const result = await extractExamReportWithProvider({
        profile: remoteOk ? visionProvider : null,
        offlineFallbackEnabled,
        fileName: parsed.fileName,
        extractedPdfText: parsed.extractedText,
        pageImagesBase64: parsed.pageImagesBase64,
        rules,
      });
      const next = mergeCustomerFacts(facts, result.factsPatch);
      const found = compareFacts(facts, next).length;
      setFacts(next);
      setReports((prev) => Array.from(new Set([...prev, parsed.fileName])));
      setFactsOpen(true);
      setMessage(
        found > 0
          ? { ok: true, text: `识别出 ${found} 项和原来不一样，已经填在下面，请核对。`, at: 'report' }
          : { ok: false, text: result.reviewNotice || '没有识别出新的信息。请在下面手动填，或者把结果写在上面。', at: 'report' }
      );
    } catch (err) {
      setMessage({ ok: false, text: `没能读取这份文件：${err instanceof Error ? err.message : String(err)}`, at: 'report' });
    } finally {
      setBusy('');
    }
  };

  const submit = async () => {
    if (changes.length === 0 && !note.trim() && reports.length === 0 && answers.every((a) => !a.trim())) {
      setMessage({ ok: false, text: '还什么都没填。写几句，或者改一项信息再交。', at: 'submit' });
      return;
    }
    const written = [...answers, note].join('\n');
    if (written !== readText.current) {
      readText.current = written;
      const next = factsFromAnswers(answers, note, facts, rules);
      const found = compareFacts(facts, next);
      if (found.length > 0) {
        setFacts(next);
        setFactsOpen(true);
        setMessage({
          ok: true,
          text: `从您写的话里认出：${found.map((c) => `${c.label} ${c.after}`).join('、')}。已经填在上面的健康信息里，核对没错就再点一次交给核保员。`,
          at: 'submit',
        });
        return;
      }
    }
    setBusy('正在交给核保员…');
    try {
      await onAnswer(record, { answers: answers.map(maskPhonesInText), note: maskPhonesInText(note), reports, facts });
      drafts.delete(draftKey);
    } catch (err) {
      setMessage({ ok: false, text: `没能交上去：${err instanceof Error ? err.message : String(err)}`, at: 'submit' });
      setBusy('');
    }
  };

  return (
    <section className="record-group">
      <div className="flex flex-wrap items-baseline gap-x-4 gap-y-1">
        <h2 className="t-section">{record.productName}</h2>
        <span className="text-note text-[var(--ink-2)]">
          编号 {record.caseNo}，现在的结论是{record.finalConclusion}
        </span>
      </div>
      <div className="mt-3 border-t-2 border-ink pt-4">
        <p className="text-note text-[var(--ink-2)]">
          {exchange.by}，{exchange.askedAt.slice(0, 16)}
        </p>
        {exchange.note && <p className="mt-1 max-w-[42em] text-lede leading-[1.75]">{exchange.note}</p>}

        <ol className="mt-5 grid max-w-[46em] gap-y-6">
          {exchange.items.map((item, i) => (
            <li key={item}>
              <label className="box">
                <span className="!text-body font-semibold !text-[var(--color-ink)]">
                  {i + 1}. {item}
                </span>
                <input
                  type="text"
                  value={answers[i]}
                  maxLength={300}
                  onChange={(e) => setAnswers((prev) => prev.map((a, k) => (k === i ? e.target.value : a)))}
                  placeholder="写检查结果；没做过也写一句"
                  className="inp"
                />
              </label>
            </li>
          ))}
        </ol>

        <div className="mt-7 flex flex-wrap items-center gap-x-5 gap-y-2">
          <input
            ref={fileRef}
            type="file"
            accept=".pdf,image/*"
            className="hidden"
            aria-label="选择复查报告"
            onChange={(e) => {
              const file = e.target.files?.[0];
              e.target.value = '';
              if (file) gate((remoteOk) => void readReport(file, remoteOk));
            }}
          />
          <button type="button" className="btn" disabled={Boolean(busy)} onClick={() => fileRef.current?.click()}>
            上传复查报告
          </button>
          <button type="button" className="link" aria-expanded={factsOpen} onClick={() => setFactsOpen((v) => !v)}>
            {factsOpen ? '收起健康信息' : '健康信息有变，我来改'}
          </button>
          {busy && (
            <span role="status" className="text-note text-[var(--ink-2)]">
              {busy}
            </span>
          )}
        </div>
        {reports.length > 0 && (
          <p className="mt-2 text-note text-[var(--ink-2)]">读过：{reports.map((r) => `《${r}》`).join('')}。只留下识别出的内容，原文件不保存。</p>
        )}
        {message?.at === 'report' && (
          <p role="status" data-ok={message.ok || undefined} className="note mt-3">
            {message.text}
          </p>
        )}

        {factsOpen && (
          <div className="mt-6 max-w-[46em]">
            <FactsForm
              facts={facts}
              topics={topics}
              productType={record.productType}
              rules={rules}
              diseaseTrees={diseaseTrees}
              onChange={setFacts}
            />
            <p className="mt-3 text-note text-[var(--ink-2)]" aria-live="polite">
              {changes.length > 0
                ? `改了：${changes.map((c) => `${c.label} ${c.before} → ${c.after}`).join('；')}`
                : '还没有改动。'}
            </p>
          </div>
        )}

        <label className="box mt-6 max-w-[46em]">
          <span>还想对核保员说的（可以不写）</span>
          <textarea rows={2} value={note} maxLength={300} onChange={(e) => setNote(e.target.value)} className="inp" />
        </label>
        {message?.at === 'submit' && (
          <p role="status" data-ok={message.ok || undefined} className="note mt-5 max-w-[46em]">
            {message.text}
          </p>
        )}
        <div className="mt-5 flex flex-wrap items-center gap-x-5 gap-y-2">
          <button type="button" className="btn btn-solid" disabled={Boolean(busy)} onClick={() => gate(() => void submit())}>
            交给核保员
          </button>
          <span className="text-note text-[var(--ink-2)]">请照实填。交了以后会按新资料重新核保，再由核保员复核。</span>
        </div>
      </div>
      {dialog}
    </section>
  );
}

/** 补资料：核保员要什么、已经补过什么 */
export function Supplements(props: SupplementsProps) {
  const waiting = props.cases.filter((c) => openExchange(c));
  const answered = props.cases
    .flatMap((record) => (record.audit?.exchanges ?? []).filter((e) => e.reply).map((e) => ({ record, e, reply: e.reply! })))
    .sort((a, b) => b.reply.at.localeCompare(a.reply.at));

  return (
    <>
      <p className="max-w-[42em] text-[var(--ink-2)]">
        {waiting.length > 0
          ? `有 ${waiting.length} 件在等您补。一次补齐，就不用来回问。`
          : '现在没有要补的。核保员需要看检查结果或者别的资料时，会把清单写在这里，您照着填就行。'}
      </p>
      {waiting.map((record) => {
        const exchange = openExchange(record)!;
        return <SupplementForm key={`${record.caseNo}-${exchange.id}`} {...props} record={record} exchange={exchange} />;
      })}

      {answered.length > 0 && (
        <section className="record-group">
          <h2 className="t-section">补过的</h2>
          <ul className="mt-3 border-t-2 border-ink">
            {answered.map(({ record, e, reply }) => (
              <li key={`${record.caseNo}-${e.id}`} className="open-row">
                <div className="min-w-0">
                  <p className="font-semibold">{record.productName}</p>
                  <p className="text-note text-[var(--ink-2)]">{reply.at.slice(0, 16)} 交的</p>
                </div>
                <div className="min-w-0 text-note leading-[1.7]">
                  {e.items.map((item, i) => (
                    <p key={item}>
                      {item}：{reply.answers[i] || '没有写'}
                    </p>
                  ))}
                  {reply.note && <p>{reply.note}</p>}
                  {reply.reports.length > 0 && <p>识别了《{reply.reports.join('》《')}》</p>}
                  <p className="text-[var(--ink-2)]">{reply.changed > 0 ? `改了 ${reply.changed} 项信息，已重新核保` : '健康信息没有变'}</p>
                </div>
                <div className="min-w-0">
                  <ConclusionBadge conclusion={record.finalConclusion} />
                  {formatTermsLine(record) && <p className="text-note">{formatTermsLine(record)}</p>}
                  <p className="text-note text-[var(--ink-2)]">
                    {record.reviewStatus === '待复核' ? '等核保员复核' : '核保员已复核'}
                  </p>
                </div>
              </li>
            ))}
          </ul>
        </section>
      )}
    </>
  );
}
