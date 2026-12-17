import { mergeTreeReferences } from './engine';
import { normalizeDiseaseName } from './normalizer';
import { CONCLUSION_SEVERITY } from './riskAssessment';
import { diseasesTargetedByRule } from './ruleAssociation';
import { MEDICAL_KNOWLEDGE, MEDICAL_KNOWLEDGE_CHECKED_AT, SEED_DISEASE_TREES } from './seedData';
import type {
  ConclusionType,
  DiseaseTreeNode,
  DiseaseTreeRecord,
  MedicalReference,
  RuleRecord,
} from './types';

/**
 * 医学知识库的浏览与讲解。
 *
 * 内容全部取自 data/medical_knowledge.json 与追问树，这里只做归类、检索和拼接，不新写医学说法；
 * 「各险种可能的结果」实时取自当前规则库，规则改了这里跟着变。
 */

export interface KnowledgeSystem {
  key: string;
  label: string;
  /** 藏在点阵图里的字 */
  glyph: string;
  categories: string[];
}

/** 数据里的细分类来自两份材料、叫法不一，浏览时按身体系统归成几大类 */
export const KNOWLEDGE_SYSTEMS: KnowledgeSystem[] = [
  { key: 'heart', label: '心脑血管', glyph: '心', categories: ['心血管系统', '心血管类疾病', '心血管电生理异常'] },
  { key: 'metabolism', label: '代谢与内分泌', glyph: '代', categories: ['内分泌与代谢', '内分泌系统', '内分泌与代谢系统', '体格与代谢指标'] },
  {
    key: 'digestive',
    label: '消化与肝胆',
    glyph: '腹',
    categories: ['消化系统', '消化系统疾病', '消化系统超声异常', '消化与代谢系统', '肝胆', '感染与肝病', '感染与肝病系统'],
  },
  { key: 'lung', label: '呼吸', glyph: '肺', categories: ['呼吸系统', '呼吸系统疾病'] },
  { key: 'kidney', label: '泌尿', glyph: '肾', categories: ['泌尿系统', '泌尿系统疾病'] },
  { key: 'women', label: '妇科与乳腺', glyph: '女', categories: ['妇科', '乳腺'] },
  { key: 'blood', label: '血液', glyph: '血', categories: ['血液系统', '血液系统疾病'] },
  { key: 'mind', label: '精神与神经', glyph: '神', categories: ['精神心理', '神经系统'] },
  { key: 'body', label: '骨骼、皮肤与眼', glyph: '身', categories: ['骨骼肌肉', '皮肤', '眼科'] },
];

const FALLBACK_SYSTEM = KNOWLEDGE_SYSTEMS[KNOWLEDGE_SYSTEMS.length - 1];

export function systemOfCategory(category: string): KnowledgeSystem {
  return KNOWLEDGE_SYSTEMS.find((s) => s.categories.includes(category)) ?? FALLBACK_SYSTEM;
}

export interface KnowledgeTopic {
  name: string;
  aliases: string[];
  system: KnowledgeSystem;
  glyph: string;
  summary: string;
  /** 核保主要看哪些指标；老师材料里的 13 种病没有整理这一项 */
  focus: string[];
  docs: string[];
  missingImpact: string;
  references: MedicalReference[];
  checkedAt: string;
  /** 正文来自老师的作业材料，还是项目组整理 */
  origin: 'course' | 'curated';
}

/** 病名里带着器官名的，图里就藏这个字；没有就用所属系统的字 */
const ORGAN_GLYPHS = /[心肺肝胆胃肠肾脑眼乳胰]/;

/** 合并科普知识库与追问树，同一种病只出现一次，按身体系统排好 */
export function buildKnowledgeTopics(trees: DiseaseTreeRecord[] = SEED_DISEASE_TREES): KnowledgeTopic[] {
  const treeByName = new Map(trees.map((t) => [normalizeDiseaseName(t.name), t]));
  const topics: KnowledgeTopic[] = [];

  for (const entry of MEDICAL_KNOWLEDGE) {
    const tree = treeByName.get(normalizeDiseaseName(entry.name));
    const fromTree = entry.references_only || !entry.summary;
    if (fromTree && !tree) continue;
    const system = systemOfCategory((fromTree ? tree!.category : entry.category) || '');
    topics.push({
      name: entry.name,
      aliases: (entry.aliases || []).filter((a) => a !== entry.name),
      system,
      glyph: ORGAN_GLYPHS.exec(entry.name)?.[0] ?? system.glyph,
      summary: fromTree ? tree!.definition : entry.summary!,
      focus: entry.underwriting_focus || [],
      docs: (fromTree ? tree!.required_docs : entry.required_docs) || [],
      missingImpact: (fromTree ? tree!.missing_impact : entry.missing_impact) || '',
      references: fromTree ? mergeTreeReferences(tree!, entry.references) : entry.references,
      checkedAt: MEDICAL_KNOWLEDGE_CHECKED_AT,
      origin: fromTree ? 'course' : 'curated',
    });
  }

  const order = new Map(KNOWLEDGE_SYSTEMS.map((s, i) => [s.key, i]));
  return topics
    .map((topic, i) => ({ topic, i }))
    .sort((a, b) => order.get(a.topic.system.key)! - order.get(b.topic.system.key)! || a.i - b.i)
    .map(({ topic }) => topic);
}

/** 按病名或别名找到对应的科普，供确认卡片等处直接打开 */
export function findTopic(topics: KnowledgeTopic[], diseaseName: string): KnowledgeTopic | undefined {
  const target = normalizeDiseaseName(diseaseName);
  return topics.find((t) => [t.name, ...t.aliases].some((n) => n === diseaseName || normalizeDiseaseName(n) === target));
}

/** 检索：病名最优先，其次别名，最后才是正文里提到的词（如 TI-RADS、尿酸） */
export function searchTopics(topics: KnowledgeTopic[], query: string, systemKey?: string | null): KnowledgeTopic[] {
  const pool = systemKey ? topics.filter((t) => t.system.key === systemKey) : topics;
  const q = query.trim().toLowerCase();
  if (!q) return pool;
  const standard = normalizeDiseaseName(query.trim()).toLowerCase();
  const rank = (t: KnowledgeTopic): number => {
    const name = t.name.toLowerCase();
    if (name === q || name === standard) return 0;
    if (name.includes(q)) return 1;
    if (t.aliases.some((a) => a.toLowerCase().includes(q))) return 2;
    if (`${t.summary}${t.focus.join('')}`.toLowerCase().includes(q)) return 3;
    return -1;
  };
  return pool
    .map((topic, i) => ({ topic, i, score: rank(topic) }))
    .filter((x) => x.score >= 0)
    .sort((a, b) => a.score - b.score || a.i - b.i)
    .map((x) => x.topic);
}

/** 第一句作导语，其余作正文 */
export function splitLead(summary: string): { lead: string; rest: string } {
  const end = summary.indexOf('。');
  if (end < 0 || end === summary.length - 1) return { lead: summary, rest: '' };
  return { lead: summary.slice(0, end + 1), rest: summary.slice(end + 1) };
}

const MEASURE =
  /([≥≤＜＞<>]?\s?\d+(?:\.\d+)?%?(?:\s?[–～~-]\s?\d+(?:\.\d+)?)?\s?(?:mmHg|mmol\/L|μmol\/L|毫米|厘米|毫秒|次|%))/;

/** 把带单位的数值单独切出来加粗，方便客户对照自己的报告单；文字本身不改 */
export function splitMeasures(text: string): Array<{ text: string; measure: boolean }> {
  return text
    .split(new RegExp(MEASURE.source, 'g'))
    .map((part, i) => ({ text: part, measure: i % 2 === 1 }))
    .filter((part) => part.text !== '');
}

export interface TalkPart {
  title: string;
  text: string;
}

/**
 * 给销售和核保员的讲解词：科普、核保关注点、资料清单都是知识库原文，只加衔接语；
 * 讲病情的部分去掉提到核保的句子，最后固定落在“不承诺结果”上。
 */
export function buildTalkScript(topic: KnowledgeTopic): TalkPart[] {
  const sentences = topic.summary.match(/[^。]+。?/g) || [topic.summary];
  const medical = sentences.filter((s) => !s.includes('核保')).join('').trim();
  const parts: TalkPart[] = [{ title: '先说是什么', text: medical || topic.summary }];
  if (topic.focus.length > 0) {
    parts.push({
      title: '再说为什么问',
      text: `核保主要看这几项：${topic.focus.join('、')}。问得细是为了把情况看清楚，不代表一定不能保。`,
    });
  }
  if (topic.docs.length > 0) {
    parts.push({ title: '请客户准备', text: `您可以先准备好：${topic.docs.join('；')}。` });
  }
  parts.push({
    title: '最后说清楚',
    text: '能不能保、要不要加费，以核保结论为准，我不能提前承诺。病情和用药，请听医生的。',
  });
  return parts;
}

export const TALK_CAUTIONS: TalkPart[] = [
  { title: '不承诺结果', text: '不说“肯定能保”“肯定不加费”。' },
  { title: '不替医生下判断', text: '不说良性还是恶性、严不严重，也不劝客户停药、换药。' },
  { title: '不帮忙瞒报', text: '请客户如实告知。隐瞒病情，可能影响以后理赔。' },
];

export const KNOWLEDGE_DISCLAIMER =
  '科普内容帮助理解体检报告和核保要求，不能代替医生诊断；能不能投保以核保结论为准。';

/** 发给客户或贴进聊天窗口的文字版 */
export function topicToShareText(topic: KnowledgeTopic, options: { includeDocs?: boolean } = {}): string {
  const lines = [`【${topic.name}】`, topic.summary];
  if (options.includeDocs !== false && topic.docs.length > 0) {
    lines.push('', '投保前可以准备：', ...topic.docs.map((d) => `· ${d}`));
  }
  if (topic.references.length > 0) {
    lines.push('', '出处：', ...topic.references.map((r) => `· ${r.name}${r.url ? ` ${r.url}` : ''}`));
  }
  lines.push('', KNOWLEDGE_DISCLAIMER);
  return lines.join('\n');
}

export interface ProductOutcome {
  productType: string;
  /** 从轻到重 */
  conclusions: string[];
  /** 涉及的通用规则编号，为空说明只来自追问树 */
  ruleCodes: string[];
  fromTree: boolean;
  /** 去规则库查看时用的检索词；一个词搜不全时逐条给编号 */
  ruleQueries: string[];
}

/** 指标类科普对应的规则字段；疾病类直接用规则里的病名匹配 */
const TOPIC_FIELDS: Record<string, string> = { BMI偏高: 'BMI' };

const severityOf = (conclusion: string) => CONCLUSION_SEVERITY[conclusion as ConclusionType] ?? 0;

const PRODUCT_TYPE_ORDER = ['寿险', '重疾险', '健康险', '防癌险', '意外险'];

function ruleTargetsTopic(rule: RuleRecord, names: Set<string>, field?: string): boolean {
  if (diseasesTargetedByRule(rule).some((d) => names.has(d))) return true;
  return Boolean(field) && [...rule.andClauses, ...rule.orClauses].some((c) => c.field === field);
}

/** 只写了病名、没有其他条件的规则：有追问树时由追问树取代，与裁决引擎一致 */
function isNameOnlyRule(rule: RuleRecord): boolean {
  const clauses = [...rule.andClauses, ...rule.orClauses];
  return clauses.length === 1 && clauses[0].field === '疾病';
}

function collectTreeConclusions(tree: DiseaseTreeRecord): Map<string, Set<string>> {
  const found = new Map<string, Set<string>>();
  const add = (results: object | null | undefined) => {
    for (const [type, outcome] of Object.entries(results || {}) as Array<[string, { conclusion: string }]>) {
      if (!found.has(type)) found.set(type, new Set());
      found.get(type)!.add(outcome.conclusion);
    }
  };
  const walk = (node: DiseaseTreeNode | null | undefined) => {
    for (const option of node?.options || []) {
      add(option.results);
      walk(option.next);
    }
  };
  add(tree.direct_results);
  walk(tree.tree);
  return found;
}

/** 这种病在各险种里可能得到哪些结论，只统计启用中的规则 */
export function outcomesForTopic(
  topic: KnowledgeTopic,
  rules: RuleRecord[],
  trees: DiseaseTreeRecord[] = SEED_DISEASE_TREES
): ProductOutcome[] {
  const names = new Set([topic.name, ...topic.aliases].map(normalizeDiseaseName));
  const tree = trees.find((t) => normalizeDiseaseName(t.name) === normalizeDiseaseName(topic.name));
  const treeConclusions = tree ? collectTreeConclusions(tree) : new Map<string, Set<string>>();
  const related = rules.filter((r) => r.enabled && ruleTargetsTopic(r, names, TOPIC_FIELDS[topic.name]));

  const types = [...new Set([...PRODUCT_TYPE_ORDER, ...related.map((r) => r.productType)])];
  return types.flatMap((productType) => {
    const fromTree = treeConclusions.get(productType);
    const used = related.filter((r) => r.productType === productType && !(fromTree && isNameOnlyRule(r)));
    const conclusions = new Set([...(fromTree || []), ...used.map((r) => r.conclusion)]);
    if (conclusions.size === 0) return [];
    return [
      {
        productType,
        conclusions: [...conclusions].sort((a, b) => severityOf(a) - severityOf(b)),
        ruleCodes: used.map((r) => r.ruleCode),
        fromTree: Boolean(fromTree),
        ruleQueries: pickRuleQueries(topic, used),
      },
    ];
  });
}

/** 规则库按文字检索，而规则里的病名未必等于科普用的名称（如「乙型病毒性肝炎」与「乙肝」） */
function pickRuleQueries(topic: KnowledgeTopic, used: RuleRecord[]): string[] {
  const codes = used.map((r) => r.ruleCode);
  if (used.length <= 1) return codes;
  const written = used
    .flatMap((r) => [...r.andClauses, ...r.orClauses])
    .filter((c) => c.field === '疾病')
    .map((c) => String(c.value));
  const candidates = [topic.name, TOPIC_FIELDS[topic.name], ...topic.aliases, ...written].filter(Boolean);
  const coversAll = candidates.find((word) =>
    used.every((r) => `${r.ruleName} ${r.conditionExpr} ${r.description}`.toLowerCase().includes(word.toLowerCase()))
  );
  return coversAll ? [coversAll] : codes;
}

export interface TreeQuestion {
  question: string;
  options: string[];
}

/** 这种病系统会追问哪些问题，按先后去重列出 */
export function treeQuestionsForTopic(
  topic: KnowledgeTopic,
  trees: DiseaseTreeRecord[] = SEED_DISEASE_TREES
): TreeQuestion[] {
  const tree = trees.find((t) => normalizeDiseaseName(t.name) === normalizeDiseaseName(topic.name));
  const list: TreeQuestion[] = [];
  let level = tree?.tree ? [tree.tree] : [];
  while (level.length > 0) {
    for (const node of level) {
      if (!list.some((q) => q.question === node.question)) {
        list.push({ question: node.question, options: node.options.map((o) => o.label) });
      }
    }
    level = level.flatMap((node) => node.options.map((o) => o.next).filter((n): n is DiseaseTreeNode => Boolean(n)));
  }
  return list;
}
