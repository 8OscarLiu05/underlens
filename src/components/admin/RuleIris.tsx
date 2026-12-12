import { useEffect, useMemo, useRef, useState } from 'react';
import type { RuleRecord } from '@/core/types';
import { getConclusionPlate } from '../plate/palettes';

interface RuleIrisProps {
  rules: RuleRecord[];
  /** 只点亮符合条件的规则，其余变淡；null 表示全部点亮 */
  focus: ((rule: RuleRecord) => boolean) | null;
  onOpenRule: (rule: RuleRecord) => void;
}

interface IrisDot {
  rule: RuleRecord;
  x: number;
  y: number;
  r: number;
  color: string;
}

/** 从里到外由轻到重，面积比例即条数比例 */
const RING_ORDER = ['标准体承保', '加费承保', '除外责任', '转人工', '延期承保', '拒保'];
const GOLDEN_ANGLE = Math.PI * (3 - Math.sqrt(5));
const RIM = 0.965;
const FADE_MS = 260;

function ringOf(rule: RuleRecord): number {
  const at = RING_ORDER.indexOf(rule.conclusion);
  return at < 0 ? RING_ORDER.indexOf('转人工') : at;
}

/** 向日葵排布：每颗点是一条规则，优先级越高点越大，停用的规则是空心点 */
export function RuleIris({ rules, focus, onOpenRule }: RuleIrisProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const alphaRef = useRef<Map<string, number>>(new Map());
  const [hovered, setHovered] = useState<IrisDot | null>(null);

  const dots = useMemo<IrisDot[]>(() => {
    const sorted = [...rules].sort(
      (a, b) => ringOf(a) - ringOf(b) || a.ruleCode.localeCompare(b.ruleCode)
    );
    const unit = RIM / Math.sqrt(Math.max(1, sorted.length));
    return sorted.map((rule, i) => {
      const dist = Math.sqrt((i + 0.5) / sorted.length) * RIM;
      const angle = i * GOLDEN_ANGLE;
      const weight = 1 - Math.min(1, Math.max(0, (rule.priority - 1) / 24));
      return {
        rule,
        x: Math.cos(angle) * dist,
        y: Math.sin(angle) * dist,
        r: unit * (0.56 + weight * 0.36),
        color: getConclusionPlate(rule.conclusion).dot,
      };
    });
  }, [rules]);

  useEffect(() => {
    const canvas = canvasRef.current!;
    const ctx = canvas.getContext('2d')!;
    const alphas = alphaRef.current;
    const starts = dots.map((d) => alphas.get(d.rule.ruleCode) ?? 1);
    const still = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    let frame = 0;
    let begin = 0;

    const draw = (now: number) => {
      begin ||= now;
      const t = still ? 1 : Math.min(1, (now - begin) / FADE_MS);
      const size = Math.round(canvas.offsetWidth * Math.min(2, window.devicePixelRatio || 1));
      if (canvas.width !== size) {
        canvas.width = size;
        canvas.height = size;
      }
      const R = size / 2;
      ctx.clearRect(0, 0, size, size);
      dots.forEach((d, i) => {
        const target = !focus || focus(d.rule) ? 1 : 0.14;
        const alpha = starts[i] + (target - starts[i]) * t;
        alphas.set(d.rule.ruleCode, alpha);
        ctx.globalAlpha = alpha;
        ctx.beginPath();
        if (d.rule.enabled) {
          ctx.arc(R + d.x * R, R + d.y * R, d.r * R, 0, Math.PI * 2);
          ctx.fillStyle = d.color;
          ctx.fill();
        } else {
          const line = Math.max(1.4, R * 0.005);
          ctx.arc(R + d.x * R, R + d.y * R, d.r * R - line / 2, 0, Math.PI * 2);
          ctx.strokeStyle = d.color;
          ctx.lineWidth = line;
          ctx.stroke();
        }
      });
      ctx.globalAlpha = 1;
      if (t < 1) frame = requestAnimationFrame(draw);
    };

    frame = requestAnimationFrame(draw);
    const observer = new ResizeObserver(() => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(draw);
    });
    observer.observe(canvas);
    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
    };
  }, [dots, focus]);

  const findDot = (clientX: number, clientY: number): IrisDot | null => {
    const box = canvasRef.current!.getBoundingClientRect();
    const x = ((clientX - box.left) / box.width) * 2 - 1;
    const y = ((clientY - box.top) / box.height) * 2 - 1;
    let best: IrisDot | null = null;
    let bestDist = Infinity;
    for (const d of dots) {
      const dist = Math.hypot(d.x - x, d.y - y);
      if (dist < d.r * 1.35 && dist < bestDist) {
        best = d;
        bestDist = dist;
      }
    }
    return best;
  };

  return (
    <div className="relative aspect-square w-full">
      <canvas
        ref={canvasRef}
        role="img"
        aria-label={`规则分布图，共 ${rules.length} 颗点，每颗是一条规则，颜色代表核保结论`}
        onPointerMove={(e) => setHovered(findDot(e.clientX, e.clientY))}
        onPointerLeave={() => setHovered(null)}
        onClick={(e) => {
          const dot = findDot(e.clientX, e.clientY);
          if (dot) onOpenRule(dot.rule);
        }}
        className={`block h-full w-full ${hovered ? 'cursor-pointer' : ''}`}
      />
      {hovered && (
        <>
          <span
            className="pointer-events-none absolute rounded-full border-2 border-ink"
            style={{
              left: `calc(${((hovered.x + 1) / 2) * 100}% - ${hovered.r * 50}% - 4px)`,
              top: `calc(${((hovered.y + 1) / 2) * 100}% - ${hovered.r * 50}% - 4px)`,
              width: `calc(${hovered.r * 100}% + 8px)`,
              height: `calc(${hovered.r * 100}% + 8px)`,
            }}
          />
          <div
            className="paper pointer-events-none absolute z-10 w-max max-w-75 px-4 py-3 text-note leading-[1.6]"
            style={{
              left: `${((hovered.x + 1) / 2) * 100}%`,
              top: `${((hovered.y + 1) / 2) * 100}%`,
              translate: `${hovered.x > 0 ? 'calc(-100% - 16px)' : '16px'} ${
                hovered.y > 0.35 ? '-100%' : hovered.y < -0.55 ? '12%' : '-20%'
              }`,
            }}
          >
            <p className="font-semibold">{hovered.rule.ruleName}</p>
            <p className="text-[var(--ink-2)]">
              {hovered.rule.ruleCode}，{hovered.rule.productType}，{hovered.rule.conclusion}
              {hovered.rule.enabled ? '' : '，已停用'}
            </p>
          </div>
        </>
      )}
    </div>
  );
}
