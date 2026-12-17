/**
 * 对话轮次评测：模拟“助手问什么、客户答什么”的客户，统计问完需要几轮、有没有重复提问、结论是否符合预期。
 * 用法：npx vite-node scripts/eval_dialogue.ts
 */
import { evaluateUnderwriting } from '../src/core/engine';
import { PROJECT_EXTRA_RULES } from '../src/core/projectSeed';
import { getSeedRules } from '../src/core/seedData';
import {
  bindPendingYesNoAnswer, computeNextDialogAction, createInitialDialogState, createInitialFacts,
  extractFactsFromUserText, mergeCustomerFacts,
} from '../src/core/stateMachine';
import type { CustomerFacts } from '../src/core/types';

const rules = [...getSeedRules(), ...PROJECT_EXTRA_RULES];
interface Persona { name: string; product: string; first: string; say: Record<string, string>; tree?: string[]; want: string }
const P: Persona[] = [
  { name: '健康白领', product: '寿险', first: '你好，想看看能不能投保', say: { 年龄: '30岁', 性别: '男', 职业: '公司职员', 身高: '身高172，体重66公斤', 吸烟: '不抽烟', 饮酒: '不喝酒', 病史: '身体健康，没有任何疾病' }, want: '标准体承保' },
  { name: '高血压160/100（老师案例）', product: '寿险', first: '想买寿险', say: { 年龄: '38岁', 性别: '男', 职业: '公司职员', 身高: '身高182，体重93公斤', 吸烟: '不抽烟', 饮酒: '不喝酒', 病史: '有高血压', 收缩压: '160/100', 舒张压: '', 并发症: '没有并发症', 服药: '在吃药' }, want: '加费承保' },
  { name: '高血压1级服药', product: '健康险', first: '我有高血压，能买医疗险吗', say: { 年龄: '58岁', 性别: '女', 职业: '退休了', 身高: '一米六，130斤', 吸烟: '不抽烟', 饮酒: '不喝酒', 收缩压: '155/95', 舒张压: '', 并发症: '没有并发症', 服药: '在吃药' }, want: '除外责任' },
  { name: '甲状腺结节3级', product: '重疾险', first: '体检查出甲状腺结节', say: { 年龄: '35岁', 性别: '女', 职业: '老师', 身高: '身高163，体重55公斤', 吸烟: '不抽烟', 饮酒: '不喝酒', TI: 'TI-RADS 3级', 最大径: '8毫米' }, want: '除外责任' },
  { name: '痛风', product: '健康险', first: '有痛风', say: { 年龄: '42岁', 性别: '男', 职业: '公司职员', 身高: '身高175，体重75公斤', 吸烟: '不抽烟', 饮酒: '不喝酒' }, tree: ['是', '否', '是'], want: '除外责任' },
  { name: '怀孕', product: '意外险', first: '我怀孕5个月了，想买意外险', say: { 年龄: '29岁', 性别: '女', 职业: '公司职员', 身高: '身高162，体重60公斤', 吸烟: '不抽烟', 饮酒: '不喝酒', 并发症: '没有孕期并发症' }, want: '除外责任' },
  { name: '乙肝', product: '防癌险', first: '乙肝能买防癌险吗', say: { 年龄: '50岁', 性别: '男', 职业: '公司职员', 身高: '身高170，体重65公斤', 吸烟: '不抽烟', 饮酒: '不喝酒', 确诊: '确诊 1 年以上，还在吃药，复查正常' }, want: '除外责任' },
  { name: '高血压+糖尿病+脂肪肝', product: '健康险', first: '有高血压、糖尿病，还有脂肪肝', say: { 年龄: '50岁', 性别: '男', 职业: '公司职员', 身高: '身高172，体重70公斤', 吸烟: '不抽烟', 饮酒: '不喝酒', 收缩压: '165/102', 舒张压: '', 血糖: '空腹血糖6.5', 并发症: '没有并发症', 程度: '轻度', 服药: '在吃药' }, want: '除外责任' },
];

console.log('| 客户 | 险种 | 每轮只答一项：轮数 | 一次答完所问：轮数 | 已答过又被问 | 结论 |\n| :-- | :-- | --: | --: | --: | :-- |');
for (const p of P) {
  const run = (perTurn: number) => {
    let facts: CustomerFacts = createInitialFacts(), state = createInitialDialogState();
    let turns = 0, repeated = 0, text = p.first; const tree = [...(p.tree || [])]; const answered = new Set<string>(); let usedTree = false;
    for (;;) {
      turns += 1;
      facts = usedTree && state.activeTreeDisease
        ? mergeCustomerFacts(facts, { treeAnswers: { ...facts.treeAnswers, [state.activeTreeDisease]: [...(facts.treeAnswers[state.activeTreeDisease] || []), text] } })
        : mergeCustomerFacts(facts, { ...extractFactsFromUserText(text, facts), ...bindPendingYesNoAnswer(text, state) });
      const a = computeNextDialogAction({ productType: p.product, facts, state, turnCount: turns, rules });
      state = a.nextState;
      if (a.showConfirmCard || turns > 12) break;
      usedTree = Boolean(a.activeDiseaseTree);
      if (usedTree) { text = tree.shift() || a.quickOptions[0]; continue; }
      const keys = a.missingSlots.map((s) => Object.keys(p.say).find((k) => s.includes(k)) || s).filter((k, i, all) => all.indexOf(k) === i);
      repeated += keys.filter((k) => answered.has(k) && p.say[k]).length;
      const todo = keys.filter((k) => p.say[k]).slice(0, perTurn);
      todo.forEach((k) => answered.add(k));
      if (keys.includes('收缩压')) answered.add('舒张压');
      text = todo.map((k) => p.say[k]).join('，') || '没有';
    }
    return { turns, repeated, d: evaluateUnderwriting({ productType: p.product, facts, rules }) };
  };
  const one = run(1), all = run(9);
  const ok = one.d.finalConclusion === p.want && all.d.finalConclusion === p.want;
  console.log(`| ${p.name} | ${p.product} | ${one.turns} | ${all.turns} | ${one.repeated + all.repeated} | ${all.d.finalConclusion}${all.d.transferToHuman ? '（转人工）' : ''}${ok ? '' : `；逐项回答时到 ${one.turns} 轮上限，结论为 ${one.d.finalConclusion}${one.d.transferToHuman ? '并转人工' : ''}（${one.d.missingItems.join('；')} 未问到）`} |`);
}
