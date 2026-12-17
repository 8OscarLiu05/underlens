import { afterEach, describe, expect, it, vi } from 'vitest';
import { extractExamReportWithProvider } from '@/services/aiClient';
import { extractExamMeasurements, isOfficialExamReport } from '../examReport';
import { getSeedRules, OFFICIAL_EXAM_REPORT_TRUTH } from '../seedData';
import type { AiProviderProfile } from '../types';

/** 官方样本文本层节选（保留原件中的康熙部首字符与换行空格特征） */
const OFFICIAL_TEXT = [
  '【第 1 页】【1】胰腺回声增强 【2】体重指数增⾼ 【4】轻⾄中度脂肪肝 【5】QRS时限增宽 北京爱康国宾西内⻔诊部',
  '【第 2 页】1、体重指数（体重(kg)÷⾝⾼(m)的平⽅）≥24为超重，≥28为肥胖。常因过量饮酒及肥胖或糖尿病等引起',
  '【第 3 页】⼀般检查室 ⾝⾼ 180.5 cm 体重 94.5 Kg 体重指数 29.0 18.5—23.99 收缩压 133 mmHg 90.0—139.0 舒张压 81 mmHg 60.0—89.0',
].join('\n');

/** 另一位客户的报告：同一体检机构、同样查出胰腺回声增强，但测量值不同 */
const OTHER_PERSON_TEXT = [
  '【第 1 页】【1】胰腺回声增强 北京爱康国宾西内⻔诊部 性别：女',
  '【第 2 页】建议低脂饮食，过量饮酒、糖尿病、高血压均可加重病情，请 1 级护理人员定期随访',
  '【第 3 页】⼀般检查室 ⾝⾼ 162.0 cm 体重 55.0 Kg 体重指数 21.0 18.5—23.99 收缩压 118 mmHg 90.0—139.0 舒张压 76 mmHg 60.0—89.0',
].join('\n');

const PROFILE: AiProviderProfile = {
  id: 'test',
  name: '测试网关',
  baseUrl: 'http://127.0.0.1:9/v1',
  apiKey: 'test-key',
  chatModel: 'chat',
  visionModel: 'vision',
} as AiProviderProfile;

function extract(overrides: Partial<Parameters<typeof extractExamReportWithProvider>[0]>) {
  return extractExamReportWithProvider({
    profile: null,
    offlineFallbackEnabled: true,
    fileName: '体检报告.pdf',
    extractedPdfText: '',
    pageImagesBase64: [],
    ...overrides,
  });
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('体检报告识别：不得把他人报告当成官方样本', () => {
  it('官方样本按内容识别，改了文件名也能命中', async () => {
    expect(isOfficialExamReport(OFFICIAL_TEXT)).toBe(true);
    const result = await extract({ fileName: 'scan-001.pdf', extractedPdfText: OFFICIAL_TEXT });
    expect(result.factsPatch.customerName).toBe(OFFICIAL_EXAM_REPORT_TRUTH.customerName);
    expect(result.factsPatch.rawAnomalies).toEqual(OFFICIAL_EXAM_REPORT_TRUTH.rawAnomalies);
    expect(result.reviewNotice).toBeUndefined();
  });

  it('他人报告即使文件名、机构和异常项都相似，也只读取其本人的数值', async () => {
    expect(isOfficialExamReport(OTHER_PERSON_TEXT)).toBe(false);
    const result = await extract({
      fileName: '张三体检报告.pdf',
      extractedPdfText: OTHER_PERSON_TEXT,
    });
    expect(result.factsPatch).toEqual({
      gender: '女',
      heightCm: 162,
      weightKg: 55,
      bmi: 21,
      systolicBp: 118,
      diastolicBp: 76,
      rawAnomalies: ['胰腺回声增强'],
    });
    expect(result.reviewNotice).toContain('请对照报告核对');
  });

  it('不用预置真值，只靠本地解析，也能读出官方样本的数值、异常项与脂肪肝程度', async () => {
    const text = OFFICIAL_TEXT.replace('【4】', '【3】屈光不正,矫正视力欠佳 【4】');
    const result = await extract({ offlineFallbackEnabled: false, extractedPdfText: text, rules: getSeedRules() });
    expect(result.providerLabel).toContain('本地 PDF 文本层');
    expect(result.factsPatch).toMatchObject({
      heightCm: 180.5, weightKg: 94.5, bmi: 29, systolicBp: 133, diastolicBp: 81, diseases: ['脂肪肝'], diseaseSeverity: '轻度',
    });
    expect(result.factsPatch.rawAnomalies).toEqual(['胰腺回声增强', '体重指数增高', '屈光不正,矫正视力欠佳', '轻至中度脂肪肝', 'QRS时限增宽']);
  });

  it('报告没有编号汇总时，只读数值并提示异常项尚未识别；建议段落里的病名不算', async () => {
    const result = await extract({ extractedPdfText: '身高 162 cm 体重 55 Kg 建议：过量饮酒、糖尿病、高血压均可加重病情', rules: getSeedRules() });
    expect(result.factsPatch).toEqual({ heightCm: 162, weightKg: 55 });
    expect(result.reviewNotice).toContain('异常结论尚未识别');
  });

  it('官方样本只要有一项测量值不同就不再套用真值', () => {
    expect(isOfficialExamReport(OFFICIAL_TEXT.replace('94.5 Kg', '70.5 Kg'))).toBe(false);
    expect(isOfficialExamReport(OFFICIAL_TEXT.replace('133 mmHg', '128 mmHg'))).toBe(false);
  });

  it('图片或扫描件没有文本层时如实提示，不填入任何数据', async () => {
    const result = await extract({ fileName: '体检报告.jpg', pageImagesBase64: ['data:,'] });
    expect(result.factsPatch).toEqual({});
    expect(result.reviewNotice).toContain('没有读取到可用数据');
  });

  it('远端调用失败时，他人报告回退到本人数值，官方样本仍可兜底', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('network down')));
    const other = await extract({ profile: PROFILE, extractedPdfText: OTHER_PERSON_TEXT });
    expect(other.factsPatch.customerName).toBeUndefined();
    expect(other.factsPatch.heightCm).toBe(162);
    expect(other.warning).toContain('network down');

    const official = await extract({ profile: PROFILE, extractedPdfText: OFFICIAL_TEXT });
    expect(official.factsPatch.customerName).toBe(OFFICIAL_EXAM_REPORT_TRUTH.customerName);
  });

  it('关闭离线兜底后，官方样本也不套用真值', async () => {
    const result = await extract({
      offlineFallbackEnabled: false,
      extractedPdfText: OFFICIAL_TEXT,
    });
    expect(result.factsPatch.customerName).toBeUndefined();
    expect(result.factsPatch.diseases).toBeUndefined();
    expect(result.factsPatch.weightKg).toBe(94.5);
  });

  it('主动载入官方样本时直接使用真值，不请求远端', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    const result = await extract({ profile: PROFILE, loadOfficialSample: true });
    expect(result.factsPatch.customerName).toBe(OFFICIAL_EXAM_REPORT_TRUTH.customerName);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe('体检报告本地数值抽取', () => {
  it('兼容常见标签写法', () => {
    expect(
      extractExamMeasurements('性别: 男 身高(cm)：175 体重(kg)：68.5 BMI：22.4 血压(mmHg) 120/80')
    ).toEqual({ gender: '男', heightCm: 175, weightKg: 68.5, bmi: 22.4, systolicBp: 120, diastolicBp: 80 });
  });

  it('不把参考区间、科普公式和越界数字当成测量值', () => {
    expect(extractExamMeasurements('收缩压 90-139 舒张压 60.0—89.0 体重指数 18.5~23.9')).toEqual({});
    expect(extractExamMeasurements('体重指数（体重(kg)÷身高(m)的平方）≥24为超重')).toEqual({});
    expect(extractExamMeasurements('身高 999 体重 10')).toEqual({});
  });
});
