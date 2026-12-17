/** 桌面版没有“新标签页”：单独开一个窗口显示原文。打不开时抛错，由调用处给出网址 */
async function openInDesktopWindow(url: string, title: string): Promise<void> {
  const { WebviewWindow } = await import('@tauri-apps/api/webviewWindow');
  await new Promise<void>((resolve, reject) => {
    const win = new WebviewWindow(`page-${Date.now()}`, { url, title, width: 1100, height: 800, center: true });
    void win.once('tauri://created', () => resolve());
    void win.once('tauri://error', (e) => reject(new Error(String(e.payload))));
  });
}

/** 等这么久页面还停在前台，就当作没弹出来 */
const STUCK_AFTER_MS = 900;

/**
 * 点了外部链接之后，新页面有没有出来。
 * 有些环境会悄悄拦下新窗口（内置浏览器、微信、拦截弹窗的插件），不报错也没有返回值，
 * 只能看本页是否还在最前面。返回 false 时应把网址亮出来。
 */
export async function watchOpened(): Promise<boolean> {
  await new Promise((r) => window.setTimeout(r, STUCK_AFTER_MS));
  return document.visibilityState === 'hidden' || !document.hasFocus();
}

export async function openOnDesktop(url: string, title: string): Promise<boolean> {
  return openInDesktopWindow(url, title).then(
    () => true,
    () => false
  );
}
