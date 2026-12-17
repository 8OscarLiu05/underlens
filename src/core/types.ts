/**
 * 核镜（UnderLens）核心领域类型定义
 * 严格对齐：
 *  - data/rules_cleaned.json / data/disease_trees.json / data/synonyms.json
 *  - src-tauri/src/db.rs IPC 契约
 *  - 核保结论报告模版.pdf（17 主表字段 + 4 列规则详情子表）
 */

export type ProductType = '寿险' | '健康险' | '重疾险' | '意外险' | '防癌险';

export type RuleType = '核保规则' | '投保规则';

export type ConclusionType =
  | '标准体承保'
  | '加费承保'
  | '除外责任'
  | '延期承保'
  | '拒保'
  | '转人工';

export type DslOperator = '大于等于' | '小于等于' | '患有' | '等于';

export type FieldValueType = 'number' | 'enum' | 'boolean' | 'disease_list';

export interface FieldSchemaItem {
  name: string;
  category: string;
  type: FieldValueType;
  unit?: string;
  values?: string[];
  operators: DslOperator[];
}

export interface DslClause {
  field: string;
  operator: DslOperator;
  value: string | number;
  value_type?: FieldValueType;
}

export interface RuleRecord {
  ruleCode: string;
  source: 'rule_export' | 'disease_tree_supplement' | 'excel_import' | 'custom' | string;
  sourceExcelRow: number | null;
  ruleName: string;
  productType: ProductType | string;
  ruleType: RuleType | string;
  priority: number;
  conditionExpr: string;
  andClauses: DslClause[];
  orClauses: DslClause[];
  conclusion: ConclusionType | string;
  extraRate: number | null;
  exclusionParts: string;
  deferMonths: number | null;
  description: string;
  enabled: boolean;
  updatedAt: string;
}

export interface ProductRecord {
  id: string;
  code: string;
  name: string;
  productType: ProductType | string;
  maxCoverage: string;
  ageMin: number;
  ageMax: number;
  occupationMax: number;
  summary: string;
  tags: string[];
  enabled: boolean;
  updatedAt: string;
}

export interface DiseaseOptionOutcome {
  conclusion: ConclusionType | 'REDIRECT_ACTIVE' | string;
  raw_text: string;
  exclusion_note: string;
  needs_manual_review: boolean;
}

export type DiseaseOutcomeMap = Record<'寿险' | '重疾险' | '健康险' | '防癌险', DiseaseOptionOutcome>;

export interface DiseaseTreeOption {
  label: string;
  next?: DiseaseTreeNode;
  results?: DiseaseOutcomeMap;
  redirect_to_answer?: string;
  redirect_note?: string;
}

export interface DiseaseTreeNode {
  question: string;
  level: number;
  options: DiseaseTreeOption[];
}

export interface DiseaseTreeRecord {
  disease_id: string;
  category: string;
  name: string;
  english_name: string;
  raw_name: string;
  definition: string;
  has_decision_tree: boolean;
  required_docs: string[];
  missing_impact: string;
  authority_source: string;
  authority_url: string;
  updated_at: string;
  direct_results: DiseaseOutcomeMap | null;
  tree: DiseaseTreeNode | null;
  branches: Array<{
    excel_row: number;
    path: Array<{ level: number; question: string; answer: string }>;
    results: DiseaseOutcomeMap;
  }>;
}

/** 客户结构化核保要素快照（确认卡片与规则引擎的唯一输入） */
export interface CustomerFacts {
  customerName?: string;
  customerPhone?: string;
  age?: number;
  gender?: '男' | '女' | string;
  occupationName?: string;
  occupationClass?: number; // 1-6 类
  heightCm?: number;
  weightKg?: number;
  bmi?: number; // 自动计算或体检单直接提取
  smoking?: '是' | '否';
  drinking?: '是' | '否';
  hasMedicalHistory?: boolean;
  diseases: string[]; // 规范化后的标准疾病列表
  rawAnomalies: string[]; // 体检报告原始阳性异常项（含规则库未收录异常）
  diseaseSeverity?: '轻度' | '中度' | '重度' | string;
  diseaseGrade?: number; // 如高血压分级 1/2/3
  systolicBp?: number; // 收缩压 mmHg
  diastolicBp?: number; // 舒张压 mmHg
  onMedication?: '是' | '否';
  hasComplications?: '是' | '否';
  diagnosisYears?: number;
  /** 通用追问模板：最近一次复查结果是否正常（供核保员参考，不直接参与规则判定） */
  recentCheckNormal?: '是' | '否';
  tiRadsGrade?: number;
  noduleMaxDiameterMm?: number;
  fastingGlucose?: number;
  hbvStatus?: '小三阳' | '大三阳' | '病毒携带者' | string;
  liverFunctionNormal?: '是' | '否';
  isPregnant?: '是' | '否';
  pregnancyComplications?: '是' | '否';
  hobby?: string;
  disabilityGrade?: number;
  /** 13 种疾病精细追问树的已回答路径：diseaseName -> [answerL1, answerL2, ...] */
  treeAnswers: Record<string, string[]>;
  /** 体检报告附加关键指标留痕 */
  examHighlights?: string[];
  /** 关注的具体问题 */
  focusQuestion?: string;
  /** 仅用于一轮抽取结果：客户否认或更正掉的已登记疾病，合并时撤掉，不会留在案件里 */
  removedDiseases?: string[];
}

export interface MatchedRuleDetail {
  ruleCode: string;
  ruleName: string;
  ruleSource: 'rule_base' | 'disease_tree';
  ruleType: string;
  priority: number;
  conclusion: ConclusionType;
  extraRate: number | null;
  exclusionParts: string;
  deferMonths: number | null;
  description: string;
  hitFacts: string[]; // 精准记录每条命中的要素（如 "BMI=29.0", "收缩压=160"）
  /**
   * 被本条规则取代的同病种笼统规则（如 "UW-CC-278 甲状腺结节-thyroid nodule-医疗（拒保）"）。
   * 同一疾病既命中带细分指标的具体规则、又命中仅凭病名的笼统规则时，以具体规则为准，
   * 笼统规则不再参与结论聚合，但在此留痕以便追溯。
   */
  overriddenRules?: string[];
  /** 本条规则实际关联到的疾病（写明疾病的以疾病为准，只写指标的由指标推断）；与疾病无关的规则为空 */
  relatedDiseases?: string[];
}

/** 转人工的原因类型：缺信息、有规则但不在自动档位、规则库没有收录、指标异常但没告知疾病、规则本身要求人工 */
export type TransferKind = 'missing_info' | 'not_covered' | 'unlisted' | 'unexplained_indicator' | 'rule_requires';

export interface TransferItem {
  kind: TransferKind;
  subject: string;
  text: string;
}

/** 一个风险点：客户的实际数据、命中的规则与处理结果 */
export interface RiskPoint {
  subject: string;
  /** 客户实际数据，如「收缩压: 160」 */
  data: string[];
  /** 命中的规则编号，没有命中为空 */
  ruleCodes: string[];
  /** 处理结果，如「加费承保 20%」「转人工核保」「不影响结论」 */
  outcome: string;
  status: '已确认' | '待确认';
  /** 补充说明：多条规则如何取舍、还缺什么 */
  note?: string;
}

/** 一条对结论有影响的问答 */
export interface QaSummaryItem {
  question: string;
  answer: string;
  /** 从回答里采集到的信息，如「收缩压: 160」 */
  collected: string[];
}

/** 核保员审核报告的补充内容，随案件一起保存；只给核保员看，不进客户咨询单 */
export interface CaseAudit {
  qaSummary: QaSummaryItem[];
  riskPoints: RiskPoint[];
  missingItems: string[];
  transferItems: TransferItem[];
  /** 核保员在后台改过客户信息并重新核保的记录，从早到晚 */
  revisions?: CaseRevision[];
  /** 核保员请客户补资料、客户答复的往来，从早到晚 */
  exchanges?: CaseExchange[];
}

/** 一次补资料：核保员要什么、客户怎么答的 */
export interface CaseExchange {
  id: string;
  items: string[];
  note: string;
  by: string;
  askedAt: string;
  withdrawnAt?: string;
  reply?: {
    at: string;
    /** 与 items 一一对应，没写的为空 */
    answers: string[];
    note: string;
    /** 识别过的体检报告文件名；原文件不保存 */
    reports: string[];
    /** 改了几项核保信息；0 表示只写了文字 */
    changed: number;
  };
}

/** 一次后台修改：改了什么、为什么改、结论怎么变 */
export interface CaseRevision {
  at: string;
  by: string;
  reason: string;
  changes: Array<{ label: string; before: string; after: string }>;
  conclusionBefore: string;
  conclusionAfter: string;
}

export interface MedicalReference {
  name: string;
  /** 没有网址的是国内诊疗指南名称，只作参考依据，不放未经核实的链接 */
  url?: string;
  /** article：科普正文页（正文已对照核对）；record：指南的题录、解读或出版信息页（只核对了名称与刊期） */
  link_type?: 'article' | 'record';
  checked_at?: string;
  /** 正文页自己标注的评审或更新月份，如 2025-02 */
  reviewed?: string;
}

/** data/medical_knowledge.json 的一条记录 */
export interface MedicalKnowledgeEntry {
  name: string;
  aliases: string[];
  category?: string;
  summary?: string;
  underwriting_focus?: string[];
  required_docs?: string[];
  missing_impact?: string;
  /** 只补充出处链接（13 种追问树疾病的正文来自老师的作业材料） */
  references_only?: boolean;
  references: MedicalReference[];
}

export interface MedicalPopCard {
  diseaseName: string;
  category: string;
  summary: string;
  requiredDocs: string[];
  missingImpact: string;
  authoritySource: string;
  authorityUrl: string;
  updatedAt: string;
  /** 核保主要看哪些指标 */
  keyPoints?: string[];
  /** 全部出处（第一条可点开的同时写入 authoritySource / authorityUrl，兼容旧的导出格式） */
  references?: MedicalReference[];
}

export interface UnderwritingDecision {
  finalConclusion: ConclusionType;
  autoConclusion: ConclusionType;
  transferToHuman: boolean;
  transferReasons: string[];
  /** 与 transferReasons 一一对应，带原因类型 */
  transferItems: TransferItem[];
  riskPoints: RiskPoint[];
  /** 还缺哪些信息（字段名），供报告列出 */
  missingItems: string[];
  extraRateTotal: number | null;
  extraRateInfo: string;
  exclusionPartsList: string[];
  exclusionPartsText: string;
  deferMonthsMax: number | null;
  deferMonthsInfo: string;
  matchedRules: MatchedRuleDetail[];
  unmatchedAnomalies: string[];
  missingInfoHints: string[];
  popCards: MedicalPopCard[];
  requiredDocsSummary: Array<{
    disease: string;
    docs: string[];
    missingImpact: string;
  }>;
  disclaimer: string;
}

/** 核保结论台账与 17+4 标准报告记录 */
export interface UnderwritingCaseRecord {
  id?: number | null;
  caseNo: string;
  sessionId: string;
  taskId: string;
  customerName: string;
  customerPhoneMasked: string;
  productName: string;
  productCode: string;
  productType: string;
  autoConclusion: string;
  finalConclusion: string;
  factsSummary: string;
  facts: CustomerFacts;
  exclusionParts: string;
  extraRateInfo: string;
  deferMonthsInfo: string;
  transferToHuman: boolean;
  workOrderNo: string;
  matchedRuleCodes: string;
  matchedRules: MatchedRuleDetail[];
  unmatchedAnomalies: string[];
  /** 审核补充信息；2026-12-16 之前的旧案件没有 */
  audit?: CaseAudit;
  disclaimer: string;
  reviewStatus: '待复核' | '已确认' | '人工调整' | string;
  reviewerName: string;
  reviewNote: string;
  createdAt: string;
  updatedAt: string;
}

/** 核保员保存复核时更新的字段 */
export interface CaseReviewUpdate {
  caseId: number;
  reviewStatus: string;
  finalConclusion: string;
  exclusionParts: string;
  extraRateInfo: string;
  deferMonthsInfo: string;
  reviewerName: string;
  reviewNote: string;
  workOrderNo: string;
  transferToHuman: boolean;
}

export interface SessionRecord {
  id: string;
  productCode: string;
  productName: string;
  productType: string;
  customerName: string;
  customerPhone: string;
  /** deleted：桌面端没有删除命令，删掉的咨询清空内容后留一个空壳，不再列出 */
  status: 'collecting' | 'confirming' | 'completed' | 'deleted';
  turnCount: number;
  facts: CustomerFacts;
  state: DialogMachineState;
  createdAt: string;
  updatedAt: string;
}

/** 助手这一轮在问什么。text 是加粗的要点，换什么说话风格都一字不改 */
export interface ReplyAsk {
  kind: 'tree' | 'indicator' | 'generic' | 'base' | 'gaps' | 'confirm';
  /** 说的是哪种病；问基本资料时为空 */
  about: string;
  text: string;
}

export interface MessageRecord {
  id: string;
  sessionId: string;
  role: 'assistant' | 'user' | 'system';
  content: string;
  meta: {
    quickOptions?: string[];
    activeDiseaseTree?: string;
    activeTreeQuestion?: string;
    showConfirmCard?: boolean;
    attachmentName?: string;
    aiTag?: boolean;
    decisionSnapshot?: UnderwritingDecision;
    /** 客户这一轮回答后新增或更正的核保要素，供报告整理问答摘要 */
    factChanges?: Array<{ label: string; value: string }>;
    /** 这一句问的是什么、标准说法是什么：客户换助手风格时据此重说一遍 */
    ask?: ReplyAsk & { standard: string };
  };
  createdAt: string;
}

export interface DialogMachineState {
  stage: 'collecting_base' | 'drilling_disease' | 'ready_to_confirm' | 'completed';
  activeTreeDisease: string | null;
  activeTreePath: string[];
  askedSlots: string[];
  maxTurns: number;
  /**
   * 上一轮只追问了一个是/否槽位（是否服药 / 是否有并发症 / 肝功能正常）时记下该槽位，
   * 客户只回「是」「否」「没有」或点快捷按钮时据此落位；其他轮次为 null / 缺省。
   */
  pendingYesNoSlot?: string | null;
  /** 上一次追问基础信息时还缺几项：客户一句句补充时，只要有进展就继续问剩下的 */
  baseMissingAtLastAsk?: number;
}

export type ReasoningEffort = '' | 'none' | 'minimal' | 'low' | 'medium' | 'high';

export interface AiRemoteModel {
  id: string;
  ownedBy?: string | null;
}

/** 类 CC-Switch 多模型 Provider Profile 配置 */
export interface AiProviderProfile {
  id: string;
  name: string;
  vendor: string;
  baseUrl: string;
  apiKey: string;
  chatModel: string;
  visionModel: string;
  /** 允许 null 表示不传 temperature（交由模型默认，兼容推理/思考模型） */
  temperature: number | null;
  /** 标准 OpenAI reasoning_effort；空字符串表示不传（跟随模型默认） */
  reasoningEffort: ReasoningEffort;
  timeoutSecs: number;
  extraHeaders: Record<string, string>;
  notes: string;
  updatedAt: string;
}

export interface SalesCardConfig {
  name: string;
  title: string;
  company: string;
  phone: string;
  wechat: string;
  slogan: string;
}

export interface AppSettingsMap {
  offline_fallback_enabled: string;
  active_chat_provider_id: string;
  active_vision_provider_id: string;
  sales_card_json: string;
  [key: string]: string;
}

export const MANDATORY_DISCLAIMER =
  '本核保结论由智能核保系统自动生成，仅供参考。最终承保结论以保险公司正式核保意见为准。';
