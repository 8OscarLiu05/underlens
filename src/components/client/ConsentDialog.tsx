import { createPortal } from 'react-dom';
import { useDialog } from '../ui/useDialog';

interface ConsentDialogProps {
  /** 第一次使用；否则是后来接了新的模型，只问发送这一件事 */
  first: boolean;
  /** 已接入、会收到文字和报告的模型服务 */
  services: string[];
  /** remote 为 null 表示没接模型，这一项没有问 */
  onAgree: (remote: boolean | null) => void;
  onCancel: () => void;
}

/** 填健康信息之前的告知与同意。记在本机、发给模型是两件事，分开选 */
export function ConsentDialog({ first, services, onAgree, onCancel }: ConsentDialogProps) {
  const panelRef = useDialog(onCancel);
  const names = services.map((s) => `「${s}」`).join('、');
  return createPortal(
    <div className="confirm-overlay" onClick={(e) => e.target === e.currentTarget && onCancel()}>
      <div
        ref={panelRef}
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="consent-title"
        aria-describedby="consent-desc"
        tabIndex={-1}
        className="confirm-box consent-box"
      >
        <h2 id="consent-title" className="t-section">
          {first ? '开始前，先跟您说清楚' : '要发给模型识别吗'}
        </h2>
        <div id="consent-desc" className="mt-3 space-y-2.5 leading-[1.75]">
          {first && (
            <p>
              <strong className="font-semibold">记在哪：</strong>
              试算要用到年龄、职业、身体状况这些信息。它们只存在这台设备上，不会递交给保险公司，随时可以在“我的”里查看和删除。
            </p>
          )}
          {services.length > 0 && (
            <p>
              <strong className="font-semibold">发给谁：</strong>
              已接入{names}。同意的话，您打的字和上传的体检报告会发过去识别，认得更准；手机号会先遮住。不同意也能用，只在本机识别。
            </p>
          )}
        </div>
        <div className="consent-actions">
          <button type="button" onClick={onCancel} className="link">
            先不填
          </button>
          {services.length > 0 ? (
            <>
              <button type="button" onClick={() => onAgree(false)} className="btn">
                只在本机识别
              </button>
              <button type="button" onClick={() => onAgree(true)} className="btn btn-solid">
                同意发给模型
              </button>
            </>
          ) : (
            <button type="button" onClick={() => onAgree(null)} className="btn btn-solid">
              同意并继续
            </button>
          )}
        </div>
      </div>
    </div>,
    document.body
  );
}
