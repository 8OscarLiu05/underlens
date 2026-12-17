import { detectDiseases } from './diseaseMentions';
import { resolveDiseaseTreeOutcome } from './engine';
import {
  calculateHypertensionGrade,
  extractOccupationName,
  findPhoneNumber,
  inferOccupationClass,
  maskPhonesInText,
  normalizeCustomerFacts,
  normalizeDiseaseName,
} from './normalizer';
import { fieldsWorthAsking } from './riskAssessment';
import { diseasesTargetedByRule } from './ruleAssociation';
import { SEED_DISEASE_TREES } from './seedData';
import { findInsuredRelative, findRetractedDiseases, keepOwnHistory, normalizeSpokenText } from './spokenText';
import type {
  CustomerFacts,
  DialogMachineState,
  DiseaseTreeRecord,
  ReplyAsk,
  RuleRecord,
} from './types';

export interface NextDialogAction {
  nextState: DialogMachineState;
  assistantPrompt: string;
  quickOptions: string[];
  activeDiseaseTree: string | null;
  activeTreeQuestion: string | null;
  showConfirmCard: boolean;
  missingSlots: string[];
  /** 这一轮在问什么，换说话风格时据此改写 */
  ask: ReplyAsk;
}

/**
 * 1:1 复刻《投保要素.xlsx》内嵌截图的官方 AI 开场白
 */
export function buildOpeningGreeting(productName: string): string {
  return [
    `您好，您正在咨询《${productName}》。`,
    '为了给您更准确的投保建议，可以告诉我：',
    '· 被保人的年龄、性别、身高、体重、职业',
    '· 被保人是否吸烟，是否饮酒',
    '· 是否有既往病史或正在用药（如高血压、糖尿病、甲状腺结节等）',
    '· 您关注的具体问题（能否投保 / 是否加费 / 有无除外）',
    '发送后我会结合该产品的核保规则为您做智能预判。您也可以直接点击左下角上传体检报告（PDF / 图片）。',
  ].join('\n');
}

export function createInitialFacts(): CustomerFacts {
  return {
    diseases: [],
    rawAnomalies: [],
    treeAnswers: {},
    examHighlights: [],
  };
}

export function createInitialDialogState(): DialogMachineState {
  return {
    stage: 'collecting_base',
    activeTreeDisease: null,
    activeTreePath: [],
    askedSlots: [],
    maxTurns: 9, // 严格确保 5-10 轮内完成核心收敛
  };
}

type GradeOwner = 'nodule' | 'hypertension';

function toGradeOwner(subject: string): GradeOwner {
  return subject === '高血压' ? 'hypertension' : 'nodule';
}

/**
 * 判断一处「N级」说的是结节还是高血压：先看紧挨着的病名（前置「高血压2级」或后置「2级高血压」），
 * 再取前文最近、后文最近的病名，句中都没提到时才按会话已登记的疾病判断
 */
function resolveGradeOwner(
  before: string,
  after: string,
  knownDiseases: string[]
): GradeOwner | null {
  const adjacent =
    /(TI-?RADS|结节|高血压)\s*(?:分级|等级)?\s*(?:为|是|[:：])?\s*$/i.exec(before) ||
    /^\s*的?\s*(?:甲状腺)?(TI-?RADS|结节|高血压)/i.exec(after);
  if (adjacent) return toGradeOwner(adjacent[1]);

  const subjects = /TI-?RADS|结节|高血压/gi;
  const nearest = before.match(subjects)?.at(-1) ?? after.match(subjects)?.[0];
  if (nearest) return toGradeOwner(nearest);

  if (knownDiseases.includes('甲状腺结节')) return 'nodule';
  if (knownDiseases.includes('高血压')) return 'hypertension';
  return null;
}

/**
 * 确定性本地中文信息抽取器（既支撑零联网的离线演示兜底，也可在调用 LLM 前做零延迟预抽取与校验）
 * @param knownDiseases 当前规则库的病名（见 collectRuleDiseaseNames），缺省时只认初始规则库与同义词
 */
export function extractFactsFromUserText(
  text: string,
  currentFacts: CustomerFacts,
  knownDiseases?: string[]
): Partial<CustomerFacts> {
  const patch: Partial<CustomerFacts> = {};
  // 手机号先摘出来：一是不必发给模型去认，二是免得里面的数字被当成血压、体重
  const phone = findPhoneNumber(text);
  if (phone) patch.customerPhone = phone;
  const trimmed = normalizeSpokenText((phone ? maskPhonesInText(text).replace(/\d{3}\*{4}\d{4}/g, '') : text).trim());
  if (!trimmed) return patch;

  // 1) 年龄
  const ageMatch = /(\d{1,2})\s*(?:周岁|岁)/.exec(trimmed);
  if (ageMatch) {
    const a = Number(ageMatch[1]);
    if (a >= 0 && a <= 100) patch.age = a;
  } else {
    // “今年63了”，或单独回答“33”
    const bare =
      /(?:今年|年龄|年纪)\s*(?:是|有|都|已经|:|：)*\s*(\d{2})(?!\s*[\d./／]|\s*(?:公斤|斤|cm|厘米|公分|kg|年|个月))/.exec(trimmed) ||
      // “女，31，在互联网公司”：性别旁边单独的两位数
      /(?:男|女)性?[\s，,、]{1,2}(\d{2})(?=[\s，,、]|$)/.exec(trimmed) ||
      /(?:他|她|我|都|快|已经)\s*(\d{2})\s*(?:了|啦)/.exec(trimmed) ||
      // “刚满五十”
      /(?:刚|已|年)?满\s*(\d{2})(?=[\s，,。；;]|$)/.exec(trimmed) ||
      (currentFacts.age === undefined ? /^(\d{2})$/.exec(trimmed) : null);
    if (bare) patch.age = Number(bare[1]);
  }

  // 2) 性别
  if (/(?:^|[\s，,。；;]|岁的?|本人|我是|性别[:：是]?)\s*(?:男|男性|先生|小伙|老头|大爷|大叔)/.test(trimmed)) {
    patch.gender = '男';
  } else if (/(?:^|[\s，,。；;]|岁的?|本人|我是|性别[:：是]?)\s*(?:女|女性|女士|小姐|老太太|阿姨|大妈)/.test(trimmed)) {
    patch.gender = '女';
  } else {
    const relative = findInsuredRelative(trimmed);
    if (relative?.gender) patch.gender = relative.gender;
  }

  // 3) 身高 & 体重 & BMI
  const heightCmMatch = /身高\s*[:：]?\s*(\d{2,3}(?:\.\d+)?)\s*(?:cm|厘米|公分)?/i.exec(trimmed)
    || /身高(?:(?!体重|米)[^\d。；;]){0,12}(1\d{2}|2[0-2]\d)(?!\s*(?:斤|公斤|kg)|[\d.])/.exec(trimmed)
    || /(\d{3}(?:\.\d+)?)\s*(?:cm|厘米|公分)/i.exec(trimmed);
  if (heightCmMatch) {
    const h = Number(heightCmMatch[1]);
    if (h >= 80 && h <= 240) patch.heightCm = h;
  } else {
    const heightMeter = /([12]\.\d{1,2})\s*(?:米|m(?![a-z]))/i.exec(trimmed);
    if (heightMeter) {
      patch.heightCm = Math.round(Number(heightMeter[1]) * 1000) / 10;
    } else {
      // 口语与语音识别常见说法：“一米六”“一米七五”“1米68”
      const spoken = /(?:一|1)\s*米\s*([零一二三四五六七八九\d])([零一二三四五六七八九\d])?/.exec(trimmed);
      if (spoken) {
        const digit = (c: string) => ('零一二三四五六七八九'.includes(c) ? '零一二三四五六七八九'.indexOf(c) : Number(c));
        const cm = 100 + digit(spoken[1]) * 10 + (spoken[2] ? digit(spoken[2]) : 0);
        if (cm >= 120 && cm <= 230) patch.heightCm = cm;
      } else if (currentFacts.heightCm === undefined && /^(?:1[3-9]\d|2[0-2]\d)$/.test(trimmed)) {
        // 单独回答“175”
        patch.heightCm = Number(trimmed);
      }
    }
  }

  // “体重130斤”的单位是斤，不能当成公斤（否则 BMI 翻倍）
  const weightJinMatch = /体重\s*[:：]?\s*(\d{2,3}(?:\.\d+)?)\s*斤/.exec(trimmed);
  const weightKgMatch = weightJinMatch
    ? null
    : /体重\s*[:：]?\s*(\d{2,3}(?:\.\d+)?)\s*(?:kg|公斤)?/i.exec(trimmed) ||
      /(\d{2,3}(?:\.\d+)?)\s*(?:kg|公斤)/i.exec(trimmed);
  if (weightJinMatch) {
    patch.weightKg = Math.round((Number(weightJinMatch[1]) / 2) * 10) / 10;
  } else if (weightKgMatch) {
    let w = Number(weightKgMatch[1]);
    // “个头一米八二，体重一百七”没说单位：按公斤算明显不合理、按斤算合理时，按斤处理
    const meters = (patch.heightCm ?? currentFacts.heightCm ?? 0) / 100;
    if (!/kg|公斤/i.test(weightKgMatch[0]) && meters > 1 && w / meters ** 2 > 42 && w / 2 / meters ** 2 >= 15) w /= 2;
    if (w >= 15 && w <= 250) patch.weightKg = w;
  } else {
    const jinMatch = /(\d{2,3})\s*斤/.exec(trimmed);
    if (jinMatch) {
      patch.weightKg = Math.round((Number(jinMatch[1]) / 2) * 10) / 10;
    }
  }

  const bmiMatch = /BMI\s*[:：=]?\s*(\d{2}(?:\.\d+)?)/i.exec(trimmed);
  if (bmiMatch) {
    patch.bmi = Number(bmiMatch[1]);
  }

  // 4) 职业类别与职业名称
  //    “TI-RADS 3类”“结节4类”说的是影像分级，不是职业类别
  const occupationText = trimmed
    .replace(/(?:TI|BI|LU)-?RADS[^，,。；;]*/gi, '')
    .replace(/结节[^，,。；;]{0,8}类/g, '');
  const occClassMatch = /([1-6])\s*类(?:职业)?/.exec(occupationText);
  if (occClassMatch) {
    patch.occupationClass = Number(occClassMatch[1]);
  }
  const inferredClass = inferOccupationClass(occupationText);
  if (inferredClass !== undefined && patch.occupationClass === undefined) {
    patch.occupationClass = inferredClass;
  }
  const occNameMatch = /(?:职业(?:是|为)?|从事|我是)\s*([^\s，,。；;]{2,10})/.exec(trimmed);
  if (occNameMatch && !/\d+岁/.test(occNameMatch[1])) {
    patch.occupationName = occNameMatch[1];
  } else if (patch.occupationClass !== undefined) {
    // 换了职业时名称要跟着换，不能留着上一个
    const said = occClassMatch ? undefined : extractOccupationName(occupationText);
    const sameAsBefore = currentFacts.occupationName && currentFacts.occupationClass === patch.occupationClass;
    if (said) patch.occupationName = said;
    else if (!sameAsBefore) patch.occupationName = `${patch.occupationClass}类职业`;
  }

  // 5) 吸烟 / 饮酒：“戒了”“都不沾”“不抽”按不吸烟、不饮酒
  const neither = /不烟不酒|无烟酒|烟酒[^，,。；;]{0,3}不沾|^都?不沾$/.test(trimmed);
  if (neither || /(?:不|没|未)(?:吸烟|抽烟|抽(?!血|筋|搐|查))|无吸烟|戒烟|烟(?:也|都|已经|早)?戒/.test(trimmed)) {
    patch.smoking = '否';
  } else if (/吸烟|抽[^，,。；;血]{0,4}烟|烟龄|^(?:会|一直)?抽(?:一?点)?$|^抽了\d+多?年/.test(trimmed)) {
    patch.smoking = '是';
  }
  if (neither || /(?:不|没|未)(?:饮酒|喝酒|喝(?=$|[，,。；;]))|无饮酒|戒酒|酒[^，,。；;]{0,3}不喝|酒(?:也|都|已经|早)?戒/.test(trimmed)) {
    patch.drinking = '否';
  } else if (/饮酒|(?:喝|饮)[^，,。；;不]{0,4}酒|酒[^，,。；;不没戒]{0,3}喝|^喝(?:一?点)?$|(?:会|偶尔|有时候?)喝(?:一?点|一些|几杯|两杯)?(?=$|[，,。；;])/.test(trimmed)) {
    patch.drinking = '是';
  }

  // 6) 血压（如 160/100 或 收缩压160舒张压100）
  // 也接受语音识别常见的“血压155、95”“血压150和90”“血压150到95”
  const bpSlash =
    /(\d{2,3})\s*[/／]\s*(\d{2,3})(?:\s*mmHg)?/i.exec(trimmed) ||
    /血压\s*(?:是|有|大概|在)?\s*(\d{2,3})\s*[、，,和到]\s*(\d{2,3})/.exec(trimmed);
  if (bpSlash) {
    const s = Number(bpSlash[1]);
    const d = Number(bpSlash[2]);
    if (s >= 80 && s <= 260 && d >= 40 && d <= 160) {
      patch.systolicBp = s;
      patch.diastolicBp = d;
    }
  }
  // “高的158，低的97”
  const bpHighLow = /血压/.test(trimmed) ? /高的?(?:是|有)?\s*(\d{2,3})[，,、\s]*低的?(?:是|有)?\s*(\d{2,3})/.exec(trimmed) : null;
  if (bpHighLow) {
    patch.systolicBp = Number(bpHighLow[1]);
    patch.diastolicBp = Number(bpHighLow[2]);
  }
  // 已登记高血压时，单独回答“160，100”就是血压
  const bpBare =
    !bpSlash && currentFacts.diseases.includes('高血压') ? /^(\d{2,3})\s*[、，,和到 ]\s*(\d{2,3})$/.exec(trimmed) : null;
  if (bpBare && Number(bpBare[1]) >= 90 && Number(bpBare[1]) <= 260 && Number(bpBare[2]) >= 40 && Number(bpBare[2]) <= 160) {
    patch.systolicBp = Number(bpBare[1]);
    patch.diastolicBp = Number(bpBare[2]);
  }
  const sbpMatch = /(?:收缩压|高压)\s*(?:是|有|大概|在|[:：])?\s*(\d{2,3})/.exec(trimmed);
  if (sbpMatch) patch.systolicBp = Number(sbpMatch[1]);
  const dbpMatch = /(?:舒张压|低压)\s*(?:是|有|大概|在|[:：])?\s*(\d{2,3})/.exec(trimmed);
  if (dbpMatch) patch.diastolicBp = Number(dbpMatch[1]);

  // 7) 甲状腺结节 TI-RADS 分级、高血压分级与结节最大径
  //    语音转写常写成“三级”“4a级”；“一级亲属”“二级医院”这类说法不是分级
  for (const m of trimmed.matchAll(/([1-5一二三四五])\s*[a-c]?\s*级(?!\s*(?:亲属|医院|预防))/gi)) {
    const grade = Number(m[1]) || '一二三四五'.indexOf(m[1]) + 1;
    const owner = resolveGradeOwner(
      trimmed.slice(0, m.index),
      trimmed.slice(m.index + m[0].length),
      currentFacts.diseases
    );
    if (owner === 'nodule') patch.tiRadsGrade ??= grade;
    else if (owner === 'hypertension') patch.diseaseGrade ??= grade;
  }
  const radsMatch = /TI-?RADS\s*(?:分级|分类)?\s*(?:为|是|[:：])?\s*([1-5一二三四五])/i.exec(trimmed);
  if (radsMatch) patch.tiRadsGrade ??= Number(radsMatch[1]) || '一二三四五'.indexOf(radsMatch[1]) + 1;
  // 排除血压单位 mmHg / 毫米汞柱，避免把舒张压当成结节直径
  const sizeMatch = /(\d+(?:\.\d+)?)\s*[×xX*乘]\s*(\d+(?:\.\d+)?)\s*(?:mm|毫米)/i.exec(trimmed);
  const mmMatch = /(\d+(?:\.\d+)?)\s*(?:mm|毫米)(?!\s*(?:Hg|汞柱))/i.exec(trimmed);
  if (sizeMatch) {
    patch.noduleMaxDiameterMm = Math.max(Number(sizeMatch[1]), Number(sizeMatch[2]));
  } else if (mmMatch) {
    patch.noduleMaxDiameterMm = Number(mmMatch[1]);
  } else {
    const cmNodule = /(?:结节|最大径)(?:(?!身高)[^。；;])*?(\d+(?:\.\d+)?)\s*(?:cm|厘米|公分)/i.exec(trimmed);
    if (cmNodule) {
      patch.noduleMaxDiameterMm = Math.round(Number(cmNodule[1]) * 10);
    }
  }

  // 8) 空腹血糖
  const gluMatch = /血糖\s*(?:值|是|为|大概|有|在|[:：])*\s*(\d+(?:\.\d+)?)/.exec(trimmed);
  if (gluMatch) {
    patch.fastingGlucose = Number(gluMatch[1]);
  }

  // 9) 是否服药 / 是否有并发症 / 病情程度 / 乙肝状态 / 肝功能
  const drug = '(?:药|片|胶囊|胰岛素|优甲乐|甲巯咪唑|阿司匹林|拜新同|拜糖平|地平|沙坦|洛尔|普利|双胍|他汀|列汀|列净|激素)';
  if (
    new RegExp(`未服药|无用药|没(?:有)?开(?:过)?[^，,。；;]{0,3}药|停药(?!过)|药[^，,。；;没]{0,4}停|(?:没有?|不用?|未)(?:在)?(?:服|吃|用|打)[^，,。；;]{0,6}${drug}`).test(trimmed)
  ) {
    patch.onMedication = '否';
  } else if (new RegExp(`(?:服|吃|用|打)(?:着|了)?[^，,。；;]{0,8}${drug}|规律用药|药[^，,。；;]{0,3}没(?:有)?(?:断|停)过?`).test(trimmed)) {
    patch.onMedication = '是';
  }

  // 9b) 通用追问模板：确诊多久、最近一次复查是否正常
  const recent = /(?:不到|未满|少于)\s*(?:1|一)\s*年|半年|几个月|(?:\d+|[一二三四五六七八九十几])\s*个月/;
  const onset = /确诊|发现|查出|得了|得的|患病|病史/;
  const yearsMatch =
    /(?:确诊|发现|查出|得了|得的|患病|病史)[^0-9，,。；;]{0,6}?(\d{1,2})\s*年/.exec(trimmed) ||
    /(\d{1,2})\s*年(?:前|多(?!少)|以上)(?:确诊|发现|查出|得的)?/.exec(trimmed) ||
    // “糖尿病3年”“高血压有5年了”
    /(?:病|血压|血脂|血糖|肝|炎|结节|痛风|哮喘|肺)(?:有|了|快)*\s*(\d{1,2})\s*年/.exec(trimmed);
  // “查出来快六年了，最近半年把药停了”：半年说的是停药，所以先看同一小句
  if (trimmed.split(/[，,。；;]/).some((c) => recent.test(c) && onset.test(c))) patch.diagnosisYears = 0;
  else if (yearsMatch) patch.diagnosisYears = Number(yearsMatch[1]);
  else if (recent.test(trimmed) && onset.test(trimmed)) patch.diagnosisYears = 0;
  if (/复查(?:结果)?(?:有|发现|还是)?(?:不正常|异常|问题|没好|不太好)/.test(trimmed)) {
    patch.recentCheckNormal = '否';
  } else if (/复查(?:结果)?(?:都|也|一直)?(?:正常|没问题|没事|稳定|挺好)/.test(trimmed)) {
    patch.recentCheckNormal = '是';
  }

  if (/无并发症|没有并发症|无靶器官/.test(trimmed)) {
    patch.hasComplications = '否';
  } else if (/有并发症|合并并发症|靶器官损害/.test(trimmed)) {
    patch.hasComplications = '是';
  }

  // 9c) 正在怀孕（意外险按“是否怀孕”判断）；“没有怀孕”“以前怀孕过”不算
  const pregnantNow =
    /(?:怀孕|妊娠|孕)(?:已经|已|有|了|大概|约)*\s*(?:\d{1,2}|[一二两三四五六七八九十几]+)\s*个?多?(?:月|周)|(?:现在|目前|正在|已经)怀孕|怀孕[了中]|孕妇/.test(trimmed) &&
    !/(?:没有?|未|不是|以前|之前|曾经?)(?:怀孕|孕妇)/.test(trimmed);
  if (pregnantNow) {
    patch.isPregnant = '是';
    if (!currentFacts.gender) patch.gender = '女';
    if (/(?:没有|无)(?:孕期|妊娠)?并发症/.test(trimmed)) {
      patch.pregnancyComplications = '否';
      // 只说了怀孕、没提别的病时，“没有并发症”指的是孕期并发症
      if (detectDiseases(trimmed, knownDiseases, []).every((d) => d === '妊娠') && currentFacts.diseases.length === 0) {
        delete patch.hasComplications;
      }
    }
  }

  if (/轻至中度|轻度/.test(trimmed)) patch.diseaseSeverity = '轻度';
  else if (/中度/.test(trimmed)) patch.diseaseSeverity = '中度';
  else if (/重度/.test(trimmed)) patch.diseaseSeverity = '重度';

  if (/小三阳/.test(trimmed)) patch.hbvStatus = '小三阳';
  else if (/大三阳/.test(trimmed)) patch.hbvStatus = '大三阳';

  if (/肝功能?[^，,。；;]{0,4}(?:异常|不正常)/.test(trimmed)) patch.liverFunctionNormal = '否';
  else if (/肝功能?[^，,。；;]{0,4}正常/.test(trimmed)) patch.liverFunctionNormal = '是';

  // 10) 无既往病史显式声明
  if (
    /(?:无|没有|没)(?:既往)?病史|健康无异常|身体(?:很|挺|一直|都)?(?:健康|不错)|无异常|都很正常|很健康|没(?:有)?(?:什么|任何|啥)?(?:毛病|大?病(?!史|历|情)|疾病)|没(?:生|得)过(?:什么|啥)?大?病|没有?慢性病|体健|身体[^，,。；;]{0,4}(?:好|没(?:有)?[^，,。；;]{0,3}问题)|(?:体检|查过体)[^。；;]{0,4}没(?:有)?(?:什么|啥)?问题/.test(
      trimmed
    )
  ) {
    patch.hasMedicalHistory = false;
  }

  // 11) 疾病识别（规则库病名 + 同义说法 + 未收录的病名）；家人的病史不算，客户否认的已登记疾病要撤掉
  const retracted = findRetractedDiseases(trimmed, currentFacts.diseases || []);
  const thyroidReport = /甲状腺|TI-?RADS/i.test(trimmed);
  const mentioned = detectDiseases(keepOwnHistory(trimmed), knownDiseases, currentFacts.diseases)
    // 甲状腺彩超里的“右叶结节”就是甲状腺结节
    .map((d) => (thyroidReport && /^(?:左|右|双)侧?叶(?:多发)?结节$/.test(d) ? '甲状腺结节' : d))
    .filter((d) => !retracted.includes(d));
  if (retracted.length > 0) patch.removedDiseases = retracted;
  if (mentioned.length > 0) {
    patch.hasMedicalHistory = true;
  }
  const remaining = (currentFacts.diseases || []).filter((d) => !retracted.includes(d));
  const detectedDiseases = new Set<string>([...remaining, ...mentioned]);
  if (retracted.length > 0 || detectedDiseases.size > remaining.length) {
    patch.diseases = Array.from(detectedDiseases);
  }

  return patch;
}

/** 问职业时用大白话，不要求客户知道“职业类别” */
export const OCCUPATION_SLOT = '职业（比如退休、公司职员、司机，不用知道是几类）';

/** 职业快捷回答：每一项都能被 inferOccupationClass 换算成职业类别 */
export const OCCUPATION_QUICK_OPTIONS = ['退休或在家', '公司职员', '教师', '个体经营', '出租车或网约车司机', '工厂工人'];

const GENERIC_QUESTION = '确诊多久了？现在还在治疗或吃药吗？最近一次复查结果正常吗？';

/** 通用追问模板的快捷回答：每一句都能被 extractFactsFromUserText 完整解析成三个字段 */
export const GENERIC_FOLLOW_UP_OPTIONS = [
  '确诊不到 1 年，还在吃药，复查正常',
  '确诊 1 年以上，已停药，复查正常',
  '确诊 1 年以上，还在吃药，复查正常',
  '复查有异常',
];

/** 单独追问时可用「是 / 否」快捷回答的槽位，及其在 CustomerFacts 中的字段 */
const YES_NO_SLOT_FIELDS = {
  是否服药: 'onMedication',
  是否有并发症: 'hasComplications',
  肝功能正常: 'liverFunctionNormal',
} as const satisfies Record<string, keyof CustomerFacts>;

/** 通用的简短肯定 / 否定答复，外加各槽位特有的说法（如服药问“在吃”、肝功能问“正常”） */
const BARE_YES_WORDS = ['是', '是的', '对', '对的', '有', '有的', '嗯'];
const BARE_NO_WORDS = ['否', '不是', '不', '没有', '没', '无'];
const SLOT_EXTRA_WORDS: Record<string, { yes: string[]; no: string[] }> = {
  是否服药: { yes: ['在吃', '吃', '在吃药', '吃药'], no: ['没吃', '不吃', '没吃药', '不吃药'] },
  是否有并发症: { yes: [], no: [] },
  肝功能正常: { yes: ['正常'], no: ['不正常', '异常'] },
};

function isBareAnswer(text: string, words: string[]): boolean {
  return words.includes(text.replace(/[。！!，,.\s]+$/, ''));
}

/**
 * 客户对上一轮单独追问的是/否槽位只回了一个字或点了快捷按钮时，把回答落到对应字段。
 * 只认完整的简短答复，带其他内容的句子仍交给常规抽取，避免误落位。
 */
export function bindPendingYesNoAnswer(
  text: string,
  state: Pick<DialogMachineState, 'pendingYesNoSlot'>
): Partial<CustomerFacts> {
  const slot = state.pendingYesNoSlot;
  if (!slot || !(slot in YES_NO_SLOT_FIELDS)) return {};
  const trimmed = text.trim();
  const extra = SLOT_EXTRA_WORDS[slot] || { yes: [], no: [] };
  const answer = isBareAnswer(trimmed, [...BARE_YES_WORDS, ...extra.yes])
    ? '是'
    : isBareAnswer(trimmed, [...BARE_NO_WORDS, ...extra.no])
      ? '否'
      : null;
  if (!answer) return {};
  const field = YES_NO_SLOT_FIELDS[slot as keyof typeof YES_NO_SLOT_FIELDS];
  return { [field]: answer } as Partial<CustomerFacts>;
}

/**
 * 合并新抽取的槽位到当前 CustomerFacts，并重新做确定性归一化与补算
 */
export function mergeCustomerFacts(
  current: CustomerFacts,
  patch: Partial<CustomerFacts>
): CustomerFacts {
  const { removedDiseases = [], ...changes } = patch;
  const removed = new Set(removedDiseases.map(normalizeDiseaseName));
  const keep = (d: string) => !removed.has(normalizeDiseaseName(d));
  const mergedDiseases = Array.from(
    new Set([...(current.diseases || []), ...(patch.diseases || [])])
  ).filter(keep);
  const mergedAnomalies = Array.from(
    new Set([...(current.rawAnomalies || []), ...(patch.rawAnomalies || [])])
  );
  const mergedHighlights = Array.from(
    new Set([...(current.examHighlights || []), ...(patch.examHighlights || [])])
  );
  const mergedTreeAnswers: Record<string, string[]> = Object.fromEntries(
    Object.entries({ ...(current.treeAnswers || {}), ...(patch.treeAnswers || {}) }).filter(([d]) => keep(d))
  );

  // 分级与 BMI 是由血压、身高体重算出来的：原始数值更正后，旧的计算结果作废、重新计算
  const base = { ...current };
  const changed = (...keys: Array<Exclude<keyof CustomerFacts, 'removedDiseases'>>) =>
    keys.some((k) => changes[k] !== undefined && changes[k] !== current[k]);
  if (
    changed('systolicBp', 'diastolicBp') &&
    current.diseaseGrade === calculateHypertensionGrade(current.systolicBp, current.diastolicBp)
  ) {
    delete base.diseaseGrade;
  }
  if (changed('heightCm', 'weightKg')) delete base.bmi;
  // 疾病全部撤掉后，“有病史”也要重新确认
  if (removed.size > 0 && mergedDiseases.length === 0) delete base.hasMedicalHistory;

  return normalizeCustomerFacts({
    ...base,
    ...changes,
    diseases: mergedDiseases,
    rawAnomalies: mergedAnomalies,
    examHighlights: mergedHighlights,
    treeAnswers: mergedTreeAnswers,
  });
}

/**
 * 混合对话状态机核心步进器（决定下一轮是追问基础槽位、推进 13 病追问树、补问慢病指标，还是弹出确认卡片）
 */
export function computeNextDialogAction(params: {
  productType: string;
  facts: CustomerFacts;
  state: DialogMachineState;
  turnCount: number;
  rules: RuleRecord[];
  diseaseTrees?: DiseaseTreeRecord[];
  userJustAnsweredOption?: string;
}): NextDialogAction {
  const { productType, rules, turnCount } = params;
  const diseaseTrees = params.diseaseTrees || SEED_DISEASE_TREES;
  const facts = normalizeCustomerFacts(params.facts);
  const nextState: DialogMachineState = {
    ...params.state,
    activeTreePath: [...params.state.activeTreePath],
    askedSlots: [...params.state.askedSlots],
    // 只在本轮确实单独追问一个是/否槽位时才重新挂上，避免上一轮的待答槽位串到下一题
    pendingYesNoSlot: null,
  };

  // 达到对话轮次上限后不再提问，直接进入确认卡片；没问到的在收尾时如实列出
  const capped = turnCount >= nextState.maxTurns;
  const openTreeQuestions: string[] = [];

  // 1) 优先推进 13 种疾病中带多级追问树的疾病（支持快捷按钮点击极速收敛）
  const treeIndex = new Map<string, DiseaseTreeRecord>(
    diseaseTrees.map((d) => [normalizeDiseaseName(d.name), d])
  );

  for (const dis of facts.diseases) {
    const normDis = normalizeDiseaseName(dis);
    const treeRec = treeIndex.get(normDis);
    if (!treeRec || !treeRec.has_decision_tree || !treeRec.tree) continue;

    const answers = facts.treeAnswers[treeRec.name] || facts.treeAnswers[normDis] || [];
    const resolved = resolveDiseaseTreeOutcome(treeRec, answers);
    if (!resolved.completed && resolved.nextNode) {
      if (capped) {
        openTreeQuestions.push(`「${treeRec.name}」${resolved.nextNode.question}`);
        continue;
      }
      nextState.stage = 'drilling_disease';
      nextState.activeTreeDisease = treeRec.name;
      nextState.activeTreePath = answers;
      const options = resolved.nextNode.options.map((o) => o.label);
      return {
        nextState,
        assistantPrompt: `针对您提到的「${treeRec.name}」，请确认以下核保问题（可直接点击下方选项）：\n\n**${resolved.nextNode.question}**`,
        quickOptions: options,
        activeDiseaseTree: treeRec.name,
        activeTreeQuestion: resolved.nextNode.question,
        showConfirmCard: false,
        missingSlots: [`${treeRec.name}:${resolved.nextNode.question}`],
        ask: { kind: 'tree', about: treeRec.name, text: resolved.nextNode.question },
      };
    }
  }

  // 2) 检查当前疾病在多条件规则库里缺少哪些关键细分医学指标（如高血压血压值/服药/并发症、甲状腺结节 TI-RADS/最大径、糖尿病空腹血糖、乙肝状态/肝功、脂肪肝程度）
  const activeProductRules = rules.filter((r) => r.enabled && r.productType === productType);
  const missingDiseaseSlots: string[] = [];
  const stillMissingDiseaseSlots: string[] = [];
  for (const dis of facts.diseases) {
    const normDis = normalizeDiseaseName(dis);
    if (treeIndex.has(normDis)) continue; // 已由 13 病树覆盖
    for (const f of fieldsWorthAsking(normDis, activeProductRules, facts)) {
      if (stillMissingDiseaseSlots.includes(f)) continue;
      stillMissingDiseaseSlots.push(f);
      // 一次问了几项、客户只答了一部分时，把没答的再问一遍；问过两遍仍没有就不再追问
      if (nextState.askedSlots.filter((s) => s === `dis:${f}`).length < 2) missingDiseaseSlots.push(f);
    }
  }

  if (!capped && missingDiseaseSlots.length > 0) {
    const askBatch = missingDiseaseSlots.slice(0, 3);
    nextState.stage = 'drilling_disease';
    nextState.activeTreeDisease = null;
    nextState.askedSlots.push(...askBatch.map((s) => `dis:${s}`));

    const diseaseLabel = facts.diseases.join('、');
    const quickOptions: string[] = [];
    if (askBatch.length === 1 && askBatch[0] === '病情程度') {
      quickOptions.push('轻度', '中度', '重度');
    } else if (askBatch.length === 1 && askBatch[0] in YES_NO_SLOT_FIELDS) {
      quickOptions.push('是', '否');
      nextState.pendingYesNoSlot = askBatch[0];
    } else if (askBatch.includes('乙肝状态')) {
      quickOptions.push('乙肝小三阳，肝功能正常', '乙肝大三阳', '乙肝病毒携带者，肝功能正常');
    }

    return {
      nextState,
      assistantPrompt: `收到您提到的「${diseaseLabel}」。为了准确匹配该产品的核保规则，请补充一下：**${askBatch.join('、')}**？`,
      quickOptions,
      activeDiseaseTree: null,
      activeTreeQuestion: null,
      showConfirmCard: false,
      missingSlots: askBatch,
      ask: { kind: 'indicator', about: diseaseLabel, text: askBatch.join('、') },
    };
  }

  // 2b) 通用追问模板：既没有专属追问树、当前险种也没有带细分指标规则的病，统一问 3 件事（每种病只问一次）。
  //     回答写入确诊年数、是否服药、复查是否正常，供核保员人工复核参考，不改变规则判定。
  const genericTargets = facts.diseases
    .map((dis) => normalizeDiseaseName(dis))
    .filter((dis) => dis && !/家族史$/.test(dis) && dis !== '妊娠')
    .filter((dis) => !treeIndex.has(dis))
    .filter(
      (dis) =>
        !activeProductRules.some(
          (r) => r.andClauses.length + r.orClauses.length > 1 && diseasesTargetedByRule(r).includes(dis)
        )
    )
    .filter((dis) => !nextState.askedSlots.includes(`generic:${dis}`));
  const genericAlreadyKnown =
    facts.diagnosisYears !== undefined && Boolean(facts.onMedication) && Boolean(facts.recentCheckNormal);
  if (!capped && genericTargets.length > 0 && !genericAlreadyKnown) {
    nextState.stage = 'drilling_disease';
    nextState.activeTreeDisease = null;
    nextState.askedSlots.push(...genericTargets.map((d) => `generic:${d}`));
    return {
      nextState,
      assistantPrompt: `关于「${genericTargets.join('、')}」，再确认三件事，方便核保员判断：**${GENERIC_QUESTION}**（例如：“确诊 3 年，在吃药，上个月复查正常”）`,
      quickOptions: GENERIC_FOLLOW_UP_OPTIONS,
      activeDiseaseTree: null,
      activeTreeQuestion: null,
      showConfirmCard: false,
      missingSlots: ['确诊年数', '是否服药', '复查是否正常'],
      ask: { kind: 'generic', about: genericTargets.join('、'), text: GENERIC_QUESTION },
    };
  }

  // 3) 检查基础投保必填要素（按《投保要素.xlsx》聚合提问；客户没答全就继续问剩下的，连续两次没有进展才收口）
  const missingBase: string[] = [];
  if (facts.age === undefined) missingBase.push('年龄');
  if (!facts.gender) missingBase.push('性别');
  if (facts.occupationClass === undefined) missingBase.push(OCCUPATION_SLOT);
  if (facts.bmi === undefined && (facts.heightCm === undefined || facts.weightKg === undefined)) {
    missingBase.push('身高与体重');
  }
  if (!facts.smoking) missingBase.push('是否吸烟');
  if (!facts.drinking) missingBase.push('是否饮酒');
  if (facts.hasMedicalHistory === undefined && facts.diseases.length === 0) {
    missingBase.push('既往病史或正在用药情况');
  }

  const timesAsked = (slot: string) => nextState.askedSlots.filter((s) => s === `base:${slot}`).length;
  const madeProgress =
    nextState.baseMissingAtLastAsk !== undefined && missingBase.length < nextState.baseMissingAtLastAsk;
  if (!capped && missingBase.length > 0 && (madeProgress || missingBase.some((slot) => timesAsked(slot) < 2))) {
    const unaskedBase = missingBase;
    nextState.baseMissingAtLastAsk = missingBase.length;
    nextState.stage = 'collecting_base';
    nextState.activeTreeDisease = null;
    nextState.askedSlots.push(...unaskedBase.map((s) => `base:${s}`));

    const quickOptions: string[] = [];
    if (unaskedBase.every((s) => s === '是否吸烟' || s === '是否饮酒')) {
      quickOptions.push('不吸烟、不饮酒', '吸烟、不饮酒', '不吸烟、偶尔饮酒');
    } else if (unaskedBase.length === 1 && unaskedBase[0] === '既往病史或正在用药情况') {
      quickOptions.push('身体健康，无既往病史及用药');
    } else if (unaskedBase.length === 1 && unaskedBase[0] === OCCUPATION_SLOT) {
      // 客户不需要知道自己是“几类职业”，点常见职业即可，由系统换算
      quickOptions.push(...OCCUPATION_QUICK_OPTIONS);
    }

    return {
      nextState,
      assistantPrompt: `信息已记录。为了完成核心要素采集，还烦请补充一下被保人的：**${unaskedBase.join('、')}**？（一句话发给我即可）`,
      quickOptions,
      activeDiseaseTree: null,
      activeTreeQuestion: null,
      showConfirmCard: false,
      missingSlots: unaskedBase,
      ask: { kind: 'base', about: '', text: unaskedBase.join('、') },
    };
  }

  // 4) 核心槽位齐备 -> 进入必经关口「核保要素确认卡片」
  nextState.stage = 'ready_to_confirm';
  nextState.activeTreeDisease = null;
  const unanswered = [...openTreeQuestions, ...missingBase.map((s) => s.replace(/（.*）$/, '')), ...stillMissingDiseaseSlots];
  if (unanswered.length > 0) {
    const missingText = unanswered.join('、');
    return {
      nextState,
      assistantPrompt: `还有几项没有说到：**${missingText}**。您可以继续告诉我，也可以直接在「核保要素确认卡片」里填写。信息不全时结论只能作参考，补全后可能会变。`,
      quickOptions: [],
      activeDiseaseTree: null,
      activeTreeQuestion: null,
      showConfirmCard: true,
      missingSlots: unanswered,
      ask: { kind: 'gaps', about: '', text: missingText },
    };
  }
  return {
    nextState,
    assistantPrompt:
      '核心健康告知与投保要素已采集齐备。请先在「核保要素确认卡片」中核对各项指标（支持手动微调），确认无误后点击按钮即可由规则引擎出具预核保结论。',
    quickOptions: [],
    activeDiseaseTree: null,
    activeTreeQuestion: null,
    showConfirmCard: true,
    missingSlots: [],
    ask: { kind: 'confirm', about: '', text: '' },
  };
}
