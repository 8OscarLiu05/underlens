import { listFactEntries } from './factEntries';
import { normalizeCustomerFacts } from './normalizer';
import type { CaseAudit, CustomerFacts, MessageRecord, QaSummaryItem, UnderwritingDecision } from './types';

export interface FactChange {
  label: string;
  value: string;
}

export function factsToMap(raw: CustomerFacts): Map<string, string> {
  const facts = normalizeCustomerFacts(raw);
  const map = new Map<string, string>();
  if (facts.diseases.length > 0) map.set('疾病', facts.diseases.join('、'));
  else if (facts.hasMedicalHistory === false) map.set('疾病', '无疾病');
  for (const e of listFactEntries(facts)) map.set(e.label, e.value);
  const anomalies = facts.rawAnomalies || [];
  if (anomalies.length > 0) map.set('体检异常', anomalies.join('、'));
  for (const [disease, answers] of Object.entries(facts.treeAnswers || {})) {
    if (answers.length > 0) map.set(`${disease}追问`, answers.join(' → '));
  }
  return map;
}

/** 一轮回答前后，核保要素新增或更正了什么 */
export function diffFacts(before: CustomerFacts, after: CustomerFacts): FactChange[] {
  const prev = factsToMap(before);
  const changes: FactChange[] = [];
  for (const [label, value] of factsToMap(after)) {
    if (prev.get(label) !== value) changes.push({ label, value });
  }
  return changes;
}

/** 基本资料：只有真的触发了规则才写进问答摘要，否则「核保要素」里已经有了 */
const PROFILE_LABELS = new Set(['年龄', '性别', '职业类别', '身高', '体重', 'BMI', '吸烟', '饮酒']);

function clip(text: string, max: number): string {
  const clean = text.replace(/\*\*/g, '').replace(/\s+/g, ' ').trim();
  return clean.length > max ? `${clean.slice(0, max)}…` : clean;
}

/** 病名、体检异常是逐步累加的清单：只写这一轮新增或撤掉的；其余字段前后不同就是更正 */
const LIST_LABELS = new Set(['疾病', '体检异常']);

function describeChange(change: FactChange, earlier: string | undefined): string[] {
  const { label, value } = change;
  if (!earlier || earlier === value || earlier === '无疾病') return [`${label}: ${value}`];
  if (!LIST_LABELS.has(label)) return [`${label}: ${value}（原为 ${earlier}，已更正）`];
  const before = earlier.split('、');
  const after = value.split('、');
  const added = after.filter((d) => !before.includes(d));
  const dropped = before.filter((d) => !after.includes(d));
  return [
    ...(added.length > 0 ? [`${label}: ${added.join('、')}`] : []),
    ...(dropped.length > 0 ? [`撤掉${label}: ${dropped.join('、')}`] : []),
  ];
}

/** 把助手那句话缩成一个问题：追问树用原题，其余取加粗的要点 */
function shortQuestion(message: MessageRecord | undefined): string {
  if (!message) return '健康告知';
  if (message.meta.activeTreeQuestion) {
    const disease = message.meta.activeDiseaseTree;
    return `${disease ? `「${disease}」` : ''}${message.meta.activeTreeQuestion}`;
  }
  const bold = Array.from(message.content.matchAll(/\*\*(.+?)\*\*/g)).map((m) => m[1]);
  return bold.length > 0 ? clip(bold.join('；'), 70) : '请说明基本情况与健康状况';
}

/**
 * 从对话里提取关键问答：只保留采集到健康信息、或触发了规则的基本资料的那几轮。
 * 客户后来更正过的，以最后一次为准，并注明更正；在确认卡片上手动改的单独列一条。
 */
export function buildQaSummary(
  messages: MessageRecord[],
  finalFacts: CustomerFacts,
  decision: Pick<UnderwritingDecision, 'matchedRules'>
): QaSummaryItem[] {
  const finalMap = factsToMap(finalFacts);
  const hitFields = new Set(decision.matchedRules.flatMap((r) => r.hitFacts.map((h) => h.split('=')[0])));
  const matters = (label: string) =>
    !PROFILE_LABELS.has(label) || hitFields.has(label) || (hitFields.has('BMI') && (label === '身高' || label === '体重'));

  const items: QaSummaryItem[] = [];
  const said = new Map<string, string>();
  let question: MessageRecord | undefined;
  let answer: MessageRecord | undefined;

  for (const m of messages) {
    if (m.role === 'user') {
      answer = m;
      continue;
    }
    const changes = m.meta.factChanges || [];
    if (answer && changes.length > 0) {
      const collected = changes
        .filter((c) => matters(c.label))
        .flatMap((c) => describeChange(c, said.get(c.label)));
      for (const c of changes) said.set(c.label, c.value);
      if (collected.length > 0) {
        items.push({
          question: answer.meta.attachmentName ? '上传体检报告' : shortQuestion(question),
          answer: clip(answer.content, 90),
          collected,
        });
      }
    }
    if (m.role === 'assistant') question = m;
  }

  const edited = Array.from(finalMap)
    .filter(([label, value]) => said.get(label) !== value && matters(label))
    .map(([label, value]) => (said.has(label) ? `${label}: ${value}（对话中为 ${said.get(label)}）` : `${label}: ${value}`));
  const removed = Array.from(said.keys()).filter((label) => !finalMap.has(label) && matters(label));
  if (edited.length > 0 || removed.length > 0) {
    items.push({
      question: '确认卡片核对',
      answer: '客户在确认卡片上填写或修改',
      collected: [...edited, ...removed.map((label) => `${label}: 已清除`)],
    });
  }
  return items;
}

export function buildCaseAudit(
  messages: MessageRecord[],
  finalFacts: CustomerFacts,
  decision: UnderwritingDecision
): CaseAudit {
  return {
    qaSummary: buildQaSummary(messages, finalFacts, decision),
    riskPoints: decision.riskPoints,
    missingItems: decision.missingItems,
    transferItems: decision.transferItems,
  };
}

/** 桌面端案件表没有单独的审核补充列，随不限结构的 facts 一起存取，避免改表 */
const AUDIT_KEY = '__audit';

export function packAudit<T extends { facts: CustomerFacts; audit?: CaseAudit }>(record: T): T {
  if (!record.audit) return record;
  const { audit, ...rest } = record;
  return { ...rest, facts: { ...record.facts, [AUDIT_KEY]: audit } } as unknown as T;
}

export function unpackAudit<T extends { facts: CustomerFacts; audit?: CaseAudit }>(record: T): T {
  const stored = (record.facts as unknown as Record<string, unknown> | null)?.[AUDIT_KEY];
  if (!stored) return record;
  const facts = { ...record.facts } as unknown as Record<string, unknown>;
  delete facts[AUDIT_KEY];
  return { ...record, facts: facts as unknown as CustomerFacts, audit: stored as CaseAudit };
}
