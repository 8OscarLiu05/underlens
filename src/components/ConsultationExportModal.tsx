import { useEffect, useState } from 'react';
import { buildConsultDocument, consultDocumentToText } from '@/core/consultDocument';
import { renderFormHtml } from '@/core/formDocument';
import type {
  CustomerFacts,
  ProductRecord,
  SalesCardConfig,
  UnderwritingDecision,
} from '@/core/types';
import { getConclusionPlate, getProductPlate } from './plate/palettes';
import { FormSheet } from './ui/FormSheet';
import { PaperActions } from './ui/PaperActions';
import { PaperDesk } from './ui/PaperDesk';

interface ConsultationExportModalProps {
  open: boolean;
  onClose: () => void;
  /** 已入台账的编号与时间，写进意见书抬头 */
  caseNo: string;
  createdAt: string;
  product: ProductRecord;
  facts: CustomerFacts;
  decision: UnderwritingDecision;
  salesCard: SalesCardConfig;
  onSaveSalesCard: (card: SalesCardConfig) => Promise<void>;
}

export function ConsultationExportModal({
  open,
  onClose,
  caseNo,
  createdAt,
  product,
  facts,
  decision,
  salesCard,
  onSaveSalesCard,
}: ConsultationExportModalProps) {
  const [includeConclusion, setIncludeConclusion] = useState(true);
  const [includePopCards, setIncludePopCards] = useState(true);
  const [includeDocList, setIncludeDocList] = useState(true);
  const [includeSalesCard, setIncludeSalesCard] = useState(true);
  const [cardDraft, setCardDraft] = useState<SalesCardConfig>(salesCard);
  const [editingCard, setEditingCard] = useState(false);
  const [cardSaved, setCardSaved] = useState(false);

  useEffect(() => {
    if (open) setCardDraft(salesCard);
  }, [open, salesCard]);

  if (!open) return null;

  // 不展示结论时，底色也不能泄露结论，改用产品自己的颜色
  const { palette } = includeConclusion ? getConclusionPlate(decision.finalConclusion) : getProductPlate(product);
  const doc = buildConsultDocument({
    caseNo,
    createdAt,
    product,
    facts,
    decision,
    include: {
      conclusion: includeConclusion,
      science: includePopCards,
      docs: includeDocList,
      salesCard: includeSalesCard,
    },
    salesCard: cardDraft,
  });

  const options = [
    { label: '参考结论与依据', checked: includeConclusion, onChange: setIncludeConclusion },
    {
      label: `医学科普（${decision.popCards.length} 篇）`,
      checked: includePopCards,
      onChange: setIncludePopCards,
      empty: decision.popCards.length === 0,
    },
    {
      label: '要准备的资料',
      checked: includeDocList,
      onChange: setIncludeDocList,
      empty: decision.requiredDocsSummary.length === 0,
    },
    { label: '附上我的名片', checked: includeSalesCard, onChange: setIncludeSalesCard },
  ].filter((opt) => !opt.empty); // 客户没有疾病时没有科普和资料可附，不摆空选项

  const cardFields: Array<{ key: keyof SalesCardConfig; label: string }> = [
    { key: 'name', label: '姓名' },
    { key: 'title', label: '头衔' },
    { key: 'company', label: '机构' },
    { key: 'phone', label: '电话' },
    { key: 'wechat', label: '微信' },
  ];

  return (
    <PaperDesk
      ground={palette.ground}
      title="咨询意见书"
      note="勾上想给客户看的，成稿会跟着变。"
      closeText="回到结论"
      onClose={onClose}
      controls={
        <>
          <div className="mt-6 flex-1 min-h-0 overflow-y-auto pr-2">
            <div className="flex flex-col gap-3.5">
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

            <div className="mt-5 flex items-center gap-4">
              <button
                type="button"
                aria-expanded={editingCard}
                onClick={() => setEditingCard((v) => !v)}
                className="link"
              >
                {editingCard ? '收起名片' : '改名片上的信息'}
              </button>
              {cardSaved && (
                <span role="status" className="text-fine text-pine">
                  已存为默认
                </span>
              )}
            </div>
            {editingCard && (
              <div className="rise mt-2 pb-2">
                {cardFields.map((field) => (
                  <label key={field.key} className="ln">
                    <span>{field.label}</span>
                    <input
                      type="text"
                      value={cardDraft[field.key]}
                      onChange={(e) => setCardDraft({ ...cardDraft, [field.key]: e.target.value })}
                      className="!text-item"
                    />
                  </label>
                ))}
                <button
                  type="button"
                  onClick={async () => {
                    await onSaveSalesCard(cardDraft);
                    setEditingCard(false);
                    setCardSaved(true);
                    setTimeout(() => setCardSaved(false), 2400);
                  }}
                  className="btn btn-sm mt-4"
                >
                  存为默认名片
                </button>
              </div>
            )}
          </div>

          <div className="mt-4 flex shrink-0 flex-col items-start gap-2.5 border-t border-[var(--line)] pt-5">
            <PaperActions
              printLabel="打印或存为 PDF"
              text={consultDocumentToText(doc)}
              file={{
                label: '下载网页版',
                name: `预核保咨询意见书-${product.code}-${caseNo}.html`,
                render: () => renderFormHtml(doc, `${product.name}-预核保咨询意见书`),
              }}
            />
          </div>
        </>
      }
    >
      <FormSheet doc={doc} />
    </PaperDesk>
  );
}
