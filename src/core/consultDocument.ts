import { customerRuleDescription, customerRuleTitle, explainDecisionForCustomer } from './customerExplain';
import type { FormDocument, FormSection } from './formDocument';
import { listHealthCells, listProfileCells } from './formFacts';
import type { CustomerFacts, ProductRecord, SalesCardConfig, UnderwritingDecision } from './types';

export interface ConsultDocumentInput {
  caseNo: string;
  createdAt: string;
  product: ProductRecord;
  facts: CustomerFacts;
  decision: UnderwritingDecision;
  include: { conclusion: boolean; science: boolean; docs: boolean; salesCard: boolean };
  salesCard: SalesCardConfig;
}

/** 《预核保咨询意见书》：给客户的单证。只写参考结论和大白话解释，不出现规则编号等内部信息 */
export function buildConsultDocument(input: ConsultDocumentInput): FormDocument {
  const { product, facts, decision, include, salesCard } = input;
  const explain = explainDecisionForCustomer(decision);
  const sections: FormSection[] = [
    {
      kind: 'grid',
      title: '投保产品',
      rows: [
        ['产品名称', product.name, '险种', product.productType],
        ['产品编码', product.code, '可投年龄', `${product.ageMin} 至 ${product.ageMax} 周岁`],
      ],
    },
    {
      kind: 'grid',
      title: '被保险人资料与健康告知',
      rows: [
        ['被保险人', facts.customerName?.trim() || '匿名客户'],
        ['基本资料', ''],
        ['健康告知', ''],
      ],
      cells: { 基本资料: listProfileCells(facts), 健康告知: listHealthCells(facts) },
    },
  ];

  if (include.conclusion) {
    sections.push({
      kind: 'grid',
      title: '预核保意见',
      strong: ['参考结论'],
      rows: [
        ['参考结论', decision.finalConclusion, '人工核保', decision.transferToHuman ? '需要' : '不需要'],
        ['加费', decision.extraRateInfo, '延期', decision.deferMonthsInfo],
        ['除外责任', decision.exclusionPartsText],
        ['含义', explain.meaning],
        ['下一步', explain.nextStep],
        ...(explain.reviewReasons.length > 0
          ? ([['需核保员确认', explain.reviewReasons.join('；')]] as Array<[string, string]>)
          : []),
      ],
    });
    if (decision.matchedRules.length > 0) {
      sections.push({
        kind: 'table',
        title: '意见依据',
        columns: [
          { title: '情况', width: 34 },
          { title: '说明', width: 46 },
          { title: '处理方式', width: 20 },
        ],
        rows: decision.matchedRules.map((r) => [customerRuleTitle(r), customerRuleDescription(r) || '-', r.conclusion]),
      });
    }
  }

  if (include.docs && decision.requiredDocsSummary.length > 0) {
    sections.push({
      kind: 'table',
      title: '正式投保需准备的资料',
      columns: [
        { title: '对应情况', width: 18 },
        { title: '资料清单', width: 48 },
        { title: '资料不全的影响', width: 34 },
      ],
      rows: decision.requiredDocsSummary.map((d) => [
        d.disease,
        d.docs.map((x, i) => `${i + 1}. ${x}`).join('\n'),
        d.missingImpact || '-',
      ]),
    });
  }

  if (include.science && decision.popCards.length > 0) {
    sections.push({
      kind: 'table',
      title: '健康知识说明',
      columns: [
        { title: '名称', width: 18 },
        { title: '说明', width: 52 },
        { title: '参考来源', width: 30 },
      ],
      rows: decision.popCards.map((c) => [c.diseaseName, c.summary, `${c.authoritySource}\n更新于 ${c.updatedAt}`]),
    });
  }

  if (include.salesCard) {
    sections.push({
      kind: 'grid',
      title: '服务人员',
      rows: [
        ['姓名', salesCard.name, '职务', salesCard.title],
        ['机构', salesCard.company],
        ['电话', salesCard.phone, '微信', salesCard.wechat],
      ],
    });
  }

  sections.push({
    kind: 'clauses',
    title: '声明',
    rows: [
      [decision.disclaimer],
      ['本意见书不是保险合同，也不是正式的核保通知书，不产生承保效力。'],
      ['以上资料由客户提供。正式投保时请如实告知，资料有变化时结论可能不同。'],
    ],
  });

  return {
    issuer: '核镜 UnderLens 智能预核保',
    title: '预核保咨询意见书',
    subtitle: '参考文件，非保险合同',
    meta: [
      ...(input.caseNo ? [{ label: '意见书编号', value: input.caseNo }] : []),
      { label: '出具时间', value: input.createdAt },
    ],
    sections,
    signatures: ['客户确认', '日期'],
    footnote: '本文件由系统根据客户提供的信息和核保规则生成。',
  };
}

/** 发微信用的文字版，与意见书同一份内容 */
export function consultDocumentToText(doc: FormDocument): string {
  const lines = [`【${doc.title}】${doc.subtitle}`, ...doc.meta.map((m) => `${m.label}：${m.value}`)];
  doc.sections.forEach((s, i) => {
    lines.push('', `${'一二三四五六七八九十'[i]}、${s.title}`);
    if (s.kind === 'grid') {
      for (const r of s.rows) {
        const cells = s.cells?.[r[0]];
        if (cells) lines.push(`${r[0]}：${cells.map((c) => `${c.label} ${c.value}`).join('，')}`);
        else for (let k = 0; k < r.length; k += 2) if (r[k + 1] && r[k + 1] !== '-') lines.push(`${r[k]}：${r[k + 1]}`);
      }
    } else if (s.kind === 'table') {
      for (const r of s.rows) lines.push(`· ${r[0]}：${r.slice(1).filter((v) => v && v !== '-').join('｜').replace(/\n/g, '；')}`);
    } else {
      s.rows.forEach((r, k) => lines.push(`${k + 1}. ${r.join('')}`));
    }
  });
  return lines.join('\n');
}
