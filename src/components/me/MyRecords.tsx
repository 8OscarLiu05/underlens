import { useEffect, useMemo, useState } from 'react';
import { awaitingReview, openExchange } from '@/core/caseExchange';
import { listOpenConsults } from '@/core/consultSessions';
import type { FamilyMember } from '@/core/family';
import { formatTermsLine } from '@/core/policyTerms';
import { decisionFromRecord, groupRecords } from '@/core/recordHistory';
import { formatFactsSummary } from '@/core/reportContract';
import type {
  CustomerFacts,
  DiseaseTreeRecord,
  MessageRecord,
  ProductRecord,
  RuleRecord,
  SalesCardConfig,
  SessionRecord,
  UnderwritingCaseRecord,
} from '@/core/types';
import { repository } from '@/services/repository';
import { FamilySaver } from '../client/FamilySaver';
import { MessageBody } from '../client/MessageBody';
import { ConclusionBadge } from '../ConclusionBadge';
import { ConsultationExportModal } from '../ConsultationExportModal';
import { ConfirmDialog } from '../ui/ConfirmDialog';
import { Drawer } from '../ui/Drawer';

export interface MyRecordsProps {
  cases: UnderwritingCaseRecord[];
  products: ProductRecord[];
  rules: RuleRecord[];
  diseaseTrees: DiseaseTreeRecord[];
  salesCard: SalesCardConfig;
  onSaveSalesCard: (card: SalesCardConfig) => Promise<void>;
  /** 接着这次咨询改信息，再算一次 */
  onEditAgain: (record: UnderwritingCaseRecord) => void;
  /** 带着这次的信息去挑别的产品 */
  onSwitchProduct: (record: UnderwritingCaseRecord) => void;
  /** 没聊完的接着聊 */
  onContinue: (session: SessionRecord) => void;
  /** 连同对话、已填信息和这次咨询的核保记录一起删 */
  onDeleteConsult: (sessionId: string) => Promise<void>;
  onStart: () => void;
  family: FamilyMember[];
  onSaveMember: (relation: string, facts: CustomerFacts) => Promise<void>;
}

/** 指向某一次咨询；count 是它有几条核保记录 */
interface ConsultRef {
  sessionId: string;
  title: string;
  count: number;
}

function reviewText(record: UnderwritingCaseRecord): string {
  if (openExchange(record)) return '核保员在等您补资料';
  if (awaitingReview(record)) return '您已补充资料，等核保员复核';
  if (record.reviewStatus === '已确认') return '核保员已确认';
  if (record.reviewStatus === '人工调整') return `核保员调整过，系统原来给的是${record.autoConclusion}`;
  if (record.audit?.revisions?.length) return '核保员修改过资料，还没复核';
  return '核保员还没复核';
}

/** 一次咨询的完整对话，只看不改 */
function TranscriptDrawer({ target, onClose }: { target: ConsultRef; onClose: () => void }) {
  const [messages, setMessages] = useState<MessageRecord[] | null>(null);
  useEffect(() => {
    let gone = false;
    void repository.listMessages(target.sessionId).then((list) => {
      if (!gone) setMessages(list);
    });
    return () => {
      gone = true;
    };
  }, [target.sessionId]);
  return (
    <Drawer label="对话内容" width={680} title={target.title} note="当时的对话。手机号已遮住。" onClose={onClose}>
      <div className="drawer-body">
        {messages === null ? (
          <p className="text-[var(--ink-2)]">正在打开…</p>
        ) : messages.length === 0 ? (
          <p className="text-[var(--ink-2)]">这次咨询没有留下对话。</p>
        ) : (
          <ol className="flex flex-col gap-6">
            {messages.map((m) => (
              <li key={m.id} className={m.role === 'user' ? 'font-semibold' : undefined}>
                <p className="text-fine font-normal text-[var(--ink-2)]">
                  {m.role === 'user' ? '您' : 'AI 助手'}，{m.createdAt.slice(5, 16)}
                </p>
                <MessageBody content={m.content} current={false} />
              </li>
            ))}
          </ol>
        )}
      </div>
    </Drawer>
  );
}

/** 咨询记录：没聊完的可以接着聊；算过的每一次都留着，并写明改了什么 */
export function MyRecords({
  cases,
  products,
  rules,
  diseaseTrees,
  salesCard,
  onSaveSalesCard,
  onEditAgain,
  onSwitchProduct,
  onContinue,
  onDeleteConsult,
  onStart,
  family,
  onSaveMember,
}: MyRecordsProps) {
  const groups = useMemo(() => groupRecords(cases), [cases]);
  const [sessions, setSessions] = useState<SessionRecord[]>([]);
  useEffect(() => void repository.listSessions().then(setSessions), []);
  const open = useMemo(() => listOpenConsults(sessions, cases), [sessions, cases]);
  const [reading, setReading] = useState<ConsultRef | null>(null);
  const [deleting, setDeleting] = useState<ConsultRef | null>(null);
  const [exporting, setExporting] = useState<UnderwritingCaseRecord | null>(null);
  const exportProduct = exporting && products.find((p) => p.code === exporting.productCode);
  const exportDecision = useMemo(
    () => exporting && decisionFromRecord(exporting, rules, diseaseTrees),
    [exporting, rules, diseaseTrees]
  );
  const available = (code: string) => products.some((p) => p.code === code);

  const moreLinks = (ref: ConsultRef) => (
    <>
      <button type="button" className="link text-note" onClick={() => setReading(ref)}>
        看对话
      </button>
      <button type="button" className="link text-note" onClick={() => setDeleting(ref)}>
        删除
      </button>
    </>
  );

  return (
    <>
      <p className="max-w-[42em] text-[var(--ink-2)]">
        {groups.length + open.length > 0
          ? `${[cases.length > 0 && `算过 ${cases.length} 次`, open.length > 0 && `有 ${open.length} 次没聊完`].filter(Boolean).join('，')}，都存在这台设备上。想改信息，或者换一款产品，随时可以再算，旧的不会被覆盖。`
          : '聊过、算过的每一次都会留在这里，可以接着聊，也可以改信息、换产品再算。'}
      </p>

      {groups.length + open.length === 0 && (
        <button type="button" className="btn btn-solid mt-7" onClick={onStart}>
          去算第一次
        </button>
      )}

      {open.length > 0 && (
        <section className="record-group">
          <h2 className="t-section">没聊完的</h2>
          <ul className="mt-3 border-t-2 border-ink">
            {open.map((s) => (
              <li key={s.id} className="open-row">
                <div className="min-w-0">
                  <p className="font-semibold">{s.productName}</p>
                  <p className="text-note text-[var(--ink-2)]">
                    {s.updatedAt.slice(0, 16)}，聊了 {s.turnCount} 轮
                  </p>
                </div>
                <p className="min-w-0 text-note leading-[1.7] text-[var(--ink-2)]">已记下：{formatFactsSummary(s.facts)}</p>
                <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
                  {available(s.productCode) ? (
                    <button type="button" className="btn btn-sm btn-solid" onClick={() => onContinue(s)}>
                      接着聊
                    </button>
                  ) : (
                    <span className="text-note text-[var(--ink-2)]">产品已下架</span>
                  )}
                  {moreLinks({ sessionId: s.id, title: s.productName, count: 0 })}
                </div>
              </li>
            ))}
          </ul>
        </section>
      )}

      {groups.map((group) => {
        const latest = group.attempts[0];
        const onSale = available(group.productCode);
        return (
          <section key={group.sessionId} className="record-group">
            <div className="flex flex-wrap items-baseline gap-x-4 gap-y-1">
              <h2 className="t-section">{group.productName}</h2>
              <span className="text-note text-[var(--ink-2)]">
                {group.customerName}，算过 {group.attempts.length} 次
              </span>
            </div>
            <ol className="mt-3 border-t-2 border-ink">
              {group.attempts.map(({ record, round, changes }) => (
                <li key={record.caseNo} className="attempt-row">
                  <div>
                    <p className="font-semibold">第 {round} 次</p>
                    <p className="text-note text-[var(--ink-2)]">{record.createdAt.slice(0, 16)}</p>
                  </div>
                  <div className="min-w-0">
                    <ConclusionBadge conclusion={record.finalConclusion} />
                    {formatTermsLine(record) && <p className="text-note">{formatTermsLine(record)}</p>}
                    <p className="text-note text-[var(--ink-2)]">{reviewText(record)}</p>
                  </div>
                  <div className="min-w-0 text-note leading-[1.7]">
                    {changes.length > 0 ? (
                      <>
                        <p className="text-[var(--ink-2)]">比上一次改了</p>
                        {changes.map((c) => (
                          <p key={c.label}>
                            {c.label}：{c.before} → {c.after}
                          </p>
                        ))}
                      </>
                    ) : (
                      <p className="text-[var(--ink-2)]">{round === 1 ? record.factsSummary : '信息没有变'}</p>
                    )}
                  </div>
                  <button type="button" className="link text-note" disabled={!onSale} onClick={() => setExporting(record)}>
                    看意见书
                  </button>
                </li>
              ))}
            </ol>
            <div className="mt-4 flex flex-wrap items-center gap-x-4 gap-y-2.5">
              <button type="button" className="btn btn-sm btn-solid" disabled={!onSale} onClick={() => onEditAgain(latest.record)}>
                改信息再算一次
              </button>
              <button type="button" className="btn btn-sm" onClick={() => onSwitchProduct(latest.record)}>
                带着信息换产品
              </button>
              {moreLinks({ sessionId: group.sessionId, title: group.productName, count: group.attempts.length })}
              <FamilySaver facts={latest.record.facts} family={family} onSave={onSaveMember} />
              {!onSale && <span className="text-note text-[var(--ink-2)]">这款产品已经下架，可以换一款再算。</span>}
            </div>
          </section>
        );
      })}

      {reading && <TranscriptDrawer target={reading} onClose={() => setReading(null)} />}

      <ConfirmDialog
        open={deleting !== null}
        danger
        title="删除这次咨询"
        description={`《${deleting?.title}》的对话和填过的信息会删掉${
          deleting?.count ? `，${deleting.count} 条核保记录也一起删，核保工作台里就看不到了` : ''
        }。删了找不回来。`}
        confirmText="删除"
        onCancel={() => setDeleting(null)}
        onConfirm={async () => {
          const { sessionId } = deleting!;
          await onDeleteConsult(sessionId);
          setSessions((prev) => prev.filter((s) => s.id !== sessionId));
          setDeleting(null);
        }}
      />

      {exporting && exportProduct && exportDecision && (
        <ConsultationExportModal
          open
          onClose={() => setExporting(null)}
          caseNo={exporting.caseNo}
          createdAt={exporting.createdAt}
          product={exportProduct}
          facts={exporting.facts}
          decision={exportDecision}
          salesCard={salesCard}
          onSaveSalesCard={onSaveSalesCard}
        />
      )}
    </>
  );
}
