import { useEffect, useMemo, useRef, useState } from 'react';
import { diffFacts } from '@/core/caseAudit';
import { hintForQuestion, lineForConclusion, lineForProgress, type CompanionMood } from '@/core/companionLines';
import { hostOf, mayUseRemote, needsConsent, type HealthConsent } from '@/core/consent';
import { evaluateUnderwriting } from '@/core/engine';
import type { CaseFeedback } from '@/core/feedback';
import { buildKnowledgeTopics } from '@/core/knowledgeBase';
import { formatLocalDateTime } from '@/core/localTime';
import { maskPhonesInText } from '@/core/normalizer';
import { styleGreeting, styleReply, type Persona } from '@/core/persona';
import { buildUnderwritingCaseRecord, maskFactsPhone } from '@/core/reportContract';
import { buildRuleLadders, compareProducts, findPastCases } from '@/core/similarCases';
import { OFFICIAL_EXAM_REPORT_TRUTH } from '@/core/seedData';
import {
  bindPendingYesNoAnswer,
  buildOpeningGreeting,
  computeNextDialogAction,
  createInitialDialogState,
  createInitialFacts,
  mergeCustomerFacts,
  type NextDialogAction,
} from '@/core/stateMachine';
import type {
  AiProviderProfile,
  CustomerFacts,
  DialogMachineState,
  DiseaseTreeRecord,
  MessageRecord,
  ProductRecord,
  RuleRecord,
  SalesCardConfig,
  SessionRecord,
  UnderwritingCaseRecord,
  UnderwritingDecision,
} from '@/core/types';
import { MEDICAL_KNOWLEDGE } from '@/core/seedData';
import {
  extractExamReportWithProvider,
  extractSlotsWithProvider,
  restyleReplyWithProvider,
  transcribeAudioWithProvider,
} from '@/services/aiClient';
import { parseUploadedExamFile } from '@/services/pdfExamParser';
import { repository } from '@/services/repository';
import {
  isVoiceCaptureSupported,
  startVoiceRecording,
  type VoiceRecording,
} from '@/services/voice';
import { Companion } from './client/Companion';
import { ConsentDialog } from './client/ConsentDialog';
import { ConsultThread, type VoiceInputState } from './client/ConsultThread';
import { ConfirmDialog } from './ui/ConfirmDialog';
import { listFactSlots } from './client/factSlots';
import { PersonaPicker } from './client/PersonaPicker';
import { ProductPicker } from './client/ProductPicker';
import { ConsultationExportModal } from './ConsultationExportModal';
import { DecisionResultPanel } from './DecisionResultPanel';
import { FactsConfirmationCard } from './FactsConfirmationCard';
import type { FamilyMember } from '@/core/family';
import { findImprovements } from '@/core/improvement';
import type { Reminder } from '@/core/reminders';
import { getConclusionPlate, getProductPlate } from './plate/palettes';
import { Plate } from './plate/Plate';
import { loadPlateGlyphs, warmPlates, type PlateHole } from './plate/plateEngine';

/** 从「我的」回来：接着改这一次、带着信息去算（没指定产品就先挑），或者把没聊完的聊完 */
export type ResumeTarget =
  | { mode: 'edit'; record: UnderwritingCaseRecord }
  | { mode: 'carry'; facts: CustomerFacts; from: string; product?: ProductRecord }
  | { mode: 'continue'; session: SessionRecord };
export type ResumeRequest = ResumeTarget & { key: number };

/** 要先征得同意才能做的事：同意后接着做，不用客户再点一遍 */
type Gated =
  | { kind: 'start'; product: ProductRecord; carry: CarriedFacts | null }
  | { kind: 'turn'; text: string; isTreeOption: boolean }
  | { kind: 'file'; file: File }
  | { kind: 'sample' }
  | { kind: 'evaluate' };

/** 换产品时带过去的信息，以及它来自哪一次咨询 */
interface CarriedFacts {
  facts: CustomerFacts;
  from: string;
}

interface ClientWorkspaceProps {
  /** 本机台账，用来找复核过的类似案件、同步核保员的复核结果 */
  cases: UnderwritingCaseRecord[];
  resume: ResumeRequest | null;
  products: ProductRecord[];
  rules: RuleRecord[];
  diseaseTrees: DiseaseTreeRecord[];
  activeChatProvider: AiProviderProfile | null;
  activeVisionProvider: AiProviderProfile | null;
  offlineFallbackEnabled: boolean;
  salesCard: SalesCardConfig;
  onSaveSalesCard: (card: SalesCardConfig) => Promise<void>;
  onCaseCreated: (created: UnderwritingCaseRecord) => void;
  onJumpToAdminCases: () => void;
  /** 语音识别模型（为空时不提供语音输入），使用“对话在用”那组的接口地址与密钥 */
  asrModel?: string;
  /** 客户是否已同意把语音发送到识别服务 */
  voiceConsent?: boolean;
  onGrantVoiceConsent?: () => Promise<void>;
  /** 助手的说话风格 */
  persona: Persona;
  onPersonaChange: (persona: Persona) => Promise<void>;
  consent: HealthConsent | null;
  /** remote 为 null 表示现在没接模型，没有问 */
  onSaveConsent: (remote: boolean | null, hosts: string[]) => Promise<void>;
  feedback: Record<string, CaseFeedback>;
  onSaveFeedback: (caseNo: string, feedback: CaseFeedback) => Promise<void>;
  /** 刚在「我的」里删掉的咨询：正开着的就收起来，免得又存回去 */
  closedSessionId: string | null;
  reminders: Reminder[];
  onSaveReminder: (reminder: Reminder) => Promise<void>;
  onRemoveReminder: (id: string) => Promise<void>;
  family: FamilyMember[];
  onSaveMember: (relation: string, facts: CustomerFacts) => Promise<void>;
}

/** 语音识别的专业词上下文：知识库里的病名与核保常用词 */
const VOICE_HOTWORDS = Array.from(
  new Set([
    'TI-RADS',
    'BI-RADS',
    '收缩压',
    '舒张压',
    '空腹血糖',
    '糖化血红蛋白',
    '小三阳',
    '大三阳',
    '并发症',
    ...MEDICAL_KNOWLEDGE.filter((e) => !e.references_only).map((e) => e.name),
  ])
).slice(0, 60);

const PRODUCT_CATEGORIES = ['全部', '健康险', '重疾险', '寿险', '意外险', '防癌险'] as const;

/** 选品画面里「开始预核保」按钮所占的位置，圆点会绕着它排布 */
const START_HOLE: PlateHole = { x: -0.8, y: 0.4, r: 0.165 };

function makeId(prefix: string): string {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
}

export function ClientWorkspace({
  cases,
  resume,
  products,
  rules,
  diseaseTrees,
  activeChatProvider,
  activeVisionProvider,
  offlineFallbackEnabled,
  salesCard,
  onSaveSalesCard,
  onCaseCreated,
  onJumpToAdminCases,
  asrModel = '',
  voiceConsent = false,
  onGrantVoiceConsent,
  persona,
  onPersonaChange,
  consent,
  onSaveConsent,
  feedback,
  onSaveFeedback,
  closedSessionId,
  reminders,
  onSaveReminder,
  onRemoveReminder,
  family,
  onSaveMember,
}: ClientWorkspaceProps) {
  const [category, setCategory] = useState<string>('全部');
  const [productQuery, setProductQuery] = useState('');
  const [gated, setGated] = useState<Gated | null>(null);
  const [personaOpen, setPersonaOpen] = useState(false);

  // 没同意发送之前，接了模型也只在本机识别
  const remoteProviders = [activeChatProvider, activeVisionProvider].filter((p) => p?.apiKey.trim());
  const remoteHosts = remoteProviders.map((p) => hostOf(p!.baseUrl));
  const remoteOk = mayUseRemote(consent, remoteHosts);
  const chatProvider = remoteOk ? activeChatProvider : null;
  const visionProvider = remoteOk ? activeVisionProvider : null;
  const [voiceState, setVoiceState] = useState<VoiceInputState>('idle');
  const [voiceConsentOpen, setVoiceConsentOpen] = useState(false);
  const recordingRef = useRef<VoiceRecording | null>(null);
  const [previewId, setPreviewId] = useState<string | null>(null);
  const [selectedProduct, setSelectedProduct] = useState<ProductRecord | null>(null);

  const [sessionId, setSessionId] = useState<string>('');
  const [messages, setMessages] = useState<MessageRecord[]>([]);
  const [facts, setFacts] = useState<CustomerFacts>(createInitialFacts());
  const [machineState, setMachineState] = useState<DialogMachineState>(createInitialDialogState());
  const [turnCount, setTurnCount] = useState(0);

  const [inputText, setInputText] = useState('');
  const [busyText, setBusyText] = useState<string | null>(null);
  const [providerNotice, setProviderNotice] = useState<string | null>(null);

  const [decision, setDecision] = useState<UnderwritingDecision | null>(null);
  const [savedCase, setSavedCase] = useState<UnderwritingCaseRecord | null>(null);
  const [rightTab, setRightTab] = useState<'confirm' | 'result'>('confirm');
  const [exportOpen, setExportOpen] = useState(false);
  /** 手机上对话和信息卡一次只显示一个；电脑上并排，不受影响 */
  const [panel, setPanel] = useState<'chat' | 'card'>('chat');
  const [carried, setCarried] = useState<CarriedFacts | null>(null);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const confirmButtonRef = useRef<HTMLButtonElement | null>(null);

  const visibleProducts = useMemo(() => {
    const word = productQuery.trim().toLowerCase();
    return products.filter(
      (p) =>
        p.enabled &&
        (category === '全部' || p.productType === category) &&
        `${p.name} ${p.productType} ${p.summary} ${p.code}`.toLowerCase().includes(word)
    );
  }, [products, category, productQuery]);

  useEffect(() => {
    const glyphs = visibleProducts.map((p) => getProductPlate(p).glyph);
    let stop: (() => void) | undefined;
    let left = false;
    void loadPlateGlyphs(glyphs.join('')).then(() => {
      if (!left) stop = warmPlates(glyphs, START_HOLE);
    });
    return () => {
      left = true;
      stop?.();
    };
  }, [visibleProducts]);

  /** 助手这一句的附带信息；ask 留着给客户换风格时重说 */
  const replyMeta = (action: NextDialogAction, before: CustomerFacts, after: CustomerFacts): MessageRecord['meta'] => ({
    aiTag: true,
    quickOptions: action.quickOptions,
    activeDiseaseTree: action.activeDiseaseTree || undefined,
    activeTreeQuestion: action.activeTreeQuestion || undefined,
    showConfirmCard: action.showConfirmCard,
    factChanges: diffFacts(before, after),
    ask: { ...action.ask, standard: action.assistantPrompt },
  });

  const startNewSession = async (product: ProductRecord, carry: CarriedFacts | null = null) => {
    const newSessionId = makeId('SES');
    const initFacts = carry?.facts ?? createInitialFacts();
    // 带着信息换产品：先看看新产品还缺什么，缺的才问
    const action = carry
      ? computeNextDialogAction({
          productType: product.productType,
          facts: initFacts,
          state: createInitialDialogState(),
          turnCount: 0,
          rules,
          diseaseTrees,
        })
      : null;
    const initState = action?.nextState ?? createInitialDialogState();
    const now = formatLocalDateTime();
    const greeting: MessageRecord = {
      id: makeId('MSG'),
      sessionId: newSessionId,
      role: 'assistant',
      content: styleGreeting(persona, buildOpeningGreeting(product.name)),
      meta: { aiTag: true },
      createdAt: now,
    };
    const opening: MessageRecord[] = [greeting];
    if (carry && action) {
      opening.push(
        {
          id: makeId('MSG'),
          sessionId: newSessionId,
          role: 'user',
          content: `沿用「${carry.from}」填过的信息`,
          meta: {},
          createdAt: now,
        },
        {
          id: makeId('MSG'),
          sessionId: newSessionId,
          role: 'assistant',
          content: `之前填的信息都带过来了。\n${styleReply(persona, action.ask, action.assistantPrompt)}`,
          meta: replyMeta(action, createInitialFacts(), initFacts),
          createdAt: now,
        }
      );
    }

    setCarried(null);
    setPanel('chat');
    setInputText('');
    setSelectedProduct(product);
    setSessionId(newSessionId);
    setFacts(initFacts);
    setMachineState(initState);
    setTurnCount(0);
    setMessages(opening);
    setDecision(null);
    setSavedCase(null);
    setRightTab('confirm');
    setProviderNotice(null);

    const sessionRec: SessionRecord = {
      id: newSessionId,
      productCode: product.code,
      productName: product.name,
      productType: product.productType,
      customerName: '匿名客户',
      customerPhone: '',
      status: 'collecting',
      turnCount: 0,
      facts: initFacts,
      state: initState,
      createdAt: now,
      updatedAt: now,
    };
    await repository.upsertSession(sessionRec);
    for (const msg of opening) await repository.appendMessage(msg);
  };

  /** 接着以前的一次咨询改信息：还是同一次咨询，重新确认后记作下一次 */
  const reopenRecord = async (record: UnderwritingCaseRecord) => {
    const product = products.find((p) => p.code === record.productCode);
    if (!product) return;
    const history = await repository.listMessages(record.sessionId);
    const note: MessageRecord = {
      id: makeId('MSG'),
      sessionId: record.sessionId,
      role: 'assistant',
      content: '上次的信息都在。哪里变了，直接在信息卡上改，或者告诉我都行。\n改好后点**确认无误并获取预核保结论**，就会再算一次。',
      meta: { aiTag: true, showConfirmCard: true },
      createdAt: formatLocalDateTime(),
    };
    setCarried(null);
    setInputText('');
    setSelectedProduct(product);
    setSessionId(record.sessionId);
    setFacts(record.facts);
    setMachineState({ ...createInitialDialogState(), stage: 'ready_to_confirm' });
    setTurnCount(0);
    setMessages([...history, note]);
    setDecision(null);
    setSavedCase(null);
    setRightTab('confirm');
    setPanel('card');
    setProviderNotice(null);
    await repository.appendMessage(note);
  };

  /** 把没聊完的接着聊：对话、已填的信息、问到哪一步都还在 */
  const continueSession = async (session: SessionRecord) => {
    const product = products.find((p) => p.code === session.productCode);
    if (!product) return;
    const history = await repository.listMessages(session.id);
    setCarried(null);
    setInputText('');
    setSelectedProduct(product);
    setSessionId(session.id);
    setFacts(session.facts);
    setMachineState(session.state);
    setTurnCount(session.turnCount);
    setMessages(history);
    setDecision(null);
    setSavedCase(null);
    setRightTab('confirm');
    setPanel('chat');
    setProviderNotice(null);
  };

  useEffect(() => {
    if (!closedSessionId || closedSessionId !== sessionId) return;
    setSelectedProduct(null);
    setSessionId('');
    setCarried(null);
  }, [closedSessionId, sessionId]);

  const resumeKey = resume?.key;
  useEffect(() => {
    if (!resume) return;
    if (resume.mode === 'continue') {
      void continueSession(resume.session);
    } else if (resume.mode === 'edit') {
      void reopenRecord(resume.record);
    } else {
      const carry = { facts: resume.facts, from: resume.from };
      setCarried(carry);
      setSelectedProduct(null);
      if (resume.product) gate({ kind: 'start', product: resume.product, carry });
    }
    // 只在客户从「我的」点过来时执行一次
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [resumeKey]);

  const persistSessionProgress = async (
    product: ProductRecord,
    sid: string,
    nextFacts: CustomerFacts,
    nextState: DialogMachineState,
    nextTurn: number,
    status: SessionRecord['status']
  ) => {
    const now = formatLocalDateTime();
    await repository.upsertSession({
      id: sid,
      productCode: product.code,
      productName: product.name,
      productType: product.productType,
      customerName: nextFacts.customerName || '匿名客户',
      customerPhone: maskFactsPhone(nextFacts).customerPhone || '',
      status,
      turnCount: nextTurn,
      facts: maskFactsPhone(nextFacts),
      state: nextState,
      createdAt: now,
      updatedAt: now,
    });
  };

  // 在信息卡上手动改的也记下来，没聊完就离开时不丢
  useEffect(() => {
    if (!selectedProduct || !sessionId || turnCount === 0 || savedCase) return;
    const timer = window.setTimeout(
      () =>
        void persistSessionProgress(
          selectedProduct,
          sessionId,
          facts,
          machineState,
          turnCount,
          machineState.stage === 'ready_to_confirm' ? 'confirming' : 'collecting'
        ),
      800
    );
    return () => window.clearTimeout(timer);
    // 对话推进时已经各自存过，这里只管信息卡上的改动
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [facts, savedCase]);

  const handleSendUserTurn = async (text: string, isTreeOptionClick = false) => {
    if (!selectedProduct || !text.trim() || busyText) return;
    const cleanText = text.trim();
    const now = formatLocalDateTime();

    const userMsg: MessageRecord = {
      id: makeId('MSG'),
      sessionId,
      role: 'user',
      content: maskPhonesInText(cleanText),
      meta: {},
      createdAt: now,
    };
    setMessages((prev) => [...prev, userMsg]);
    setInputText('');
    setBusyText('正在解析健康信息并匹配追问路径…');
    await repository.appendMessage(userMsg);

    try {
      let nextFacts = facts;

      // 若当前正处于 13 种疾病精细追问树节点且用户点击了快捷选项（或回复内容恰好匹配选项）
      if (machineState.activeTreeDisease && isTreeOptionClick) {
        const diseaseKey = machineState.activeTreeDisease;
        const existingPath = nextFacts.treeAnswers[diseaseKey] || [];
        nextFacts = mergeCustomerFacts(nextFacts, {
          treeAnswers: {
            ...nextFacts.treeAnswers,
            [diseaseKey]: [...existingPath, cleanText],
          },
        });
        setProviderNotice('精细核保决策树确定性推进');
      } else {
        const extracted = await extractSlotsWithProvider({
          profile: chatProvider,
          offlineFallbackEnabled,
          userText: cleanText,
          currentFacts: facts,
          productName: selectedProduct.name,
          rules,
        });
        // 上一轮单独追问了是/否槽位时，「否」「没有」等简短答复或快捷按钮直接落到该槽位
        nextFacts = mergeCustomerFacts(facts, {
          ...extracted.factsPatch,
          ...bindPendingYesNoAnswer(cleanText, machineState),
        });
        setProviderNotice(
          extracted.warning
            ? `${extracted.providerLabel}（${extracted.warning}）`
            : extracted.providerLabel
        );
      }

      const nextTurn = turnCount + 1;
      const action = computeNextDialogAction({
        productType: selectedProduct.productType,
        facts: nextFacts,
        state: machineState,
        turnCount: nextTurn,
        rules,
        diseaseTrees,
      });

      const assistantMsg: MessageRecord = {
        id: makeId('MSG'),
        sessionId,
        role: 'assistant',
        content: isTreeOptionClick
          ? // 点选项要立刻有下一题，不等模型改写
            styleReply(persona, action.ask, action.assistantPrompt)
          : await restyleReplyWithProvider({
              profile: chatProvider,
              persona,
              ask: action.ask,
              standardText: action.assistantPrompt,
              customerText: cleanText,
            }),
        meta: replyMeta(action, facts, nextFacts),
        createdAt: formatLocalDateTime(),
      };

      setFacts(nextFacts);
      setMachineState(action.nextState);
      setTurnCount(nextTurn);
      setMessages((prev) => [...prev, assistantMsg]);
      if (action.showConfirmCard) {
        setRightTab('confirm');
      }

      await repository.appendMessage(assistantMsg);
      await persistSessionProgress(
        selectedProduct,
        sessionId,
        nextFacts,
        action.nextState,
        nextTurn,
        action.showConfirmCard ? 'confirming' : 'collecting'
      );
    } finally {
      setBusyText(null);
    }
  };

  const applyExamReportExtraction = async (params: {
    fileName: string;
    extractedText: string;
    pageImagesBase64: string[];
    pageCount: number;
    loadOfficialSample?: boolean;
  }) => {
    if (!selectedProduct) return;
    const now = formatLocalDateTime();
    const userMsg: MessageRecord = {
      id: makeId('MSG'),
      sessionId,
      role: 'user',
      content: `已上传体检报告：《${params.fileName}》（共 ${params.pageCount} 页）`,
      meta: { attachmentName: params.fileName },
      createdAt: now,
    };
    setMessages((prev) => [...prev, userMsg]);
    await repository.appendMessage(userMsg);

    const extracted = await extractExamReportWithProvider({
      profile: visionProvider || chatProvider,
      offlineFallbackEnabled,
      fileName: params.fileName,
      extractedPdfText: params.extractedText,
      pageImagesBase64: params.pageImagesBase64,
      rules,
      loadOfficialSample: params.loadOfficialSample,
    });

    const reportFacts = extracted.factsPatch;
    const nextFacts = mergeCustomerFacts(facts, reportFacts);
    const nextTurn = turnCount + 1;
    const action = computeNextDialogAction({
      productType: selectedProduct.productType,
      facts: nextFacts,
      state: machineState,
      turnCount: nextTurn,
      rules,
      diseaseTrees,
    });

    const highlightLines = [
      extracted.reviewNotice
        ? `体检报告《${params.fileName}》未能完整识别（${extracted.providerLabel}）：`
        : `已完成体检报告《${params.fileName}》解析（${extracted.providerLabel}）：`,
      (reportFacts.heightCm || reportFacts.weightKg) && nextFacts.heightCm && nextFacts.weightKg
        ? `· 体格指标：身高 ${nextFacts.heightCm}cm，体重 ${nextFacts.weightKg}kg，BMI ${nextFacts.bmi ?? '-'}`
        : null,
      reportFacts.systolicBp && reportFacts.diastolicBp
        ? `· 血压：${reportFacts.systolicBp}/${reportFacts.diastolicBp} mmHg`
        : null,
      reportFacts.rawAnomalies?.length
        ? `· 检出阳性异常：${reportFacts.rawAnomalies.join('、')}`
        : null,
      extracted.reviewNotice ? `· ${extracted.reviewNotice}` : null,
      // 远端识别成功但有被拦下的内容（如报告里找不到依据的病名）时，让客户也看得到
      extracted.usedRemoteAi && extracted.warning ? `· 提示：${extracted.warning}` : null,
      '',
      styleReply(persona, action.ask, action.assistantPrompt),
    ]
      .filter((l) => l !== null)
      .join('\n');

    const assistantMsg: MessageRecord = {
      id: makeId('MSG'),
      sessionId,
      role: 'assistant',
      content: highlightLines,
      meta: replyMeta(action, facts, nextFacts),
      createdAt: formatLocalDateTime(),
    };

    setFacts(nextFacts);
    setMachineState(action.nextState);
    setTurnCount(nextTurn);
    setProviderNotice(
      extracted.warning
        ? `${extracted.providerLabel}（${extracted.warning}）`
        : extracted.providerLabel
    );
    setMessages((prev) => [...prev, assistantMsg]);
    setRightTab('confirm');

    await repository.appendMessage(assistantMsg);
    await persistSessionProgress(
      selectedProduct,
      sessionId,
      nextFacts,
      action.nextState,
      nextTurn,
      action.showConfirmCard ? 'confirming' : 'collecting'
    );
  };

  // ---------- 语音输入：录音 → 语音识别 → 填进输入框，由客户核对后再发送 ----------
  const voiceAvailable = Boolean(asrModel && activeChatProvider?.apiKey.trim());

  const startRecording = async () => {
    try {
      recordingRef.current = await startVoiceRecording(() => void stopRecording());
      setVoiceState('recording');
      setProviderNotice('正在听，说完点一下麦克风结束（最长 60 秒）');
    } catch (err) {
      const denied = err instanceof DOMException && (err.name === 'NotAllowedError' || err.name === 'SecurityError');
      setProviderNotice(
        denied
          ? '没有拿到麦克风权限。可以在系统设置里允许使用麦克风，或按 Win + H 用 Windows 自带听写输入。'
          : `无法开始录音：${err instanceof Error ? err.message : String(err)}`
      );
      setVoiceState('idle');
    }
  };

  const stopRecording = async () => {
    const rec = recordingRef.current;
    if (!rec || !activeChatProvider) return;
    recordingRef.current = null;
    setVoiceState('transcribing');
    setProviderNotice('正在把语音转成文字…');
    try {
      const audioDataUrl = await rec.stop();
      const result = await transcribeAudioWithProvider({
        profile: activeChatProvider,
        model: asrModel,
        audioDataUrl,
        hotwords: VOICE_HOTWORDS,
      });
      if (result.ok) {
        setInputText((prev) => (prev.trim() ? `${prev.trim()}，${result.text}` : result.text));
        setProviderNotice(`语音已转成文字（${asrModel}），请核对后发送`);
      } else {
        setProviderNotice(`语音识别失败：${result.error}。也可以按 Win + H 用 Windows 自带听写。`);
      }
    } catch (err) {
      setProviderNotice(`语音处理失败：${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setVoiceState('idle');
    }
  };

  const handleVoiceToggle = () => {
    if (voiceState === 'recording') {
      void stopRecording();
      return;
    }
    if (voiceState !== 'idle' || busyText) return;
    if (!voiceAvailable) {
      setProviderNotice('语音输入需要先在“接入模型”里接入支持语音识别的服务（如阿里云百炼）。也可以按 Win + H 用 Windows 自带听写。');
      return;
    }
    if (!voiceConsent) {
      setVoiceConsentOpen(true);
      return;
    }
    void startRecording();
  };

  // 离开页面时放弃未结束的录音，释放麦克风
  useEffect(() => () => recordingRef.current?.cancel(), []);

  const handleFileChange = async (file: File | undefined) => {
    if (!file || !selectedProduct || busyText) return;
    setBusyText(`正在解析体检文件《${file.name}》（提取文本层与高清页面图像）…`);
    try {
      const parsed = await parseUploadedExamFile(file);
      await applyExamReportExtraction(parsed);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setProviderNotice(`文件解析失败：${msg}`);
    } finally {
      setBusyText(null);
    }
  };

  const handleLoadOfficialSample = async () => {
    if (!selectedProduct || busyText) return;
    setBusyText('正在载入官方爱康国宾《体检报告.pdf》结构化样本…');
    try {
      await applyExamReportExtraction({
        fileName: OFFICIAL_EXAM_REPORT_TRUTH.fileName,
        extractedText: '',
        pageImagesBase64: [],
        pageCount: 8,
        loadOfficialSample: true,
      });
    } finally {
      setBusyText(null);
    }
  };

  const handleConfirmEvaluate = async () => {
    if (!selectedProduct) return;
    const result = evaluateUnderwriting({
      productType: selectedProduct.productType,
      facts,
      rules,
      diseaseTrees,
    });

    const caseNo = `UW-${Date.now().toString().slice(-8)}`;
    const taskId = `TASK-${Math.floor(1000 + Math.random() * 9000)}`;
    const record = buildUnderwritingCaseRecord({
      caseNo,
      sessionId,
      taskId,
      product: selectedProduct,
      facts,
      decision: result,
      messages,
    });

    const created = await repository.createCase(record);
    onCaseCreated(created);

    const summaryMsg: MessageRecord = {
      id: makeId('MSG'),
      sessionId,
      role: 'assistant',
      content: [
        `【预核保结论】${result.finalConclusion}${result.transferToHuman ? '（建议转人工复核）' : ''}`,
        result.extraRateInfo !== '-' ? `· 加费信息：${result.extraRateInfo}` : null,
        result.exclusionPartsText !== '-' ? `· 除外部位：${result.exclusionPartsText}` : null,
        result.deferMonthsInfo !== '-' ? `· 延期月数：${result.deferMonthsInfo}` : null,
        result.matchedRules.length > 0
          ? `· 命中依据：${result.matchedRules.map((r) => `[${r.ruleCode}] ${r.ruleName}`).join('；')}`
          : '· 命中依据：未触发加费/除外/延期/拒保限制规则',
        '',
        '详细医学科普、所需资料清单及咨询单导出请在结论页查看；案件已自动同步留痕至「核保工作台」。',
        result.disclaimer,
      ]
        .filter(Boolean)
        .join('\n'),
      meta: { aiTag: true, decisionSnapshot: result },
      createdAt: formatLocalDateTime(),
    };

    const doneState: DialogMachineState = { ...machineState, stage: 'completed' };
    setDecision(result);
    setSavedCase(created);
    setMachineState(doneState);
    setRightTab('result');
    setMessages((prev) => [...prev, summaryMsg]);

    await repository.appendMessage(summaryMsg);
    await persistSessionProgress(selectedProduct, sessionId, facts, doneState, turnCount, 'completed');
  };

  /** 换个助手：马上用新的口气把眼下这一问重说一遍，问的内容和选项不变 */
  const handlePersonaChange = async (next: Persona) => {
    setPersonaOpen(false);
    if (next.key === persona.key) return;
    await onPersonaChange(next);
    const last = messages[messages.length - 1];
    if (!sessionId || !last || last.role !== 'assistant') return;
    const ask = last.meta.ask;
    const note: MessageRecord = {
      id: makeId('MSG'),
      sessionId,
      role: 'assistant',
      content: [next.hello, ask ? styleReply(next, ask, ask.standard) : last.meta.decisionSnapshot ? '' : '想从哪里说起都可以。']
        .filter(Boolean)
        .join('\n'),
      meta: { ...last.meta, aiTag: true, factChanges: undefined, decisionSnapshot: undefined },
      createdAt: formatLocalDateTime(),
    };
    setMessages((prev) => [...prev, note]);
    await repository.appendMessage(note);
  };

  // ---------- 健康信息同意：没同意过、或者接了新的模型服务，先问再做 ----------
  const askConsent = needsConsent(consent, remoteHosts);
  const run = (g: Gated) => {
    if (g.kind === 'start') void startNewSession(g.product, g.carry);
    else if (g.kind === 'turn') void handleSendUserTurn(g.text, g.isTreeOption);
    else if (g.kind === 'file') void handleFileChange(g.file);
    else if (g.kind === 'sample') void handleLoadOfficialSample();
    else void handleConfirmEvaluate();
  };
  const gate = (g: Gated) => {
    if (askConsent) setGated(g);
    else run(g);
  };
  useEffect(() => {
    if (!gated || askConsent) return;
    setGated(null);
    run(gated);
    // 只在客户刚同意时接着做
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [consent]);

  // ============================================================================
  // 舞台：选品、问询、结论三幕共用同一张点阵图，靠底色与位置切换
  // ============================================================================
  const stage = !selectedProduct
    ? 'pick'
    : rightTab === 'result' && decision
      ? 'verdict'
      : 'consult';

  const activeProduct =
    visibleProducts.find((p) => p.id === previewId) ?? visibleProducts[0] ?? null;
  const shownProduct = selectedProduct ?? activeProduct ?? products[0] ?? null;
  const productPlate = shownProduct ? getProductPlate(shownProduct) : getConclusionPlate('转人工');
  const verdictPlate = decision ? getConclusionPlate(decision.finalConclusion) : null;
  const palette = stage === 'verdict' && verdictPlate ? verdictPlate.palette : productPlate.palette;

  const topics = useMemo(() => buildKnowledgeTopics(diseaseTrees), [diseaseTrees]);
  const slots = listFactSlots(facts);
  const knownCount = slots.filter((s) => s.known).length;
  const countRules = (productType: string) =>
    rules.filter((r) => r.enabled && r.productType === productType).length;

  // 现在确认会转人工、但原因只是信息不全：提前告诉客户补什么就能直接出结论
  const factsReady = machineState.stage === 'ready_to_confirm' || knownCount === slots.length;
  const fillable = useMemo(() => {
    if (!selectedProduct || !factsReady) return [];
    const { transferItems } = evaluateUnderwriting({ productType: selectedProduct.productType, facts, rules, diseaseTrees });
    if (transferItems.length === 0 || transferItems.some((t) => t.kind !== 'missing_info')) return [];
    return transferItems.map((t) => t.text.split('，')[0]);
  }, [selectedProduct, factsReady, facts, rules, diseaseTrees]);

  const similar = useMemo(() => {
    if (!decision || !selectedProduct) return null;
    return {
      products: compareProducts({ facts, products, currentProductId: selectedProduct.id, rules, diseaseTrees }),
      ladders: buildRuleLadders({ facts, productType: selectedProduct.productType, rules, diseaseTrees }),
      past: findPastCases({ facts, productType: selectedProduct.productType, sessionId, cases }),
    };
  }, [decision, selectedProduct, facts, products, rules, diseaseTrees, sessionId, cases]);

  // 以后怎样会更好：已经是标准体就没有这一章
  const improvements = useMemo(() => {
    if (!decision || !selectedProduct) return null;
    if (decision.finalConclusion === '标准体承保' && !decision.transferToHuman) return null;
    return findImprovements({ facts, productType: selectedProduct.productType, rules, diseaseTrees });
  }, [decision, selectedProduct, facts, rules, diseaseTrees]);

  // 核保员在后台复核过之后，结论页跟着更新
  const liveCase = savedCase && (cases.find((c) => c.caseNo === savedCase.caseNo) ?? savedCase);

  const lastMessage = messages[messages.length - 1];
  const companionLine = (() => {
    if (stage === 'pick') {
      return carried
        ? { id: 'carry', text: '信息我都带着呢，挑一款就能接着算。' }
        : { id: 'pick', text: '先挑一款想看的。选错了也没事，换产品不用重新填。' };
    }
    if (stage === 'verdict' && decision) {
      return { id: `done-${savedCase?.caseNo}`, text: lineForConclusion(decision.finalConclusion, decision.transferToHuman) };
    }
    if (!lastMessage || lastMessage.role !== 'assistant') return null;
    const asked = Array.from(lastMessage.content.matchAll(/\*\*(.+?)\*\*/g)).map((m) => m[1]).join('、');
    const hint = turnCount > 0 || messages.length > 1 ? hintForQuestion(asked) : null;
    return { id: lastMessage.id, text: hint ?? lineForProgress(knownCount, slots.length) };
  })();
  const companionMood: CompanionMood = busyText
    ? 'thinking'
    : voiceState === 'recording' || (stage === 'consult' && inputText.trim())
      ? 'listening'
      : stage === 'verdict' && decision
        ? decision.finalConclusion === '标准体承保'
          ? 'happy'
          : ['拒保', '延期承保', '转人工'].includes(decision.finalConclusion)
            ? 'caring'
            : 'idle'
        : 'idle';

  const plateGlyph =
    stage === 'pick' ? productPlate.glyph : stage === 'verdict' ? verdictPlate!.glyph : null;
  const plateLabel = plateGlyph
    ? `点阵图，图里藏着一个「${plateGlyph}」字`
    : `点阵图，已随采集进度上色 ${knownCount} / ${slots.length}`;

  return (
    <div
      className="stage"
      data-stage={stage}
      data-panel={panel}
      data-ready={machineState.stage === 'ready_to_confirm' || undefined}
      style={{ '--stage-ground': palette.ground } as React.CSSProperties}
    >
      <div className="stage-field" style={{ backgroundColor: palette.ground }} />
      <div className="stage-plate">
        <Plate
          palette={palette}
          glyph={plateGlyph}
          reveal={stage === 'consult' ? knownCount / slots.length : 1}
          hole={stage === 'pick' && activeProduct ? START_HOLE : null}
          lens={stage !== 'consult'}
          label={plateLabel}
        />
        <button
          type="button"
          disabled={stage !== 'pick' || !activeProduct}
          onClick={() => activeProduct && gate({ kind: 'start', product: activeProduct, carry: carried })}
          className="disc stage-start"
          style={{
            left: `${(1 + START_HOLE.x - START_HOLE.r) * 50}%`,
            top: `${(1 + START_HOLE.y - START_HOLE.r) * 50}%`,
            width: `${START_HOLE.r * 100}%`,
            height: `${START_HOLE.r * 100}%`,
          }}
        >
          开始预核保
        </button>
      </div>

      {stage === 'pick' && (
        <ProductPicker
          products={visibleProducts}
          categories={PRODUCT_CATEGORIES}
          category={category}
          active={activeProduct}
          activeGlyph={productPlate.glyph}
          activeRuleCount={activeProduct ? countRules(activeProduct.productType) : 0}
          onCategoryChange={setCategory}
          query={productQuery}
          onQueryChange={setProductQuery}
          onPreview={(p) => setPreviewId(p.id)}
          onStart={(p) => gate({ kind: 'start', product: p, carry: carried })}
          carriedFrom={carried?.from ?? null}
          onDropCarried={() => setCarried(null)}
        />
      )}

      {stage === 'consult' && selectedProduct && (
        <>
          <div className="consult-tabs" role="group" aria-label="对话与信息卡切换">
            <button type="button" aria-pressed={panel === 'chat'} onClick={() => setPanel('chat')} className="picker-filter">
              对话
            </button>
            <button type="button" aria-pressed={panel === 'card'} onClick={() => setPanel('card')} className="picker-filter">
              信息卡 {knownCount}/{slots.length}
            </button>
          </div>
          <ConsultThread
            key={sessionId}
            product={selectedProduct}
            accent={palette.figure[0]}
            messages={messages}
            turnCount={turnCount}
            maxTurns={machineState.maxTurns}
            busyText={busyText}
            providerNotice={providerNotice}
            inputText={inputText}
            sampleAvailable={offlineFallbackEnabled}
            fileInputRef={fileInputRef}
            onInputChange={setInputText}
            onSend={(text, isTreeOption = false) => text.trim() && gate({ kind: 'turn', text, isTreeOption })}
            onPickFile={(file) => file && gate({ kind: 'file', file })}
            onLoadSample={() => gate({ kind: 'sample' })}
            persona={persona}
            onPickPersona={() => setPersonaOpen(true)}
            onChangeProduct={() => {
              if (knownCount > 0) setCarried({ facts, from: selectedProduct.name });
              setSelectedProduct(null);
            }}
            onRestart={() => gate({ kind: 'start', product: selectedProduct, carry: null })}
            onGoConfirm={() => {
              setPanel('card');
              requestAnimationFrame(() => {
                confirmButtonRef.current?.focus();
                // 电脑上信息卡本来就在旁边，只移焦点看不出变化，让按钮闪一下
                confirmButtonRef.current?.animate(
                  { boxShadow: ['0 0 0 0 rgb(34 26 32 / 0.45)', '0 0 0 14px rgb(34 26 32 / 0)'] },
                  { duration: 750, iterations: 2, easing: 'ease-out' }
                );
              });
            }}
            onOpenVerdict={decision ? () => setRightTab('result') : undefined}
            voice={
              isVoiceCaptureSupported()
                ? { state: voiceState, configured: voiceAvailable, onToggle: handleVoiceToggle }
                : undefined
            }
          />
          <FactsConfirmationCard
            facts={facts}
            topics={topics}
            productType={selectedProduct.productType}
            rules={rules}
            diseaseTrees={diseaseTrees}
            fillable={fillable}
            readyHighlight={machineState.stage === 'ready_to_confirm'}
            confirmButtonRef={confirmButtonRef}
            onChange={setFacts}
            onConfirmEvaluate={() => gate({ kind: 'evaluate' })}
          />
        </>
      )}

      {stage === 'verdict' && decision && selectedProduct && similar && (
        <DecisionResultPanel
          productName={selectedProduct.name}
          decision={decision}
          savedCase={liveCase}
          similar={similar}
          productType={selectedProduct.productType}
          onTryProduct={(p) => gate({ kind: 'start', product: p, carry: { facts, from: selectedProduct.name } })}
          feedback={savedCase ? feedback[savedCase.caseNo] : undefined}
          onSaveFeedback={savedCase ? (f) => onSaveFeedback(savedCase.caseNo, f) : undefined}
          improvements={improvements}
          reminder={reminders.find((r) => r.sessionId === sessionId)}
          onSaveReminder={onSaveReminder}
          onRemoveReminder={onRemoveReminder}
          facts={facts}
          family={family}
          onSaveMember={onSaveMember}
          onOpenExport={() => setExportOpen(true)}
          onBackToEdit={() => setRightTab('confirm')}
          onRestart={() => {
            setCarried({ facts, from: selectedProduct.name });
            setSelectedProduct(null);
          }}
          onJumpToAdminCases={onJumpToAdminCases}
        />
      )}

      {decision && selectedProduct && (
        <ConsultationExportModal
          open={exportOpen}
          onClose={() => setExportOpen(false)}
          caseNo={savedCase?.caseNo ?? ''}
          createdAt={savedCase?.createdAt ?? formatLocalDateTime()}
          product={selectedProduct}
          facts={facts}
          decision={decision}
          salesCard={salesCard}
          onSaveSalesCard={onSaveSalesCard}
        />
      )}

      <Companion mood={companionMood} line={companionLine} />

      {personaOpen && (
        <PersonaPicker
          current={persona}
          usesModel={Boolean(chatProvider?.apiKey.trim())}
          onPick={(p) => void handlePersonaChange(p)}
          onClose={() => setPersonaOpen(false)}
        />
      )}

      {gated && askConsent && (
        <ConsentDialog
          first={!consent}
          services={Array.from(new Set(remoteProviders.map((p) => p!.name)))}
          onAgree={(remote) => void onSaveConsent(remote, remoteHosts)}
          onCancel={() => setGated(null)}
        />
      )}

      {/* 第一次使用语音前征得同意：语音属于敏感个人信息 */}
      <ConfirmDialog
        open={voiceConsentOpen}
        title="使用语音输入"
        description={`说的话会发送到「${activeChatProvider?.name ?? '已接入的模型服务'}」的语音识别模型（${asrModel}）转成文字，再填进输入框给你核对。录音只用于转文字，不会保存。同意后开始录音。`}
        confirmText="同意并开始说话"
        cancelText="不用了"
        onCancel={() => setVoiceConsentOpen(false)}
        onConfirm={async () => {
          setVoiceConsentOpen(false);
          await onGrantVoiceConsent?.();
          void startRecording();
        }}
      />
    </div>
  );
}
