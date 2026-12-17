import { DISEASE_SYNONYMS } from './seedData';

/**
 * 口语与语音转写文字的预处理：中文数字、家人病史、对已登记疾病的否认。
 * 本地抽取与大模型抽取共用，因为大模型返回前也会并入本地抽取的结果。
 */

const DIGITS = '零一二三四五六七八九';
const digitOf = (c: string) => (c === '两' ? 2 : c === '〇' ? 0 : DIGITS.indexOf(c));

/** “一百六十五”→165，“一百五”→150，“一百零五”→105，“五十八”→58，“十二”→12 */
export function parseChineseNumber(raw: string): number | null {
  const m = /^(?:([一二两三四五六七八九])百)?(?:(零|〇)?([一二两三四五六七八九])?(十)?([一二三四五六七八九])?)$/.exec(raw);
  if (!m) return null;
  const [, hundreds, zero, a, ten, b] = m;
  let n = hundreds ? digitOf(hundreds) * 100 : 0;
  if (ten) n += (a ? digitOf(a) : 1) * 10 + (b ? digitOf(b) : 0);
  else if (b) return null;
  else if (a) n += hundreds && !zero ? digitOf(a) * 10 : digitOf(a);
  return n;
}

const UNIT = '(?=\\s*(?:周?岁|年|个月|毫米|厘米|公斤|斤|mm|cm|kg))';
/** 含“十”“百”的数字；“十二指肠”“十字韧带”“十分”“百日咳”不是数量 */
const COMPOUND = /(?:[一二两三四五六七八九]百(?:[零〇]?[一二两三四五六七八九]十?[一二三四五六七八九]?|十[一二三四五六七八九]?)?|[一二两三四五六七八九]十[一二三四五六七八九]?|十[一二三四五六七八九])(?!指肠)/g;

export function normalizeSpokenText(text: string): string {
  return text
    .replace(/十有([一二三四五六七八九])/g, '十$1')
    .replace(COMPOUND, (hit) => String(parseChineseNumber(hit) ?? hit))
    .replace(new RegExp(`(?<![\\d一二两三四五六七八九十百第])([一二两三四五六七八九十])${UNIT}`, 'g'), (hit) =>
      hit === '十' ? '10' : String(digitOf(hit))
    )
    .replace(/([\d一二三四五六七八九]+)点([一二三四五六七八九\d])(?!钟|半|多)/g, (hit, a: string, b: string) => {
      const left = /^\d+$/.test(a) ? a : parseChineseNumber(a);
      return left === null ? hit : `${left}.${/\d/.test(b) ? b : digitOf(b)}`;
    })
    .replace(/(血压|血糖|血脂|尿酸)(?:也|都|有点|有些|稍微|比较|一直)+(偏?高)/g, '$1$2');
}

const FEMALE = '妈妈?|母亲|婆婆|岳母|奶奶|姥姥|外婆|老婆|妻子|媳妇|爱人|女儿|闺女|姐姐?|妹妹?';
const MALE = '爸爸?|父亲|公公|岳父|爷爷|姥爷|外公|老公|丈夫|儿子|哥哥?|弟弟?';
const RELATIVE = `${FEMALE}|${MALE}`;
const ANYONE_ELSE = `${RELATIVE}|同事|朋友|同学|邻居|亲戚|室友`;

/** 替家人投保时，被保人是谁：“给我老公买”“我妈今年 63” */
export function findInsuredRelative(text: string): { word: string; gender?: '男' | '女' } | null {
  const m =
    new RegExp(`(?:给|替|帮|被保人是|被保险人是)(?:我|俺)?(?:的)?(${RELATIVE})`).exec(text) ||
    new RegExp(`^(?:我|俺)(${RELATIVE})(?:今年|现在|，|,|\\s)*(?=\\d|今年|想|要|准备)`).exec(text);
  if (!m) return null;
  const word = m[1];
  if (word === '爱人') return { word };
  return { word, gender: new RegExp(`^(?:${FEMALE})$`).test(word) ? '女' : '男' };
}

/** 识别疾病前先去掉不属于本人确诊情况的说法：“还没确诊糖尿病”，以及家人病史 */
export function keepOwnHistory(text: string): string {
  return stripFamilyHistory(text.replace(/(?:还没|没有?|尚未|未)(?:被)?确诊(?:过|为|是)?[^，,。；;]*/g, ''));
}

/**
 * “我爸有糖尿病，我自己没有”“我同事有甲亢，我没病”说的是别人，去掉那一句再识别疾病。
 * 只有话里同时说明了本人情况时才这样处理；否则可能是替家人投保，照常登记，由客户在确认卡片上核对。
 */
export function stripFamilyHistory(text: string): string {
  const insured = findInsuredRelative(text);
  const aboutSelf = /(?:我自己|我本人|本人|我)(?:(?:身体|从来|并|倒|都|是)?(?:没|无|很?健康|很好|不错|挺好)|(?:的)?(?:血压|血糖|身体|自己)[^，,。；;]{0,4}正常)/;
  if (!aboutSelf.test(text)) return text;
  const relative = new RegExp(`(?:我|俺)?(?:的)?(?:${ANYONE_ELSE})`);
  return text
    .split(/(?<=[，,。；;！!？?])/)
    .filter((clause) => !relative.test(clause) || (insured !== null && clause.includes(insured.word)))
    .join('');
}

function escapeRegExp(raw: string): string {
  return raw.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** 客户否认或更正了哪些已登记的疾病：“不是糖尿病”“脂肪肝是误诊”“冠心病是我爸的” */
export function findRetractedDiseases(text: string, recorded: string[]): string[] {
  return recorded.filter((name) => {
    const terms = [name, ...Object.keys(DISEASE_SYNONYMS).filter((k) => DISEASE_SYNONYMS[k] === name)];
    const any = terms.map(escapeRegExp).join('|');
    return (
      new RegExp(`(?:没有|没得过?|没患|不是|并非|无)(?:得过?|患有?|什么)?(?:${any})(?!\\s*的?(?:\\d|[一二三]级|分级|并发症|家族史|药|引起))`).test(text) ||
      new RegExp(`(?:${any})[^，,。；;]{0,4}(?:误诊|说错|搞错|弄错|记错|打错|排除了|没有了)`).test(text) ||
      new RegExp(`(?:${any})(?:病史)?是(?:我|俺)?(?:的)?(?:${ANYONE_ELSE})(?:的|得的|有)`).test(text)
    );
  });
}
