import { normalizeDiseaseName, normalizeEnumValue } from './normalizer';
import type { CustomerFacts, DslClause } from './types';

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
