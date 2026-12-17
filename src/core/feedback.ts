/** 客户对一次试算的评价，按案件编号存在设置里；核保员在案件详情里能看到 */
export interface CaseFeedback {
  /** 1 到 5 */
  score: number;
  tags: string[];
  text: string;
  at: string;
}

export const FEEDBACK_KEY = 'case_feedback';
export const SCORE_LABELS = ['很不满意', '不太满意', '一般', '满意', '很满意'] as const;
export const FEEDBACK_TAGS = ['结论说得明白', '提问好懂', '填起来省事', '对比有帮助', '问得太多', '看不懂', '结论和预期不一样'] as const;
export const FEEDBACK_MAX_TEXT = 200;

export function parseFeedback(raw: string | undefined): Record<string, CaseFeedback> {
  try {
    const all = JSON.parse(raw || '{}') as Record<string, Partial<CaseFeedback>>;
    return Object.fromEntries(
      Object.entries(all && typeof all === 'object' && !Array.isArray(all) ? all : {}).flatMap(([caseNo, f]) =>
        f && Number.isInteger(f.score) && f.score! >= 1 && f.score! <= 5
          ? [[caseNo, { score: f.score!, tags: f.tags ?? [], text: f.text ?? '', at: f.at ?? '' }]]
          : []
      )
    );
  } catch {
    return {};
  }
}
