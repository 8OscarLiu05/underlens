import { useMemo } from 'react';
import { FORM_CSS, renderFormBody, type FormDocument } from '@/core/formDocument';

/** 纸上的单证。正文由 core 统一生成并已转义，预览、打印与导出的 HTML 完全一致 */
export function FormSheet({ doc }: { doc: FormDocument }) {
  const html = useMemo(() => renderFormBody(doc), [doc]);
  return (
    <>
      <style>{FORM_CSS}</style>
      <article
        className="print-report-sheet form-doc form-sheet paper"
        aria-label={doc.title}
        dangerouslySetInnerHTML={{ __html: html }}
      />
    </>
  );
}
