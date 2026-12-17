import { useMemo, useState } from 'react';
import { compareFacts } from '@/core/caseRevision';
import { evaluateUnderwriting } from '@/core/engine';
import type { KnowledgeTopic } from '@/core/knowledgeBase';
import { formatTermsLine } from '@/core/policyTerms';
import type { CustomerFacts, DiseaseTreeRecord, RuleRecord, UnderwritingCaseRecord } from '@/core/types';
import { FactsForm } from '../client/FactsForm';
import { ConclusionBadge } from '../ConclusionBadge';

interface CaseFactsEditorProps {
  record: UnderwritingCaseRecord;
  topics: KnowledgeTopic[];
  rules: RuleRecord[];
  diseaseTrees: DiseaseTreeRecord[];
  reviewerName: string;
  onSave: (facts: CustomerFacts, by: string, reason: string) => Promise<void>;
  onCancel: () => void;
}

/** 后台修改客户信息：边改边看规则会给出什么结论，保存时必须写原因 */
export function CaseFactsEditor({ record, topics, rules, diseaseTrees, reviewerName, onSave, onCancel }: CaseFactsEditorProps) {
  const [draft, setDraft] = useState(record.facts);
  const [by, setBy] = useState(reviewerName);
  const [reason, setReason] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const changes = useMemo(() => compareFacts(record.facts, draft), [record.facts, draft]);
  const preview = useMemo(
    () => evaluateUnderwriting({ productType: record.productType, facts: draft, rules, diseaseTrees }),
    [draft, record.productType, rules, diseaseTrees]
  );
  const terms = formatTermsLine({
    extraRateInfo: preview.extraRateInfo,
    exclusionParts: preview.exclusionPartsText,
    deferMonthsInfo: preview.deferMonthsInfo,
  });

  const handleSave = async () => {
    if (!reason.trim()) {
      setError('请写明修改原因，方便以后追溯');
      return;
    }
    setSaving(true);
    setError(null);
    try {
      await onSave(draft, by, reason);
    } catch (err) {
      setError(`没能保存：${err instanceof Error ? err.message : String(err)}`);
      setSaving(false);
    }
  };

  return (
    <div className="mt-5">
      <FactsForm
        facts={draft}
        topics={topics}
        productType={record.productType}
        rules={rules}
        diseaseTrees={diseaseTrees}
        onChange={setDraft}
      />
      <div className="mt-2 border-y border-[var(--line)] py-4" aria-live="polite">
        <div className="flex flex-wrap items-baseline gap-x-4">
          <span className="text-[var(--ink-2)]">按现行规则</span>
          <ConclusionBadge conclusion={preview.finalConclusion} />
          {terms && <span>{terms}</span>}
        </div>
        <p className="mt-1 text-note text-[var(--ink-2)]">
          {changes.length > 0
            ? `改动：${changes.map((c) => `${c.label} ${c.before} → ${c.after}`).join('；')}`
            : '还没有改动。直接保存会按现行规则重新核保一次。'}
        </p>
      </div>
      <div className="mt-5 grid grid-cols-2 gap-x-8 gap-y-5">
        <label className="box">
          <span>修改人</span>
          <input type="text" value={by} onChange={(e) => setBy(e.target.value)} className="inp" />
        </label>
        <label className="box">
          <span>修改原因 *</span>
          <input
            type="text"
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            placeholder="如：客户补交了复查单"
            className="inp"
          />
        </label>
      </div>
      {error && (
        <p role="alert" className="note mt-4">
          {error}
        </p>
      )}
      <div className="mt-5 flex flex-wrap items-center gap-4">
        <button type="button" onClick={handleSave} disabled={saving} className="btn btn-solid">
          {saving ? '正在保存…' : '保存并重新核保'}
        </button>
        <button type="button" onClick={onCancel} className="link">
          取消
        </button>
        <span className="text-note text-[var(--ink-2)]">保存后案件退回待复核</span>
      </div>
    </div>
  );
}
