import rulesRaw from '../../data/rules_cleaned.json';
import diseasesRaw from '../../data/disease_trees.json';
import extraTreesRaw from '../../data/disease_trees_extra.json';
import knowledgeRaw from '../../data/medical_knowledge.json';
import synonymsRaw from '../../data/synonyms.json';
import type {
  AiProviderProfile,
  DiseaseTreeRecord,
  DslClause,
  FieldSchemaItem,
  MedicalKnowledgeEntry,
  ProductRecord,
  RuleRecord,
} from './types';

interface RawRuleItem {
  rule_code: string;
  source: string;
  source_excel_row: number | null;
  rule_name: string;
  product_type: string;
  rule_type: string;
  priority: number;
  condition_expr: string;
  condition_ast: {
    logic: 'AND' | 'OR';
    clauses: DslClause[];
  };
  conclusion: string;
  extra_rate: number | null;
  exclusion_parts: string;
  defer_months: number | null;
  description: string;
  enabled: boolean;
}

export const FIELD_SCHEMA: FieldSchemaItem[] = synonymsRaw.field_schema as FieldSchemaItem[];

export const DISEASE_SYNONYMS: Record<string, string> =
  synonymsRaw.disease_synonyms as Record<string, string>;

export const ENUM_SYNONYMS: Record<string, Record<string, string>> =
  synonymsRaw.enum_synonyms as Record<string, Record<string, string>>;

/**
 * 追问树 = 老师《作业材料.xlsx》清洗出的 13 种 + 项目组补充的高频病追问树
 * （data/disease_trees_extra.json，由 scripts/build_extra_trees.py 生成）
 */
export const SEED_DISEASE_TREES: DiseaseTreeRecord[] = [
  ...(diseasesRaw.diseases as unknown as DiseaseTreeRecord[]),
  ...(extraTreesRaw.diseases as unknown as DiseaseTreeRecord[]),
];

/** 医学科普与资料清单知识库（data/medical_knowledge.json，出处链接经 scripts/verify_knowledge_links.py 联网校验） */
export const MEDICAL_KNOWLEDGE: MedicalKnowledgeEntry[] =
  knowledgeRaw.entries as unknown as MedicalKnowledgeEntry[];
export const MEDICAL_KNOWLEDGE_CHECKED_AT: string =
  (knowledgeRaw as { links_checked_at?: string }).links_checked_at || knowledgeRaw.updated_at;

export function getSeedRules(): RuleRecord[] {
  const ts = rulesRaw.generated_at || '2026-12-10 08:00:00';
  return (rulesRaw.rules as RawRuleItem[]).map((r) => {
    const isOr = r.condition_ast.logic === 'OR';
    return {
      ruleCode: r.rule_code,
      source: r.source,
      sourceExcelRow: r.source_excel_row,
      ruleName: r.rule_name,
      productType: r.product_type,
      ruleType: r.rule_type,
      priority: r.priority,
      conditionExpr: r.condition_expr,
      andClauses: isOr ? [] : r.condition_ast.clauses,
      orClauses: isOr ? r.condition_ast.clauses : [],
      conclusion: r.conclusion,
      extraRate: r.extra_rate,
      exclusionParts: r.exclusion_parts || '',
      deferMonths: r.defer_months,
      description: r.description || '',
      enabled: r.enabled,
      updatedAt: ts,
    };
  });
}

export const SEED_PRODUCTS: ProductRecord[] = [
  {
    id: 'prod-life-004',
    code: 'LIFE-004',
    name: '定期寿险家庭版',
    productType: '寿险',
    maxCoverage: '最高保额 100 万',
    ageMin: 0,
    ageMax: 60,
    occupationMax: 4,
    summary: '面向家庭经济支柱的高性价比定期寿险，覆盖身故与全残保障。',
    tags: ['家庭支柱', '身故全残', '0-60岁'],
    enabled: true,
    updatedAt: '2026-12-10 08:00:00',
  },
  {
    id: 'prod-health-001',
    code: 'HEALTH-001',
    name: '安心健康保2024',
    productType: '健康险',
    maxCoverage: '年度限额 200 万',
    ageMin: 0,
    ageMax: 65,
    occupationMax: 4,
    summary: '覆盖住院医疗、特殊门诊、重疾医疗与门急诊报销的综合百万医疗方案。',
    tags: ['百万医疗', '住院+门急诊', '体检报告演示首选'],
    enabled: true,
    updatedAt: '2026-12-10 08:00:00',
  },
  {
    id: 'prod-ci-001',
    code: 'CI-001',
    name: '守护重疾保终身版',
    productType: '重疾险',
    maxCoverage: '基本保额最高 80 万',
    ageMin: 0,
    ageMax: 65,
    occupationMax: 4,
    summary: '涵盖 120 种重疾与 60 种轻中症，支持多次赔付并可附加防癌责任。',
    tags: ['120种重疾', '多次赔付', '终身保障'],
    enabled: true,
    updatedAt: '2026-12-10 08:00:00',
  },
  {
    id: 'prod-acc-001',
    code: 'ACC-001',
    name: '出行意外保综合计划',
    productType: '意外险',
    maxCoverage: '意外身故/伤残 100 万',
    ageMin: 0,
    ageMax: 65,
    occupationMax: 4,
    summary: '包含一般意外身故伤残、意外医疗及航空/轨交公共交通额外赔付。',
    tags: ['综合意外', '交通额外赔', '1-4类职业'],
    enabled: true,
    updatedAt: '2026-12-10 08:00:00',
  },
  {
    id: 'prod-life-005',
    code: 'LIFE-005',
    name: '福满家园定期寿险2026',
    productType: '寿险',
    maxCoverage: '最高保额 200 万',
    ageMin: 0,
    ageMax: 60,
    occupationMax: 4,
    summary: '2026 升级版家庭定寿，可选夫妻互保与猝死额外给付保障。',
    tags: ['2026升级', '高保额', '可选附加险'],
    enabled: true,
    updatedAt: '2026-12-10 08:00:00',
  },
];

export const SEED_PROVIDERS: AiProviderProfile[] = [
  {
    id: 'preset-deepseek',
    name: 'DeepSeek 官方接口',
    vendor: 'DeepSeek',
    baseUrl: 'https://api.deepseek.com/v1',
    apiKey: '',
    chatModel: 'deepseek-chat',
    visionModel: '',
    temperature: 0.2,
    reasoningEffort: '',
    timeoutSecs: 45,
    extraHeaders: {},
    notes: '适合中文多轮核保问询与文本型体检报告抽取；图片体检单建议配合视觉模型使用。',
    updatedAt: '2026-12-10 08:00:00',
  },
  {
    id: 'preset-qwen-vl',
    name: '阿里云百炼 / 通义千问',
    vendor: 'DashScope',
    baseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1',
    apiKey: '',
    chatModel: 'qwen-plus',
    visionModel: 'qwen-vl-max',
    temperature: 0.2,
    reasoningEffort: '',
    timeoutSecs: 60,
    extraHeaders: {},
    notes: '原生 OpenAI 兼容端点，同时支持对话与体检报告多模态识别。',
    updatedAt: '2026-12-10 08:00:00',
  },
  {
    id: 'preset-gemini-compat',
    name: 'OpenAI 兼容聚合网关（中转/OpenRouter）',
    vendor: 'OpenAI-Compatible',
    baseUrl: 'https://openrouter.ai/api/v1',
    apiKey: '',
    chatModel: 'google/gemini-2.5-flash',
    visionModel: 'google/gemini-2.5-flash',
    temperature: null,
    reasoningEffort: '',
    timeoutSecs: 60,
    extraHeaders: {},
    notes: '可任意替换为你的第三方聚合站 Base URL、API Key 与模型 ID。',
    updatedAt: '2026-12-10 08:00:00',
  },
  {
    id: 'preset-custom',
    name: '自定义第三方 API',
    vendor: 'Custom',
    baseUrl: 'http://127.0.0.1:8000/v1',
    apiKey: '',
    chatModel: 'gpt-4o-mini',
    visionModel: 'gpt-4o-mini',
    temperature: null,
    reasoningEffort: '',
    timeoutSecs: 45,
    extraHeaders: {},
    notes: '支持自建 OneAPI / NewAPI / Ollama / vLLM 等任意 OpenAI 协议接口。',
    updatedAt: '2026-12-10 08:00:00',
  },
];

/** 官方爱康国宾《体检报告.pdf》结构化真值（用于离线兜底演示开关 & 回归验收基准） */
export const OFFICIAL_EXAM_REPORT_TRUTH = {
  fileName: '体检报告.pdf',
  institution: '北京爱康国宾（西内门诊部 / 西直门分院）',
  customerName: '李某某',
  gender: '男' as const,
  heightCm: 180.5,
  weightKg: 94.5,
  bmi: 29.0,
  systolicBp: 133,
  diastolicBp: 81,
  diseases: ['脂肪肝'],
  diseaseSeverity: '轻度' as const,
  rawAnomalies: [
    '胰腺回声增强',
    '体重指数增高',
    '屈光不正,矫正视力欠佳',
    '轻至中度脂肪肝',
    'QRS时限增宽',
  ],
  examHighlights: [
    '一般检查：身高 180.5 cm，体重 94.5 kg，BMI 29.0 ↑（参考 18.5-23.99）',
    '血压：133/81 mmHg（正常范围），心率 76 次/分，窦性心律',
    '眼科：矫正视力 右 0.6 / 左 1.0，色觉正常',
    '实验室：ALT 36 U/L（正常），肌酐 Cr 86 μmol/L（正常）',
    '阳性结论：胰腺回声增强、体重指数增高、屈光不正、轻至中度脂肪肝、QRS时限增宽',
  ],
};
