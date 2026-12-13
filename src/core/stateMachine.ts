import { detectDiseases } from './diseaseMentions';
import { extractReferencedFields } from './dsl';
import { getFactValueForField, resolveDiseaseTreeOutcome } from './engine';
import {
  inferOccupationClass,
  normalizeCustomerFacts,
  normalizeDiseaseName,
} from './normalizer';
import { SEED_DISEASE_TREES } from './seedData';
import type {
  CustomerFacts,
  DialogMachineState,
  DiseaseTreeRecord,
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
  const trimmed = text.trim();
  if (!trimmed) return patch;

  // 1) 年龄
  const ageMatch = /(\d{1,2})\s*(?:周岁|岁)/.exec(trimmed);
  if (ageMatch) {
    const a = Number(ageMatch[1]);
    if (a >= 0 && a <= 100) patch.age = a;
  }

  // 2) 性别
  if (/(?:^|[\s，,。；;]|岁的?)(?:男|男性|先生|小伙)/.test(trimmed)) {
    patch.gender = '男';
  } else if (/(?:^|[\s，,。；;]|岁的?)(?:女|女性|女士|小姐)/.test(trimmed)) {
    patch.gender = '女';
  }

  // 3) 身高 & 体重 & BMI
  const heightCmMatch = /身高\s*[:：]?\s*(\d{2,3}(?:\.\d+)?)\s*(?:cm|厘米)?/i.exec(trimmed)
    || /(\d{3}(?:\.\d+)?)\s*(?:cm|厘米)/i.exec(trimmed);
  if (heightCmMatch) {
    const h = Number(heightCmMatch[1]);
    if (h >= 80 && h <= 240) patch.heightCm = h;
  } else {
    const heightMeter = /(\d\.\d{1,2})\s*米/.exec(trimmed);
    if (heightMeter) {
      patch.heightCm = Math.round(Number(heightMeter[1]) * 1000) / 10;
    }
  }

  const weightKgMatch = /体重\s*[:：]?\s*(\d{2,3}(?:\.\d+)?)\s*(?:kg|公斤)?/i.exec(trimmed)
    || /(\d{2,3}(?:\.\d+)?)\s*(?:kg|公斤)/i.exec(trimmed);
  if (weightKgMatch) {
    const w = Number(weightKgMatch[1]);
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
  const occClassMatch = /([1-6])\s*类(?:职业)?/.exec(trimmed);
  if (occClassMatch) {
    patch.occupationClass = Number(occClassMatch[1]);
  }
  const inferredClass = inferOccupationClass(trimmed);
  if (inferredClass !== undefined && patch.occupationClass === undefined) {
    patch.occupationClass = inferredClass;
  }
  const occNameMatch = /(?:职业(?:是|为)?|从事|我是)\s*([^\s，,。；;]{2,10})/.exec(trimmed);
  if (occNameMatch && !/\d+岁/.test(occNameMatch[1])) {
    patch.occupationName = occNameMatch[1];
  } else if (patch.occupationClass !== undefined && !currentFacts.occupationName) {
    patch.occupationName = `${patch.occupationClass}类职业`;
  }

  // 5) 吸烟 / 饮酒
  if (/不吸烟|不抽烟|无吸烟|不烟不酒|烟酒不沾|不抽烟不喝酒/.test(trimmed)) {
    patch.smoking = '否';
  } else if (/(?:有)?(?:吸烟|抽烟)/.test(trimmed) && !/不(?:吸烟|抽烟)/.test(trimmed)) {
    patch.smoking = '是';
  }
  if (/不饮酒|不喝酒|无饮酒|不烟不酒|烟酒不沾|不抽烟不喝酒/.test(trimmed)) {
    patch.drinking = '否';
  } else if (/(?:有)?(?:饮酒|喝酒)/.test(trimmed) && !/不(?:饮酒|喝酒)/.test(trimmed)) {
    patch.drinking = '是';
  }

  // 6) 血压（如 160/100 或 收缩压160舒张压100）
  const bpSlash = /(\d{2,3})\s*[/／]\s*(\d{2,3})(?:\s*mmHg)?/i.exec(trimmed);
  if (bpSlash) {
    const s = Number(bpSlash[1]);
    const d = Number(bpSlash[2]);
    if (s >= 80 && s <= 260 && d >= 40 && d <= 160) {
      patch.systolicBp = s;
      patch.diastolicBp = d;
    }
  }
  const sbpMatch = /(?:收缩压|高压)\s*[:：]?\s*(\d{2,3})/.exec(trimmed);
  if (sbpMatch) patch.systolicBp = Number(sbpMatch[1]);
  const dbpMatch = /(?:舒张压|低压)\s*[:：]?\s*(\d{2,3})/.exec(trimmed);
  if (dbpMatch) patch.diastolicBp = Number(dbpMatch[1]);

  // 7) 甲状腺结节 TI-RADS 分级、高血压分级与结节最大径
  for (const m of trimmed.matchAll(/([1-5])\s*级/g)) {
    const owner = resolveGradeOwner(
      trimmed.slice(0, m.index),
      trimmed.slice(m.index + m[0].length),
      currentFacts.diseases
    );
    if (owner === 'nodule') patch.tiRadsGrade ??= Number(m[1]);
    else if (owner === 'hypertension') patch.diseaseGrade ??= Number(m[1]);
  }
  // 排除血压单位 mmHg / 毫米汞柱，避免把舒张压当成结节直径
  const mmMatch = /(\d+(?:\.\d+)?)\s*(?:mm|毫米)(?!\s*(?:Hg|汞柱))/i.exec(trimmed);
  if (mmMatch) {
    patch.noduleMaxDiameterMm = Number(mmMatch[1]);
  } else {
    const cmNodule = /(?:结节|最大径)[^0-9]*(\d+(?:\.\d+)?)\s*(?:cm|厘米)/i.exec(trimmed);
    if (cmNodule) {
      patch.noduleMaxDiameterMm = Math.round(Number(cmNodule[1]) * 10);
    }
  }

  // 8) 空腹血糖
  const gluMatch = /(?:空腹血糖|血糖)\s*[:：]?\s*(\d+(?:\.\d+)?)/.exec(trimmed);
  if (gluMatch) {
    patch.fastingGlucose = Number(gluMatch[1]);
  }

  // 9) 是否服药 / 是否有并发症 / 病情程度 / 乙肝状态 / 肝功能
  if (/未服药|没吃药|不服药|不用药|没有用药|无用药/.test(trimmed)) {
    patch.onMedication = '否';
  } else if (/正在服药|长期服药|吃药|服药|规律用药/.test(trimmed)) {
    patch.onMedication = '是';
  }

  if (/无并发症|没有并发症|无靶器官/.test(trimmed)) {
    patch.hasComplications = '否';
  } else if (/有并发症|合并并发症|靶器官损害/.test(trimmed)) {
    patch.hasComplications = '是';
  }

  if (/轻至中度|轻度/.test(trimmed)) patch.diseaseSeverity = '轻度';
  else if (/中度/.test(trimmed)) patch.diseaseSeverity = '中度';
  else if (/重度/.test(trimmed)) patch.diseaseSeverity = '重度';

  if (/小三阳/.test(trimmed)) patch.hbvStatus = '小三阳';
  else if (/大三阳/.test(trimmed)) patch.hbvStatus = '大三阳';

  if (/肝功能正常|肝功正常/.test(trimmed)) patch.liverFunctionNormal = '是';
  else if (/肝功能异常|肝功异常/.test(trimmed)) patch.liverFunctionNormal = '否';

  // 10) 无既往病史显式声明
  if (/(?:无|没有|没)(?:既往)?病史|健康无异常|身体健康|没有疾病|无异常|都很正常/.test(trimmed)) {
    patch.hasMedicalHistory = false;
  }

  // 11) 疾病识别（规则库病名 + 同义说法 + 未收录的病名）
  const mentioned = detectDiseases(trimmed, knownDiseases, currentFacts.diseases);
  if (mentioned.length > 0) {
    patch.hasMedicalHistory = true;
  }
  const detectedDiseases = new Set<string>([...(currentFacts.diseases || []), ...mentioned]);
  if (detectedDiseases.size > (currentFacts.diseases?.length || 0)) {
    patch.diseases = Array.from(detectedDiseases);
  }

  return patch;
}

/**
 * 合并新抽取的槽位到当前 CustomerFacts，并重新做确定性归一化与补算
 */
export function mergeCustomerFacts(
  current: CustomerFacts,
  patch: Partial<CustomerFacts>
): CustomerFacts {
  const mergedDiseases = Array.from(
    new Set([...(current.diseases || []), ...(patch.diseases || [])])
  );
  const mergedAnomalies = Array.from(
    new Set([...(current.rawAnomalies || []), ...(patch.rawAnomalies || [])])
  );
  const mergedHighlights = Array.from(
    new Set([...(current.examHighlights || []), ...(patch.examHighlights || [])])
  );
  const mergedTreeAnswers: Record<string, string[]> = {
    ...(current.treeAnswers || {}),
    ...(patch.treeAnswers || {}),
  };

  return normalizeCustomerFacts({
    ...current,
    ...patch,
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
  };

  // 如果已达到最大对话轮次上限，直接收口进入确认卡片（保证 5-10 轮硬性指标）
  if (turnCount >= nextState.maxTurns) {
    nextState.stage = 'ready_to_confirm';
    nextState.activeTreeDisease = null;
    return {
      nextState,
      assistantPrompt:
        '已收集到足够的核心投保与健康信息。请核对右侧「核保要素确认卡片」，如有需要可直接补充或修正，确认无误后我将立即调用本地核保规则引擎为您出具预核保结论。',
      quickOptions: [],
      activeDiseaseTree: null,
      activeTreeQuestion: null,
      showConfirmCard: true,
      missingSlots: [],
    };
  }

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
      };
    }
  }

  // 2) 检查当前疾病在多条件规则库里缺少哪些关键细分医学指标（如高血压血压值/服药/并发症、甲状腺结节 TI-RADS/最大径、糖尿病空腹血糖、乙肝状态/肝功、脂肪肝程度）
  const activeProductRules = rules.filter((r) => r.enabled && r.productType === productType);
  const missingDiseaseSlots: string[] = [];
  for (const dis of facts.diseases) {
    const normDis = normalizeDiseaseName(dis);
    if (treeIndex.has(normDis)) continue; // 已由 13 病树覆盖
    const multiRules = activeProductRules.filter((r) => {
      const clauses = [...r.andClauses, ...r.orClauses];
      return (
        clauses.length > 1 &&
        clauses.some((cl) => cl.field === '疾病' && normalizeDiseaseName(String(cl.value)) === normDis)
      );
    });
    for (const mr of multiRules) {
      for (const f of extractReferencedFields(mr.andClauses, mr.orClauses)) {
        if (f === '疾病') continue;
        if (getFactValueForField(facts, f) === undefined && !nextState.askedSlots.includes(`dis:${f}`)) {
          if (!missingDiseaseSlots.includes(f)) {
            missingDiseaseSlots.push(f);
          }
        }
      }
    }
  }

  if (missingDiseaseSlots.length > 0) {
    const askBatch = missingDiseaseSlots.slice(0, 3);
    nextState.stage = 'drilling_disease';
    nextState.activeTreeDisease = null;
    nextState.askedSlots.push(...askBatch.map((s) => `dis:${s}`));

    const diseaseLabel = facts.diseases.join('、');
    const quickOptions: string[] = [];
    if (askBatch.length === 1 && askBatch[0] === '病情程度') {
      quickOptions.push('轻度', '中度', '重度');
    } else if (askBatch.length === 1 && (askBatch[0] === '是否服药' || askBatch[0] === '是否有并发症' || askBatch[0] === '肝功能正常')) {
      quickOptions.push('是', '否');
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
    };
  }

  // 3) 检查基础投保必填要素（按《投保要素.xlsx》聚合为最多 1-2 次提问，绝不碎步傻问）
  const missingBase: string[] = [];
  if (facts.age === undefined) missingBase.push('年龄');
  if (!facts.gender) missingBase.push('性别');
  if (facts.occupationClass === undefined) missingBase.push('职业（或职业类别）');
  if (facts.bmi === undefined && (facts.heightCm === undefined || facts.weightKg === undefined)) {
    missingBase.push('身高与体重');
  }
  if (!facts.smoking) missingBase.push('是否吸烟');
  if (!facts.drinking) missingBase.push('是否饮酒');
  if (facts.hasMedicalHistory === undefined && facts.diseases.length === 0) {
    missingBase.push('既往病史或正在用药情况');
  }

  const unaskedBase = missingBase.filter((slot) => !nextState.askedSlots.includes(`base:${slot}`));
  if (unaskedBase.length > 0) {
    nextState.stage = 'collecting_base';
    nextState.activeTreeDisease = null;
    nextState.askedSlots.push(...unaskedBase.map((s) => `base:${s}`));

    const quickOptions: string[] = [];
    if (unaskedBase.every((s) => s === '是否吸烟' || s === '是否饮酒')) {
      quickOptions.push('不吸烟、不饮酒', '吸烟、不饮酒', '不吸烟、偶尔饮酒');
    } else if (unaskedBase.length === 1 && unaskedBase[0] === '既往病史或正在用药情况') {
      quickOptions.push('身体健康，无既往病史及用药');
    }

    return {
      nextState,
      assistantPrompt: `信息已记录。为了完成核心要素采集，还烦请补充一下被保人的：**${unaskedBase.join('、')}**？（一句话发给我即可）`,
      quickOptions,
      activeDiseaseTree: null,
      activeTreeQuestion: null,
      showConfirmCard: false,
      missingSlots: unaskedBase,
    };
  }

  // 4) 核心槽位齐备 -> 进入必经关口「核保要素确认卡片」
  nextState.stage = 'ready_to_confirm';
  nextState.activeTreeDisease = null;
  return {
    nextState,
    assistantPrompt:
      '核心健康告知与投保要素已采集齐备。请先在右侧「核保要素确认卡片」中核对各项指标（支持手动微调），确认无误后点击按钮即可由规则引擎出具预核保结论。',
    quickOptions: [],
    activeDiseaseTree: null,
    activeTreeQuestion: null,
    showConfirmCard: true,
    missingSlots: [],
  };
}
