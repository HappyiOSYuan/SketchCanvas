/** 更新界面的大小和日期写法，跟着界面语言。 */
import { locale, t } from './i18n';

export function fmtMb(bytes: number): string {
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

const day = (d: Date) => (locale.value === 'en'
  ? d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' })
  : t('{m} 月 {d} 日', { m: d.getMonth() + 1, d: d.getDate() }));

/** 「12 月 18 日」/ "Dec 18"；日期未知返回 "" */
export function fmtDay(iso: string): string {
  const d = new Date(iso);
  return !iso || Number.isNaN(d.getTime()) ? '' : day(d);
}

/** 刚刚 / 今天 14:32 / 昨天 14:32 / 12 月 16 日；没查过返回 "" */
export function fmtLastCheck(ms: number, now: number = Date.now()): string {
  if (!ms) return '';
  if (now - ms < 60_000) return t('刚刚');
  const d = new Date(ms);
  const time = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  const start = (x: Date) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const diff = Math.round((start(new Date(now)) - start(d)) / 86_400_000);
  if (diff === 0) return t('今天 {time}', { time });
  if (diff === 1) return t('昨天 {time}', { time });
  return day(d);
}
