import { useEffect, useMemo, useState } from 'react';
import { ANSWERED, ASKING, filterCases } from '@/core/adminHelpers';
import { awaitingReview, openExchange } from '@/core/caseExchange';
import {
  buildReviewedTerms,
  describeAutoOutcome,
  formatTermsLine,
  getAutoTerms,
  REVIEW_TERM_FIELDS,
  toReviewTermsInput,
  type ReviewTermsInput,
} from '@/core/policyTerms';
import { formatHitEvidence } from '@/core/reportContract';
import { buildKnowledgeTopics } from '@/core/knowledgeBase';
import { SCORE_LABELS, type CaseFeedback } from '@/core/feedback';
import type {
  CaseReviewUpdate,
  CustomerFacts,
  DiseaseTreeRecord,
  MessageRecord,
  RuleRecord,
  UnderwritingCaseRecord,
} from '@/core/types';
import { repository } from '@/services/repository';
import { Stars } from '../client/FeedbackForm';
import { ConclusionBadge } from '../ConclusionBadge';
import { ConfirmDialog } from '../ui/ConfirmDialog';
import { Drawer } from '../ui/Drawer';
import { SelectMenu } from '../ui/SelectMenu';
import { CaseExchangePanel, type AskDraft } from './CaseExchangePanel';
import { CaseFactsEditor } from './CaseFactsEditor';
import { UnderwritingReportModal } from './UnderwritingReportModal';

interface CaseReviewViewProps {
  cases: UnderwritingCaseRecord[];
  feedback: Record<string, CaseFeedback>;
  initialSelectedCaseNo?: string | null;
  onClearInitialCase?: () => void;
  rules: RuleRecord[];
  diseaseTrees: DiseaseTreeRecord[];
  onUpdateReview: (review: CaseReviewUpdate) => Promise<void>;
  /** 改客户信息并重新核保 */
  onReviseCase: (record: UnderwritingCaseRecord, facts: CustomerFacts, by: string, reason: string) => Promise<void>;
  onAskCustomer: (record: UnderwritingCaseRecord, ask: AskDraft) => Promise<void>;
  onWithdrawAsk: (record: UnderwritingCaseRecord) => Promise<void>;
  onDeleteCase: (caseId: number) => Promise<void>;
}

const TERM_INPUTS: Array<{
  key: keyof ReviewTermsInput;
  label: string;
  placeholder: string;
  numeric: boolean;
}> = [
  { key: 'extraRate', label: '加费比例 (%)', placeholder: '如 20 表示加费 20%', numeric: true },
  { key: 'exclusionParts', label: '除外部位', placeholder: '如：脂肪肝及其并发症', numeric: false },
  { key: 'deferMonths', label: '延期月数', placeholder: '如 6 表示延期 6 个月', numeric: true },
];

const CONCLUSIONS = ['标准体承保', '加费承保', '除外责任', '延期承保', '拒保', '转人工'] as const;

const REVIEW_OPTIONS = [
  { value: '已确认', hint: '采纳系统结论' },
  { value: '人工调整', hint: '改成我的判断' },
  { value: '待复核', hint: '先放着，退回待复核' },
] as const;

export function CaseReviewView({
  cases,
  feedback,
  initialSelectedCaseNo,
  onClearInitialCase,
  rules,
  diseaseTrees,
  onUpdateReview,
  onReviseCase,
  onAskCustomer,
  onWithdrawAsk,
  onDeleteCase,
}: CaseReviewViewProps) {
  const [query, setQuery] = useState('');
  const [conclusion, setConclusion] = useState('全部');
  const [reviewStatus, setReviewStatus] = useState('全部');
  const [transferOnly, setTransferOnly] = useState<'all' | 'yes' | 'no'>('all');

  const [selectedCaseNo, setSelectedCaseNo] = useState<string | null>(
    initialSelectedCaseNo || null
  );
  const [reportCase, setReportCase] = useState<UnderwritingCaseRecord | null>(null);

  const [sessionMessages, setSessionMessages] = useState<MessageRecord[]>([]);
  const [loadingMsgs, setLoadingMsgs] = useState(false);

  // 人工复核表单状态
  const [revStatus, setRevStatus] = useState('已确认');
  const [revConclusion, setRevConclusion] = useState('标准体承保');
  const [revTerms, setRevTerms] = useState<ReviewTermsInput>({
    extraRate: '',
    exclusionParts: '',
    deferMonths: '',
  });
  const [revName, setRevName] = useState('张核保员');
  const [revWorkOrder, setRevWorkOrder] = useState('');
  const [revTransfer, setRevTransfer] = useState(false);
  const [revNote, setRevNote] = useState('');
  const [savingReview, setSavingReview] = useState(false);
  const [reviewFeedback, setReviewFeedback] = useState<{ ok: boolean; text: string } | null>(null);
  const [editingFacts, setEditingFacts] = useState(false);
  const topics = useMemo(() => buildKnowledgeTopics(diseaseTrees), [diseaseTrees]);
  const [deletingCase, setDeletingCase] = useState<UnderwritingCaseRecord | null>(null);

  useEffect(() => {
    if (initialSelectedCaseNo) {
      setSelectedCaseNo(initialSelectedCaseNo);
      onClearInitialCase?.();
    }
  }, [initialSelectedCaseNo, onClearInitialCase]);

  const filtered = useMemo(
    () => filterCases(cases, { query, conclusion, reviewStatus, transferOnly }),
    [cases, query, conclusion, reviewStatus, transferOnly]
  );

  const selectedCase = useMemo(
    () => cases.find((c) => c.caseNo === selectedCaseNo) || null,
    [cases, selectedCaseNo]
  );

  // 只在换案件、或结论真的变了时重填；发补资料清单不影响复核，正在写的意见要留着
  const reviewKey =
    selectedCase &&
    JSON.stringify([
      selectedCase.caseNo,
      selectedCase.updatedAt,
      selectedCase.reviewStatus,
      selectedCase.finalConclusion,
      selectedCase.autoConclusion,
    ]);
  useEffect(() => {
    if (!selectedCase) return;
    if (selectedCase.finalConclusion !== selectedCase.autoConclusion) setRevStatus('人工调整');
    else setRevStatus(selectedCase.reviewStatus === '待复核' ? '已确认' : selectedCase.reviewStatus);
    setRevConclusion(selectedCase.finalConclusion);
    setRevTerms(toReviewTermsInput(selectedCase));
    setRevName(selectedCase.reviewerName || '张核保员');
    setRevWorkOrder(
      selectedCase.workOrderNo && selectedCase.workOrderNo !== '-'
        ? selectedCase.workOrderNo
        : `WO-${selectedCase.caseNo.replace(/^UW-/, '')}`
    );
    setRevTransfer(selectedCase.transferToHuman);
    setRevNote(selectedCase.reviewNote || '');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [reviewKey]);

  // 仅在切换案件时清空提示并重载对话：保存复核会更新案件对象，若跟随其变化，成功提示会被立即清掉
  const selectedSessionId = selectedCase?.sessionId;
  useEffect(() => {
    setReviewFeedback(null);
    setEditingFacts(false);
    if (!selectedSessionId) return;

    setLoadingMsgs(true);
    repository
      .listMessages(selectedSessionId)
      .then(setSessionMessages)
      .catch(() => setSessionMessages([]))
      .finally(() => setLoadingMsgs(false));
  }, [selectedCaseNo, selectedSessionId]);

  // 只有「人工调整」可以偏离系统结论；改选其他状态即恢复系统原判
  const handleStatusChange = (status: string) => {
    setRevStatus(status);
    if (selectedCase && status !== '人工调整') {
      setRevConclusion(selectedCase.autoConclusion);
      setRevTerms(toReviewTermsInput(getAutoTerms(selectedCase)));
    }
  };

  const handleTermChange = (key: keyof ReviewTermsInput, value: string) => {
    setRevTerms((prev) => ({ ...prev, [key]: value }));
    setRevStatus('人工调整');
  };

  const handleSubmitReview = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedCase || selectedCase.id === null || selectedCase.id === undefined) return;

    let terms = getAutoTerms(selectedCase);
    if (revStatus === '人工调整') {
      const built = buildReviewedTerms(revConclusion, revTerms);
      if ('error' in built) {
        setReviewFeedback({ ok: false, text: built.error });
        return;
      }
      terms = built.terms;
    }

    setSavingReview(true);
    try {
      await onUpdateReview({
        caseId: selectedCase.id,
        reviewStatus: revStatus,
        finalConclusion: revStatus === '人工调整' ? revConclusion : selectedCase.autoConclusion,
        ...terms,
        reviewerName: revName.trim() || '张核保员',
        reviewNote: revNote.trim(),
        workOrderNo: revWorkOrder.trim() || '-',
        transferToHuman: revTransfer,
      });
      setReviewFeedback({
        ok: true,
        text: '已保存，台账与核保报告同步更新。',
      });
    } catch (err) {
      setReviewFeedback({
        ok: false,
        text: `保存失败：${err instanceof Error ? err.message : String(err)}`,
      });
    } finally {
      setSavingReview(false);
    }
  };

  return (
    <div className="rise">
      <div className="page-head">
        <div>
          <h1 className="t-title">核保结论管理</h1>
          <p className="mt-1.5 text-[var(--ink-2)]">
            共 {cases.length} 件留痕，当前筛出 {filtered.length} 件
          </p>
        </div>
      </div>

      <div className="mb-6 flex flex-wrap items-end gap-x-8 gap-y-3">
        <input
          type="text"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="搜编号、客户、产品或规则"
          aria-label="搜索案件"
          className="inp min-w-48 flex-1 !text-lede"
        />

        <SelectMenu
          value={conclusion}
          options={[
            { value: '全部', label: '全部核保结论' },
            ...CONCLUSIONS.map((c) => ({ value: c, label: c })),
          ]}
          onChange={setConclusion}
          aria-label="按核保结论筛选"
          className="!w-auto"
        />

        <SelectMenu
          value={reviewStatus}
          options={[
            { value: '全部', label: '全部复核状态' },
            { value: '待复核', label: '待复核' },
            { value: '已确认', label: '已确认' },
            { value: '人工调整', label: '人工调整' },
            { value: ASKING, label: ASKING },
            { value: ANSWERED, label: ANSWERED },
          ]}
          onChange={setReviewStatus}
          aria-label="按复核状态筛选"
          className="!w-auto"
        />

        <SelectMenu
          value={transferOnly}
          options={[
            { value: 'all', label: '全部转人工状态' },
            { value: 'yes', label: '仅需转人工' },
            { value: 'no', label: '无需转人工' },
          ]}
          onChange={(val) => setTransferOnly(val as 'all' | 'yes' | 'no')}
          aria-label="按转人工状态筛选"
          className="!w-auto"
        />
      </div>

      <div className="overflow-x-auto">
        <table className="tbl tbl-cases">
          <thead>
            <tr>
              <th>客户</th>
              <th>结论</th>
              <th className="hidden min-[1360px]:table-cell">条款</th>
              <th>产品</th>
              <th className="hidden min-[1360px]:table-cell">核保要素</th>
              <th>复核</th>
              <th>编号与时间</th>
              <th>
                <span className="sr-only">操作</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {filtered.length === 0 ? (
              <tr className="tbl-empty">
                <td colSpan={8}>
                  <p className="py-12 text-center text-[var(--ink-2)]">
                    {cases.length > 0
                      ? '没有符合条件的案件，换个条件试试'
                      : '还没有案件。在「预核保」里完成一次试算，案件会自动留痕到这里'}
                  </p>
                </td>
              </tr>
            ) : (
              filtered.map((c) => (
                <tr
                  key={c.caseNo}
                  className={selectedCaseNo === c.caseNo ? 'bg-[var(--wash)]' : undefined}
                >
                  <td className="whitespace-nowrap">
                    <div className="font-semibold">{c.customerName}</div>
                    {c.customerPhoneMasked !== '-' && (
                      <div className="text-note text-[var(--ink-2)]">{c.customerPhoneMasked}</div>
                    )}
                  </td>
                  <td className="whitespace-nowrap">
                    <ConclusionBadge conclusion={c.finalConclusion} />
                    {c.finalConclusion !== c.autoConclusion && (
                      <div className="text-note text-[var(--ink-2)]">
                        系统原判：{c.autoConclusion}
                      </div>
                    )}
                  </td>
                  <td className="hidden min-[1360px]:table-cell">
                    <div
                      className="line-clamp-2 min-w-[6rem] max-w-[8.5rem] text-note leading-[1.6]"
                      title={formatTermsLine(c)}
                    >
                      {formatTermsLine(c) || '-'}
                    </div>
                  </td>
                  <td className="whitespace-nowrap">
                    <div>{c.productName}</div>
                    <div className="text-note text-[var(--ink-2)]">{c.productCode}</div>
                  </td>
                  <td className="hidden min-[1360px]:table-cell">
                    <div
                      className="line-clamp-2 min-w-[7rem] max-w-[9rem] text-note leading-[1.6]"
                      title={c.factsSummary}
                    >
                      {c.factsSummary}
                    </div>
                  </td>
                  <td className="whitespace-nowrap">
                    <div className="flex items-center gap-2">
                      <span
                        aria-hidden="true"
                        className={c.reviewStatus === '待复核' ? 'dot' : 'dot dot-on'}
                      />
                      {c.reviewStatus}
                    </div>
                    {(openExchange(c) || awaitingReview(c) || c.transferToHuman) && (
                      <div className="pl-4.5 text-note text-[var(--ink-2)]">
                        {openExchange(c) ? ASKING : awaitingReview(c) ? ANSWERED : '建议转人工'}
                      </div>
                    )}
                  </td>
                  <td className="whitespace-nowrap">
                    <div>{c.caseNo}</div>
                    <div className="text-note text-[var(--ink-2)]">{c.createdAt}</div>
                  </td>
                  <td>
                    <div className="flex flex-col items-end gap-y-1.5 min-[1360px]:flex-row min-[1360px]:gap-x-5">
                      <button type="button" onClick={() => setSelectedCaseNo(c.caseNo)} className="link">
                        复核详情
                      </button>
                      <button type="button" onClick={() => setReportCase(c)} className="link">
                        导出PDF
                      </button>
                      {c.id !== null && c.id !== undefined && (
                        <button
                          type="button"
                          onClick={() => setDeletingCase(c)}
                          className="link text-alarm"
                        >
                          删除
                        </button>
                      )}
                    </div>
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>

      {selectedCase && (
        <Drawer
          width={900}
          label="案件复核"
          title={`${selectedCase.customerName}，${selectedCase.finalConclusion}`}
          note={
            <>
              {selectedCase.productName}，编号 {selectedCase.caseNo}，创建于 {selectedCase.createdAt}
              <br />
              会话 {selectedCase.sessionId}
            </>
          }
          actions={
            <button type="button" onClick={() => setReportCase(selectedCase)} className="btn btn-sm">
              预览与导出报告
            </button>
          }
          onClose={() => setSelectedCaseNo(null)}
        >
          <div className="drawer-body">
            <section>
              <div className="flex flex-wrap items-baseline justify-between gap-x-6 gap-y-1">
                <h3 className="t-section">客户信息</h3>
                {!editingFacts && (
                  <button type="button" onClick={() => setEditingFacts(true)} className="link">
                    修改并重新核保
                  </button>
                )}
              </div>
              {editingFacts ? (
                <CaseFactsEditor
                  key={selectedCase.updatedAt}
                  record={selectedCase}
                  topics={topics}
                  rules={rules}
                  diseaseTrees={diseaseTrees}
                  reviewerName={revName}
                  onCancel={() => setEditingFacts(false)}
                  onSave={async (facts, by, reason) => {
                    await onReviseCase(selectedCase, facts, by, reason);
                    setEditingFacts(false);
                    setReviewFeedback({ ok: true, text: '已按新信息重新核保，请再复核一次。' });
                  }}
                />
              ) : (
                <p className="mt-4 text-body leading-[1.8]">{selectedCase.factsSummary}</p>
              )}
              {(selectedCase.audit?.revisions?.length ?? 0) > 0 && (
                <details className="lore-more mt-5">
                  <summary>改过 {selectedCase.audit!.revisions!.length} 次</summary>
                  <ol className="mt-2 divide-y divide-[var(--line)] border-y border-[var(--line)]">
                    {selectedCase.audit!.revisions!.map((r) => (
                      <li key={r.at} className="py-3">
                        <p>
                          {r.changes.map((c) => `${c.label} ${c.before} → ${c.after}`).join('；') || '没有改动信息，按现行规则重新核保'}
                        </p>
                        <p className="text-note text-[var(--ink-2)]">
                          {r.at}，{r.by}，原因：{r.reason}。结论：{r.conclusionBefore} → {r.conclusionAfter}
                        </p>
                      </li>
                    ))}
                  </ol>
                </details>
              )}
            </section>

            <section className="mt-12 border-t border-[var(--line)] pt-10">
              <h3 className="t-section">系统怎么判的</h3>

              <dl className="mt-6 grid grid-cols-3 gap-x-8">
                <div>
                  <dt className="text-note text-[var(--ink-2)]">加费</dt>
                  <dd className="text-lede font-semibold">
                    {getAutoTerms(selectedCase).extraRateInfo}
                  </dd>
                </div>
                <div>
                  <dt className="text-note text-[var(--ink-2)]">除外</dt>
                  <dd className="text-lede font-semibold">
                    {getAutoTerms(selectedCase).exclusionParts}
                  </dd>
                </div>
                <div>
                  <dt className="text-note text-[var(--ink-2)]">延期</dt>
                  <dd className="text-lede font-semibold">
                    {getAutoTerms(selectedCase).deferMonthsInfo}
                  </dd>
                </div>
              </dl>

              {selectedCase.matchedRules.length > 0 && (
                <ul className="mt-6 divide-y divide-[var(--line)] border-y border-[var(--line)]">
                  {selectedCase.matchedRules.map((hit) => (
                    <li key={`${hit.ruleCode}-${hit.ruleName}`} className="py-4">
                      <div className="flex flex-wrap items-center justify-between gap-x-4">
                        <span className="font-semibold">{hit.ruleName}</span>
                        <ConclusionBadge conclusion={hit.conclusion} />
                      </div>
                      <p>{hit.description}</p>
                      <p className="text-note text-[var(--ink-2)]">
                        {hit.ruleCode}，命中要素：{formatHitEvidence(hit)}
                      </p>
                    </li>
                  ))}
                </ul>
              )}

              {selectedCase.audit ? (
                <>
                  {selectedCase.audit.transferItems.length > 0 && (
                    <div className="note mt-5">
                      <div>
                        <p className="font-semibold">转人工原因</p>
                        <ul className="list-disc pl-5">
                          {selectedCase.audit.transferItems.map((t) => (
                            <li key={t.text}>{t.text}</li>
                          ))}
                        </ul>
                      </div>
                    </div>
                  )}
                  {selectedCase.audit.missingItems.length > 0 && (
                    <p className="note mt-3">还缺：{selectedCase.audit.missingItems.join('；')}</p>
                  )}
                </>
              ) : (
                selectedCase.unmatchedAnomalies.length > 0 && (
                  <p className="note mt-5">
                    规则库没有收录：{selectedCase.unmatchedAnomalies.join('、')}
                  </p>
                )
              )}
            </section>

            <CaseExchangePanel
              key={selectedCase.caseNo}
              record={selectedCase}
              rules={rules}
              diseaseTrees={diseaseTrees}
              reviewerName={revName}
              onAsk={(ask) => onAskCustomer(selectedCase, ask)}
              onWithdraw={() => onWithdrawAsk(selectedCase)}
            />

            {feedback[selectedCase.caseNo] && (
              <section className="mt-12 border-t border-[var(--line)] pt-10">
                <h3 className="t-section">客户评价</h3>
                <p className="mt-4 flex flex-wrap items-center gap-x-3">
                  <Stars score={feedback[selectedCase.caseNo].score} />
                  <span>{[SCORE_LABELS[feedback[selectedCase.caseNo].score - 1], ...feedback[selectedCase.caseNo].tags].join('、')}</span>
                </p>
                {feedback[selectedCase.caseNo].text && (
                  <p className="mt-1 [overflow-wrap:anywhere]">{feedback[selectedCase.caseNo].text}</p>
                )}
              </section>
            )}

            <section className="mt-12 border-t border-[var(--line)] pt-10">
              {/* 人工复核表单（金融合规必留人工裁决环节） */}
              <form id="case-review-form" onSubmit={handleSubmitReview}>
                <h3 className="t-section">你的复核意见</h3>

                <fieldset className="mt-5 min-w-0">
                  <legend className="text-note text-[var(--ink-2)]">复核状态</legend>
                  <div className="mt-2 grid grid-cols-3 gap-6">
                    {REVIEW_OPTIONS.map(({ value, hint }) => (
                      <label key={value} className="flex items-start gap-3">
                        <input
                          type="radio"
                          name="reviewStatus"
                          className="tick mt-1"
                          checked={revStatus === value}
                          onChange={() => handleStatusChange(value)}
                        />
                        <span>
                          <span className="block text-item font-semibold leading-[1.6]">
                            {value}
                          </span>
                          <span className="block text-note leading-[1.5] text-[var(--ink-2)]">
                            {hint}
                          </span>
                        </span>
                      </label>
                    ))}
                  </div>
                </fieldset>

                <div className="mt-8 grid grid-cols-2 gap-x-8 gap-y-6">
                  <label className="box">
                    <span>最终核保结论</span>
                    <SelectMenu
                      value={revConclusion}
                      options={CONCLUSIONS.map((c) => ({ value: c, label: c }))}
                      onChange={(nextVal) => {
                        setRevConclusion(nextVal);
                        if (nextVal !== selectedCase.autoConclusion) {
                          setRevStatus('人工调整');
                        }
                      }}
                      aria-label="最终核保结论"
                    />
                  </label>

                  {TERM_INPUTS.map(({ key, label, placeholder, numeric }) => {
                    const requirement = REVIEW_TERM_FIELDS[revConclusion]?.[key];
                    if (!requirement) return null;
                    return (
                      <label key={key} className="box">
                        <span>
                          {label}
                          {requirement === 'required' ? ' *' : '（可选）'}
                        </span>
                        <input
                          type={numeric ? 'number' : 'text'}
                          step="any"
                          value={revTerms[key]}
                          onChange={(e) => handleTermChange(key, e.target.value)}
                          placeholder={placeholder}
                          className="inp"
                        />
                      </label>
                    );
                  })}

                  <label className="box">
                    <span>核保员姓名</span>
                    <input
                      type="text"
                      value={revName}
                      onChange={(e) => setRevName(e.target.value)}
                      className="inp"
                    />
                  </label>
                  <label className="box">
                    <span>工单号（同步写入报告）</span>
                    <input
                      type="text"
                      value={revWorkOrder}
                      onChange={(e) => setRevWorkOrder(e.target.value)}
                      placeholder="WO-20261210-01"
                      className="inp"
                    />
                  </label>
                </div>

                {revStatus === '人工调整' && (
                  <p className="mt-5 text-[var(--ink-2)]">
                    系统原判：{describeAutoOutcome(selectedCase)}。保存后报告以上方填写的结论和条款为准。
                  </p>
                )}

                <label className="mt-6 flex w-fit items-center gap-3 text-item">
                  <input
                    type="checkbox"
                    className="tick"
                    checked={revTransfer}
                    onChange={(e) => setRevTransfer(e.target.checked)}
                  />
                  需要人工核保跟进
                </label>

                <label className="box mt-6">
                  <span>复核意见</span>
                  <textarea
                    rows={3}
                    value={revNote}
                    onChange={(e) => setRevNote(e.target.value)}
                    placeholder="填写核对病历、体检单后的最终意见，或需要补充的材料"
                    className="inp"
                  />
                </label>
              </form>
            </section>

            <section className="mt-12 border-t border-[var(--line)] pt-10">
              <div className="flex flex-wrap items-baseline gap-x-4">
                <h3 className="t-section">当时的对话</h3>
                <span className="text-[var(--ink-2)]">共 {sessionMessages.length} 条</span>
              </div>
              {loadingMsgs ? (
                <p className="mt-5 text-[var(--ink-2)]">正在加载对话记录</p>
              ) : sessionMessages.length === 0 ? (
                <p className="mt-5 text-[var(--ink-2)]">没有找到这次会话的消息记录</p>
              ) : (
                <ol className="mt-5 space-y-5">
                  {sessionMessages.map((m) => (
                    <li key={m.id} className="grid grid-cols-[calc(110*var(--u))_minmax(0,1fr)] gap-x-6">
                      <div className="text-note leading-[1.7] text-[var(--ink-2)]">
                        <div>{m.role === 'user' ? '客户' : '助手'}</div>
                        <div>{m.createdAt}</div>
                      </div>
                      <div
                        className={`whitespace-pre-wrap text-body leading-[1.8] ${
                          m.role === 'user' ? 'font-semibold' : ''
                        }`}
                      >
                        {m.content.replace(/\*\*/g, '')}
                      </div>
                    </li>
                  ))}
                </ol>
              )}
            </section>
          </div>
          <div className="drawer-foot">
            {reviewFeedback ? (
              <p className="note min-w-0" data-ok={reviewFeedback.ok} role="status">
                {reviewFeedback.text}
              </p>
            ) : (
              <span className="text-note text-[var(--ink-2)]">
                保存后同步更新台账与核保报告
              </span>
            )}
            <button
              type="submit"
              form="case-review-form"
              disabled={savingReview}
              className="btn btn-solid shrink-0"
            >
              {savingReview ? '正在保存…' : '保存复核结果'}
            </button>
          </div>
        </Drawer>
      )}

      {reportCase && (
        <UnderwritingReportModal
          key={reportCase.caseNo}
          open={true}
          record={reportCase}
          onClose={() => setReportCase(null)}
        />
      )}

      <ConfirmDialog
        open={Boolean(deletingCase)}
        title="删除核保记录"
        description={
          deletingCase
            ? `确认删除核保记录 ${deletingCase.caseNo}（${deletingCase.customerName}，${deletingCase.productName}）吗？此操作无法撤销。`
            : ''
        }
        confirmText="确认删除"
        danger
        onConfirm={async () => {
          if (!deletingCase || deletingCase.id === null || deletingCase.id === undefined) return;
          const target = deletingCase;
          setDeletingCase(null);
          await onDeleteCase(target.id!);
          if (selectedCaseNo === target.caseNo) setSelectedCaseNo(null);
        }}
        onCancel={() => setDeletingCase(null)}
      />
    </div>
  );
}
