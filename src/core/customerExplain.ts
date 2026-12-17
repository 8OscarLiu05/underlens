import type { MatchedRuleDetail, UnderwritingDecision } from './types';

/**
 * 把核保结论翻译成客户听得懂的话（课件痛点三：客户看不懂“除责”“延期”，容易误解为故意限制）。
 * 只做措辞，不改变结论本身；结论仍 100% 来自规则引擎。
 */
export interface CustomerExplanation {
  /** 一句话：对你意味着什么 */
  meaning: string;
  /** 下一步可以做什么 */
  nextStep: string;
  /** 结论是否还要核保员确认 */
  needsReview: boolean;
  /** 需要核保员确认的原因（已去掉“建议转人工”等套话） */
  reviewReasons: string[];
}

function cleanReasons(reasons: string[]): string[] {
  return reasons
    .map((r) => r.trim().replace(/[。；;]+$/, '').replace(/(?:，|并)?建议转人工(?:核保)?(?:复核)?$/, ''))
    .filter(Boolean);
}

export function explainDecisionForCustomer(decision: UnderwritingDecision): CustomerExplanation {
  const reviewReasons = cleanReasons(decision.transferReasons);
  const needsReview = decision.transferToHuman;
  const exclusions = decision.exclusionPartsList.filter((p) => p && p !== '-');
  const rate = decision.extraRateTotal;

  let meaning: string;
  let nextStep: string;
  switch (decision.finalConclusion) {
    case '拒保':
      meaning = '这款产品暂时不能承保。这只代表这一款产品的规则，不代表其他保险都买不了。';
      nextStep = '可以换个险种再算一次（防癌险、意外险的健康要求通常更宽松），也可以带上详细病历请核保员人工评估。';
      break;
    case '延期承保':
      meaning = `暂时不能投保，建议${decision.deferMonthsMax ? ` ${decision.deferMonthsMax} 个月后` : '病情稳定后'}带上复查资料再申请。延期不是拒绝，这次预核保也不会留下记录。`;
      nextStep = '按下方“正式投保要带什么”准备好复查资料，到时候再算一次。';
      break;
    case '转人工':
      meaning = '系统没法自动给出结论，需要核保员看过您的资料后再判断。';
      nextStep = '人工预核保一般需要 1–3 个工作日。把下方资料清单里的材料准备齐，能更快得到答复。';
      break;
    default: {
      const parts: string[] = [];
      if (decision.finalConclusion === '标准体承保' && exclusions.length === 0 && !rate) {
        if (decision.missingInfoHints.some((h) => h.startsWith('尚缺基础投保要素'))) {
          meaning = '按目前填的信息，可以按正常价格投保。但还有信息没填全，补全后结论可能会变。';
          nextStep = '点“修订要素”把缺的信息补上，再看一次结论。';
          break;
        }
        meaning = '可以按正常价格投保，没有附加条件。';
        nextStep = '确认信息无误后，可以联系销售人员正式投保；正式投保时如实告知即可。';
        break;
      }
      if (rate) parts.push(`保费比标准价格高 ${rate}%`);
      else if (decision.matchedRules.some((r) => r.conclusion === '加费承保')) parts.push('保费会比标准价格略高');
      if (exclusions.length > 0) {
        parts.push(`与「${exclusions.join('、')}」有关的情况不在保障范围内，其他情况照常保障`);
      }
      meaning = `可以投保，但${parts.join('；')}。`;
      nextStep = '这是常见的承保方式，不影响其他疾病和意外的正常理赔。准备好下方资料，正式投保时结论会更快确定。';
    }
  }

  return { meaning, nextStep, needsReview, reviewReasons };
}

/** 给客户看的规则说明：只取结论那一句，出处与口径说明属于内部审核信息，留在核保员报告里 */
export function customerRuleDescription(hit: Pick<MatchedRuleDetail, 'description'>): string {
  const first = hit.description.split('。')[0].trim();
  return first ? `${first}。` : '';
}

/** 规则名里带英文或连字符（如“甲状腺结节-thyroid nodule-医疗”）时，给客户看描述而不是内部规则名 */
export function customerRuleTitle(hit: MatchedRuleDetail): string {
  const technical = /[A-Za-z]/.test(hit.ruleName) || /-/.test(hit.ruleName);
  if (!technical) return hit.ruleName;
  const desc = hit.description.trim();
  if (desc && !/[A-Za-z]/.test(desc) && desc.length <= 40) return desc;
  // TI-RADS、BI-RADS 里的横杠是分级名称的一部分，不是规则名的分隔符
  return hit.ruleName.split(/(?<!TI|BI)-/i)[0].trim() || hit.ruleName;
}
