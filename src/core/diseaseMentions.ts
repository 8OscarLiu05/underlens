import {
  COMMON_DISEASES,
  DESCRIPTIVE_PREFIX,
  LIFESTYLE_TERMS,
  NARRATIVE_BEFORE,
  NON_DISEASE_AFTER,
  NON_DISEASE_CONTEXTS,
  SPOKEN_ALIASES,
  UNLISTED_STANDALONE_PATTERN,
  UNLISTED_TAIL_PATTERN,
  VAGUE_TERM,
} from './diseaseVocabulary';
import { normalizeDiseaseName } from './normalizer';
import { DISEASE_SYNONYMS, getSeedRules, SEED_DISEASE_TREES } from './seedData';
import type { RuleRecord } from './types';

/**
 * 从客户原话中识别疾病名（离线兜底与远端模型的本地底盘共用）。
 *
 * 先按词表识别规则库病名与同义说法，再按词尾找出规则库未收录的病名。后者按原话登记，
 * 引擎没有对应规则时会转人工，避免被当作无疾病。
 *
 * 取舍原则：漏记会让系统误判为标准体，误记则会显示在确认卡上、客户可以删除，
 * 因此只有明确的否认才不记录，含义不明时一律记录。
 */

const LIFESTYLE_PATTERN = new RegExp(`^(?:${LIFESTYLE_TERMS.join('|')})史?$`);

/** 拦截远端大模型误塞进 diseases 数组的烟酒生活习惯词（绝不误伤酒精性脂肪肝、烟雾病等真实疾病） */
const REMOTE_LIFESTYLE_PATTERN =
  /^(?:(?:偶尔|经常|长期|每日|每天|少量|适量|轻度|重度|大量|习惯性|有|无)?(?:吸烟|抽烟|饮酒|喝酒|烟酒|酒精摄入)(?:史|习惯|嗜好|行为)?)$/i;

export function isLifestyleDiseaseTerm(term: string): boolean {
  const cleaned = term.trim().replace(/^disease_/i, '').trim();
  if (!cleaned) return false;
  return LIFESTYLE_PATTERN.test(cleaned) || REMOTE_LIFESTYLE_PATTERN.test(cleaned);
}

/** 并列病名之间的连接：“高血压、糖尿病史”“高血压和糖尿病”；逗号与空格不算并列 */
const LIST_JOINER = /^(?:病史|病|史|症)?(?:\s*(?:[、/／]|以及|或者|[和与及或跟])\s*)?$/;

/** 紧邻病名之前的否认：“没有 / 无 / 从没得过 / 未见明显 / 否认”；“有没有”“是不是”属于疑问，不算否认 */
const DENIED_BEFORE =
  /(?:(?<!有)(?:没有|没|无)|(?<!是)不是|未|否认)(?:有过?|得过?|患过?|生过|做过?|装过?|患有|查出|检出|发现|出现过?|见|过|任何|明显的?|什么|啥|其他|别的|既往|家族|合并|伴有?)*$/;

/** “除了气胸都没有”中的气胸是承认 */
const EXCEPTED_BEFORE = /除了?(?:有|得过|患过|患有)?$/;

/** “没有气胸复发”“没有糖尿病并发症”否认的不是疾病本身，“已经没有气胸了”说明曾经患过 */
const PRESENCE_IMPLIED_AFTER = /^病?的?(?:并发症|复发|后遗症|加重|恶化|转移|了)/;

/** 病名之后的否认：“气胸没有”“高血压：无”；“气胸没有复发”“高血压：无并发症”不算 */
const DENIED_AFTER =
  /^(?:病史|病|史|症)?(?:\s*[:：]\s*(?:没有|无|否)(?![\u4e00-\u9fff])|(?:也?没有|也?没得过|未见|未发现|阴性)(?=$|[，,。；;、！!？?]))/;

/** 对整组并列病名的否认：“高血压、糖尿病都没有” */
const ALL_DENIED_AFTER =
  /^(?:病史|病|史|症)?(?:也?都|均|全)(?:没有|没得过|无)(?=$|[，,。；;、！!？?])/;

/** 家族史不是本人患病：“癌症家族史”“家族有糖尿病史” */
const FAMILY_AFTER = /^的?家族(?:病|遗传)?史/;
const FAMILY_BEFORE = /家族(?:里|中|内)?(?:有人)?(?:有|得过|患有|患过)?$/;

interface DiseaseMention {
  start: number;
  end: number;
  /** 登记的病名；生活习惯与“重大疾病”等泛指为空数组，只参与并列关系判断，不输出 */
  names: string[];
  /** 规则库未收录、按词尾识别出的病名 */
  unlisted?: boolean;
}

/**
 * 汇总规则中「疾病」条件用到的病名，含后台新建与 Excel / JSON 导入的规则。
 * 停用的规则也计入：规则不再生效，但客户说出该病时仍须识别并转人工
 */
export function collectRuleDiseaseNames(rules: RuleRecord[]): string[] {
  const names = new Set<string>();
  for (const rule of rules) {
    for (const clause of [...rule.andClauses, ...rule.orClauses]) {
      if (clause.field !== '疾病') continue;
      const name = normalizeDiseaseName(String(clause.value));
      if (name) names.add(name);
    }
  }
  return Array.from(names);
}

/** 初始规则库的病名始终可识别，规则被删除或整库替换后也不会漏记 */
const SEED_RULE_DISEASES = collectRuleDiseaseNames(getSeedRules());

/** 说法 -> 登记的病名（生活习惯为空数组） */
function buildCandidates(knownDiseases: string[]): Map<string, string[]> {
  const candidates = new Map<string, string[]>(Object.entries(SPOKEN_ALIASES));
  for (const term of [
    ...SEED_DISEASE_TREES.map((d) => d.name),
    ...Object.keys(DISEASE_SYNONYMS),
    ...COMMON_DISEASES,
    ...SEED_RULE_DISEASES,
    ...knownDiseases,
  ]) {
    const name = normalizeDiseaseName(term);
    if (term.length >= 2 && !LIFESTYLE_PATTERN.test(term) && !LIFESTYLE_PATTERN.test(name)) {
      candidates.set(term, [name]);
    }
  }
  for (const term of LIFESTYLE_TERMS) candidates.set(term, []);
  return candidates;
}

/** 忽略西文大小写，并允许中英文之间有空格（“IgA 肾病”“1 型糖尿病”） */
function toPattern(term: string): RegExp {
  const source = term
    .replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    .replace(/([a-z0-9])(?=[\u4e00-\u9fff])/gi, '$1\\s*');
  return new RegExp(source, 'gi');
}

function overlaps(a: DiseaseMention, start: number, end: number): boolean {
  return start < a.end && a.start < end;
}

/** 长词优先并占位：已归入长病名的文字，不再拆出其中的短病名；等长时取靠前的 */
function findListedMentions(text: string, knownDiseases: string[]): DiseaseMention[] {
  const hits: DiseaseMention[] = [];
  for (const [term, names] of buildCandidates(knownDiseases)) {
    for (const m of text.matchAll(toPattern(term))) {
      const start = m.index;
      const end = start + m[0].length;
      if (NON_DISEASE_AFTER.test(text.slice(end))) continue;
      // “非酒精性脂肪肝”“不完全性…”与去掉首字后的病名含义相反；其他“不”字多属上一个词，如“血压不高血脂高”
      if (start > 0 && /^(?:非|不完全)/.test(text.slice(start - 1))) continue;
      hits.push({ start, end, names });
    }
  }
  hits.sort((a, b) => b.end - b.start - (a.end - a.start) || a.start - b.start);

  const mentions: DiseaseMention[] = [];
  for (const hit of hits) {
    if (!mentions.some((other) => overlaps(other, hit.start, hit.end))) mentions.push(hit);
  }
  return mentions;
}

/** 在词表未覆盖的文字里，按“溃疡、炎、病”等词尾找出未收录的病名，并去掉前面的叙述成分 */
function findUnlistedMentions(text: string, listed: DiseaseMention[]): DiseaseMention[] {
  const mentions: DiseaseMention[] = [];
  for (const m of text.matchAll(UNLISTED_TAIL_PATTERN)) {
    const tail = m[0];
    const tailStart = m.index;
    const end = tailStart + tail.length;
    const taken = [...listed, ...mentions];
    if (taken.some((other) => overlaps(other, tailStart, end))) continue;
    if (NON_DISEASE_AFTER.test(text.slice(end))) continue;

    const floor = Math.max(0, tailStart - 10, ...taken.map((o) => o.end).filter((e) => e <= tailStart));
    const preceding = /(?:HPV|HP|EB)?[\u4e00-\u9fff]*$/i.exec(text.slice(floor, tailStart))?.[0] ?? '';
    const modifier = preceding.replace(NARRATIVE_BEFORE, '');
    const start = tailStart - modifier.length;
    const word = modifier + tail;
    if (VAGUE_TERM.test(word)) {
      if (word.endsWith('病')) mentions.push({ start, end, names: [] });
      continue;
    }

    // 紧接在上一个病名之后：“腰椎间盘突出|症”“骨髓增生|异常综合征”合为一个，“痛风|性关节炎”补全病名
    const previous = taken.find((o) => o.end === start && o.names.length > 0);
    if (previous?.unlisted) {
      previous.end = end;
      previous.names = [text.slice(previous.start, end)];
    } else if (modifier || UNLISTED_STANDALONE_PATTERN.test(tail)) {
      const name = previous && modifier.startsWith('性') ? text.slice(previous.start, end) : word;
      mentions.push({ start, end, names: [name], unlisted: true });
    }
  }
  return mentions;
}

/** 把并列说出的病名归为一组，否认与家族史作用于整组 */
function groupMentions(text: string, mentions: DiseaseMention[]): DiseaseMention[][] {
  const groups: DiseaseMention[][] = [];
  for (const mention of [...mentions].sort((a, b) => a.start - b.start)) {
    const group = groups.at(-1);
    const previous = group?.at(-1);
    if (group && previous && LIST_JOINER.test(text.slice(previous.end, mention.start))) {
      group.push(mention);
    } else {
      groups.push([mention]);
    }
  }
  return groups;
}

/** 去掉被否认的病名；家族史改记为“X家族史” */
function selectAdmitted(text: string, mentions: DiseaseMention[]): DiseaseMention[] {
  return groupMentions(text, mentions).flatMap((group) => {
    const before = text.slice(0, group[0].start);
    const after = text.slice(group[group.length - 1].end);
    const excepted = EXCEPTED_BEFORE.test(before);

    if (DENIED_BEFORE.test(before) && !PRESENCE_IMPLIED_AFTER.test(after)) return [];
    if (!excepted && ALL_DENIED_AFTER.test(after)) return [];
    const admitted = !excepted && DENIED_AFTER.test(after) ? group.slice(0, -1) : group;

    if (!FAMILY_BEFORE.test(before) && !FAMILY_AFTER.test(after)) return admitted;
    return admitted
      .filter((m) => m.names.length > 0)
      .map(({ start, end }) => ({
        start,
        end,
        names: [`${text.slice(start, end).replace(/史$/, '')}家族史`],
      }));
  });
}

/**
 * 识别客户承认患有的疾病，返回去重后的病名
 * @param knownDiseases 当前规则库的病名，见 collectRuleDiseaseNames
 * @param recordedDiseases 会话中已登记的疾病，用于判断“结节最大径 6mm”是否在描述同一处异常
 */
export function detectDiseases(
  rawText: string,
  knownDiseases: string[] = [],
  recordedDiseases: string[] = []
): string[] {
  // 用等长占位符替换无关上下文，保持位置不变
  const text = NON_DISEASE_CONTEXTS.reduce(
    (acc, pattern) => acc.replace(pattern, (hit) => '\u0000'.repeat(hit.length)),
    rawText
  );
  const listed = findListedMentions(text, knownDiseases);
  const admitted = selectAdmitted(text, [...listed, ...findUnlistedMentions(text, listed)]);

  const detected = new Set(admitted.filter((m) => !m.unlisted).flatMap((m) => m.names));
  const described = [...recordedDiseases, ...detected];
  for (const word of admitted.filter((m) => m.unlisted).flatMap((m) => m.names)) {
    const core = word.replace(DESCRIPTIVE_PREFIX, '');
    if (!described.some((name) => name.includes(core))) detected.add(word);
  }
  return Array.from(detected);
}

/**
 * 合并本地确定性抽取与远端大模型抽取的疾病列表：
 * 1) 严格过滤误塞入的「吸烟/饮酒」等生活习惯词，防止误触发 R676–678 拒保；
 * 2) 统一同义词与大类归类（如“肺癌”与“除甲癌外的恶性肿瘤”），避免同一疾病重复记两项；
 * 3) 若规则库显式配置了具体病名规则，则以具体病名为准。
 */
export function mergeExtractedDiseases(
  localDiseases: string[] | undefined,
  remoteDiseases: unknown,
  rules: RuleRecord[] = []
): string[] {
  const activeRuleDiseases = new Set(collectRuleDiseaseNames(rules));
  const merged = new Set<string>();

  const pushTerm = (raw: string) => {
    const cleaned = raw.trim();
    if (!cleaned || isLifestyleDiseaseTerm(cleaned)) return;

    const normalized = normalizeDiseaseName(cleaned);
    if (!normalized || isLifestyleDiseaseTerm(normalized)) return;

    if (activeRuleDiseases.has(cleaned)) {
      merged.add(cleaned);
      return;
    }
    if (activeRuleDiseases.has(normalized)) {
      merged.add(normalized);
      return;
    }

    const aliasTargets = SPOKEN_ALIASES[cleaned] ?? SPOKEN_ALIASES[normalized];
    if (aliasTargets) {
      for (const target of aliasTargets) {
        if (target && !isLifestyleDiseaseTerm(target)) merged.add(target);
      }
      return;
    }

    merged.add(normalized);
  };

  for (const item of localDiseases || []) {
    if (typeof item === 'string') pushTerm(item);
  }
  if (Array.isArray(remoteDiseases)) {
    for (const item of remoteDiseases) {
      if (typeof item === 'string') pushTerm(item);
    }
  }

  return Array.from(merged);
}
