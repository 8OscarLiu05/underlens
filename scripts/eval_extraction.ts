/**
 * 关键字段抽取评测：按“先写答案、后运行”的评测集逐条对话，逐字段与标准答案比对。
 *
 * 离线抽取：  npx vite-node scripts/eval_extraction.ts
 * 真实大模型：先设置环境变量 DASHSCOPE_API_KEY，再运行
 *             npx vite-node scripts/eval_extraction.ts -- --llm
 * 只跑某一组：加 --set=blind3（或 dev、holdout、blind、blind2）；结果另存：加 --out=文件路径
 *
 * 计分：标准答案里的每个字段算一项（疾病每种各算一项），抽对得分；
 *       答案里没有、却被抽出来的字段算一项错误（凭空多出）。准确率 = 抽对项 ÷ 总项数。
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { PROJECT_EXTRA_RULES } from '../src/core/projectSeed';
import { getSeedRules, SEED_PROVIDERS } from '../src/core/seedData';
import {
  bindPendingYesNoAnswer,
  computeNextDialogAction,
  createInitialDialogState,
  createInitialFacts,
  mergeCustomerFacts,
} from '../src/core/stateMachine';
import type { AiProviderProfile, CustomerFacts } from '../src/core/types';
import { extractSlotsWithProvider } from '../src/services/aiClient';

interface EvalCase {
  id: string;
  set: 'dev' | 'holdout' | 'blind' | 'blind2' | 'blind3';
  group: string;
  turns: string[];
  expect: Record<string, unknown>;
}

const TRACKED = [
  'age', 'gender', 'occupationClass', 'heightCm', 'weightKg', 'smoking', 'drinking', 'hasMedicalHistory',
  'onMedication', 'hasComplications', 'systolicBp', 'diastolicBp', 'fastingGlucose', 'tiRadsGrade',
  'noduleMaxDiameterMm', 'hbvStatus', 'liverFunctionNormal', 'diseaseSeverity', 'diagnosisYears',
  'isPregnant', 'pregnancyComplications',
] as const;

const args = process.argv.slice(2);
const option = (name: string) => args.find((a) => a.startsWith(`--${name}=`))?.split('=')[1];
const useLlm = args.includes('--llm');
const rules = [...getSeedRules(), ...PROJECT_EXTRA_RULES];
const all = (JSON.parse(readFileSync('tests/extraction/cases.json', 'utf-8')).cases as EvalCase[]).filter(
  (c) => !option('set') || c.set === option('set')
);

function llmProfile(): AiProviderProfile | null {
  if (!useLlm) return null;
  const apiKey = process.env.DASHSCOPE_API_KEY?.trim();
  if (!apiKey) throw new Error('请先设置环境变量 DASHSCOPE_API_KEY');
  const base = SEED_PROVIDERS.find((p) => p.id === 'preset-qwen-vl')!;
  return { ...base, apiKey, chatModel: process.env.CHAT_MODEL || 'qwen3.8-flash', reasoningEffort: 'none' };
}

async function runCase(c: EvalCase, profile: AiProviderProfile | null): Promise<{ facts: CustomerFacts; remote: boolean }> {
  let facts = createInitialFacts();
  let state = createInitialDialogState();
  let remote = profile !== null;
  for (const [i, text] of c.turns.entries()) {
    const extracted = await extractSlotsWithProvider({
      profile, offlineFallbackEnabled: true, userText: text, currentFacts: facts, productName: '安心健康保2024', rules,
    });
    if (profile && !extracted.usedRemoteAi) remote = false;
    facts = mergeCustomerFacts(facts, { ...extracted.factsPatch, ...bindPendingYesNoAnswer(text, state) });
    state = computeNextDialogAction({ productType: '健康险', facts, state, turnCount: i + 1, rules }).nextState;
  }
  return { facts, remote };
}

interface Item { case: string; set: string; group: string; field: string; want: string; got: string; ok: boolean }

function score(c: EvalCase, facts: CustomerFacts): Item[] {
  const items: Item[] = [];
  const add = (field: string, want: unknown, got: unknown) =>
    items.push({ case: c.id, set: c.set, group: c.group, field, want: String(want ?? '（无）'), got: String(got ?? '（无）'), ok: want === got });
  for (const field of TRACKED) {
    const want = c.expect[field];
    const got = (facts as unknown as Record<string, unknown>)[field];
    // 有疾病时 hasMedicalHistory 自动为 true，不单独计分
    if (field === 'hasMedicalHistory' && want === undefined) continue;
    if (want !== undefined || (got !== undefined && got !== '' && got !== null)) add(field, want, got);
  }
  const wantDis = (c.expect.diseases as string[]) || [];
  for (const d of wantDis) add('diseases', d, facts.diseases.includes(d) ? d : undefined);
  for (const d of facts.diseases.filter((x) => !wantDis.includes(x))) add('diseases', undefined, d);
  return items;
}

const profile = llmProfile();
const items: Item[] = [];
let fallback = 0;
for (const c of all) {
  const { facts, remote } = await runCase(c, profile);
  if (profile && !remote) fallback += 1;
  items.push(...score(c, facts));
}

const rate = (xs: Item[]) => `${xs.filter((x) => x.ok).length}/${xs.length} = ${((100 * xs.filter((x) => x.ok).length) / Math.max(1, xs.length)).toFixed(1)}%`;
const lines = [`抽取方式：${profile ? `${profile.chatModel}（大模型）+ 本地规则底盘` : '本地离线抽取'}；用例 ${all.length} 条`];
if (fallback) lines.push(`注意：${fallback} 条用例有调用失败、退回本地抽取的轮次，大模型成绩不完整`);
lines.push(`合计 ${rate(items)}`);
for (const s of ['dev', 'holdout', 'blind', 'blind2', 'blind3']) if (items.some((i) => i.set === s)) lines.push(`${s} 组 ${rate(items.filter((i) => i.set === s))}`);
lines.push('', '按字段：');
for (const f of [...TRACKED, 'diseases']) {
  const xs = items.filter((i) => i.field === f);
  if (xs.length) lines.push(`  ${f.padEnd(24)} ${rate(xs)}`);
}
lines.push('', '抽错的：');
for (const i of items.filter((x) => !x.ok)) lines.push(`  ${i.case}【${i.group}】${i.field}：应为 ${i.want}，抽到 ${i.got}`);
console.log(lines.join('\n'));
const out = option('out');
if (out) writeFileSync(out, JSON.stringify({ mode: profile ? profile.chatModel : 'offline', items }, null, 1), 'utf-8');
