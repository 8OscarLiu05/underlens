import { DISEASE_SYNONYMS, ENUM_SYNONYMS } from './seedData';
import type { CustomerFacts } from './types';

/** 常见职业名称 -> 1-6 类职业类别映射（用于本地确定性兜底与前端即时估算） */
const OCCUPATION_KEYWORDS: Array<{ level: number; keywords: string[] }> = [
  {
    level: 6,
    keywords: [
      '高空', '爆破', '采矿', '矿工', '潜水', '消防', '特警', '刑警', '武警', '远洋渔民',
      '特技', '高压电', '伐木', '脚手架', '井下',
    ],
  },
  {
    level: 5,
    keywords: [
      '货车司机', '大车司机', '重型卡车', '建筑工人', '泥瓦工', '钢筋工', '电焊', '塔吊',
      '起重', '机械操作', '炼钢', '化工', '外卖', '快递员', '交警', '海员', '船员',
    ],
  },
  {
    level: 4,
    keywords: [
      '网约车', '出租车', '司机', '厨师', '维修工', '汽修', '装修', '水电工', '电工',
      '木工', '保安', '搬运', '仓库', '流水线', '普工', '工厂',
    ],
  },
  {
    level: 3,
    keywords: [
      '医生', '护士', '药师', '外勤', '巡检', '质检', '农林', '兽医', '健身教练', '理发师', '服务员',
    ],
  },
  {
    level: 2,
    keywords: [
      '销售', '业务员', '做保险', '保险代理', '保险经纪', '保险公司', '保险顾问', '保险行业', '房产中介', '市场', '客户经理', '地推', '采购', '摄影', '记者', '导游',
      '个体', '自营', '小生意', '开店', '农民', '务农', '种地',
    ],
  },
  {
    level: 1,
    keywords: [
      '程序员', '工程师', '软件', '开发', '产品经理', '设计', '财务', '会计', '审计', '行政',
      '文员', '人事', 'HR', '教师', '老师', '教授', '公务员', '律师', '金融', '银行', '学生',
      '精算', '运营', '法务', '白领', '办公室', '内勤', 'IT',
      // 不在职的人按 1 类：退休、离休、在家照顾家庭
      '退休', '离休', '家庭主妇', '全职妈妈', '全职太太', '在家带孩子', '待业', '无业', '职员',
    ],
  },
];

/**
 * 归一化疾病名称：去前缀、去空格、查同义词词典
 */
export function normalizeDiseaseName(raw: string): string {
  let cleaned = raw.trim();
  if (!cleaned) return '';
  cleaned = cleaned.replace(/^disease_/i, '').trim();
  // 先精确命中同义词典
  if (DISEASE_SYNONYMS[cleaned]) {
    return DISEASE_SYNONYMS[cleaned];
  }
  const lower = cleaned.toLowerCase();
  if (DISEASE_SYNONYMS[lower]) {
    return DISEASE_SYNONYMS[lower];
  }
  return cleaned;
}

/**
 * 归一化枚举或布尔字段值
 */
export function normalizeEnumValue(field: string, raw: string | number | boolean): string | number {
  if (typeof raw === 'number') return raw;
  if (typeof raw === 'boolean') return raw ? '是' : '否';
  const trimmed = String(raw).trim();
  const lower = trimmed.toLowerCase();

  const fieldMap = ENUM_SYNONYMS[field];
  if (fieldMap) {
    if (fieldMap[trimmed]) return fieldMap[trimmed];
    if (fieldMap[lower]) return fieldMap[lower];
  }

  const boolFields = new Set(['是否服药', '是否有并发症', '肝功能正常', '是否怀孕', '孕期并发症']);
  if (boolFields.has(field)) {
    const bMap = ENUM_SYNONYMS['boolean'] || {};
    if (bMap[trimmed]) return bMap[trimmed];
    if (bMap[lower]) return bMap[lower];
  }

  return trimmed;
}

/**
 * 根据身高(cm)与体重(kg)计算 BMI（保留 1 位小数）
 */
export function calculateBmi(heightCm?: number, weightKg?: number): number | undefined {
  if (!heightCm || !weightKg || heightCm <= 50 || weightKg <= 10) {
    return undefined;
  }
  const meters = heightCm / 100;
  const bmi = weightKg / (meters * meters);
  return Math.round(bmi * 10) / 10;
}

/**
 * 根据收缩压/舒张压计算高血压临床分级（中国高血压防治指南标准）
 *  - ≥180 或 ≥110 -> 3 级
 *  - 160-179 或 100-109 -> 2 级
 *  - 140-159 或 90-99 -> 1 级
 *  - 否则 undefined（正常/正常高值）
 */
export function calculateHypertensionGrade(
  systolicBp?: number,
  diastolicBp?: number
): number | undefined {
  if (systolicBp === undefined && diastolicBp === undefined) return undefined;
  const s = systolicBp ?? 0;
  const d = diastolicBp ?? 0;
  if (s >= 180 || d >= 110) return 3;
  if (s >= 160 || d >= 100) return 2;
  if (s >= 140 || d >= 90) return 1;
  return undefined;
}

/** 问诊里常说“看过医生”“医生说血压高”“医生没开药”，说的不是自己的职业 */
const NOT_OWN_OCCUPATION =
  /(?:看|问|找|见|听|请|遵)(?:了|过)?(?:医生|护士)|(?:医生|护士)(?:也|还|都|就|又)?(?:没有?|不)?(?:给|帮|跟)?我?(?:说|让|建议|开|诊断|给|要求|告诉|叫|认为|嘱咐|检查|看)/g;

/**
 * 根据职业名称估算 1-6 类职业类别
 */
export function inferOccupationClass(occupationText?: string): number | undefined {
  if (!occupationText) return undefined;
  const trimmed = occupationText.trim();
  const explicit = /([1-6])\s*类/.exec(trimmed);
  if (explicit) {
    return Number(explicit[1]);
  }
  const own = trimmed.replace(NOT_OWN_OCCUPATION, '');
  for (const group of OCCUPATION_KEYWORDS) {
    if (group.keywords.some((kw) => own.includes(kw))) {
      return group.level;
    }
  }
  // “自己开了个小超市”“开了家理发店”：个体经营
  if (/(?:自己|我)?开了?(?:个|家|间)[^，,。；;]{0,6}(?:店|超市|铺|馆|厂|公司)/.test(own)) return 2;
  return undefined;
}

/**
 * 客户话里的职业叫什么，用来显示和写进单证：短句就用原话（去掉“我是”“在做”），长句只取认出来的那个词
 */
export function extractOccupationName(text: string): string | undefined {
  const own = text.replace(NOT_OWN_OCCUPATION, '');
  for (const group of OCCUPATION_KEYWORDS) {
    const keyword = group.keywords.find((kw) => own.includes(kw));
    if (!keyword) continue;
    const clause = own.split(/[\s，,。；;、]/).find((c) => c.includes(keyword)) ?? keyword;
    const name = clause.replace(/^(?:其实)?(?:我|他|她)?(?:现在|目前|平时)?(?:的?职业)?(?:是|做|当|在)?(?:个|一名|一个)?/, '');
    return name.length <= 8 && !/[\d是了在]/.test(name) ? name : keyword;
  }
  return undefined;
}

/**
 * 对客户事实对象执行全量确定性补算与规范化（纯函数，不修改原对象）
 */
export function normalizeCustomerFacts(input: CustomerFacts): CustomerFacts {
  const next: CustomerFacts = {
    ...input,
    diseases: [],
    rawAnomalies: Array.from(new Set((input.rawAnomalies || []).map((s) => s.trim()).filter(Boolean))),
    treeAnswers: { ...(input.treeAnswers || {}) },
  };

  // 1) 疾病列表归一化 & 去重，同时自动从轻/中/重度表述推断 diseaseSeverity
  if (typeof next.diseaseSeverity === 'string') {
    const sev = next.diseaseSeverity.trim();
    if (sev.includes('轻至中度') || sev.includes('轻中度') || sev === '轻') {
      next.diseaseSeverity = '轻度';
    } else if (sev.includes('中至重度') || sev.includes('中重度') || sev === '重') {
      next.diseaseSeverity = '重度';
    } else if (sev === '中') {
      next.diseaseSeverity = '中度';
    }
  }
  const diseaseSet = new Set<string>();
  for (const rawDis of input.diseases || []) {
    const trimmed = rawDis.trim();
    if (!trimmed || trimmed === '无' || trimmed === '无疾病' || trimmed === '健康') {
      continue;
    }
    if (!next.diseaseSeverity) {
      if (trimmed.includes('轻至中度') || trimmed.includes('轻度')) {
        next.diseaseSeverity = '轻度';
      } else if (trimmed.includes('中度')) {
        next.diseaseSeverity = '中度';
      } else if (trimmed.includes('重度')) {
        next.diseaseSeverity = '重度';
      }
    }
    if (trimmed === '小三阳' || trimmed.includes('乙肝小三阳')) {
      next.hbvStatus = '小三阳';
    } else if (trimmed === '大三阳' || trimmed.includes('乙肝大三阳')) {
      next.hbvStatus = '大三阳';
    }
    const norm = normalizeDiseaseName(trimmed);
    if (norm) {
      diseaseSet.add(norm);
    }
  }
  next.diseases = Array.from(diseaseSet);

  // 2) 自动补算 BMI（保留体检报告显式读数，若缺失则按身高体重算）
  //    大模型有时自己算出两位小数或算错（如 19.75），统一保留一位小数；与身高体重相差超过 0.5 时以本地计算为准
  const calcBmi = calculateBmi(next.heightCm, next.weightKg);
  if (next.bmi === undefined || Number.isNaN(Number(next.bmi))) {
    if (calcBmi !== undefined) next.bmi = calcBmi;
  } else {
    const reported = Math.round(Number(next.bmi) * 10) / 10;
    next.bmi = calcBmi !== undefined && Math.abs(reported - calcBmi) > 0.5 ? calcBmi : reported;
  }

  // 3) 自动补算职业类别
  if (next.occupationClass === undefined && next.occupationName) {
    next.occupationClass = inferOccupationClass(next.occupationName);
  }

  // 4) 自动补算高血压分级
  if (next.diseaseGrade === undefined && (next.systolicBp !== undefined || next.diastolicBp !== undefined)) {
    const inferredGrade = calculateHypertensionGrade(next.systolicBp, next.diastolicBp);
    if (inferredGrade !== undefined) {
      next.diseaseGrade = inferredGrade;
    }
  }

  // 5) 枚举字段归一化
  if (next.hbvStatus) {
    next.hbvStatus = String(normalizeEnumValue('乙肝状态', next.hbvStatus));
  }
  if (next.hobby) {
    next.hobby = String(normalizeEnumValue('爱好', next.hobby));
  }

  // 6) 若存在异常疾病，hasMedicalHistory 自动为 true
  if (next.diseases.length > 0 || next.rawAnomalies.length > 0) {
    next.hasMedicalHistory = true;
  }

  return next;
}

/**
 * 手机号合规脱敏：13812340001 -> 138****0001
 */
export function maskPhoneNumber(phone?: string): string {
  const digits = (phone || '').replace(/\D/g, '');
  if (digits.length === 11) {
    return `${digits.slice(0, 3)}****${digits.slice(7)}`;
  }
  if (!phone || !phone.trim()) {
    return '-';
  }
  return phone.trim();
}

/** 一句话里的手机号，中间可以有空格或短横 */
const PHONE_IN_TEXT = /(?<!\d)1[3-9]\d[- ]?\d{4}[- ]?\d{4}(?!\d)/g;

export function findPhoneNumber(text: string): string | undefined {
  return text.match(PHONE_IN_TEXT)?.[0].replace(/\D/g, '');
}

/** 把话里的手机号换成 138****8000：存下来的对话、发给模型的文字都用这个 */
export function maskPhonesInText(text: string): string {
  return text.replace(PHONE_IN_TEXT, (p) => maskPhoneNumber(p));
}
