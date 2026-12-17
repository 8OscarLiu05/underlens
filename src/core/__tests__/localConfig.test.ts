import { describe, expect, it } from 'vitest';
import { LOCAL_CONFIG_SETTING_KEY, parseLocalConfig, planLocalConfig } from '@/services/localConfig';
import { SEED_PROVIDERS } from '../seedData';
import type { AppSettingsMap } from '../types';

const RAW = {
  version: 't1',
  baseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1',
  chatModel: 'chat-x',
  visionModel: 'vision-x',
  asrModel: 'asr-x',
  apiKey: ' test-key-a ',
};
const SETTINGS = {
  offline_fallback_enabled: 'true',
  active_chat_provider_id: 'preset-deepseek',
  active_vision_provider_id: 'preset-qwen-vl',
  sales_card_json: '{}',
} as AppSettingsMap;

describe('测试包本机配置', () => {
  it('格式不对或接口不是 https 时忽略', () => {
    expect(parseLocalConfig('<!doctype html>')).toBeNull();
    expect(parseLocalConfig({ ...RAW, baseUrl: 'http://example.test' })).toBeNull();
    expect(parseLocalConfig(RAW)?.apiKey).toBe('test-key-a');
  });

  it('第一次打开时写入模型与密钥，并设为对话和看报告都在用', () => {
    const plan = planLocalConfig(parseLocalConfig(RAW)!, { providers: SEED_PROVIDERS, settings: SETTINGS })!;
    expect(plan.provider).toMatchObject({ id: 'preset-qwen-vl', apiKey: 'test-key-a', chatModel: 'chat-x', reasoningEffort: 'none' });
    expect(plan.settingsPatch.active_chat_provider_id).toBe('preset-qwen-vl');
    expect(plan.settingsPatch.active_vision_provider_id).toBe('preset-qwen-vl');
  });

  it('套用过之后不重复写；换了密钥会更新；文件里没填密钥时不清掉已有的', () => {
    const applied = planLocalConfig(parseLocalConfig(RAW)!, { providers: SEED_PROVIDERS, settings: SETTINGS })!;
    const boot = {
      providers: [applied.provider],
      settings: { ...SETTINGS, [LOCAL_CONFIG_SETTING_KEY]: 't1' } as AppSettingsMap,
    };
    expect(planLocalConfig(parseLocalConfig(RAW)!, boot)).toBeNull();
    expect(planLocalConfig(parseLocalConfig({ ...RAW, apiKey: 'test-key-b' })!, boot)?.provider.apiKey).toBe('test-key-b');
    expect(planLocalConfig(parseLocalConfig({ ...RAW, apiKey: '' })!, boot)).toBeNull();
    expect(planLocalConfig(parseLocalConfig({ ...RAW, version: 't2', apiKey: '' })!, boot)?.provider.apiKey).toBe('test-key-a');
  });
});
