import { useEffect, useRef, useState } from 'react';
import { describeOccupationLimit } from '@/core/occupation';
import type { ProductRecord } from '@/core/types';

interface ProductPickerProps {
  products: ProductRecord[];
  categories: readonly string[];
  category: string;
  active: ProductRecord | null;
  activeGlyph: string;
  activeRuleCount: number;
  onCategoryChange: (category: string) => void;
  query: string;
  onQueryChange: (query: string) => void;
  onPreview: (product: ProductRecord) => void;
  onStart: (product: ProductRecord) => void;
  /** 换产品时沿用的信息来自哪一款；没有为 null */
  carriedFrom: string | null;
  onDropCarried: () => void;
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
  query,
  onQueryChange,
  onPreview,
  onStart,
  carriedFrom,
  onDropCarried,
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
          {/* 带着信息换产品时，用这句话代替开场白，不多占高度 */}
          {carriedFrom ? (
            <p className="picker-intro" role="status">
              挑一款，接着用「{carriedFrom}」里填过的信息算。{' '}
              <button type="button" className="link" onClick={onDropCarried}>
                不用了，重新填
              </button>
            </p>
          ) : (
            <p className="picker-intro">
              匿名试算一次核保结论：能不能保、要不要加费、哪些除外。不递正式投保单，也不留核保案底。
            </p>
          )}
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
            <input
              type="search"
              value={query}
              onChange={(e) => onQueryChange(e.target.value)}
              aria-label="搜索产品"
              placeholder="搜产品"
              className="picker-search"
            />
          </div>

          {products.length === 0 ? (
            <p className="py-6">
              {query.trim() ? `没有找到和“${query.trim()}”有关的产品。` : '这个险种暂时没有上架的产品，可以先看看别的。'}{' '}
              <button
                type="button"
                className="link"
                onClick={() => {
                  onQueryChange('');
                  onCategoryChange(categories[0]);
                }}
              >
                看全部产品
              </button>
            </p>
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
              {describeOccupationLimit(active.occupationMax)}，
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
