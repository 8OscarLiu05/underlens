import { useEffect, useMemo, useRef, useState } from 'react';
import { evaluateUnderwriting } from '@/core/engine';
import { buildUnderwritingCaseRecord, formatLocalDateTime } from '@/core/reportContract';
import { OFFICIAL_EXAM_REPORT_TRUTH } from '@/core/seedData';
import {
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
import {
  extractExamReportWithProvider,
  extractSlotsWithProvider,
} from '@/services/aiClient';
import { parseUploadedExamFile } from '@/services/pdfExamParser';
import { repository } from '@/services/repository';
import { ConsultThread } from './client/ConsultThread';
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
}

const PRODUCT_CATEGORIES = ['全部', '健康险', '重疾险', '寿险', '意外险'] as const;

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
}: ClientWorkspaceProps) {
  const [category, setCategory] = useState<string>('全部');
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
        nextFacts = mergeCustomerFacts(facts, extracted.factsPatch);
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
        showConfirmCard: action.showConfirmCard,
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
          />
          <FactsConfirmationCard
            facts={facts}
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
    </div>
  );
}
