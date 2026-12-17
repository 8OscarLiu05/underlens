import { useEffect, useMemo, useRef, useState } from 'react';
import { diffFacts } from '@/core/caseAudit';
import { evaluateUnderwriting } from '@/core/engine';
import { buildKnowledgeTopics } from '@/core/knowledgeBase';
import { buildUnderwritingCaseRecord, formatLocalDateTime } from '@/core/reportContract';
import { OFFICIAL_EXAM_REPORT_TRUTH } from '@/core/seedData';
import {
  bindPendingYesNoAnswer,
  buildOpeningGreeting,
  computeNextDialogAction,
  createInitialDialogState,
  createInitialFacts,
  mergeCustomerFacts,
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
  transcribeAudioWithProvider,
} from '@/services/aiClient';
import { parseUploadedExamFile } from '@/services/pdfExamParser';
import { repository } from '@/services/repository';
import {
  isVoiceCaptureSupported,
  startVoiceRecording,
  type VoiceRecording,
} from '@/services/voice';
import { ConsultThread, type VoiceInputState } from './client/ConsultThread';
import { ConfirmDialog } from './ui/ConfirmDialog';
import { listFactSlots } from './client/factSlots';
import { ProductPicker } from './client/ProductPicker';
import { ConsultationExportModal } from './ConsultationExportModal';
import { DecisionResultPanel } from './DecisionResultPanel';
import { FactsConfirmationCard } from './FactsConfirmationCard';
import { getConclusionPlate, getProductPlate } from './plate/palettes';
import { Plate } from './plate/Plate';
import { loadPlateGlyphs, warmPlates, type PlateHole } from './plate/plateEngine';

interface ClientWorkspaceProps {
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
}: ClientWorkspaceProps) {
  const [category, setCategory] = useState<string>('全部');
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

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const confirmButtonRef = useRef<HTMLButtonElement | null>(null);

  const visibleProducts = useMemo(
    () => products.filter((p) => p.enabled && (category === '全部' || p.productType === category)),
    [products, category]
  );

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

  const startNewSession = async (product: ProductRecord) => {
    const newSessionId = makeId('SES');
    const initFacts = createInitialFacts();
    const initState = createInitialDialogState();
    const now = formatLocalDateTime();
    const greeting: MessageRecord = {
      id: makeId('MSG'),
      sessionId: newSessionId,
      role: 'assistant',
      content: buildOpeningGreeting(product.name),
      meta: { aiTag: true },
      createdAt: now,
    };

    setSelectedProduct(product);
    setSessionId(newSessionId);
    setFacts(initFacts);
    setMachineState(initState);
    setTurnCount(0);
    setMessages([greeting]);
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
    await repository.appendMessage(greeting);
  };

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
      customerPhone: nextFacts.customerPhone || '',
      status,
      turnCount: nextTurn,
      facts: nextFacts,
      state: nextState,
      createdAt: now,
      updatedAt: now,
    });
  };

  const handleSendUserTurn = async (text: string, isTreeOptionClick = false) => {
    if (!selectedProduct || !text.trim() || busyText) return;
    const cleanText = text.trim();
    const now = formatLocalDateTime();

    const userMsg: MessageRecord = {
      id: makeId('MSG'),
      sessionId,
      role: 'user',
      content: cleanText,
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
          profile: activeChatProvider,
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
        content: action.assistantPrompt,
        meta: {
          aiTag: true,
          quickOptions: action.quickOptions,
          activeDiseaseTree: action.activeDiseaseTree || undefined,
          activeTreeQuestion: action.activeTreeQuestion || undefined,
          showConfirmCard: action.showConfirmCard,
          factChanges: diffFacts(facts, nextFacts),
        },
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
      profile: activeVisionProvider || activeChatProvider,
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
      action.assistantPrompt,
    ]
      .filter((l) => l !== null)
      .join('\n');

    const assistantMsg: MessageRecord = {
      id: makeId('MSG'),
      sessionId,
      role: 'assistant',
      content: highlightLines,
      meta: {
        aiTag: true,
        quickOptions: action.quickOptions,
        activeDiseaseTree: action.activeDiseaseTree || undefined,
        activeTreeQuestion: action.activeTreeQuestion || undefined,
        showConfirmCard: action.showConfirmCard,
        factChanges: diffFacts(facts, nextFacts),
      },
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
      if (fileInputRef.current) fileInputRef.current.value = '';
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

  const plateGlyph =
    stage === 'pick' ? productPlate.glyph : stage === 'verdict' ? verdictPlate!.glyph : null;
  const plateLabel = plateGlyph
    ? `点阵图，图里藏着一个「${plateGlyph}」字`
    : `点阵图，已随采集进度上色 ${knownCount} / ${slots.length}`;

  return (
    <div
      className="stage"
      data-stage={stage}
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
          onClick={() => activeProduct && startNewSession(activeProduct)}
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
          onPreview={(p) => setPreviewId(p.id)}
          onStart={startNewSession}
        />
      )}

      {stage === 'consult' && selectedProduct && (
        <>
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
            onSend={handleSendUserTurn}
            onPickFile={handleFileChange}
            onLoadSample={handleLoadOfficialSample}
            onChangeProduct={() => setSelectedProduct(null)}
            onRestart={() => startNewSession(selectedProduct)}
            onGoConfirm={() => confirmButtonRef.current?.focus()}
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
            readyHighlight={machineState.stage === 'ready_to_confirm'}
            confirmButtonRef={confirmButtonRef}
            onChange={setFacts}
            onConfirmEvaluate={handleConfirmEvaluate}
          />
        </>
      )}

      {stage === 'verdict' && decision && selectedProduct && (
        <DecisionResultPanel
          productName={selectedProduct.name}
          decision={decision}
          savedCase={savedCase}
          onOpenExport={() => setExportOpen(true)}
          onBackToEdit={() => setRightTab('confirm')}
          onRestart={() => setSelectedProduct(null)}
          onJumpToAdminCases={onJumpToAdminCases}
        />
      )}

      {decision && selectedProduct && (
        <ConsultationExportModal
          open={exportOpen}
          onClose={() => setExportOpen(false)}
          product={selectedProduct}
          facts={facts}
          decision={decision}
          salesCard={salesCard}
          onSaveSalesCard={onSaveSalesCard}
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
