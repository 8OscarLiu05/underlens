import { describe, expect, it } from 'vitest';
import { createInitialFacts, extractFactsFromUserText, mergeCustomerFacts } from '../stateMachine';
import { getSeedRules } from '../seedData';
import {
  classifyOccupation, describeOccupation, describeOccupationLimit, OCCUPATION_CLASSES, occupationOutcome,
} from '../occupation';

describe('职业类别的大白话说明', () => {
  it('每个示例职业都能换算成它所在的那一类', () => {
    const wrong = OCCUPATION_CLASSES.flatMap((c) =>
      c.examples.filter((e) => classifyOccupation(e)?.level !== c.level).map((e) => `${e}应为${c.level}类`)
    );
    expect(wrong).toEqual([]);
  });

  it('卡片上显示职业名称而不是数字；只知道类别时显示这一类的叫法', () => {
    expect(describeOccupation({ occupationClass: 1, occupationName: '教师' })).toBe('教师');
    expect(describeOccupation({ occupationClass: 4, occupationName: '4类职业' })).toBe('开车、体力活、操作机器');
    expect(describeOccupation({})).toBe('');
  });

  it('对话里说的职业用原话显示；更正职业后名称跟着换', () => {
    const said = (text: string, facts = createInitialFacts()) => mergeCustomerFacts(facts, extractFactsFromUserText(text, facts));
    const first = said('38岁男，公司职员，身高182');
    expect(describeOccupation(first)).toBe('公司职员');
    expect(describeOccupation(said('其实我是出租车司机', first))).toBe('出租车司机');
    expect(describeOccupation(said('我爱人在家，我自己平时在工地上当电焊师傅很多年了'))).toBe('电焊');
    expect(describeOccupation({ occupationClass: 5, occupationName: '教师' })).toBe('危险性较高的工作');
  });

  it('每一类在各险种的结果取自规则库：寿险 5、6 类拒保，1–4 类不受限', () => {
    const rules = getSeedRules();
    expect([1, 2, 3, 4, 5, 6].map((lv) => occupationOutcome(lv, '寿险', rules))).toEqual([null, null, null, null, '拒保', '拒保']);
    expect(occupationOutcome(6, '防癌险', rules)).toBeNull();
  });

  it('产品介绍不再只写几类', () => {
    expect(describeOccupationLimit(4)).toBe('高危职业不可投');
    expect(describeOccupationLimit(6)).toBe('职业不限');
  });
});
