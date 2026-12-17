import type { AiProviderProfile, AppSettingsMap } from '@/core/types';
import type { BootstrapData } from '@/services/repository';

/**
 * 测试包的本机配置（只用于浏览器版）。
 * 测试包的启动程序读取同一文件夹里的密钥文本文件，通过只对本机开放的 /local-config.json 提供给页面；
 * 密钥不写进源码、不打进构建产物。开发环境与桌面版没有这个地址，读不到就跳过。
 */
export interface LocalConfig {
  /** 配置版本：模型名等有变化时递增，页面据此重新套用 */
  version: string;
  baseUrl: string;
  chatModel: string;
  visionModel: string;
  asrModel: string;
  apiKey: string;
}

export const LOCAL_CONFIG_SETTING_KEY = 'local_config_version';
const PROVIDER_ID = 'preset-qwen-vl';

export function parseLocalConfig(raw: unknown): LocalConfig | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  const text = (key: string) => (typeof r[key] === 'string' ? (r[key] as string).trim() : '');
  if (!text('version') || !/^https:\/\//.test(text('baseUrl')) || !text('chatModel')) return null;
  return {
    version: text('version'),
    baseUrl: text('baseUrl'),
    chatModel: text('chatModel'),
    visionModel: text('visionModel'),
    asrModel: text('asrModel'),
    apiKey: text('apiKey'),
  };
}

/** 算出要写入的模型配置与设置；已经套用过、密钥也没变则返回 null */
export function planLocalConfig(
  config: LocalConfig,
  boot: Pick<BootstrapData, 'providers' | 'settings'>
): { provider: AiProviderProfile; settingsPatch: Partial<AppSettingsMap> } | null {
  const current = boot.providers.find((p) => p.id === PROVIDER_ID);
  const sameVersion = boot.settings[LOCAL_CONFIG_SETTING_KEY] === config.version;
  const sameKey = !config.apiKey || current?.apiKey === config.apiKey;
  if (current && sameVersion && sameKey) return null;
  return {
    provider: {
      id: PROVIDER_ID,
      name: '阿里云百炼 / 通义千问',
      vendor: 'DashScope',
      baseUrl: config.baseUrl,
      apiKey: config.apiKey || current?.apiKey || '',
      chatModel: config.chatModel,
      visionModel: config.visionModel,
      temperature: 0.2,
      // 千问默认会先“思考”，长提问容易超时，测试包里固定关闭
      reasoningEffort: 'none',
      timeoutSecs: 60,
      extraHeaders: {},
      notes: '测试包自动载入，密钥来自本机文件。',
      updatedAt: '',
    },
    settingsPatch: {
      active_chat_provider_id: PROVIDER_ID,
      active_vision_provider_id: PROVIDER_ID,
      asr_model: config.asrModel,
      [LOCAL_CONFIG_SETTING_KEY]: config.version,
    },
  };
}

export async function fetchLocalConfig(): Promise<LocalConfig | null> {
  try {
    const resp = await fetch('/local-config.json', { cache: 'no-store' });
    if (!resp.ok || !resp.headers.get('content-type')?.includes('json')) return null;
    return parseLocalConfig(await resp.json());
  } catch {
    return null;
  }
}
