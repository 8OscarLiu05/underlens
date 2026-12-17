import { evaluateClause } from './clauseEval';
import { fieldLabel, listFactEntries, type FactEntry } from './factEntries';
import { calculateHypertensionGrade, normalizeDiseaseName } from './normalizer';
import { assessRule, diseasesTargetedByRule, indicatorFieldsOf, simplifyMissingFields } from './ruleAssociation';
import type {
  ConclusionType,
  CustomerFacts,
  MatchedRuleDetail,
  RiskPoint,
  RuleRecord,
  TransferItem,
} from './types';

export const CONCLUSION_SEVERITY: Record<ConclusionType, number> = {
  标准体承保: 0,
  加费承保: 1,
  除外责任: 2,
  转人工: 3,
  延期承保: 4,
  拒保: 5,
};

export function strictestConclusion(hits: MatchedRuleDetail[]): ConclusionType {
  return hits.reduce<ConclusionType>(
    (worst, h) => (CONCLUSION_SEVERITY[h.conclusion] > CONCLUSION_SEVERITY[worst] ? h.conclusion : worst),
    '标准体承保'
  );
}

/** 纯体格 BMI 表述：当已采集 BMI 数值时由 BMI 规则负责评估，不误报为“未收录临床异常” */
export function isBmiDescriptiveTerm(term: string): boolean {
  const clean = term.trim();
  if (!clean) return false;
  return (
    clean.includes('体重指数') ||
    clean.toUpperCase().includes('BMI') ||
    /^(?:轻度|中度|重度|单纯性?)?(?:肥胖|超重|偏胖|体重偏高|体重超标|体脂偏高)症?$/.test(clean)
  );
}

/** 屈光问题不影响核保，只留痕 */
function isVisionOnly(term: string): boolean {
  return term.includes('屈光不正') || term.includes('近视') || term.includes('视力');
}

/** 一种疾病的处理结果，取命中规则里最严格的一条 */
function describeOutcome(hits: MatchedRuleDetail[]): string {
  const worst = strictestConclusion(hits);
  const top = hits.filter((h) => h.conclusion === worst);
  if (worst === '加费承保') {
    const rate = Math.max(...top.map((h) => h.extraRate ?? 0));
    return rate > 0 ? `加费承保 ${rate}%` : '加费承保（比例待复核）';
  }
  if (worst === '除外责任') {
    const parts = Array.from(new Set(top.map((h) => h.exclusionParts.trim()).filter(Boolean)));
    return parts.length > 0 ? `除外责任：${parts.join('；')}` : '除外责任';
  }
  if (worst === '延期承保') {
    const months = Math.max(...top.map((h) => h.deferMonths ?? 0));
    return months > 0 ? `延期承保 ${months} 个月` : '延期承保';
  }
  return worst === '转人工' ? '转人工核保' : worst;
}

/** 同一种病命中了结论不同的多条规则时，写明如何取舍 */
function describeConflict(hits: MatchedRuleDetail[]): string | undefined {
  const kinds = new Set(hits.map((h) => h.conclusion));
  if (kinds.size < 2) return undefined;
  return `命中 ${hits.length} 条结论不同的规则，按最严格的“${strictestConclusion(hits)}”处理`;
}

function isNameOnlyRule(rule: RuleRecord): boolean {
  const clauses = [...(rule.andClauses || []), ...(rule.orClauses || [])];
  return clauses.length > 0 && clauses.every((c) => c.field === '疾病');
}

/** 指标异常、但客户没有告知对应疾病 */
interface IndicatorSign {
  disease: string;
  fields: string[];
  finding: string;
}

/** 本人患有：“高血压家族史”说的是家人，不算 */
function hasDisease(facts: CustomerFacts, ...keywords: string[]): boolean {
  return facts.diseases.some((d) => !d.endsWith('家族史') && keywords.some((k) => d.includes(k)));
}

/** 这个险种的规则写明了该异常，而且都按标准体承保（如意外险对检查单上的心电图描述） */
function isHarmlessByRule(term: string, activeRules: RuleRecord[]): boolean {
  const name = normalizeDiseaseName(term);
  const related = activeRules.filter(
    (r) => [...r.andClauses, ...r.orClauses].every((c) => c.field === '疾病') && diseasesTargetedByRule(r).includes(name)
  );
  return related.length > 0 && related.every((r) => r.conclusion === '标准体承保');
}

/** 血压按《中国高血压防治指南》分级；空腹血糖 ≥7.0 达到糖尿病诊断切点，6.1–6.9 为空腹血糖受损 */
function findIndicatorSigns(facts: CustomerFacts): IndicatorSign[] {
  const signs: IndicatorSign[] = [];
  const grade = calculateHypertensionGrade(facts.systolicBp, facts.diastolicBp);
  if (grade && !hasDisease(facts, '高血压')) {
    signs.push({ disease: '高血压', fields: ['收缩压', '舒张压'], finding: `血压达到高血压 ${grade} 级标准` });
  }
  const glucose = facts.fastingGlucose;
  if (glucose !== undefined && glucose >= 6.1 && !hasDisease(facts, '糖尿病', '血糖受损')) {
    signs.push({
      disease: '糖尿病',
      fields: ['空腹血糖'],
      finding: glucose >= 7 ? '空腹血糖达到糖尿病诊断切点' : '空腹血糖高于正常',
    });
  }
  return signs;
}

/**
 * 针对某种病，哪些信息还值得问：只看补充后可能命中、而且会让结论变严的规则。
 * 已经命中的规则不比它们宽松时，再问也不改变结论，就不问了。
 */
export function fieldsWorthAsking(disease: string, activeRules: RuleRecord[], facts: CustomerFacts): string[] {
  const severity = (r: RuleRecord) =>
    (CONCLUSION_SEVERITY[r.conclusion as ConclusionType] ?? 0) * 1000 + (r.extraRate ?? 0);
  const targeted = activeRules
    .filter((r) => diseasesTargetedByRule(r).includes(disease))
    .map((rule) => ({ rule, ...assessRule(rule, facts) }));
  // 只看病名的笼统规则会被带指标的具体规则取代，不能当作已有定论
  const settled = targeted.filter((t) => t.state === 'matched' && !isNameOnlyRule(t.rule)).map((t) => severity(t.rule));
  const floor = settled.length > 0 ? Math.max(...settled) : -1;
  const fields = targeted.filter((t) => t.state === 'open' && severity(t.rule) > floor).flatMap((t) => t.missingFields);
  return simplifyMissingFields(Array.from(new Set(fields)), disease, facts);
}

/** BMI 落在两条规则之间：已达到某条规则的下限，却超过它的上限，又没有命中更高一档 */
function bmiFallsBetweenRules(facts: CustomerFacts, activeRules: RuleRecord[]): boolean {
  return activeRules.some((r) => {
    const clauses = (r.andClauses || []).filter((c) => c.field === 'BMI');
    const lower = clauses.find((c) => c.operator === '大于等于');
    const upper = clauses.find((c) => c.operator === '小于等于');
    return Boolean(
      lower && upper && evaluateClause(lower, facts).matched && !evaluateClause(upper, facts).matched
    );
  });
}

export interface RiskAssessment {
  riskPoints: RiskPoint[];
  transferItems: TransferItem[];
  unmatchedAnomalies: string[];
  missingItems: string[];
  missingInfoHints: string[];
}

/**
 * 逐个疾病与异常指标核对规则覆盖情况，区分四种情形：
 * 已有规则处理、缺信息无法判断、有规则但不在自动核保的档位、规则库没有收录。
 * 只做判断和说明，不产生新的承保结论。
 */
export function assessRisks(params: {
  facts: CustomerFacts;
  matchedRules: MatchedRuleDetail[];
  activeRules: RuleRecord[];
  /** 追问树没有答完的疾病 -> 还没回答的问题 */
  openTreeQuestions: Map<string, string>;
}): RiskAssessment {
  const { facts, matchedRules, activeRules, openTreeQuestions } = params;
  const entries = listFactEntries(facts);
  const riskPoints: RiskPoint[] = [];
  const transferItems: TransferItem[] = [];
  const missingItems: string[] = [];
  const missingInfoHints: string[] = [];
  const unmatchedAnomalies: string[] = [];

  const hitsFor = (disease: string) => matchedRules.filter((h) => (h.relatedDiseases || []).includes(disease));
  const codesOf = (hits: MatchedRuleDetail[]) => hits.map((h) => h.ruleCode);
  const dataOf = (fields: Set<string>): string[] =>
    entries.filter((e: FactEntry) => fields.has(e.field)).map((e) => `${e.label}: ${e.value}`);

  for (const disease of facts.diseases) {
    const hits = hitsFor(disease);
    const related = activeRules.filter((r) => diseasesTargetedByRule(r).includes(disease));
    const fields = new Set(
      related.flatMap((r) => [...r.andClauses, ...r.orClauses]).map((c) => c.field).filter((f) => f !== '疾病')
    );
    for (const f of indicatorFieldsOf(disease)) fields.add(f);
    // 用药、复查等通用信息只有在只告知一种疾病时，才能确定说的是这种病
    if (facts.diseases.length === 1) {
      for (const f of ['病情程度', '是否服药', '是否有并发症', '确诊年数', '近期复查']) fields.add(f);
    }
    const data = [...dataOf(fields), ...(facts.treeAnswers[disease] || []).map((a) => `追问回答: ${a}`)];

    const openQuestion = openTreeQuestions.get(disease)?.replace(/[？?]$/, '');
    const lackText = (items: string[]) =>
      openQuestion ? `还没回答“${items[0]}”` : `缺少${items.join('、')}`;
    const open = related.map((r) => assessRule(r, facts)).filter((s) => s.state === 'open');
    const missing = simplifyMissingFields(
      Array.from(new Set(open.flatMap((s) => s.missingFields))),
      disease,
      facts
    ).map(fieldLabel);

    if (hits.length > 0) {
      const nameOnly = hits.every((h) => {
        const rule = activeRules.find((r) => r.ruleCode === h.ruleCode);
        return h.ruleSource === 'rule_base' && rule !== undefined && isNameOnlyRule(rule);
      });
      const lacking = openQuestion ? [openQuestion] : nameOnly && missing.length > 0 ? missing : [];
      if (lacking.length > 0) {
        // 只凭病名命中了笼统规则，补充细节后可能落到别的档位，所以结论是暂定的
        missingItems.push(`「${disease}」${lacking.join('、')}`);
        missingInfoHints.push(`「${disease}」${lackText(lacking)}。目前只按病名判断，补充后结论可能变化。`);
        transferItems.push({
          kind: 'missing_info',
          subject: disease,
          text: `「${disease}」${lackText(lacking)}，目前只按病名判断，补充后结论可能变化`,
        });
      }
      riskPoints.push({
        subject: disease,
        data,
        ruleCodes: codesOf(hits),
        outcome: describeOutcome(hits),
        status: lacking.length > 0 ? '待确认' : '已确认',
        note: lacking.length > 0 ? `${lackText(lacking)}，结论为暂定` : describeConflict(hits),
      });
      continue;
    }

    // 体格描述在已有 BMI 数值时交由 BMI 规则评估，不重复报作未收录疾病
    if (facts.bmi !== undefined && isBmiDescriptiveTerm(disease)) continue;

    if (openQuestion || missing.length > 0) {
      const lacking = openQuestion ? [openQuestion] : missing;
      missingItems.push(`「${disease}」${lacking.join('、')}`);
      missingInfoHints.push(`「${disease}」${lackText(lacking)}，暂时无法确定适用哪一档规则。`);
      transferItems.push({
        kind: 'missing_info',
        subject: disease,
        text: `「${disease}」${lackText(lacking)}，无法确定适用哪一档规则`,
      });
      riskPoints.push({
        subject: disease,
        data,
        ruleCodes: [],
        outcome: '转人工核保',
        status: '待确认',
        note: lackText(lacking),
      });
    } else if (related.length > 0) {
      transferItems.push({
        kind: 'not_covered',
        subject: disease,
        text: `「${disease}」有核保规则，但当前情况不在自动核保的档位内，需由核保员判断`,
      });
      riskPoints.push({
        subject: disease,
        data,
        ruleCodes: [],
        outcome: '转人工核保',
        status: '待确认',
        note: '有相关规则，但当前数据不在任何一档内',
      });
    } else {
      unmatchedAnomalies.push(disease);
      riskPoints.push({
        subject: disease,
        data,
        ruleCodes: [],
        outcome: '转人工核保',
        status: '待确认',
        note: '规则库没有收录',
      });
    }
  }

  // 指标异常但没有告知疾病：已被指标类规则处理的直接列出；其余需要核实
  for (const sign of findIndicatorSigns(facts)) {
    const data = dataOf(new Set(sign.fields));
    const hits = hitsFor(sign.disease);
    if (hits.length > 0) {
      riskPoints.push({
        subject: `${sign.disease}（按指标判断）`,
        data,
        ruleCodes: codesOf(hits),
        outcome: describeOutcome(hits),
        status: '已确认',
        note: describeConflict(hits),
      });
      continue;
    }
    // 假如确诊了这种病，当前险种是否本来就按标准体承保；是的话不必为此转人工
    const assumed = { ...facts, diseases: [...facts.diseases, sign.disease] };
    const wouldHit = activeRules.filter(
      (r) => diseasesTargetedByRule(r).includes(sign.disease) && assessRule(r, assumed).state === 'matched'
    );
    if (wouldHit.length > 0 && wouldHit.every((r) => r.conclusion === '标准体承保')) {
      riskPoints.push({ subject: sign.finding, data, ruleCodes: [], outcome: '不影响结论', status: '已确认' });
      continue;
    }
    transferItems.push({
      kind: 'unexplained_indicator',
      subject: sign.disease,
      text: `${sign.finding}（${data.join('，')}），但没有告知${sign.disease}，需核实是否确诊及用药情况`,
    });
    riskPoints.push({
      subject: sign.finding,
      data,
      ruleCodes: [],
      outcome: '转人工核保',
      status: '待确认',
      note: `没有告知${sign.disease}，需核实`,
    });
  }

  // 与疾病无关的规则（年龄、职业、BMI、爱好等），同一条件命中多条时合并
  const profileHits = new Map<string, MatchedRuleDetail[]>();
  for (const hit of matchedRules) {
    if ((hit.relatedDiseases || []).length > 0) continue;
    const key = Array.from(new Set(hit.hitFacts.map((h) => h.split('=')[0]))).join('、') || hit.ruleName;
    profileHits.set(key, [...(profileHits.get(key) || []), hit]);
  }
  for (const [key, hits] of profileHits) {
    riskPoints.push({
      subject: key === 'BMI' ? '体重指数（BMI）' : key,
      data: dataOf(new Set(key.split('、'))),
      ruleCodes: codesOf(hits),
      outcome: describeOutcome(hits),
      status: '已确认',
      note: describeConflict(hits),
    });
  }
  if (facts.bmi !== undefined && !Array.from(profileHits.keys()).some((k) => k.split('、').includes('BMI'))) {
    if (bmiFallsBetweenRules(facts, activeRules)) {
      transferItems.push({
        kind: 'not_covered',
        subject: 'BMI',
        text: `BMI ${facts.bmi} 落在现有两档规则之间，需由核保员判断`,
      });
      riskPoints.push({
        subject: '体重指数（BMI）',
        data: dataOf(new Set(['BMI'])),
        ruleCodes: [],
        outcome: '转人工核保',
        status: '待确认',
        note: '落在现有两档规则之间',
      });
    } else if (facts.bmi >= 28 || facts.bmi < 18.5 || (facts.rawAnomalies || []).some(isBmiDescriptiveTerm)) {
      riskPoints.push({
        subject: '体重指数（BMI）',
        data: dataOf(new Set(['BMI'])),
        ruleCodes: [],
        outcome: '未触发规则，不影响结论',
        status: '已确认',
      });
    }
  }

  // 体检报告里的阳性异常：已由疾病或 BMI 处理的不重复列
  const handled = new Set([...facts.diseases, ...matchedRules.flatMap((h) => h.relatedDiseases || [])]);
  for (const raw of facts.rawAnomalies || []) {
    const term = raw.trim();
    if (!term || handled.has(term) || handled.has(normalizeDiseaseName(term))) continue;
    if (facts.bmi !== undefined && (isBmiDescriptiveTerm(term) || term.includes('超重') || term.includes('肥胖'))) continue;
    if (['脂肪肝', '高血压'].some((d) => term.includes(d) && handled.has(d))) continue;
    if (isHarmlessByRule(term, activeRules)) {
      riskPoints.push({ subject: term, data: ['体检报告检出'], ruleCodes: [], outcome: '不影响结论', status: '已确认' });
      continue;
    }
    unmatchedAnomalies.push(term);
    const minor = isVisionOnly(term);
    riskPoints.push({
      subject: term,
      data: ['体检报告检出'],
      ruleCodes: [],
      outcome: minor ? '不影响结论' : '转人工核保',
      status: minor ? '已确认' : '待确认',
      note: minor ? undefined : '规则库没有收录',
    });
  }

  const unlisted = unmatchedAnomalies.filter((a) => !isVisionOnly(a));
  if (unlisted.length > 0) {
    transferItems.push({
      kind: 'unlisted',
      subject: unlisted.join('、'),
      text: `存在规则库未收录的临床异常（${unlisted.join('、')}），需补充专科复查资料`,
    });
  }

  for (const hit of matchedRules) {
    if (hit.conclusion !== '转人工') continue;
    transferItems.push({
      kind: 'rule_requires',
      subject: hit.relatedDiseases?.[0] || hit.ruleName,
      text: `规则「${hit.ruleName}」要求人工核保：${hit.description}`,
    });
  }

  const baseMissing: string[] = [];
  if (facts.age === undefined) baseMissing.push('年龄');
  if (!facts.gender) baseMissing.push('性别');
  if (facts.occupationClass === undefined) baseMissing.push('职业类别');
  if (facts.bmi === undefined) baseMissing.push('身高/体重（BMI）');
  if (!facts.smoking) baseMissing.push('吸烟史');
  if (!facts.drinking) baseMissing.push('饮酒史');
  if (facts.hasMedicalHistory === undefined && facts.diseases.length === 0 && facts.rawAnomalies.length === 0) {
    baseMissing.push('有没有病史或正在用药');
  }
  if (baseMissing.length > 0) {
    missingItems.unshift(...baseMissing);
    missingInfoHints.unshift(`尚缺基础投保要素：${baseMissing.join('、')}，补全后预核保结论更准确。`);
  }

  return { riskPoints, transferItems, unmatchedAnomalies, missingItems, missingInfoHints };
}
