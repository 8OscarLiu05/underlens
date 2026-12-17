import { afterEach, describe, expect, it, vi } from 'vitest';
import { isLifestyleDiseaseTerm, mergeExtractedDiseases } from '@/core/diseaseMentions';
import { evaluateUnderwriting } from '@/core/engine';
import { getSeedRules } from '@/core/seedData';
import { createInitialFacts, mergeCustomerFacts } from '@/core/stateMachine';
import type { AiProviderProfile, RuleRecord } from '@/core/types';
import {
  buildChatCompletionPayload,
  extractExamReportWithProvider,
  extractSlotsWithProvider,
  fetchProviderModels,
  normalizeModelsUrl,
  parseJsonFromLlmText,
  pingAiProvider,
  stripThinkBlocks,
} from '@/services/aiClient';

const ALL_RULES = getSeedRules();

function makeProfile(overrides: Partial<AiProviderProfile> = {}): AiProviderProfile {
  return {
    id: 'test-provider',
    name: '测试网关',
    vendor: 'Custom',
    baseUrl: 'https://api.example.com/v1',
    apiKey: 'sk-test-key',
    chatModel: 'test-chat-model',
    visionModel: 'test-vision-model',
    temperature: null,
    reasoningEffort: '',
    timeoutSecs: 45,
    extraHeaders: {},
    notes: '',
    updatedAt: '',
    ...overrides,
  };
}

function mockJsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('AI 客户端安全防线、思考模型兼容与模型拉取', () => {
  it('严格拦截远端误塞进 diseases 的吸烟/饮酒词，且不误伤酒精性脂肪肝等真实疾病', () => {
    for (const term of ['吸烟', '抽烟', '饮酒', '喝酒', '吸烟史', '长期吸烟', '偶尔饮酒', '酒精摄入']) {
      expect(isLifestyleDiseaseTerm(term), term).toBe(true);
    }
    for (const real of ['酒精性脂肪肝', '酒精肝', '非酒精性脂肪性肝炎', '烟雾病', '脂肪肝']) {
      expect(isLifestyleDiseaseTerm(real), real).toBe(false);
    }
  });

  it('合并远端与本地疾病时过滤烟酒并去重同义与癌症大类归类', () => {
    expect(
      mergeExtractedDiseases(['除甲癌外的恶性肿瘤'], ['肺癌', '吸烟', '饮酒'], ALL_RULES)
    ).toEqual(['除甲癌外的恶性肿瘤']);

    expect(
      mergeExtractedDiseases([], ['丙型肝炎', '酒精肝', '长期抽烟'], ALL_RULES)
    ).toEqual(['丙肝', '酒精性脂肪肝']);

    const customLungCancer: RuleRecord = {
      ...ALL_RULES[0],
      ruleCode: 'UW-CUSTOM-LUNG',
      conditionExpr: '疾病患有肺癌',
      andClauses: [{ field: '疾病', operator: '患有', value: '肺癌', value_type: 'disease_list' }],
      orClauses: [],
    };
    expect(mergeExtractedDiseases([], ['肺癌'], [...ALL_RULES, customLungCancer])).toEqual(['肺癌']);
  });

  it('stripThinkBlocks 与 parseJsonFromLlmText 剥离思考过程草稿中的干扰大括号', () => {
    const raw =
      '<think>用户提到 35 岁，我先拟一个草稿 {"draft": true}，注意不要下结论</think>\n```json\n{"age": 35, "gender": "男", "diseases": ["脂肪肝"]}\n```';
    expect(stripThinkBlocks(raw)).not.toContain('<think>');
    expect(parseJsonFromLlmText(raw)).toEqual({
      age: 35,
      gender: '男',
      diseases: ['脂肪肝'],
    });
  });

  it('buildChatCompletionPayload 仅在显式配置时透传 temperature 与 reasoning_effort', () => {
    const defaultPayload = buildChatCompletionPayload(
      makeProfile({ temperature: null, reasoningEffort: '' }),
      'o3-mini',
      [{ role: 'user', content: 'hi' }]
    );
    expect('temperature' in defaultPayload).toBe(false);
    expect('reasoning_effort' in defaultPayload).toBe(false);

    const zeroTempPayload = buildChatCompletionPayload(
      makeProfile({ temperature: 0, reasoningEffort: 'low' }),
      'gpt-4o-mini',
      [{ role: 'user', content: 'hi' }]
    );
    expect(zeroTempPayload.temperature).toBe(0);
    expect(zeroTempPayload.reasoning_effort).toBe('low');
  });

  it('远端对话抽槽误返回吸烟/饮酒进入 diseases 时被过滤，健康险不再误触发 UW-CC-661 拒保', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      mockJsonResponse({
        choices: [
          {
            message: {
              content:
                '<think>分析中 {ignored}</think>{"age":30,"gender":"男","occupationClass":1,"heightCm":175,"weightKg":68,"smoking":"是","drinking":"是","diseases":["吸烟","饮酒"]}',
            },
          },
        ],
      })
    );

    const res = await extractSlotsWithProvider({
      profile: makeProfile({ temperature: null, reasoningEffort: 'none' }),
      offlineFallbackEnabled: true,
      userText: '30岁男程序员，175cm 68kg，平时抽烟喝酒，没得过病',
      currentFacts: createInitialFacts(),
      productName: '安心健康保2024',
      rules: ALL_RULES,
    });

    expect(res.usedRemoteAi).toBe(true);
    expect(res.factsPatch.diseases).toBeUndefined();
    const sentBody = JSON.parse(String(fetchMock.mock.calls[0][1]?.body));
    expect('temperature' in sentBody).toBe(false);
    expect(sentBody.reasoning_effort).toBe('none');

    const facts = mergeCustomerFacts(createInitialFacts(), res.factsPatch);
    const decision = evaluateUnderwriting({ productType: '健康险', facts, rules: ALL_RULES });
    expect(decision.finalConclusion).toBe('标准体承保');
  });

  it('远端体检报告解析遵守配置的 temperature（留空不传，填值则按配置传）且过滤烟酒', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      mockJsonResponse({
        choices: [
          {
            message: {
              content: JSON.stringify({
                gender: '男',
                bmi: 24.1,
                diseases: ['吸烟', '脂肪肝'],
              }),
            },
          },
        ],
      })
    );

    const res = await extractExamReportWithProvider({
      profile: makeProfile({ temperature: 0.3, reasoningEffort: 'minimal' }),
      offlineFallbackEnabled: false,
      fileName: 'report.pdf',
      extractedPdfText: '体检报告 身高 175cm 体重 74kg BMI 24.1 脂肪肝',
      pageImagesBase64: [],
      rules: ALL_RULES,
    });

    const sentBody = JSON.parse(String(fetchMock.mock.calls[0][1]?.body));
    expect(sentBody.temperature).toBe(0.3);
    expect(sentBody.reasoning_effort).toBe('minimal');
    expect(res.factsPatch.diseases).toEqual(['脂肪肝']);
  });

  it('fetchProviderModels 正确拼接 /models 并解析去重排序模型列表', async () => {
    expect(normalizeModelsUrl('https://api.deepseek.com/v1/')).toBe(
      'https://api.deepseek.com/v1/models'
    );
    expect(normalizeModelsUrl('https://proxy.example.com/v1/chat/completions')).toBe(
      'https://proxy.example.com/v1/models'
    );

    const fetchMock = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      mockJsonResponse({
        data: [
          { id: 'qwen-vl-max', owned_by: 'aliyun' },
          { id: 'deepseek-chat', owned_by: 'deepseek' },
          { id: 'deepseek-chat', owned_by: 'deepseek' },
        ],
      })
    );

    const res = await fetchProviderModels(
      makeProfile({ baseUrl: 'https://proxy.example.com/v1/chat/completions' })
    );
    expect(fetchMock.mock.calls[0][0]).toBe('https://proxy.example.com/v1/models');
    expect(res.ok).toBe(true);
    expect(res.models).toEqual([
      { id: 'deepseek-chat', ownedBy: 'deepseek' },
      { id: 'qwen-vl-max', ownedBy: 'aliyun' },
    ]);
  });

  it('pingAiProvider 不再硬编码 temperature=0 或 max_tokens=4，兼容推理模型', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      mockJsonResponse({ choices: [{ message: { content: 'OK' } }] })
    );

    const res = await pingAiProvider(
      makeProfile({ apiKey: 'Bearer cc_api_123', chatModel: 'o3-mini', reasoningEffort: 'low' })
    );
    expect(res.ok).toBe(true);
    const reqInit = fetchMock.mock.calls[0][1];
    expect((reqInit?.headers as Record<string, string>).Authorization).toBe('Bearer cc_api_123');
    const sentBody = JSON.parse(String(reqInit?.body));
    expect(sentBody.model).toBe('o3-mini');
    expect('temperature' in sentBody).toBe(false);
    expect('max_tokens' in sentBody).toBe(false);
    expect(sentBody.reasoning_effort).toBe('low');
  });

  it('真机回归（图1）：体检报告返回「肥胖」与「轻至中度脂肪肝」时，精准命中 BMI 加费+脂肪肝除外且不误报肥胖/脂肪肝为未收录', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      mockJsonResponse({
        choices: [
          {
            message: {
              content: JSON.stringify({
                customerName: '李某某',
                gender: '男',
                heightCm: 180.5,
                weightKg: 94.5,
                bmi: 29.0,
                systolicBp: 133,
                diastolicBp: 81,
                diseases: ['肥胖', '轻至中度脂肪肝'],
                rawAnomalies: [
                  '胰腺回声增强',
                  '体重指数增高',
                  '屈光不正,矫正视力欠佳',
                  '轻至中度脂肪肝',
                  'QRS时限增宽',
                ],
              }),
            },
          },
        ],
      })
    );

    const res = await extractExamReportWithProvider({
      profile: makeProfile(),
      offlineFallbackEnabled: false,
      fileName: '体检报告.pdf',
      extractedPdfText: '爱康国宾 轻至中度脂肪肝 BMI 29.0',
      pageImagesBase64: [],
      rules: ALL_RULES,
    });

    const facts = mergeCustomerFacts(createInitialFacts(), {
      ...res.factsPatch,
      age: 35,
      occupationClass: 2,
      smoking: '否',
      drinking: '否',
    });
    const decision = evaluateUnderwriting({ productType: '健康险', facts, rules: ALL_RULES });
    expect(decision.finalConclusion).toBe('除外责任');
    expect(decision.extraRateTotal).toBe(15);
    expect(decision.exclusionPartsText).toContain('脂肪肝');
    expect(decision.matchedRules.map((r) => r.ruleCode)).toContain('UW-CC-007');
    expect(decision.matchedRules.map((r) => r.ruleCode)).toContain('UW-CC-010');
    expect(decision.unmatchedAnomalies).not.toContain('肥胖');
    expect(decision.unmatchedAnomalies).not.toContain('轻至中度脂肪肝');
    expect(decision.unmatchedAnomalies).toContain('胰腺回声增强');
    expect(decision.unmatchedAnomalies).toContain('QRS时限增宽');
  });

  it('真机回归（图3）：意外险怀孕命中「意外险孕妇妊娠除外规则」后，不再把「妊娠」报为未收录异常或触发转人工', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      mockJsonResponse({
        choices: [
          {
            message: {
              content: JSON.stringify({
                age: 28,
                gender: '女',
                occupationClass: 1,
                heightCm: 165,
                weightKg: 55,
                smoking: '否',
                drinking: '否',
                isPregnant: '是',
                pregnancyComplications: '否',
              }),
            },
          },
        ],
      })
    );

    const res = await extractSlotsWithProvider({
      profile: makeProfile(),
      offlineFallbackEnabled: false,
      userText: '28岁女，1类职业，165cm 55kg，不吸烟不饮酒，目前怀孕3个月，无孕期并发症',
      currentFacts: createInitialFacts(),
      productName: '出行意外保综合计划',
      rules: ALL_RULES,
    });

    const facts = mergeCustomerFacts(createInitialFacts(), res.factsPatch);
    const decision = evaluateUnderwriting({ productType: '意外险', facts, rules: ALL_RULES });
    expect(decision.finalConclusion).toBe('除外责任');
    expect(decision.exclusionPartsText).toContain('妊娠期并发症');
    expect(decision.unmatchedAnomalies).toEqual([]);
    expect(decision.transferToHuman).toBe(false);
  });

  it('中度脂肪肝超出轻度自动除外档位时触发转人工复核，不静默漏判成标准体', () => {
    const facts = mergeCustomerFacts(createInitialFacts(), {
      age: 32,
      gender: '男',
      occupationClass: 1,
      heightCm: 175,
      weightKg: 68,
      smoking: '否',
      drinking: '否',
      diseases: ['脂肪肝'],
      diseaseSeverity: '中度',
    });
    const decision = evaluateUnderwriting({ productType: '健康险', facts, rules: ALL_RULES });
    expect(decision.transferToHuman).toBe(true);
    expect(decision.transferReasons.some((r) => r.includes('脂肪肝'))).toBe(true);
  });

  async function talkToModel(reply: unknown, userText: string, currentFacts = createInitialFacts()) {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(mockJsonResponse({ choices: [{ message: { content: JSON.stringify(reply) } }] }));
    const result = await extractSlotsWithProvider({
      profile: makeProfile(), offlineFallbackEnabled: true, userText, currentFacts, productName: '定期寿险家庭版', rules: ALL_RULES,
    });
    return { result, facts: mergeCustomerFacts(currentFacts, result.factsPatch) };
  }

  it('大模型把没提到的字段写成 null、空串或越界数值时，不冲掉已采集的信息', async () => {
    const before = mergeCustomerFacts(createInitialFacts(), { age: 38, gender: '男', heightCm: 182, weightKg: 93, smoking: '否' });
    const { facts } = await talkToModel({ age: null, gender: '', heightCm: 1820, weightKg: '未知', smoking: null, systolicBp: '160mmHg', diastolicBp: 100 }, '血压160/100', before);
    expect(facts).toMatchObject({ age: 38, gender: '男', heightCm: 182, weightKg: 93, smoking: '否', systolicBp: 160, diastolicBp: 100 });
  });

  it('大模型多写的核保结论等字段不会进入案件', async () => {
    const { facts } = await talkToModel({ age: 38, finalConclusion: '标准体承保', extraRate: 0, conclusion: '可以承保' }, '我38岁');
    expect(facts.age).toBe(38);
    expect(JSON.stringify(facts)).not.toContain('承保');
  });

  it('大模型识别出的更正能撤掉已登记疾病；同一轮又列为患有的不撤', async () => {
    const before = mergeCustomerFacts(createInitialFacts(), { diseases: ['糖尿病', '高血压'] });
    const { facts } = await talkToModel({ diseases: ['高血脂'], removedDiseases: ['糖尿病'] }, '糖尿病那个我讲错啦，其实是高血脂', before);
    expect(facts.diseases).toEqual(['高血压', '高血脂']);
    const kept = await talkToModel({ diseases: ['高血压'], removedDiseases: ['高血压'] }, '高血压还在吃药', before);
    expect(kept.facts.diseases).toContain('高血压');
  });
});
