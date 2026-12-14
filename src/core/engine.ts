import { extractReferencedFields } from './dsl';
import { normalizeCustomerFacts, normalizeDiseaseName, normalizeEnumValue } from './normalizer';
import { summarizeMatchedTerms } from './policyTerms';
import { SEED_DISEASE_TREES } from './seedData';
import {
  MANDATORY_DISCLAIMER,
  type ConclusionType,
  type CustomerFacts,
  type DiseaseOptionOutcome,
  type DiseaseTreeNode,
  type DiseaseTreeRecord,
  type DslClause,
  type MatchedRuleDetail,
  type MedicalPopCard,
  type RuleRecord,
  type UnderwritingDecision,
} from './types';

const CONCLUSION_SEVERITY: Record<ConclusionType, number> = {
  标准体承保: 0,
  加费承保: 1,
  除外责任: 2,
  转人工: 3,
  延期承保: 4,
  拒保: 5,
};

/** 常见高频体检异常/慢病的内置科普与资料清单（补足 13 种疾病之外的演示与离线兜底覆盖） */
const COMMON_POP_KNOWLEDGE: Record<string, Omit<MedicalPopCard, 'diseaseName'>> = {
  脂肪肝: {
    category: '消化与代谢系统',
    summary:
      '脂肪肝（肝脂肪变性）是指肝细胞内脂肪过度蓄积，常见于超重/肥胖、代谢综合征或饮酒人群。轻度单纯性脂肪肝且肝功能（ALT/AST）正常时，风险通常可控；若合并肝功能异常、肝纤维化或酒精性肝炎，核保风险会明显上升。',
    requiredDocs: [
      '腹部超声（肝胆脾彩超）报告（需明确轻/中/重度分级）',
      '近 6 个月肝功能检查报告（ALT、AST、GGT、总胆红素）',
      '血脂与空腹血糖报告（评估是否合并代谢综合征）',
    ],
    missingImpact:
      '若缺失肝功能数值或超声分级描述，无法区分单纯轻度脂肪肝与脂肪性肝炎，可能导致加费比例提高、除外范围扩大或转人工复核。',
    authoritySource: '中华医学会肝病学分会《代谢相关（非酒精性）脂肪性肝病防治指南》',
    authorityUrl: 'https://www.cma.org.cn/',
    updatedAt: '2026-03',
  },
  高血压: {
    category: '心血管系统',
    summary:
      '高血压以体循环动脉压持续升高为特征（诊室收缩压 ≥140 mmHg 和/或舒张压 ≥90 mmHg）。核保核心关注血压分级（1/2/3 级）、近半年控制平稳度、用药方案以及是否累及心、脑、肾、眼底等靶器官。',
    requiredDocs: [
      '近 3–6 个月多次血压监测记录或门诊病历',
      '心电图、心脏超声及肾功能/尿常规报告（排除靶器官损害）',
      '当前降压药物名称及剂量清单',
    ],
    missingImpact:
      '若缺少近半年血压控制记录或未排查靶器官损害，系统难以按 1 级/2 级平稳控制标准评估，可能直接转人工或提高加费幅度。',
    authoritySource: '中国高血压防治指南修订委员会《中国高血压防治指南（2024 修订版）》',
    authorityUrl: 'https://www.nhc.gov.cn/',
    updatedAt: '2026-03',
  },
  甲状腺结节: {
    category: '内分泌系统',
    summary:
      '甲状腺结节在成人超声体检中极为常见，绝大多数为良性。核保重点依据 TI-RADS 分级（1–3 级多偏良性，4 级及以上恶性风险升高）、结节最大径、边界/钙化特征及穿刺病理结果综合评判。',
    requiredDocs: [
      '近 6 个月甲状腺及颈部淋巴结超声报告（须含 TI-RADS 分级与最大径）',
      '甲状腺功能五项（FT3、FT4、TSH 等）报告',
      '若做过细针穿刺（FNA）或手术，须提供细胞学/病理报告',
    ],
    missingImpact:
      '缺少 TI-RADS 分级或结节尺寸描述时，无法判断是否符合 3 级以下除外承保条件，通常需补充超声复查或转人工核保。',
    authoritySource: '中华医学会内分泌学分会《甲状腺结节和分化型甲状腺癌诊治指南》',
    authorityUrl: 'https://www.cma.org.cn/',
    updatedAt: '2026-03',
  },
  糖尿病: {
    category: '内分泌与代谢系统',
    summary:
      '糖尿病是以慢性高血糖为特征的代谢性疾病。核保重点评估分型（1 型/2 型/妊娠期）、空腹血糖、糖化血红蛋白（HbA1c）、确诊年限及是否存在肾病、视网膜病变、神经病变等并发症。',
    requiredDocs: [
      '空腹血糖、餐后 2 小时血糖及糖化血红蛋白（HbA1c）检查报告',
      '内分泌科门诊/住院病历及降糖用药清单',
      '尿微量白蛋白、肾功能及眼底检查报告（排查微血管并发症）',
    ],
    missingImpact:
      '若未提供糖化血红蛋白或并发症排查资料，无法按轻度控制良好标准加费，可能面临延期或拒保。',
    authoritySource: '中华医学会糖尿病学分会《中国 2 型糖尿病防治指南》',
    authorityUrl: 'https://www.cma.org.cn/',
    updatedAt: '2026-03',
  },
  乙肝: {
    category: '感染与肝病系统',
    summary:
      '乙型肝炎病毒感染按血清学与病毒活跃度可分为乙肝携带者、小三阳、大三阳及慢性活动性乙肝。核保核心看乙肝两对半、HBV-DNA 载量、肝功能（ALT/AST）与肝脏超声/弹性成像。',
    requiredDocs: [
      '乙肝五项（两对半）定量报告',
      'HBV-DNA 病毒载量及近半年肝功能报告',
      '肝脏超声（及甲胎蛋白 AFP）检查报告',
    ],
    missingImpact:
      '缺失肝功能或 HBV-DNA 指标时，无法区分健康携带/小三阳稳定期与活动性肝炎，将触发延期或转人工。',
    authoritySource: '中华医学会肝病学分会《慢性乙型肝炎防治指南》',
    authorityUrl: 'https://www.cma.org.cn/',
    updatedAt: '2026-03',
  },
  BMI偏高: {
    category: '体格与代谢指标',
    summary:
      '体重指数（BMI = 体重kg / 身高m²）是评估超重与肥胖的核心指标。BMI ≥ 27 会显著增加高血压、糖尿病、脂肪肝及心脑血管事件风险，健康险与重疾险通常设置分档加费或拒保阈值。',
    requiredDocs: ['近 6 个月体检身高体重记录', '血压、血脂、空腹血糖及肝胆超声报告（排除代谢并发症）'],
    missingImpact: '若同时合并血压、血糖或血脂异常，可能由单纯 BMI 加费升级为复合风险评估或人工核保。',
    authoritySource: '国家卫健委《中国成人超重和肥胖症预防控制指南》',
    authorityUrl: 'https://www.nhc.gov.cn/',
    updatedAt: '2026-03',
  },
  胰腺回声增强: {
    category: '消化系统超声异常',
    summary:
      '体检腹部超声提示“胰腺回声增强”常见于胰腺脂肪浸润（常与超重、脂肪肝伴发）或慢性胰腺炎早期改变，单凭体检初筛超声无法完全排除慢性胰腺病变。',
    requiredDocs: [
      '消化内科复查报告（腹部增强 CT 或 MRI 胰腺平扫）',
      '血清淀粉酶、脂肪酶及空腹血糖/糖化血红蛋白检查',
    ],
    missingImpact: '该项异常未纳入标准化自动通过规则，缺失专科复查与酶学报告时建议转人工核保进一步评估。',
    authoritySource: '中华医学会消化病学分会《慢性胰腺炎诊治指南》',
    authorityUrl: 'https://www.cma.org.cn/',
    updatedAt: '2026-03',
  },
  QRS时限增宽: {
    category: '心血管电生理异常',
    summary:
      '心电图提示 QRS 波群时限增宽（通常 >110–120ms）可能见于室内传导阻滞、束支传导阻滞（如左/右束支阻滞）或心室肥大，需结合 12 导联细节与心脏彩超排除器质性心脏病。',
    requiredDocs: [
      '完整 12 导联心电图原图及心内科诊断意见',
      '心脏超声（UCG）报告（排除心肌病或结构性心脏异常）',
    ],
    missingImpact: '若未明确传导阻滞具体分型且缺乏心脏超声排除器质性病变，需由核保员人工审阅心电图原件。',
    authoritySource: '中华医学会心电生理和起搏分会《心电图诊断标准专家共识》',
    authorityUrl: 'https://www.cma.org.cn/',
    updatedAt: '2026-03',
  },
};

/** 纯体格 BMI 表述：当已采集 BMI 数值时由 BMI 规则负责评估，不误报为“未收录临床异常” */
function isBmiDescriptiveTerm(term: string): boolean {
  const clean = term.trim();
  if (!clean) return false;
  return (
    clean.includes('体重指数') ||
    clean.toUpperCase().includes('BMI') ||
    /^(?:轻度|中度|重度|单纯性?)?(?:肥胖|超重|偏胖|体重偏高|体重超标|体脂偏高)症?$/.test(clean)
  );
}

/** 哪些体检报告原始阳性表述属于已由数值/已有疾病规则覆盖的正常映射，不重复列为“未收录异常” */
function isAnomalyCoveredByFacts(anomaly: string, facts: CustomerFacts, matchedDiseases: Set<string>): boolean {
  const clean = anomaly.trim();
  if (!clean) return true;
  if (isBmiDescriptiveTerm(clean) || clean.includes('超重') || clean.includes('肥胖')) {
    return facts.bmi !== undefined;
  }
  const norm = normalizeDiseaseName(clean);
  if (matchedDiseases.has(norm) || matchedDiseases.has(clean)) {
    return true;
  }
  // 轻度屈光不正（常见近视/散光）不视为重疾拒保项，但可标注提示；若用户买了眼科相关医疗险可留痕
  if (clean.includes('脂肪肝') && matchedDiseases.has('脂肪肝')) {
    return true;
  }
  if (clean.includes('高血压') && matchedDiseases.has('高血压')) {
    return true;
  }
  return false;
}

/**
 * 读取 CustomerFacts 中对应 20 个标准 DSL 字段的值
 */
export function getFactValueForField(facts: CustomerFacts, field: string): unknown {
  switch (field) {
    case '年龄':
      return facts.age;
    case '职业类别':
      return facts.occupationClass;
    case 'BMI':
      return facts.bmi;
    case '爱好':
      return facts.hobby;
    case '伤残等级':
      return facts.disabilityGrade;
    case '是否怀孕':
      return facts.isPregnant;
    case '孕期并发症':
      return facts.pregnancyComplications;
    case '疾病':
      return facts.diseases;
    case '病情等级':
      return facts.diseaseGrade;
    case '病情程度':
      return facts.diseaseSeverity;
    case '是否服药':
      return facts.onMedication;
    case '是否有并发症':
      return facts.hasComplications;
    case '确诊年数':
      return facts.diagnosisYears;
    case '收缩压':
      return facts.systolicBp;
    case '舒张压':
      return facts.diastolicBp;
    case 'TI-RADS分级':
      return facts.tiRadsGrade;
    case '结节最大径':
      return facts.noduleMaxDiameterMm;
    case '空腹血糖':
      return facts.fastingGlucose;
    case '乙肝状态':
      return facts.hbvStatus;
    case '肝功能正常':
      return facts.liverFunctionNormal;
    default:
      return undefined;
  }
}

/**
 * 评估单条 DSL 子句
 */
export function evaluateClause(
  clause: DslClause,
  facts: CustomerFacts
): { matched: boolean; hitLabel: string | null } {
  const actual = getFactValueForField(facts, clause.field);
  if (actual === undefined || actual === null || actual === '') {
    return { matched: false, hitLabel: null };
  }

  if (clause.field === '疾病' && clause.operator === '患有') {
    const targetDisease = normalizeDiseaseName(String(clause.value));
    const list = Array.isArray(actual) ? actual.map((d) => normalizeDiseaseName(String(d))) : [];
    const hit = list.includes(targetDisease);
    return { matched: hit, hitLabel: hit ? `疾病=${targetDisease}` : null };
  }

  if (clause.operator === '等于') {
    const normActual = normalizeEnumValue(clause.field, actual as string | number);
    const normTarget = normalizeEnumValue(clause.field, clause.value);
    const hit = String(normActual) === String(normTarget);
    return { matched: hit, hitLabel: hit ? `${clause.field}=${normActual}` : null };
  }

  const numActual = Number(actual);
  const numTarget = Number(clause.value);
  if (Number.isNaN(numActual) || Number.isNaN(numTarget)) {
    return { matched: false, hitLabel: null };
  }

  if (clause.operator === '大于等于') {
    const hit = numActual >= numTarget;
    return { matched: hit, hitLabel: hit ? `${clause.field}=${numActual}` : null };
  }
  if (clause.operator === '小于等于') {
    const hit = numActual <= numTarget;
    return { matched: hit, hitLabel: hit ? `${clause.field}=${numActual}` : null };
  }

  return { matched: false, hitLabel: null };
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
  const matchedDiseases = new Set<string>();
  const missingInfoHints: string[] = [];
  const transferReasons: string[] = [];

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
        matchedDiseases.add(normDis);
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
        });
        if (outcome.needs_manual_review || concl === '转人工') {
          transferReasons.push(`「${treeRec.name}」按精细核保树要求提交详细病史资料进行人工核保`);
        }
      }
    } else if (treeRec.has_decision_tree) {
      missingInfoHints.push(`「${treeRec.name}」精细追问尚未完成（待答：${resolved.nextNode?.question || '分型与病情细节'}），当前已回落通用规则兜底评估。`);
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
      for (const cl of [...rule.andClauses, ...rule.orClauses]) {
        if (cl.field === '疾病') {
          matchedDiseases.add(normalizeDiseaseName(String(cl.value)));
        } else if (cl.field === '是否怀孕' || cl.field === '孕期并发症') {
          // 意外险等通过「是否怀孕/孕期并发症」字段命中孕产规则时，视为已覆盖「妊娠」
          matchedDiseases.add('妊娠');
        }
      }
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
      });
    }
  }

  // 3) 识别未收录于规则库的疾病与体检报告阳性异常（诚实提示，绝不静默漏判）
  const unmatchedAnomalies: string[] = [];
  for (const dis of facts.diseases) {
    const normDis = normalizeDiseaseName(dis);
    if (!matchedDiseases.has(normDis)) {
      // 纯体格 BMI 表述在已有 BMI 数值时交由 BMI 规则评估，不重复报作未收录疾病
      if (facts.bmi !== undefined && isBmiDescriptiveTerm(normDis)) {
        continue;
      }
      // 检查是否是因为多条件规则缺少细分指标或超出自动档位导致未命中
      const relatedMultiRules = activeRules.filter((r) =>
        [...r.andClauses, ...r.orClauses].some(
          (cl) => cl.field === '疾病' && normalizeDiseaseName(String(cl.value)) === normDis
        )
      );
      if (relatedMultiRules.length > 0) {
        const needed = new Set<string>();
        for (const mr of relatedMultiRules) {
          for (const f of extractReferencedFields(mr.andClauses, mr.orClauses)) {
            if (f !== '疾病' && getFactValueForField(facts, f) === undefined) {
              needed.add(f);
            }
          }
        }
        if (needed.size > 0) {
          missingInfoHints.push(
            `「${normDis}」缺少精细指标（${Array.from(needed).join('、')}），暂未触发对应档位规则，建议补充后重评或转人工。`
          );
          transferReasons.push(`「${normDis}」缺少核保判定关键指标（${Array.from(needed).join('、')}）`);
        } else {
          transferReasons.push(`「${normDis}」未落入当前险种自动化规则覆盖区间，建议转人工核保复核`);
        }
      } else {
        unmatchedAnomalies.push(normDis);
      }
    }
  }

  for (const rawAnom of facts.rawAnomalies || []) {
    if (!isAnomalyCoveredByFacts(rawAnom, facts, matchedDiseases)) {
      if (!unmatchedAnomalies.includes(rawAnom)) {
        unmatchedAnomalies.push(rawAnom);
      }
    }
  }

  // 过滤掉轻微屈光不正（除非需要留痕提示，但胰腺回声增强/QRS时限增宽等器质/电生理异常强制触发转人工建议）
  const clinicalUnmatched = unmatchedAnomalies.filter(
    (a) => !a.includes('屈光不正') && !a.includes('近视') && !a.includes('视力')
  );
  if (clinicalUnmatched.length > 0) {
    transferReasons.push(
      `存在规则库未收录的临床异常（${clinicalUnmatched.join('、')}），需补充专科复查资料并建议转人工核保`
    );
  }

  // 检查基础必填要素缺失提示
  const baseMissing: string[] = [];
  if (facts.age === undefined) baseMissing.push('年龄');
  if (!facts.gender) baseMissing.push('性别');
  if (facts.occupationClass === undefined) baseMissing.push('职业类别');
  if (facts.bmi === undefined) baseMissing.push('身高/体重（BMI）');
  if (!facts.smoking) baseMissing.push('吸烟史');
  if (!facts.drinking) baseMissing.push('饮酒史');
  if (baseMissing.length > 0) {
    missingInfoHints.unshift(`尚缺基础投保要素：${baseMissing.join('、')}，补全后预核保结论更准确。`);
  }

  // 4) 按核保严格度聚合最终结论与附加参数
  let worstConclusion: ConclusionType = '标准体承保';

  for (const hit of matchedRules) {
    if (CONCLUSION_SEVERITY[hit.conclusion] > CONCLUSION_SEVERITY[worstConclusion]) {
      worstConclusion = hit.conclusion;
    }
  }

  const transferToHuman =
    worstConclusion === '转人工' ||
    transferReasons.length > 0;

  // 若无自动命中任何非标体规则，但存在未收录临床异常，则主结论置为“转人工”
  if (worstConclusion === '标准体承保' && clinicalUnmatched.length > 0) {
    worstConclusion = '转人工';
  }

  // 5) 组装医学科普卡片与所需核保资料清单
  const popCards: MedicalPopCard[] = [];
  const addedPop = new Set<string>();

  const pushPopCard = (key: string) => {
    if (addedPop.has(key)) return;
    const tRec = treeIndex.get(key);
    if (tRec) {
      addedPop.add(key);
      popCards.push({
        diseaseName: tRec.name,
        category: tRec.category,
        summary: tRec.definition,
        requiredDocs: tRec.required_docs,
        missingImpact: tRec.missing_impact,
        authoritySource: tRec.authority_source,
        authorityUrl: tRec.authority_url,
        updatedAt: tRec.updated_at,
      });
      return;
    }
    const common = COMMON_POP_KNOWLEDGE[key];
    if (common) {
      addedPop.add(key);
      popCards.push({ diseaseName: key, ...common });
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
    transferReasons: Array.from(new Set(transferReasons)),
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
