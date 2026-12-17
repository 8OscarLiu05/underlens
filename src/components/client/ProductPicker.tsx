import { useEffect, useRef, useState } from 'react';
import type { ProductRecord } from '@/core/types';

interface ProductPickerProps {
  products: ProductRecord[];
  categories: readonly string[];
  category: string;
  active: ProductRecord | null;
  activeGlyph: string;
  activeRuleCount: number;
  onCategoryChange: (category: string) => void;
  onPreview: (product: ProductRecord) => void;
  onStart: (product: ProductRecord) => void;
}

/** 鼠标划过别的产品去点「开始」时不应误切，停留片刻才算想看 */
const HOVER_INTENT_MS = 110;

export function ProductPicker({
  products,
  categories,
  category,
  active,
  activeGlyph,
  activeRuleCount,
  onCategoryChange,
  onPreview,
  onStart,
}: ProductPickerProps) {
  const hoverTimer = useRef(0);
  const [answerShown, setAnswerShown] = useState(false);

  useEffect(() => () => window.clearTimeout(hoverTimer.current), []);
  useEffect(() => setAnswerShown(false), [active?.id]);

  const schedulePreview = (product: ProductRecord) => {
    window.clearTimeout(hoverTimer.current);
    hoverTimer.current = window.setTimeout(() => onPreview(product), HOVER_INTENT_MS);
  };

  return (
    <>
      <section className="picker">
        <div>
          <h1 className="t-display picker-title">
            先看清，
            <br />
            再投保。
          </h1>
          <p className="picker-intro">
            匿名试算一次核保结论：能不能保、要不要加费、哪些除外。不递正式投保单，也不留核保案底。
          </p>
        </div>

        <div>
          <div role="group" aria-label="按险种筛选" className="picker-filters text-body">
            {categories.map((cat) => (
              <button
                key={cat}
                type="button"
                aria-pressed={category === cat}
                onClick={() => onCategoryChange(cat)}
                className="picker-filter"
              >
                {cat}
              </button>
            ))}
          </div>

          {products.length === 0 ? (
            <p className="py-6">这个险种暂时没有上架的产品，可以先看看别的。</p>
          ) : (
            <ul className="picker-list">
              {products.map((product) => (
                <li key={product.id}>
                  <button
                    type="button"
                    aria-current={product.id === active?.id || undefined}
                    onPointerEnter={() => schedulePreview(product)}
                    onPointerLeave={() => window.clearTimeout(hoverTimer.current)}
                    onFocus={() => onPreview(product)}
                    onClick={() => onStart(product)}
                    className="picker-item"
                  >
                    <span className="picker-name">{product.name}</span>
                    <small>{product.productType}</small>
                  </button>
                </li>
              ))}
            </ul>
          )}

          {active && (
            <p key={active.id} className="picker-detail rise">
              {active.summary}
              <span className="whitespace-nowrap">
                {active.ageMin} 到 {active.ageMax} 岁可投，
              </span>
              <span className="whitespace-nowrap">1 到 {active.occupationMax} 类职业，</span>
              <span className="whitespace-nowrap">{active.maxCoverage}，</span>
              本机已载入 {activeRuleCount} 条对应规则。
            </p>
          )}
        </div>
      </section>

      {active && (
        <button
          type="button"
          onClick={() => setAnswerShown((v) => !v)}
          className="picker-riddle link"
        >
          {answerShown ? `是「${activeGlyph}」，${active.name}的${activeGlyph}` : '看见图里的字了吗？'}
        </button>
      )}
    </>
  );
}
