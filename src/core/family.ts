import { normalizeCustomerFacts } from './normalizer';
import { maskFactsPhone } from './reportContract';
import { compareProducts, type ProductComparison } from './similarCases';
import type { CustomerFacts, DiseaseTreeRecord, ProductRecord, RuleRecord } from './types';

/** 家人档案：一人一份核保要用的信息，给谁算就带上谁的 */
export interface FamilyMember {
  id: string;
  /** 爸爸、妈妈…… 也是唯一的称呼 */
  relation: string;
  facts: CustomerFacts;
  savedAt: string;
}

export const FAMILY_KEY = 'family_members';
export const RELATIONS = ['本人', '爱人', '爸爸', '妈妈', '儿子', '女儿'];
export const FAMILY_LIMIT = 8;

export function parseFamily(raw: string | undefined): FamilyMember[] {
  try {
    const list = JSON.parse(raw || '[]');
    if (!Array.isArray(list)) return [];
    return list
      .filter((m) => m && typeof m.id === 'string' && typeof m.relation === 'string' && m.facts)
      .map((m) => ({ ...m, facts: normalizeCustomerFacts({ ...m.facts, diseases: m.facts.diseases ?? [] }) }));
  } catch {
    return [];
  }
}

/** 同一个称呼只留一份，再存就是更新 */
export function upsertMember(list: FamilyMember[], member: FamilyMember): FamilyMember[] {
  const next = { ...member, relation: member.relation.trim(), facts: maskFactsPhone(normalizeCustomerFacts(member.facts)) };
  const at = list.findIndex((m) => m.id === next.id || m.relation === next.relation);
  if (at < 0) return [...list, next];
  return list.map((m, i) => (i === at ? { ...next, id: m.id } : m)).filter((m, i) => i === at || m.relation !== next.relation);
}

/** 必填的几项齐不齐；不齐时对比表里写“信息不全”，不给容易误会的结论 */
export function missingBasics(facts: CustomerFacts): string[] {
  const f = normalizeCustomerFacts(facts);
  return [
    f.age === undefined && '年龄',
    !f.gender && '性别',
    f.occupationClass === undefined && '职业',
    f.bmi === undefined && '身高体重',
    f.hasMedicalHistory === undefined && f.diseases.length === 0 && '有没有生病',
  ].filter((x): x is string => Boolean(x));
}

export interface FamilyRow {
  member: FamilyMember;
  missing: string[];
  cells: Map<string, ProductComparison>;
}

/** 每个人 × 每款在售产品，都由规则引擎算一遍 */
export function buildFamilyMatrix(params: {
  family: FamilyMember[];
  products: ProductRecord[];
  rules: RuleRecord[];
  diseaseTrees?: DiseaseTreeRecord[];
}): FamilyRow[] {
  return params.family.map((member) => ({
    member,
    missing: missingBasics(member.facts),
    cells: new Map(
      compareProducts({
        facts: member.facts,
        products: params.products,
        currentProductId: '',
        rules: params.rules,
        diseaseTrees: params.diseaseTrees,
      }).map((c) => [c.product.id, c])
    ),
  }));
}
