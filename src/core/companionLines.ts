import type { ConclusionType } from './types';

/** 小伙伴的状态：决定表情和动作 */
export type CompanionMood = 'idle' | 'listening' | 'thinking' | 'happy' | 'caring';

/** 追问里的专业词：是什么、去哪张单子上找。只帮客户读懂题目，不解读病情，也不暗示怎么答更有利 */
const TERM_HINTS: Array<{ test: RegExp; text: string }> = [
  { test: /收缩压|舒张压|血压值/, text: '血压单上大的数是收缩压，也叫高压；小的数是舒张压，也叫低压。直接写“135/85”就行。' },
  { test: /TI-RADS/i, text: 'TI-RADS 写在甲状腺 B 超单的结论里，从 1 到 6，比如“TI-RADS 3 类”。' },
  { test: /最大径|直径/, text: '看检查单上结节的尺寸，取最大的那个数。比如 8×5 毫米，就写 8 毫米。' },
  { test: /空腹血糖/, text: '化验单上写着“葡萄糖”或 GLU，要看空腹抽血的那一次。' },
  { test: /乙肝状态/, text: '看“乙肝五项”化验单：第 1、3、5 项阳性是大三阳，第 1、4、5 项阳性是小三阳。' },
  { test: /肝功能/, text: '看化验单上的 ALT 和 AST，旁边有没有标“↑”。拿不准就说不清楚。' },
  { test: /血尿酸/, text: '化验单上写着“尿酸”或 UA，看最近一次的数。' },
  { test: /并发症/, text: '并发症是这个病引起的其他问题，比如高血压影响到心、脑、肾。不确定就说不清楚。' },
  { test: /病情程度|轻度/, text: '看诊断书或检查单上写的是轻度、中度还是重度。' },
  { test: /职业/, text: '说平时做什么就行，比如“小学老师”。属于几类由系统换算。' },
  { test: /身高|体重/, text: '体重说斤或公斤都行，带上单位就不会弄错。' },
];

export function hintForQuestion(question: string): string | null {
  return TERM_HINTS.find((t) => t.test.test(question))?.text ?? null;
}

/** 结论出来后说的第一句：不夸大好消息，坏消息先安慰，再指一条路 */
export function lineForConclusion(conclusion: ConclusionType, needsReview: boolean): string {
  if (conclusion === '标准体承保') return '没有附加条件，挺好的。正式投保时照实告知就行。';
  if (conclusion === '加费承保') return '能保，只是保费高一些。往下翻，可以和别的产品比一比。';
  if (conclusion === '除外责任') return '能保，只有相关的部分不赔，其他照常。往下翻，可以和别的产品比一比。';
  if (conclusion === '延期承保') return '不是拒绝，是建议过段时间再来。先把复查资料留好。';
  if (conclusion === '拒保') return '别灰心，这只是这一款的规则。往下翻，看看别的产品怎么说。';
  return needsReview ? '这次要请核保员看一眼。等的时候，可以先看看类似情况怎么判。' : '需要核保员看一眼。';
}

export function lineForProgress(known: number, total: number): string {
  if (known === 0) return '慢慢说，想到哪说到哪，我都记着。';
  if (known >= total) return '基本情况齐了，再核对一遍就好。';
  return `记下 ${known} 项了，还差 ${total - known} 项。`;
}

/** 点一下时说的话，轮着来 */
export const PAT_LINES = [
  '我在呢。不着急，慢慢填。',
  '填错了也没关系，随时能改。',
  '哪个词看不懂，就点卡片上的“是什么”。',
  '照实说就好。瞒着不说，以后理赔会有麻烦。',
];
