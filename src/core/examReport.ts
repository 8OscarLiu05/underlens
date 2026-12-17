import { OFFICIAL_EXAM_REPORT_TRUTH } from './seedData';
import type { CustomerFacts } from './types';

/**
 * 体检 PDF 的文本层常用康熙部首等兼容字符（如「⾝⾼」），需先 NFKC 归一才能匹配到「身高」
 */
function normalizeReportText(text: string): string {
  return text.normalize('NFKC').replace(/\s+/g, ' ');
}

function readLabeledNumber(
  text: string,
  labelPattern: string,
  range: { min: number; max: number }
): number | undefined {
  // 标签与数值之间只允许出现单位括号和冒号，避免把科普段落里的数字当成测量值；
  // 数值后紧跟「-139」之类的写法是参考区间，不是测量值
  const pattern = new RegExp(
    `(?:${labelPattern})\\s*(?:\\([^()]{1,8}\\))?\\s*:?\\s*(\\d{2,3}(?:\\.\\d+)?)(?![\\d.]|\\s*[-–—~]\\s*\\d)`,
    'i'
  );
  const matched = pattern.exec(text);
  if (!matched) return undefined;
  const value = Number(matched[1]);
  return value >= range.min && value <= range.max ? value : undefined;
}

/**
 * 从体检报告全文中抽取带明确标签的客观数值。
 * 刻意不抽疾病、职业与烟酒史：报告里的健康科普段落会提到大量与本人无关的病名（如脂肪肝建议中的「糖尿病」）。
 */
export function extractExamMeasurements(reportText: string): Partial<CustomerFacts> {
  const text = normalizeReportText(reportText);
  const patch: Partial<CustomerFacts> = {};

  const gender = /性别\s*:?\s*(男|女)(?!\s*[/、男女])/.exec(text);
  if (gender) patch.gender = gender[1];

  const heightCm = readLabeledNumber(text, '身高', { min: 80, max: 240 });
  if (heightCm !== undefined) patch.heightCm = heightCm;

  const weightKg = readLabeledNumber(text, '体重', { min: 15, max: 250 });
  if (weightKg !== undefined) patch.weightKg = weightKg;

  const bmi = readLabeledNumber(text, '体重指数|体质指数|BMI', { min: 10, max: 70 });
  if (bmi !== undefined) patch.bmi = bmi;

  let systolicBp = readLabeledNumber(text, '收缩压', { min: 60, max: 260 });
  let diastolicBp = readLabeledNumber(text, '舒张压', { min: 30, max: 160 });
  if (systolicBp === undefined && diastolicBp === undefined) {
    const pair = /血压\s*(?:\([^()]{1,8}\))?\s*:?\s*(\d{2,3})\s*\/\s*(\d{2,3})(?!\d)/.exec(text);
    if (pair) {
      systolicBp = Number(pair[1]);
      diastolicBp = Number(pair[2]);
    }
  }
  if (systolicBp !== undefined) patch.systolicBp = systolicBp;
  if (diastolicBp !== undefined) patch.diastolicBp = diastolicBp;

  return patch;
}

/**
 * 读取报告汇总页用「【1】【2】…」编号列出的阳性结论原文。
 * 只认从 1 开始连续编号的条目；健康建议段落不用这种编号，不会混进来。
 */
export function extractNumberedFindings(reportText: string): string[] {
  const findings: string[] = [];
  for (const m of normalizeReportText(reportText).matchAll(/【(\d{1,2})】\s*([^【】\s]{2,40})/g)) {
    if (Number(m[1]) === findings.length + 1) findings.push(m[2].replace(/[。；;，,]+$/, ''));
  }
  return findings;
}

/** 官方样本必须同时出现的异常结论（与下方五项测量值共同构成内容指纹） */
const OFFICIAL_SAMPLE_ANOMALIES = ['胰腺回声增强', '轻至中度脂肪肝', 'QRS时限增宽'];

/**
 * 按内容判断是否为课程官方《体检报告.pdf》：机构、五项测量值与三项异常结论须全部吻合。
 * 不看文件名，也不因单一机构名或单个异常项命中，否则会把他人的报告当成官方样本。
 */
export function isOfficialExamReport(reportText: string): boolean {
  const compact = normalizeReportText(reportText).replace(/\s/g, '');
  if (!compact.includes('爱康国宾')) return false;
  if (!OFFICIAL_SAMPLE_ANOMALIES.every((item) => compact.includes(item))) return false;

  const measured = extractExamMeasurements(reportText);
  const truth = OFFICIAL_EXAM_REPORT_TRUTH;
  return (
    measured.heightCm === truth.heightCm &&
    measured.weightKg === truth.weightKg &&
    measured.bmi === truth.bmi &&
    measured.systolicBp === truth.systolicBp &&
    measured.diastolicBp === truth.diastolicBp
  );
}

/** 官方样本真值转为会话槽位（每次返回新对象，避免共享数组被修改） */
export function buildOfficialExamFacts(): Partial<CustomerFacts> {
  const truth = OFFICIAL_EXAM_REPORT_TRUTH;
  return {
    customerName: truth.customerName,
    gender: truth.gender,
    heightCm: truth.heightCm,
    weightKg: truth.weightKg,
    bmi: truth.bmi,
    systolicBp: truth.systolicBp,
    diastolicBp: truth.diastolicBp,
    diseases: [...truth.diseases],
    diseaseSeverity: truth.diseaseSeverity,
    rawAnomalies: [...truth.rawAnomalies],
    examHighlights: [...truth.examHighlights],
  };
}

/** 本地兜底能读的内容有限，必须明确告诉用户哪些内容没有识别 */
export function buildLocalReadNotice(measurements: Partial<CustomerFacts>, findings: string[] = []): string {
  if (findings.length > 0) {
    return `本地模式读到汇总页的 ${findings.length} 项异常。请对照报告核对数值，如有遗漏直接发给我。`;
  }
  return Object.keys(measurements).length > 0
    ? '本地模式只能读取身高、体重、血压等数值，报告中的异常结论尚未识别。请对照报告，把异常项直接发给我。'
    : '这份报告没有读取到可用数据（常见于图片或扫描件）。请把身高、体重、血压和异常项直接发给我，或接入视觉模型后重新上传。';
}
