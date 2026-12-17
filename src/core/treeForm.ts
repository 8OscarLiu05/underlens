import { normalizeDiseaseName } from './normalizer';
import type { CustomerFacts, DiseaseTreeNode, DiseaseTreeRecord } from './types';

export interface TreeFormLevel {
  question: string;
  options: string[];
  /** 已选答案，没答为空 */
  value: string;
}

export interface TreeForm {
  disease: string;
  levels: TreeFormLevel[];
}

/** 某种病的追问走到了哪一步：已答的各级加上下一道还没答的题 */
export function listTreeLevels(tree: DiseaseTreeRecord, answers: string[]): TreeFormLevel[] {
  const levels: TreeFormLevel[] = [];
  const root = tree.tree;
  let node: DiseaseTreeNode | undefined = root ?? undefined;
  while (node) {
    const value: string = answers[levels.length] ?? '';
    const option: DiseaseTreeNode['options'][number] | undefined = node.options.find((o) => o.label === value);
    levels.push({ question: node.question, options: node.options.map((o) => o.label), value: option ? value : '' });
    if (!option || !root) break;
    node = option.redirect_to_answer
      ? root.options.find((o) => o.label === option.redirect_to_answer)?.next
      : option.next;
  }
  return levels;
}

/** 客户登记的疾病里，哪些有追问题目可以直接在表上选 */
export function listTreeForms(facts: CustomerFacts, trees: DiseaseTreeRecord[]): TreeForm[] {
  return facts.diseases.flatMap((d) => {
    const tree = trees.find((t) => t.tree && normalizeDiseaseName(t.name) === normalizeDiseaseName(d));
    if (!tree) return [];
    const answers = facts.treeAnswers[tree.name] || facts.treeAnswers[normalizeDiseaseName(tree.name)] || [];
    return [{ disease: tree.name, levels: listTreeLevels(tree, answers) }];
  });
}

/** 改第几题的答案；后面的题依赖这一题，一并清掉重答 */
export function answerTree(facts: CustomerFacts, form: TreeForm, index: number, value: string): CustomerFacts['treeAnswers'] {
  const answers = form.levels.slice(0, index).map((l) => l.value);
  if (value) answers.push(value);
  const next = { ...facts.treeAnswers };
  delete next[normalizeDiseaseName(form.disease)];
  if (answers.length > 0) next[form.disease] = answers;
  else delete next[form.disease];
  return next;
}
