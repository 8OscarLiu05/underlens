/**
 * 保单式单证的统一版式：内部的《核保结论报告》与给客户的《预核保咨询意见书》共用。
 * 网页预览、打印 PDF 与导出的 HTML 用的是同一份 HTML 和同一份样式，三处不会不一致。
 */

/** 逐格填写的一项，如「收缩压 | 160 mmHg」 */
export interface FormCell {
  label: string;
  value: string;
}

export type FormSection =
  | {
      kind: 'grid';
      title: string;
      /** 两列一组：[标签, 内容] 占整行，[标签, 内容, 标签, 内容] 占半行 */
      rows: Array<[string, string] | [string, string, string, string]>;
      /** 某一行的内容改成逐格排列（键为行标签） */
      cells?: Record<string, FormCell[]>;
      /** 需要突出的行，如核保结论 */
      strong?: string[];
    }
  | { kind: 'table'; title: string; columns: Array<{ title: string; width: number }>; rows: string[][] }
  | { kind: 'clauses'; title: string; rows: string[][] };

export interface FormDocument {
  issuer: string;
  title: string;
  /** 标题下的一行说明 */
  subtitle: string;
  /** 右上角的编号、日期 */
  meta: FormCell[];
  sections: FormSection[];
  /** 末尾的签字栏，留空给人手写 */
  signatures: string[];
  footnote: string;
}

function escapeHtml(raw: string): string {
  return raw.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

const text = (raw: string) => escapeHtml(raw).replace(/\n/g, '<br>');

/** 行数少的小节整体不跨页；长表允许在行与行之间分页，避免整块挪到下一页留下大片空白 */
export function keepsTogether(section: FormSection): boolean {
  return section.rows.length <= 4;
}

const cols = (widths: number[]) => `<colgroup>${widths.map((w) => `<col style="width:${w}%">`).join('')}</colgroup>`;

function renderCells(cells: FormCell[]): string {
  return `<div class="cells">${cells
    .map((c) => `<div><span>${text(c.label)}</span><b>${text(c.value)}</b></div>`)
    .join('')}</div>`;
}

function renderSection(section: FormSection): string {
  const open = `<section${keepsTogether(section) ? ' class="keep"' : ''}><h2>${text(section.title)}</h2>`;
  if (section.kind === 'clauses') {
    return `${open}<ol>${section.rows.map((r) => `<li>${text(r.join(''))}</li>`).join('')}</ol></section>`;
  }
  if (section.kind === 'table') {
    return `${open}<div class="wide"><table>${cols(section.columns.map((c) => c.width))}<thead><tr>${section.columns
      .map((c) => `<th>${text(c.title)}</th>`)
      .join('')}</tr></thead><tbody>${section.rows
      .map((r) => `<tr>${r.map((v) => `<td>${text(v)}</td>`).join('')}</tr>`)
      .join('')}</tbody></table></div></section>`;
  }
  const rows = section.rows.map((r) => {
    const cells = section.cells?.[r[0]];
    const mark = (label: string) => (section.strong?.includes(label) ? ' class="strong"' : '');
    if (r.length === 4) {
      return `<tr><td class="lbl">${text(r[0])}</td><td${mark(r[0])}>${text(r[1])}</td><td class="lbl">${text(r[2])}</td><td${mark(r[2])}>${text(r[3])}</td></tr>`;
    }
    if (cells && cells.length > 0) {
      return `<tr><td class="lbl">${text(r[0])}</td><td colspan="3" class="has-cells">${renderCells(cells)}</td></tr>`;
    }
    return `<tr><td class="lbl">${text(r[0])}</td><td colspan="3"${mark(r[0])}>${text(r[1])}</td></tr>`;
  });
  return `${open}<table class="kv">${cols([16, 34, 16, 34])}<tbody>${rows.join('')}</tbody></table></section>`;
}

/** 单证正文，外层由调用方提供 .form-doc 容器 */
export function renderFormBody(doc: FormDocument): string {
  return [
    `<header><div class="issuer">${text(doc.issuer)}</div><dl>${doc.meta
      .map((m) => `<div><dt>${text(m.label)}</dt><dd>${text(m.value)}</dd></div>`)
      .join('')}</dl><h1>${text(doc.title)}</h1><p>${text(doc.subtitle)}</p></header>`,
    ...doc.sections.map(renderSection),
    doc.signatures.length > 0
      ? `<div class="sign keep">${doc.signatures.map((s) => `<div><span>${text(s)}</span><i></i></div>`).join('')}</div>`
      : '',
    `<footer>${text(doc.footnote)}</footer>`,
  ].join('\n');
}

/** 保单式版式：抬头、编号、分节色条、细线表格、签字栏。单位用 px，打印时按 A4 收紧 */
export const FORM_CSS = `
.form-doc { box-sizing: border-box; color: #16202b; background: #fff; font: 13px/1.6 "Microsoft YaHei UI", "Microsoft YaHei", "PingFang SC", "Noto Sans SC", "SimSun", sans-serif; font-variant-numeric: normal; counter-reset: part; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
.form-doc * { box-sizing: border-box; }
.form-doc header { display: grid; grid-template-columns: 1fr auto; align-items: end; gap: 4px 24px; padding-bottom: 14px; border-bottom: 3px double #1d4358; }
.form-doc .issuer { color: #1d4358; font-size: 14px; font-weight: 700; }
.form-doc header dl { margin: 0; font-size: 12px; text-align: right; }
.form-doc header dl div { display: flex; justify-content: flex-end; gap: 8px; }
.form-doc header dt { color: #56646f; }
.form-doc header dd { margin: 0; }
.form-doc h1 { grid-column: 1 / -1; margin: 14px 0 0; color: #16202b; font-size: 24px; font-weight: 700; letter-spacing: 6px; line-height: 1.3; text-align: center; text-indent: 6px; }
.form-doc header p { grid-column: 1 / -1; margin: 2px 0 0; color: #56646f; font-size: 12px; text-align: center; }
.form-doc h2 { counter-increment: part; margin: 18px 0 0; padding: 5px 10px; border: 1px solid #7d8f9b; border-bottom: 0; background: #dfe8ed; color: #1d4358; font-size: 14px; font-weight: 700; line-height: 1.5; break-after: avoid; }
.form-doc h2::before { content: counter(part, cjk-ideographic) "、"; }
.form-doc table { width: 100%; border-collapse: collapse; table-layout: fixed; }
.form-doc th, .form-doc td { border: 1px solid #7d8f9b; padding: 7px 10px; text-align: left; vertical-align: top; overflow-wrap: anywhere; }
.form-doc th { background: #f1f5f7; font-weight: 700; text-align: center; }
.form-doc td.lbl { background: #f1f5f7; font-weight: 700; }
.form-doc td.strong { color: #1d4358; font-size: 15px; font-weight: 700; }
.form-doc td.has-cells { padding: 0; }
.form-doc .cells { display: grid; grid-template-columns: repeat(3, 1fr); gap: 1px; background: #c3cdd4; }
.form-doc .cells div { display: flex; justify-content: space-between; gap: 8px; padding: 6px 10px; background: #fff; }
.form-doc .cells div:last-child:nth-child(3n + 1) { grid-column: span 3; justify-content: flex-start; }
.form-doc .cells div:last-child:nth-child(3n + 2) { grid-column: span 2; justify-content: flex-start; }
.form-doc .cells span { flex-shrink: 0; color: #56646f; }
.form-doc .cells b { font-weight: 600; text-align: right; overflow-wrap: anywhere; }
.form-doc .cells div:last-child:nth-child(3n + 1) b, .form-doc .cells div:last-child:nth-child(3n + 2) b { text-align: left; }
.form-doc ol { margin: 0; list-style: decimal; padding: 8px 12px 8px 32px; border: 1px solid #7d8f9b; }
.form-doc li { padding: 1px 0; }
.form-doc .sign { display: grid; grid-template-columns: repeat(2, 1fr); gap: 18px 36px; margin-top: 26px; }
.form-doc .sign div { display: flex; align-items: flex-end; gap: 8px; }
.form-doc .sign span { flex-shrink: 0; }
.form-doc .sign i { flex: 1; height: 24px; border-bottom: 1px solid #16202b; }
.form-doc footer { margin-top: 20px; padding-top: 8px; border-top: 1px solid #7d8f9b; color: #56646f; font-size: 11px; }
.form-doc thead { display: table-header-group; }
.form-doc tr, .form-doc .keep, .form-doc .cells div { break-inside: avoid; }
@media print {
  .form-doc { font-size: 12px; line-height: 1.45; }
  .form-doc h1 { margin-top: 6px; font-size: 22px; }
  .form-doc header { padding-bottom: 8px; }
  .form-doc h2 { margin-top: 11px; padding: 3px 8px; font-size: 13px; }
  .form-doc th, .form-doc td { padding: 4px 8px; }
  .form-doc .cells div { padding: 4px 8px; }
  .form-doc .sign { margin-top: 18px; }
  .form-doc footer { margin-top: 12px; }
}
@media screen and (max-width: 700px) {
  .form-doc .cells { grid-template-columns: repeat(2, 1fr); }
  .form-doc .cells div { flex-wrap: wrap; justify-content: flex-start; gap: 0 6px; padding: 5px 7px; }
  .form-doc .cells div:last-child:nth-child(n) { grid-column: auto; }
  .form-doc .cells div:last-child:nth-child(2n + 1) { grid-column: span 2; }
  .form-doc h1 { font-size: 20px; letter-spacing: 3px; }
  .form-doc table.kv, .form-doc table.kv tbody { display: block; }
  .form-doc table.kv colgroup { display: none; }
  .form-doc table.kv tr { display: grid; grid-template-columns: 6.2em minmax(0, 1fr); }
  .form-doc table.kv td { margin: 0 -1px -1px 0; padding: 6px 8px; }
  .form-doc table.kv td.has-cells { padding: 0; }
  .form-doc .wide { overflow-x: auto; }
  .form-doc .wide table { min-width: 580px; }
  .form-doc .sign { grid-template-columns: minmax(0, 1fr); }
}
`;

/** 可独立打开、打印为 A4 的 HTML */
export function renderFormHtml(doc: FormDocument, fileTitle: string): string {
  return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>${escapeHtml(fileTitle)}</title>
<style>
@page { size: A4; margin: 14mm; @bottom-right { content: "第 " counter(page) " 页，共 " counter(pages) " 页"; color: #56646f; font: 10px "Microsoft YaHei", sans-serif; } }
body { margin: 0; background: #fff; }
.form-doc { max-width: 794px; margin: 0 auto; padding: 32px 36px; }
@media print { .form-doc { max-width: none; padding: 0; } }
${FORM_CSS}
</style>
</head>
<body><article class="form-doc">
${renderFormBody(doc)}
</article></body>
</html>`;
}
