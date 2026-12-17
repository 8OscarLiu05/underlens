import { useMemo, useState } from 'react';
import { buildFamilyMatrix, FAMILY_LIMIT, missingBasics, type FamilyMember } from '@/core/family';
import type { KnowledgeTopic } from '@/core/knowledgeBase';
import { formatFactsSummary } from '@/core/reportContract';
import { createInitialFacts } from '@/core/stateMachine';
import type { CustomerFacts, DiseaseTreeRecord, ProductRecord, RuleRecord } from '@/core/types';
import { RelationField } from '../client/FamilySaver';
import { FactsForm } from '../client/FactsForm';
import { ConclusionBadge } from '../ConclusionBadge';
import { ConfirmDialog } from '../ui/ConfirmDialog';

interface FamilyProps {
  family: FamilyMember[];
  products: ProductRecord[];
  rules: RuleRecord[];
  diseaseTrees: DiseaseTreeRecord[];
  topics: KnowledgeTopic[];
  /** 记健康信息前先确认同意过 */
  gate: (run: () => void) => void;
  onSave: (relation: string, facts: CustomerFacts, id?: string) => Promise<void>;
  onRemove: (id: string) => Promise<void>;
  /** 带着这个人的档案去算；没指定产品就先去挑 */
  onUse: (member: FamilyMember, product?: ProductRecord) => void;
}

interface MemberEditorProps extends Pick<FamilyProps, 'rules' | 'diseaseTrees' | 'topics' | 'family' | 'onSave'> {
  member: FamilyMember | null;
  productType: string;
  onClose: () => void;
}

function MemberEditor({ member, family, productType, rules, diseaseTrees, topics, onSave, onClose }: MemberEditorProps) {
  const [relation, setRelation] = useState(member?.relation ?? '');
  const [facts, setFacts] = useState(member?.facts ?? createInitialFacts());
  const name = relation.trim();
  const taken = family.some((m) => m.relation === name && m.id !== member?.id);
  const missing = missingBasics(facts);
  return (
    <div className="rise mt-5 max-w-[46em] border-t-2 border-ink pt-5">
      <h2 className="t-section mb-4">{member ? `改${member.relation}的档案` : '新建一份档案'}</h2>
      <p className="mb-2 text-note text-[var(--ink-2)]">这是谁？存家人的健康信息，请先问过本人。</p>
      <RelationField value={relation} onChange={setRelation} />
      <div className="mt-6">
        <FactsForm facts={facts} topics={topics} productType={productType} rules={rules} diseaseTrees={diseaseTrees} onChange={setFacts} />
      </div>
      <div className="mt-5 flex flex-wrap items-center gap-x-5 gap-y-2">
        <button
          type="button"
          className="btn btn-solid"
          disabled={!name || taken}
          onClick={async () => {
            await onSave(name, facts, member?.id);
            onClose();
          }}
        >
          存下来
        </button>
        <button type="button" className="link" onClick={onClose}>
          取消
        </button>
        <span className="text-note text-[var(--ink-2)]">
          {taken ? `已经有“${name}”的档案了，换个称呼。` : missing.length > 0 ? `还差${missing.join('、')}，可以以后再补。` : ''}
        </span>
      </div>
    </div>
  );
}

/** 家人档案：一人一份，点一下就带着去算；下面是全家在每款产品上的结论 */
export function Family(props: FamilyProps) {
  const { family, products, rules, diseaseTrees, gate, onRemove, onUse } = props;
  const [editing, setEditing] = useState<FamilyMember | 'new' | null>(null);
  const [deleting, setDeleting] = useState<FamilyMember | null>(null);
  const onSale = useMemo(() => products.filter((p) => p.enabled), [products]);
  const rows = useMemo(
    () => buildFamilyMatrix({ family, products: onSale, rules, diseaseTrees }),
    [family, onSale, rules, diseaseTrees]
  );

  if (editing) {
    return (
      <MemberEditor
        {...props}
        member={editing === 'new' ? null : editing}
        productType={onSale[0]?.productType ?? '健康险'}
        onClose={() => setEditing(null)}
      />
    );
  }
  return (
    <>
      <p className="max-w-[42em] text-[var(--ink-2)]">
        {family.length > 0
          ? '给谁算就带上谁的档案，不用重填。信息变了记得回来改。'
          : '给爸妈、孩子算的时候，把信息存成一份档案，以后不用重填，还能把全家放在一起看。'}
      </p>

      {family.length > 0 && (
        <ul className="mt-6 border-t-2 border-ink">
          {family.map((m) => (
            <li key={m.id} className="open-row">
              <div className="min-w-0">
                <p className="text-lede font-semibold">{m.relation}</p>
                <p className="text-note text-[var(--ink-2)]">{m.savedAt.slice(0, 10)} 存的</p>
              </div>
              <p className="min-w-0 text-note leading-[1.7] text-[var(--ink-2)]">{formatFactsSummary(m.facts)}</p>
              <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
                <button type="button" className="btn btn-sm btn-solid" onClick={() => onUse(m)}>
                  带着去算
                </button>
                <button type="button" className="link text-note" onClick={() => setEditing(m)}>
                  改
                </button>
                <button type="button" className="link text-note" onClick={() => setDeleting(m)}>
                  删除
                </button>
              </div>
            </li>
          ))}
        </ul>
      )}
      <button
        type="button"
        className={family.length > 0 ? 'btn mt-5' : 'btn btn-solid mt-7'}
        disabled={family.length >= FAMILY_LIMIT}
        onClick={() => gate(() => setEditing('new'))}
      >
        {family.length >= FAMILY_LIMIT ? `最多存 ${FAMILY_LIMIT} 份` : '新建一份'}
      </button>

      {family.length > 0 && (
        <section className="record-group">
          <h2 className="t-section">全家放在一起看</h2>
          <p className="mt-1 max-w-[42em] text-note text-[var(--ink-2)]">
            每一格都由规则引擎现算，只作参考。点一格，就带着那个人的档案去算那一款。
          </p>
          <div className="mt-3 overflow-x-auto">
            <table className="tbl family-table">
              <thead>
                <tr>
                  <th>谁</th>
                  {onSale.map((p) => (
                    <th key={p.id}>
                      {p.name}
                      <span className="block font-normal">{p.productType}</span>
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {rows.map(({ member, missing, cells }) => (
                  <tr key={member.id}>
                    <th scope="row">{member.relation}</th>
                    {missing.length > 0 ? (
                      <td colSpan={onSale.length}>
                        还差{missing.join('、')}，补齐了再比较。{' '}
                        <button type="button" className="link" onClick={() => setEditing(member)}>
                          去补
                        </button>
                      </td>
                    ) : (
                      onSale.map((p) => {
                        const cell = cells.get(p.id)!;
                        return (
                          <td key={p.id}>
                            <button
                              type="button"
                              className="family-cell"
                              title={`带着${member.relation}的档案算《${p.name}》`}
                              onClick={() => onUse(member, p)}
                            >
                              {cell.outOfRange ? (
                                <span className="text-note text-[var(--ink-2)]">
                                  年龄不在 {p.ageMin} 到 {p.ageMax} 岁
                                </span>
                              ) : (
                                <>
                                  <ConclusionBadge conclusion={cell.conclusion} />
                                  {(cell.terms || cell.note) && (
                                    <span className="block text-fine leading-[1.55] text-[var(--ink-2)]">
                                      {[cell.terms, cell.note].filter(Boolean).join('；')}
                                    </span>
                                  )}
                                </>
                              )}
                            </button>
                          </td>
                        );
                      })
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}

      <ConfirmDialog
        open={deleting !== null}
        danger
        title={`删除${deleting?.relation ?? ''}的档案`}
        description="只删这份档案，已经算过的记录不受影响。删了找不回来。"
        confirmText="删除"
        onCancel={() => setDeleting(null)}
        onConfirm={async () => {
          await onRemove(deleting!.id);
          setDeleting(null);
        }}
      />
    </>
  );
}
