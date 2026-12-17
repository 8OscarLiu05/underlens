import { useEffect, useMemo, useState } from 'react';
import { AdminWorkspace, type AdminTabKey } from '@/components/admin/AdminWorkspace';
import { ClientWorkspace } from '@/components/ClientWorkspace';
import { ScienceWorkspace } from '@/components/knowledge/ScienceWorkspace';
import { ProviderSwitchDrawer } from '@/components/ProviderSwitchDrawer';
import { WindowControls } from '@/components/ui/WindowControls';
import type {
  AiProviderProfile,
  AppSettingsMap,
  CaseReviewUpdate,
  ProductRecord,
  RuleRecord,
  SalesCardConfig,
  UnderwritingCaseRecord,
} from '@/core/types';
import { planProjectSeed, PROJECT_EXTRA_RULES } from '@/core/projectSeed';
import {
  appendRuleChanges,
  buildRuleChange,
  parseRuleChangeLog,
  RULE_CHANGE_LOG_KEY,
  type RuleChangeEntry,
} from '@/core/ruleChangeLog';
import { fetchLocalConfig, planLocalConfig } from '@/services/localConfig';
import { isTauriRuntime, repository, type BootstrapData } from '@/services/repository';

/** 启动后补入或升级项目组规则与防癌险产品（每个版本只处理一次，核保师改过或删过的不动） */
async function applyProjectSeed(boot: BootstrapData): Promise<BootstrapData> {
  const plan = planProjectSeed({ rules: boot.rules, products: boot.products, settings: boot.settings });
  if (!plan) return boot;
  const addedRules: BootstrapData['rules'] = [];
  for (const rule of plan.rulesToAdd) addedRules.push(await repository.upsertRule(rule));
  const updatedRules = new Map<string, BootstrapData['rules'][number]>();
  for (const rule of plan.rulesToUpdate) updatedRules.set(rule.ruleCode, await repository.upsertRule(rule));
  const addedProducts: BootstrapData['products'] = [];
  for (const product of plan.productsToAdd) addedProducts.push(await repository.upsertProduct(product));
  const settings = await repository.saveSettings(plan.settingsPatch);
  return {
    ...boot,
    rules: [...boot.rules.map((r) => updatedRules.get(r.ruleCode) || r), ...addedRules],
    products: [...boot.products, ...addedProducts],
    settings,
  };
}

/** 测试包：启动时自动载入同一文件夹里填好的模型配置；普通浏览器版与桌面版没有这份配置，直接跳过 */
async function applyLocalConfig(boot: BootstrapData): Promise<BootstrapData> {
  if (isTauriRuntime()) return boot;
  const config = await fetchLocalConfig();
  const plan = config && planLocalConfig(config, boot);
  if (!plan) return boot;
  const saved = await repository.upsertProvider(plan.provider);
  const settings = await repository.saveSettings(plan.settingsPatch);
  return {
    ...boot,
    providers: [saved, ...boot.providers.filter((p) => p.id !== saved.id)],
    settings,
  };
}

const DEFAULT_SALES_CARD: SalesCardConfig = {
  name: '林顾问',
  title: '资深保险规划师',
  company: '瑞泰人寿保险有限公司',
  phone: '138-0013-8000',
  wechat: 'UnderLens_Advisor',
  slogan: '专业核保前移，让每一份保障心中有数',
};

export default function App() {
  const [data, setData] = useState<BootstrapData | null>(null);
  const [view, setView] = useState<'client' | 'science' | 'admin'>('client');
  const [adminInitialTab, setAdminInitialTab] = useState<AdminTabKey>('overview');
  const [adminMountKey, setAdminMountKey] = useState(0);
  const [providerDrawerOpen, setProviderDrawerOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    repository
      .bootstrap()
      .then(applyProjectSeed)
      .then(applyLocalConfig)
      .then(setData)
      .catch((err) => setError(err instanceof Error ? err.message : String(err)));
  }, []);

  const activeChatProvider = useMemo(() => {
    if (!data) return null;
    return (
      data.providers.find((p) => p.id === data.settings.active_chat_provider_id) ||
      data.providers[0] ||
      null
    );
  }, [data]);

  const activeVisionProvider = useMemo(() => {
    if (!data) return null;
    return (
      data.providers.find((p) => p.id === data.settings.active_vision_provider_id) ||
      activeChatProvider
    );
  }, [data, activeChatProvider]);

  const salesCard = useMemo<SalesCardConfig>(() => {
    if (!data?.settings.sales_card_json) return DEFAULT_SALES_CARD;
    try {
      return { ...DEFAULT_SALES_CARD, ...JSON.parse(data.settings.sales_card_json) };
    } catch {
      return DEFAULT_SALES_CARD;
    }
  }, [data]);

  const offlineFallbackEnabled = data ? data.settings.offline_fallback_enabled !== 'false' : true;

  // 语音识别模型：设置里填了就用设置的；没填且接的是阿里云百炼时默认 qwen3-asr-flash（实测可用的 OpenAI 兼容语音模型）
  const asrModel =
    data?.settings.asr_model?.trim() ||
    (activeChatProvider?.baseUrl.includes('dashscope') ? 'qwen3-asr-flash' : '');
  const voiceConsent = data?.settings.voice_consent === 'true';

  // 长辈模式：放大全站字号、加深辅助文字，记在设置里，下次打开仍然生效
  const elderMode = data?.settings.elder_mode === 'true';
  useEffect(() => {
    if (elderMode) document.documentElement.dataset.elder = 'true';
    else delete document.documentElement.dataset.elder;
  }, [elderMode]);
  const hasRemoteChatKey = Boolean(activeChatProvider?.apiKey.trim());

  // --- AI Provider & Settings ---
  const handleSaveProvider = async (provider: AiProviderProfile) => {
    const saved = await repository.upsertProvider(provider);
    setData((prev) => {
      if (!prev) return prev;
      const idx = prev.providers.findIndex((p) => p.id === saved.id);
      const next = [...prev.providers];
      if (idx >= 0) next[idx] = saved;
      else next.push(saved);
      return { ...prev, providers: next };
    });
  };

  const handleDeleteProvider = async (id: string) => {
    await repository.deleteProvider(id);
    setData((prev) =>
      prev ? { ...prev, providers: prev.providers.filter((p) => p.id !== id) } : prev
    );
  };

  const handleUpdateSettings = async (patch: Partial<AppSettingsMap>) => {
    const nextSettings = await repository.saveSettings(patch);
    setData((prev) => (prev ? { ...prev, settings: nextSettings } : prev));
  };

  const handleSaveSalesCard = async (card: SalesCardConfig) => {
    await handleUpdateSettings({ sales_card_json: JSON.stringify(card) });
  };

  /** 规则修改留痕：写入设置表 rule_change_log（浏览器版本地存储 / 桌面版 SQLite） */
  const recordRuleChanges = async (entries: RuleChangeEntry[]) => {
    if (entries.length === 0) return;
    const current = data?.settings[RULE_CHANGE_LOG_KEY];
    await handleUpdateSettings({ [RULE_CHANGE_LOG_KEY]: appendRuleChanges(current, entries) });
  };

  // --- Rules CRUD & Hot-Swap ---
  const handleSaveRule = async (rule: RuleRecord) => {
    const before = data?.rules.find((r) => r.ruleCode === rule.ruleCode);
    const saved = await repository.upsertRule(rule);
    await recordRuleChanges([buildRuleChange({ action: before ? 'update' : 'create', before, after: saved })]);
    setData((prev) => {
      if (!prev) return prev;
      const idx = prev.rules.findIndex((r) => r.ruleCode === saved.ruleCode);
      const next = [...prev.rules];
      if (idx >= 0) next[idx] = saved;
      else next.unshift(saved);
      return { ...prev, rules: next };
    });
  };

  const handleToggleRule = async (ruleCode: string, enabled: boolean) => {
    const before = data?.rules.find((r) => r.ruleCode === ruleCode);
    await repository.toggleRule(ruleCode, enabled);
    if (before) {
      await recordRuleChanges([
        buildRuleChange({ action: enabled ? 'enable' : 'disable', before, after: { ...before, enabled } }),
      ]);
    }
    setData((prev) =>
      prev
        ? {
            ...prev,
            rules: prev.rules.map((r) => (r.ruleCode === ruleCode ? { ...r, enabled } : r)),
          }
        : prev
    );
  };

  const handleDeleteRule = async (ruleCode: string) => {
    const before = data?.rules.find((r) => r.ruleCode === ruleCode);
    await repository.deleteRule(ruleCode);
    if (before) await recordRuleChanges([buildRuleChange({ action: 'delete', before })]);
    setData((prev) =>
      prev ? { ...prev, rules: prev.rules.filter((r) => r.ruleCode !== ruleCode) } : prev
    );
  };

  /** 批量变更（导入、整库替换、重置）逐条比对新旧规则，记下新增、修改、删除了哪些 */
  const summarizeBulkChange = (before: RuleRecord[], after: RuleRecord[]) => {
    const oldByCode = new Map(before.map((r) => [r.ruleCode, r]));
    const newCodes = new Set(after.map((r) => r.ruleCode));
    let added = 0;
    let updated = 0;
    for (const r of after) {
      const old = oldByCode.get(r.ruleCode);
      if (!old) added += 1;
      else if (buildRuleChange({ action: 'update', before: old, after: r }).changes?.length) updated += 1;
    }
    const removed = before.filter((r) => !newCodes.has(r.ruleCode)).length;
    return `新增 ${added} 条、修改 ${updated} 条、删除 ${removed} 条，现共 ${after.length} 条`;
  };

  const handleImportRulesMerge = async (incoming: RuleRecord[]) => {
    const before = data?.rules ?? [];
    await repository.importRulesMerge(incoming);
    const refreshed = await repository.bootstrap();
    await recordRuleChanges([
      buildRuleChange({ action: 'import', summary: `合并导入 ${incoming.length} 条规则：${summarizeBulkChange(before, refreshed.rules)}` }),
    ]);
    setData((prev) => (prev ? { ...prev, rules: refreshed.rules } : refreshed));
  };

  const handleReplaceAllRules = async (incoming: RuleRecord[]) => {
    const before = data?.rules ?? [];
    await repository.replaceAllRules(incoming);
    const refreshed = await repository.bootstrap();
    await recordRuleChanges([
      buildRuleChange({ action: 'replace', summary: `整库替换：${summarizeBulkChange(before, refreshed.rules)}` }),
    ]);
    setData((prev) => (prev ? { ...prev, rules: refreshed.rules } : refreshed));
  };

  const handleResetRulesSeed = async () => {
    const before = data?.rules ?? [];
    const restoredBase = await repository.resetRulesToSeed();
    // 同步恢复项目组扩展规则（含防癌险规则），避免重置后「康宁防癌保」规则真空
    const restoredExtra: RuleRecord[] = [];
    for (const rule of PROJECT_EXTRA_RULES) {
      restoredExtra.push(await repository.upsertRule(rule));
    }
    const restored = [...restoredBase, ...restoredExtra];
    await recordRuleChanges([
      buildRuleChange({
        action: 'reset',
        summary: `重置为初始规则库（${restoredBase.length} 条清洗规则 + ${restoredExtra.length} 条扩展规则）：${summarizeBulkChange(before, restored)}`,
      }),
    ]);
    setData((prev) => (prev ? { ...prev, rules: restored } : prev));
  };

  // --- Products CRUD ---
  const handleSaveProduct = async (product: ProductRecord) => {
    const saved = await repository.upsertProduct(product);
    setData((prev) => {
      if (!prev) return prev;
      const idx = prev.products.findIndex((p) => p.id === saved.id);
      const next = [...prev.products];
      if (idx >= 0) next[idx] = saved;
      else next.push(saved);
      return { ...prev, products: next };
    });
  };

  const handleDeleteProduct = async (id: string) => {
    await repository.deleteProduct(id);
    setData((prev) =>
      prev ? { ...prev, products: prev.products.filter((p) => p.id !== id) } : prev
    );
  };

  // --- Underwriting Cases & Manual Review ---
  const handleCaseCreated = (created: UnderwritingCaseRecord) => {
    setData((prev) => (prev ? { ...prev, cases: [created, ...prev.cases] } : prev));
  };

  const handleUpdateCaseReview = async (review: CaseReviewUpdate) => {
    await repository.updateCaseReview(review);
    const { caseId, ...changes } = review;
    setData((prev) =>
      prev
        ? { ...prev, cases: prev.cases.map((c) => (c.id === caseId ? { ...c, ...changes } : c)) }
        : prev
    );
  };

  const handleDeleteCase = async (caseId: number) => {
    await repository.deleteCase(caseId);
    setData((prev) =>
      prev ? { ...prev, cases: prev.cases.filter((c) => c.id !== caseId) } : prev
    );
  };

  const jumpToAdminCases = () => {
    setAdminInitialTab('cases');
    setAdminMountKey((k) => k + 1);
    setView('admin');
  };

  const navItems = [
    { key: 'client', label: '预核保', count: 0 },
    { key: 'science', label: '医学科普', count: 0 },
    { key: 'admin', label: '核保工作台', count: data?.cases.length ?? 0 },
  ] as const;

  const isTauri = isTauriRuntime();

  return (
    <div className="relative h-full overflow-clip">
      <header
        data-view={view}
        data-tauri={isTauri ? 'true' : undefined}
        data-tauri-drag-region={isTauri ? '' : undefined}
        className="topbar no-print"
      >
        <div data-tauri-drag-region={isTauri ? '' : undefined} className="topbar-brand">
          核镜
        </div>
        <nav aria-label="工作台切换" className="pointer-events-auto flex items-center gap-[min(calc(32*var(--u)),2.2vw)]">
          {navItems.map((item) => (
            <button
              key={item.key}
              type="button"
              aria-current={view === item.key ? 'page' : undefined}
              onClick={() => setView(item.key)}
              className="navitem"
            >
              <span className="dot" />
              {item.label}
              {item.count > 0 && (
                <span title={`共 ${item.count} 件核保记录`} className="text-fine font-normal">
                  {item.count}
                </span>
              )}
            </button>
          ))}
        </nav>
        {data && (
          <button
            type="button"
            aria-pressed={elderMode}
            onClick={() => handleUpdateSettings({ elder_mode: elderMode ? 'false' : 'true' })}
            className="link topbar-elder pointer-events-auto text-note"
            title="放大字号、加深文字颜色，方便长辈阅读"
          >
            {elderMode ? '恢复标准字号' : '大字模式'}
          </button>
        )}
        <button
          type="button"
          onClick={() => setProviderDrawerOpen(true)}
          className="link topbar-provider pointer-events-auto max-w-65 truncate text-note"
        >
          {hasRemoteChatKey
            ? `模型：${activeChatProvider?.name}`
            : offlineFallbackEnabled
              ? '离线演示中，接入模型'
              : '未配置模型，去设置'}
        </button>
        <WindowControls />
      </header>

      <main className="h-full">
        {error ? (
          <div role="alert" className="max-w-2xl px-[var(--gutter)] pt-[24vh]">
            <h1 className="t-title">系统没能启动</h1>
            <p className="mt-4">初始化失败：{error}</p>
          </div>
        ) : !data ? (
          <p className="px-[var(--gutter)] pt-[24vh] text-[var(--ink-2)]">正在打开本机规则库…</p>
        ) : view !== 'admin' ? (
          <>
            {/* 看科普时只把问询藏起来，不卸载：回来后对话和已填的信息都还在 */}
            <div className={view === 'client' ? 'h-full' : 'invisible absolute inset-0'} inert={view !== 'client'}>
              <ClientWorkspace
                products={data.products}
                rules={data.rules}
                diseaseTrees={data.diseaseTrees}
                activeChatProvider={activeChatProvider}
                activeVisionProvider={activeVisionProvider}
                offlineFallbackEnabled={offlineFallbackEnabled}
                salesCard={salesCard}
                onSaveSalesCard={handleSaveSalesCard}
                onCaseCreated={handleCaseCreated}
                onJumpToAdminCases={jumpToAdminCases}
                asrModel={asrModel}
                voiceConsent={voiceConsent}
                onGrantVoiceConsent={() => handleUpdateSettings({ voice_consent: 'true' })}
              />
            </div>
            {view === 'science' && <ScienceWorkspace diseaseTrees={data.diseaseTrees} salesCard={salesCard} />}
          </>
        ) : (
          <AdminWorkspace
            key={adminMountKey}
            initialTab={adminInitialTab}
            storageLabel={data.mode === 'tauri-sqlite' ? '本机 SQLite 存储' : '本机浏览器暂存'}
            rules={data.rules}
            products={data.products}
            diseaseTrees={data.diseaseTrees}
            cases={data.cases}
            salesCard={salesCard}
            ruleChangeLog={parseRuleChangeLog(data.settings[RULE_CHANGE_LOG_KEY])}
            onSaveRule={handleSaveRule}
            onToggleRule={handleToggleRule}
            onDeleteRule={handleDeleteRule}
            onImportRulesMerge={handleImportRulesMerge}
            onReplaceAllRules={handleReplaceAllRules}
            onResetRulesSeed={handleResetRulesSeed}
            onSaveProduct={handleSaveProduct}
            onDeleteProduct={handleDeleteProduct}
            onUpdateCaseReview={handleUpdateCaseReview}
            onDeleteCase={handleDeleteCase}
          />
        )}
      </main>

      {data && (
        <ProviderSwitchDrawer
          open={providerDrawerOpen}
          onClose={() => setProviderDrawerOpen(false)}
          providers={data.providers}
          settings={data.settings}
          onSaveProvider={handleSaveProvider}
          onDeleteProvider={handleDeleteProvider}
          onUpdateSettings={handleUpdateSettings}
        />
      )}
    </div>
  );
}
