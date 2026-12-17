import { useMemo, useState, type ReactNode, type Ref } from 'react';
import { X } from 'lucide-react';
import { findTopic, type KnowledgeTopic } from '@/core/knowledgeBase';
import {
  calculateBmi,
  calculateHypertensionGrade,
  normalizeCustomerFacts,
  normalizeDiseaseName,
} from '@/core/normalizer';
import type { CustomerFacts } from '@/core/types';
import { listFactSlots } from './client/factSlots';
import { TopicDrawer } from './knowledge/TopicDrawer';
import { SelectMenu } from './ui/SelectMenu';

interface FactsConfirmationCardProps {
  facts: CustomerFacts;
  /** 医学科普，登记的疾病能对上时可以当场点开看 */
  topics: KnowledgeTopic[];
  readyHighlight: boolean;
  confirmButtonRef?: Ref<HTMLButtonElement>;
  onChange: (nextFacts: CustomerFacts) => void;
  onConfirmEvaluate: () => void;
  evaluating?: boolean;
}

const YES_NO = ['否', '是'];

function NumberLine({
  label,
  unit,
  value,
  onChange,
  ...rest
}: {
  label: string;
  unit?: string;
  value: number | undefined;
  onChange: (next: number | undefined) => void;
  min?: number;
  max?: number;
  step?: string;
}) {
  return (
    <label className="ln">
      <span>{label}</span>
      <input
        type="number"
        value={value ?? ''}
        placeholder="待问"
        onChange={(e) => onChange(e.target.value === '' ? undefined : Number(e.target.value))}
        {...rest}
      />
      {unit && value !== undefined && <em className="-ml-1">{unit}</em>}
    </label>
  );
}

function SelectLine({
  label,
  value,
  options,
  emptyText = '待问',
  onChange,
}: {
  label: string;
  value: string;
  options: Array<string | { value: string; text: string }>;
  emptyText?: string;
  onChange: (next: string) => void;
}) {
  const menuOptions = [
    { value: '', label: emptyText, muted: true },
    ...options.map((opt) =>
      typeof opt === 'string'
        ? { value: opt, label: opt }
        : { value: opt.value, label: opt.text }
    ),
  ];

  return (
    <label className="ln">
      <span>{label}</span>
      <SelectMenu
        variant="line"
        value={value}
        options={menuOptions}
        onChange={onChange}
        aria-label={label}
      />
    </label>
  );
}

function Group({ title, note, children }: { title: string; note?: string; children: ReactNode }) {
  return (
    <div className="mt-7">
      <div className="flex items-baseline justify-between gap-3">
        <h3 className="text-body font-semibold">{title}</h3>
        {note && <span className="text-note text-[var(--ink-2)]">{note}</span>}
      </div>
      <div className="grid grid-cols-2 gap-x-7">{children}</div>
    </div>
  );
}

export function FactsConfirmationCard({
  facts,
  topics,
  readyHighlight,
  confirmButtonRef,
  onChange,
  onConfirmEvaluate,
  evaluating = false,
}: FactsConfirmationCardProps) {
  const [newDiseaseInput, setNewDiseaseInput] = useState('');
  const norm = normalizeCustomerFacts(facts);
  const [openTopic, setOpenTopic] = useState<KnowledgeTopic | null>(null);
  const diseaseKey = norm.diseases.join('、');
  const explainable = useMemo(
    () => [...new Set(diseaseKey.split('、').flatMap((d) => (d ? findTopic(topics, d) ?? [] : [])))],
    [diseaseKey, topics]
  );
  const autoBmi = norm.bmi ?? calculateBmi(norm.heightCm, norm.weightKg);
  const autoBpGrade =
    norm.diseaseGrade ?? calculateHypertensionGrade(norm.systolicBp, norm.diastolicBp);

  const patch = (partial: Partial<CustomerFacts>) => {
    const merged: CustomerFacts = { ...norm, ...partial };
    // 身高体重被修改时重算 BMI
    if ('heightCm' in partial || 'weightKg' in partial) {
      merged.bmi = calculateBmi(merged.heightCm, merged.weightKg);
    }
    if ('systolicBp' in partial || 'diastolicBp' in partial) {
      merged.diseaseGrade = calculateHypertensionGrade(merged.systolicBp, merged.diastolicBp);
    }
    onChange(normalizeCustomerFacts(merged));
  };

  const handleAddDisease = () => {
    const clean = normalizeDiseaseName(newDiseaseInput);
    if (!clean) return;
    if (!norm.diseases.includes(clean)) {
      patch({ diseases: [...norm.diseases, clean], hasMedicalHistory: true });
    }
    setNewDiseaseInput('');
  };

  const handleRemoveDisease = (d: string) => {
    const nextList = norm.diseases.filter((item) => item !== d);
    patch({ diseases: nextList });
  };

  const hasHypertension =
    norm.diseases.includes('高血压') ||
    norm.systolicBp !== undefined ||
    norm.diastolicBp !== undefined;
  const hasThyroid = norm.diseases.includes('甲状腺结节');
  const hasDiabetes = norm.diseases.includes('糖尿病');
  const hasHbv = norm.diseases.includes('乙肝');
  const treeAnswers = Object.entries(norm.treeAnswers || {});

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
        <div className="grid grid-cols-2 gap-x-7">
          <NumberLine label="年龄" unit="岁" min={0} max={100} value={norm.age} onChange={(age) => patch({ age })} />
          <SelectLine
            label="性别"
            value={norm.gender || ''}
            options={['男', '女']}
            onChange={(v) => patch({ gender: v || undefined })}
          />
          <NumberLine label="身高" unit="cm" step="0.5" value={norm.heightCm} onChange={(heightCm) => patch({ heightCm })} />
          <NumberLine label="体重" unit="kg" step="0.5" value={norm.weightKg} onChange={(weightKg) => patch({ weightKg })} />
          <SelectLine
            label="职业"
            value={norm.occupationClass === undefined ? '' : String(norm.occupationClass)}
            options={[1, 2, 3, 4, 5, 6].map((lv) => ({ value: String(lv), text: `${lv} 类` }))}
            onChange={(v) => patch({ occupationClass: v === '' ? undefined : Number(v) })}
          />
          <div className="ln">
            <span>BMI</span>
            <output className={autoBmi === undefined ? '!font-normal text-[var(--ink-3)]' : undefined}>
              {autoBmi !== undefined && autoBmi >= 27 && (
                <span
                  title="达到 27，可能触发体重相关规则"
                  className="mr-2 inline-block size-2.5 rounded-full bg-alarm"
                />
              )}
              {autoBmi !== undefined ? autoBmi.toFixed(1) : '自动算'}
            </output>
          </div>
          <SelectLine
            label="吸烟"
            value={norm.smoking || ''}
            options={YES_NO}
            onChange={(v) => patch({ smoking: (v || undefined) as '是' | '否' | undefined })}
          />
          <SelectLine
            label="饮酒"
            value={norm.drinking || ''}
            options={YES_NO}
            onChange={(v) => patch({ drinking: (v || undefined) as '是' | '否' | undefined })}
          />
        </div>

        <div className="mt-7">
          <h3 className="text-body font-semibold">健康异常</h3>
          {norm.diseases.length > 0 && (
            <ul className="mt-2 flex flex-wrap gap-2">
              {norm.diseases.map((d) => (
                <li key={d}>
                  <button
                    type="button"
                    onClick={() => handleRemoveDisease(d)}
                    aria-label={`移除 ${d}`}
                    title="点击移除"
                    className="btn btn-sm !h-9 !gap-1.5 !pr-2.5"
                  >
                    {d}
                    <X className="size-3.5" strokeWidth={2} />
                  </button>
                </li>
              ))}
            </ul>
          )}
          {explainable.length > 0 && (
            <p className="mt-3 flex flex-wrap gap-x-4 gap-y-1 text-note">
              {explainable.map((t) => (
                <button key={t.name} type="button" onClick={() => setOpenTopic(t)} className="link">
                  {t.name}是什么
                </button>
              ))}
            </p>
          )}
          <div className="flex items-end gap-4">
            <input
              type="text"
              value={newDiseaseInput}
              aria-label="补充疾病名称"
              onChange={(e) => setNewDiseaseInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
                  e.preventDefault();
                  handleAddDisease();
                }
              }}
              placeholder={norm.diseases.length === 0 ? '没有就不用填，有则写病名' : '还有别的，写病名'}
              className="inp flex-1"
            />
            <button
              type="button"
              disabled={!newDiseaseInput.trim()}
              onClick={handleAddDisease}
              className="link pb-2.5"
            >
              添加
            </button>
          </div>
          {(norm.diseases.length > 0 || norm.diseaseSeverity) && (
            <div className="mt-1">
              <SelectLine
                label="病情程度"
                value={norm.diseaseSeverity || ''}
                options={['轻度', '中度', '重度']}
                emptyText="未区分"
                onChange={(v) => patch({ diseaseSeverity: v || undefined })}
              />
            </div>
          )}
        </div>

        {/* 条件显现的专项医学指标（高血压 / 甲状腺结节 / 糖尿病 / 乙肝） */}
        {hasHypertension && (
          <Group title="血压" note={autoBpGrade !== undefined ? `自动判级：${autoBpGrade} 级` : undefined}>
            <NumberLine label="收缩压" value={norm.systolicBp} onChange={(systolicBp) => patch({ systolicBp })} />
            <NumberLine label="舒张压" value={norm.diastolicBp} onChange={(diastolicBp) => patch({ diastolicBp })} />
            <SelectLine
              label="服药"
              value={norm.onMedication || ''}
              options={YES_NO}
              emptyText="未填"
              onChange={(v) => patch({ onMedication: (v || undefined) as '是' | '否' | undefined })}
            />
            <SelectLine
              label="并发症"
              value={norm.hasComplications || ''}
              options={YES_NO}
              emptyText="未填"
              onChange={(v) => patch({ hasComplications: (v || undefined) as '是' | '否' | undefined })}
            />
          </Group>
        )}

        {hasThyroid && (
          <Group title="甲状腺结节">
            <NumberLine
              label="TI-RADS"
              unit="级"
              min={1}
              max={6}
              value={norm.tiRadsGrade}
              onChange={(tiRadsGrade) => patch({ tiRadsGrade })}
            />
            <NumberLine
              label="最大径"
              unit="mm"
              step="0.5"
              value={norm.noduleMaxDiameterMm}
              onChange={(noduleMaxDiameterMm) => patch({ noduleMaxDiameterMm })}
            />
          </Group>
        )}

        {hasDiabetes && (
          <Group title="糖尿病" note="空腹血糖单位 mmol/L">
            <NumberLine
              label="空腹血糖"
              step="0.1"
              value={norm.fastingGlucose}
              onChange={(fastingGlucose) => patch({ fastingGlucose })}
            />
            <SelectLine
              label="并发症"
              value={norm.hasComplications || ''}
              options={YES_NO}
              emptyText="未填"
              onChange={(v) => patch({ hasComplications: (v || undefined) as '是' | '否' | undefined })}
            />
          </Group>
        )}

        {hasHbv && (
          <Group title="乙肝">
            <SelectLine
              label="状态"
              value={norm.hbvStatus || ''}
              options={['小三阳', '大三阳', '病毒携带者']}
              emptyText="未选"
              onChange={(v) => patch({ hbvStatus: v || undefined })}
            />
            <SelectLine
              label="肝功正常"
              value={norm.liverFunctionNormal || ''}
              options={['是', '否']}
              emptyText="未选"
              onChange={(v) => patch({ liverFunctionNormal: (v || undefined) as '是' | '否' | undefined })}
            />
          </Group>
        )}

        {/* 体检报告提取的原始阳性项留痕 */}
        {norm.rawAnomalies.length > 0 && (
          <div className="mt-7">
            <h3 className="text-body font-semibold">体检报告检出的异常</h3>
            <p className="mt-1.5 leading-[1.8]">{norm.rawAnomalies.join('、')}</p>
          </div>
        )}

        {/* 精细追问树已回答轨迹 */}
        {treeAnswers.length > 0 && (
          <div className="mt-7">
            <h3 className="text-body font-semibold">追问记录</h3>
            {treeAnswers.map(([dis, ans]) => (
              <p key={dis} className="mt-1.5 leading-[1.8]">
                {dis}：{ans.join(' → ')}
              </p>
            ))}
          </div>
        )}

        <details className="mt-7 pb-6">
          <summary className="link w-fit cursor-pointer list-none">报告署名（可选）</summary>
          <label className="ln mt-1">
            <span>客户称呼</span>
            <input
              type="text"
              value={norm.customerName || ''}
              onChange={(e) => patch({ customerName: e.target.value })}
              placeholder="匿名客户"
            />
          </label>
          <label className="ln">
            <span>手机号</span>
            <input
              type="text"
              inputMode="tel"
              value={norm.customerPhone || ''}
              onChange={(e) => patch({ customerPhone: e.target.value })}
              placeholder="入库时自动脱敏"
            />
          </label>
        </details>
      </div>

      {/* 必经确认提交按钮 */}
      <div className="pb-6 pt-4">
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

      {openTopic && <TopicDrawer topic={openTopic} onClose={() => setOpenTopic(null)} />}
    </aside>
  );
}
