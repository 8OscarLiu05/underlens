import { PERSONAS, styleReply, type Persona } from '@/core/persona';
import { Drawer } from '../ui/Drawer';

interface PersonaPickerProps {
  current: Persona;
  /** 已接入并同意使用模型：话由模型按人设来说；否则用写好的话术 */
  usesModel: boolean;
  onPick: (persona: Persona) => void;
  onClose: () => void;
}

const SAMPLE = { kind: 'base', about: '', text: '是否吸烟、是否饮酒' } as const;
const SAMPLE_STANDARD = `信息已记录。为了完成核心要素采集，还烦请补充一下被保人的：**${SAMPLE.text}**？`;

/** 挑一个说话合得来的助手。同一个问题用五种口气各说一遍，听着比看介绍清楚 */
export function PersonaPicker({ current, usesModel, onPick, onClose }: PersonaPickerProps) {
  return (
    <Drawer
      label="换个助手"
      width={640}
      title="换个助手"
      note="只是说话的口气不同。问什么、算出什么结论，五位都一样。"
      onClose={onClose}
    >
      <div className="drawer-body">
        <ul className="persona-list">
          {PERSONAS.map((p) => (
            <li key={p.key}>
              <button
                type="button"
                aria-pressed={p.key === current.key}
                onClick={() => (p.key === current.key ? onClose() : onPick(p))}
                className="persona-item"
              >
                <span className={p.key === current.key ? 'dot dot-on' : 'dot'} />
                <span className="min-w-0">
                  <span className="persona-name">{p.name}</span>
                  <span className="text-[var(--ink-2)]">{p.tagline}</span>
                  <span className="persona-sample">
                    {styleReply(p, SAMPLE, SAMPLE_STANDARD).replace(/\*\*/g, '').replace(/\n/g, '')}
                  </span>
                </span>
              </button>
            </li>
          ))}
        </ul>
        <p className="mt-5 text-note text-[var(--ink-2)]">
          {usesModel
            ? '小镜用固定的标准说法；其余四位由接入的模型按各自的性格来说，说走样了就换回写好的话。'
            : '现在用的是写好的话。接入模型并同意使用后，除小镜外会由模型按各自的性格来说。'}
        </p>
      </div>
    </Drawer>
  );
}
