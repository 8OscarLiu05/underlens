import { describe, expect, it } from 'vitest';
import { hintForQuestion, lineForConclusion, PAT_LINES } from '../companionLines';
import { OCCUPATION_SLOT } from '../stateMachine';
import type { ConclusionType } from '../types';

describe('小伙伴说的话', () => {
  it('追问到专业指标时给出去哪找的提示，普通问题不打扰', () => {
    for (const q of ['收缩压、舒张压', 'TI-RADS分级、结节最大径', '空腹血糖', '乙肝状态', '肝功能正常', OCCUPATION_SLOT]) {
      expect(hintForQuestion(q), q).toBeTruthy();
    }
    expect(hintForQuestion('年龄、性别')).toBeNull();
  });

  it('每种结论都有话说，而且不许诺能赔、能保上', () => {
    const all: ConclusionType[] = ['标准体承保', '加费承保', '除外责任', '延期承保', '拒保', '转人工'];
    const lines = [...all.map((c) => lineForConclusion(c, c === '转人工')), ...PAT_LINES];
    for (const l of lines) {
      expect(l.length).toBeGreaterThan(5);
      expect(l).not.toMatch(/一定|保证|肯定能/);
    }
  });
});
