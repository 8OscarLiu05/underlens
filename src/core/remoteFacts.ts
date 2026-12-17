import type { CustomerFacts } from './types';

/**
 * 大模型返回的 JSON 只当作“待核对的采集结果”：只收下面列出的字段，格式不对、超出合理范围或为空的一律丢弃。
 * 这样既不会用 null 冲掉已经采集到的信息，也不会让模型多写的内容（如核保结论）混进案件。
 */
const NUMBER_RANGES: Partial<Record<keyof CustomerFacts, [min: number, max: number]>> = {
  age: [0, 120],
  occupationClass: [1, 6],
  heightCm: [40, 250],
  weightKg: [2, 300],
  bmi: [8, 80],
  diseaseGrade: [1, 3],
  systolicBp: [50, 300],
  diastolicBp: [30, 200],
  diagnosisYears: [0, 100],
  tiRadsGrade: [1, 6],
  noduleMaxDiameterMm: [0, 300],
  fastingGlucose: [1, 60],
  disabilityGrade: [1, 10],
};
const YES_NO: Array<keyof CustomerFacts> = [
  'smoking', 'drinking', 'onMedication', 'hasComplications', 'recentCheckNormal', 'liverFunctionNormal',
  'isPregnant', 'pregnancyComplications',
];
const TEXT: Array<keyof CustomerFacts> = [
  'customerName', 'customerPhone', 'occupationName', 'diseaseSeverity', 'hbvStatus', 'hobby',
];
const TEXT_LISTS: Array<keyof CustomerFacts> = ['rawAnomalies', 'examHighlights'];
const EMPTY_WORDS = new Set(['', 'null', '无', '未知', '未提及', '不详', '-', 'undefined']);

export function sanitizeRemoteFacts(parsed: Record<string, unknown>): Partial<CustomerFacts> {
  const out: Record<string, unknown> = {};
  for (const [key, range] of Object.entries(NUMBER_RANGES)) {
    const raw = parsed[key];
    if (raw === null || raw === undefined || raw === '' || typeof raw === 'boolean') continue;
    const n = typeof raw === 'number' ? raw : Number(/-?\d+(?:\.\d+)?/.exec(String(raw))?.[0]);
    if (Number.isFinite(n) && n >= range![0] && n <= range![1]) out[key] = n;
  }
  for (const key of YES_NO) {
    const raw = parsed[key];
    if (raw === true || raw === '是') out[key] = '是';
    else if (raw === false || raw === '否') out[key] = '否';
  }
  for (const key of TEXT) {
    const raw = parsed[key];
    if (typeof raw === 'string' && !EMPTY_WORDS.has(raw.trim())) out[key] = raw.trim();
  }
  if (parsed.gender === '男' || parsed.gender === '女') out.gender = parsed.gender;
  if (typeof parsed.hasMedicalHistory === 'boolean') out.hasMedicalHistory = parsed.hasMedicalHistory;
  for (const key of TEXT_LISTS) {
    const raw = parsed[key];
    if (Array.isArray(raw)) {
      const items = raw.filter((v): v is string => typeof v === 'string' && !EMPTY_WORDS.has(v.trim())).map((v) => v.trim());
      if (items.length > 0) out[key] = items;
    }
  }
  return out as Partial<CustomerFacts>;
}
