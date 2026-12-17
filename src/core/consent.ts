/**
 * 健康信息同意。
 * 分两件事：在本机记录（不同意就不能试算）；发送给接入的模型识别（不同意就只在本机识别）。
 */
export interface HealthConsent {
  /** 是否同意发送给哪一家模型服务；null 表示还没问过。换了服务要重新问 */
  remote: boolean | null;
  /** 同意（或拒绝）发送时，问的是哪个地址 */
  remoteHost: string;
  at: string;
}

export const HEALTH_CONSENT_KEY = 'health_consent';

export function parseConsent(raw: string | undefined): HealthConsent | null {
  try {
    const c = JSON.parse(raw || 'null') as Partial<HealthConsent> | null;
    if (!c?.at) return null;
    return { remote: typeof c.remote === 'boolean' ? c.remote : null, remoteHost: c.remoteHost ?? '', at: c.at };
  } catch {
    return null;
  }
}

export function hostOf(baseUrl: string): string {
  try {
    return new URL(baseUrl).host;
  } catch {
    return baseUrl.trim();
  }
}

/** 接了模型（remoteHosts 非空）时，这些地址是否都已经问过 */
export function needsConsent(consent: HealthConsent | null, remoteHosts: string[]): boolean {
  if (!consent) return true;
  return remoteHosts.length > 0 && (consent.remote === null || consent.remoteHost !== joinHosts(remoteHosts));
}

export function mayUseRemote(consent: HealthConsent | null, remoteHosts: string[]): boolean {
  return Boolean(consent?.remote) && !needsConsent(consent, remoteHosts);
}

export function joinHosts(hosts: string[]): string {
  return Array.from(new Set(hosts)).sort().join('、');
}
