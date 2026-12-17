import { useCopyText } from './useCopyText';
import { usePrint } from './usePrint';
import { useSaveFile } from './useSaveFile';

interface PaperActionsProps {
  printLabel: string;
  /** 复制用的文字版 */
  text?: string;
  /** 下载用的网页版 */
  file?: { label: string; name: string; render: () => string };
}

/** 单证预览左下角的三件事：打印、复制、下载。每一件都要有回音 */
export function PaperActions({ printLabel, text, file }: PaperActionsProps) {
  const { print, blocked } = usePrint();
  const { copy, label } = useCopyText();
  const { save, savedName } = useSaveFile();
  return (
    <>
      <button type="button" onClick={print} className="btn btn-solid">
        {printLabel}
      </button>
      {text !== undefined && (
        <button type="button" onClick={() => copy(text)} className="btn" aria-live="polite">
          {label('复制文字版')}
        </button>
      )}
      {file && (
        <button type="button" onClick={() => save(file.render(), file.name)} className="btn">
          {file.label}
        </button>
      )}
      {blocked && (
        <p role="alert" className="note max-w-[20em] text-note">
          这个窗口打不开打印。{file ? `可以先点“${file.label}”，` : ''}用 Chrome 或 Edge 打开后再打印。
        </p>
      )}
      {savedName && (
        <p role="status" data-ok="true" className="note max-w-[20em] text-note [overflow-wrap:anywhere]">
          已开始下载《{savedName}》，在浏览器的“下载”里找。
        </p>
      )}
    </>
  );
}
