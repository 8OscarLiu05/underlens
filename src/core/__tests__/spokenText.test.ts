import { describe, expect, it } from 'vitest';
import { normalizeSpokenText, parseChineseNumber } from '../spokenText';
import { createInitialFacts, extractFactsFromUserText, mergeCustomerFacts } from '../stateMachine';
import type { CustomerFacts } from '../types';

function talk(...turns: string[]): CustomerFacts {
  return turns.reduce((f, t) => mergeCustomerFacts(f, extractFactsFromUserText(t, f)), createInitialFacts());
}

describe('中文数字', () => {
  it.each([['一百六十五', 165], ['一百五', 150], ['一百零五', 105], ['五十八', 58], ['十二', 12], ['二十', 20], ['一百', 100]])('%s → %i', (raw, n) => {
    expect(parseChineseNumber(raw)).toBe(n);
  });
  it('不误伤含数字的医学名词', () => {
    expect(normalizeSpokenText('十二指肠溃疡，十字韧带损伤，乙肝小三阳，百日咳，十分健康')).toBe('十二指肠溃疡，十字韧带损伤，乙肝小三阳，百日咳，十分健康');
    expect(talk('我有十二指肠溃疡').diseases.join()).toContain('十二指肠');
  });
});

describe('客户更正信息', () => {
  it('否认或更正已登记的疾病时撤掉，追问回答一并清除', () => {
    expect(talk('有糖尿病', '不是糖尿病，是高血脂').diseases).toEqual(['高血脂']);
    expect(talk('有高血压和脂肪肝', '脂肪肝是误诊，复查已经没有了').diseases).toEqual(['高血压']);
    const f = mergeCustomerFacts(talk('有肺结节'), { treeAnswers: { 肺结节: ['6–8 毫米'] } });
    expect(mergeCustomerFacts(f, extractFactsFromUserText('说错了，没有肺结节', f)).treeAnswers).toEqual({});
  });
  it('先说错、后更正：病是家人的、其实会喝一点', () => {
    expect(talk('有冠心病', '我搞混了，冠心病是我爸的，我没有').diseases).toEqual([]);
    expect(talk('高血压，是我爸遗传的').diseases).toEqual(['高血压']);
    expect(talk('我不喝酒', '其实逢年过节会喝一点').drinking).toBe('是');
    expect(talk('我不喝酒', '平时会喝一点中药').drinking).toBe('否');
  });
  it('停药多久不当成确诊多久', () => {
    expect(talk('高血压查出来快六年了，最近半年把药停了')).toMatchObject({ diagnosisYears: 6, onMedication: '否' });
    expect(talk('去年查出高血压，确诊不到1年').diagnosisYears).toBe(0);
  });
  it('“没有高血压并发症”“不是高血压2级”不算否认高血压', () => {
    expect(talk('有高血压', '没有高血压并发症').diseases).toEqual(['高血压']);
    expect(talk('有高血压', '不是高血压2级，是1级').diseases).toEqual(['高血压']);
  });
  it('血压更正后高血压分级跟着重算；客户明说的分级不被覆盖', () => {
    expect(talk('高血压，血压150/90', '重新量了是165/100').diseaseGrade).toBe(2);
    expect(talk('高血压3级', '吃药后血压150/95').diseaseGrade).toBe(3);
  });
  it('身高体重更正后 BMI 跟着重算', () => {
    expect(talk('身高170，体重80公斤', '体重记错了，是78公斤').bmi).toBe(27);
  });
});

describe('不把别的意思当成本人的核保要素', () => {
  it('家人病史、还没确诊的不登记；替家人投保时照常登记', () => {
    expect(talk('我爸爸有糖尿病，我自己没有').diseases).toEqual([]);
    expect(talk('我外公得过肺癌，我自己身体很好').diseases).toEqual([]);
    expect(talk('空腹血糖7.8，还没确诊糖尿病').diseases).toEqual([]);
    expect(talk('给我妈买，我妈有糖尿病').diseases).toEqual(['糖尿病']);
    expect(talk('我同事有甲亢，我自己没病').diseases).toEqual([]);
    expect(talk('我爷爷和我爸都有高血压，我血压一直正常').diseases).toEqual([]);
  });
  it('“医生没开药”说的不是职业，也没有在服药；“我是医生”照常识别', () => {
    const f = talk('中度脂肪肝，医生没开药');
    expect(f.occupationClass).toBeUndefined();
    expect(f.onMedication).toBe('否');
    expect(talk('我是医生，不抽烟').occupationClass).toBe(3);
  });
  it('“TI-RADS 3类”是结节分级，不是 3 类职业', () => {
    const f = talk('甲状腺结节TI-RADS 3类');
    expect(f.tiRadsGrade).toBe(3);
    expect(f.occupationClass).toBeUndefined();
  });
  it('没说单位的体重按常理判断公斤还是斤', () => {
    expect(talk('身高一米八二，体重一百七').weightKg).toBe(85);
    expect(talk('身高175，体重70').weightKg).toBe(70);
    expect(talk('身高一米七五，体重一百四十四斤')).toMatchObject({ heightCm: 175, weightKg: 72 });
  });
});
