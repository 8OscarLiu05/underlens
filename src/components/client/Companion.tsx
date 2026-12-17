import { useCallback, useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import { PAT_LINES, type CompanionMood } from '@/core/companionLines';

/** 三种样子共用一副身体，只换耳朵、尾巴和毛色；都戴着“核镜”那副圆眼镜 */
const LOOKS = [
  { key: 'cat', name: '团团', fur: '#D98A4E', soft: '#F8E7D3', inner: '#E9B48C' },
  { key: 'rabbit', name: '豆豆', fur: '#F4EEE4', soft: '#FFFFFF', inner: '#E4A79C' },
  { key: 'bear', name: '栗子', fur: '#8C6449', soft: '#E7CDB0', inner: '#C79C78' },
] as const;

type Look = (typeof LOOKS)[number];

interface Saved {
  look: Look['key'];
  hidden: boolean;
  /** 被拖到的位置，按窗口宽高的比例存，换窗口大小也不会跑出去；没拖过为 null */
  spot: { x: number; y: number } | null;
}

const STORE_KEY = 'underlens_companion';
const SLEEP_AFTER_MS = 90_000;
const BUBBLE_MS = 9_000;

function loadSaved(): Saved {
  const fresh: Saved = { look: 'cat', hidden: false, spot: null };
  try {
    const raw = JSON.parse(localStorage.getItem(STORE_KEY) || 'null') as Partial<Saved> | null;
    if (!raw) return fresh;
    return {
      look: LOOKS.some((l) => l.key === raw.look) ? raw.look! : 'cat',
      hidden: raw.hidden === true,
      spot: raw.spot && Number.isFinite(raw.spot.x) && Number.isFinite(raw.spot.y) ? raw.spot : null,
    };
  } catch {
    return fresh;
  }
}

function Ears({ look }: { look: Look }) {
  if (look.key === 'rabbit') {
    return (
      <>
        <g className="pet-ear pet-ear-l">
          <ellipse cx="36" cy="20" rx="8" ry="20" fill={look.fur} />
          <ellipse cx="36" cy="21" rx="4" ry="14" fill={look.inner} />
        </g>
        <g className="pet-ear pet-ear-r">
          <ellipse cx="64" cy="20" rx="8" ry="20" fill={look.fur} />
          <ellipse cx="64" cy="21" rx="4" ry="14" fill={look.inner} />
        </g>
      </>
    );
  }
  if (look.key === 'bear') {
    return (
      <>
        <g className="pet-ear pet-ear-l">
          <circle cx="27" cy="28" r="10" fill={look.fur} />
          <circle cx="27" cy="28" r="5" fill={look.inner} />
        </g>
        <g className="pet-ear pet-ear-r">
          <circle cx="73" cy="28" r="10" fill={look.fur} />
          <circle cx="73" cy="28" r="5" fill={look.inner} />
        </g>
      </>
    );
  }
  return (
    <>
      <g className="pet-ear pet-ear-l">
        <path d="M20 42 L23 14 Q25 11 28 14 L46 28 Z" fill={look.fur} />
        <path d="M26 32 L27.5 20 L37 28 Z" fill={look.inner} />
      </g>
      <g className="pet-ear pet-ear-r">
        <path d="M80 42 L77 14 Q75 11 72 14 L54 28 Z" fill={look.fur} />
        <path d="M74 32 L72.5 20 L63 28 Z" fill={look.inner} />
      </g>
    </>
  );
}

function Figure({ look, face }: { look: Look; face: CompanionMood | 'asleep' }) {
  const shut = face === 'happy' || face === 'asleep';
  return (
    <svg viewBox="0 0 100 112" aria-hidden="true" className="pet-figure">
      <ellipse className="pet-shadow" cx="50" cy="107" rx="25" ry="3.4" />
      <g className="pet-all">
        {look.key === 'cat' ? (
          <path className="pet-tail" d="M70 97 Q90 97 87 80 Q86 72 91 69" fill="none" stroke={look.fur} strokeWidth="7" strokeLinecap="round" />
        ) : (
          <circle className="pet-tail" cx="73" cy="94" r="5.5" fill={look.key === 'bear' ? look.fur : look.soft} />
        )}
        <g className="pet-body">
          <path d="M31 105 Q27 76 50 74 Q73 76 69 105 Z" fill={look.fur} />
          <ellipse cx="50" cy="95" rx="11" ry="11" fill={look.soft} />
          <ellipse cx="39" cy="104.5" rx="7.5" ry="4" fill={look.soft} />
          <ellipse cx="61" cy="104.5" rx="7.5" ry="4" fill={look.soft} />
        </g>
        <g className="pet-head">
          <Ears look={look} />
          <ellipse cx="50" cy="51" rx="33" ry="28" fill={look.fur} />
          <ellipse cx="50" cy="64" rx="15" ry="10" fill={look.soft} />
          <circle cx="25" cy="62" r="4.6" fill={look.inner} opacity="0.75" />
          <circle cx="75" cy="62" r="4.6" fill={look.inner} opacity="0.75" />
          {/* 圆眼镜：核镜 */}
          <g fill="#fffdf8" stroke="#221a20" strokeWidth="2.6">
            <circle cx="36" cy="50" r="11.5" />
            <circle cx="64" cy="50" r="11.5" />
            <path d="M47.5 49 Q50 46.5 52.5 49" fill="none" strokeLinecap="round" />
          </g>
          {shut ? (
            <g fill="none" stroke="#221a20" strokeWidth="2.6" strokeLinecap="round">
              <path d={face === 'happy' ? 'M30.5 52 Q36 45 41.5 52' : 'M30.5 50 Q36 55 41.5 50'} />
              <path d={face === 'happy' ? 'M58.5 52 Q64 45 69.5 52' : 'M58.5 50 Q64 55 69.5 50'} />
            </g>
          ) : (
            <g className="pet-eyes">
              <g className="pet-pupils">
                <circle cx="36" cy="50" r="4.8" fill="#221a20" />
                <circle cx="64" cy="50" r="4.8" fill="#221a20" />
                <circle cx="37.8" cy="48.2" r="1.5" fill="#fffdf8" />
                <circle cx="65.8" cy="48.2" r="1.5" fill="#fffdf8" />
              </g>
            </g>
          )}
          <ellipse cx="50" cy="60.5" rx="2.8" ry="2" fill="#221a20" />
          <path
            d={face === 'happy' ? 'M44.5 64.5 Q50 71 55.5 64.5' : face === 'listening' ? 'M48 66 Q50 69 52 66' : 'M45.5 65 Q48 67.6 50 65 Q52 67.6 54.5 65'}
            fill="none"
            stroke="#221a20"
            strokeWidth="1.9"
            strokeLinecap="round"
          />
        </g>
        {face === 'caring' && (
          <path className="pet-heart" d="M50 100 C38 91 42 82 50 87.5 C58 82 62 91 50 100 Z" fill="#BE2A2C" />
        )}
      </g>
      {face === 'thinking' && (
        <g className="pet-dots" fill="#221a20">
          <circle cx="76" cy="14" r="3" />
          <circle cx="85" cy="14" r="3" />
          <circle cx="94" cy="14" r="3" />
        </g>
      )}
      {face === 'asleep' && (
        <g className="pet-zzz" fill="#221a20" fontSize="13" fontWeight="700">
          <text x="76" y="26">z</text>
          <text x="85" y="15">z</text>
        </g>
      )}
    </svg>
  );
}

interface CompanionProps {
  mood: CompanionMood;
  /** 想说的话；id 变了才算新的一句 */
  line: { id: string; text: string } | null;
}

/** 陪着客户填资料的小宠物：会看着鼠标、会回应进度，能拖动、换样子、收起来。只说预先写好的话，不参与核保 */
export function Companion({ mood, line }: CompanionProps) {
  const [saved, setSaved] = useState(loadSaved);
  const [bubble, setBubble] = useState<{ text: string; menu: boolean } | null>(null);
  const [asleep, setAsleep] = useState(false);
  const [hop, setHop] = useState(0);
  const [side, setSide] = useState<'left' | 'right'>('right');
  /** 被拖到靠近顶栏的地方时，话往下说 */
  const [low, setLow] = useState(false);
  const rootRef = useRef<HTMLDivElement | null>(null);
  const hideTimer = useRef(0);
  const patCount = useRef(0);
  const drag = useRef<{ px: number; py: number; left: number; top: number; moved: boolean } | null>(null);
  const look = LOOKS.find((l) => l.key === saved.look)!;

  const update = useCallback((patch: Partial<Saved>) => {
    setSaved((prev) => {
      const next = { ...prev, ...patch };
      try {
        localStorage.setItem(STORE_KEY, JSON.stringify(next));
      } catch {
        // 存不下就只在这次有效
      }
      return next;
    });
  }, []);

  const say = useCallback((text: string, menu = false) => {
    const box = rootRef.current?.getBoundingClientRect();
    if (box) {
      setSide(box.left + box.width / 2 > window.innerWidth / 2 ? 'left' : 'right');
      setLow(box.top < 150);
    }
    setBubble({ text, menu });
    window.clearTimeout(hideTimer.current);
    hideTimer.current = window.setTimeout(() => setBubble(null), BUBBLE_MS);
  }, []);
  useEffect(() => () => window.clearTimeout(hideTimer.current), []);

  const lineId = line?.id;
  const lineText = line?.text;
  useEffect(() => {
    if (lineText) say(lineText);
    else setBubble(null);
  }, [lineId, lineText, say]);

  // 眼睛跟着指针转；很久没有动静就打个盹，一动就醒
  useEffect(() => {
    if (saved.hidden) return;
    let timer = window.setTimeout(() => setAsleep(true), SLEEP_AFTER_MS);
    const wake = () => {
      setAsleep(false);
      window.clearTimeout(timer);
      timer = window.setTimeout(() => setAsleep(true), SLEEP_AFTER_MS);
    };
    const look = (e: PointerEvent) => {
      wake();
      const el = rootRef.current;
      if (!el) return;
      const box = el.getBoundingClientRect();
      const dx = e.clientX - (box.left + box.width / 2);
      const dy = e.clientY - (box.top + box.height * 0.45);
      const far = Math.hypot(dx, dy) || 1;
      const reach = Math.min(1, far / 120) * 4.6;
      el.style.setProperty('--look-x', `${((dx / far) * reach).toFixed(2)}px`);
      el.style.setProperty('--look-y', `${((dy / far) * reach).toFixed(2)}px`);
    };
    window.addEventListener('pointermove', look, { passive: true });
    window.addEventListener('keydown', wake);
    window.addEventListener('pointerdown', wake);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener('pointermove', look);
      window.removeEventListener('keydown', wake);
      window.removeEventListener('pointerdown', wake);
    };
  }, [saved.hidden]);

  const handleDown = (e: ReactPointerEvent<HTMLButtonElement>) => {
    const box = rootRef.current!.getBoundingClientRect();
    drag.current = { px: e.clientX, py: e.clientY, left: box.left, top: box.top, moved: false };
    e.currentTarget.setPointerCapture(e.pointerId);
  };
  const handleMove = (e: ReactPointerEvent<HTMLButtonElement>) => {
    const d = drag.current;
    const el = rootRef.current;
    if (!d || !el) return;
    const dx = e.clientX - d.px;
    const dy = e.clientY - d.py;
    if (!d.moved && Math.hypot(dx, dy) < 6) return;
    d.moved = true;
    // 位置按所在画面换算：手机上画面比窗口矮一截（底部有导航）
    const host = (el.offsetParent ?? document.body).getBoundingClientRect();
    const roomX = Math.max(1, host.width - el.offsetWidth);
    const roomY = Math.max(1, host.height - el.offsetHeight);
    const clamp = (v: number) => Math.min(1, Math.max(0, v));
    setBubble(null);
    setSaved((prev) => ({ ...prev, spot: { x: clamp((d.left + dx - host.left) / roomX), y: clamp((d.top + dy - host.top) / roomY) } }));
  };
  const handleUp = () => {
    if (drag.current?.moved) update({});
  };
  const handleClick = () => {
    const moved = drag.current?.moved;
    drag.current = null;
    if (moved) return;
    setHop((n) => n + 1);
    say(PAT_LINES[patCount.current++ % PAT_LINES.length], true);
  };

  if (saved.hidden) {
    return (
      <button type="button" className="pet-call link no-print" onClick={() => update({ hidden: false })}>
        叫{look.name}出来
      </button>
    );
  }

  const face = asleep && mood === 'idle' ? 'asleep' : mood;
  return (
    <div
      ref={rootRef}
      className="pet no-print"
      data-mood={face}
      data-side={saved.spot ? side : undefined}
      data-placed={saved.spot ? 'true' : undefined}
      data-low={(saved.spot && low) || undefined}
      style={
        saved.spot
          ? {
              left: `calc(${saved.spot.x} * (100% - var(--pet-w)))`,
              top: `calc(${saved.spot.y} * (100% - var(--pet-h)))`,
            }
          : undefined
      }
    >
      {bubble && (
        <div className="pet-bubble" role="status">
          <p>{bubble.text}</p>
          {bubble.menu && (
            <p className="pet-menu">
              <button
                type="button"
                className="link"
                onClick={() => {
                  const next = LOOKS[(LOOKS.indexOf(look) + 1) % LOOKS.length];
                  update({ look: next.key });
                  say(`我是${next.name}，接下来我陪你。`, true);
                }}
              >
                换个伙伴
              </button>
              {saved.spot && (
                <button type="button" className="link" onClick={() => update({ spot: null })}>
                  放回原位
                </button>
              )}
              <button type="button" className="link" onClick={() => update({ hidden: true })}>
                先收起来
              </button>
            </p>
          )}
        </div>
      )}
      <button
        type="button"
        className="pet-hit"
        aria-label={`${look.name}，陪你填资料的小伙伴，点一下说话，可以拖动`}
        onPointerDown={handleDown}
        onPointerMove={handleMove}
        onPointerUp={handleUp}
        onPointerCancel={() => (drag.current = null)}
        onClick={handleClick}
      >
        <span key={hop} className={hop > 0 ? 'pet-hop' : undefined}>
          <Figure look={look} face={face} />
        </span>
      </button>
    </div>
  );
}
