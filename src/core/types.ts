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
}

export interface UnderwritingDecision {
  finalConclusion: ConclusionType;
  autoConclusion: ConclusionType;
  transferToHuman: boolean;
  transferReasons: string[];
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
  status: 'collecting' | 'confirming' | 'completed';
  turnCount: number;
  facts: CustomerFacts;
  state: DialogMachineState;
  createdAt: string;
  updatedAt: string;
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
  };
  createdAt: string;
}

export interface DialogMachineState {
  stage: 'collecting_base' | 'drilling_disease' | 'ready_to_confirm' | 'completed';
  activeTreeDisease: string | null;
  activeTreePath: string[];
  askedSlots: string[];
  maxTurns: number;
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
