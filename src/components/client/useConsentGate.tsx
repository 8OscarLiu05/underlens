import { useEffect, useState } from 'react';
import { hostOf, mayUseRemote, needsConsent, type HealthConsent } from '@/core/consent';
import type { AiProviderProfile } from '@/core/types';
import { ConsentDialog } from './ConsentDialog';

interface ConsentGateOptions {
  consent: HealthConsent | null;
  /** 已填密钥、会收到资料的模型服务 */
  remoteProviders: AiProviderProfile[];
  onSaveConsent: (remote: boolean | null, hosts: string[]) => Promise<void>;
}

/** 要记健康信息、或要发给模型识别的操作先过这一关：没同意过就先问，同意后接着做 */
export function useConsentGate({ consent, remoteProviders, onSaveConsent }: ConsentGateOptions) {
  const hosts = remoteProviders.map((p) => hostOf(p.baseUrl));
  const ask = needsConsent(consent, hosts);
  const [pending, setPending] = useState<{ run: (remoteOk: boolean) => void } | null>(null);
  useEffect(() => {
    if (!pending || ask) return;
    setPending(null);
    pending.run(mayUseRemote(consent, hosts));
    // 只在刚同意时接着做
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [consent]);

  return {
    gate: (run: (remoteOk: boolean) => void) => (ask ? setPending({ run }) : run(mayUseRemote(consent, hosts))),
    dialog: pending && ask && (
      <ConsentDialog
        first={!consent}
        services={Array.from(new Set(remoteProviders.map((p) => p.name)))}
        onAgree={(remote) => void onSaveConsent(remote, hosts)}
        onCancel={() => setPending(null)}
      />
    ),
  };
}
