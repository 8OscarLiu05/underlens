import { useState } from 'react';
import { FAMILY_LIMIT, RELATIONS, type FamilyMember } from '@/core/family';
import type { CustomerFacts } from '@/core/types';

interface RelationFieldProps {
  value: string;
  onChange: (relation: string) => void;
}

/** 是谁的档案：常用称呼点一下，别的自己写 */
export function RelationField({ value, onChange }: RelationFieldProps) {
  return (
    <div className="flex flex-wrap items-center gap-2">
      {RELATIONS.map((r) => (
        <button key={r} type="button" className="tag" aria-pressed={value === r} onClick={() => onChange(r)}>
          {r}
        </button>
      ))}
      <input
        type="text"
        value={RELATIONS.includes(value) ? '' : value}
        maxLength={8}
        placeholder="别的称呼"
        aria-label="别的称呼"
        onChange={(e) => onChange(e.target.value)}
        className="inp !w-28"
      />
    </div>
  );
}

interface FamilySaverProps {
  facts: CustomerFacts;
  family: FamilyMember[];
  onSave: (relation: string, facts: CustomerFacts) => Promise<void>;
}

/** 把这次填的信息存成某个人的档案，下次不用重填 */
export function FamilySaver({ facts, family, onSave }: FamilySaverProps) {
  const [open, setOpen] = useState(false);
  const [relation, setRelation] = useState('');
  const [saved, setSaved] = useState('');
  const name = relation.trim();
  const exists = family.some((m) => m.relation === name);
  const full = !exists && family.length >= FAMILY_LIMIT;

  if (saved && !open) {
    return (
      <p role="status" data-ok="true" className="note text-note">
        已存为“{saved}”的档案，在“我的 → 家人档案”里。
      </p>
    );
  }
  if (!open) {
    return (
      <button type="button" className="link text-note" onClick={() => setOpen(true)}>
        存成家人档案
      </button>
    );
  }
  return (
    <div className="basis-full">
      <p className="mb-2 text-note text-[var(--ink-2)]">这份信息是谁的？家人的请先问过本人再存。</p>
      <RelationField value={relation} onChange={setRelation} />
      <p className="mt-3 flex flex-wrap items-center gap-x-5 gap-y-2">
        <button
          type="button"
          className="btn btn-sm btn-solid"
          disabled={!name || full}
          onClick={async () => {
            await onSave(name, facts);
            setSaved(name);
            setOpen(false);
          }}
        >
          {exists ? '更新这份档案' : '存下来'}
        </button>
        <button type="button" className="link text-note" onClick={() => setOpen(false)}>
          不存了
        </button>
        {(exists || full) && (
          <span className="text-note text-[var(--ink-2)]">
            {full ? `最多存 ${FAMILY_LIMIT} 份，先去删掉不用的。` : `已经有“${name}”的档案，存下来会换成这次的信息。`}
          </span>
        )}
      </p>
    </div>
  );
}
