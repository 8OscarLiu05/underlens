import { useState } from 'react';
import { classifyOccupation, OCCUPATION_CLASSES, occupationOutcome } from '@/core/occupation';
import type { CustomerFacts, RuleRecord } from '@/core/types';
import { Drawer } from '../ui/Drawer';

interface OccupationPickerProps {
  facts: CustomerFacts;
  productType: string;
  rules: RuleRecord[];
  onPick: (picked: Pick<CustomerFacts, 'occupationClass' | 'occupationName'>) => void;
  onClose: () => void;
}

/** 选职业：客户只管找自己的工作，属于几类由系统换算 */
export function OccupationPicker({ facts, productType, rules, onPick, onClose }: OccupationPickerProps) {
  const [text, setText] = useState('');
  const typed = text.trim();
  const guess = typed ? classifyOccupation(typed) : undefined;

  return (
    <Drawer
      width={680}
      label="选择职业"
      title="平时做什么工作？"
      note="点和自己最接近的。几类由系统换算，数字越大，工作时受伤的风险越高。"
      onClose={onClose}
    >
      <div className="drawer-body">
        <label className="box">
          <span>直接写职业</span>
          <input
            type="text"
            value={text}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && guess && !e.nativeEvent.isComposing) {
                onPick({ occupationClass: guess.level, occupationName: typed });
              }
            }}
            placeholder="比如：超市收银、小学老师、送外卖"
            className="inp"
          />
        </label>
        {typed && (
          <div className="mt-3 flex min-h-[calc(44*var(--u))] flex-wrap items-center gap-x-4 gap-y-2" role="status">
            {guess ? (
              <>
                <span>
                  「{typed}」算作 {guess.level} 类：{guess.title}
                </span>
                <button
                  type="button"
                  className="btn btn-sm btn-solid"
                  onClick={() => onPick({ occupationClass: guess.level, occupationName: typed })}
                >
                  就选这个
                </button>
              </>
            ) : (
              <span className="text-[var(--ink-2)]">没认出这个职业，请在下面挑最接近的一类，职业名称会保留。</span>
            )}
          </div>
        )}

        <ul className="mt-6 border-t border-[var(--line)]">
          {OCCUPATION_CLASSES.map((c) => {
            const outcome = occupationOutcome(c.level, productType, rules);
            return (
              <li
                key={c.level}
                className="border-b border-[var(--line)] py-4"
                aria-current={facts.occupationClass === c.level || undefined}
              >
                <div className="flex flex-wrap items-baseline gap-x-3">
                  <h3 className="text-lede font-semibold">{c.title}</h3>
                  <span className="text-note text-[var(--ink-2)]">{c.level} 类</span>
                  {facts.occupationClass === c.level && <span className="text-note text-pine">现在选的</span>}
                  {outcome && (
                    <span className="text-note text-alarm">
                      {productType}：{outcome}
                    </span>
                  )}
                </div>
                <p className="text-note text-[var(--ink-2)]">{c.meaning}</p>
                <div className="mt-2.5 flex flex-wrap gap-2">
                  {c.examples.map((name) => (
                    <button
                      key={name}
                      type="button"
                      className="btn btn-sm"
                      onClick={() => onPick({ occupationClass: c.level, occupationName: name })}
                    >
                      {name}
                    </button>
                  ))}
                  <button
                    type="button"
                    className="link ml-1 text-note"
                    onClick={() =>
                      onPick({ occupationClass: c.level, occupationName: typed && !guess ? typed : `${c.level}类职业` })
                    }
                  >
                    都不是，但属于这一类
                  </button>
                </div>
              </li>
            );
          })}
        </ul>
        <p className="mt-4 text-note text-[var(--ink-2)]">
          各家保险公司的职业分类略有差别，正式投保以公司的职业分类表为准。
        </p>
      </div>
    </Drawer>
  );
}
