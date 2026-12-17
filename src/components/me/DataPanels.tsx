import { useState } from 'react';
import type { HealthConsent } from '@/core/consent';
import { ConfirmDialog } from '../ui/ConfirmDialog';

interface ConsentPanelProps {
  consent: HealthConsent | null;
  voiceConsent: boolean;
  services: string[];
  onSetRemote: (remote: boolean) => Promise<void>;
  onRevoke: () => Promise<void>;
  onRevokeVoice: () => Promise<void>;
  onGoClear: () => void;
}

/** 同意过什么、怎么撤回，逐项写清 */
export function ConsentPanel({ consent, voiceConsent, services, onSetRemote, onRevoke, onRevokeVoice, onGoClear }: ConsentPanelProps) {
  const [confirming, setConfirming] = useState(false);
  const remoteState = consent?.remote ? '现在同意发送。' : consent?.remote === false ? '现在只在本机识别。' : '还没问过您，目前不会发送。';
  return (
    <div className="max-w-[46em]">
      <ul className="border-t-2 border-ink">
        <li className="consent-row">
          <div>
            <p className="font-semibold">在这台设备上记录健康信息</p>
            <p className="text-note text-[var(--ink-2)]">
              {consent
                ? `${consent.at.slice(0, 16)} 同意。撤回后不能再试算，想用时会重新问您。`
                : '还没同意，或者已经撤回。下次试算前会先问您。'}
            </p>
          </div>
          {consent && (
            <button type="button" className="btn btn-sm" onClick={() => setConfirming(true)}>
              撤回
            </button>
          )}
        </li>
        <li className="consent-row">
          <div>
            <p className="font-semibold">把文字和体检报告发给模型识别</p>
            <p className="text-note text-[var(--ink-2)]">
              {services.length === 0 ? '现在没有接入模型，什么都不会发出去。' : `${services.join('、')}。${remoteState}`}
            </p>
          </div>
          {consent && services.length > 0 && (
            <button type="button" className="btn btn-sm" onClick={() => void onSetRemote(!consent.remote)}>
              {consent.remote ? '改为只在本机' : '同意发送'}
            </button>
          )}
        </li>
        <li className="consent-row">
          <div>
            <p className="font-semibold">把语音发去转成文字</p>
            <p className="text-note text-[var(--ink-2)]">
              {voiceConsent ? '现在同意。录音不保存。' : '还没同意，第一次用语音时会问您。'}
            </p>
          </div>
          {voiceConsent && (
            <button type="button" className="btn btn-sm" onClick={() => void onRevokeVoice()}>
              撤回
            </button>
          )}
        </li>
      </ul>
      <p className="mt-5 text-note text-[var(--ink-2)]">
        撤回只管以后，已经存下来的记录不会自动删。要一起删，去
        <button type="button" className="link ml-1" onClick={onGoClear}>
          清空我的资料
        </button>
        。
      </p>
      <ConfirmDialog
        open={confirming}
        title="撤回健康信息同意"
        description="撤回后，发给模型和使用语音的同意也一并撤回，试算要重新同意才能用。已有的记录还在，可以另外删除。"
        confirmText="撤回"
        onCancel={() => setConfirming(false)}
        onConfirm={async () => {
          await onRevoke();
          setConfirming(false);
        }}
      />
    </div>
  );
}

export function ClearData({ caseCount, onClear }: { caseCount: number; onClear: () => Promise<void> }) {
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  return (
    <div className="max-w-[40em] leading-[1.85]">
      <p>核镜没有账号，也没有服务器，资料都在这台设备上。清空就相当于注销。</p>
      <p className="mt-5 font-semibold">会删掉</p>
      <p>全部对话、填过的信息、{caseCount} 条核保记录（核保工作台里也会消失）、家人档案、复查提醒、评价、消息，以及所有同意。</p>
      <p className="mt-4 font-semibold">会留下</p>
      <p>规则库、产品、模型接入、名片和字号等设置。</p>
      <button type="button" className="btn btn-alarm mt-7" onClick={() => setConfirming(true)}>
        清空我的资料
      </button>
      {done && (
        <p role="status" data-ok="true" className="note mt-4">
          已经清空。
        </p>
      )}
      <ConfirmDialog
        open={confirming}
        danger
        busy={busy}
        title="清空我的资料"
        description={`全部对话、${caseCount} 条核保记录和家人档案都会删掉，删了找不回来。需要留底的，请先导出意见书。`}
        confirmText="全部清空"
        onCancel={() => setConfirming(false)}
        onConfirm={async () => {
          setBusy(true);
          await onClear();
          setBusy(false);
          setConfirming(false);
          setDone(true);
        }}
      />
    </div>
  );
}
