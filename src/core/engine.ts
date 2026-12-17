import { evaluateClause } from './clauseEval';
import { normalizeCustomerFacts, normalizeDiseaseName } from './normalizer';
import { summarizeMatchedTerms } from './policyTerms';
import { assessRisks, strictestConclusion } from './riskAssessment';
import { diseasesHitByRule } from './ruleAssociation';
import { MEDICAL_KNOWLEDGE, MEDICAL_KNOWLEDGE_CHECKED_AT, SEED_DISEASE_TREES } from './seedData';
import {
  MANDATORY_DISCLAIMER,
  type ConclusionType,
  type CustomerFacts,
  type DiseaseOptionOutcome,
  type DiseaseTreeNode,
  type DiseaseTreeRecord,
  type MatchedRuleDetail,
  type MedicalKnowledgeEntry,
  type MedicalPopCard,
  type MedicalReference,
  type RuleRecord,
  type UnderwritingDecision,
} from './types';

/**
 * 医学科普与资料清单知识库索引：病名与别名都按标准化病名建索引。
 * 原先写死在此处的 8 篇常见异常科普已迁入 data/medical_knowledge.json，与其余病种统一维护、统一校验出处。
 */
const KNOWLEDGE_INDEX: Map<string, MedicalKnowledgeEntry> = (() => {
  const index = new Map<string, MedicalKnowledgeEntry>();
  for (const entry of MEDICAL_KNOWLEDGE) {
    for (const term of [entry.name, ...(entry.aliases || [])]) {
      if (!term) continue;
      for (const key of [term, normalizeDiseaseName(term)]) {
        if (key && !index.has(key)) index.set(key, entry);
      }
    }
  }
  return index;
})();

export function findKnowledgeEntry(diseaseName: string): MedicalKnowledgeEntry | undefined {
  return KNOWLEDGE_INDEX.get(diseaseName) || KNOWLEDGE_INDEX.get(normalizeDiseaseName(diseaseName));
}

/**
 * 兼容旧导出格式的「参考来源」：名称列出全部出处，网址取第一条可点开的（优先正文页，其次指南题录页）。
 * 完整的逐条出处保留在 references 里供结论页展示。
 */
function primaryReference(refs: MedicalReference[]): { name: string; url: string } {
  const linked = refs.find((r) => r.url && r.link_type === 'article') || refs.find((r) => r.url);
  const names = refs.map((r) => r.name).filter(Boolean);
  return { name: names.join('；'), url: linked?.url || '' };
}

/** 追问树疾病的出处：沿用老师材料里的来源，再补上知识库里校验过的可点开链接 */
export function mergeTreeReferences(tree: DiseaseTreeRecord, kbRefs: MedicalReference[] = []): MedicalReference[] {
  if (kbRefs.some((r) => r.name === tree.authority_source)) return kbRefs;
  return [
    tree.authority_url
      ? { name: tree.authority_source, url: tree.authority_url, link_type: 'record' }
      : { name: tree.authority_source },
    ...kbRefs,
  ];
}

/**
 * 评估单条规则（同时支持 AND 条件组 + OR 条件组，供核保引擎与 Slide 33 规则自测复用）
 */
export function evaluateSingleRule(
  rule: Pick<RuleRecord, 'andClauses' | 'orClauses'>,
  rawFacts: CustomerFacts
): { matched: boolean; hitFacts: string[] } {
  const facts = normalizeCustomerFacts(rawFacts);
  const andList = rule.andClauses || [];
  const orList = rule.orClauses || [];
  if (andList.length === 0 && orList.length === 0) {
    return { matched: false, hitFacts: [] };
  }

  const hitFacts: string[] = [];

  // AND 组：全部必须成立
  for (const cl of andList) {
    const res = evaluateClause(cl, facts);
    if (!res.matched) {
      return { matched: false, hitFacts: [] };
    }
    if (res.hitLabel) hitFacts.push(res.hitLabel);
  }

  // OR 组：至少一条成立（若非空）
  if (orList.length > 0) {
    let anyOrHit = false;
    for (const cl of orList) {
      const res = evaluateClause(cl, facts);
      if (res.matched) {
        anyOrHit = true;
        if (res.hitLabel) hitFacts.push(res.hitLabel);
      }
    }
    if (!anyOrHit) {
      return { matched: false, hitFacts: [] };
    }
  }

  return { matched: true, hitFacts: Array.from(new Set(hitFacts)) };
}

/**
 * 沿 13 种疾病精细追问树推进（支持支气管扩张 redirect_to_answer 跳转）
 */
export function resolveDiseaseTreeOutcome(
  treeRecord: DiseaseTreeRecord,
  answers: string[]
): {
  completed: boolean;
  nextNode: DiseaseTreeNode | null;
  outcomeMap: DiseaseTreeRecord['direct_results'];
  traceLabels: string[];
} {
  if (!treeRecord.has_decision_tree || !treeRecord.tree) {
    return {
      completed: true,
      nextNode: null,
      outcomeMap: treeRecord.direct_results,
      traceLabels: [`疾病=${treeRecord.name}（直出精细结论）`],
    };
  }

  const root = treeRecord.tree;
  let currentNode: DiseaseTreeNode = root;
  const traceLabels: string[] = [`疾病=${treeRecord.name}`];

  for (let i = 0; i < answers.length; i += 1) {
    const ans = answers[i];
    const opt = currentNode.options.find((o) => o.label === ans);
    if (!opt) {
      return { completed: false, nextNode: currentNode, outcomeMap: null, traceLabels };
    }
    traceLabels.push(`${currentNode.question}=${opt.label}`);

    // 支持“按照现症处理”跳转节点
    if (opt.redirect_to_answer) {
      const redirectOpt = root.options.find((o) => o.label === opt.redirect_to_answer);
      if (redirectOpt?.next) {
        traceLabels.push(`转入现症评估(${opt.redirect_note || '按照现症处理'})`);
        currentNode = redirectOpt.next;
        continue;
      }
    }

    if (opt.results) {
      return { completed: true, nextNode: null, outcomeMap: opt.results, traceLabels };
    }
    if (opt.next) {
      currentNode = opt.next;
      continue;
    }
    return { completed: false, nextNode: currentNode, outcomeMap: null, traceLabels };
  }

  return { completed: false, nextNode: currentNode, outcomeMap: null, traceLabels };
}

function mapProductTypeToTreeKey(productType: string): '寿险' | '重疾险' | '健康险' | '防癌险' | null {
  if (productType === '寿险') return '寿险';
  if (productType === '重疾险') return '重疾险';
  if (productType === '健康险' || productType === '医疗险') return '健康险';
  if (productType === '防癌险') return '防癌险';
  return null;
}

function isSimpleSingleDiseaseRule(rule: RuleRecord, diseaseName: string): boolean {
  const allClauses = [...(rule.andClauses || []), ...(rule.orClauses || [])];
  if (allClauses.length !== 1) return false;
  const only = allClauses[0];
  return (
    only.field === '疾病' &&
    only.operator === '患有' &&
    normalizeDiseaseName(String(only.value)) === normalizeDiseaseName(diseaseName)
  );
}

/** 规则 AND 组中「疾病 患有 X」所指的疾病（标准化后），无则返回 null */
function andDiseaseOf(rule: RuleRecord): string | null {
  const cl = (rule.andClauses || []).find((c) => c.field === '疾病' && c.operator === '患有');
  return cl ? normalizeDiseaseName(String(cl.value)) : null;
}

/**
 * 同病种具体规则优先：就地从 matchedRules 中移除被取代的笼统规则，并在取代它的具体规则上留痕。
 * 「具体规则」= AND 组含「疾病 患有 X」且还有其他条件；「笼统规则」= 仅有「疾病 患有 X」一个条件。
 * 只处理通用规则库命中（精细追问树已在评估阶段跳过同病种笼统规则）。
 */
export function supersedeGenericRules(matchedRules: MatchedRuleDetail[], activeRules: RuleRecord[]): void {
  const ruleByCode = new Map(activeRules.map((r) => [r.ruleCode, r]));
  const specificByDisease = new Map<string, MatchedRuleDetail[]>();
  const genericHits: Array<{ hit: MatchedRuleDetail; disease: string }> = [];

  for (const hit of matchedRules) {
    if (hit.ruleSource !== 'rule_base') continue;
    const rule = ruleByCode.get(hit.ruleCode);
    if (!rule) continue;
    const disease = andDiseaseOf(rule);
    if (!disease) continue;
    if (isSimpleSingleDiseaseRule(rule, disease)) {
      genericHits.push({ hit, disease });
    } else {
      const list = specificByDisease.get(disease) || [];
      list.push(hit);
      specificByDisease.set(disease, list);
    }
  }

  for (const { hit, disease } of genericHits) {
    const specifics = specificByDisease.get(disease);
    if (!specifics || specifics.length === 0) continue;
    const note = `${hit.ruleCode} ${hit.ruleName}（${hit.conclusion}，只看病名的笼统规则）`;
    for (const sp of specifics) {
      sp.overriddenRules = Array.from(new Set([...(sp.overriddenRules || []), note]));
    }
    const idx = matchedRules.indexOf(hit);
    if (idx >= 0) matchedRules.splice(idx, 1);
  }

  // 同一种病命中多条加费规则时只取比例最高的一条，避免同一风险重复加费（如 160/100 同时命中按数值与按分级的两条规则）；
  // 按规则实际关联到的疾病分组，所以只写指标、没写病名的规则也会参与去重；不同疾病之间的加费照常累加
  const diseases = new Set(matchedRules.flatMap((h) => h.relatedDiseases || []));
  for (const disease of diseases) {
    const surcharges = matchedRules.filter(
      (h) =>
        h.ruleSource === 'rule_base' && h.conclusion === '加费承保' && (h.relatedDiseases || []).includes(disease)
    );
    if (surcharges.length < 2) continue;
    const keep = surcharges.reduce((best, h) => ((h.extraRate ?? 0) > (best.extraRate ?? 0) ? h : best));
    for (const dup of surcharges) {
      if (dup === keep) continue;
      keep.overriddenRules = Array.from(
        new Set([...(keep.overriddenRules || []), `${dup.ruleCode} ${dup.ruleName}（同病种重复加费，取最高比例）`])
      );
      const idx = matchedRules.indexOf(dup);
      if (idx >= 0) matchedRules.splice(idx, 1);
    }
  }
}

function normalizeConclusionEnum(raw: string): ConclusionType {
  const valid: ConclusionType[] = ['标准体承保', '加费承保', '除外责任', '延期承保', '拒保', '转人工'];
  if (valid.includes(raw as ConclusionType)) return raw as ConclusionType;
  if (raw.includes('拒保') || raw.includes('无法承保')) return '拒保';
  if (raw.includes('延期')) return '延期承保';
  if (raw.includes('除外')) return '除外责任';
  if (raw.includes('加费')) return '加费承保';
  if (raw.includes('人工')) return '转人工';
  return '标准体承保';
}

/**
 * 核心确定性预核保裁决引擎（100% 本地纯逻辑，零大模型裁决参与）
 */
export function evaluateUnderwriting(params: {
  productType: string;
  facts: CustomerFacts;
  rules: RuleRecord[];
  diseaseTrees?: DiseaseTreeRecord[];
}): UnderwritingDecision {
  const { productType, rules } = params;
  const diseaseTrees = params.diseaseTrees || SEED_DISEASE_TREES;
  const facts = normalizeCustomerFacts(params.facts);

  const matchedRules: MatchedRuleDetail[] = [];
  const treeCoveredDiseases = new Set<string>();
  const openTreeQuestions = new Map<string, string>();
  const missingInfoHints: string[] = [];

  // 1) 优先评估 13 种疾病精细决策树（来源：作业材料.xlsx）
  const treeKey = mapProductTypeToTreeKey(productType);
  const treeIndex = new Map<string, DiseaseTreeRecord>();
  for (const t of diseaseTrees) {
    treeIndex.set(normalizeDiseaseName(t.name), t);
  }

  for (const dis of facts.diseases) {
    const normDis = normalizeDiseaseName(dis);
    const treeRec = treeIndex.get(normDis);
    if (!treeRec || !treeKey) continue;

    const answers = facts.treeAnswers[treeRec.name] || facts.treeAnswers[normDis] || [];
    const resolved = resolveDiseaseTreeOutcome(treeRec, answers);
    if (resolved.completed && resolved.outcomeMap) {
      const outcome: DiseaseOptionOutcome | undefined = resolved.outcomeMap[treeKey];
      if (outcome) {
        const concl = normalizeConclusionEnum(outcome.conclusion);
        treeCoveredDiseases.add(normDis);
        matchedRules.push({
          ruleCode: `${treeRec.disease_id}-${treeKey}`,
          ruleName: `${treeRec.name}精细核保决策树（${treeKey}）`,
          ruleSource: 'disease_tree',
          ruleType: '精细决策树',
          priority: 3,
          conclusion: concl,
          extraRate: null,
          exclusionParts: outcome.exclusion_note || (concl === '除外责任' ? outcome.raw_text : ''),
          deferMonths: null,
          description: outcome.raw_text || `${treeRec.name}精细核保结论：${concl}`,
          hitFacts: resolved.traceLabels,
          relatedDiseases: [normDis],
        });
      }
    } else if (treeRec.has_decision_tree) {
      openTreeQuestions.set(normDis, resolved.nextNode?.question || '分型与病情细节');
    }
  }

  // 2) 遍历当前险种下所有已启用通用规则（按 priority 升序）
  const activeRules = rules
    .filter((r) => r.enabled && r.productType === productType)
    .sort((a, b) => a.priority - b.priority || a.ruleCode.localeCompare(b.ruleCode));

  for (const rule of activeRules) {
    // 若该规则仅为单病种兜底，且该疾病已由 13 病精细决策树完成裁决，则跳过兜底规则避免重复冲突
    let coveredByTree = false;
    for (const tDis of treeCoveredDiseases) {
      if (isSimpleSingleDiseaseRule(rule, tDis)) {
        coveredByTree = true;
        break;
      }
    }
    if (coveredByTree) continue;

    const { matched, hitFacts } = evaluateSingleRule(rule, facts);
    if (matched) {
      const concl = normalizeConclusionEnum(rule.conclusion);
      matchedRules.push({
        ruleCode: rule.ruleCode,
        ruleName: rule.ruleName,
        ruleSource: 'rule_base',
        ruleType: rule.ruleType,
        priority: rule.priority,
        conclusion: concl,
        extraRate: rule.extraRate,
        exclusionParts: rule.exclusionParts || '',
        deferMonths: rule.deferMonths,
        description: rule.description || rule.ruleName,
        hitFacts,
        relatedDiseases: diseasesHitByRule(rule, facts),
      });
    }
  }

  // 2b) 同病种具体规则优先：某疾病已命中带细分指标的具体规则时，仅凭病名的笼统规则不再参与裁决
  //     （例：TI-RADS 3 级且 ≤10mm 命中 UW-CC-003 除外，则 UW-CC-278「患有甲状腺结节即拒保」被取代）。
  //     未命中任何具体规则时，笼统规则照常兜底；不同疾病之间仍按最严结论聚合。
  supersedeGenericRules(matchedRules, activeRules);

  // 3) 逐个疾病与异常指标核对：有没有规则覆盖、缺不缺信息、为什么要转人工
  const risks = assessRisks({ facts, matchedRules, activeRules, openTreeQuestions });
  const { riskPoints, transferItems, unmatchedAnomalies, missingItems } = risks;
  missingInfoHints.push(...risks.missingInfoHints);

  // 4) 按核保严格度聚合最终结论与附加参数
  let worstConclusion: ConclusionType = strictestConclusion(matchedRules);
  // 还有必须由人判断的事项时，不能给出“标准体承保”
  if (worstConclusion === '标准体承保' && transferItems.length > 0) worstConclusion = '转人工';
  const transferToHuman = worstConclusion === '转人工' || transferItems.length > 0;

  // 5) 组装医学科普卡片与所需核保资料清单
  const popCards: MedicalPopCard[] = [];
  const addedPop = new Set<string>();

  const pushPopCard = (key: string) => {
    if (addedPop.has(key)) return;
    const tRec = treeIndex.get(key);
    const kb = findKnowledgeEntry(key);
    if (tRec) {
      // 追问树疾病：正文与资料清单沿用老师作业材料
      addedPop.add(key);
      const references = mergeTreeReferences(tRec, kb?.references);
      const primary = primaryReference(references);
      popCards.push({
        diseaseName: tRec.name,
        category: tRec.category,
        summary: tRec.definition,
        requiredDocs: tRec.required_docs,
        missingImpact: tRec.missing_impact,
        authoritySource: primary.name,
        authorityUrl: primary.url,
        updatedAt: kb ? MEDICAL_KNOWLEDGE_CHECKED_AT : tRec.updated_at,
        keyPoints: kb?.underwriting_focus,
        references,
      });
      return;
    }
    if (kb && !kb.references_only && kb.summary) {
      addedPop.add(key);
      addedPop.add(kb.name);
      const primary = primaryReference(kb.references);
      popCards.push({
        diseaseName: kb.name,
        category: kb.category || '',
        summary: kb.summary,
        requiredDocs: kb.required_docs || [],
        missingImpact: kb.missing_impact || '',
        authoritySource: primary.name,
        authorityUrl: primary.url,
        updatedAt: MEDICAL_KNOWLEDGE_CHECKED_AT,
        keyPoints: kb.underwriting_focus,
        references: kb.references,
      });
    }
  };

  for (const d of facts.diseases) pushPopCard(normalizeDiseaseName(d));
  for (const u of unmatchedAnomalies) pushPopCard(u);
  if (facts.bmi !== undefined && facts.bmi >= 27) pushPopCard('BMI偏高');

  const requiredDocsSummary = popCards.map((c) => ({
    disease: c.diseaseName,
    docs: c.requiredDocs,
    missingImpact: c.missingImpact,
  }));

  const terms = summarizeMatchedTerms(matchedRules, worstConclusion);

  return {
    finalConclusion: worstConclusion,
    autoConclusion: worstConclusion,
    transferToHuman,
    transferReasons: transferItems.map((t) => t.text),
    transferItems,
    riskPoints,
    missingItems,
    extraRateTotal: terms.extraRateTotal,
    extraRateInfo: terms.extraRateInfo,
    exclusionPartsList: terms.exclusionPartsList,
    exclusionPartsText: terms.exclusionParts,
    deferMonthsMax: terms.deferMonthsMax,
    deferMonthsInfo: terms.deferMonthsInfo,
    matchedRules,
    unmatchedAnomalies,
    missingInfoHints,
    popCards,
    requiredDocsSummary,
    disclaimer: MANDATORY_DISCLAIMER,
  };
}
