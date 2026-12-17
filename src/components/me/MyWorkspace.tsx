import { useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { openExchange } from '@/core/caseExchange';
import { hostOf, type HealthConsent } from '@/core/consent';
import type { FamilyMember } from '@/core/family';
import type { CaseFeedback } from '@/core/feedback';
import { buildKnowledgeTopics } from '@/core/knowledgeBase';
import type { Notice } from '@/core/notices';
import { toDateText, type Reminder } from '@/core/reminders';
import { DISCLAIMER_SECTIONS, PRIVACY_SECTIONS, type TextSection } from '@/core/serviceTexts';
import type { AiProviderProfile, CustomerFacts, ProductRecord, UnderwritingCaseRecord } from '@/core/types';
import { APP_VERSION } from '@/services/version';
import { useConsentGate } from '../client/useConsentGate';
import { getMyPlate, type MySection } from '../plate/palettes';
import { Plate } from '../plate/Plate';
import { warmPlates, type PlateHole } from '../plate/plateEngine';
import { ClearData, ConsentPanel } from './DataPanels';
import { Family } from './Family';
import { HelpCenter } from './HelpCenter';
import { MyFeedback } from './MyFeedback';
import { MyRecords, type MyRecordsProps } from './MyRecords';
import { NoticeList } from './NoticeList';
import { Reminders } from './Reminders';
import { Supplements, type SupplementAnswer } from './Supplements';
import { VersionInfo } from './VersionInfo';

const GROUPS = ['我的服务', '帮助与设置', '资料管理'] as const;

const ITEMS: Array<{ key: MySection; label: string; group: (typeof GROUPS)[number]; text: string }> = [
  { key: 'records', group: '我的服务', label: '咨询记录', text: '聊过、算过的每一次都在。可以接着聊，改信息再算，也可以看当时的意见书。' },
  { key: 'supplement', group: '我的服务', label: '补资料', text: '核保员还要看什么，会列成清单发到这里。照着填，或者上传复查报告。' },
  { key: 'reminders', group: '我的服务', label: '复查提醒', text: '被延期，或者想把指标调好了再来，就定个日子，到时提醒您。' },
  { key: 'family', group: '我的服务', label: '家人档案', text: '一人一份，给谁算就带上谁的，还能把全家放在一起比。' },
  { key: 'notices', group: '我的服务', label: '消息通知', text: '核保员复核了、要补资料、资料有改动、复查日子到了，都在这里说。' },
  { key: 'feedback', group: '我的服务', label: '我的评价', text: '每次试算都能打分、写两句，核保员看得到。' },
  { key: 'help', group: '帮助与设置', label: '帮助与客服', text: '常见的问题先在这里找，找不到再问人。' },
  { key: 'version', group: '帮助与设置', label: '版本与更新', text: '现在用的是哪一版，这一版改了什么，有没有新的。' },
  { key: 'privacy', group: '帮助与设置', label: '隐私协议', text: '记下了什么，存在哪里，什么时候会发出去。' },
  { key: 'disclaimer', group: '帮助与设置', label: '免责声明', text: '结论、规则、医学内容和人工智能，各自作数到什么程度。' },
  { key: 'consent', group: '资料管理', label: '健康信息同意', text: '同意过什么，一项一项列着，随时可以撤回。' },
  { key: 'clear', group: '资料管理', label: '清空我的资料', text: '没有账号可以注销，清空这台设备上的资料就等于注销。' },
];

/** 与首页、科普一致：圆钮所占的位置，圆点会绕着它排布 */
const OPEN_HOLE: PlateHole = { x: -0.8, y: 0.4, r: 0.165 };
const HOVER_INTENT_MS = 110;

interface MyWorkspaceProps extends Omit<MyRecordsProps, 'onSaveMember'> {
  notices: Notice[];
  readNotices: Set<string>;
  onReadNotices: (ids: string[]) => void;
  feedback: Record<string, CaseFeedback>;
  onSaveFeedback: (caseNo: string, feedback: CaseFeedback) => Promise<void>;
  consent: HealthConsent | null;
  onSaveConsent: (remote: boolean | null, hosts: string[]) => Promise<void>;
  voiceConsent: boolean;
  /** 已填密钥、会收到资料的模型服务 */
  remoteProviders: AiProviderProfile[];
  visionProvider: AiProviderProfile | null;
  offlineFallbackEnabled: boolean;
  onAnswerSupplement: (record: UnderwritingCaseRecord, answer: SupplementAnswer) => Promise<void>;
  reminders: Reminder[];
  onSaveReminder: (reminder: Reminder) => Promise<void>;
  onRemoveReminder: (id: string) => Promise<void>;
  onSaveMember: (relation: string, facts: CustomerFacts, id?: string) => Promise<void>;
  onRemoveMember: (id: string) => Promise<void>;
  onUseMember: (member: FamilyMember, product?: ProductRecord) => void;
  onRevokeConsent: () => Promise<void>;
  onRevokeVoice: () => Promise<void>;
  onClearAll: () => Promise<void>;
  /** 共用电脑时用完一次，收起当前对话回到首页 */
  onFinish: () => void;
}

function Article({ sections }: { sections: TextSection[] }) {
  return (
    <div className="max-w-[40em] space-y-8">
      {sections.map((s) => (
        <section key={s.title}>
          <h2 className="text-sub font-semibold">{s.title}</h2>
          {s.body.map((p) => (
            <p key={p} className="mt-2 leading-[1.85]">
              {p}
            </p>
          ))}
        </section>
      ))}
    </div>
  );
}

/** 「我的」：左边挑，右边的图跟着变；点开后左边是内容，右边换到别的项 */
export function MyWorkspace(props: MyWorkspaceProps) {
  const { cases, notices, readNotices, reminders, family, feedback, consent } = props;
  const [activeKey, setActiveKey] = useState<MySection>('records');
  const [reading, setReading] = useState(false);
  const [group, setGroup] = useState<(typeof GROUPS)[number] | null>(null);
  const [answerShown, setAnswerShown] = useState(false);
  const hoverTimer = useRef(0);
  const titleRef = useRef<HTMLHeadingElement | null>(null);
  const topics = useMemo(() => buildKnowledgeTopics(props.diseaseTrees), [props.diseaseTrees]);
  const { gate, dialog } = useConsentGate(props);

  const listed = ITEMS.filter((i) => !group || i.group === group);
  const remembered = ITEMS.find((i) => i.key === activeKey)!;
  const active = reading || listed.includes(remembered) ? remembered : listed[0];
  const { glyph, palette } = getMyPlate(active.key);

  const waiting = cases.filter((c) => openExchange(c)).length;
  const unread = notices.filter((n) => !readNotices.has(n.id)).length;
  const today = toDateText(new Date());
  const due = reminders.filter((r) => r.due <= today).length;
  const rated = cases.filter((c) => feedback[c.caseNo]).length;

  /** 列表右边的小字；todo 表示有事要办，一直显示 */
  const status: Partial<Record<MySection, { text: string; todo?: boolean }>> = {
    records: cases.length > 0 ? { text: `算过 ${cases.length} 次` } : undefined,
    supplement: waiting > 0 ? { text: `${waiting} 件等您补`, todo: true } : undefined,
    reminders: due > 0 ? { text: `${due} 个到日子了`, todo: true } : reminders.length > 0 ? { text: `${reminders.length} 个` } : undefined,
    family: family.length > 0 ? { text: `${family.length} 人` } : undefined,
    notices: unread > 0 ? { text: `${unread} 条未读`, todo: true } : undefined,
    feedback: rated > 0 ? { text: `评过 ${rated} 次` } : undefined,
    version: { text: APP_VERSION },
    consent: { text: consent ? '已同意' : '还没同意' },
  };

  useEffect(() => () => window.clearTimeout(hoverTimer.current), []);
  useEffect(() => setAnswerShown(false), [active.key]);
  useEffect(() => warmPlates(ITEMS.map((i) => getMyPlate(i.key).glyph), OPEN_HOLE), []);

  // 翻开一项时把焦点交给标题，读屏从标题念起；内容滚回开头
  useEffect(() => {
    if (!reading) return;
    titleRef.current?.focus({ preventScroll: true });
    titleRef.current?.closest('.stage')?.scrollTo({ top: 0 });
  }, [reading, activeKey]);

  useEffect(() => {
    if (!reading) return;
    const handleKey = (e: KeyboardEvent) => {
      // 正在填东西、或者上面还开着浮层时，Esc 归它们用
      const busy = document.querySelector('[role="dialog"], [role="alertdialog"], [role="listbox"]');
      const typing = (e.target as HTMLElement).closest?.('input, textarea');
      if (e.key === 'Escape' && !busy && !typing && !e.defaultPrevented) setReading(false);
    };
    window.addEventListener('keydown', handleKey, true);
    return () => window.removeEventListener('keydown', handleKey, true);
  }, [reading]);

  const schedulePreview = (key: MySection) => {
    window.clearTimeout(hoverTimer.current);
    hoverTimer.current = window.setTimeout(() => setActiveKey(key), HOVER_INTENT_MS);
  };
  const go = (key: MySection) => {
    window.clearTimeout(hoverTimer.current);
    setActiveKey(key);
    setReading(true);
  };

  const body: Record<MySection, () => ReactNode> = {
    records: () => <MyRecords {...props} onSaveMember={(relation, facts) => props.onSaveMember(relation, facts)} />,
    supplement: () => <Supplements {...props} topics={topics} onAnswer={props.onAnswerSupplement} />,
    reminders: () => (
      <Reminders
        cases={cases}
        reminders={reminders}
        onSave={props.onSaveReminder}
        onRemove={props.onRemoveReminder}
        onEditAgain={props.onEditAgain}
        onStart={props.onStart}
      />
    ),
    family: () => (
      <Family
        {...props}
        topics={topics}
        gate={(run) => gate(run)}
        onSave={props.onSaveMember}
        onRemove={props.onRemoveMember}
        onUse={props.onUseMember}
      />
    ),
    notices: () => <NoticeList notices={notices} read={readNotices} onRead={props.onReadNotices} onOpen={go} />,
    feedback: () => <MyFeedback cases={cases} feedback={feedback} onSave={props.onSaveFeedback} onStart={props.onStart} />,
    help: () => <HelpCenter salesCard={props.salesCard} />,
    version: () => <VersionInfo ruleCount={props.rules.length} />,
    privacy: () => <Article sections={PRIVACY_SECTIONS} />,
    disclaimer: () => <Article sections={DISCLAIMER_SECTIONS} />,
    consent: () => (
      <ConsentPanel
        consent={consent}
        voiceConsent={props.voiceConsent}
        services={Array.from(new Set(props.remoteProviders.map((p) => `${p.name}（${hostOf(p.baseUrl)}）`)))}
        onSetRemote={(remote) => props.onSaveConsent(remote, props.remoteProviders.map((p) => hostOf(p.baseUrl)))}
        onRevoke={props.onRevokeConsent}
        onRevokeVoice={props.onRevokeVoice}
        onGoClear={() => go('clear')}
      />
    ),
    clear: () => <ClearData caseCount={cases.length} onClear={props.onClearAll} />,
  };

  return (
    <div
      className="stage mine"
      data-stage={reading ? 'read' : 'pick'}
      style={{ '--stage-ground': palette.ground } as CSSProperties}
    >
      <div className="stage-field" style={{ backgroundColor: palette.ground }} />
      <div className="stage-plate">
        <Plate palette={palette} glyph={glyph} hole={reading ? null : OPEN_HOLE} lens label={`点阵图，图里藏着一个「${glyph}」字`} />
        <button
          type="button"
          disabled={reading}
          onClick={() => go(active.key)}
          className="disc stage-start"
          style={{
            left: `${(1 + OPEN_HOLE.x - OPEN_HOLE.r) * 50}%`,
            top: `${(1 + OPEN_HOLE.y - OPEN_HOLE.r) * 50}%`,
            width: `${OPEN_HOLE.r * 100}%`,
            height: `${OPEN_HOLE.r * 100}%`,
          }}
        >
          打开看看
        </button>
      </div>

      {!reading && (
        <>
          <section className="lore-browse">
            <h1 className="t-display lore-title">
              算过的，
              <br />
              都记得。
            </h1>
            <p key={active.key} className="lore-intro mine-intro rise">
              {active.text}
            </p>
            <div role="group" aria-label="按用处筛选" className="picker-filters lore-filters">
              {[null, ...GROUPS].map((g) => (
                <button key={g ?? '全部'} type="button" aria-pressed={group === g} onClick={() => setGroup(g)} className="picker-filter">
                  {g ?? '全部'}
                </button>
              ))}
            </div>
            <ul className="lore-list">
              {listed.map((item) => (
                <li key={item.key}>
                  <button
                    type="button"
                    aria-current={item.key === active.key || undefined}
                    onPointerEnter={() => schedulePreview(item.key)}
                    onPointerLeave={() => window.clearTimeout(hoverTimer.current)}
                    onFocus={() => setActiveKey(item.key)}
                    onClick={() => go(item.key)}
                    className="picker-item lore-item"
                  >
                    <span className="picker-name">{item.label}</span>
                    {status[item.key] && <small data-todo={status[item.key]!.todo || undefined}>{status[item.key]!.text}</small>}
                  </button>
                </li>
              ))}
            </ul>
            <p className="mine-foot">
              <button type="button" className="btn btn-sm" onClick={props.onFinish}>
                用完了，换下一位
              </button>
            </p>
          </section>
          <button type="button" onClick={() => setAnswerShown((v) => !v)} className="picker-riddle link">
            {answerShown ? `是「${glyph}」，${active.label}的${glyph}` : '看见图里的字了吗？'}
          </button>
        </>
      )}

      {reading && (
        <>
          <article key={active.key} className="lore-read">
            <div className="rise pb-[calc(64*var(--u))]">
              <button type="button" onClick={() => setReading(false)} className="link">
                回到我的
              </button>
              <h1 ref={titleRef} tabIndex={-1} className="t-display lore-name mine-name">
                {active.label}
              </h1>
              <div className="mt-5">{body[active.key]()}</div>
            </div>
          </article>

          <aside aria-label="我的其他项目" className="lore-side">
            <nav className="lore-side-scroll mine-nav">
              {ITEMS.map((item) => (
                <button
                  key={item.key}
                  type="button"
                  aria-current={item.key === active.key ? 'page' : undefined}
                  onClick={() => go(item.key)}
                  className="navitem"
                >
                  <span className="dot" />
                  {item.label}
                  {status[item.key]?.todo && <span className="text-fine font-semibold">{status[item.key]!.text}</span>}
                </button>
              ))}
            </nav>
            <p className="pb-7 pt-4">
              <button type="button" className="btn btn-sm" onClick={props.onFinish}>
                用完了，换下一位
              </button>
            </p>
          </aside>
        </>
      )}
      {dialog}
    </div>
  );
}
