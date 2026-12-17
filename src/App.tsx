import { useEffect, useMemo, useState } from 'react';
import { AdminWorkspace, type AdminTabKey } from '@/components/admin/AdminWorkspace';
import { ClientWorkspace, type ResumeRequest, type ResumeTarget } from '@/components/ClientWorkspace';
import { ScienceWorkspace } from '@/components/knowledge/ScienceWorkspace';
import { MyWorkspace } from '@/components/me/MyWorkspace';
import type { SupplementAnswer } from '@/components/me/Supplements';
import { ProviderSwitchDrawer } from '@/components/ProviderSwitchDrawer';
import { WindowControls } from '@/components/ui/WindowControls';
import type {
  AiProviderProfile,
  AppSettingsMap,
  CaseReviewUpdate,
  CustomerFacts,
  ProductRecord,
  RuleRecord,
  SalesCardConfig,
  UnderwritingCaseRecord,
} from '@/core/types';
import { answerExchange, askCustomer, withdrawAsk } from '@/core/caseExchange';
import { reviseCase } from '@/core/caseRevision';
import { HEALTH_CONSENT_KEY, joinHosts, parseConsent, type HealthConsent } from '@/core/consent';
import { FAMILY_KEY, parseFamily, upsertMember, type FamilyMember } from '@/core/family';
import { FEEDBACK_KEY, parseFeedback, type CaseFeedback } from '@/core/feedback';
import { formatLocalDateTime } from '@/core/localTime';
import { buildNotices, NOTICES_READ_KEY, parseReadNotices } from '@/core/notices';
import { getPersona, PERSONA_SETTING_KEY } from '@/core/persona';
import { planProjectSeed, PROJECT_EXTRA_RULES } from '@/core/projectSeed';
import { parseReminders, REMINDERS_KEY, upsertReminder, type Reminder } from '@/core/reminders';
import {
  appendRuleChanges,
  buildRuleChange,
  parseRuleChangeLog,
  RULE_CHANGE_LOG_KEY,
  type RuleChangeEntry,
} from '@/core/ruleChangeLog';
import { describeImpact, previewRuleImpact } from '@/core/ruleImpact';
import { fetchLocalConfig, planLocalConfig } from '@/services/localConfig';
import { isTauriRuntime, repository, type BootstrapData } from '@/services/repository';

/** 启动后补入或升级项目组规则与防癌险产品（每个版本只处理一次，核保师改过或删过的不动） */
async function applyProjectSeed(boot: BootstrapData): Promise<BootstrapData> {
  const plan = planProjectSeed({ rules: boot.rules, products: boot.products, settings: boot.settings });
  if (!plan) return boot;
  if (plan.rulesToAdd.length > 0) await repository.importRulesMerge(plan.rulesToAdd);
  const updatedRules = new Map<string, BootstrapData['rules'][number]>();
  for (const rule of plan.rulesToUpdate) updatedRules.set(rule.ruleCode, await repository.upsertRule(rule));
  const addedProducts: BootstrapData['products'] = [];
  for (const product of plan.productsToAdd) addedProducts.push(await repository.upsertProduct(product));
  const settings = await repository.saveSettings(plan.settingsPatch);
  return {
    ...boot,
    rules: [...boot.rules.map((r) => updatedRules.get(r.ruleCode) || r), ...plan.rulesToAdd],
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
  const [view, setView] = useState<'client' | 'me' | 'science' | 'admin'>('client');
  const [resume, setResume] = useState<ResumeRequest | null>(null);
  /** 换了就把问询重新装一遍：清空资料、换下一位 */
  const [clientKey, setClientKey] = useState(0);
  const [closedSessionId, setClosedSessionId] = useState<string | null>(null);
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

  const persona = getPersona(data?.settings[PERSONA_SETTING_KEY]);
  const consentRaw = data?.settings[HEALTH_CONSENT_KEY];
  const consent = useMemo(() => parseConsent(consentRaw), [consentRaw]);
  const feedbackRaw = data?.settings[FEEDBACK_KEY];
  const feedback = useMemo(() => parseFeedback(feedbackRaw), [feedbackRaw]);
  const readRaw = data?.settings[NOTICES_READ_KEY];
  const readNotices = useMemo(() => parseReadNotices(readRaw), [readRaw]);
  const cases = data?.cases;
  const remindersRaw = data?.settings[REMINDERS_KEY];
  const reminders = useMemo(() => parseReminders(remindersRaw), [remindersRaw]);
  const familyRaw = data?.settings[FAMILY_KEY];
  const family = useMemo(() => parseFamily(familyRaw), [familyRaw]);
  const notices = useMemo(() => buildNotices(cases ?? [], new Date(), reminders), [cases, reminders]);
  const unread = notices.filter((n) => !readNotices.has(n.id)).length;
  const remoteProviders = [activeChatProvider, activeVisionProvider].filter(
    (p, i, all): p is AiProviderProfile => Boolean(p?.apiKey.trim()) && all.indexOf(p) === i
  );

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
  /** 用改前改后两版规则试算一遍，说清谁的结论会变；写进修改记录，也给核保员看 */
  const impactOf = (before: RuleRecord | undefined, after: RuleRecord | undefined) =>
    data ? describeImpact(previewRuleImpact({ before, after, rules: data.rules, cases: data.cases, diseaseTrees: data.diseaseTrees })) : '';

  const handleSaveRule = async (rule: RuleRecord) => {
    const before = data?.rules.find((r) => r.ruleCode === rule.ruleCode);
    const impact = impactOf(before, rule);
    const saved = await repository.upsertRule(rule);
    await recordRuleChanges([buildRuleChange({ action: before ? 'update' : 'create', before, after: saved, impact })]);
    setData((prev) => {
      if (!prev) return prev;
      const idx = prev.rules.findIndex((r) => r.ruleCode === saved.ruleCode);
      const next = [...prev.rules];
      if (idx >= 0) next[idx] = saved;
      else next.unshift(saved);
      return { ...prev, rules: next };
    });
    return impact;
  };

  const handleToggleRule = async (ruleCode: string, enabled: boolean) => {
    const before = data?.rules.find((r) => r.ruleCode === ruleCode);
    const impact = before ? impactOf(before, { ...before, enabled }) : '';
    await repository.toggleRule(ruleCode, enabled);
    if (before) {
      await recordRuleChanges([
        buildRuleChange({ action: enabled ? 'enable' : 'disable', before, after: { ...before, enabled }, impact }),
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
    return impact;
  };

  const handleDeleteRule = async (ruleCode: string) => {
    const before = data?.rules.find((r) => r.ruleCode === ruleCode);
    const impact = before ? impactOf(before, undefined) : '';
    await repository.deleteRule(ruleCode);
    if (before) await recordRuleChanges([buildRuleChange({ action: 'delete', before, impact })]);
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
    await repository.importRulesMerge(PROJECT_EXTRA_RULES);
    const restored = [...restoredBase, ...PROJECT_EXTRA_RULES];
    await recordRuleChanges([
      buildRuleChange({
        action: 'reset',
        summary: `重置为初始规则库（${restoredBase.length} 条清洗规则 + ${PROJECT_EXTRA_RULES.length} 条项目组规则）：${summarizeBulkChange(before, restored)}`,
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
        ? {
            ...prev,
            cases: prev.cases.map((c) => (c.id === caseId ? { ...c, ...changes, updatedAt: formatLocalDateTime() } : c)),
          }
        : prev
    );
  };

  /** 整件替换：案件信息、补资料往来都装在案件里一起存 */
  const replaceCase = async (record: UnderwritingCaseRecord, next: UnderwritingCaseRecord) => {
    const saved = await repository.reviseCase(record, next);
    setData((prev) =>
      prev ? { ...prev, cases: prev.cases.map((c) => (c.caseNo === saved.caseNo ? saved : c)) } : prev
    );
  };

  /** 后台改客户信息：由规则引擎重新核保，编号不变，改动留痕 */
  const handleReviseCase = async (record: UnderwritingCaseRecord, facts: CustomerFacts, by: string, reason: string) => {
    if (!data) return;
    const next = reviseCase({ record, facts, by, reason, rules: data.rules, diseaseTrees: data.diseaseTrees });
    await replaceCase(record, next);
  };

  /** 客户补资料：信息有变就重新核保，退回待复核 */
  const handleAnswerSupplement = async (record: UnderwritingCaseRecord, answer: SupplementAnswer) => {
    if (!data) return;
    await replaceCase(record, answerExchange({ record, ...answer, rules: data.rules, diseaseTrees: data.diseaseTrees }));
  };

  // --- 复查提醒、家人档案：存在设置里，删记录、清空资料时一起处理 ---
  const saveReminders = (list: Reminder[]) => handleUpdateSettings({ [REMINDERS_KEY]: JSON.stringify(list) });
  const handleSaveReminder = (next: Reminder) => saveReminders(upsertReminder(reminders, next));
  const handleRemoveReminder = (id: string) => saveReminders(reminders.filter((r) => r.id !== id));
  const saveFamily = (list: FamilyMember[]) => handleUpdateSettings({ [FAMILY_KEY]: JSON.stringify(list) });
  const handleSaveMember = (relation: string, facts: CustomerFacts, id?: string) =>
    saveFamily(
      upsertMember(family, { id: id ?? `FAM-${Date.now().toString(36)}`, relation, facts, savedAt: formatLocalDateTime() })
    );

  const resumeConsult = (target: ResumeTarget) => {
    setResume((prev) => ({ ...target, key: (prev?.key ?? 0) + 1 }));
    setView('client');
  };

  // --- 「我的」：评价、同意、消息、删除 ---
  const handleSaveFeedback = async (caseNo: string, value: CaseFeedback) => {
    await handleUpdateSettings({ [FEEDBACK_KEY]: JSON.stringify({ ...feedback, [caseNo]: value }) });
  };

  const handleSaveConsent = async (remote: boolean | null, hosts: string[]) => {
    const next: HealthConsent = {
      remote,
      remoteHost: remote === null ? '' : joinHosts(hosts),
      at: consent?.at ?? formatLocalDateTime(),
    };
    await handleUpdateSettings({ [HEALTH_CONSENT_KEY]: JSON.stringify(next) });
  };

  const deleteCases = async (list: UnderwritingCaseRecord[]) => {
    for (const c of list) if (c.id) await repository.deleteCase(c.id);
    const gone = new Set(list.map((c) => c.caseNo));
    setData((prev) => (prev ? { ...prev, cases: prev.cases.filter((c) => !gone.has(c.caseNo)) } : prev));
  };

  const handleDeleteConsult = async (sessionId: string) => {
    const gone = (data?.cases ?? []).filter((c) => c.sessionId === sessionId);
    await repository.deleteSession(sessionId);
    await deleteCases(gone);
    const left = Object.fromEntries(Object.entries(feedback).filter(([no]) => !gone.some((c) => c.caseNo === no)));
    await handleUpdateSettings({
      [FEEDBACK_KEY]: JSON.stringify(left),
      [REMINDERS_KEY]: JSON.stringify(reminders.filter((r) => r.sessionId !== sessionId)),
    });
    setClosedSessionId(sessionId);
  };

  /** 清空客户资料：规则、产品、模型接入和界面设置不动 */
  const handleClearCustomerData = async () => {
    for (const s of await repository.listSessions()) await repository.deleteSession(s.id);
    await deleteCases(data?.cases ?? []);
    await handleUpdateSettings({
      [FEEDBACK_KEY]: '',
      [NOTICES_READ_KEY]: '',
      [REMINDERS_KEY]: '',
      [FAMILY_KEY]: '',
      [HEALTH_CONSENT_KEY]: '',
      voice_consent: 'false',
    });
    setResume(null);
    setClientKey((k) => k + 1);
  };

  const handleDeleteCase = async (caseId: number) => {
    await repository.deleteCase(caseId);
    // 这次咨询的最后一条记录也删了，它的复查提醒就没有用了
    const gone = cases?.find((c) => c.id === caseId);
    if (gone && !cases!.some((c) => c.id !== caseId && c.sessionId === gone.sessionId)) {
      await saveReminders(reminders.filter((r) => r.sessionId !== gone.sessionId));
    }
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
    { key: 'me', label: '我的', count: unread },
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
        <nav aria-label="工作台切换" className="pointer-events-auto flex items-center gap-[min(calc(24*var(--u)),1.7vw)]">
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
                <span
                  title={item.key === 'me' ? `${item.count} 条未读消息` : `共 ${item.count} 件核保记录`}
                  className="text-fine font-normal"
                >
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
        ) : (
          <>
            {/* 看科普、进“我的”、进后台时只把问询藏起来，不卸载：回来后对话和已填的信息都还在 */}
            <div className={view === 'client' ? 'h-full' : 'invisible absolute inset-0'} inert={view !== 'client'}>
              <ClientWorkspace
                key={clientKey}
                cases={data.cases}
                resume={resume}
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
                persona={persona}
                onPersonaChange={(p) => handleUpdateSettings({ [PERSONA_SETTING_KEY]: p.key })}
                consent={consent}
                onSaveConsent={handleSaveConsent}
                feedback={feedback}
                onSaveFeedback={handleSaveFeedback}
                closedSessionId={closedSessionId}
                reminders={reminders}
                onSaveReminder={handleSaveReminder}
                onRemoveReminder={handleRemoveReminder}
                family={family}
                onSaveMember={handleSaveMember}
              />
            </div>
            {view === 'science' && <ScienceWorkspace diseaseTrees={data.diseaseTrees} salesCard={salesCard} />}
            {view === 'me' && (
              <MyWorkspace
                cases={data.cases}
                products={data.products}
                rules={data.rules}
                diseaseTrees={data.diseaseTrees}
                salesCard={salesCard}
                onSaveSalesCard={handleSaveSalesCard}
                onEditAgain={(record) => resumeConsult({ mode: 'edit', record })}
                onSwitchProduct={(record) => resumeConsult({ mode: 'carry', facts: record.facts, from: record.productName })}
                onContinue={(session) => resumeConsult({ mode: 'continue', session })}
                onDeleteConsult={handleDeleteConsult}
                onStart={() => setView('client')}
                notices={notices}
                readNotices={readNotices}
                onReadNotices={(ids) => void handleUpdateSettings({ [NOTICES_READ_KEY]: JSON.stringify(ids) })}
                feedback={feedback}
                onSaveFeedback={handleSaveFeedback}
                consent={consent}
                voiceConsent={voiceConsent}
                remoteProviders={remoteProviders}
                onSaveConsent={handleSaveConsent}
                visionProvider={activeVisionProvider}
                offlineFallbackEnabled={offlineFallbackEnabled}
                onAnswerSupplement={handleAnswerSupplement}
                reminders={reminders}
                onSaveReminder={handleSaveReminder}
                onRemoveReminder={handleRemoveReminder}
                family={family}
                onSaveMember={handleSaveMember}
                onRemoveMember={(id) => saveFamily(family.filter((m) => m.id !== id))}
                onUseMember={(member, product) =>
                  resumeConsult({ mode: 'carry', facts: member.facts, from: `${member.relation}的档案`, product })
                }
                onRevokeConsent={() => handleUpdateSettings({ [HEALTH_CONSENT_KEY]: '', voice_consent: 'false' })}
                onRevokeVoice={() => handleUpdateSettings({ voice_consent: 'false' })}
                onClearAll={handleClearCustomerData}
                onFinish={() => {
                  // 同意是上一位给的，下一位要重新问；说话风格也回到默认
                  void handleUpdateSettings({ [HEALTH_CONSENT_KEY]: '', voice_consent: 'false', [PERSONA_SETTING_KEY]: '' });
                  setResume(null);
                  setClientKey((k) => k + 1);
                  setView('client');
                }}
              />
            )}
            {view === 'admin' && (
          <AdminWorkspace
            key={adminMountKey}
            initialTab={adminInitialTab}
            storageLabel={data.mode === 'tauri-sqlite' ? '本机 SQLite 存储' : '本机浏览器暂存'}
            rules={data.rules}
            products={data.products}
            diseaseTrees={data.diseaseTrees}
            cases={data.cases}
            feedback={feedback}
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
            onReviseCase={handleReviseCase}
            onAskCustomer={(record, ask) => replaceCase(record, askCustomer(record, ask))}
            onWithdrawAsk={(record) => replaceCase(record, withdrawAsk(record))}
            onDeleteCase={handleDeleteCase}
          />
            )}
          </>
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
