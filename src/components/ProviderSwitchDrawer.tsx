import { useEffect, useState } from 'react';
import { Eye, EyeOff } from 'lucide-react';
import type {
  AiProviderProfile,
  AiRemoteModel,
  AppSettingsMap,
  ReasoningEffort,
} from '@/core/types';
import {
  fetchProviderModels,
  pingAiProvider,
  pingVisionProvider,
  type VisionPingResult,
  type AiModelListResult,
  type AiProxyResult,
} from '@/services/aiClient';
import { ConfirmDialog } from './ui/ConfirmDialog';
import { Drawer } from './ui/Drawer';
import { ModelComboBox } from './ui/ModelComboBox';
import { SelectMenu, type SelectOption } from './ui/SelectMenu';

interface ProviderSwitchDrawerProps {
  open: boolean;
  onClose: () => void;
  providers: AiProviderProfile[];
  settings: AppSettingsMap;
  onSaveProvider: (provider: AiProviderProfile) => Promise<void>;
  onDeleteProvider: (id: string) => Promise<void>;
  onUpdateSettings: (patch: Partial<AppSettingsMap>) => Promise<void>;
}

const REASONING_EFFORT_OPTIONS: SelectOption[] = [
  { value: '', label: '跟随模型默认', hint: '不传', muted: true },
  { value: 'none', label: '关闭', hint: 'none' },
  { value: 'minimal', label: '极低', hint: 'minimal' },
  { value: 'low', label: '低', hint: 'low' },
  { value: 'medium', label: '中', hint: 'medium' },
  { value: 'high', label: '高', hint: 'high' },
];

export function ProviderSwitchDrawer({
  open,
  onClose,
  providers,
  settings,
  onSaveProvider,
  onDeleteProvider,
  onUpdateSettings,
}: ProviderSwitchDrawerProps) {
  const [selectedId, setSelectedId] = useState<string>('');
  const [draft, setDraft] = useState<AiProviderProfile | null>(null);
  const [temperatureText, setTemperatureText] = useState('');
  const [extraHeadersText, setExtraHeadersText] = useState('{}');
  const [showKey, setShowKey] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saveNotice, setSaveNotice] = useState<string | null>(null);
  const [pinging, setPinging] = useState(false);
  const [pingResult, setPingResult] = useState<AiProxyResult | VisionPingResult | null>(null);
  const [fetchingModels, setFetchingModels] = useState(false);
  const [modelsByProfile, setModelsByProfile] = useState<Record<string, AiRemoteModel[]>>({});
  const [modelFetchMeta, setModelFetchMeta] = useState<
    Record<string, Pick<AiModelListResult, 'ok' | 'latencyMs' | 'error'>>
  >({});
  const [confirmDeleteOpen, setConfirmDeleteOpen] = useState(false);

  const activeChatId = settings.active_chat_provider_id;
  const activeVisionId = settings.active_vision_provider_id;
  const offlineFallback = settings.offline_fallback_enabled !== 'false';

  useEffect(() => {
    if (!open) return;
    // 正在填写尚未保存的新配置时不要改选，否则「新增」会被立刻拽回旧配置
    if (draft && draft.id === selectedId && !providers.some((p) => p.id === selectedId)) return;
    const initialId =
      providers.find((p) => p.id === selectedId)?.id ||
      providers.find((p) => p.id === activeChatId)?.id ||
      providers[0]?.id ||
      '';
    setSelectedId(initialId);
  }, [open, providers, activeChatId, selectedId]);

  useEffect(() => {
    const found = providers.find((p) => p.id === selectedId) || null;
    if (found) {
      setDraft({
        ...found,
        temperature: found.temperature ?? null,
        reasoningEffort: found.reasoningEffort ?? '',
        extraHeaders: { ...(found.extraHeaders || {}) },
      });
      setTemperatureText(found.temperature === null || found.temperature === undefined ? '' : String(found.temperature));
      setExtraHeadersText(
        Object.keys(found.extraHeaders || {}).length > 0
          ? JSON.stringify(found.extraHeaders, null, 2)
          : '{}'
      );
      setPingResult(null);
      setSaveNotice(null);
    }
  }, [selectedId, providers]);

  if (!open) return null;

  const handleCreateNew = () => {
    const id = `custom-${Date.now()}`;
    const created: AiProviderProfile = {
      id,
      name: '新第三方 OpenAI 兼容网关',
      vendor: 'Custom',
      baseUrl: 'https://api.openai.com/v1',
      apiKey: '',
      chatModel: '',
      visionModel: '',
      temperature: null,
      reasoningEffort: '',
      timeoutSecs: 45,
      extraHeaders: {},
      notes: '',
      updatedAt: '',
    };
    setDraft(created);
    setSelectedId(id);
    setTemperatureText('');
    setExtraHeadersText('{}');
    setPingResult(null);
    setSaveNotice('尚未保存，填完接口地址与 API Key 后可拉取模型列表并点击保存');
  };

  const parseHeadersSafe = (): Record<string, string> | null => {
    const trimmed = extraHeadersText.trim();
    if (!trimmed || trimmed === '{}') return {};
    try {
      const obj = JSON.parse(trimmed) as Record<string, unknown>;
      const out: Record<string, string> = {};
      for (const [k, v] of Object.entries(obj)) {
        out[k] = String(v);
      }
      return out;
    } catch {
      return null;
    }
  };

  const parseTemperatureSafe = (): { valid: true; value: number | null } | { valid: false } => {
    const trimmed = temperatureText.trim();
    if (!trimmed) return { valid: true, value: null };
    const num = Number(trimmed);
    if (!Number.isFinite(num) || num < 0 || num > 2) {
      return { valid: false };
    }
    return { valid: true, value: num };
  };

  const handleFetchModels = async () => {
    if (!draft) return;
    if (!draft.baseUrl.trim()) {
      setSaveNotice('请先填写接口地址（Base URL）再拉取模型列表');
      return;
    }
    const headers = parseHeadersSafe();
    if (!headers) {
      setSaveNotice('自定义请求头 JSON 格式有误，请修正后再拉取模型');
      return;
    }
    setFetchingModels(true);
    setSaveNotice(null);
    try {
      const res = await fetchProviderModels({ ...draft, extraHeaders: headers });
      setModelFetchMeta((prev) => ({
        ...prev,
        [draft.id]: { ok: res.ok, latencyMs: res.latencyMs, error: res.error },
      }));
      if (res.ok) {
        setModelsByProfile((prev) => ({ ...prev, [draft.id]: res.models }));
      }
    } finally {
      setFetchingModels(false);
    }
  };

  const handleSave = async () => {
    if (!draft) return;
    if (!draft.name.trim() || !draft.baseUrl.trim()) {
      setSaveNotice('配置名称和 Base URL 为必填项');
      return;
    }
    const temp = parseTemperatureSafe();
    if (!temp.valid) {
      setSaveNotice('温度留空表示不传，填写时须在 0 到 2 之间');
      return;
    }
    const headers = parseHeadersSafe();
    if (!headers) {
      setSaveNotice('自定义请求头必须是合法 JSON 对象，例如 {"HTTP-Referer": "https://example.com"}');
      return;
    }
    setSaving(true);
    try {
      await onSaveProvider({
        ...draft,
        temperature: temp.value,
        extraHeaders: headers,
      });
      setSaveNotice('配置已保存至本地 SQLite（密钥仅保存在本机，不会提交 Git）');
    } finally {
      setSaving(false);
    }
  };

  const handlePing = async (modelToTest?: string) => {
    if (!draft) return;
    const headers = parseHeadersSafe();
    if (!headers) {
      setSaveNotice('自定义请求头 JSON 格式有误，请修正后再测速');
      return;
    }
    const temp = parseTemperatureSafe();
    setPinging(true);
    setPingResult(null);
    try {
      const res = await pingAiProvider(
        {
          ...draft,
          temperature: temp.valid ? temp.value : draft.temperature,
          extraHeaders: headers,
        },
        modelToTest
      );
      setPingResult(res);
    } finally {
      setPinging(false);
    }
  };

  /** 看图模型单独测：真的发一张写着数字的小图，确认模型能读图 */
  const handleVisionPing = async () => {
    if (!draft) return;
    const headers = parseHeadersSafe();
    if (!headers) {
      setSaveNotice('自定义请求头 JSON 格式有误，请修正后再测速');
      return;
    }
    const temp = parseTemperatureSafe();
    setPinging(true);
    setPingResult(null);
    try {
      const res = await pingVisionProvider(
        {
          ...draft,
          temperature: temp.valid ? temp.value : draft.temperature,
          extraHeaders: headers,
        },
        draft.visionModel
      );
      setPingResult(res);
    } finally {
      setPinging(false);
    }
  };

  const handleDelete = async () => {
    if (!draft) return;
    if (providers.length <= 1) {
      setSaveNotice('至少需保留 1 组模型配置');
      setConfirmDeleteOpen(false);
      return;
    }
    const idToRemove = draft.id;
    await onDeleteProvider(idToRemove);
    setConfirmDeleteOpen(false);
    const next = providers.find((p) => p.id !== idToRemove);
    if (next) setSelectedId(next.id);
  };

  const isExisting = draft ? providers.some((p) => p.id === draft.id) : false;
  const fetchedModels = draft ? modelsByProfile[draft.id] || [] : [];
  const fetchMeta = draft ? modelFetchMeta[draft.id] : undefined;

  // 「更多设置」只按已保存的内容决定初始是否展开，之后开合交给用户
  const savedDraft = draft ? providers.find((p) => p.id === draft.id) : undefined;
  const moreOpenAtStart = Boolean(
    savedDraft &&
      (Object.keys(savedDraft.extraHeaders || {}).length > 0 || savedDraft.notes.trim())
  );

  return (
    <Drawer
      width={980}
      label="模型接入"
      title="接入模型"
      note="任何兼容 OpenAI 协议的服务都能接，对话和看体检报告可以各用各的。"
      onClose={onClose}
    >
      <div className="drawer-body">
        {/* 离线兜底开关 */}
        <div className="flex flex-wrap items-center justify-between gap-x-8 gap-y-3 border-b border-[var(--line)] pb-5">
          <div className="min-w-0 flex-1 basis-[22em]">
            <div className="font-semibold">离线演示</div>
            <div className="text-[var(--ink-2)]">
              没填密钥或现场断网时，改用本机的抽取规则和官方体检样本，流程照样走完。
            </div>
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={offlineFallback}
            onClick={() =>
              onUpdateSettings({
                offline_fallback_enabled: offlineFallback ? 'false' : 'true',
              })
            }
            className="switch"
          >
            {offlineFallback ? '已开启' : '已关闭'}
          </button>
        </div>

        {/* 语音输入：使用“对话在用”那组的接口地址与密钥，只需填语音识别模型名 */}
        <div className="flex flex-wrap items-end justify-between gap-x-8 gap-y-3 border-b border-[var(--line)] py-5">
          <div className="min-w-0 flex-1 basis-[22em]">
            <div className="font-semibold">语音输入</div>
            <div className="text-[var(--ink-2)]">
              用“对话在用”那组的接口和密钥调用语音识别。阿里云百炼留空即默认 qwen3-asr-flash；其他服务填写其支持 OpenAI
              兼容方式的语音模型，留空则不显示麦克风。
            </div>
          </div>
          <label className="box min-w-[16em]">
            <span>语音识别模型</span>
            <input
              key={settings.asr_model ?? ''}
              type="text"
              defaultValue={settings.asr_model ?? ''}
              placeholder="qwen3-asr-flash"
              onBlur={(e) => {
                const next = e.target.value.trim();
                if (next !== (settings.asr_model ?? '')) void onUpdateSettings({ asr_model: next });
              }}
              className="inp"
            />
          </label>
        </div>

        <div className="mt-8 grid grid-cols-1 gap-x-12 gap-y-10 min-[900px]:grid-cols-[calc(250*var(--u))_minmax(0,1fr)]">
          {/* 左栏：已保存的配置 */}
          <div className="min-w-0">
            <div className="flex items-center justify-between gap-3">
              <span className="text-[var(--ink-2)]">已保存 {providers.length} 组</span>
              <button type="button" onClick={handleCreateNew} className="link">
                新增
              </button>
            </div>
            <div className="mt-3 space-y-5">
              {providers.map((p) => {
                const isSelected = p.id === selectedId;
                const isChat = p.id === activeChatId;
                const isVision = p.id === activeVisionId;
                const hasKey = Boolean(p.apiKey.trim());
                const status = [
                  isChat ? '对话在用' : null,
                  isVision ? '看报告在用' : null,
                  hasKey ? null : '未填密钥',
                ]
                  .filter(Boolean)
                  .join('，');
                return (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => setSelectedId(p.id)}
                    aria-current={isSelected ? 'page' : undefined}
                    className="navitem w-full !items-start text-left"
                  >
                    <span className="dot mt-[calc(7*var(--u))]" />
                    <span className="min-w-0 flex-1">
                      <span className={`block truncate ${isSelected ? 'font-semibold' : ''}`}>
                        {p.name}
                      </span>
                      <span className="block truncate text-note font-normal text-[var(--ink-2)]">
                        {p.chatModel || p.visionModel || '未指定模型'}
                      </span>
                      {status && (
                        <span className="block whitespace-normal text-note font-normal text-[var(--ink-2)]">
                          {status}
                        </span>
                      )}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* 右栏：当前这组的详情 */}
          <div className="min-w-0">
            {!draft ? (
              <p className="text-[var(--ink-2)]">请在左侧选择或新建一组配置。</p>
            ) : (
              <>
                <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-3">
                  <div className="flex flex-wrap items-center gap-3">
                    <button
                      type="button"
                      disabled={!isExisting}
                      onClick={() => onUpdateSettings({ active_chat_provider_id: draft.id })}
                      className={`btn btn-sm ${activeChatId === draft.id ? 'btn-solid' : ''}`}
                    >
                      {activeChatId === draft.id ? '对话在用' : '用于对话'}
                    </button>
                    <button
                      type="button"
                      disabled={!isExisting}
                      onClick={() => onUpdateSettings({ active_vision_provider_id: draft.id })}
                      className={`btn btn-sm ${activeVisionId === draft.id ? 'btn-solid' : ''}`}
                    >
                      {activeVisionId === draft.id ? '看报告在用' : '用于看体检报告'}
                    </button>
                  </div>
                  {isExisting && (
                    <button
                      type="button"
                      onClick={() => {
                        if (providers.length <= 1) {
                          setSaveNotice('至少需保留 1 组模型配置');
                          return;
                        }
                        setConfirmDeleteOpen(true);
                      }}
                      className="link text-alarm"
                    >
                      删除
                    </button>
                  )}
                </div>

                <div className="mt-6 grid grid-cols-1 gap-x-10 gap-y-6 sm:grid-cols-2">
                  <label className="box">
                    <span>配置名称 *</span>
                    <input
                      type="text"
                      value={draft.name}
                      onChange={(e) => setDraft({ ...draft, name: e.target.value })}
                      placeholder="例如：DeepSeek 官方、硅基流动"
                      className="inp"
                    />
                  </label>
                  <label className="box">
                    <span>服务商</span>
                    <input
                      type="text"
                      value={draft.vendor}
                      onChange={(e) => setDraft({ ...draft, vendor: e.target.value })}
                      placeholder="DeepSeek、DashScope、Custom"
                      className="inp"
                    />
                  </label>

                  <label className="box sm:col-span-2">
                    <span>接口地址（Base URL）*</span>
                    <input
                      type="url"
                      value={draft.baseUrl}
                      onChange={(e) => setDraft({ ...draft, baseUrl: e.target.value })}
                      placeholder="https://api.deepseek.com/v1"
                      className="inp"
                    />
                    <span className="mt-1">自动拼接 /models 与 /chat/completions</span>
                  </label>

                  <label className="box sm:col-span-2">
                    <span>API Key</span>
                    <div className="relative">
                      <input
                        type={showKey ? 'text' : 'password'}
                        value={draft.apiKey}
                        onChange={(e) => setDraft({ ...draft, apiKey: e.target.value })}
                        placeholder="sk-..."
                        className="inp pr-10"
                      />
                      <button
                        type="button"
                        onClick={() => setShowKey((v) => !v)}
                        className="absolute right-0 top-0 grid h-10.5 w-9 place-items-center text-[var(--ink-2)] hover:text-[var(--color-ink)]"
                        aria-label={showKey ? '隐藏密钥' : '显示密钥'}
                      >
                        {showKey ? (
                          <EyeOff className="size-4.5" strokeWidth={1.8} />
                        ) : (
                          <Eye className="size-4.5" strokeWidth={1.8} />
                        )}
                      </button>
                    </div>
                    <span className="mt-1">只存在这台电脑上，不会进代码仓库</span>
                  </label>

                  {/* 拉取该 API Key 可用的远端模型列表 */}
                  <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 border-t border-[var(--line)] pt-5 sm:col-span-2">
                    <div className="min-w-0 flex-1 text-note text-[var(--ink-2)]">
                      {fetchMeta ? (
                        fetchMeta.ok ? (
                          <div className="note" data-ok="true">
                            <span>
                              已拉取 {fetchedModels.length} 个模型（{fetchMeta.latencyMs} 毫秒），点下方下拉搜选，也支持手填
                            </span>
                          </div>
                        ) : (
                          <div className="note" data-ok="false">
                            <span className="break-all">
                              拉取失败：{fetchMeta.error || '网关未开放 /models'}（仍可手动填写模型 ID）
                            </span>
                          </div>
                        )
                      ) : (
                        '填完接口地址与 API Key 后，拉取可用模型列表直接点选，避免手输拼错。'
                      )}
                    </div>
                    <button
                      type="button"
                      disabled={fetchingModels}
                      onClick={handleFetchModels}
                      className="btn btn-sm"
                    >
                      {fetchingModels
                        ? '正在拉取…'
                        : fetchedModels.length > 0
                          ? '重新拉取模型'
                          : '拉取模型列表'}
                    </button>
                  </div>

                  <div className="box">
                    <span>对话模型（请求模型 ID）</span>
                    <ModelComboBox
                      value={draft.chatModel}
                      onChange={(chatModel) => setDraft({ ...draft, chatModel })}
                      models={fetchedModels}
                      placeholder="deepseek-chat、qwen-plus"
                      aria-label="对话模型"
                    />
                  </div>
                  <div className="box">
                    <span>看报告的模型（可选，需支持图片）</span>
                    <ModelComboBox
                      value={draft.visionModel}
                      onChange={(visionModel) => setDraft({ ...draft, visionModel })}
                      models={fetchedModels}
                      preferVision
                      menuAlign="right"
                      placeholder="qwen-vl-max、gemini-2.5-flash"
                      aria-label="看报告的模型"
                    />
                  </div>

                  <div className="grid grid-cols-1 gap-x-8 gap-y-6 sm:col-span-2 sm:grid-cols-3">
                    <label className="box">
                      <span>温度（可选）</span>
                      <input
                        type="text"
                        inputMode="decimal"
                        value={temperatureText}
                        onChange={(e) => setTemperatureText(e.target.value)}
                        placeholder="留空不传"
                        className="inp"
                      />
                      <span className="mt-1">思考模型请留空</span>
                    </label>
                    <div className="box">
                      <span>思考强度（标准）</span>
                      <SelectMenu
                        value={draft.reasoningEffort || ''}
                        options={REASONING_EFFORT_OPTIONS}
                        onChange={(val) =>
                          setDraft({ ...draft, reasoningEffort: val as ReasoningEffort })
                        }
                        aria-label="思考强度"
                      />
                      <span className="mt-1">默认不传，兼容各网关</span>
                    </div>
                    <label className="box">
                      <span>超时（秒）</span>
                      <input
                        type="number"
                        min="5"
                        max="180"
                        value={draft.timeoutSecs}
                        onChange={(e) =>
                          setDraft({ ...draft, timeoutSecs: Number(e.target.value) || 45 })
                        }
                        className="inp"
                      />
                      <span className="mt-1">单次请求等待上限</span>
                    </label>
                  </div>
                </div>

                <details key={draft.id} open={moreOpenAtStart} className="mt-6">
                  <summary className="link w-fit cursor-pointer list-none">更多设置</summary>
                  <div className="mt-4 space-y-6">
                    <label className="box">
                      <span>额外请求头（JSON，可选，如 OpenRouter 的 HTTP-Referer、X-Title）</span>
                      <textarea
                        rows={3}
                        value={extraHeadersText}
                        onChange={(e) => setExtraHeadersText(e.target.value)}
                        className="inp"
                      />
                    </label>
                    <label className="box">
                      <span>备注</span>
                      <input
                        type="text"
                        value={draft.notes}
                        onChange={(e) => setDraft({ ...draft, notes: e.target.value })}
                        placeholder="记录用途或额度说明"
                        className="inp"
                      />
                    </label>
                  </div>
                </details>
              </>
            )}
          </div>
        </div>
      </div>

      {draft && (
        <div className="drawer-foot flex-wrap">
          {(saveNotice || pingResult) && (
            <div className="basis-full space-y-2">
              {saveNotice &&
                (saveNotice.startsWith('尚未保存') ? (
                  <p role="status" className="text-[var(--ink-2)]">
                    {saveNotice}
                  </p>
                ) : (
                  <p
                    className="note"
                    role="status"
                    data-ok={saveNotice.startsWith('配置已保存')}
                  >
                    <span>{saveNotice}</span>
                  </p>
                ))}
              {pingResult && (
                <div className="note" role="status" data-ok={pingResult.ok}>
                  <div className="min-w-0">
                    <div>
                      {'visionVerified' in pingResult
                        ? pingResult.ok
                          ? `看图正常：模型读出了测试图片里的数字，用时 ${pingResult.latencyMs} 毫秒`
                          : pingResult.status === 200
                            ? '模型能连上，但看不懂图片'
                            : `看图测试失败（HTTP ${pingResult.status}）`
                        : pingResult.ok
                          ? `连接正常，用时 ${pingResult.latencyMs} 毫秒（HTTP ${pingResult.status}）`
                          : `连接失败（HTTP ${pingResult.status}）`}
                    </div>
                    {pingResult.error && (
                      <div className="break-all text-note text-[var(--ink-2)]">
                        {pingResult.error}
                      </div>
                    )}
                  </div>
                </div>
              )}
            </div>
          )}
          <div className="flex flex-wrap items-center gap-3">
            <button
              type="button"
              disabled={pinging}
              onClick={() => handlePing(draft.chatModel || draft.visionModel)}
              className="btn"
            >
              {pinging ? '正在测试…' : '测试对话连通'}
            </button>
            {draft.visionModel.trim() && (
              <button
                type="button"
                disabled={pinging}
                onClick={handleVisionPing}
                className="btn"
              >
                {pinging ? '正在测试…' : '测试看图模型'}
              </button>
            )}
          </div>
          <button type="button" disabled={saving} onClick={handleSave} className="btn btn-solid">
            {saving ? '正在保存…' : '保存配置'}
          </button>
        </div>
      )}

      <ConfirmDialog
        open={confirmDeleteOpen && Boolean(draft)}
        title="删除模型配置"
        description={draft ? `确认删除「${draft.name}」吗？删除后该组接口地址与密钥将从本机移除。` : ''}
        confirmText="确认删除"
        danger
        onConfirm={handleDelete}
        onCancel={() => setConfirmDeleteOpen(false)}
      />
    </Drawer>
  );
}
