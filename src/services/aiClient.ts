import { invoke } from '@tauri-apps/api/core';
import {
  collectRuleDiseaseNames,
  detectDiseases,
  mergeExtractedDiseases,
} from '@/core/diseaseMentions';
import { maskPhonesInText, normalizeDiseaseName } from '@/core/normalizer';
import {
  buildLocalReadNotice,
  buildOfficialExamFacts,
  extractExamMeasurements,
  extractNumberedFindings,
  isOfficialExamReport,
} from '@/core/examReport';
import { acceptRestyled, buildRestylePrompt, styleReply, type Persona } from '@/core/persona';
import { sanitizeRemoteFacts } from '@/core/remoteFacts';
import { extractFactsFromUserText } from '@/core/stateMachine';
import type { AiProviderProfile, AiRemoteModel, CustomerFacts, ReplyAsk, RuleRecord } from '@/core/types';
import { isTauriRuntime } from './repository';

export interface AiProxyResult {
  ok: boolean;
  status: number;
  latencyMs: number;
  body: Record<string, unknown> | null;
  error?: string | null;
}

export interface AiModelListResult {
  ok: boolean;
  status: number;
  latencyMs: number;
  models: AiRemoteModel[];
  error?: string | null;
}

export interface LlmSlotExtractionResult {
  usedRemoteAi: boolean;
  providerLabel: string;
  factsPatch: Partial<CustomerFacts>;
  warning?: string;
  /** 识别不完整时须展示给用户的提示 */
  reviewNotice?: string;
}

function normalizeBearerToken(apiKey: string): string {
  return apiKey
    .trim()
    .replace(/^['"]+|['"]+$/g, '')
    .trim()
    .replace(/^(?:bearer\s+)+/i, '')
    .trim();
}

function normalizeBaseUrl(baseUrl: string): string {
  const trimmed = baseUrl.trim().replace(/\/+$/, '');
  if (trimmed.endsWith('/chat/completions')) {
    return trimmed.slice(0, -'/chat/completions'.length).replace(/\/+$/, '');
  }
  if (trimmed.endsWith('/models')) {
    return trimmed.slice(0, -'/models'.length).replace(/\/+$/, '');
  }
  return trimmed;
}

function normalizeCompletionsUrl(baseUrl: string): string {
  const trimmed = baseUrl.trim().replace(/\/+$/, '');
  return trimmed.endsWith('/chat/completions')
    ? trimmed
    : `${normalizeBaseUrl(trimmed)}/chat/completions`;
}

export function normalizeModelsUrl(baseUrl: string): string {
  const trimmed = baseUrl.trim().replace(/\/+$/, '');
  return trimmed.endsWith('/models') ? trimmed : `${normalizeBaseUrl(trimmed)}/models`;
}

function extractModelsFromPayload(body: unknown): AiRemoteModel[] {
  const obj = body && typeof body === 'object' ? (body as Record<string, unknown>) : null;
  const rawList = Array.isArray(obj?.data)
    ? obj.data
    : Array.isArray(obj?.models)
      ? obj.models
      : Array.isArray(body)
        ? body
        : [];

  const seen = new Set<string>();
  const models: AiRemoteModel[] = [];
  for (const item of rawList) {
    let id = '';
    let ownedBy: string | null = null;
    if (typeof item === 'string') {
      id = item.trim();
    } else if (item && typeof item === 'object') {
      const rec = item as Record<string, unknown>;
      id = String(rec.id || rec.name || '').trim();
      const rawOwner = rec.owned_by ?? rec.ownedBy;
      if (typeof rawOwner === 'string' && rawOwner.trim()) {
        ownedBy = rawOwner.trim();
      }
    }
    if (!id || seen.has(id)) continue;
    seen.add(id);
    models.push({ id, ownedBy });
  }
  models.sort((a, b) => a.id.toLowerCase().localeCompare(b.id.toLowerCase()));
  return models;
}

/**
 * 构建发往 /chat/completions 的请求体：
 * - temperature 为 null 时不发送，避免推理/思考模型直接报 HTTP 400；
 * - reasoningEffort 为空时不发送，默认跟随模型行为。
 */
export function buildChatCompletionPayload(
  profile: AiProviderProfile,
  model: string,
  messages: unknown[]
): Record<string, unknown> {
  const payload: Record<string, unknown> = {
    model,
    messages,
  };
  if (typeof profile.temperature === 'number' && Number.isFinite(profile.temperature)) {
    payload.temperature = profile.temperature;
  }
  const effort = (profile.reasoningEffort || '').trim();
  if (effort) {
    payload.reasoning_effort = effort;
  }
  return payload;
}

/**
 * 统一 OpenAI-Compatible 底层请求发送（Tauri 下走 Rust reqwest 零 CORS；浏览器下走 fetch + 超时中止）
 */
export async function sendOpenAiCompatibleChat(
  profile: AiProviderProfile,
  payload: Record<string, unknown>
): Promise<AiProxyResult> {
  if (!profile.baseUrl.trim()) {
    return { ok: false, status: 0, latencyMs: 0, body: null, error: '未填写 Base URL' };
  }

  const timeoutSecs = Math.max(5, Math.min(180, Number(profile.timeoutSecs) || 45));

  if (isTauriRuntime()) {
    return invoke<AiProxyResult>('ai_chat_completion', {
      request: {
        baseUrl: profile.baseUrl,
        apiKey: profile.apiKey,
        payload,
        timeoutSecs,
        extraHeaders: profile.extraHeaders || {},
      },
    });
  }

  const url = normalizeCompletionsUrl(profile.baseUrl);
  const start = performance.now();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutSecs * 1000);
  try {
    const headers: Record<string, string> = {
      Accept: 'application/json',
      'Content-Type': 'application/json',
      ...(profile.extraHeaders || {}),
    };
    const token = normalizeBearerToken(profile.apiKey);
    if (token) {
      headers.Authorization = `Bearer ${token}`;
    }
    const resp = await fetch(url, {
      method: 'POST',
      headers,
      body: JSON.stringify(payload),
      signal: controller.signal,
    });
    const latencyMs = Math.round(performance.now() - start);
    const raw = await resp.text();
    let body: Record<string, unknown> | null = null;
    try {
      body = JSON.parse(raw) as Record<string, unknown>;
    } catch {
      body = { rawText: raw };
    }
    const errObj = body?.error as { message?: string } | undefined;
    return {
      ok: resp.ok,
      status: resp.status,
      latencyMs,
      body,
      error: resp.ok ? null : errObj?.message || `HTTP ${resp.status}`,
    };
  } catch (err) {
    const isAbort = err instanceof Error && err.name === 'AbortError';
    return {
      ok: false,
      status: 0,
      latencyMs: Math.round(performance.now() - start),
      body: null,
      error: isAbort
        ? `请求超时（超过 ${timeoutSecs} 秒）`
        : err instanceof Error
          ? err.message
          : String(err),
    };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * 拉取当前 Base URL + API Key 可用的远端模型列表（GET /models）
 */
export async function fetchProviderModels(profile: AiProviderProfile): Promise<AiModelListResult> {
  if (!profile.baseUrl.trim()) {
    return { ok: false, status: 0, latencyMs: 0, models: [], error: '请先填写接口地址（Base URL）' };
  }

  if (isTauriRuntime()) {
    return invoke<AiModelListResult>('ai_list_models', {
      baseUrl: profile.baseUrl,
      apiKey: profile.apiKey,
      extraHeaders: profile.extraHeaders || {},
    });
  }

  const url = normalizeModelsUrl(profile.baseUrl);
  const start = performance.now();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 20_000);
  try {
    const headers: Record<string, string> = {
      Accept: 'application/json',
      ...(profile.extraHeaders || {}),
    };
    const token = normalizeBearerToken(profile.apiKey);
    if (token) {
      headers.Authorization = `Bearer ${token}`;
    }
    const resp = await fetch(url, {
      method: 'GET',
      headers,
      signal: controller.signal,
    });
    const latencyMs = Math.round(performance.now() - start);
    const raw = await resp.text();
    let parsed: unknown = null;
    try {
      parsed = JSON.parse(raw);
    } catch {
      parsed = { rawText: raw };
    }
    if (!resp.ok) {
      const errObj =
        parsed && typeof parsed === 'object'
          ? (parsed as { error?: { message?: string } }).error
          : undefined;
      return {
        ok: false,
        status: resp.status,
        latencyMs,
        models: [],
        error: errObj?.message || `HTTP ${resp.status}`,
      };
    }
    const models = extractModelsFromPayload(parsed);
    if (models.length === 0) {
      return {
        ok: false,
        status: resp.status,
        latencyMs,
        models: [],
        error: '接口返回成功，但未解析到任何可用模型 ID，仍可手动填写',
      };
    }
    return { ok: true, status: resp.status, latencyMs, models, error: null };
  } catch (err) {
    const isAbort = err instanceof Error && err.name === 'AbortError';
    return {
      ok: false,
      status: 0,
      latencyMs: Math.round(performance.now() - start),
      models: [],
      error: isAbort
        ? '拉取模型列表超时（超过 20 秒）'
        : err instanceof Error
          ? err.message
          : String(err),
    };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * 类 CC-Switch 一键测速连通性检测（不强传 temperature / max_tokens，兼容推理模型）
 */
export async function pingAiProvider(
  profile: AiProviderProfile,
  targetModel?: string
): Promise<AiProxyResult> {
  const model = (targetModel || profile.chatModel || profile.visionModel || '').trim();
  if (!model) {
    return { ok: false, status: 0, latencyMs: 0, body: null, error: '请先填写或选择模型名称（Model ID）' };
  }
  const effort = (profile.reasoningEffort || '').trim() || null;
  if (isTauriRuntime()) {
    return invoke<AiProxyResult>('ai_ping_provider', {
      baseUrl: profile.baseUrl,
      apiKey: profile.apiKey,
      model,
      reasoningEffort: effort,
      extraHeaders: profile.extraHeaders || {},
    });
  }
  const payload: Record<string, unknown> = {
    model,
    messages: [{ role: 'user', content: 'Reply with OK' }],
  };
  if (effort) {
    payload.reasoning_effort = effort;
  }
  return sendOpenAiCompatibleChat(profile, payload);
}

/** 看图探针：一张写着 742 的 120×56 小图，用来确认模型真的能读图，而不只是能回复文字 */
const VISION_PROBE_PNG =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAHgAAAA4CAAAAAATV2NiAAAClElEQVR42u2YQUgUYRTHf7vGulFJ7SEypCU29eAhK0Ktm3SoDalDHroZxAp2MAgLlNo8VRDhoQ4bWAhFlJfAjJagFJMOBibUyQRrA1mVYnV1W1v7OkzNzOqMM+5MdPne7f/em/eb9+b7Zr9Zj+D/mBcJlmAJlmAJluB1gp95Vtn1vIRRn8fjqdX0zK2G4GZ/6aG2UZtkYWx9qzOv6eOZKoAaVbb71LzwlLBhGwqcVPtHvUofHdbE8+qh8n/2jAe78mTTsF4ljy26OerSSS2aCiq+P6N+uTK303rUtjv29wc10fo5LxYD4GB8ZvZFNQD3C+9YbyM+IKZzPP17sdJx1g+wNyuEEOldACQsi9oAp0JAWOdIbs8HjwHQrQSVTTfixqpumYAtMZ0jMg2UfVV1UfN0Mjldo4hKADa5MOo4wA2d4x7AkYt5+1izRwDelPNRZ/YAoazmmCwBtiYumYCbAWpdWNVdn4Co9l4STXPA7TKT9KkHAKedr+pUAKjIaY6bAI1CGHe8HAbYmRGORx0FuKvpD35gx6wZOALAE+EYvBgAti2oemkfQL8wBv9qAeCMcA7uBjiv6Q6AiDAGL58F4HDGBfB+gHeqfFsEhOaNwUuNANSlhHPwGECFKhfKAe8bYQjOHAegfl64AO4AuKDKAaNt0avE0vUAnPphj2uxj3sBwtrWM8/MnngFcO5xMc6OPkIIIcYBirW31mvTjnMNAFwRtm3NjgcADvhs3H5rH8DVTpeOt4MAdTaq9NwBOBldz+lprXFUAvQYx/SrOlGysuqQo1H/nACosr75y3PufkmM5wB2W9ZQfpFcBH8B2BiwrPEw5zL4G4A1l7jbH23fAfzWNd4XAvbIvxQlWIIlWIIl2Mx+Awiiu156/uRiAAAAAElFTkSuQmCC';
const VISION_PROBE_ANSWER = '742';

export interface VisionPingResult extends AiProxyResult {
  /** 模型读出了探针图片里的数字 */
  visionVerified: boolean;
  /** 模型原话（截断），便于判断是“看不见图”还是“答非所问” */
  reply: string;
}

/**
 * 真正发一张小图片测试看图模型：只回复文字的模型会被识别出来，
 * 而不是像纯文字测速那样一律显示“连接正常”。
 */
export async function pingVisionProvider(
  profile: AiProviderProfile,
  targetModel?: string
): Promise<VisionPingResult> {
  const model = (targetModel || profile.visionModel || '').trim();
  if (!model) {
    return {
      ok: false,
      status: 0,
      latencyMs: 0,
      body: null,
      error: '请先填写看报告的模型',
      visionVerified: false,
      reply: '',
    };
  }
  const res = await sendOpenAiCompatibleChat(
    profile,
    buildChatCompletionPayload(profile, model, [
      {
        role: 'user',
        content: [
          { type: 'text', text: '图片里写的是什么数字？只回答这个数字，不要其他文字。' },
          { type: 'image_url', image_url: { url: VISION_PROBE_PNG } },
        ],
      },
    ])
  );
  if (!res.ok) {
    return { ...res, visionVerified: false, reply: '' };
  }
  const reply = stripThinkBlocks(extractFirstMessageContent(res.body)).trim();
  const visionVerified = reply.replace(/\s+/g, '').includes(VISION_PROBE_ANSWER);
  return {
    ...res,
    ok: visionVerified,
    visionVerified,
    reply: reply.slice(0, 40),
    error: visionVerified
      ? null
      : `模型有回复（“${reply.slice(0, 30) || '空'}”），但没读出测试图片里的数字 ${VISION_PROBE_ANSWER}，可能不支持看图`,
  };
}

export interface TranscriptionResult {
  ok: boolean;
  text: string;
  latencyMs: number;
  error: string | null;
}

/**
 * 语音转文字：走与对话相同的 OpenAI 兼容 /chat/completions 通道（百炼 qwen-audio-3.0-asr-flash 等），
 * 音频以 input_audio 的 data URL 传入，桌面端沿用现有 Rust 代理，无需新增接口。
 * - hotwords：病名等专业词作为识别上下文，提高“甲状腺结节”“TI-RADS”这类词的识别率；
 * - asr_options.enable_itn：把“一百五十”转成“150”，后续抽取更准确。
 * 带上下文被服务拒绝时自动去掉上下文重试一次。
 */
export async function transcribeAudioWithProvider(params: {
  profile: AiProviderProfile;
  model: string;
  audioDataUrl: string;
  hotwords?: string[];
}): Promise<TranscriptionResult> {
  const { profile, model, audioDataUrl, hotwords = [] } = params;
  const buildPayload = (withContext: boolean) => ({
    model,
    stream: false,
    messages: [
      ...(withContext && hotwords.length > 0
        ? [{ role: 'system', content: [{ type: 'text', text: `可能出现的专业词：${hotwords.join('、')}` }] }]
        : []),
      { role: 'user', content: [{ type: 'input_audio', input_audio: { data: audioDataUrl } }] },
    ],
    asr_options: { enable_itn: true },
  });

  let resp = await sendOpenAiCompatibleChat(profile, buildPayload(true));
  if (!resp.ok && hotwords.length > 0 && resp.status >= 400 && resp.status < 500) {
    resp = await sendOpenAiCompatibleChat(profile, buildPayload(false));
  }
  if (!resp.ok) {
    return { ok: false, text: '', latencyMs: resp.latencyMs, error: resp.error || `HTTP ${resp.status}` };
  }
  const text = stripThinkBlocks(extractFirstMessageContent(resp.body)).trim();
  return text
    ? { ok: true, text, latencyMs: resp.latencyMs, error: null }
    : { ok: false, text: '', latencyMs: resp.latencyMs, error: '没有识别出文字，请靠近麦克风再说一次' };
}

/**
 * 报告识别的病名防线：只保留在报告原文（阳性结论 + PDF 文本层）里找得到依据的病名。
 * 实测 qwen3-vl-plus 会照抄提示词里的示例，凭空列出“高血压、甲状腺结节”，必须拦下。
 */
export function keepDiseasesBackedByReport(
  diseases: string[],
  evidenceParts: string[],
  knownDiseases: string[] = []
): { kept: string[]; dropped: string[] } {
  const evidence = evidenceParts.filter(Boolean).join('\n');
  if (!evidence.trim()) return { kept: diseases, dropped: [] };
  const detected = new Set(detectDiseases(evidence, knownDiseases).map((d) => normalizeDiseaseName(d)));
  const kept: string[] = [];
  const dropped: string[] = [];
  for (const d of diseases) {
    const norm = normalizeDiseaseName(d);
    if (evidence.includes(d) || evidence.includes(norm) || detected.has(norm)) {
      kept.push(d);
    } else {
      dropped.push(d);
    }
  }
  return { kept, dropped };
}

function extractFirstMessageContent(body: Record<string, unknown> | null): string {
  if (!body) return '';
  const choices = body.choices as
    | Array<{ message?: { content?: string | Array<{ type?: string; text?: string }> } }>
    | undefined;
  const content = choices?.[0]?.message?.content;
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) {
    return content
      .map((part) => (part && typeof part.text === 'string' ? part.text : ''))
      .join('\n');
  }
  return '';
}

/**
 * 剥离思考模型可能混入正文的 <think>...</think> 块，防止草稿中的大括号污染 JSON 解析
 */
export function stripThinkBlocks(raw: string): string {
  let cleaned = raw.replace(/<think\b[^>]*>[\s\S]*?<\/think>/gi, '').trim();
  // 若出现未闭合的 <think> 且之前已有主体内容，截断尾部思考碎片
  const unclosedIdx = cleaned.search(/<think\b[^>]*>/i);
  if (unclosedIdx > 0) {
    cleaned = cleaned.slice(0, unclosedIdx).trim();
  }
  return cleaned;
}

export function parseJsonFromLlmText(raw: string): Record<string, unknown> | null {
  const cleaned = stripThinkBlocks(raw).trim();
  if (!cleaned) return null;
  const fenced = /```(?:json)?\s*([\s\S]*?)```/i.exec(cleaned);
  const candidate = fenced ? fenced[1].trim() : cleaned;
  try {
    const obj = JSON.parse(candidate);
    return obj && typeof obj === 'object' && !Array.isArray(obj)
      ? (obj as Record<string, unknown>)
      : null;
  } catch {
    const start = candidate.indexOf('{');
    const end = candidate.lastIndexOf('}');
    if (start >= 0 && end > start) {
      try {
        const obj = JSON.parse(candidate.slice(start, end + 1));
        return obj && typeof obj === 'object' && !Array.isArray(obj)
          ? (obj as Record<string, unknown>)
          : null;
      } catch {
        return null;
      }
    }
    return null;
  }
}

/**
 * 利用云端 LLM 进行自然语言槽位抽取（严格红线：绝不让 LLM 给出任何核保结论！）
 */
export async function extractSlotsWithProvider(params: {
  profile: AiProviderProfile | null;
  offlineFallbackEnabled: boolean;
  userText: string;
  currentFacts: CustomerFacts;
  productName: string;
  /** 当前规则库，本地抽取据此识别疾病；必填，漏传会认不出后台新增的疾病 */
  rules: RuleRecord[];
}): Promise<LlmSlotExtractionResult> {
  const { profile, offlineFallbackEnabled, userText, currentFacts, productName, rules } = params;
  // 先执行本地确定性抽取作为底盘保障
  const localPatch = extractFactsFromUserText(
    userText,
    currentFacts,
    collectRuleDiseaseNames(rules)
  );

  if (!profile || !profile.apiKey.trim() || !profile.chatModel.trim()) {
    return {
      usedRemoteAi: false,
      providerLabel: offlineFallbackEnabled ? '本地确定性抽取（离线兜底）' : '本地抽取（未配置 Key）',
      factsPatch: localPatch,
    };
  }

  const systemPrompt = [
    '你是保险智能预核保系统的“结构化信息抽取器”。',
    '核心红线：你只负责把用户话语抽取成 JSON 槽位，绝对不要做任何核保结论（不要判断标体/加费/除外/延期/拒保）。',
    '严禁将“吸烟”“抽烟”“饮酒”“喝酒”等生活习惯写入 diseases 数组，它们只填写在 smoking / drinking 字段中；“肥胖”“超重”“BMI偏高”等体格描述请填在 bmi 字段，不要写入 diseases。',
    '只输出严格 JSON，不要输出任何额外解释。可抽取的字段如下（仅返回用户本次明确提到或可确定推断的键，未提及的键省略）：',
    JSON.stringify({
      customerName: 'string',
      age: 'number',
      gender: '男 | 女',
      occupationName: 'string',
      occupationClass: '1-6整数',
      heightCm: 'number',
      weightKg: 'number',
      bmi: 'number',
      smoking: '是 | 否',
      drinking: '是 | 否',
      hasMedicalHistory: 'boolean',
      diseases: ['标准中文疾病名数组，如 脂肪肝、高血压、甲状腺结节、肾囊肿、肠息肉（不含吸烟饮酒）'],
      removedDiseases: ['已有槽位里登记过、但用户这次明确说没有、误诊或说错了的疾病'],
      diseaseSeverity: '轻度 | 中度 | 重度',
      diseaseGrade: '1 | 2 | 3',
      systolicBp: 'number',
      diastolicBp: 'number',
      onMedication: '是 | 否',
      hasComplications: '是 | 否',
      diagnosisYears: 'number（确诊多少年；不到 1 年填 0）',
      recentCheckNormal: '是 | 否（最近一次复查结果是否正常）',
      tiRadsGrade: '1-5整数',
      noduleMaxDiameterMm: 'number',
      fastingGlucose: 'number',
      hbvStatus: '小三阳 | 大三阳 | 病毒携带者',
      liverFunctionNormal: '是 | 否',
      isPregnant: '是 | 否',
      pregnancyComplications: '是 | 否',
      hobby: '极限运动 | 普通',
      disabilityGrade: '1-10整数',
    }),
  ].join('\n');

  // 姓名和手机号与核保无关：手机号在本机识别，两样都不随已有信息发出去
  const { customerName: _name, customerPhone: _phone, ...knownFacts } = currentFacts;
  const resp = await sendOpenAiCompatibleChat(
    profile,
    buildChatCompletionPayload(profile, profile.chatModel, [
      { role: 'system', content: systemPrompt },
      {
        role: 'user',
        content: `当前咨询产品：${productName}\n已有槽位：${JSON.stringify(knownFacts)}\n用户最新输入：${maskPhonesInText(userText)}`,
      },
    ])
  );

  if (!resp.ok) {
    return {
      usedRemoteAi: false,
      providerLabel: `${profile.name}（调用失败，已自动回退本地抽取）`,
      factsPatch: localPatch,
      warning: resp.error || `HTTP ${resp.status}`,
    };
  }

  const content = extractFirstMessageContent(resp.body);
  const parsed = parseJsonFromLlmText(content);
  if (!parsed) {
    return {
      usedRemoteAi: true,
      providerLabel: `${profile.name} / ${profile.chatModel}`,
      factsPatch: localPatch,
      warning: '模型返回非标准 JSON，已启用本地确定性解析结果兜底',
    };
  }

  // 合并策略：过滤远端误塞的生活习惯词，归一化并去重同义/大类归类疾病
  const mergedDiseases = mergeExtractedDiseases(localPatch.diseases, parsed.diseases, rules);

  const combined: Partial<CustomerFacts> = {
    ...localPatch,
    ...sanitizeRemoteFacts(parsed),
    ...(mergedDiseases.length > 0 ? { diseases: mergedDiseases } : {}),
  };
  if (mergedDiseases.length === 0) {
    delete combined.diseases;
  }
  // 用户更正掉的疾病：本地识别与大模型识别取并集；大模型同一轮又列为患有的，以患有为准
  const remoteRemoved = Array.isArray(parsed.removedDiseases) ? parsed.removedDiseases.map(String) : [];
  const stated = new Set(mergeExtractedDiseases(undefined, parsed.diseases, rules));
  const removedDiseases = Array.from(
    new Set([...(localPatch.removedDiseases || []), ...remoteRemoved.filter((d) => !stated.has(normalizeDiseaseName(d)))])
  );
  if (removedDiseases.length > 0) combined.removedDiseases = removedDiseases;
  else delete combined.removedDiseases;

  return {
    usedRemoteAi: true,
    providerLabel: `${profile.name} / ${profile.chatModel}`,
    factsPatch: combined,
  };
}

/** 改写语气只是锦上添花，不值得让客户久等 */
const RESTYLE_TIMEOUT_SECS = 8;

/**
 * 按客户选的助手风格说出这一轮的问题。
 * 标准风格不调用模型；其余风格由模型按人设改写，超时、出错或没通过检查时用写好的话术。
 */
export async function restyleReplyWithProvider(params: {
  profile: AiProviderProfile | null;
  persona: Persona;
  ask: ReplyAsk;
  /** 状态机给出的原话 */
  standardText: string;
  customerText: string;
}): Promise<string> {
  const { profile, persona, ask, standardText, customerText } = params;
  const written = styleReply(persona, ask, standardText);
  if (!persona.prompt || !profile?.apiKey.trim() || !profile.chatModel.trim()) return written;
  const resp = await sendOpenAiCompatibleChat(
    { ...profile, timeoutSecs: Math.min(profile.timeoutSecs || RESTYLE_TIMEOUT_SECS, RESTYLE_TIMEOUT_SECS) },
    buildChatCompletionPayload(profile, profile.chatModel, [
      { role: 'system', content: buildRestylePrompt(persona) },
      {
        role: 'user',
        content: `客户刚说：${maskPhonesInText(customerText)}\n原话：${standardText}\n必须保留：${ask.text ? `**${ask.text}**` : '（无）'}`,
      },
    ])
  );
  if (!resp.ok) return written;
  return acceptRestyled(stripThinkBlocks(extractFirstMessageContent(resp.body)), ask, standardText, customerText) ?? written;
}

/**
 * 体检报告（PDF 文本层 + 页面渲染图像）结构化抽取
 */
export async function extractExamReportWithProvider(params: {
  profile: AiProviderProfile | null;
  offlineFallbackEnabled: boolean;
  fileName: string;
  extractedPdfText: string;
  pageImagesBase64: string[];
  /** 可选当前规则库，用于远端返回疾病归一化去重 */
  rules?: RuleRecord[];
  /** 用户主动点击「载入官方体检样本」时为 true，直接使用预置真值，不调用远端 */
  loadOfficialSample?: boolean;
}): Promise<LlmSlotExtractionResult> {
  const {
    profile,
    offlineFallbackEnabled,
    fileName,
    extractedPdfText,
    pageImagesBase64,
    rules = [],
  } = params;

  if (params.loadOfficialSample) {
    return {
      usedRemoteAi: false,
      providerLabel: '离线演示兜底（官方爱康国宾体检报告真值解析）',
      factsPatch: buildOfficialExamFacts(),
    };
  }

  // 1) 仅当报告内容与官方《体检报告.pdf》完全吻合时，才允许使用预置真值兜底
  const isOfficialSample = isOfficialExamReport(extractedPdfText);
  const readLocally = () => {
    const measurements = extractExamMeasurements(extractedPdfText);
    const findings = extractNumberedFindings(extractedPdfText);
    if (findings.length === 0) {
      return { factsPatch: measurements, reviewNotice: buildLocalReadNotice(measurements) };
    }
    // 病名只取规则库认得的；其余原文留在异常项里，由核保逻辑判断是否转人工
    const known = new Set(collectRuleDiseaseNames(rules));
    const recognised = findings
      .map((text) => ({ text, names: detectDiseases(text, [...known]).filter((d) => known.has(d)) }))
      .filter((f) => f.names.length > 0);
    const diseases = Array.from(new Set(recognised.flatMap((f) => f.names)));
    const severity = recognised.map((f) => f.text).join(' ').match(/轻(?:至中)?度|中度|重度/)?.[0];
    return {
      factsPatch: {
        ...measurements,
        ...(diseases.length > 0 ? { diseases } : {}),
        ...(severity ? { diseaseSeverity: severity.startsWith('轻') ? '轻度' : severity } : {}),
        rawAnomalies: findings,
      },
      reviewNotice: buildLocalReadNotice(measurements, findings),
    };
  };

  const canCallVision = Boolean(
    profile && profile.apiKey.trim() && (profile.visionModel || profile.chatModel).trim()
  );

  if (!canCallVision) {
    if (isOfficialSample && offlineFallbackEnabled) {
      return {
        usedRemoteAi: false,
        providerLabel: '离线演示兜底（官方爱康国宾体检报告真值解析）',
        factsPatch: buildOfficialExamFacts(),
      };
    }

    // 通用本地兜底：只读带标签的客观数值
    return {
      usedRemoteAi: false,
      providerLabel: '本地 PDF 文本层确定性抽取',
      ...readLocally(),
    };
  }

  // 2) 调用配置好的 VLM / LLM 进行多模态体检报告解析
  const targetModel = (profile!.visionModel || profile!.chatModel).trim();
  const useVisionImages = Boolean(profile!.visionModel.trim()) && pageImagesBase64.length > 0;

  const extractionInstruction = [
    '你是保险核保体检报告多模态解析助手。请从体检报告中精准提取结构化客观指标与阳性异常结论，仅输出严格 JSON（绝不做核保裁决）：',
    '抽取规范：',
    '1) diseases 数组只填报告中明确写出的疾病或异常，用不带轻重前缀的标准中文病名（例如报告写“轻至中度脂肪肝”就填“脂肪肝”）；报告没有写到的疾病一律不填，不要根据血压、BMI 等数值自行推断病名；严禁将“吸烟”“饮酒”及“肥胖”“超重”“体重指数增高”写入 diseases（超重/肥胖仅体现在 bmi 数值与 rawAnomalies 中）；',
    '2) 若报告写“轻至中度脂肪肝”或“轻中度脂肪肝”且肝功能（ALT/AST）正常，diseases 填 "脂肪肝"，diseaseSeverity 填 "轻度"；若明确为单纯中度/重度再填 "中度"/"重度"；',
    '3) rawAnomalies 保留汇总页原始阳性结论原文，不要编造报告未提及的年龄、职业或烟酒史。',
    JSON.stringify({
      customerName: 'string（如脱敏则保留脱敏名如李某某）',
      gender: '男 | 女',
      age: 'number（若报告未写年龄则不要编造，直接省略）',
      heightCm: 'number',
      weightKg: 'number',
      bmi: 'number',
      systolicBp: 'number',
      diastolicBp: 'number',
      diseases: ['报告中明确写出的疾病，不带轻重前缀的标准中文病名（不含吸烟饮酒与肥胖；报告没写的不要填）'],
      diseaseSeverity: '轻度 | 中度 | 重度',
      rawAnomalies: ['报告汇总页全部阳性异常结论原文数组'],
      examHighlights: ['3-5条关键量化体检指标摘要'],
    }),
  ].join('\n');

  const userContent: unknown = useVisionImages
    ? [
        {
          type: 'text',
          text: `${extractionInstruction}\n\n文件名：${fileName}\nPDF文本层辅助参考：\n${extractedPdfText.slice(0, 4000)}`,
        },
        ...pageImagesBase64.slice(0, 4).map((url) => ({
          type: 'image_url',
          image_url: { url },
        })),
      ]
    : `${extractionInstruction}\n\n文件名：${fileName}\n体检报告文本内容：\n${extractedPdfText.slice(0, 8000)}`;

  const resp = await sendOpenAiCompatibleChat(
    profile!,
    buildChatCompletionPayload(profile!, targetModel, [{ role: 'user', content: userContent }])
  );

  if (!resp.ok) {
    if (isOfficialSample && offlineFallbackEnabled) {
      return {
        usedRemoteAi: false,
        providerLabel: `${profile!.name} 调用失败，已自动切换离线真值兜底`,
        warning: resp.error || `HTTP ${resp.status}`,
        factsPatch: buildOfficialExamFacts(),
      };
    }
    return {
      usedRemoteAi: false,
      providerLabel: '本地 PDF 文本层解析（远端 API 失败回退）',
      warning: resp.error || `HTTP ${resp.status}`,
      ...readLocally(),
    };
  }

  const parsed = parseJsonFromLlmText(extractFirstMessageContent(resp.body));
  if (!parsed) {
    return {
      usedRemoteAi: true,
      providerLabel: `${profile!.name} / ${targetModel}`,
      warning: '模型返回非标准 JSON，已回退文本抽取',
      ...readLocally(),
    };
  }

  const mergedDiseases = mergeExtractedDiseases([], parsed.diseases, rules);
  const rawAnomalyTexts = Array.isArray(parsed.rawAnomalies) ? parsed.rawAnomalies.map(String) : [];
  // 以报告汇总页的阳性结论为依据；没有汇总结论时才退回 PDF 全文
  // （全文里的健康建议段落会顺带提到糖尿病等与本人无关的病名，不能作为依据）
  const { kept: sanitizedDiseases, dropped: unsupportedDiseases } = keepDiseasesBackedByReport(
    mergedDiseases,
    rawAnomalyTexts.length > 0 ? rawAnomalyTexts : [extractedPdfText],
    collectRuleDiseaseNames(rules)
  );
  const restExamFacts = sanitizeRemoteFacts(parsed);
  // 在 diseases 归一化抹去“轻至中度/轻度/中度/重度”前缀前，先保留病情程度推断
  if (!restExamFacts.diseaseSeverity) {
    const textHints = [
      ...(Array.isArray(parsed.diseases) ? parsed.diseases.map(String) : []),
      ...(Array.isArray(parsed.rawAnomalies) ? parsed.rawAnomalies.map(String) : []),
    ].join(' ');
    if (textHints.includes('轻至中度') || textHints.includes('轻中度') || textHints.includes('轻度')) {
      restExamFacts.diseaseSeverity = '轻度';
    } else if (textHints.includes('重度')) {
      restExamFacts.diseaseSeverity = '重度';
    } else if (textHints.includes('中度')) {
      restExamFacts.diseaseSeverity = '中度';
    }
  }
  const examPatch: Partial<CustomerFacts> = {
    ...restExamFacts,
    ...(sanitizedDiseases.length > 0 ? { diseases: sanitizedDiseases } : {}),
  };

  return {
    usedRemoteAi: true,
    providerLabel: `${profile!.name} / ${targetModel}`,
    factsPatch: examPatch,
    ...(unsupportedDiseases.length > 0
      ? { warning: `模型列出了报告里找不到依据的病名（${unsupportedDiseases.join('、')}），已忽略` }
      : {}),
  };
}
