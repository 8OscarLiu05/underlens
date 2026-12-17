import { describe, expect, it } from 'vitest';
import { keepDiseasesBackedByReport } from '@/services/aiClient';

const OFFICIAL_ANOMALIES = [
  '胰腺回声增强',
  '体重指数增高',
  '屈光不正,矫正视力欠佳',
  '轻至中度脂肪肝',
  'QRS时限增宽',
];

describe('报告识别的病名防线', () => {
  it('拦下报告里找不到依据的病名（实测 qwen3-vl-plus 凭空列出高血压、甲状腺结节）', () => {
    const { kept, dropped } = keepDiseasesBackedByReport(
      ['脂肪肝', '高血压', '甲状腺结节'],
      OFFICIAL_ANOMALIES
    );
    expect(kept).toEqual(['脂肪肝']);
    expect(dropped).toEqual(['高血压', '甲状腺结节']);
  });

  it('报告原文写了的病名全部保留，包括带轻重前缀与同义说法的', () => {
    const { kept, dropped } = keepDiseasesBackedByReport(
      ['脂肪肝', '屈光不正', '高血压'],
      ['轻至中度脂肪肝', '屈光不正,矫正视力欠佳', '原发性高血压2级']
    );
    expect(kept).toEqual(['脂肪肝', '屈光不正', '高血压']);
    expect(dropped).toEqual([]);
  });

  it('没有任何原文可供核对时不做拦截，交给确认卡片由客户核对', () => {
    const { kept, dropped } = keepDiseasesBackedByReport(['脂肪肝'], ['', '  ']);
    expect(kept).toEqual(['脂肪肝']);
    expect(dropped).toEqual([]);
  });
});
