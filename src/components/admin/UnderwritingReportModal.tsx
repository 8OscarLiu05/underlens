import { useState } from 'react';
import { describeAutoOutcome } from '@/core/policyTerms';
import type { UnderwritingCaseRecord } from '@/core/types';
import { getConclusionPlate } from '../plate/palettes';
import { PaperDesk } from '../ui/PaperDesk';

interface UnderwritingReportModalProps {
  open: boolean;
  record: UnderwritingCaseRecord;
  onClose: () => void;
}

function orDash(val?: string | null): string {
  const s = (val ?? '').trim();
  return s ? s : '-';
}

/** 报告版式沿用官方模板，不跟随界面字体 */
const REPORT_FONT =
  '"Microsoft YaHei UI", "PingFang SC", "Noto Sans SC", system-ui, -apple-system, sans-serif';

function escapeHtml(raw: string): string {
  return raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export function UnderwritingReportModal({
  open,
  record,
  onClose,
}: UnderwritingReportModalProps) {
  const [includeManualSignoff, setIncludeManualSignoff] = useState(
    record.reviewStatus !== '待复核'
  );

  if (!open) return null;

  // 没有命中规则不等于标准体：规则库未收录的异常会直接转人工
  const noRuleRow =
    record.autoConclusion === '转人工'
      ? {
          name: '转人工（规则库未收录）',
          description: `存在规则库未收录的临床异常（${record.unmatchedAnomalies.join('、')}），需由核保员判断。`,
        }
      : {
          name: '标准体承保（未命中限制规则）',
          description: '当前采集的核保要素未触发任何加费、除外、延期或拒保限制规则。',
        };

  const handleDownloadStandaloneHtml = () => {
    const ruleRowsHtml =
      record.matchedRules.length > 0
        ? record.matchedRules
            .map(
              (r) =>
                `<tr><td>${escapeHtml(r.ruleCode)}</td><td>${escapeHtml(r.ruleName)}</td><td>${escapeHtml(r.description)}</td><td>${escapeHtml(r.hitFacts.join('，') || '-')}</td></tr>`
            )
            .join('')
        : `<tr><td>-</td><td>${noRuleRow.name}</td><td>${escapeHtml(noRuleRow.description)}</td><td>-</td></tr>`;

    const signoffHtml =
      includeManualSignoff && record.reviewStatus !== '待复核'
        ? `<div class="sec">人工复核签注</div><table><tr><td class="lbl">复核状态</td><td>${escapeHtml(record.reviewStatus)}</td><td class="lbl">复核核保员</td><td>${escapeHtml(orDash(record.reviewerName))}</td></tr>${record.reviewStatus === '人工调整' ? `<tr><td class="lbl">系统原判</td><td colspan="3">${escapeHtml(describeAutoOutcome(record))}</td></tr>` : ''}<tr><td class="lbl">复核意见</td><td colspan="3">${escapeHtml(orDash(record.reviewNote))}</td></tr></table>`
        : '';

    const html = `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8" />
<title>核保结论报告-${escapeHtml(record.caseNo)}</title>
<style>
  @page { size: A4; margin: 16mm; }
  body { font-family: "Microsoft YaHei", "SimSun", "PingFang SC", sans-serif; color: #111827; margin: 0; padding: 28px 36px; background: #fff; font-size: 13px; line-height: 1.6; }
  h1 { text-align: center; font-size: 22px; font-weight: 700; margin: 0 0 24px 0; letter-spacing: 1px; }
  .sec { font-size: 15px; font-weight: 700; margin: 22px 0 10px 0; }
  table { width: 100%; border-collapse: collapse; table-layout: fixed; }
  th, td { border: 1px solid #9ca3af; padding: 8px 10px; text-align: left; vertical-align: top; word-break: break-word; }
  th { background: #f3f4f6; font-weight: 700; text-align: center; }
  td.lbl { width: 15%; font-weight: 700; background: #fafafa; }
</style>
</head>
<body>
  <h1>核保结论报告</h1>
  <div class="sec">核保详情</div>
  <table>
    <tr><td class="lbl">结论编号</td><td>${escapeHtml(record.caseNo)}</td><td class="lbl">核保结论</td><td>${escapeHtml(record.finalConclusion)}</td></tr>
    <tr><td class="lbl">用户姓名</td><td>${escapeHtml(orDash(record.customerName))}</td><td class="lbl">手机号</td><td>${escapeHtml(orDash(record.customerPhoneMasked))}</td></tr>
    <tr><td class="lbl">咨询产品</td><td>${escapeHtml(record.productName)}</td><td class="lbl">产品编码</td><td>${escapeHtml(record.productCode)}</td></tr>
    <tr><td class="lbl">会话ID</td><td>${escapeHtml(record.sessionId)}</td><td class="lbl">任务ID</td><td>${escapeHtml(record.taskId)}</td></tr>
    <tr><td class="lbl">核保要素</td><td colspan="3">${escapeHtml(orDash(record.factsSummary))}</td></tr>
    <tr><td class="lbl">除外部位</td><td colspan="3">${escapeHtml(orDash(record.exclusionParts))}</td></tr>
    <tr><td class="lbl">加费信息</td><td colspan="3">${escapeHtml(orDash(record.extraRateInfo))}</td></tr>
    <tr><td class="lbl">延期月数</td><td>${escapeHtml(orDash(record.deferMonthsInfo))}</td><td class="lbl">是否转人工</td><td>${record.transferToHuman ? '是' : '否'}</td></tr>
    <tr><td class="lbl">工单号</td><td>${escapeHtml(orDash(record.workOrderNo))}</td><td class="lbl">创建时间</td><td>${escapeHtml(record.createdAt)}</td></tr>
    <tr><td class="lbl">核保规则</td><td colspan="3">${escapeHtml(orDash(record.matchedRuleCodes))}</td></tr>
    <tr><td class="lbl">免责声明</td><td colspan="3">${escapeHtml(record.disclaimer)}</td></tr>
  </table>
  <div class="sec">核保规则详情</div>
  <table>
    <thead>
      <tr><th style="width:16%">规则ID</th><th style="width:24%">规则名称</th><th style="width:36%">核保描述</th><th style="width:24%">命中要素</th></tr>
    </thead>
    <tbody>${ruleRowsHtml}</tbody>
  </table>
  ${signoffHtml}
</body>
</html>`;

    const blob = new Blob([html], { type: 'text/html;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `核保结论报告-${record.productCode}-${record.finalConclusion}-${record.caseNo}.html`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <PaperDesk
      ground={getConclusionPlate(record.finalConclusion).palette.ground}
      title="核保结论报告"
      note="打印窗口里选「另存为 PDF」，得到的是文字清晰、可选中的 A4 报告。"
      closeText="关闭预览"
      onClose={onClose}
      controls={
        <>
          {record.reviewStatus !== '待复核' && (
            <label className="mt-7 flex w-fit items-center gap-3 text-item">
              <input
                type="checkbox"
                className="tick"
                checked={includeManualSignoff}
                onChange={(e) => setIncludeManualSignoff(e.target.checked)}
              />
              附上人工复核签注
            </label>
          )}
          <div className="mt-8 flex flex-col items-start gap-3">
            <button type="button" onClick={() => window.print()} className="btn btn-solid">
              打印或导出 PDF
            </button>
            <button type="button" onClick={handleDownloadStandaloneHtml} className="btn">
              导出 HTML 归档
            </button>
          </div>
        </>
      }
    >
      {/* 1:1 复刻 A4 标准公文报表纸张 */}
      <article
        className="print-report-sheet paper !bg-white mx-auto min-w-[660px] max-w-[794px] min-h-[1000px] px-10 py-10 text-[#111827] text-[13px] leading-relaxed"
        style={{ fontFamily: REPORT_FONT, fontVariantNumeric: 'normal' }}
      >
        <h1 className="text-center text-[22px] font-bold tracking-wide mb-7">
          核保结论报告
        </h1>

        {/* 主表：核保详情（精确 17 个字段） */}
        <h2 className="text-[15px] font-bold mb-2.5">核保详情</h2>
        <table className="w-full border-collapse table-fixed border border-slate-400">
          <colgroup>
            <col className="w-[16%]" />
            <col className="w-[34%]" />
            <col className="w-[16%]" />
            <col className="w-[34%]" />
          </colgroup>
          <tbody>
            <tr>
              <td className="border border-slate-400 px-2.5 py-2 font-bold bg-slate-50 whitespace-nowrap">结论编号</td>
              <td className="border border-slate-400 px-2.5 py-2 tabular-nums">{record.caseNo}</td>
              <td className="border border-slate-400 px-2.5 py-2 font-bold bg-slate-50 whitespace-nowrap">核保结论</td>
              <td className="border border-slate-400 px-2.5 py-2 font-medium">{record.finalConclusion}</td>
            </tr>
            <tr>
              <td className="border border-slate-400 px-2.5 py-2 font-bold bg-slate-50 whitespace-nowrap">用户姓名</td>
              <td className="border border-slate-400 px-2.5 py-2">{orDash(record.customerName)}</td>
              <td className="border border-slate-400 px-2.5 py-2 font-bold bg-slate-50 whitespace-nowrap">手机号</td>
              <td className="border border-slate-400 px-2.5 py-2 tabular-nums">{orDash(record.customerPhoneMasked)}</td>
            </tr>
            <tr>
              <td className="border border-slate-400 px-2.5 py-2 font-bold bg-slate-50 whitespace-nowrap">咨询产品</td>
              <td className="border border-slate-400 px-2.5 py-2">{record.productName}</td>
              <td className="border border-slate-400 px-2.5 py-2 font-bold bg-slate-50 whitespace-nowrap">产品编码</td>
              <td className="border border-slate-400 px-2.5 py-2 font-mono text-xs">{record.productCode}</td>
            </tr>
            <tr>
              <td className="border border-slate-400 px-2.5 py-2 font-bold bg-slate-50 whitespace-nowrap">会话ID</td>
              <td className="border border-slate-400 px-2.5 py-2 font-mono text-xs">{record.sessionId}</td>
              <td className="border border-slate-400 px-2.5 py-2 font-bold bg-slate-50 whitespace-nowrap">任务ID</td>
              <td className="border border-slate-400 px-2.5 py-2 font-mono text-xs">{record.taskId}</td>
            </tr>
            <tr>
              <td className="border border-slate-400 px-2.5 py-2 font-bold bg-slate-50 whitespace-nowrap">核保要素</td>
              <td colSpan={3} className="border border-slate-400 px-2.5 py-2 break-words">
                {orDash(record.factsSummary)}
              </td>
            </tr>
            <tr>
              <td className="border border-slate-400 px-2.5 py-2 font-bold bg-slate-50 whitespace-nowrap">除外部位</td>
              <td colSpan={3} className="border border-slate-400 px-2.5 py-2">
                {orDash(record.exclusionParts)}
              </td>
            </tr>
            <tr>
              <td className="border border-slate-400 px-2.5 py-2 font-bold bg-slate-50 whitespace-nowrap">加费信息</td>
              <td colSpan={3} className="border border-slate-400 px-2.5 py-2">
                {orDash(record.extraRateInfo)}
              </td>
            </tr>
            <tr>
              <td className="border border-slate-400 px-2.5 py-2 font-bold bg-slate-50 whitespace-nowrap">延期月数</td>
              <td className="border border-slate-400 px-2.5 py-2">{orDash(record.deferMonthsInfo)}</td>
              <td className="border border-slate-400 px-2.5 py-2 font-bold bg-slate-50 whitespace-nowrap">是否转人工</td>
              <td className="border border-slate-400 px-2.5 py-2">
                {record.transferToHuman ? '是' : '否'}
              </td>
            </tr>
            <tr>
              <td className="border border-slate-400 px-2.5 py-2 font-bold bg-slate-50 whitespace-nowrap">工单号</td>
              <td className="border border-slate-400 px-2.5 py-2 font-mono text-xs">{orDash(record.workOrderNo)}</td>
              <td className="border border-slate-400 px-2.5 py-2 font-bold bg-slate-50 whitespace-nowrap">创建时间</td>
              <td className="border border-slate-400 px-2.5 py-2 tabular-nums">{record.createdAt}</td>
            </tr>
            <tr>
              <td className="border border-slate-400 px-2.5 py-2 font-bold bg-slate-50 whitespace-nowrap">核保规则</td>
              <td colSpan={3} className="border border-slate-400 px-2.5 py-2 font-mono text-xs break-words">
                {orDash(record.matchedRuleCodes)}
              </td>
            </tr>
            <tr>
              <td className="border border-slate-400 px-2.5 py-2 font-bold bg-slate-50 whitespace-nowrap">免责声明</td>
              <td colSpan={3} className="border border-slate-400 px-2.5 py-2">
                {record.disclaimer}
              </td>
            </tr>
          </tbody>
        </table>

        {/* 子表：核保规则详情（精确 4 列） */}
        <h2 className="text-[15px] font-bold mt-7 mb-2.5">核保规则详情</h2>
        <table className="w-full border-collapse table-fixed border border-slate-400">
          <thead>
            <tr className="bg-slate-100">
              <th className="w-[16%] border border-slate-400 px-2.5 py-2 text-center font-bold">规则ID</th>
              <th className="w-[24%] border border-slate-400 px-2.5 py-2 text-center font-bold">规则名称</th>
              <th className="w-[36%] border border-slate-400 px-2.5 py-2 text-center font-bold">核保描述</th>
              <th className="w-[24%] border border-slate-400 px-2.5 py-2 text-center font-bold">命中要素</th>
            </tr>
          </thead>
          <tbody>
            {record.matchedRules.length === 0 ? (
              <tr>
                <td className="border border-slate-400 px-2.5 py-2 text-center">-</td>
                <td className="border border-slate-400 px-2.5 py-2">{noRuleRow.name}</td>
                <td className="border border-slate-400 px-2.5 py-2">
                  {noRuleRow.description}
                </td>
                <td className="border border-slate-400 px-2.5 py-2 text-center">-</td>
              </tr>
            ) : (
              record.matchedRules.map((hit) => (
                <tr key={`${hit.ruleCode}-${hit.ruleName}`}>
                  <td className="border border-slate-400 px-2.5 py-2 font-mono text-xs break-all">
                    {hit.ruleCode}
                  </td>
                  <td className="border border-slate-400 px-2.5 py-2 break-words">
                    {hit.ruleName}
                  </td>
                  <td className="border border-slate-400 px-2.5 py-2 break-words">
                    {hit.description}
                  </td>
                  <td className="border border-slate-400 px-2.5 py-2 break-words">
                    {hit.hitFacts.length > 0 ? hit.hitFacts.join('，') : '-'}
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>

        {/* 可选：人工复核签注附表 */}
        {includeManualSignoff && record.reviewStatus !== '待复核' && (
          <>
            <h2 className="text-[15px] font-bold mt-7 mb-2.5">人工复核签注</h2>
            <table className="w-full border-collapse table-fixed border border-slate-400">
              <colgroup>
                <col className="w-[16%]" />
                <col className="w-[34%]" />
                <col className="w-[16%]" />
                <col className="w-[34%]" />
              </colgroup>
              <tbody>
                <tr>
                  <td className="border border-slate-400 px-2.5 py-2 font-bold bg-slate-50">复核状态</td>
                  <td className="border border-slate-400 px-2.5 py-2">{record.reviewStatus}</td>
                  <td className="border border-slate-400 px-2.5 py-2 font-bold bg-slate-50">复核核保员</td>
                  <td className="border border-slate-400 px-2.5 py-2">{orDash(record.reviewerName)}</td>
                </tr>
                {record.reviewStatus === '人工调整' && (
                  <tr>
                    <td className="border border-slate-400 px-2.5 py-2 font-bold bg-slate-50">系统原判</td>
                    <td colSpan={3} className="border border-slate-400 px-2.5 py-2">
                      {describeAutoOutcome(record)}
                    </td>
                  </tr>
                )}
                <tr>
                  <td className="border border-slate-400 px-2.5 py-2 font-bold bg-slate-50">核保复核意见</td>
                  <td colSpan={3} className="border border-slate-400 px-2.5 py-2">
                    {orDash(record.reviewNote)}
                  </td>
                </tr>
              </tbody>
            </table>
          </>
        )}
      </article>
    </PaperDesk>
  );
}
