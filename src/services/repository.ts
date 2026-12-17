import { invoke } from '@tauri-apps/api/core';
import { packAudit, unpackAudit } from '@/core/caseAudit';
import { formatLocalDateTime } from '@/core/localTime';
import {
  getSeedRules,
  SEED_DISEASE_TREES,
  SEED_PRODUCTS,
  SEED_PROVIDERS,
} from '@/core/seedData';
import type {
  AiProviderProfile,
  AppSettingsMap,
  CaseReviewUpdate,
  DiseaseTreeRecord,
  MessageRecord,
  ProductRecord,
  RuleRecord,
  SessionRecord,
  UnderwritingCaseRecord,
} from '@/core/types';

export interface BootstrapData {
  mode: 'tauri-sqlite' | 'web-local';
  products: ProductRecord[];
  rules: RuleRecord[];
  diseaseTrees: DiseaseTreeRecord[];
  providers: AiProviderProfile[];
  settings: AppSettingsMap;
  cases: UnderwritingCaseRecord[];
}

export function isTauriRuntime(): boolean {
  return (
    typeof window !== 'undefined' &&
    ('__TAURI_INTERNALS__' in window || '__TAURI__' in window)
  );
}

const LS_KEYS = {
  products: 'underlens_v1_products',
  rules: 'underlens_v1_rules',
  providers: 'underlens_v1_providers',
  settings: 'underlens_v1_settings',
  sessions: 'underlens_v1_sessions',
  messages: 'underlens_v1_messages',
  cases: 'underlens_v1_cases',
} as const;

const DEFAULT_SETTINGS: AppSettingsMap = {
  offline_fallback_enabled: 'true',
  active_chat_provider_id: 'preset-deepseek',
  active_vision_provider_id: 'preset-qwen-vl',
  sales_card_json: JSON.stringify({
    name: '林顾问',
    title: '资深保险规划师',
    company: '瑞泰人寿保险有限公司',
    phone: '138-0013-8000',
    wechat: 'UnderLens_Advisor',
    slogan: '专业核保前移，让每一份保障心中有数',
  }),
};

function readLocal<T>(key: string, fallback: () => T): T {
  try {
    const raw = window.localStorage.getItem(key);
    if (raw) return JSON.parse(raw) as T;
  } catch {
    // 忽略损坏缓存，回退默认值
  }
  const init = fallback();
  try {
    window.localStorage.setItem(key, JSON.stringify(init));
  } catch {
    // 忽略配额异常
  }
  return init;
}

function writeLocal<T>(key: string, val: T): void {
  try {
    window.localStorage.setItem(key, JSON.stringify(val));
  } catch {
    // 忽略浏览器隐身模式写入限制
  }
}

function normalizeProviderProfile(p: AiProviderProfile): AiProviderProfile {
  return {
    ...p,
    temperature: p.temperature === undefined ? null : p.temperature,
    reasoningEffort: p.reasoningEffort ?? '',
    extraHeaders: p.extraHeaders || {},
  };
}

export const repository = {
  async bootstrap(): Promise<BootstrapData> {
    if (isTauriRuntime()) {
      const payload = await invoke<{
        products: ProductRecord[];
        rules: RuleRecord[];
        diseaseTrees: DiseaseTreeRecord[];
        providers: AiProviderProfile[];
        settings: AppSettingsMap;
        cases: UnderwritingCaseRecord[];
      }>('db_bootstrap');
      return {
        mode: 'tauri-sqlite',
        products: payload.products,
        rules: payload.rules,
        diseaseTrees: payload.diseaseTrees,
        providers: payload.providers.map(normalizeProviderProfile),
        settings: { ...DEFAULT_SETTINGS, ...payload.settings },
        cases: payload.cases.map(unpackAudit),
      };
    }

    return {
      mode: 'web-local',
      products: readLocal(LS_KEYS.products, () => SEED_PRODUCTS),
      rules: readLocal(LS_KEYS.rules, () => getSeedRules()),
      diseaseTrees: SEED_DISEASE_TREES,
      providers: readLocal(LS_KEYS.providers, () => SEED_PROVIDERS).map(normalizeProviderProfile),
      settings: readLocal(LS_KEYS.settings, () => DEFAULT_SETTINGS),
      cases: readLocal(LS_KEYS.cases, () => [] as UnderwritingCaseRecord[]),
    };
  },

  // --- 产品目录 ---
  async upsertProduct(product: ProductRecord): Promise<ProductRecord> {
    if (isTauriRuntime()) {
      return invoke<ProductRecord>('upsert_product', { product });
    }
    const list = readLocal(LS_KEYS.products, () => SEED_PRODUCTS);
    const updated = { ...product, updatedAt: formatLocalDateTime() };
    const idx = list.findIndex((p) => p.id === product.id);
    if (idx >= 0) list[idx] = updated;
    else list.push(updated);
    writeLocal(LS_KEYS.products, list);
    return updated;
  },

  async deleteProduct(id: string): Promise<void> {
    if (isTauriRuntime()) {
      await invoke('delete_product', { id });
      return;
    }
    const list = readLocal(LS_KEYS.products, () => SEED_PRODUCTS).filter((p) => p.id !== id);
    writeLocal(LS_KEYS.products, list);
  },

  // --- 核保规则库 ---
  async upsertRule(rule: RuleRecord): Promise<RuleRecord> {
    if (isTauriRuntime()) {
      return invoke<RuleRecord>('upsert_rule', { rule });
    }
    const list = readLocal(LS_KEYS.rules, () => getSeedRules());
    const updated = { ...rule, updatedAt: formatLocalDateTime() };
    const idx = list.findIndex((r) => r.ruleCode === rule.ruleCode);
    if (idx >= 0) list[idx] = updated;
    else list.unshift(updated);
    writeLocal(LS_KEYS.rules, list);
    return updated;
  },

  async toggleRule(ruleCode: string, enabled: boolean): Promise<void> {
    if (isTauriRuntime()) {
      await invoke('toggle_rule', { ruleCode, enabled });
      return;
    }
    const list = readLocal(LS_KEYS.rules, () => getSeedRules()).map((r) =>
      r.ruleCode === ruleCode ? { ...r, enabled, updatedAt: formatLocalDateTime() } : r
    );
    writeLocal(LS_KEYS.rules, list);
  },

  async deleteRule(ruleCode: string): Promise<void> {
    if (isTauriRuntime()) {
      await invoke('delete_rule', { ruleCode });
      return;
    }
    const list = readLocal(LS_KEYS.rules, () => getSeedRules()).filter(
      (r) => r.ruleCode !== ruleCode
    );
    writeLocal(LS_KEYS.rules, list);
  },

  async replaceAllRules(rules: RuleRecord[]): Promise<number> {
    if (isTauriRuntime()) {
      return invoke<number>('replace_all_rules', { rules });
    }
    writeLocal(LS_KEYS.rules, rules);
    return rules.length;
  },

  async importRulesMerge(rules: RuleRecord[]): Promise<number> {
    if (isTauriRuntime()) {
      return invoke<number>('import_rules_merge', { rules });
    }
    const map = new Map(readLocal(LS_KEYS.rules, () => getSeedRules()).map((r) => [r.ruleCode, r]));
    for (const r of rules) map.set(r.ruleCode, r);
    writeLocal(LS_KEYS.rules, Array.from(map.values()));
    return rules.length;
  },

  async resetRulesToSeed(): Promise<RuleRecord[]> {
    if (isTauriRuntime()) {
      await invoke<number>('reset_rules_to_seed');
      return invoke<RuleRecord[]>('list_rules');
    }
    const seed = getSeedRules();
    writeLocal(LS_KEYS.rules, seed);
    return seed;
  },

  // --- 会话与消息留痕 ---
  async listSessions(): Promise<SessionRecord[]> {
    if (isTauriRuntime()) {
      const all = await invoke<SessionRecord[]>('list_sessions');
      return all.filter((s) => s.status !== 'deleted');
    }
    return readLocal(LS_KEYS.sessions, () => [] as SessionRecord[]);
  },

  async upsertSession(session: SessionRecord): Promise<SessionRecord> {
    if (isTauriRuntime()) {
      return invoke<SessionRecord>('upsert_session', { session });
    }
    const list = readLocal(LS_KEYS.sessions, () => [] as SessionRecord[]);
    const idx = list.findIndex((s) => s.id === session.id);
    // 与桌面端一致：再次保存不改最初的创建时间
    const updated = { ...session, createdAt: list[idx]?.createdAt ?? session.createdAt, updatedAt: formatLocalDateTime() };
    if (idx >= 0) list[idx] = updated;
    else list.unshift(updated);
    writeLocal(LS_KEYS.sessions, list);
    return updated;
  },

  async listMessages(sessionId: string): Promise<MessageRecord[]> {
    if (isTauriRuntime()) {
      return invoke<MessageRecord[]>('list_messages', { sessionId });
    }
    const all = readLocal(LS_KEYS.messages, () => ({} as Record<string, MessageRecord[]>));
    return all[sessionId] || [];
  },

  async appendMessage(message: MessageRecord): Promise<MessageRecord> {
    if (isTauriRuntime()) {
      return invoke<MessageRecord>('append_message', { message });
    }
    const all = readLocal(LS_KEYS.messages, () => ({} as Record<string, MessageRecord[]>));
    const list = all[message.sessionId] || [];
    const saved = { ...message, createdAt: message.createdAt || formatLocalDateTime() };
    list.push(saved);
    all[message.sessionId] = list;
    writeLocal(LS_KEYS.messages, all);
    return saved;
  },

  /** 删掉一次咨询的对话和已填信息。桌面端没有删除命令，改为把内容清空、打上已删除标记 */
  async deleteSession(sessionId: string): Promise<void> {
    if (isTauriRuntime()) {
      const target = (await invoke<SessionRecord[]>('list_sessions')).find((s) => s.id === sessionId);
      for (const m of await invoke<MessageRecord[]>('list_messages', { sessionId })) {
        await invoke('append_message', { message: { ...m, content: '', meta: {} } });
      }
      if (target) {
        await invoke('upsert_session', {
          session: { ...target, customerName: '', customerPhone: '', status: 'deleted', facts: {}, state: {} },
        });
      }
      return;
    }
    writeLocal(LS_KEYS.sessions, readLocal(LS_KEYS.sessions, () => [] as SessionRecord[]).filter((s) => s.id !== sessionId));
    const messages = readLocal(LS_KEYS.messages, () => ({}) as Record<string, MessageRecord[]>);
    delete messages[sessionId];
    writeLocal(LS_KEYS.messages, messages);
  },

  // --- 核保结论台账与人工复核 ---
  async createCase(record: UnderwritingCaseRecord): Promise<UnderwritingCaseRecord> {
    if (isTauriRuntime()) {
      return unpackAudit(await invoke<UnderwritingCaseRecord>('create_case', { record: packAudit(record) }));
    }
    const list = readLocal(LS_KEYS.cases, () => [] as UnderwritingCaseRecord[]);
    const nextId = list.reduce((m, c) => Math.max(m, c.id || 0), 0) + 1;
    const saved: UnderwritingCaseRecord = { ...record, id: nextId };
    list.unshift(saved);
    writeLocal(LS_KEYS.cases, list);
    return saved;
  },

  /**
   * 后台改了客户信息并重新核保：整条替换，编号不变。
   * 桌面端没有单独的更新命令，用“删旧存新”实现；存新失败时把旧记录放回去，不丢案件。
   */
  async reviseCase(previous: UnderwritingCaseRecord, next: UnderwritingCaseRecord): Promise<UnderwritingCaseRecord> {
    if (isTauriRuntime()) {
      await invoke('delete_case', { caseId: previous.id });
      try {
        return unpackAudit(await invoke<UnderwritingCaseRecord>('create_case', { record: packAudit(next) }));
      } catch (err) {
        await invoke('create_case', { record: packAudit(previous) });
        throw err;
      }
    }
    const list = readLocal(LS_KEYS.cases, () => [] as UnderwritingCaseRecord[]).map((c) =>
      c.id === previous.id ? next : c
    );
    writeLocal(LS_KEYS.cases, list);
    return next;
  },

  async updateCaseReview(review: CaseReviewUpdate): Promise<void> {
    if (isTauriRuntime()) {
      await invoke('update_case_review', { review });
      return;
    }
    const { caseId, ...changes } = review;
    const list = readLocal(LS_KEYS.cases, () => [] as UnderwritingCaseRecord[]).map((c) =>
      c.id === caseId ? { ...c, ...changes, updatedAt: formatLocalDateTime() } : c
    );
    writeLocal(LS_KEYS.cases, list);
  },

  async deleteCase(caseId: number): Promise<void> {
    if (isTauriRuntime()) {
      await invoke('delete_case', { caseId });
      return;
    }
    const list = readLocal(LS_KEYS.cases, () => [] as UnderwritingCaseRecord[]).filter(
      (c) => c.id !== caseId
    );
    writeLocal(LS_KEYS.cases, list);
  },

  // --- 类 CC-Switch AI Provider 配置与全局设置 ---
  async upsertProvider(provider: AiProviderProfile): Promise<AiProviderProfile> {
    if (isTauriRuntime()) {
      return invoke<AiProviderProfile>('upsert_provider', { provider });
    }
    const list = readLocal(LS_KEYS.providers, () => SEED_PROVIDERS);
    const updated = { ...provider, updatedAt: formatLocalDateTime() };
    const idx = list.findIndex((p) => p.id === provider.id);
    if (idx >= 0) list[idx] = updated;
    else list.push(updated);
    writeLocal(LS_KEYS.providers, list);
    return updated;
  },

  async deleteProvider(id: string): Promise<void> {
    if (isTauriRuntime()) {
      await invoke('delete_provider', { id });
      return;
    }
    const list = readLocal(LS_KEYS.providers, () => SEED_PROVIDERS).filter((p) => p.id !== id);
    writeLocal(LS_KEYS.providers, list);
  },

  async saveSettings(patch: Partial<AppSettingsMap>): Promise<AppSettingsMap> {
    const cleanPatch: Record<string, string> = {};
    for (const [k, v] of Object.entries(patch)) {
      if (v !== undefined) cleanPatch[k] = v;
    }
    if (isTauriRuntime()) {
      const merged = await invoke<AppSettingsMap>('save_settings', { settings: cleanPatch });
      return { ...DEFAULT_SETTINGS, ...merged };
    }
    const cur = readLocal(LS_KEYS.settings, () => DEFAULT_SETTINGS);
    const next = { ...cur, ...cleanPatch } as AppSettingsMap;
    writeLocal(LS_KEYS.settings, next);
    return next;
  },
};
