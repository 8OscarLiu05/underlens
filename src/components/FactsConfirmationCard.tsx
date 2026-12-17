import type { Ref } from 'react';
import type { KnowledgeTopic } from '@/core/knowledgeBase';
import { normalizeCustomerFacts } from '@/core/normalizer';
import type { CustomerFacts, DiseaseTreeRecord, RuleRecord } from '@/core/types';
import { FactsForm } from './client/FactsForm';
import { listFactSlots } from './client/factSlots';

interface FactsConfirmationCardProps {
  facts: CustomerFacts;
  /** 医学科普，登记的疾病能对上时可以当场点开看 */
  topics: KnowledgeTopic[];
  productType: string;
  rules: RuleRecord[];
  diseaseTrees: DiseaseTreeRecord[];
  /** 现在确认会转人工、但补上就可能直接出结论的内容 */
  fillable: string[];
  readyHighlight: boolean;
  confirmButtonRef?: Ref<HTMLButtonElement>;
  onChange: (nextFacts: CustomerFacts) => void;
  onConfirmEvaluate: () => void;
  evaluating?: boolean;
}

export function FactsConfirmationCard({
  facts,
  topics,
  productType,
  rules,
  diseaseTrees,
  fillable,
  readyHighlight,
  confirmButtonRef,
  onChange,
  onConfirmEvaluate,
  evaluating = false,
}: FactsConfirmationCardProps) {
  const norm = normalizeCustomerFacts(facts);
  const slots = listFactSlots(norm);
  const known = slots.filter((s) => s.known).length;
  const missing = slots.length - known;
  const headline = readyHighlight
    ? missing === 0
      ? ['都看清了，', '请核对一遍']
      : ['可以核对了，', `还差 ${missing} 项没填`]
    : known === 0
      ? ['你说的每一项，', '都会记在这里']
      : missing === 0
        ? ['基础信息齐了，', '再确认几处细节']
        : [`看清了 ${known} 项，`, `还差 ${missing} 项`];

  return (
    <aside className="record rise" aria-label="核保要素确认卡片">
      <h2 className="t-display record-title">
        {headline[0]}
        <br />
        {headline[1]}
      </h2>

      <div className="record-scroll">
        <FactsForm
          facts={facts}
          topics={topics}
          productType={productType}
          rules={rules}
          diseaseTrees={diseaseTrees}
          onChange={onChange}
        />
      </div>

      {/* 必经确认提交按钮 */}
      <div className="record-foot">
        {fillable.length > 0 && (
          <p className="note mb-3 text-note leading-[1.6]" role="status">
            <span>
              <strong className="font-semibold">现在确认会转人工。</strong>
              补上这些就可能直接出结论：{fillable.join('；')}
            </span>
          </p>
        )}
        <button
          ref={confirmButtonRef}
          type="button"
          disabled={evaluating}
          onClick={onConfirmEvaluate}
          className={`btn !h-14 w-full !text-lede ${readyHighlight ? 'btn-solid' : ''}`}
        >
          确认无误并获取预核保结论
        </button>
        <p className="mt-2.5 text-center text-fine text-[var(--ink-2)]">
          结论 100% 由本地规则引擎算出，大模型不参与裁决
        </p>
      </div>
    </aside>
  );
}
