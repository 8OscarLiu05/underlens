import { useMemo, useState } from 'react';
import { buildReportDocument, hasAuditSupplements, renderReportHtml } from '@/core/reportDocument';
import type { UnderwritingCaseRecord } from '@/core/types';
import { getConclusionPlate } from '../plate/palettes';
import { FormSheet } from '../ui/FormSheet';
import { PaperActions } from '../ui/PaperActions';
import { PaperDesk } from '../ui/PaperDesk';

interface UnderwritingReportModalProps {
  open: boolean;
  record: UnderwritingCaseRecord;
  onClose: () => void;
}

export function UnderwritingReportModal({ open, record, onClose }: UnderwritingReportModalProps) {
  const [includeSignoff, setIncludeSignoff] = useState(record.reviewStatus !== '待复核');
  const [includeAudit, setIncludeAudit] = useState(true);
  const options = { includeSignoff, includeAudit };
  const doc = useMemo(
    () => buildReportDocument(record, { includeSignoff, includeAudit }),
    [record, includeSignoff, includeAudit]
  );

  if (!open) return null;

  const showAuditToggle = hasAuditSupplements(record);

  return (
    <PaperDesk
      ground={getConclusionPlate(record.finalConclusion).palette.ground}
      title="核保结论报告"
      note="打印窗口里选「另存为 PDF」，得到的是文字清晰、可选中的 A4 报告。"
      closeText="关闭预览"
      onClose={onClose}
      controls={
        <>
          {(showAuditToggle || record.reviewStatus !== '待复核') && (
            <div className="mt-7 flex flex-col gap-3">
              {showAuditToggle && (
                <label className="flex w-fit items-center gap-3 text-item">
                  <input
                    type="checkbox"
                    className="tick"
                    checked={includeAudit}
                    onChange={(e) => setIncludeAudit(e.target.checked)}
                  />
                  附上审核补充（风险点、缺失项、问答和修改记录）
                </label>
              )}
              {record.reviewStatus !== '待复核' && (
                <label className="flex w-fit items-center gap-3 text-item">
                  <input
                    type="checkbox"
                    className="tick"
                    checked={includeSignoff}
                    onChange={(e) => setIncludeSignoff(e.target.checked)}
                  />
                  附上人工复核签注
                </label>
              )}
            </div>
          )}
          <div className="mt-8 flex flex-col items-start gap-3">
            <PaperActions
              printLabel="打印或导出 PDF"
              file={{
                label: '导出 HTML 归档',
                name: `核保结论报告-${record.productCode}-${record.finalConclusion}-${record.caseNo}.html`,
                render: () => renderReportHtml(record, options),
              }}
            />
          </div>
        </>
      }
    >
      <FormSheet doc={doc} />
    </PaperDesk>
  );
}
