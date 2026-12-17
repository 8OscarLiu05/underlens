import { useEffect, useRef, useState } from 'react';
import { customerRuleDescription, customerRuleTitle, explainDecisionForCustomer } from '@/core/customerExplain';
import { formatFactsSummary } from '@/core/reportContract';
import type {
  CustomerFacts,
  ProductRecord,
  SalesCardConfig,
  UnderwritingDecision,
} from '@/core/types';
import { getConclusionPlate, getProductPlate } from './plate/palettes';
import { Plate } from './plate/Plate';
import { PaperDesk } from './ui/PaperDesk';

interface ConsultationExportModalProps {
  open: boolean;
  onClose: () => void;
  product: ProductRecord;
  facts: CustomerFacts;
  decision: UnderwritingDecision;
  salesCard: SalesCardConfig;
  onSaveSalesCard: (card: SalesCardConfig) => Promise<void>;
}

export function ConsultationExportModal({
  open,
  onClose,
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
  const [copied, setCopied] = useState(false);
  const sheetRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    if (open) setCardDraft(salesCard);
  }, [open, salesCard]);

  if (!open) return null;

  // 不展示结论时，抬头的图也不能泄露结论，改用产品自己的字
  const plate = includeConclusion
    ? getConclusionPlate(decision.finalConclusion)
    : getProductPlate(product);
  const { palette } = plate;
  const { reviewReasons } = explainDecisionForCustomer(decision);

  const buildShareText = (): string => {
    const lines: string[] = [
      `【核镜 UnderLens · 预核保参考咨询单】`,
      `咨询产品：${product.name}（${product.code} / ${product.productType}）`,
      `核保要素：${formatFactsSummary(facts)}`,
    ];

    if (includeConclusion) {
      lines.push(
        '',
        `一、预核保参考结论：${decision.finalConclusion}${decision.transferToHuman ? '（建议转人工复核）' : ''}`
      );
      if (decision.extraRateInfo !== '-') lines.push(`· 加费信息：${decision.extraRateInfo}`);
      if (decision.exclusionPartsText !== '-') lines.push(`· 除外部位：${decision.exclusionPartsText}`);
      if (decision.deferMonthsInfo !== '-') lines.push(`· 延期月数：${decision.deferMonthsInfo}`);
      if (decision.matchedRules.length > 0) {
        lines.push('· 主要依据：');
        for (const r of decision.matchedRules) {
          lines.push(`  - ${customerRuleTitle(r)}：${customerRuleDescription(r)}`);
        }
      }
      if (reviewReasons.length > 0) {
        lines.push(`· 需要核保员确认：${reviewReasons.join('；')}`);
      }
    }

    if (includePopCards && decision.popCards.length > 0) {
      lines.push('', '二、相关健康异常医学科普');
      for (const c of decision.popCards) {
        lines.push(`· ${c.diseaseName}：${c.summary}`);
        lines.push(`  出处：${c.authoritySource}（${c.authorityUrl || '无网址'}，更新 ${c.updatedAt}）`);
      }
    }

    if (includeDocList && decision.requiredDocsSummary.length > 0) {
      lines.push('', '三、正式投保建议准备资料清单');
      for (const item of decision.requiredDocsSummary) {
        lines.push(`· ${item.disease}：${item.docs.join('；')}`);
        if (item.missingImpact) lines.push(`  缺失影响：${item.missingImpact}`);
      }
    }

    lines.push('', `免责声明：${decision.disclaimer}`);

    if (includeSalesCard) {
      lines.push(
        '',
        '——— 专属服务顾问 ———',
        `${cardDraft.name} · ${cardDraft.title}（${cardDraft.company}）`,
        `电话：${cardDraft.phone} | 微信：${cardDraft.wechat}`,
        cardDraft.slogan
      );
    }

    return lines.join('\n');
  };

  const handleCopyText = async () => {
    await navigator.clipboard.writeText(buildShareText());
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  const handleDownloadHtml = () => {
    const plateImage = sheetRef.current?.querySelector('canvas')?.toDataURL('image/png');
    const htmlContent = `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><title>${product.name}-预核保咨询单</title><style>body{font-family:"Noto Sans SC","Microsoft YaHei UI",sans-serif;max-width:720px;margin:56px auto;color:#221a20;line-height:1.75;padding:0 28px;font-size:15px}header{display:flex;justify-content:space-between;align-items:flex-start;gap:32px;border-bottom:2px solid #221a20;padding-bottom:28px;margin-bottom:24px}h1,h2{font-family:"Noto Serif SC","Source Han Serif SC","SimSun",serif;font-weight:900}h1{font-size:34px;line-height:1.2;margin:20px 0 0}h2{font-size:22px;margin:40px 0 12px}header img{width:168px;height:168px;flex-shrink:0}.box{border-bottom:1px solid #d5d2d1;padding:4px 0 14px;margin:0 0 14px}.card{background:${palette.ground};padding:22px 26px;margin-top:40px}.muted{color:#665f63;font-size:13px}</style></head><body><header><div><strong>核镜 UnderLens</strong><h1>预核保参考咨询单</h1></div>${plateImage ? `<img src="${plateImage}" alt="点阵图，图里是「${plate.glyph}」字">` : ''}</header><p><strong>咨询产品：</strong>${product.name}（${product.code} / ${product.productType}）<br><strong>核保要素：</strong>${formatFactsSummary(facts)}</p>${
      includeConclusion
        ? `<h2>预核保参考结论</h2><div class="box"><p><strong>结论：</strong>${decision.finalConclusion}${decision.transferToHuman ? '（建议转人工核保）' : ''}</p><p>加费：${decision.extraRateInfo} ｜ 除外：${decision.exclusionPartsText} ｜ 延期：${decision.deferMonthsInfo}</p><ul>${decision.matchedRules.map((r) => `<li><strong>${customerRuleTitle(r)}</strong>：${customerRuleDescription(r)}</li>`).join('')}</ul>${reviewReasons.length > 0 ? `<p>需要核保员确认：${reviewReasons.join('；')}</p>` : ''}</div>`
        : ''
    }${
      includePopCards && decision.popCards.length > 0
        ? `<h2>医学科普说明</h2>${decision.popCards.map((c) => `<div class="box"><strong>${c.diseaseName}</strong><p>${c.summary}</p><div class="muted">来源：${c.authoritySource}（${c.authorityUrl}，更新 ${c.updatedAt}）</div></div>`).join('')}`
        : ''
    }${
      includeDocList && decision.requiredDocsSummary.length > 0
        ? `<h2>正式投保建议准备资料</h2>${decision.requiredDocsSummary.map((d) => `<div class="box"><strong>${d.disease}</strong><ul>${d.docs.map((x) => `<li>${x}</li>`).join('')}</ul><div class="muted">缺失影响：${d.missingImpact}</div></div>`).join('')}`
        : ''
    }<p class="muted">免责声明：${decision.disclaimer}</p>${
      includeSalesCard
        ? `<div class="card"><strong>${cardDraft.name}</strong> · ${cardDraft.title}（${cardDraft.company}）<br>电话：${cardDraft.phone} ｜ 微信：${cardDraft.wechat}<br><span class="muted">${cardDraft.slogan}</span></div>`
        : ''
    }</body></html>`;
    const blob = new Blob([htmlContent], { type: 'text/html;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `UnderLens-预核保咨询单-${product.code}.html`;
    a.click();
    URL.revokeObjectURL(url);
  };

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
      title="咨询单"
      note="勾上想给客户看的，右边就是成稿。"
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
            <button type="button" onClick={() => window.print()} className="btn btn-solid">
              打印或存为 PDF
            </button>
            <button type="button" onClick={handleCopyText} className="btn" aria-live="polite">
              {copied ? '已复制，去粘贴吧' : '复制文字版'}
            </button>
            <button type="button" onClick={handleDownloadHtml} className="btn">
              下载图文版
            </button>
          </div>
        </>
      }
    >
      <article
        ref={sheetRef}
        className="print-report-sheet paper mx-auto max-w-[calc(794*var(--u))] px-[clamp(28px,4vw,64px)] pb-15 pt-13 text-body leading-[1.75] print:[zoom:0.88]"
      >
        <header className="flex items-start justify-between gap-6 border-b-2 border-ink pb-7">
          <div className="min-w-0">
            <p className="font-serif text-sub font-black">核镜 UnderLens</p>
            <h1 className="t-display mt-8 whitespace-nowrap text-[clamp(26px,3.1vw,38px)]">
              预核保
              <br />
              参考咨询单
            </h1>
          </div>
          <div className="aspect-square w-[clamp(124px,13.5vw,190px)] shrink-0">
            <Plate
              palette={palette}
              glyph={plate.glyph}
              grain={1.7}
              minRatio={4}
              label={`点阵图，图里是「${plate.glyph}」字`}
            />
          </div>
        </header>

        <dl className="mt-6 grid grid-cols-[5.2em_1fr] gap-y-1.5">
          <dt className="text-[var(--ink-2)]">咨询产品</dt>
          <dd>
            {product.name}（{product.productType}，{product.code}）
          </dd>
          <dt className="text-[var(--ink-2)]">核保要素</dt>
          <dd>{formatFactsSummary(facts)}</dd>
        </dl>

        {includeConclusion && (
          <section className="mt-10">
            <h2 className="t-section">参考结论</h2>
            <p className="mt-2 text-lede font-semibold">
              {decision.finalConclusion}
              {decision.transferToHuman && '，建议转人工核保'}
            </p>
            <dl className="mt-3 grid grid-cols-[5.2em_1fr] gap-y-1.5">
              <dt className="text-[var(--ink-2)]">加费信息</dt>
              <dd>{decision.extraRateInfo}</dd>
              <dt className="text-[var(--ink-2)]">除外部位</dt>
              <dd>{decision.exclusionPartsText}</dd>
              <dt className="text-[var(--ink-2)]">延期月数</dt>
              <dd>{decision.deferMonthsInfo}</dd>
            </dl>
            {decision.matchedRules.map((r) => (
              <div
                key={r.ruleCode}
                className="print-keep-together mt-3 border-t border-[var(--line)] pt-3"
              >
                <p className="font-semibold">{customerRuleTitle(r)}</p>
                <p>{customerRuleDescription(r)}</p>
              </div>
            ))}
            {reviewReasons.length > 0 && (
              <p className="print-keep-together mt-3 border-t border-[var(--line)] pt-3">
                需要核保员确认：{reviewReasons.join('；')}
              </p>
            )}
          </section>
        )}

        {includePopCards && decision.popCards.length > 0 && (
          <section className="mt-10">
            <h2 className="t-section">这些指标是什么意思</h2>
            {decision.popCards.map((c) => (
              <div
                key={c.diseaseName}
                className="print-keep-together mt-3 border-t border-[var(--line)] pt-3 first-of-type:border-t-0"
              >
                <p className="font-semibold">{c.diseaseName}</p>
                <p>{c.summary}</p>
                <p className="text-note text-[var(--ink-2)]">
                  来源：{c.authoritySource}，更新于 {c.updatedAt}
                </p>
              </div>
            ))}
          </section>
        )}

        {includeDocList && decision.requiredDocsSummary.length > 0 && (
          <section className="mt-10">
            <h2 className="t-section">正式投保建议准备的资料</h2>
            {decision.requiredDocsSummary.map((d) => (
              <div
                key={d.disease}
                className="print-keep-together mt-3 border-t border-[var(--line)] pt-3 first-of-type:border-t-0"
              >
                <p className="font-semibold">{d.disease}</p>
                <p>{d.docs.join('；')}</p>
                <p className="text-note text-[var(--ink-2)]">缺失影响：{d.missingImpact}</p>
              </div>
            ))}
          </section>
        )}

        <p className="mt-10 border-t border-[var(--line)] pt-4 text-fine text-[var(--ink-2)]">
          免责声明：{decision.disclaimer}
        </p>

        {includeSalesCard && (
          <div
            className="print-keep-together mt-8 flex flex-wrap items-end justify-between gap-x-8 gap-y-3 px-7 py-6 [print-color-adjust:exact]"
            style={{ backgroundColor: palette.ground }}
          >
            <div>
              <p className="font-serif text-[calc(26*var(--u))] font-black leading-tight">{cardDraft.name}</p>
              <p className="mt-1.5">
                {cardDraft.title}，{cardDraft.company}
              </p>
              <p className="text-note">{cardDraft.slogan}</p>
            </div>
            <div className="text-right">
              <p>电话 {cardDraft.phone}</p>
              <p>微信 {cardDraft.wechat}</p>
            </div>
          </div>
        )}
      </article>
    </PaperDesk>
  );
}
