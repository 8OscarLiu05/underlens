import { useEffect, useMemo, useState } from 'react';
import { AdminWorkspace, type AdminTabKey } from '@/components/admin/AdminWorkspace';
import { ClientWorkspace } from '@/components/ClientWorkspace';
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
import { isTauriRuntime, repository, type BootstrapData } from '@/services/repository';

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
  const [view, setView] = useState<'client' | 'admin'>('client');
  const [adminInitialTab, setAdminInitialTab] = useState<AdminTabKey>('overview');
  const [adminMountKey, setAdminMountKey] = useState(0);
  const [providerDrawerOpen, setProviderDrawerOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    repository
      .bootstrap()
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

  // --- Rules CRUD & Hot-Swap ---
  const handleSaveRule = async (rule: RuleRecord) => {
    const saved = await repository.upsertRule(rule);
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
    await repository.toggleRule(ruleCode, enabled);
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
    await repository.deleteRule(ruleCode);
    setData((prev) =>
      prev ? { ...prev, rules: prev.rules.filter((r) => r.ruleCode !== ruleCode) } : prev
    );
  };

  const handleImportRulesMerge = async (incoming: RuleRecord[]) => {
    await repository.importRulesMerge(incoming);
    const refreshed = await repository.bootstrap();
    setData((prev) => (prev ? { ...prev, rules: refreshed.rules } : refreshed));
  };

  const handleReplaceAllRules = async (incoming: RuleRecord[]) => {
    await repository.replaceAllRules(incoming);
    const refreshed = await repository.bootstrap();
    setData((prev) => (prev ? { ...prev, rules: refreshed.rules } : refreshed));
  };

  const handleResetRulesSeed = async () => {
    const restored = await repository.resetRulesToSeed();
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
        <nav aria-label="工作台切换" className="pointer-events-auto flex items-center gap-[calc(32*var(--u))]">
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
        ) : view === 'client' ? (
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
          />
        ) : (
          <AdminWorkspace
            key={adminMountKey}
            initialTab={adminInitialTab}
            storageLabel={data.mode === 'tauri-sqlite' ? '本机 SQLite 存储' : '本机浏览器暂存'}
            rules={data.rules}
            products={data.products}
            diseaseTrees={data.diseaseTrees}
            cases={data.cases}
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
