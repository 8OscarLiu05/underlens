import { evaluateUnderwriting } from './engine';
import { normalizeCustomerFacts } from './normalizer';
import { formatTermsLine } from './policyTerms';
import { CONCLUSION_SEVERITY } from './riskAssessment';
import type { ConclusionType, CustomerFacts, DiseaseTreeRecord, RuleRecord, UnderwritingDecision } from './types';

/**
 * 以后怎样会更好：把将来真的可能变化的几项（体重、血压、血糖、烟酒、病情程度、时间）
 * 一点点往好处调，每调一步都由规则引擎重新算，找出“最少变多少，结论就会好一档”。
 * 不猜、不写死任何门槛；引擎算不出更好的就如实说没有。
 * 不可能改变的（性别、已有的病、并发症、职业）一律不动。
 */
export interface Improvement {
  key: string;
  /** 变成什么样 */
  when: string;
  conclusion: ConclusionType;
  terms: string;
  needsReview: boolean;
}

interface Lever {
  key: string;
  /** 从最小的变化到最大的变化；第一个让结论变好的就是答案 */
  steps: Array<{ when: string; facts: CustomerFacts }>;
}

/** 越小越好：先比结论轻重，再比要不要人工、加费多少、除外几项、延期多久 */
function rank(d: UnderwritingDecision): number[] {
  return [
    CONCLUSION_SEVERITY[d.finalConclusion],
    Number(d.transferToHuman),
    d.extraRateTotal ?? 0,
    d.exclusionPartsList.length,
    d.deferMonthsMax ?? 0,
  ];
}

const less = (a: number[], b: number[]) => {
  const i = a.findIndex((v, k) => v !== b[k]);
  return i >= 0 && a[i] < b[i];
};

const NORMAL_BMI = 23.9;
const round1 = (n: number) => Math.round(n * 10) / 10;

function buildLevers(f: CustomerFacts): Lever[] {
  const levers: Lever[] = [];
  const add = (key: string, steps: Lever['steps']) => steps.length > 0 && levers.push({ key, steps });
  // 分级、BMI 都由数值算出来，改了数值要让引擎重新算
  const patch = (p: Partial<CustomerFacts>): CustomerFacts => ({ ...f, ...p });

  if (f.bmi !== undefined && f.heightCm && f.weightKg) {
    const m2 = (f.heightCm / 100) ** 2;
    const steps: Lever['steps'] = [];
    if (f.bmi > NORMAL_BMI) {
      for (let kg = Math.ceil(f.weightKg) - 1; kg / m2 >= 18.5 && kg / m2 > NORMAL_BMI - 1; kg -= 1) {
        steps.push({ when: `体重降到 ${kg} 公斤（BMI ${round1(kg / m2)}）`, facts: patch({ weightKg: kg, bmi: undefined }) });
      }
    } else if (f.bmi < 18.5) {
      for (let kg = Math.floor(f.weightKg) + 1; kg / m2 <= 21; kg += 1) {
        steps.push({ when: `体重长到 ${kg} 公斤（BMI ${round1(kg / m2)}）`, facts: patch({ weightKg: kg, bmi: undefined }) });
      }
    }
    add('weight', steps);
  }

  if (f.systolicBp !== undefined && f.diastolicBp !== undefined && (f.systolicBp >= 120 || f.diastolicBp >= 80)) {
    const steps: Lever['steps'] = [];
    // 两个数一起往下降，降到 119/79 为止；差得多的先降
    for (let gap = 1; gap <= 120; gap += 1) {
      const s = Math.min(f.systolicBp, Math.max(119, f.systolicBp - gap));
      const d = Math.min(f.diastolicBp, Math.max(79, f.diastolicBp - Math.ceil(gap / 2)));
      if (steps.length > 0 && steps.at(-1)!.facts.systolicBp === s && steps.at(-1)!.facts.diastolicBp === d) break;
      steps.push({ when: `血压稳定在 ${s}/${d} 以内`, facts: patch({ systolicBp: s, diastolicBp: d, diseaseGrade: undefined }) });
    }
    add('bp', steps);
  }

  if (f.fastingGlucose !== undefined && f.fastingGlucose > 5.5) {
    const steps: Lever['steps'] = [];
    for (let g = round1(f.fastingGlucose - 0.1); g >= 5.5; g = round1(g - 0.1)) {
      steps.push({ when: `空腹血糖稳定在 ${g} 以内`, facts: patch({ fastingGlucose: g }) });
    }
    add('glucose', steps);
  }

  if (f.diseaseSeverity === '重度' || f.diseaseSeverity === '中度') {
    const lighter = f.diseaseSeverity === '重度' ? ['中度', '轻度'] : ['轻度'];
    add('severity', lighter.map((s) => ({ when: `复查时病情减轻到${s}`, facts: patch({ diseaseSeverity: s }) })));
  }
  if (f.liverFunctionNormal === '否') {
    add('liver', [{ when: '肝功能恢复正常', facts: patch({ liverFunctionNormal: '是' }) }]);
  }
  if (f.smoking === '是') add('smoking', [{ when: '戒烟', facts: patch({ smoking: '否' }) }]);
  if (f.drinking === '是') add('drinking', [{ when: '戒酒', facts: patch({ drinking: '否' }) }]);
  if (f.isPregnant === '是') {
    add('birth', [
      {
        when: '生完宝宝以后',
        facts: patch({ isPregnant: '否', pregnancyComplications: undefined, diseases: f.diseases.filter((d) => d !== '妊娠') }),
      },
    ]);
  }
  if (f.diagnosisYears !== undefined && f.diseases.length > 0) {
    const steps: Lever['steps'] = [];
    for (let y = 1; y <= 10; y += 1) {
      steps.push({
        when: `再过 ${y} 年，病情稳定、没有复发`,
        facts: patch({ diagnosisYears: f.diagnosisYears + y, age: f.age === undefined ? undefined : f.age + y }),
      });
    }
    add('years', steps);
  }
  return levers;
}

export function findImprovements(params: {
  facts: CustomerFacts;
  productType: string;
  rules: RuleRecord[];
  diseaseTrees?: DiseaseTreeRecord[];
}): Improvement[] {
  const facts = normalizeCustomerFacts(params.facts);
  // 只留这个险种的规则，反复试算才够快
  const rules = params.rules.filter((r) => r.productType === params.productType);
  const run = (f: CustomerFacts) =>
    evaluateUnderwriting({ productType: params.productType, facts: f, rules, diseaseTrees: params.diseaseTrees });
  const now = rank(run(facts));
  if (now[0] === 0 && now[1] === 0) return [];

  const toRow = (key: string, when: string, d: UnderwritingDecision): Improvement => ({
    key,
    when,
    conclusion: d.finalConclusion,
    terms: formatTermsLine({
      extraRateInfo: d.extraRateInfo,
      exclusionParts: d.exclusionPartsText,
      deferMonthsInfo: d.deferMonthsInfo,
    }),
    needsReview: d.transferToHuman,
  });

  const levers = buildLevers(facts);
  const found: Array<Improvement & { rank: number[] }> = [];
  for (const lever of levers) {
    let best = now;
    for (const step of lever.steps) {
      const d = run(step.facts);
      const r = rank(d);
      if (!less(r, best)) continue;
      best = r;
      found.push({ ...toRow(`${lever.key}:${found.length}`, step.when, d), rank: r });
    }
  }

  // 几项一起变好：每项都取最理想的一步，比任何单项都更好时才列
  const changeable = levers.filter((l) => l.key !== 'years');
  if (changeable.length > 1) {
    const merged = changeable.reduce<CustomerFacts>((acc, lever) => {
      const target = lever.steps.at(-1)!.facts;
      const diff = Object.fromEntries(
        Object.entries(target).filter(([k, v]) => v !== facts[k as keyof CustomerFacts] && k !== 'diseases')
      );
      return { ...acc, ...diff, diseases: acc.diseases.filter((d) => target.diseases.includes(d)) };
    }, facts);
    const d = run(merged);
    const r = rank(d);
    if (less(r, now) && found.every((f) => less(r, f.rank))) {
      const names: Record<string, string> = {
        weight: '体重',
        bp: '血压',
        glucose: '血糖',
        severity: '病情',
        liver: '肝功能',
        smoking: '戒烟',
        drinking: '戒酒',
        birth: '生完宝宝',
      };
      found.push({
        ...toRow('together', `${changeable.map((l) => names[l.key]).join('、')}都达到理想状态`, d),
        rank: r,
      });
    }
  }
  return found.map(({ rank: _rank, ...row }) => row);
}
