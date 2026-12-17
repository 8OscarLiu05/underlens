import { renderFormHtml, type FormDocument, type FormSection } from './formDocument';
import { listHealthCells, listProfileCells } from './formFacts';
import { describeAutoOutcome } from './policyTerms';
import { formatHitEvidence } from './reportContract';
import type { UnderwritingCaseRecord } from './types';

/**
 * 核保审核报告的内容。版式见 formDocument.ts。
 * 前两节严格对应《核保结论报告模版.pdf》的 17 个主表字段与 4 列规则详情；其后是审核补充内容，没有内容的整节不出现。
 */
export type ReportSection = FormSection;

function orDash(val?: string | null): string {
  return (val ?? '').trim() || '-';
}

function numbered(lines: string[]): string {
  return lines.length > 1 ? lines.map((l, i) => `${i + 1}. ${l}`).join('\n') : lines.join('');
}

/** 没有命中规则不等于标准体：还有需要人工判断的事项时要写清楚 */
function noRuleRow(record: UnderwritingCaseRecord): string[] {
  if (record.autoConclusion !== '转人工') {
    return ['-', '标准体承保（未命中限制规则）', '当前采集的核保要素未触发任何加费、除外、延期或拒保限制规则。', '-'];
  }
  const reasons = record.audit?.transferItems.map((t) => t.text) ?? [
    `存在规则库未收录的临床异常（${record.unmatchedAnomalies.join('、')}）`,
  ];
  return ['-', '转人工（没有可直接适用的规则）', `${reasons.join('；')}。`, '-'];
}

export interface ReportRenderOptions {
  includeSignoff: boolean;
  /** 是否附上审核补充（风险点、缺失信息与转人工原因、问答摘要、信息修改与补充资料记录），默认 true */
  includeAudit?: boolean;
}

/** 案件是否包含可展示的审核补充内容（用于决定是否显示勾选开关） */
export function hasAuditSupplements(record: UnderwritingCaseRecord): boolean {
  const audit = record.audit;
  if (!audit) return false;
  return (
    audit.riskPoints.length > 0 ||
    audit.missingItems.length > 0 ||
    audit.transferItems.length > 0 ||
    audit.qaSummary.length > 0 ||
    (audit.revisions ?? []).length > 0 ||
    (audit.exchanges ?? []).some((e) => !e.withdrawnAt) ||
    record.transferToHuman
  );
}

export function buildReportSections(
  record: UnderwritingCaseRecord,
  options: ReportRenderOptions
): ReportSection[] {
  const audit = options.includeAudit === false ? undefined : record.audit;
  const sections: ReportSection[] = [
    {
      kind: 'grid',
      title: '核保详情',
      strong: ['核保结论'],
      // 核保要素逐格填写；文字版（与模板写法一致）仍保留在 rows 里，供台账和检索使用
      cells: { 核保要素: [...listProfileCells(record.facts), ...listHealthCells(record.facts)] },
      rows: [
        ['结论编号', record.caseNo, '核保结论', record.finalConclusion],
        ['用户姓名', orDash(record.customerName), '手机号', orDash(record.customerPhoneMasked)],
        ['咨询产品', record.productName, '产品编码', record.productCode],
        ['会话ID', record.sessionId, '任务ID', record.taskId],
        ['核保要素', orDash(record.factsSummary)],
        ['除外部位', orDash(record.exclusionParts)],
        ['加费信息', orDash(record.extraRateInfo)],
        ['延期月数', orDash(record.deferMonthsInfo), '是否转人工', record.transferToHuman ? '是' : '否'],
        ['工单号', orDash(record.workOrderNo), '创建时间', record.createdAt],
        ['核保规则', orDash(record.matchedRuleCodes)],
        ['免责声明', record.disclaimer],
      ],
    },
    {
      kind: 'table',
      title: '核保规则详情',
      columns: [
        { title: '规则ID', width: 16 },
        { title: '规则名称', width: 24 },
        { title: '核保描述', width: 36 },
        { title: '命中要素', width: 24 },
      ],
      rows:
        record.matchedRules.length > 0
          ? record.matchedRules.map((r) => [r.ruleCode, r.ruleName, r.description, formatHitEvidence(r)])
          : [noRuleRow(record)],
    },
  ];

  if (audit && audit.riskPoints.length > 0) {
    sections.push({
      kind: 'table',
      title: '风险点标注',
      columns: [
        { title: '疾病或异常指标', width: 21 },
        { title: '客户实际数据', width: 23 },
        { title: '命中规则', width: 15 },
        { title: record.reviewStatus === '人工调整' ? '处理结果（系统原判）' : '处理结果', width: 30 },
        { title: '状态', width: 11 },
      ],
      rows: audit.riskPoints.map((p) => [
        p.subject,
        p.data.join('，') || '-',
        p.ruleCodes.join('、') || '-',
        p.note ? `${p.outcome}；${p.note}` : p.outcome,
        p.status,
      ]),
    });
  }

  const reasons = audit?.transferItems.map((t) => t.text) ?? [];
  const pending: Array<[string, string]> = [];
  if (audit && audit.missingItems.length > 0) pending.push(['缺失信息', audit.missingItems.join('；')]);
  if (record.transferToHuman) {
    pending.push(['转人工原因', numbered(reasons) || '由复核核保员设为转人工，见复核意见。']);
  } else if (reasons.length > 0) {
    pending.push(['系统提示', `${numbered(reasons)}\n复核核保员已取消转人工，见复核意见。`]);
  }
  if (audit && pending.length > 0) {
    // 只有一项时标题已经说明，行标签不再重复
    const only = pending.length === 1 ? pending[0][0] : null;
    sections.push({
      kind: 'grid',
      title: only ?? '缺失信息与转人工原因',
      rows: only ? [[only === '缺失信息' ? '缺失项目' : '具体说明', pending[0][1]]] : pending,
    });
  }

  if (audit && audit.qaSummary.length > 0) {
    sections.push({
      kind: 'table',
      title: '问答摘要',
      columns: [
        { title: '问题', width: 25 },
        { title: '客户回答', width: 31 },
        { title: '采集到的信息', width: 44 },
      ],
      rows: audit.qaSummary.map((q) => [q.question, q.answer, q.collected.join('，')]),
    });
  }

  const revisions = audit?.revisions ?? [];
  if (revisions.length > 0) {
    sections.push({
      kind: 'table',
      title: '客户信息修改记录',
      columns: [
        { title: '时间与修改人', width: 21 },
        { title: '修改内容', width: 37 },
        { title: '修改原因', width: 20 },
        { title: '结论变化', width: 22 },
      ],
      rows: revisions.map((r) => [
        `${r.at}\n${r.by}`,
        r.changes.map((c) => `${c.label}: ${c.before} → ${c.after}`).join('\n') || '没有改动，按现行规则重新核保',
        r.reason || '-',
        r.conclusionBefore === r.conclusionAfter ? `${r.conclusionAfter}（不变）` : `${r.conclusionBefore} → ${r.conclusionAfter}`,
      ]),
    });
  }

  const exchanges = audit?.exchanges?.filter((e) => !e.withdrawnAt) ?? [];
  if (exchanges.length > 0) {
    sections.push({
      kind: 'table',
      title: '补充资料记录',
      columns: [
        { title: '核保员要求', width: 20 },
        { title: '请客户补充', width: 30 },
        { title: '客户答复', width: 32 },
        { title: '处理', width: 18 },
      ],
      rows: exchanges.map((e) => [
        `${e.askedAt}\n${e.by}`,
        [...e.items, e.note].filter(Boolean).join('\n'),
        e.reply
          ? [
              e.reply.at,
              ...e.items.map((item, i) => (e.reply!.answers[i] ? `${item}: ${e.reply!.answers[i]}` : '')),
              e.reply.note,
              e.reply.reports.length > 0 ? `识别了《${e.reply.reports.join('》《')}》` : '',
            ]
              .filter(Boolean)
              .join('\n')
          : '还没有答复',
        e.reply ? (e.reply.changed > 0 ? `改了 ${e.reply.changed} 项，已重新核保` : '核保信息没有变') : '-',
      ]),
    });
  }

  if (options.includeSignoff && record.reviewStatus !== '待复核') {
    sections.push({
      kind: 'grid',
      title: '人工复核签注',
      rows: [
        ['复核状态', record.reviewStatus, '复核核保员', orDash(record.reviewerName)],
        ...(record.reviewStatus === '人工调整'
          ? ([['系统原判', describeAutoOutcome(record)]] as Array<[string, string]>)
          : []),
        ['复核意见', orDash(record.reviewNote)],
      ],
    });
  }
  return sections;
}

/** 《核保结论报告》：给核保员看的审核单证 */
export function buildReportDocument(record: UnderwritingCaseRecord, options: ReportRenderOptions): FormDocument {
  return {
    issuer: '核镜 UnderLens 智能预核保',
    title: '核保结论报告',
    subtitle: '内部审核使用',
    meta: [
      { label: '结论编号', value: record.caseNo },
      { label: '状态', value: record.reviewStatus },
    ],
    sections: buildReportSections(record, options),
    signatures: ['核保员签字', '日期'],
    footnote: record.disclaimer,
  };
}

/** 可独立打开、打印为 A4 的 HTML 归档 */
export function renderReportHtml(record: UnderwritingCaseRecord, options: ReportRenderOptions): string {
  return renderFormHtml(buildReportDocument(record, options), `核保结论报告-${record.caseNo}`);
}
