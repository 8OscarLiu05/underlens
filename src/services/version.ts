import { version } from '../../package.json';
import { isTauriRuntime } from './repository';

declare const __BUILD_ID__: string;

export const APP_VERSION = version;

export type UpdateResult = 'latest' | 'newer' | 'desktop' | 'failed';

/**
 * 看看网页有没有换成新的一版：打包时在页面旁边放了 version.json，和正在运行的这一版比对。
 * 桌面版没有更新服务器，只能重新安装。
 */
export async function checkForUpdate(): Promise<UpdateResult> {
  if (isTauriRuntime()) return 'desktop';
  try {
    const resp = await fetch(`./version.json?t=${Date.now()}`, { cache: 'no-store' });
    const remote = resp.ok ? ((await resp.json()) as { build?: string }) : null;
    if (!remote?.build) return 'failed';
    return remote.build === __BUILD_ID__ ? 'latest' : 'newer';
  } catch {
    return 'failed';
  }
}
