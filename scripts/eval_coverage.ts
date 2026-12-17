/**
 * 规则覆盖普查：逐个“病 × 险种”跑一遍规则引擎，统计多少能直接给结论、多少转人工、为什么转。
 * 病名取规则库与追问树里出现过的，加上医学知识库和常见病名单；除了病名，其余信息都按健康成年人填好。
 * 用法：npx vite-node scripts/eval_coverage.ts
 */
import { COMMON_DISEASES } from '../src/core/diseaseVocabulary';
import { evaluateUnderwriting } from '../src/core/engine';
import { normalizeDiseaseName } from '../src/core/normalizer';
import { PROJECT_EXTRA_RULES } from '../src/core/projectSeed';
import { diseasesTargetedByRule } from '../src/core/ruleAssociation';
import { getSeedRules, MEDICAL_KNOWLEDGE, SEED_DISEASE_TREES } from '../src/core/seedData';
import type { CustomerFacts } from '../src/core/types';

const rules = [...getSeedRules(), ...PROJECT_EXTRA_RULES];
const PRODUCTS = ['寿险', '重疾险', '健康险', '防癌险', '意外险'];
const inRules = new Set(rules.flatMap((r) => diseasesTargetedByRule(r)));
const trees = new Set(SEED_DISEASE_TREES.map((t) => normalizeDiseaseName(t.name)));
const common = new Set([...COMMON_DISEASES, ...MEDICAL_KNOWLEDGE.map((k) => k.name)].map(normalizeDiseaseName));
const all = [...new Set([...inRules, ...trees, ...common])].filter(Boolean);

const base = (d: string): CustomerFacts => ({
  age: 35, gender: '男', occupationClass: 1, heightCm: 172, weightKg: 66, smoking: '否', drinking: '否',
  hasMedicalHistory: true, diseases: [d], rawAnomalies: [], treeAnswers: {},
});

for (const [label, list] of [['全部病名', all], ['常见病（知识库与常见病名单）', [...common]]] as const) {
  console.log(`\n${label}：${list.length} 种`);
  console.log('| 险种 | 直接给结论 | 转人工 | 其中缺信息 | 有规则但不在档位 | 规则库没收录 |\n| :-- | --: | --: | --: | --: | --: |');
  for (const productType of PRODUCTS) {
    const n = { ok: 0, human: 0, missing_info: 0, not_covered: 0, unlisted: 0 };
    const names: string[] = [];
    for (const d of list) {
      const r = evaluateUnderwriting({ productType, facts: base(d), rules });
      if (!r.transferToHuman) n.ok += 1;
      else {
        n.human += 1;
        const kind = r.transferItems[0]?.kind;
        if (kind === 'missing_info' || kind === 'not_covered' || kind === 'unlisted') n[kind] += 1;
        if (kind === 'unlisted') names.push(d);
      }
    }
    console.log(`| ${productType} | ${n.ok} | ${n.human} | ${n.missing_info} | ${n.not_covered} | ${n.unlisted} |`);
    if (process.argv.includes('--list')) console.log(`  没收录：${names.slice(0, 80).join('、')}`);
  }
}
