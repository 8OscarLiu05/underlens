const pad2 = (n: number) => String(n).padStart(2, '0');

/** 本机时间，形如 2026-12-17 09:05:00。不要用 toISOString：那是世界标准时间，在国内会早 8 小时 */
export function formatLocalDateTime(date = new Date()): string {
  return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())} ${pad2(date.getHours())}:${pad2(date.getMinutes())}:${pad2(date.getSeconds())}`;
}
