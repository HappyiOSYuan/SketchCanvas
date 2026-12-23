import { t } from './i18n';
import type { Link } from '../../../shared/api';

type Deviation = Link['deviation'];

/** 编辑框里显示的原因：字符串形式整段；对象形式取 reason（text / source 只读展示）。 */
export function deviationText(d: Deviation): string {
  if (d === undefined || d === null) return '';
  if (typeof d === 'string') return d;
  return typeof d.reason === 'string' ? d.reason : '';
}

/** 对象形式里不在编辑框中的部分（text、source），只读展示。 */
export function deviationExtra(d: Deviation): string {
  if (!d || typeof d === 'string') return '';
  return [d.text, d.source].filter((x) => typeof x === 'string' && x !== '').join(t('；'));
}

/** 改原因后写回：保持原来的形式（对象形式只换 reason，其余键原样）。 */
export function withDeviationText(orig: Deviation, text: string): NonNullable<Deviation> {
  if (orig && typeof orig === 'object') return { ...orig, reason: text };
  return text;
}
